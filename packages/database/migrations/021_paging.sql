-- Restrict batch detail and sales lookups to the requested window.
create index allocations_by_lot on bia.pos_allocations(organization_id,location_id,variant_id,lot_id) include(direction,quantity,receipt_id);
create index movement_page on bia.stock_events(organization_id,location_id,happened_at desc,id desc);
create index movement_variant_page on bia.stock_events(organization_id,location_id,variant_id,happened_at desc,id desc);
create function bia.quality_page(p_actor uuid,data jsonb)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,bia as $$
declare
 org uuid:=(data->>'organizationId')::uuid;
 filter_site uuid:=(data->>'locationId')::uuid;
 trace_variant uuid:=(data->>'variantId')::uuid;
 term text:=lower(trim(coalesce(data->>'search','')));
 condition_name text:=coalesce(data->>'condition','All batches');
 page_no int:=greatest(0,(data->>'page')::int);
 allowed uuid[]; m bia.memberships; admin boolean; manager boolean;
begin
 select * into m from bia.memberships where organization_id=org and user_id=p_actor and active;
 if not found or m.staff_role='cashier' then raise insufficient_privilege; end if;
 admin:=m.staff_role in ('owner','admin');
 manager:=admin or m.staff_role in ('regional_manager','branch_manager','warehouse_manager');
 select array_agg(id) into allowed from bia.locations where organization_id=org and kind<>'retailer'
  and (m.location_id is null or id=m.location_id) and (m.region_id is null or region_id=m.region_id);
 if filter_site is not null and not coalesce(filter_site=any(allowed),false) then raise insufficient_privilege;end if;
 return (with scoped as materialized (
 select l.*,s.name place,v.sku,p.name product,p.unit,r.id recall,r.reason,r.opened_at,
 l.expires-(now() at time zone s.timezone)::date days
 from bia.stock_lots l join bia.locations s on s.organization_id=org and s.id=l.location_id
 join bia.variants v on v.organization_id=org and v.id=l.variant_id
 join bia.products p on p.organization_id=org and p.id=v.product_id
 left join bia.batch_recalls r on r.organization_id=org and r.variant_id=l.variant_id and r.batch=l.batch and r.closed_at is null
 where l.organization_id=org and l.location_id=any(allowed)
 ), batches as materialized (
 select *,days between 0 and 7 and available+reserved+quarantine+transit>0 soon,
 case when days<0 then 0 else quarantine end held,
 expired+case when days<0 then available+quarantine else 0 end overdue from scoped
 ), matches as materialized (
 select * from batches where case when trace_variant is not null then variant_id=trace_variant and batch=data->>'batch'
 else (filter_site is null or location_id=filter_site) and (term='' or strpos(lower(sku||' '||batch||' '||place||' '||product),term)>0)
 and case condition_name when 'All batches' then true when 'Recalls' then recall is not null when 'Expiring' then soon
 when 'Expired' then overdue>0 when 'Damaged' then damaged>0 when 'Quarantine' then held>0 else false end end
 ), selected as materialized (
 select * from matches order by recall nulls last,expires nulls last,sku,batch,place,location_id,id limit 20 offset 20::bigint*page_no
 )
 select jsonb_build_object('admin',admin,'manager',manager,'writer',manager or m.staff_role='inventory_staff',
 'total',(select count(*) from matches),
 'locations',coalesce((select jsonb_agg(jsonb_build_array(id,name) order by name,id) from bia.locations where organization_id=org and id=any(allowed)),'[]'),
 'summary',(select jsonb_build_object('recalls',count(distinct recall),'soon',count(*) filter(where soon),'held',count(*) filter(where held>0)) from batches),
 'lots',coalesce((select jsonb_agg(jsonb_build_object(
 'id',l.id,'site',l.location_id,'location',l.place,'variant',l.variant_id,'sku',l.sku,'name',l.product,'unit',l.unit,'batch',l.batch,
 'expires',l.expires,'days',l.days,'revision',l.revision,'available',case when l.days<0 then 0 else l.available end,
 'reserved',l.reserved,'transit',l.transit,'damaged',l.damaged,'quarantine',l.held,'expired',l.overdue,
 'recall',l.recall,'reason',l.reason,'opened',l.opened_at,'passed',checks.passed,'failed',checks.failed,
 'invoices',case when l.recall is not null and manager then (select jsonb_agg(distinct bill.invoice_no)
 from bia.pos_allocations a join bia.pos_receipts bill on bill.organization_id=org and bill.location_id=l.location_id and bill.id=a.receipt_id
 where a.organization_id=org and a.location_id=l.location_id and a.variant_id=l.variant_id and a.lot_id=l.id and a.direction='sold') end,
 'sold',coalesce((select sum(case when a.direction='sold' then a.quantity else -a.quantity end) from bia.pos_allocations a
 where a.organization_id=org and a.location_id=l.location_id and a.variant_id=l.variant_id and a.lot_id=l.id),0)
 ) order by l.recall nulls last,l.expires nulls last,l.sku,l.batch,l.place,l.location_id,l.id) from selected l
 cross join lateral (select coalesce(sum(quantity) filter(where event='clear'),0) passed,coalesce(sum(quantity) filter(where event='rejectInspection'),0) failed
 from bia.stock_events where organization_id=org and location_id=l.location_id and variant_id=l.variant_id and lot_id=l.id) checks),'[]'),
 'reviews',coalesce((select jsonb_agg(jsonb_build_object('id',q.id,'lot',q.lot_id,'site',q.location_id,'note',q.payload->>'note',
 'quantity',q.payload->'quantity','bucket',q.payload->>'bucket','canReview',manager and q.actor<>p_actor,
 'context',jsonb_build_object('site',q.location_id,'id',l.id,'sku',l.sku,'location',l.place,'unit',l.unit,'batch',l.batch)) order by q.created_at,q.id)
 from bia.disposal_reviews d join bia.quality_records q using(organization_id,id)
 join batches l on l.id=q.lot_id and l.location_id=q.location_id and l.variant_id=q.variant_id
 where d.organization_id=org and d.decision_id is null),'[]'),
 'history',coalesce((select jsonb_agg(h) from (
    select q.created_at as "at",l.batch,s.name as location,v.sku,q.payload->>'action' as action,q.payload->>'note' as note,
     q.payload->'quantity' as quantity,f.display_name as actor
    from bia.quality_records q join bia.stock_lots l on l.organization_id=org and l.location_id=q.location_id and l.variant_id=q.variant_id and l.id=q.lot_id
    join bia.locations s on s.organization_id=org and s.id=q.location_id join bia.variants v on v.organization_id=org and v.id=q.variant_id
    left join bia.profiles f on f.id=q.actor where q.organization_id=org and q.location_id=any(allowed)
    order by q.created_at desc limit 50) h),'[]')));
end $$;
revoke all on function bia.quality_page(uuid,jsonb) from public;
grant execute on function bia.quality_page(uuid,jsonb) to bia_runtime;