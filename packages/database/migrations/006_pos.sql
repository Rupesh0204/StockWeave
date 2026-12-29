-- All monetary amounts are integer minor units. Receipts and allocations are append-only.
create table bia.pos_receipts (
 organization_id uuid not null, location_id uuid not null, id uuid default gen_random_uuid(),
 actor uuid not null, request_id uuid not null, payload jsonb not null,
 kind text not null check(kind in ('sale','return','exchange','cancel')),
 original_id uuid, invoice_no bigint generated always as identity unique,
 business_day date not null, created_at timestamptz not null default clock_timestamp(),
 receipt jsonb not null,
 primary key(organization_id,location_id,id),unique(organization_id,actor,request_id),
 foreign key(organization_id,location_id) references bia.locations,
 foreign key(organization_id,location_id,original_id) references bia.pos_receipts
);
create index receipt_day on bia.pos_receipts(organization_id,location_id,business_day,invoice_no desc);
create index receipt_origin on bia.pos_receipts(organization_id,location_id,original_id);
create table bia.pos_allocations (
 organization_id uuid not null, location_id uuid not null, receipt_id uuid not null,
 variant_id uuid not null,lot_id uuid not null, direction text check(direction in ('sold','returned')),
 quantity numeric(16,3) not null check(quantity>0), cost_minor integer not null,
 primary key(organization_id,location_id,receipt_id,variant_id,lot_id,direction),
 foreign key(organization_id,location_id,receipt_id) references bia.pos_receipts deferrable initially deferred,
 foreign key(organization_id,location_id,variant_id,lot_id) references bia.stock_lots
);
create table bia.return_requests (
 organization_id uuid not null,location_id uuid not null,id uuid default gen_random_uuid(),
 actor uuid not null,request_id uuid not null,payload jsonb not null,original_id uuid not null,
 created_at timestamptz not null default now(), decision text,reviewer uuid,decision_id uuid,
 primary key(organization_id,location_id,id),unique(organization_id,actor,request_id),
 foreign key(organization_id,location_id,original_id) references bia.pos_receipts
);
alter table bia.pos_receipts enable row level security;
alter table bia.pos_allocations enable row level security;
alter table bia.return_requests enable row level security;
create trigger keep_receipts before update or delete on bia.pos_receipts for each row execute function bia.keep_stock_events();
create trigger keep_allocations before update or delete on bia.pos_allocations for each row execute function bia.keep_stock_events();

create function bia.pos(p_actor uuid,op text,data jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,bia as $$
declare
 org uuid:=(data->>'organizationId')::uuid;
 site uuid:=(data->>'locationId')::uuid;
 rid uuid:=(data->>'requestId')::uuid;
 original uuid:=(data->>'originalId')::uuid;
 returned_id uuid:=(data->>'returnVariant')::uuid;
 ticket uuid:=gen_random_uuid();
 number bigint;
 kind_input text:=data->>'kind';
 reason text:=data->>'reason';
 qty numeric;
 remaining numeric;
 take_qty numeric;
 returned_qty numeric;
 original_qty numeric;
 day_local date;
 dt timestamptz;
 sale bia.pos_receipts;
 prior bia.pos_receipts;
 req bia.return_requests;
 loc bia.locations;
 staff bia.memberships;
 manager boolean;
 line jsonb;
 cart jsonb:=coalesce(data->'items','[]'::jsonb);
 lines jsonb:='[]';
 response jsonb;
 denomination text;
 product bia.products;
 variant bia.variants;
 lot record;
 bin text;
 subtotal bigint:=0;
 discount bigint:=0;
 tax bigint:=0;
 refund bigint:=0;
 gross bigint;
 reduction bigint;
 levy bigint;
 line_credit bigint;
 disc_rate integer:=coalesce((data->>'discountBps')::int,0);
 tax_rate integer:=coalesce((data->>'taxBps')::int,0);
begin
 select * into loc from bia.locations where organization_id=org and id=site and kind='outlet' for share;
 if not found then raise insufficient_privilege; end if;
 select * into staff from bia.memberships where organization_id=org and user_id=p_actor and active
   and (location_id is null or location_id=site) and (region_id is null or region_id=loc.region_id) for share;
 if not found or staff.staff_role not in ('owner','admin','regional_manager','branch_manager','cashier') then raise insufficient_privilege; end if;
 manager:=staff.staff_role<>'cashier';
 day_local:=(now() at time zone loc.timezone)::date;
 if op='posRegister' then
  return jsonb_build_object('date',day_local,'manager',manager,'operating',loc.status='operating',
   'items',coalesce((select jsonb_agg(jsonb_build_object('id',v.id,'sku',v.sku,'barcode',v.barcode,'price',v.price_minor,
    'name',concat_ws(' · ',p.name,nullif(v.size,''),nullif(v.color,''),nullif(v.style,'')),'currency',p.currency,'unit',p.unit,
    'available',coalesce(b.units,0)) order by p.name,v.sku)
    from bia.variants v join bia.products p on p.organization_id=org and p.id=v.product_id
    left join (select variant_id,sum(available) units from bia.stock_lots where organization_id=org and location_id=site
       and (expires is null or expires>=day_local) group by variant_id) b on b.variant_id=v.id
    where v.organization_id=org and p.active),'[]'),
   'pending',coalesce((select jsonb_agg(jsonb_build_object('id',q.id,'invoice',r.invoice_no,'quantity',q.payload->'returnQuantity',
     'amount',q.payload->'expectedRefund','currency',r.receipt->>'currency','reason',q.payload->>'reason','sku',v.sku,'actor',f.display_name) order by q.created_at)
     from bia.return_requests q join bia.pos_receipts r on r.organization_id=org and r.location_id=site and r.id=q.original_id
     join bia.variants v on v.organization_id=org and v.id=(q.payload->>'returnVariant')::uuid
     left join bia.profiles f on f.id=q.actor
     where q.organization_id=org and q.location_id=site and q.decision is null and manager),'[]'));
 elsif op='posHistory' then
  return (with records as (select * from bia.pos_receipts where organization_id=org and location_id=site
    and business_day=coalesce((data->>'date')::date,day_local))
   select jsonb_build_object('summary',coalesce((select jsonb_agg(t) from (
    select receipt->>'currency' currency,count(*) filter(where kind in ('sale','exchange')) bills,
      sum((receipt->>'charged')::bigint) charged,sum((receipt->>'refund')::bigint) refunded,
      sum((receipt->>'total')::bigint) net from records group by receipt->>'currency') t),'[]'),
    'count',(select count(*) from records),
    'receipts',coalesce((select jsonb_agg(t.receipt||jsonb_build_object('returned',coalesce((
       select jsonb_object_agg(z.variant_id,z.n) from (
         select a.variant_id,sum(a.quantity) n from bia.pos_allocations a join bia.pos_receipts u
         on u.organization_id=org and u.location_id=site and u.id=a.receipt_id
         where a.organization_id=org and a.location_id=site and u.original_id=t.id and a.direction='returned'
         group by a.variant_id
       ) z),'{}'::jsonb)) order by t.invoice_no desc) from
     (select * from records order by invoice_no desc limit 20 offset 20*coalesce((data->>'page')::int,0)) t),'[]')));
 end if;
 if op<>'posCommit' or rid is null then raise check_violation; end if;
 perform pg_advisory_xact_lock(hashtextextended('pos'||org::text||p_actor::text||rid::text,0));
 select * into prior from bia.pos_receipts where organization_id=org and actor=p_actor and request_id=rid;
 if found then
   if prior.payload<>data then raise exception 'KEY_REUSED' using errcode='P6001'; end if;
   return prior.receipt;
 end if;
 select * into req from bia.return_requests where organization_id=org and actor=p_actor and request_id=rid;
 if found then
   if req.payload<>data then raise exception 'KEY_REUSED' using errcode='P6001'; end if;
   return jsonb_build_object('requested',true);
 end if;
 if loc.status<>'operating' then raise exception 'SITE_INACTIVE' using errcode='P6002'; end if;
 if kind_input not in ('sale','request') and not manager then raise insufficient_privilege; end if;
 if kind_input in ('approve','reject') then
   select * into req from bia.return_requests where organization_id=org and location_id=site and id=(data->>'reviewId')::uuid for update;
   if not found or req.actor=p_actor then raise insufficient_privilege; end if;
   if req.decision is not null then
     if req.decision='reject' and req.decision_id=rid and req.reviewer=p_actor and kind_input='reject' then return jsonb_build_object('rejected',true); end if;
     raise exception 'REVIEWED' using errcode='P7004';
   end if;
   update bia.return_requests set decision=kind_input,reviewer=p_actor,decision_id=rid
    where organization_id=org and location_id=site and id=req.id;
   if kind_input='reject' then return jsonb_build_object('rejected',true); end if;
   original:=req.original_id;returned_id:=(req.payload->>'returnVariant')::uuid;
   reason:=req.payload->>'reason';kind_input:='return';
 end if;
 if kind_input in ('sale','exchange') and (data->>'payment' not in ('cash','card','upi') or data->>'confirmed' is distinct from 'true'
    or jsonb_array_length(cart) not between 1 and 40) then raise check_violation; end if;
 if kind_input<>'sale' then
   select * into sale from bia.pos_receipts where organization_id=org and location_id=site and id=original and kind in ('sale','exchange') for update;
   if not found then raise insufficient_privilege; end if;
   denomination:=sale.receipt->>'currency';
   if kind_input='cancel' and (sale.kind<>'sale' or exists(select 1 from bia.pos_receipts where organization_id=org and location_id=site and original_id=original))
    then raise exception 'ALREADY_REVERSED' using errcode='P7002'; end if;
   if kind_input<>'cancel' and not exists(select 1 from jsonb_array_elements(sale.receipt->'lines') t where t->>'id'=returned_id::text and t->>'direction'='sold')
    then raise check_violation; end if;
 end if;
 -- Use the inventory engine's per-site SKU locks, in a fixed order across multi-item carts.
 perform 1 from bia.stock_minimums m where m.organization_id=org and m.location_id=site and m.variant_id in (
   select (x->>'id')::uuid from jsonb_array_elements(cart) x
   union select a.variant_id from bia.pos_allocations a where a.organization_id=org and a.location_id=site and a.receipt_id=original)
   order by m.variant_id for update;
 if kind_input<>'sale' then
  for line in select value from jsonb_array_elements(sale.receipt->'lines') where value->>'direction'='sold'
   and (kind_input='cancel' or value->>'id'=returned_id::text) loop
   returned_id:=(line->>'id')::uuid;
   original_qty:=(line->>'quantity')::numeric;
   select coalesce(sum(a.quantity),0) into returned_qty from bia.pos_allocations a join bia.pos_receipts r
    on r.organization_id=org and r.location_id=site and r.id=a.receipt_id
    where a.organization_id=org and a.location_id=site and r.original_id=original and a.variant_id=returned_id and a.direction='returned';
   qty:=case when kind_input='cancel' then original_qty else coalesce((data->>'returnQuantity')::numeric,(req.payload->>'returnQuantity')::numeric) end;
   if qty is null or qty<=0 or qty<>round(qty,case when line->>'unit' in ('kg','litre') then 3 else 0 end)
    or returned_qty+qty>original_qty then raise exception 'OVER_RETURN' using errcode='P7002'; end if;
   line_credit:=round((line->>'total')::numeric*(qty+returned_qty)/original_qty)-round((line->>'total')::numeric*returned_qty/original_qty);
   if kind_input<>'cancel' and line_credit<>coalesce((data->>'expectedRefund')::bigint,(req.payload->>'expectedRefund')::bigint) then
     raise exception 'REVIEWED' using errcode='P7004';
   end if;
   if kind_input='request' then
     insert into bia.return_requests(organization_id,location_id,actor,request_id,payload,original_id) values(org,site,p_actor,rid,data,original);
     return jsonb_build_object('requested',true);
   end if;
   -- Cumulative rounding makes the final partial refund settle to the exact amount paid.

   refund:=refund+line_credit;
   lines:=lines||jsonb_build_array(jsonb_build_object('id',returned_id,'sku',line->>'sku','name',line->>'name','unit',line->>'unit',
      'direction','returned','quantity',qty,'price',line->'price','total',-line_credit));
   remaining:=qty;
   for lot in select l.*,a.quantity-coalesce((select sum(b.quantity) from bia.pos_allocations b join bia.pos_receipts r
      on r.organization_id=org and r.location_id=site and r.id=b.receipt_id
      where b.organization_id=org and b.location_id=site and b.lot_id=l.id and b.variant_id=returned_id
       and b.direction='returned' and r.original_id=original),0) refundable
     from bia.pos_allocations a join bia.stock_lots l on l.organization_id=org and l.location_id=site and l.variant_id=returned_id and l.id=a.lot_id
     where a.organization_id=org and a.location_id=site and a.receipt_id=original and a.variant_id=returned_id and a.direction='sold'
     order by l.expires nulls last,l.created_at,l.id for update of l loop
    take_qty:=least(remaining,lot.refundable);
    continue when take_qty<=0;
    bin:=case when lot.expires<day_local then 'expired' when kind_input='cancel' then 'available' else 'quarantine' end;
    execute format('update bia.stock_lots set %1$I=%1$I+$1,revision=revision+1 where organization_id=$2 and location_id=$3 and variant_id=$4 and id=$5',bin)
     using take_qty,org,site,returned_id,lot.id;
    insert into bia.pos_allocations values(org,site,ticket,returned_id,lot.id,'returned',take_qty,lot.cost_minor);
    remaining:=remaining-take_qty;
    exit when remaining=0;
   end loop;
   if remaining<>0 then raise check_violation; end if;
  end loop;
 end if;
 for line in select value from jsonb_array_elements(cart) order by value->>'id' loop
   select * into variant from bia.variants where organization_id=org and id=(line->>'id')::uuid for share;
   if not found then raise insufficient_privilege; end if;
   select * into product from bia.products where organization_id=org and id=variant.product_id and active for share;
   if not found or variant.price_minor<>(line->>'price')::int or product.currency<>line->>'currency' then raise exception 'PRICE_CHANGED' using errcode='P7001'; end if;
   if denomination is not null and denomination<>product.currency then raise exception 'MIXED_CURRENCY' using errcode='P7003'; end if;
   denomination:=product.currency;
   qty:=(line->>'quantity')::numeric;
   if qty<=0 or qty<>round(qty,case when product.unit in ('kg','litre') then 3 else 0 end) then raise check_violation; end if;
   gross:=round(qty*variant.price_minor);
   reduction:=round(gross::numeric*disc_rate/10000);
   levy:=round((gross-reduction)::numeric*tax_rate/10000);
   subtotal:=subtotal+gross;discount:=discount+reduction;tax:=tax+levy;
   lines:=lines||jsonb_build_array(jsonb_build_object('id',variant.id,'name',concat_ws(' · ',product.name,nullif(variant.size,''),nullif(variant.color,''),nullif(variant.style,'')),
    'sku',variant.sku,'unit',product.unit,'quantity',qty,'price',variant.price_minor,'discount',reduction,'tax',levy,'total',gross-reduction+levy,'direction','sold'));
   remaining:=qty;
   for lot in select * from bia.stock_lots where organization_id=org and location_id=site and variant_id=variant.id
      and available>0 and (expires is null or expires>=day_local) order by expires nulls last,created_at,id for update loop
     take_qty:=least(remaining,lot.available);
     update bia.stock_lots set available=available-take_qty,revision=revision+1
      where organization_id=org and location_id=site and variant_id=variant.id and id=lot.id;
     insert into bia.pos_allocations values(org,site,ticket,variant.id,lot.id,'sold',take_qty,lot.cost_minor);
     remaining:=remaining-take_qty;
     exit when remaining=0;
   end loop;
   if remaining>0 then raise exception 'INSUFFICIENT' using errcode='P6007'; end if;
 end loop;
 number:=nextval(pg_get_serial_sequence('bia.pos_receipts','invoice_no'));
 dt:=clock_timestamp();
 response:=jsonb_build_object('id',ticket,'number',number,'kind',kind_input,'created',dt,'date',day_local,'timezone',loc.timezone,
   'originalNumber',sale.invoice_no,'outlet',loc.name,'address',loc.address,'company',(select name from bia.organizations where id=org),
   'cashier',(select display_name from bia.profiles where id=p_actor),'currency',denomination,'payment',coalesce(data->>'payment',sale.receipt->>'payment'),
   'lines',lines,'subtotal',subtotal,'discount',discount,'tax',tax,'discountBps',disc_rate,'taxBps',tax_rate,
   'charged',subtotal-discount+tax,'refund',refund,'total',subtotal-discount+tax-refund,'reason',reason);
 insert into bia.pos_receipts(organization_id,location_id,id,actor,request_id,payload,kind,original_id,business_day,receipt,invoice_no,created_at)
 overriding system value values(org,site,ticket,p_actor,rid,data,kind_input,original,day_local,response,number,dt);
 insert into bia.stock_events(organization_id,location_id,variant_id,lot_id,actor,request_id,event,payload,source,destination,quantity)
 select org,site,a.variant_id,a.lot_id,p_actor,gen_random_uuid(),case when a.direction='sold' then 'sale' when kind_input='cancel' then 'cancel' else 'return' end,
  jsonb_build_object('receiptId',ticket,'reason','Invoice #'||number),case when a.direction='sold' then 'available' end,
  case when a.direction='returned' then case when l.expires<day_local then 'expired' when kind_input='cancel' then 'available' else 'quarantine' end end,a.quantity
 from bia.pos_allocations a join bia.stock_lots l on l.organization_id=org and l.location_id=site and l.id=a.lot_id and l.variant_id=a.variant_id
 where a.organization_id=org and a.location_id=site and a.receipt_id=ticket;
 return response;
end $$;
revoke all on function bia.pos(uuid,text,jsonb) from public;
grant execute on function bia.pos(uuid,text,jsonb) to bia_runtime;
