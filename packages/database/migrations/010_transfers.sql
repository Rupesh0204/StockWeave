create table bia.transfers (
 organization_id uuid,id uuid default gen_random_uuid(),source_id uuid not null,destination_id uuid not null,
 variant_id uuid not null,quantity numeric(16,3) not null check(quantity>0),requester uuid not null,
 state text not null default 'requested' check(state in ('requested','approved','rejected','cancelled','shipped','partial','received')),
 revision integer not null default 0,created_at timestamptz not null default now(),eta timestamptz,
 primary key(organization_id,id),check(source_id<>destination_id),
 foreign key(organization_id,source_id) references bia.locations,
 foreign key(organization_id,destination_id) references bia.locations,
 foreign key(organization_id,variant_id) references bia.variants
);
create table bia.transfer_lots (
 organization_id uuid,transfer_id uuid,source_lot uuid,destination_lot uuid,
 quantity numeric(16,3) not null check(quantity>0),accepted numeric(16,3) not null default 0,
 held numeric(16,3) not null default 0,disputed numeric(16,3) not null default 0,
 check(accepted>=0 and held>=0 and disputed>=0 and accepted+held+disputed<=quantity),
 primary key(organization_id,transfer_id,source_lot),
 foreign key(organization_id,transfer_id) references bia.transfers
);
create index transfer_source on bia.transfer_lots(organization_id,source_lot);
create index transfer_dest on bia.transfer_lots(organization_id,destination_lot);
create table bia.transfer_log(
 organization_id uuid,transfer_id uuid,actor uuid,request_id uuid,payload jsonb not null,
 happened_at timestamptz not null default clock_timestamp(),
 primary key(organization_id,actor,request_id),
 foreign key(organization_id,transfer_id) references bia.transfers
);
create index shipment_history on bia.transfer_log(organization_id,transfer_id,happened_at);
create trigger keep_transfer_log before update or delete on bia.transfer_log for each row execute function bia.keep_stock_events();
alter table bia.transfers enable row level security;
alter table bia.transfer_lots enable row level security;
alter table bia.transfer_log enable row level security;

-- Generic releases and inbound receipts cannot consume committed shipment quantities.
create function bia.guard_transfer() returns trigger language plpgsql set search_path=pg_catalog,bia as $$
begin
 if new.reserved<old.reserved and new.reserved<(select coalesce(sum(b.quantity),0) from bia.transfer_lots b
  join bia.transfers t using(organization_id) where t.id=b.transfer_id and t.state='approved'
  and b.organization_id=new.organization_id and t.source_id=new.location_id and t.variant_id=new.variant_id and b.source_lot=new.id)
 or new.transit<old.transit and new.transit<(select coalesce(sum(b.quantity-b.accepted-b.held),0) from bia.transfer_lots b
  join bia.transfers t using(organization_id) where t.id=b.transfer_id and t.state in ('shipped','partial')
  and b.organization_id=new.organization_id and t.destination_id=new.location_id and t.variant_id=new.variant_id and b.destination_lot=new.id)
 then raise exception 'COMMITTED' using errcode='P1201'; end if;
 return new;
end $$;
revoke all on function bia.guard_transfer() from public;
create trigger guard_transfer before update of reserved,transit on bia.stock_lots for each row execute function bia.guard_transfer();

create function bia.transfers_api(p_actor uuid,op text,data jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,bia as $$
declare
 org uuid:=(data->>'organizationId')::uuid;
 rid uuid:=(data->>'requestId')::uuid;
 act text:=data->>'action';
 m bia.memberships; t bia.transfers; prev bia.transfer_log; src bia.locations; dst bia.locations;
 wide boolean; can_src boolean; can_dst boolean; can_review boolean;
 lot bia.stock_lots; b bia.transfer_lots; inbound uuid; hours int; arrival timestamptz; local_now timestamp;
 usable date; remaining numeric; n numeric; bin text; reason jsonb; precision_digits int; active_product boolean;
 ok numeric:=coalesce((data->>'accepted')::numeric,0);
 held_qty numeric:=coalesce((data->>'held')::numeric,0);
 missing numeric:=coalesce((data->>'disputed')::numeric,0);
begin
 select * into m from bia.memberships where organization_id=org and user_id=p_actor and active for share;
 if not found or m.staff_role not in ('owner','admin','regional_manager','branch_manager','warehouse_manager') then raise insufficient_privilege;end if;
 wide:=m.staff_role in ('owner','admin');
 if op='transfers' then
  return jsonb_build_object(
   'routes',coalesce((select jsonb_agg(jsonb_build_object('sourceId',s.id,'destinationId',d.id,'source',s.name,'destination',d.name,'hours',r.transit_hours) order by d.name,s.name)
    from bia.supply_links r join bia.locations s on s.organization_id=org and s.id=r.source_id
    join bia.locations d on d.organization_id=org and d.id=r.destination_id
    where r.organization_id=org and s.kind<>'retailer' and d.kind<>'retailer' and s.status='operating' and d.status='operating'
    and (wide or m.location_id=d.id or m.region_id=d.region_id)),'[]'),
   'items',coalesce((select jsonb_agg(jsonb_build_object('id',v.id,'sku',v.sku,'name',p.name,'unit',p.unit) order by v.sku)
    from bia.variants v join bia.products p on p.organization_id=org and p.id=v.product_id where v.organization_id=org and p.active),'[]'),
   'orders',coalesce((select jsonb_agg(jsonb_build_object(
    'id',x.id,'state',x.state,'source',s.name,'destination',d.name,'sku',v.sku,'unit',p.unit,'quantity',x.quantity,
    'revision',x.revision,'eta',x.eta,'created',x.created_at,'mine',x.requester=p_actor,
    'review',x.requester<>p_actor and (wide or (s.region_id=m.region_id and d.region_id=m.region_id)),
    'cancel',wide or x.requester=p_actor or (s.region_id=m.region_id and d.region_id=m.region_id),
    'send',wide or m.location_id=s.id or m.region_id=s.region_id,
    'receive',wide or m.location_id=d.id or m.region_id=d.region_id,
    'history',(select jsonb_agg(jsonb_build_object('action',h.payload->>'action','note',h.payload->>'note','at',h.happened_at,
       'accepted',h.payload->'accepted','held',h.payload->'held','disputed',h.payload->'disputed') order by h.happened_at)
       from bia.transfer_log h where h.organization_id=org and h.transfer_id=x.id),
    'lots',coalesce((select jsonb_agg(jsonb_build_object('id',a.source_lot,'batch',l.batch,'expires',l.expires,'quantity',a.quantity,
       'accepted',a.accepted,'held',a.held,'disputed',a.disputed) order by l.expires,l.batch)
       from bia.transfer_lots a join bia.stock_lots l on l.organization_id=org and l.location_id=s.id and l.variant_id=x.variant_id and l.id=a.source_lot
       where a.organization_id=org and a.transfer_id=x.id),'[]')
    ) order by x.created_at desc) from bia.transfers x join bia.locations s on s.organization_id=org and s.id=x.source_id
    join bia.locations d on d.organization_id=org and d.id=x.destination_id join bia.variants v on v.organization_id=org and v.id=x.variant_id
    join bia.products p on p.organization_id=org and p.id=v.product_id
    where x.organization_id=org and (wide or m.location_id in (s.id,d.id) or m.region_id in (s.region_id,d.region_id))),'[]'));
 end if;
 if op<>'transferUpdate' or rid is null or act is null then raise insufficient_privilege; end if;
 perform pg_advisory_xact_lock(hashtextextended(org::text||p_actor::text||rid::text,0));
 select * into prev from bia.transfer_log where organization_id=org and actor=p_actor and request_id=rid;
 if found then
  if prev.payload<>data then raise exception 'KEY_REUSED' using errcode='P6001'; end if;
  return jsonb_build_object('id',prev.transfer_id);
 end if;
 if act='request' then
  t.id:=gen_random_uuid(); t.source_id:=(data->>'sourceId')::uuid;t.destination_id:=(data->>'destinationId')::uuid;
  t.quantity:=(data->>'quantity')::numeric;t.variant_id:=(data->>'variantId')::uuid;
 else
  select * into t from bia.transfers where organization_id=org and id=(data->>'transferId')::uuid for update;
  if not found then raise insufficient_privilege; end if;
 end if;
 perform 1 from bia.locations where organization_id=org and id in (t.source_id,t.destination_id) order by id for update;
 select * into src from bia.locations where organization_id=org and id=t.source_id and kind<>'retailer';
 select * into dst from bia.locations where organization_id=org and id=t.destination_id and kind<>'retailer';
 can_src:=wide or coalesce(m.location_id=src.id or m.region_id=src.region_id,false);
 can_dst:=wide or coalesce(m.location_id=dst.id or m.region_id=dst.region_id,false);
 can_review:=wide or (m.staff_role='regional_manager' and can_src and can_dst);
 if src.id is null or dst.id is null or not(can_src or can_dst) then raise insufficient_privilege;end if;
 if act<>'request' and t.revision is distinct from (data->>'revision')::int then raise exception 'STALE' using errcode='P6003';end if;
 select case when p.unit in ('kg','litre') then 3 else 0 end,p.active into precision_digits,active_product
  from bia.variants v join bia.products p on p.organization_id=org and p.id=v.product_id where v.organization_id=org and v.id=t.variant_id for share of v,p;
 if not found then raise insufficient_privilege;end if;
 reason:=jsonb_build_object('transferId',t.id,'reason','Transfer '||t.id::text||' · '||act);

 if act in ('request','approve','dispatch') then
  if act='request' and not can_dst or act='approve' and (not can_review or t.requester=p_actor) or act='dispatch' and not can_src then raise insufficient_privilege;end if;
  if src.status<>'operating' or dst.status<>'operating' or not active_product then raise exception 'SITE_INACTIVE' using errcode='P6002';end if;
  select transit_hours into hours from bia.supply_links where organization_id=org and source_id=src.id and destination_id=dst.id for share;
  if not found then raise exception 'ROUTE' using errcode='P1202';end if;
  if act<>'request' and dst.capacity is not null and dst.capacity<t.quantity+
    (select coalesce(sum(available+reserved+quarantine+expired+damaged+transit),0) from bia.stock_lots where organization_id=org and location_id=dst.id)
    +(select coalesce(sum(quantity),0) from bia.transfers where organization_id=org and destination_id=dst.id and state='approved' and id<>t.id)
  then raise exception 'CAPACITY' using errcode='P1203';end if;
  local_now:=now() at time zone src.timezone;
  select greatest(now(),((local_now::date+i)+src.opens) at time zone src.timezone)+make_interval(hours=>hours) into arrival
   from generate_series(0,7) days(i) where extract(isodow from local_now::date+i)=any(src.working_days)
   and (i>0 or local_now::time<=src.dispatch_cutoff) order by i limit 1;
  if act='dispatch' then arrival:=now()+make_interval(hours=>hours);end if;
  usable:=greatest((arrival at time zone src.timezone)::date,(arrival at time zone dst.timezone)::date);
 end if;
 if act='request' then
  if t.quantity<=0 or t.quantity<>round((data->>'quantity')::numeric,precision_digits) or t.quantity<>(data->>'quantity')::numeric then raise check_violation;end if;
  insert into bia.transfers(organization_id,id,source_id,destination_id,variant_id,quantity,requester)
   values(org,t.id,src.id,dst.id,t.variant_id,t.quantity,p_actor);
 elsif act='reject' and t.state='requested' then
  if not can_review or t.requester=p_actor then raise insufficient_privilege;end if;
  update bia.transfers set state='rejected' where organization_id=org and id=t.id;
 elsif act='approve' and t.state='requested' then
  perform 1 from bia.stock_minimums where organization_id=org and location_id=src.id and variant_id=t.variant_id for update;
  remaining:=t.quantity;
  for lot in select * from bia.stock_lots where organization_id=org and location_id=src.id and variant_id=t.variant_id
    and available>0 and (expires is null or expires>=usable) order by expires nulls last,created_at,id for update loop
   n:=least(remaining,lot.available);
   insert into bia.transfer_lots(organization_id,transfer_id,source_lot,quantity) values(org,t.id,lot.id,n);
   update bia.stock_lots set available=available-n,reserved=reserved+n,revision=revision+1
    where organization_id=org and location_id=src.id and variant_id=t.variant_id and id=lot.id;
   insert into bia.stock_events(organization_id,location_id,variant_id,lot_id,actor,request_id,event,payload,source,destination,quantity)
    values(org,src.id,t.variant_id,lot.id,p_actor,gen_random_uuid(),'transferReserve',reason,'available','reserved',n);
   remaining:=remaining-n;exit when remaining=0;
  end loop;
  if remaining>0 or (select coalesce(sum(available),0) from bia.stock_lots where organization_id=org and location_id=src.id and variant_id=t.variant_id
   and (expires is null or expires>=usable)) < (select minimum from bia.stock_minimums where organization_id=org and location_id=src.id and variant_id=t.variant_id)
   then raise exception 'INSUFFICIENT' using errcode='P6007';end if;
  update bia.transfers set state='approved',eta=arrival where organization_id=org and id=t.id;
 elsif (act='cancel' and t.state in ('requested','approved')) or (act='dispatch' and t.state='approved') then
  if act='cancel' and not can_review and t.requester<>p_actor then raise insufficient_privilege;end if;
  update bia.transfers set state=case when act='cancel' then 'cancelled' else 'shipped' end,eta=arrival where organization_id=org and id=t.id;
  if act='dispatch' then
   insert into bia.stock_minimums values(org,dst.id,t.variant_id,0) on conflict do nothing;

  end if;
  for b in select * from bia.transfer_lots where organization_id=org and transfer_id=t.id order by source_lot loop
   select * into strict lot from bia.stock_lots where organization_id=org and location_id=src.id and variant_id=t.variant_id and id=b.source_lot for update;
   n:=b.quantity;
   if act='dispatch' and lot.expires<usable then raise exception 'EXPIRED' using errcode='P6006';end if;
   bin:=case when act='dispatch' then null when lot.expires<(now() at time zone src.timezone)::date then 'expired' else 'available' end;
   update bia.stock_lots set reserved=reserved-n,available=available+case when bin='available' then n else 0 end,
    expired=expired+case when bin='expired' then n else 0 end,revision=revision+1
    where organization_id=org and location_id=src.id and variant_id=t.variant_id and id=lot.id;
   insert into bia.stock_events(organization_id,location_id,variant_id,lot_id,actor,request_id,event,payload,source,destination,quantity)
    values(org,src.id,t.variant_id,lot.id,p_actor,gen_random_uuid(),case when act='dispatch' then 'dispatch' else 'transferRelease' end,reason,'reserved',bin,n);
   if act='dispatch' then
    insert into bia.stock_lots(organization_id,location_id,variant_id,batch,expires,cost_minor,transit,revision)
     values(org,dst.id,t.variant_id,lot.batch,lot.expires,lot.cost_minor,n,1)
     on conflict(organization_id,location_id,variant_id,batch) do update set transit=bia.stock_lots.transit+excluded.transit,revision=bia.stock_lots.revision+1
     where bia.stock_lots.expires is not distinct from excluded.expires and bia.stock_lots.cost_minor=excluded.cost_minor returning id into inbound;
    if not found then raise exception 'BATCH_CONFLICT' using errcode='P1204';end if;
    update bia.transfer_lots set destination_lot=inbound where organization_id=org and transfer_id=t.id and source_lot=lot.id;
    insert into bia.stock_events(organization_id,location_id,variant_id,lot_id,actor,request_id,event,payload,destination,quantity)
     values(org,dst.id,t.variant_id,inbound,p_actor,gen_random_uuid(),'transferIncoming',reason,'transit',n);
   end if;
  end loop;
 elsif act='receive' and t.state in ('shipped','partial') then
  if not can_dst then raise insufficient_privilege;end if;
  select * into b from bia.transfer_lots where organization_id=org and transfer_id=t.id and source_lot=(data->>'lotId')::uuid;
  if not found or least(ok,held_qty,missing)<0 or ok+held_qty+missing<=0 or ok+held_qty+missing>b.quantity-b.accepted-b.held
   or ok<>round(ok,precision_digits) or held_qty<>round(held_qty,precision_digits) or missing<>round(missing,precision_digits)
   or (missing+held_qty>0 and coalesce(trim(data->>'note'),'')='') then raise check_violation;end if;
  select * into strict lot from bia.stock_lots where organization_id=org and location_id=dst.id and variant_id=t.variant_id and id=b.destination_lot for update;
  update bia.transfer_lots set accepted=accepted+ok,held=held+held_qty,disputed=missing where organization_id=org and transfer_id=t.id and source_lot=b.source_lot;
  for n,bin in select * from (values(ok,'available'),(held_qty,'quarantine')) z(amount,bucket) where amount>0 loop
    if lot.expires<(now() at time zone dst.timezone)::date then bin:='expired';end if;
    execute format('update bia.stock_lots set transit=transit-$1,%1$I=%1$I+$1,revision=revision+1 where organization_id=$2 and location_id=$3 and variant_id=$4 and id=$5',bin)
     using n,org,dst.id,t.variant_id,lot.id;
    insert into bia.stock_events(organization_id,location_id,variant_id,lot_id,actor,request_id,event,payload,source,destination,quantity)
     values(org,dst.id,t.variant_id,lot.id,p_actor,gen_random_uuid(),'transferReceipt',reason,'transit',bin,n);
  end loop;
  update bia.transfers set state=case when exists(select from bia.transfer_lots where organization_id=org and transfer_id=t.id and quantity>accepted+held) then 'partial' else 'received' end
   where organization_id=org and id=t.id;
 else raise exception 'STALE' using errcode='P6003';
 end if;
 update bia.transfers set revision=revision+1 where organization_id=org and id=t.id;
 insert into bia.transfer_log(organization_id,transfer_id,actor,request_id,payload) values(org,t.id,p_actor,rid,data);
 return jsonb_build_object('id',t.id);
end $$;
revoke all on function bia.transfers_api(uuid,text,jsonb) from public;
grant execute on function bia.transfers_api(uuid,text,jsonb) to bia_runtime;

-- Account for approved deliveries before dispatch moves them into the transit bucket.
alter function bia.supply_map(uuid,jsonb) rename to supply_snapshot;
revoke all on function bia.supply_snapshot(uuid,jsonb) from bia_runtime;
create function bia.supply_map(p_actor uuid,data jsonb)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,bia as $$
declare
 snapshot jsonb:=bia.supply_snapshot(p_actor,data);
 room numeric:=(snapshot->>'room')::numeric;
 pending numeric;
begin
 if room is null then return snapshot; end if;
 select coalesce(sum(quantity),0) into pending from bia.transfers
  where organization_id=(data->>'organizationId')::uuid and destination_id=(snapshot->>'destination')::uuid and state='approved';
 return snapshot||jsonb_build_object('room',greatest(0,room-pending));
end $$;
revoke all on function bia.supply_map(uuid,jsonb) from public;
grant execute on function bia.supply_map(uuid,jsonb) to bia_runtime;
