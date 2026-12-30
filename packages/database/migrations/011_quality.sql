-- A recall follows a variant and printed batch across all company sites.
create table bia.batch_recalls(
 organization_id uuid,variant_id uuid,batch text,id uuid default gen_random_uuid(),
 reason text not null,opened_by uuid not null,opened_at timestamptz not null default clock_timestamp(),
 closed_by uuid,closed_at timestamptz,closing_note text,
 primary key(organization_id,id),foreign key(organization_id,variant_id) references bia.variants
);
create unique index recall_live on bia.batch_recalls(organization_id,variant_id,batch) where closed_at is null;
create index stock_batch_trace on bia.stock_lots(organization_id,variant_id,batch);
create table bia.quality_records(
 organization_id uuid,location_id uuid,variant_id uuid,lot_id uuid,id uuid default gen_random_uuid(),
 actor uuid not null,request_id uuid not null,payload jsonb not null,created_at timestamptz not null default clock_timestamp(),
 primary key(organization_id,id),unique(organization_id,actor,request_id),
 foreign key(organization_id,location_id,variant_id,lot_id) references bia.stock_lots
);
create table bia.disposal_reviews(
 organization_id uuid,id uuid,decision_id uuid,lot_revision int not null,
 primary key(organization_id,id),
 foreign key(organization_id,id) references bia.quality_records,
 foreign key(organization_id,decision_id) references bia.quality_records
);
alter table bia.batch_recalls enable row level security;
alter table bia.quality_records enable row level security;
alter table bia.disposal_reviews enable row level security;
create trigger keep_quality_records before update or delete on bia.quality_records for each row execute function bia.keep_stock_events();

create function bia.refresh_recall(org uuid,site uuid,sku_id uuid) returns void language plpgsql set search_path=pg_catalog,bia as $$
declare units numeric;
begin
 select sum(l.available+l.reserved+l.quarantine+l.damaged+l.expired+l.transit) into units
 from bia.stock_lots l join bia.batch_recalls r using(organization_id,variant_id,batch)
 where l.organization_id=org and l.location_id=site and l.variant_id=sku_id and r.closed_at is null;
 if units is null then
  update bia.stock_alerts set state='resolved',resolved_at=now(),checked_at=now()
   where organization_id=org and location_id=site and variant_id=sku_id and cause='recall' and resolved_at is null;
 else
  insert into bia.stock_alerts(organization_id,location_id,variant_id,cause,quantity,minimum)
   values(org,site,sku_id,'recall',units,0)
   on conflict(organization_id,location_id,variant_id,cause) where resolved_at is null
   do update set quantity=excluded.quantity,checked_at=now();
 end if;
end $$;
revoke all on function bia.refresh_recall(uuid,uuid,uuid) from public;

-- Serialize new batches with recall creation, including lots first received at another site.
create function bia.batch_lock() returns trigger language plpgsql set search_path=pg_catalog,bia as $$
begin
 perform pg_advisory_xact_lock(hashtextextended(new.organization_id::text||new.variant_id::text||new.batch,13));
 return new;
end $$;
revoke all on function bia.batch_lock() from public;
create trigger batch_lock before insert on bia.stock_lots for each row execute function bia.batch_lock();

-- Apply the same rule to receipts, cancelled sales, released reservations and shipment receipts.
-- Reclassifications are separate ledger movements so reconciliation and historical reports agree.
create function bia.recall_guard() returns trigger language plpgsql set search_path=pg_catalog,bia as $$
declare lot bia.stock_lots; recall uuid;
begin
 if new.lot_id is null or new.event='recallHold' then return new;end if;
 select * into lot from bia.stock_lots where organization_id=new.organization_id and location_id=new.location_id
  and variant_id=new.variant_id and id=new.lot_id;
 select id into recall from bia.batch_recalls where organization_id=lot.organization_id and variant_id=lot.variant_id
  and batch=lot.batch and closed_at is null;
 if recall is null then return new;end if;
 if new.event in ('sale','dispatch','issue','reserve','transferReserve','clear') then
  raise exception 'RECALLED' using errcode='P1301';
 end if;
 if lot.available>0 then
  update bia.stock_lots set available=0,quarantine=quarantine+lot.available,revision=revision+1
   where organization_id=lot.organization_id and location_id=lot.location_id and variant_id=lot.variant_id and id=lot.id;
  insert into bia.stock_events(organization_id,location_id,variant_id,lot_id,actor,request_id,event,payload,source,destination,quantity)
   values(lot.organization_id,lot.location_id,lot.variant_id,lot.id,new.actor,gen_random_uuid(),'recallHold',
   jsonb_build_object('recallId',recall,'reason','Active batch recall'),'available','quarantine',lot.available);
 end if;
 perform bia.refresh_recall(lot.organization_id,lot.location_id,lot.variant_id);
 return new;
end $$;
revoke all on function bia.recall_guard() from public;
create trigger recall_guard after insert on bia.stock_events for each row execute function bia.recall_guard();

create function bia.quality_api(p_actor uuid,op text,data jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,bia as $$
declare
 org uuid:=(data->>'organizationId')::uuid;
 rid uuid:=(data->>'requestId')::uuid;
 site uuid:=(data->>'locationId')::uuid;
 lot_key uuid:=(data->>'lotId')::uuid;
 act text:=data->>'action'; note text:=trim(data->>'note');
 amount numeric:=(data->>'quantity')::numeric; bucket text:=data->>'bucket';
 rec_id uuid:=gen_random_uuid(); recall uuid; m bia.memberships; lot bia.stock_lots; prior bia.quality_records;
 allowed uuid[]; admin boolean; manager boolean; today date; row_lot bia.stock_lots; entry record;
begin
 select * into m from bia.memberships where organization_id=org and user_id=p_actor and active for share;
 if not found or m.staff_role='cashier' then raise insufficient_privilege; end if;
 admin:=m.staff_role in ('owner','admin');
 manager:=admin or m.staff_role in ('regional_manager','branch_manager','warehouse_manager');
 select array_agg(id) into allowed from bia.locations where organization_id=org and kind<>'retailer'
  and (m.location_id is null or id=m.location_id) and (m.region_id is null or region_id=m.region_id);
 if op='quality' then
  return jsonb_build_object('admin',admin,'manager',manager,'writer',manager or m.staff_role='inventory_staff',
  'lots',coalesce((select jsonb_agg(jsonb_build_object(
   'id',l.id,'site',l.location_id,'location',s.name,'variant',v.id,'sku',v.sku,'name',p.name,'unit',p.unit,'batch',l.batch,
   'expires',l.expires,'days',l.expires-(now() at time zone s.timezone)::date,'revision',l.revision,
   'available',case when e.overdue then 0 else l.available end,'reserved',l.reserved,'transit',l.transit,'damaged',l.damaged,
   'quarantine',case when e.overdue then 0 else l.quarantine end,
   'expired',l.expired+case when e.overdue then l.available+l.quarantine else 0 end,
   'recall',r.id,'reason',r.reason,'opened',r.opened_at,
   'passed',checks.passed,'failed',checks.failed,
   'invoices',case when r.id is not null and manager then (select jsonb_agg(distinct bill.invoice_no)
     from bia.pos_allocations a join bia.pos_receipts bill on bill.organization_id=org and bill.location_id=s.id and bill.id=a.receipt_id
     where a.organization_id=org and a.location_id=s.id and a.variant_id=v.id and a.lot_id=l.id and a.direction='sold') end,
   'sold',coalesce((select sum(case when a.direction='sold' then a.quantity else -a.quantity end) from bia.pos_allocations a
    where a.organization_id=org and a.location_id=s.id and a.variant_id=v.id and a.lot_id=l.id),0)
   ) order by r.id nulls last,l.expires nulls last,v.sku,l.batch,s.name)
   from bia.stock_lots l join bia.locations s on s.organization_id=org and s.id=l.location_id
   join bia.variants v on v.organization_id=org and v.id=l.variant_id join bia.products p on p.organization_id=org and p.id=v.product_id
   left join bia.batch_recalls r on r.organization_id=org and r.variant_id=v.id and r.batch=l.batch and r.closed_at is null
   cross join lateral (select coalesce(sum(quantity) filter(where event='clear'),0) passed,
     coalesce(sum(quantity) filter(where event='rejectInspection'),0) failed from bia.stock_events
     where organization_id=org and location_id=s.id and variant_id=v.id and lot_id=l.id) checks
   cross join lateral (select l.expires<(now() at time zone s.timezone)::date as overdue) e
   where l.organization_id=org and l.location_id=any(allowed)),'[]'),
   'reviews',coalesce((select jsonb_agg(jsonb_build_object('id',q.id,'lot',q.lot_id,'site',q.location_id,'note',q.payload->>'note',
   'quantity',q.payload->'quantity','bucket',q.payload->>'bucket','canReview',manager and q.actor<>p_actor))
   from bia.disposal_reviews d join bia.quality_records q using(organization_id,id)
   where d.organization_id=org and q.location_id=any(allowed) and d.decision_id is null),'[]'),
   'history',coalesce((select jsonb_agg(h) from (
    select q.created_at as "at",l.batch,s.name as location,v.sku,q.payload->>'action' as action,q.payload->>'note' as note,
     q.payload->'quantity' as quantity,f.display_name as actor
    from bia.quality_records q join bia.stock_lots l on l.organization_id=org and l.location_id=q.location_id and l.variant_id=q.variant_id and l.id=q.lot_id
    join bia.locations s on s.organization_id=org and s.id=q.location_id join bia.variants v on v.organization_id=org and v.id=q.variant_id
    left join bia.profiles f on f.id=q.actor where q.organization_id=org and q.location_id=any(allowed)
    order by q.created_at desc limit 50) h),'[]'));
 end if;

 if op<>'qualityUpdate' or not (manager or m.staff_role='inventory_staff') or rid is null
  or not coalesce(site=any(allowed),false) then raise insufficient_privilege;end if;
 if coalesce(length(note),0) not between 1 and 300 then raise check_violation;end if;
 perform pg_advisory_xact_lock(hashtextextended(org::text||p_actor::text||rid::text,0));
 select * into prior from bia.quality_records where organization_id=org and actor=p_actor and request_id=rid;
 if found then
  if prior.payload<>data then raise exception 'KEY_REUSED' using errcode='P6001';end if;
  return jsonb_build_object('id',prior.id);
 end if;
 select * into lot from bia.stock_lots where organization_id=org and location_id=site and id=lot_key;
 if not found then raise insufficient_privilege;end if;
 select (now() at time zone timezone)::date into today from bia.locations where organization_id=org and id=site;
 if act in ('recall','close') then
  if not admin then raise insufficient_privilege;end if;
  perform pg_advisory_xact_lock(hashtextextended(org::text||lot.variant_id::text||lot.batch,13));
  perform 1 from bia.stock_lots where organization_id=org and variant_id=lot.variant_id and batch=lot.batch order by location_id for update;
 else
  perform 1 from bia.stock_minimums where organization_id=org and location_id=site and variant_id=lot.variant_id for update;
 end if;
 select * into strict lot from bia.stock_lots where organization_id=org and location_id=site and id=lot_key for update;
 if act not in ('approve','reject') and lot.revision is distinct from (data->>'revision')::int then raise exception 'STALE' using errcode='P6003';end if;
 insert into bia.quality_records(organization_id,location_id,variant_id,lot_id,id,actor,request_id,payload)
 values(org,site,lot.variant_id,lot.id,rec_id,p_actor,rid,data);
 if act in ('recall','close') then
  if act='recall' then
   insert into bia.batch_recalls(organization_id,variant_id,batch,reason,opened_by) values(org,lot.variant_id,lot.batch,note,p_actor) returning id into recall;
  else
   update bia.batch_recalls set closed_by=p_actor,closed_at=clock_timestamp(),closing_note=note
    where organization_id=org and variant_id=lot.variant_id and batch=lot.batch and id=(data->>'recallId')::uuid and closed_at is null returning id into recall;
   if not found then raise exception 'STALE' using errcode='P6003';end if;
  end if;
  for row_lot in select * from bia.stock_lots where organization_id=org and variant_id=lot.variant_id and batch=lot.batch order by location_id loop
   insert into bia.stock_events(organization_id,location_id,variant_id,lot_id,actor,request_id,event,payload,quantity)
    values(org,row_lot.location_id,lot.variant_id,row_lot.id,p_actor,gen_random_uuid(),case when act='recall' then 'recallOpen' else 'recallClose' end,
     jsonb_build_object('reason',note,'recallId',recall),0);
   if act='close' then perform bia.refresh_recall(org,row_lot.location_id,lot.variant_id);end if;
  end loop;
 elsif act in ('quarantine','damage','clear','rejectInspection') then
  perform bia.inventory(p_actor,'stockMove',jsonb_build_object('organizationId',org,'locationId',site,'variantId',lot.variant_id,
    'lotId',lot.id,'requestId',rid,'action',act,'quantity',amount,'reason',note));
 elsif act='dispose' then
  if bucket is null or bucket not in ('damaged','expired','quarantine') or amount is null or amount<=0
    or amount<>round(amount,(select case when p.unit in ('kg','litre') then 3 else 0 end from bia.variants v join bia.products p
       on p.organization_id=org and p.id=v.product_id where v.organization_id=org and v.id=lot.variant_id)) then raise check_violation;end if;
  if lot.expires<today then
   if bucket='quarantine' then raise check_violation;end if;
   for entry in select * from (values ('available',lot.available),('quarantine',lot.quarantine)) z(bin,n) where n>0 loop
    insert into bia.stock_events(organization_id,location_id,variant_id,lot_id,actor,request_id,event,payload,source,destination,quantity)
    values(org,site,lot.variant_id,lot.id,p_actor,gen_random_uuid(),'expiry',jsonb_build_object('reason','Local expiry date passed'),entry.bin,'expired',entry.n);
   end loop;
   update bia.stock_lots set expired=expired+available+quarantine,available=0,quarantine=0,revision=revision+1
    where organization_id=org and location_id=site and variant_id=lot.variant_id and id=lot.id returning * into lot;
  end if;
  if (to_jsonb(lot)->>bucket)::numeric<amount then raise exception 'INSUFFICIENT' using errcode='P6007';end if;
  insert into bia.disposal_reviews(organization_id,id,lot_revision) values(org,rec_id,lot.revision);
 elsif act in ('approve','reject') then
  select q.* into prior from bia.quality_records q join bia.disposal_reviews d using(organization_id,id)
   where q.organization_id=org and q.location_id=site and q.lot_id=lot.id and q.id=(data->>'reviewId')::uuid and d.decision_id is null for update of d;
  if not found or prior.actor=p_actor or not manager then raise insufficient_privilege;end if;
  if act='approve' then
   if lot.revision<>(select lot_revision from bia.disposal_reviews where organization_id=org and id=prior.id) then
    raise exception 'STALE' using errcode='P6003';end if;
   bucket:=prior.payload->>'bucket';amount:=(prior.payload->>'quantity')::numeric;
   if (to_jsonb(lot)->>bucket)::numeric<amount then raise exception 'INSUFFICIENT' using errcode='P6007';end if;
   execute format('update bia.stock_lots set %1$I=%1$I-$1,revision=revision+1 where organization_id=$2 and location_id=$3 and variant_id=$4 and id=$5',bucket)
     using amount,org,site,lot.variant_id,lot.id;
   insert into bia.stock_events(organization_id,location_id,variant_id,lot_id,actor,request_id,event,payload,source,quantity)
    values(org,site,lot.variant_id,lot.id,p_actor,rid,'dispose',jsonb_build_object('reason',note,'reviewId',prior.id),bucket,amount);
  end if;
  update bia.disposal_reviews set decision_id=rec_id where organization_id=org and id=prior.id;
 else raise check_violation;end if;
 return jsonb_build_object('id',rec_id);
end $$;
revoke all on function bia.quality_api(uuid,text,jsonb) from public;
grant execute on function bia.quality_api(uuid,text,jsonb) to bia_runtime;

-- Keep active recalls at the top of the existing scoped inbox.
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