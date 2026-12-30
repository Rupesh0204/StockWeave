-- Reports use local business dates. Only return the fields required to trace totals.
create function bia.analytics(p_actor uuid, data jsonb)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,bia as $$
declare
 org uuid:=(data->>'organizationId')::uuid;
 site uuid:=(data->>'locationId')::uuid;
 first_day date:=(data->>'from')::date;
 last_day date:=(data->>'to')::date;
 member bia.memberships;
 sites uuid[];
begin
 select * into member from bia.memberships where organization_id=org and user_id=p_actor and active;
 if not found or member.staff_role not in ('owner','admin','analyst','regional_manager','branch_manager') then
  raise insufficient_privilege;
 end if;
 if first_day is null or last_day is null or last_day-first_day not between 0 and 365 then raise check_violation; end if;
 select array_agg(id) into sites from bia.locations
 where organization_id=org and kind='outlet'
 and (member.region_id is null or region_id=member.region_id)
 and (member.location_id is null or id=member.location_id)
 and (site is null or id=site);
 if site is not null and sites is null then raise insufficient_privilege; end if;
 return (with lines as materialized (
  select r.location_id as site,r.business_day as day,r.invoice_no as invoice,r.kind,
    r.receipt->>'currency' as currency,x->>'id' as variant,x->>'sku' as sku,x->>'name' as name,
    x->>'unit' as unit,x->>'direction' as direction,(x->>'quantity')::numeric as qty,(x->>'total')::bigint as total
  from bia.pos_receipts r cross join lateral jsonb_array_elements(r.receipt->'lines') x
  where r.organization_id=org and r.location_id=any(sites) and r.business_day between first_day and last_day
  limit 10001
 ), balances as (
  select e.location_id as site,v.id as variant,v.sku,p.name,p.unit,p.currency,
   sum(case when b.expires<last_day then 0 else
     (case when e.destination='available' then e.quantity else 0 end) -
     (case when e.source='available' then e.quantity else 0 end) end) as available
  from bia.stock_events e
  join bia.locations l on l.organization_id=org and l.id=e.location_id
  join bia.stock_lots b on b.organization_id=org and b.location_id=e.location_id and b.variant_id=e.variant_id and b.id=e.lot_id
  join bia.variants v on v.organization_id=org and v.id=e.variant_id
  join bia.products p on p.organization_id=org and p.id=v.product_id
  where e.organization_id=org and e.location_id=any(sites)
   and e.happened_at < ((last_day+1)::timestamp at time zone l.timezone)
   and e.event not in ('count','adjust','reject','minimum')
  group by e.location_id,v.id,v.sku,p.name,p.unit,p.currency
 )
 select case when (select count(*) from lines)>10000 then jsonb_build_object('tooLarge',true)
 else jsonb_build_object(
  'lines',coalesce((select jsonb_agg(t order by t.invoice desc) from lines t),'[]'),
  'stock',coalesce((select jsonb_agg(t order by t.sku) from balances t),'[]')
 ) end);
end $$;
revoke all on function bia.analytics(uuid,jsonb) from public;
grant execute on function bia.analytics(uuid,jsonb) to bia_runtime;