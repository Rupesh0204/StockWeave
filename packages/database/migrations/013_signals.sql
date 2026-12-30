-- One recurring job per tracked outlet/SKU. A short lease lets a new worker
-- recover work if the API or the intelligence process stops mid-batch.
create table bia.signal_jobs(
 organization_id uuid,location_id uuid,variant_id uuid,
 due timestamptz not null default now(),lease uuid,checked_day date,
 primary key(organization_id,location_id,variant_id),
 foreign key(organization_id,location_id,variant_id) references bia.stock_minimums
);
create index signal_due on bia.signal_jobs(due);
create table bia.demand_signals(
 organization_id uuid,location_id uuid,variant_id uuid,business_day date,
 result jsonb not null,checked_at timestamptz not null default clock_timestamp(),
 primary key(organization_id,location_id,variant_id,business_day),
 foreign key(organization_id,location_id,variant_id) references bia.signal_jobs
);
alter table bia.signal_jobs enable row level security;
alter table bia.demand_signals enable row level security;
insert into bia.signal_jobs(organization_id,location_id,variant_id)
 select m.organization_id,m.location_id,m.variant_id from bia.stock_minimums m join bia.locations l
 on l.organization_id=m.organization_id and l.id=m.location_id and l.kind='outlet';
create function bia.watch_sales() returns trigger language plpgsql set search_path=pg_catalog,bia as $$
begin
 if exists(select from bia.locations where organization_id=new.organization_id and id=new.location_id and kind='outlet') then
  insert into bia.signal_jobs(organization_id,location_id,variant_id) values(new.organization_id,new.location_id,new.variant_id);
 end if;
 return new;
end $$;
revoke all on function bia.watch_sales() from public;
create trigger watch_sales after insert on bia.stock_minimums for each row execute function bia.watch_sales();

-- Sum inventory movements only while the batch is eligible. Opening balance
-- and each intraday balance must be positive to use a day as decline evidence.
create function bia.sales_window(org uuid,site uuid,sku_id uuid,last_day date) returns jsonb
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
  'trading',extract(isodow from o.day)=any(l.working_days) or s.sold>0
 ) order by o.day))
 from openings o cross join loc l left join sales s on s.day=o.day
 left join (select day,min(running) low from changes group by day) ch on ch.day=o.day
$$;
revoke all on function bia.sales_window(uuid,uuid,uuid,date) from public;

create function bia.claim_signals() returns jsonb language plpgsql security definer set search_path=pg_catalog,bia as $$
declare jobs jsonb;
begin
 with pending as (
  select j.organization_id,j.location_id,j.variant_id,(now() at time zone l.timezone)::date-1 as day
  from bia.signal_jobs j join bia.locations l on l.organization_id=j.organization_id and l.id=j.location_id
  join bia.variants v on v.organization_id=j.organization_id and v.id=j.variant_id
  join bia.products p on p.organization_id=j.organization_id and p.id=v.product_id
  where j.due<=now() and l.status='operating' and p.active
  order by j.due limit 20 for update of j skip locked
 ), claimed as (
  update bia.signal_jobs j set lease=gen_random_uuid(),due=now()+interval '2 minutes'
  from pending p where j.organization_id=p.organization_id and j.location_id=p.location_id and j.variant_id=p.variant_id
  returning j.organization_id,j.location_id,j.variant_id,j.lease,p.day
 )
 select coalesce(jsonb_agg(jsonb_build_object('lease',lease,'series',
  bia.sales_window(organization_id,location_id,variant_id,day))),'[]') into jobs from claimed;
 return jobs;
end $$;
create unique index signal_leases on bia.signal_jobs(lease) where lease is not null;
revoke all on function bia.claim_signals() from public;
grant execute on function bia.claim_signals() to bia_runtime;

create function bia.finish_signal(token uuid,result_data jsonb) returns boolean
language plpgsql security definer set search_path=pg_catalog,bia as $$
declare
 j bia.signal_jobs;zone text;day_local date;last_point jsonb:=result_data->'evidence'->6;
 direction text:=result_data->>'direction'; pattern text:=result_data->>'pattern';
begin
 select * into j from bia.signal_jobs where lease=token for update;
 if not found then return false;end if;
 select timezone into zone from bia.locations where organization_id=j.organization_id and id=j.location_id;
 day_local:=(now() at time zone zone)::date-1;
 if (last_point->>'day')::date is distinct from day_local or direction is distinct from last_point->>'direction' then return false;end if;
 insert into bia.demand_signals(organization_id,location_id,variant_id,business_day,result)
 values(j.organization_id,j.location_id,j.variant_id,day_local,result_data)
 on conflict do nothing;
 if found then
  if direction in ('surge','decline') or (direction='normal' and pattern='recovered') then
   update bia.stock_alerts set state='resolved',resolved_at=now(),checked_at=now()
    where organization_id=j.organization_id and location_id=j.location_id and variant_id=j.variant_id
    and cause in ('surge','decline') and cause<>direction and resolved_at is null;
  end if;
  if direction in ('surge','decline') then
   insert into bia.stock_alerts(organization_id,location_id,variant_id,cause,quantity,minimum)
    values(j.organization_id,j.location_id,j.variant_id,direction,(last_point->>'sold')::numeric,(last_point->>'expected')::numeric)
    on conflict(organization_id,location_id,variant_id,cause) where resolved_at is null
    do update set quantity=excluded.quantity,minimum=excluded.minimum,checked_at=now();
  end if;
 end if;
 update bia.signal_jobs set checked_day=day_local,lease=null,due=(day_local+2)::timestamp at time zone zone where lease=token;
 return true;
end $$;
revoke all on function bia.finish_signal(uuid,jsonb) from public;
grant execute on function bia.finish_signal(uuid,jsonb) to bia_runtime;

create function bia.signals(p_actor uuid,data jsonb) returns jsonb language plpgsql stable security definer set search_path=pg_catalog,bia as $$
declare
 org uuid:=(data->>'organizationId')::uuid;
 m bia.memberships;
begin
 select * into m from bia.memberships where organization_id=org and user_id=p_actor and active;
 if not found or m.staff_role not in ('owner','admin','regional_manager','branch_manager','analyst') then raise insufficient_privilege;end if;
 return (with visible as (
  select s.location_id,s.variant_id,s.business_day,s.result,s.checked_at,l.name as location,l.region_id,r.name as region,
   v.sku,p.name,p.unit,j.checked_day,(now() at time zone l.timezone)::date-1 as yesterday
  from bia.signal_jobs j join bia.locations l on l.organization_id=org and l.id=j.location_id and l.status='operating'
  join bia.regions r on r.organization_id=org and r.id=l.region_id
  join bia.variants v on v.organization_id=org and v.id=j.variant_id
  join bia.products p on p.organization_id=org and p.id=v.product_id and p.active
  left join bia.demand_signals s on s.organization_id=org and s.location_id=j.location_id and s.variant_id=j.variant_id
    and s.business_day=j.checked_day
  where j.organization_id=org and (m.region_id is null or l.region_id=m.region_id) and (m.location_id is null or l.id=m.location_id)
 ), ranked as (
  select visible.*,count(*) over(partition by region_id,variant_id,business_day,result->>'direction') as peers
  from visible where business_day is not null
 )
 select jsonb_build_object('pending',(select count(*) from visible where checked_day is distinct from yesterday),
 'items',coalesce((select jsonb_agg(x order by x.business_day desc,x.sku,x.location) from ranked x),'[]')));
end $$;
revoke all on function bia.signals(uuid,jsonb) from public;
grant execute on function bia.signals(uuid,jsonb) to bia_runtime;

-- Demand alerts include sales figures. Apply reporting permissions as well as location scope.
create or replace function bia.alerts(p_actor uuid,op text,data jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,bia as $$
declare
 org uuid:=(data->>'organizationId')::uuid;
 target uuid:=(data->>'alertId')::uuid;
 member bia.memberships;
 sites uuid[];
 current_state text;
 mode text:=coalesce(data->>'filter','active');
 page_no int:=coalesce((data->>'page')::int,0);
begin
 select * into member from bia.memberships where organization_id=org and user_id=p_actor and active;
 if not found or member.staff_role='cashier' then raise insufficient_privilege; end if;
 select array_agg(id) into sites from bia.locations
 where organization_id=org and kind<>'retailer'
 and (member.region_id is null or region_id=member.region_id)
 and (member.location_id is null or id=member.location_id);
 if op='alertUpdate' then
  select state into current_state from bia.stock_alerts
   where organization_id=org and location_id=any(sites) and id=target
   and (cause not in ('surge','decline') or member.staff_role not in ('inventory_staff','warehouse_manager')) for update;
  if not found then raise insufficient_privilege; end if;
  if data->>'action' in ('acknowledge','mitigate') then
   if member.staff_role='analyst' then raise insufficient_privilege; end if;
   if current_state='open' and data->>'action'='acknowledge' then
    update bia.stock_alerts set state='acknowledged',acknowledged_by=p_actor,acknowledged_at=now()
     where organization_id=org and id=target;
   elsif current_state='acknowledged' and data->>'action'='mitigate' then
    update bia.stock_alerts set state='mitigating',mitigating_by=p_actor,mitigating_at=now()
     where organization_id=org and id=target;
   elsif current_state='open' then raise check_violation;
   end if;
  elsif data->>'action' is distinct from 'read' then raise check_violation;
  end if;
  insert into bia.alert_reads(organization_id,alert_id,recipient) values(org,target,p_actor) on conflict do nothing;
  return jsonb_build_object('ok',true);
 end if;
 if op<>'alerts' then raise insufficient_privilege; end if;
 return (with visible as (
  select a.*,r.read_at from bia.stock_alerts a
  left join bia.alert_reads r on r.organization_id=org and r.alert_id=a.id and r.recipient=p_actor
  where a.organization_id=org and a.location_id=any(sites)
   and (a.cause not in ('surge','decline') or member.staff_role not in ('inventory_staff','warehouse_manager'))
 ), filtered as (
  select * from visible where case mode when 'resolved' then resolved_at is not null
   when 'unread' then resolved_at is null and read_at is null else resolved_at is null end
 ), entries as (
  select a.id,a.state,a.cause,a.quantity,a.minimum,a.expiry,a.opened_at,a.checked_at,a.resolved_at,
   a.read_at,l.name as location,v.sku,p.name,p.unit,
   case when a.cause='recall' then 'Critical' when a.cause in ('expired','stockout') then 'High' when a.cause='damaged' then 'Low' else 'Medium' end as severity
  from filtered a join bia.locations l on l.organization_id=org and l.id=a.location_id
  join bia.variants v on v.organization_id=org and v.id=a.variant_id
  join bia.products p on p.organization_id=org and p.id=v.product_id
  order by a.resolved_at desc nulls last,case when a.cause='recall' then -1 when a.cause in ('expired','stockout') then 0 when a.cause='damaged' then 2 else 1 end,
   a.opened_at desc,a.id limit 20 offset page_no*20
 )
 select jsonb_build_object('items',coalesce((select jsonb_agg(e) from entries e),'[]'),
  'total',(select count(*) from filtered),'unread',(select count(*) from visible where read_at is null and resolved_at is null),
  'active',(select count(*) from visible where resolved_at is null),
  'delayed',(select count(*) from bia.stock_jobs where organization_id=org and location_id=any(sites)
    and (attempts>0 or due<now()-interval '1 minute')),
  'canManage',member.staff_role<>'analyst'));
end $$;
revoke all on function bia.alerts(uuid,text,jsonb) from public;
grant execute on function bia.alerts(uuid,text,jsonb) to bia_runtime;