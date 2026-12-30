-- A reproducible daily snapshot per outlet, variant, model version and horizon.
create table bia.forecasts (
 organization_id uuid,location_id uuid,variant_id uuid,through_day date,
 horizon integer check(horizon in (7,14,28)),version text,
 issued_at timestamptz not null default clock_timestamp(),result jsonb not null,
 primary key(organization_id,location_id,variant_id,through_day,horizon,version),
 foreign key(organization_id,location_id) references bia.locations,
 foreign key(organization_id,variant_id) references bia.variants
);
alter table bia.forecasts enable row level security;
create function bia.forecasting(p_actor uuid,op text,data jsonb)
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