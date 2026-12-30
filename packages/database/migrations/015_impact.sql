-- One scoped snapshot across operating outlets for a single active variant.
create function bia.impact(p_actor uuid,data jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,bia as $$
declare
 org uuid:=(data->>'organizationId')::uuid;
 item uuid:=(data->>'variantId')::uuid;
 member bia.memberships;
 product_info jsonb;
begin
 select * into member from bia.memberships where organization_id=org and user_id=p_actor and active;
 if not found or member.staff_role not in ('owner','admin','regional_manager','branch_manager','analyst') then raise insufficient_privilege; end if;
 select jsonb_build_object('unit',p.unit,'currency',p.currency,'price',v.price_minor,'asOf',now())
 into product_info from bia.variants v join bia.products p on p.organization_id=org and p.id=v.product_id and p.active
 where v.organization_id=org and v.id=item;
 if not found then raise insufficient_privilege; end if;
 return product_info || jsonb_build_object('sites',coalesce((
 with sites as (
  select id,name,timezone,(now() at time zone timezone)::date today from bia.locations
  where organization_id=org and kind='outlet' and status='operating'
   and (member.location_id is null or id=member.location_id)
   and (member.region_id is null or region_id=member.region_id)
 ), lots as (
  select l.*,r.id is not null recalled from bia.stock_lots l join sites s on s.id=l.location_id
  left join bia.batch_recalls r on r.organization_id=org and r.variant_id=item and r.batch=l.batch and r.closed_at is null
  where l.organization_id=org and l.variant_id=item
 ), supply as (
  select location_id,expires,available qty,null::date due from lots where available>0 and not recalled
  union all
  select s.id,l.expires,x.quantity-x.accepted-x.held-x.disputed,(t.eta at time zone s.timezone)::date
  from bia.transfers t join sites s on s.id=t.destination_id
  join bia.transfer_lots x on x.organization_id=org and x.transfer_id=t.id
  join lots l on l.location_id=s.id and l.id=x.destination_lot
  where t.organization_id=org and t.variant_id=item and t.state in ('shipped','partial')
   and t.eta>=now() and not l.recalled and x.quantity>x.accepted+x.held+x.disputed
 ), sales as (
  select s.id,sum((line->>'quantity')::numeric) filter(where r.business_day=s.today) sold,
   sum((line->>'total')::numeric-(line->>'tax')::numeric)/nullif(sum((line->>'quantity')::numeric),0) price
  from sites s join bia.pos_receipts r on r.organization_id=org and r.location_id=s.id
  cross join lateral jsonb_array_elements(r.receipt->'lines') line
  where r.business_day between s.today-29 and s.today and r.kind in ('sale','exchange')
   and line->>'direction'='sold' and line->>'id'=item::text
   and not exists(select 1 from bia.pos_receipts c where c.organization_id=org and c.location_id=s.id
    and c.original_id=r.id and c.kind='cancel' and c.business_day=r.business_day)
  group by s.id
 )
 select jsonb_agg(jsonb_build_object('id',s.id,'name',s.name,'today',s.today,'minimum',m.minimum,
  'sold',coalesce(a.sold,0),'price',a.price,
  'recall',exists(select from lots where location_id=s.id and recalled and available+reserved+quarantine+damaged+expired+transit>0),
  'lots',coalesce((select jsonb_agg(jsonb_build_object('due',due,'expires',expires,'qty',qty))
    from supply where location_id=s.id and (expires is null or expires>=coalesce(due,s.today))),'[]')
 ) order by s.name) from sites s left join sales a on a.id=s.id
 left join bia.stock_minimums m on m.organization_id=org and m.variant_id=item and m.location_id=s.id
 ),'[]'));
end $$;
revoke all on function bia.impact(uuid,jsonb) from public;
grant execute on function bia.impact(uuid,jsonb) to bia_runtime;