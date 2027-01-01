-- Reduce repeated session work without retaining permissions between requests.
create function bia.login_scope(p_actor uuid) returns jsonb
language plpgsql security definer set search_path=pg_catalog,bia as $$
declare signed_in timestamptz;
begin
 select last_sign_in_at into signed_in from auth.users
 where id=p_actor and email_confirmed_at is not null and email is not null;
 if not found then raise insufficient_privilege; end if;
 -- Preserve initial profile creation and the login audit, even for deep links.
 if not exists(select from bia.profiles where id=p_actor) or
    (signed_in is not null and not exists(select from bia.access_history
     where actor=p_actor and happened_at=signed_in and action='signed_in')) then
   return bia.account(p_actor,'overview','{}');
 end if;
 return jsonb_build_object('organizations',coalesce((select jsonb_agg(jsonb_build_object('role',staff_role))
   from bia.memberships where user_id=p_actor and active),'[]'));
end $$;
revoke all on function bia.login_scope(uuid) from public;
grant execute on function bia.login_scope(uuid) to bia_runtime;

-- Filter by variant before expanding individual line items. Keep exact line
-- and direction checks for exchanges and baskets with multiple products.
create index sold_receipt_variants on bia.pos_receipts using gin
 (jsonb_path_query_array(receipt->'lines','$[*].id'))
 where kind in ('sale','exchange');
create index pending_returns_by_site on bia.return_requests(organization_id,location_id,created_at)
 where decision is null;

create or replace function bia.forecasting(p_actor uuid,op text,data jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,bia as $$
declare
 org uuid:=(data->>'organizationId')::uuid;
 site uuid:=(data->>'locationId')::uuid;
 sku_id uuid:=(data->>'variantId')::uuid;
 span int:=(data->>'horizon')::int;
 last_day date;
 member bia.memberships;
 sites uuid[];
 stored bia.forecasts;
 model_version text:=data->>'version';
begin
 select * into member from bia.memberships where organization_id=org and user_id=p_actor and active;
 if not found or member.staff_role not in ('owner','admin','regional_manager','branch_manager','analyst') then raise insufficient_privilege; end if;
 if op='forecastDemo' then return '{}'::jsonb; end if;
 select array_agg(id) into sites from bia.locations where organization_id=org and kind='outlet'
  and (member.location_id is null or id=member.location_id) and (member.region_id is null or region_id=member.region_id);
 if op='forecastOptions' then
  return jsonb_build_object(
   'locations',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name) order by name) from bia.locations
    where organization_id=org and id=any(sites)),'[]'),
   'variants',coalesce((select jsonb_agg(jsonb_build_object('id',v.id,'name',p.name,'sku',v.sku,'unit',p.unit) order by v.sku)
    from bia.variants v join bia.products p on p.organization_id=org and p.id=v.product_id and p.active where v.organization_id=org),'[]'));
 end if;
 if not coalesce(site=any(sites),false) or not exists(
  select 1 from bia.variants v join bia.products p on p.organization_id=org and p.id=v.product_id and p.active
  where v.organization_id=org and v.id=sku_id) then raise insufficient_privilege; end if;
 select (now() at time zone timezone)::date-1 into last_day from bia.locations where organization_id=org and id=site;
 if span is null or span not in (7,14,28) or model_version is null then raise check_violation;end if;
 if op='forecastSave' then
  if (data->'result'->>'through')::date is distinct from last_day or (data->'result'->>'horizon')::int is distinct from span
   or data->'result'->>'version' is distinct from model_version or jsonb_array_length(data->'result'->'points') is distinct from span then raise check_violation;end if;
  insert into bia.forecasts(organization_id,location_id,variant_id,through_day,horizon,version,result)
   values(org,site,sku_id,last_day,span,model_version,data->'result') on conflict do nothing;
 elsif op<>'forecast' then raise insufficient_privilege;
 end if;
 select * into stored from bia.forecasts where organization_id=org and location_id=site and variant_id=sku_id
  and through_day=last_day and horizon=span and version=model_version;
 if found then return jsonb_build_object('result',stored.result||jsonb_build_object('issued',stored.issued_at));end if;
 -- Sales include exchanges. Exclude same-business-day voids without rewriting
 -- earlier demand using later returns. Ignore the incomplete current day.
 return (with daily as (
  select r.business_day as day,sum((line->>'quantity')::numeric) as units from bia.pos_receipts r
  cross join lateral jsonb_array_elements(r.receipt->'lines') line
  where r.organization_id=org and r.location_id=site and r.business_day between last_day-729 and last_day
   and jsonb_path_query_array(r.receipt->'lines','$[*].id') ? sku_id::text
   and r.kind in ('sale','exchange') and line->>'direction'='sold' and line->>'id'=sku_id::text
   and not exists(select 1 from bia.pos_receipts c where c.organization_id=org and c.location_id=site
    and c.original_id=r.id and c.kind='cancel' and c.business_day=r.business_day)
  group by r.business_day
 )
 select jsonb_build_object('through',last_day,'values',coalesce(jsonb_agg(coalesce(d.units,0) order by g.i desc),'[]'))
 from generate_series(0,last_day-(select min(day) from daily)) g(i)
 left join daily d on d.day=last_day-g.i);
end $$;
revoke all on function bia.forecasting(uuid,text,jsonb) from public;
grant execute on function bia.forecasting(uuid,text,jsonb) to bia_runtime;

create or replace function bia.sales_window(org uuid,site uuid,sku_id uuid,last_day date) returns jsonb
language sql stable set search_path=pg_catalog,bia as $$
 with loc as (select * from bia.locations where organization_id=org and id=site),
 calendar as (select last_day-i as day from generate_series(0,62) i),
 movements as materialized (
  select (e.happened_at at time zone l.timezone)::date as day,e.happened_at,e.id,b.expires,
    (case when e.destination='available' then e.quantity else 0 end)-
    (case when e.source='available' then e.quantity else 0 end) delta
  from bia.stock_events e join bia.stock_lots b using(organization_id,location_id,variant_id)
  cross join loc l
  where e.organization_id=org and e.location_id=site and e.variant_id=sku_id and e.lot_id=b.id
    and e.event not in ('count','adjust','reject','minimum') and (e.source='available' or e.destination='available')
    and e.happened_at<((last_day+1)::timestamp at time zone l.timezone)
 ), intervals as (
  -- Each delta contributes to openings from the next morning through expiry.
  select greatest(day+1,last_day-62) as first_day,least(coalesce(expires,last_day),last_day) as final_day,delta
  from movements where day<last_day and (expires is null or expires>=last_day-62)
 ), edges as (
  select d,sum(qty) as qty from intervals
  cross join lateral (values(first_day,delta),(final_day+1,-delta)) v(d,qty)
  where first_day<=final_day group by d
 ), openings as (
  select c.day,sum(coalesce(e.qty,0)) over(order by c.day) units
  from calendar c left join edges e on e.d=c.day
 ), changes as (
  select day,sum(delta) over(partition by day order by happened_at,id) as running from movements
  where day>=last_day-62 and (expires is null or expires>=day)
 ), sales as (
  select r.business_day as day,sum((x->>'quantity')::numeric) as sold
  from bia.pos_receipts r cross join lateral jsonb_array_elements(r.receipt->'lines') x
  where r.organization_id=org and r.location_id=site and r.business_day between last_day-62 and last_day
   and jsonb_path_query_array(r.receipt->'lines','$[*].id') ? sku_id::text
   and r.kind in ('sale','exchange') and x->>'direction'='sold' and x->>'id'=sku_id::text
   and not exists(select from bia.pos_receipts c where c.organization_id=org and c.location_id=site
    and c.original_id=r.id and c.kind='cancel' and c.business_day=r.business_day)
  group by r.business_day
 )
 select jsonb_build_object('through',last_day,'days',jsonb_agg(jsonb_build_object(
  'sold',coalesce(s.sold,0),'stocked',o.units+least(0,coalesce(ch.low,0))>0,
  'trading',extract(isodow from o.day)=any(l.working_days) or coalesce(s.sold,0)>0
 ) order by o.day))
 from openings o cross join loc l left join sales s on s.day=o.day
 left join (select day,min(running) low from changes group by day) ch on ch.day=o.day
$$;
revoke all on function bia.sales_window(uuid,uuid,uuid,date) from public;
