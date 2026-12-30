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
 ), openings as (
  select c.day,coalesce(sum(m.delta),0) as units from calendar c left join movements m
    on m.day<c.day and (m.expires is null or m.expires>=c.day) group by c.day
 ), changes as (
  select day,sum(delta) over(partition by day order by happened_at,id) as running from movements
  where day>=last_day-62 and (expires is null or expires>=day)
 ), sales as (
  select r.business_day as day,sum((x->>'quantity')::numeric) as sold
  from bia.pos_receipts r cross join lateral jsonb_array_elements(r.receipt->'lines') x
  where r.organization_id=org and r.location_id=site and r.business_day between last_day-62 and last_day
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

