-- One durable, coalescing job per tracked stock position. A ledger rollback also rolls back the job.
create table bia.stock_jobs (
 organization_id uuid, location_id uuid, variant_id uuid, event_id uuid,
 due timestamptz not null default now(), attempts integer not null default 0,
 failure text, checked_at timestamptz,
 primary key(organization_id,location_id,variant_id),
 foreign key(organization_id,location_id,variant_id) references bia.stock_minimums,
 foreign key(organization_id,event_id) references bia.stock_events
);
create index stock_due on bia.stock_jobs(due) where attempts<5;
create table bia.stock_alerts (
 organization_id uuid, id uuid default gen_random_uuid(), location_id uuid not null, variant_id uuid not null,
 cause text not null, quantity numeric not null, minimum numeric not null, expiry date,
 state text not null default 'open' check(state in ('open','acknowledged','mitigating','resolved')),
 opened_at timestamptz not null default now(), checked_at timestamptz not null default now(),
 resolved_at timestamptz, event_id uuid, acknowledged_by uuid, acknowledged_at timestamptz,
 mitigating_by uuid, mitigating_at timestamptz,
 primary key(organization_id,id),
 foreign key(organization_id,location_id,variant_id) references bia.stock_minimums,
 foreign key(organization_id,event_id) references bia.stock_events
);
create unique index alert_active on bia.stock_alerts(organization_id,location_id,variant_id,cause) where resolved_at is null;
create index alert_history on bia.stock_alerts(organization_id,location_id,opened_at desc);
create table bia.alert_reads (
 organization_id uuid, alert_id uuid, recipient uuid, read_at timestamptz not null default now(),
 primary key(organization_id,alert_id,recipient),
 foreign key(organization_id,alert_id) references bia.stock_alerts,
 foreign key(organization_id,recipient) references bia.memberships on delete cascade
);
alter table bia.stock_jobs enable row level security;
alter table bia.stock_alerts enable row level security;
alter table bia.alert_reads enable row level security;

create function bia.queue_stock_check() returns trigger language plpgsql security definer set search_path=pg_catalog,bia as $$
begin
 insert into bia.stock_jobs(organization_id,location_id,variant_id,event_id)
 values(new.organization_id,new.location_id,new.variant_id,new.id)
 on conflict(organization_id,location_id,variant_id) do update
 set due=now(),event_id=excluded.event_id,attempts=0,failure=null;
 return new;
end $$;
revoke all on function bia.queue_stock_check() from public;
create trigger stock_check after insert on bia.stock_events for each row execute function bia.queue_stock_check();
insert into bia.stock_jobs(organization_id,location_id,variant_id)
 select organization_id,location_id,variant_id from bia.stock_minimums;

create function bia.check_stock_jobs() returns integer language plpgsql security definer set search_path=pg_catalog,bia as $$
declare
 j bia.stock_jobs;
 zone text;
 today date;
 threshold numeric;
 totals record;
 rule record;
 processed integer:=0;
begin
 for j in select * from bia.stock_jobs where attempts<5 and due<=now()
   order by due limit 50 for update skip locked loop
  processed:=processed+1;
  begin
   select l.timezone,m.minimum into strict zone,threshold from bia.stock_minimums m
    join bia.locations l on l.organization_id=m.organization_id and l.id=m.location_id
    where m.organization_id=j.organization_id and m.location_id=j.location_id and m.variant_id=j.variant_id;
   today:=(now() at time zone zone)::date;
   select coalesce(sum(available) filter(where expires is null or expires>=today),0) sellable,
    coalesce(sum(available+reserved+quarantine) filter(where expires between today and today+7),0) soon,
    min(expires) filter(where expires between today and today+7 and available+reserved+quarantine>0) nearest,
    coalesce(sum(expired+case when expires<today then available+reserved+quarantine else 0 end),0) overdue,
    coalesce(sum(damaged),0) damage into totals
   from bia.stock_lots where organization_id=j.organization_id and location_id=j.location_id and variant_id=j.variant_id;
   for rule in select * from (values
    ('stockout',totals.sellable=0,totals.sellable,null::date),
    ('low',totals.sellable>0 and totals.sellable<=threshold,totals.sellable,null::date),
    ('expiring',totals.soon>0,totals.soon,totals.nearest),
    ('expired',totals.overdue>0,totals.overdue,null::date),
    ('damaged',totals.damage>0,totals.damage,null::date)
   ) as checks(cause,breach,qty,expiry) loop
    if rule.breach then
     insert into bia.stock_alerts(organization_id,location_id,variant_id,cause,quantity,minimum,expiry,event_id)
      values(j.organization_id,j.location_id,j.variant_id,rule.cause,rule.qty,threshold,rule.expiry,j.event_id)
      on conflict(organization_id,location_id,variant_id,cause) where resolved_at is null
      do update set quantity=excluded.quantity,minimum=excluded.minimum,expiry=excluded.expiry,checked_at=now();
    else
     update bia.stock_alerts set state='resolved',resolved_at=now(),checked_at=now()
      where organization_id=j.organization_id and location_id=j.location_id and variant_id=j.variant_id
       and cause=rule.cause and resolved_at is null;
    end if;
   end loop;
   update bia.stock_jobs set due=(today+1)::timestamp at time zone zone,attempts=0,failure=null,checked_at=now()
    where organization_id=j.organization_id and location_id=j.location_id and variant_id=j.variant_id;
  exception when others then
   update bia.stock_jobs set attempts=attempts+1,failure=sqlstate,due=now()+interval '30 seconds'*power(2,attempts)
    where organization_id=j.organization_id and location_id=j.location_id and variant_id=j.variant_id;
  end;
 end loop;
 return processed;
end $$;
revoke all on function bia.check_stock_jobs() from public;
grant execute on function bia.check_stock_jobs() to bia_runtime;

-- Membership is rechecked on every request, including reads of historical alerts.
create function bia.alerts(p_actor uuid,op text,data jsonb)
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
   where organization_id=org and location_id=any(sites) and id=target for update;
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
 ), filtered as (
  select * from visible where case mode when 'resolved' then resolved_at is not null
   when 'unread' then resolved_at is null and read_at is null else resolved_at is null end
 ), entries as (
  select a.id,a.state,a.cause,a.quantity,a.minimum,a.expiry,a.opened_at,a.checked_at,a.resolved_at,
   a.read_at,l.name as location,v.sku,p.name,p.unit,
   case when a.cause in ('expired','stockout') then 'High' when a.cause='damaged' then 'Low' else 'Medium' end as severity
  from filtered a join bia.locations l on l.organization_id=org and l.id=a.location_id
  join bia.variants v on v.organization_id=org and v.id=a.variant_id
  join bia.products p on p.organization_id=org and p.id=v.product_id
  order by a.resolved_at desc nulls last,case when a.cause in ('expired','stockout') then 0 when a.cause='damaged' then 2 else 1 end,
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