-- Every lot belongs to a single location. Transit is incoming supply, not physical stock.
create table bia.stock_lots (
 organization_id uuid not null, location_id uuid not null, variant_id uuid not null,
 id uuid default gen_random_uuid(), batch text not null check(length(batch) between 1 and 64),
 expires date, cost_minor integer not null check(cost_minor>=0),
 available numeric(16,3) not null default 0 check(available>=0),
 reserved numeric(16,3) not null default 0 check(reserved>=0),
 quarantine numeric(16,3) not null default 0 check(quarantine>=0),
 damaged numeric(16,3) not null default 0 check(damaged>=0),
 expired numeric(16,3) not null default 0 check(expired>=0),
 transit numeric(16,3) not null default 0 check(transit>=0),
 revision integer not null default 0,
 created_at timestamptz not null default now(),
 primary key(organization_id,location_id,variant_id,id),
 unique(organization_id,location_id,variant_id,batch),
 foreign key(organization_id,location_id) references bia.locations,
 foreign key(organization_id,variant_id) references bia.variants
);
create table bia.stock_minimums(
 organization_id uuid,location_id uuid,variant_id uuid,
 minimum numeric(16,3) not null check(minimum>=0),
 primary key(organization_id,location_id,variant_id),
 foreign key(organization_id,location_id) references bia.locations,
 foreign key(organization_id,variant_id) references bia.variants
);
create table bia.stock_events(
 organization_id uuid, location_id uuid, variant_id uuid, lot_id uuid,
 id uuid default gen_random_uuid(), actor uuid not null, request_id uuid not null,
 event text not null, payload jsonb not null,
 source text, destination text, quantity numeric(16,3) not null check(quantity>=0),
 happened_at timestamptz not null default clock_timestamp(),
 primary key(organization_id,id),unique(organization_id,actor,request_id),
 foreign key(organization_id,location_id,variant_id) references bia.stock_minimums,
 foreign key(organization_id,location_id,variant_id,lot_id) references bia.stock_lots
);
create index stock_history on bia.stock_events(organization_id,location_id,happened_at desc);
create index lot_history on bia.stock_events(organization_id,location_id,variant_id,lot_id);
create table bia.stock_reviews(
 organization_id uuid, id uuid, state text not null default 'pending' check(state in ('pending','approved','rejected')),
 revision integer not null, decision uuid,
 primary key(organization_id,id),
 foreign key(organization_id,id) references bia.stock_events,
 foreign key(organization_id,decision) references bia.stock_events
);
alter table bia.stock_lots enable row level security;
alter table bia.stock_events enable row level security;
alter table bia.stock_minimums enable row level security;
alter table bia.stock_reviews enable row level security;
-- No direct table grants. The event ledger is append-only, including for corrections.
create function bia.keep_stock_events() returns trigger language plpgsql as $$
begin raise exception 'Stock events are immutable'; end $$;
create trigger keep_stock_events before update or delete on bia.stock_events
for each row execute function bia.keep_stock_events();

create function bia.inventory(p_actor uuid, op text, data jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,bia as $$
declare
 org uuid := (data->>'organizationId')::uuid;
 site uuid := (data->>'locationId')::uuid;
 sku_id uuid := (data->>'variantId')::uuid;
 lot_id_input uuid := (data->>'lotId')::uuid;
 rid uuid := (data->>'requestId')::uuid;
 action text := data->>'action';
 code text := upper(trim(data->>'batch'));
 expiry date := (data->>'expires')::date;
 qty numeric := (data->>'quantity')::numeric;
 src text; dst text;
 loc bia.locations;
 member bia.memberships;
 lot bia.stock_lots;
 prior bia.stock_events;
 review bia.stock_reviews;
 product bia.products;
 cost integer;
 manager boolean;
 writer boolean;
 today date;
 event_id uuid;
 bucket text;
begin
 select * into loc from bia.locations where organization_id=org and id=site and kind<>'retailer' for share;
 if not found then raise insufficient_privilege; end if;
 select * into member from bia.memberships where user_id=p_actor and organization_id=org and active
  and (location_id is null or location_id=site) and (region_id is null or region_id=loc.region_id) for share;
 if not found then raise insufficient_privilege; end if;
 today:=(now() at time zone loc.timezone)::date;
 manager:=member.staff_role in ('owner','admin','regional_manager','branch_manager','warehouse_manager');
 writer:=manager or member.staff_role='inventory_staff';
 if op='inventory' then
   return (with lots as (
     select l.*,coalesce(l.expires<today,false) as overdue from bia.stock_lots l where l.organization_id=org and l.location_id=site
   ), totals as (
     select variant_id,sum(case when overdue then 0 else available end) sellable from lots group by variant_id
   ), directory as (
     select v.id,v.sku,v.size,v.color,v.style,p.name,p.currency,p.unit,p.shelf_days,p.active,
      coalesce(t.sellable,0) available_qty,coalesce(m.minimum,0) minimum
     from bia.variants v join bia.products p on p.id=v.product_id and p.organization_id=org
     left join totals t on t.variant_id=v.id
     left join bia.stock_minimums m on m.organization_id=org and m.variant_id=v.id and m.location_id=site
     where v.organization_id=org and (p.active or t.variant_id is not null)
   )
   select jsonb_build_object('today',today,'operating',loc.status='operating','manager',manager,'writer',writer,
    'items',coalesce((select jsonb_agg(jsonb_build_object('id',d.id,'sku',d.sku,'name',d.name,'size',d.size,'color',d.color,'style',d.style,
      'unit',d.unit,'active',d.active,'currency',d.currency,'shelfDays',d.shelf_days,'minimum',d.minimum,
      'available',d.available_qty,'low',d.available_qty<=d.minimum) order by d.name,d.sku) from directory d),'[]'),
    'lots',coalesce((select jsonb_agg(jsonb_build_object('id',l.id,'variantId',l.variant_id,'batch',l.batch,'expires',l.expires,'revision',l.revision,
      'available',case when overdue then 0 else available end,'reserved',case when overdue then 0 else reserved end,
      'quarantine',case when overdue then 0 else quarantine end,'damaged',damaged,
      'expired',expired+case when overdue then available+reserved+quarantine else 0 end,'transit',transit,
      'valueMinor',case when manager then round((available+reserved+quarantine+damaged+expired)*cost_minor) end)
      order by l.expires nulls last,l.created_at) from lots l),'[]'),
    'reviews',coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'variantId',e.variant_id,'lotId',e.lot_id,'type',e.event,
      'reason',e.payload->>'reason','bucket',e.payload->>'bucket','delta',case when e.source is null then e.quantity else -e.quantity end,
      'canApprove',manager and p_actor<>e.actor and r.revision=l.revision,
      'canReject',manager and p_actor<>e.actor,'stale',r.revision<>l.revision,'author',p.display_name) order by e.happened_at)
      from bia.stock_reviews r join bia.stock_events e on e.organization_id=r.organization_id and e.id=r.id
      join lots l on l.id=e.lot_id left join bia.profiles p on p.id=e.actor
      where r.organization_id=org and e.location_id=site and r.state='pending' and writer),'[]')));
 elsif op='stockHistory' then
   return (select coalesce(jsonb_agg(row_to_json(h)),'[]') from (
    select e.id,e.event,e.source,e.destination,e.quantity,e.payload->>'reason' as reason,e.happened_at as "at",
     coalesce(p.display_name,'Former employee') as actor,l.batch,v.sku,e.payload->>'reviewId' as "reviewId"
    from bia.stock_events e join bia.variants v on v.id=e.variant_id and v.organization_id=org
    left join bia.profiles p on p.id=e.actor
    left join bia.stock_lots l on l.organization_id=org and l.location_id=site and l.variant_id=v.id and l.id=e.lot_id
    where e.organization_id=org and e.location_id=site and (sku_id is null or e.variant_id=sku_id)
    order by e.happened_at desc,e.id desc limit 25 offset 25*coalesce((data->>'page')::int,0)) h);
 elsif op='stockCheck' then
   if not manager then raise insufficient_privilege; end if;
   return (with deltas as (
    select e.lot_id,entry.bin,sum(entry.delta) as expected from bia.stock_events e
    cross join lateral (values (e.source,-e.quantity),(e.destination,e.quantity)) entry(bin,delta)
    where e.organization_id=org and e.location_id=site and e.event not in ('count','adjust','reject','minimum')
    group by e.lot_id,entry.bin
   ) select jsonb_build_object('lots',count(distinct l.id),'mismatches',count(*) filter(where coalesce(d.expected,0)<>actual.qty))
    from bia.stock_lots l cross join lateral (values ('available',l.available),('reserved',l.reserved),('quarantine',l.quarantine),
     ('damaged',l.damaged),('expired',l.expired),('transit',l.transit)) actual(bin,qty)
    left join deltas d on d.lot_id=l.id and d.bin=actual.bin where l.organization_id=org and l.location_id=site);
 end if;
 if op<>'stockMove' or not writer or rid is null then raise insufficient_privilege; end if;
 -- Serialize retries before inspecting balances. Distinct operations lock only the selected SKU at this site.
 perform pg_advisory_xact_lock(hashtextextended(org::text||p_actor::text||rid::text,0));
 select * into prior from bia.stock_events where organization_id=org and actor=p_actor and request_id=rid;
 if found then
   if prior.payload<>data then raise exception 'KEY_REUSED' using errcode='P6001'; end if;
   return jsonb_build_object('id',prior.id);
 end if;
 if loc.status<>'operating' then raise exception 'SITE_INACTIVE' using errcode='P6002'; end if;
 select v.cost_minor into cost from bia.variants v where v.organization_id=org and v.id=sku_id for share;
 if not found then raise insufficient_privilege; end if;
 select p.* into product from bia.products p join bia.variants v on p.id=v.product_id and p.organization_id=v.organization_id
  where v.id=sku_id and v.organization_id=org for share of p;
 if qty is null or abs(qty)>1000000000 or qty<>round(qty,case when product.unit in ('kg','litre') then 3 else 0 end) then raise check_violation; end if;
 insert into bia.stock_minimums values(org,site,sku_id,0) on conflict do nothing;
 perform 1 from bia.stock_minimums where organization_id=org and location_id=site and variant_id=sku_id for update;
 if action='minimum' then
   if not manager then raise insufficient_privilege; end if;
   update bia.stock_minimums set minimum=qty where organization_id=org and location_id=site and variant_id=sku_id;
 elsif action in ('approve','reject') then
   select * into prior from bia.stock_events where organization_id=org and location_id=site and variant_id=sku_id and id=(data->>'reviewId')::uuid;
   if not found or not manager or prior.actor=p_actor then raise insufficient_privilege; end if;
   select * into review from bia.stock_reviews where organization_id=org and id=prior.id and state='pending' for update;
   if not found then raise exception 'STALE' using errcode='P6003'; end if;
   lot_id_input:=prior.lot_id;
   qty:=prior.quantity;
   src:=prior.source; dst:=prior.destination;
 elsif action in ('opening','receipt','incoming','inspect') then
   if not product.active or code is null or qty<=0 or (product.shelf_days is not null and expiry is null) then raise check_violation; end if;
   if action='opening' and exists(select 1 from bia.stock_lots where organization_id=org and location_id=site and variant_id=sku_id and batch=code)
    then raise exception 'ALREADY_OPEN' using errcode='P6004'; end if;
   insert into bia.stock_lots(organization_id,location_id,variant_id,batch,expires,cost_minor)
     values(org,site,sku_id,code,expiry,cost) on conflict do nothing;
   select id into lot_id_input from bia.stock_lots where organization_id=org and location_id=site and variant_id=sku_id and batch=code and expires is not distinct from expiry;
   if not found then raise exception 'EXPIRY_CONFLICT' using errcode='P6005'; end if;
   dst:=case when action='incoming' then 'transit' when expiry<today then 'expired' when action='inspect' then 'quarantine' else 'available' end;
 elsif action='issue' then src:='available';
 elsif action='reserve' then src:='available';dst:='reserved';
 elsif action='release' then src:='reserved';dst:='available';
 elsif action='quarantine' then src:='available';dst:='quarantine';
 elsif action='clear' then src:='quarantine';dst:='available';
 elsif action='damage' then src:='available';dst:='damaged';
 elsif action='rejectInspection' then src:='quarantine';dst:='damaged';
 elsif action='arrive' then src:='transit';dst:='available';
 elsif action not in ('count','adjust') then raise check_violation;
 end if;
 if action<>'minimum' then
   select * into lot from bia.stock_lots where organization_id=org and location_id=site and variant_id=sku_id and id=lot_id_input for update;
   if not found then raise insufficient_privilege; end if;
   -- At the first write after local expiry, record the reclassification explicitly.
   if lot.expires<today and action<>'reject' and lot.available+lot.reserved+lot.quarantine>0 then
     insert into bia.stock_events(organization_id,location_id,variant_id,lot_id,actor,request_id,event,payload,source,destination,quantity)
       select org,site,sku_id,lot.id,p_actor,gen_random_uuid(),'expiry',jsonb_build_object('reason','Local expiry date passed'),b,'expired',n
       from (values ('available',lot.available),('reserved',lot.reserved),('quarantine',lot.quarantine)) t(b,n) where n>0;
     update bia.stock_lots set expired=expired+available+reserved+quarantine,available=0,reserved=0,quarantine=0
       where organization_id=org and location_id=site and variant_id=sku_id and id=lot.id returning * into lot;
   end if;
   if action='approve' and review.revision<>lot.revision then raise exception 'STALE' using errcode='P6003'; end if;
   if action in ('count','adjust') then
     if lot.revision is distinct from (data->>'revision')::int then raise exception 'STALE' using errcode='P6003'; end if;
     bucket:=data->>'bucket';
     if bucket not in ('available','reserved','quarantine','damaged','expired') then raise check_violation; end if;
     if action='count' then qty:=qty-(to_jsonb(lot)->>bucket)::numeric; end if;
     if qty<0 then src:=bucket; else dst:=bucket; end if;
     qty:=abs(qty);
   elsif qty<=0 and action<>'reject' then raise check_violation;
   end if;
   if action='arrive' and lot.expires<today then dst:='expired'; end if;
   if action<>'reject' then
    if lot.expires<today and (src in ('available','reserved','quarantine') or dst in ('available','reserved','quarantine'))
      then raise exception 'EXPIRED' using errcode='P6006'; end if;
    if action in ('reserve','issue') and not product.active then raise check_violation; end if;
    if src is not null and (to_jsonb(lot)->>src)::numeric<qty then raise exception 'INSUFFICIENT' using errcode='P6007'; end if;
   end if;
   if action not in ('count','adjust','reject') then
     if src is not null then
       execute format('update bia.stock_lots set %1$I=%1$I-$1 where organization_id=$2 and location_id=$3 and variant_id=$4 and id=$5',src)
        using qty,org,site,sku_id,lot.id;
     end if;
     if dst is not null then
       execute format('update bia.stock_lots set %1$I=%1$I+$1 where organization_id=$2 and location_id=$3 and variant_id=$4 and id=$5',dst)
        using qty,org,site,sku_id,lot.id;
     end if;
     update bia.stock_lots set revision=revision+1 where organization_id=org and location_id=site and variant_id=sku_id and id=lot.id;
   end if;
 end if;
 insert into bia.stock_events(organization_id,location_id,variant_id,lot_id,actor,request_id,event,payload,source,destination,quantity)
 values(org,site,sku_id,lot.id,p_actor,rid,action,data,src,dst,qty) returning id into event_id;
 if action in ('count','adjust') then
   insert into bia.stock_reviews(organization_id,id,revision,state) values(org,event_id,lot.revision,case when qty=0 then 'approved' else 'pending' end);
 elsif action in ('approve','reject') then
   update bia.stock_reviews set state=case when action='approve' then 'approved' else 'rejected' end,decision=event_id where organization_id=org and id=prior.id;
 end if;
 return jsonb_build_object('id',event_id);
end $$;
revoke all on function bia.inventory(uuid,text,jsonb) from public;
grant execute on function bia.inventory(uuid,text,jsonb) to bia_runtime;
-- A catalog edit cannot change the meaning of balances already recorded.
create function bia.preserve_stock_unit() returns trigger language plpgsql security definer set search_path=pg_catalog,bia as $$
begin
 if old.unit<>new.unit and exists (
   select 1 from bia.variants v join bia.stock_lots l on l.organization_id=v.organization_id and l.variant_id=v.id
    where v.organization_id=old.organization_id and v.product_id=old.id
 ) then raise exception 'UNIT_IN_USE' using errcode='P6008'; end if;
 return new;
end $$;
create trigger preserve_stock_unit before update of unit on bia.products for each row execute function bia.preserve_stock_unit();
