-- Sales charts need daily values, not individual receipts or historical stock balances.
create function bia.dashboard_sales(p_actor uuid,data jsonb)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,bia as $$
declare
 org uuid:=(data->>'organizationId')::uuid;
 first_day date:=(data->>'from')::date;
 last_day date:=(data->>'to')::date;
 member bia.memberships;
begin
 select * into member from bia.memberships where organization_id=org and user_id=p_actor and active;
 if not found or member.staff_role not in ('owner','admin','regional_manager','branch_manager','analyst') then raise insufficient_privilege; end if;
 if first_day is null or last_day is null or last_day-first_day not between 0 and 59 then raise check_violation;end if;
 return jsonb_build_object('lines',coalesce((select jsonb_agg(d order by d.day,d.currency) from (
 select r.business_day as day,r.receipt->>'currency' as currency,
 sum((r.receipt->>'total')::bigint) as total,count(*) filter(where r.kind in ('sale','exchange')) as bills
 from bia.pos_receipts r join bia.locations s on s.organization_id=org and s.id=r.location_id
 where r.organization_id=org and s.kind='outlet' and r.business_day between first_day and last_day
 and (member.location_id is null or member.location_id=s.id)
 and (member.region_id is null or member.region_id=s.region_id)
 group by 1,2) d),'[]'));
end $$;
revoke all on function bia.dashboard_sales(uuid,jsonb) from public;
grant execute on function bia.dashboard_sales(uuid,jsonb) to bia_runtime;

-- Load the directory once. Batch details are requested only for a selected SKU.
create function bia.inventory_view(p_actor uuid,data jsonb)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,bia as $$
declare
 org uuid:=(data->>'organizationId')::uuid;
 site uuid:=(data->>'locationId')::uuid;
 selected uuid:=(data->>'variantId')::uuid;
 member bia.memberships;loc bia.locations;manager boolean;writer boolean;today date;
begin
 select * into loc from bia.locations where organization_id=org and id=site and kind<>'retailer';
 if not found then raise insufficient_privilege; end if;
 select * into member from bia.memberships where user_id=p_actor and organization_id=org and active
  and (location_id is null or location_id=site) and (region_id is null or region_id=loc.region_id);
 if not found then raise insufficient_privilege; end if;
 today:=(now() at time zone loc.timezone)::date;
 manager:=member.staff_role in ('owner','admin','regional_manager','branch_manager','warehouse_manager');
 writer:=manager or member.staff_role='inventory_staff';

 if selected is not null then
 return (with lots as (
 select l.*,coalesce(l.expires<today,false) as overdue from bia.stock_lots l
 where l.organization_id=org and l.location_id=site and l.variant_id=selected)
 select jsonb_build_object('lots',coalesce((select jsonb_agg(jsonb_build_object('id',l.id,'variantId',l.variant_id,'batch',l.batch,'expires',l.expires,'revision',l.revision,
      'available',case when overdue then 0 else available end,'reserved',case when overdue then 0 else reserved end,
      'quarantine',case when overdue then 0 else quarantine end,'damaged',damaged,
      'expired',expired+case when overdue then available+reserved+quarantine else 0 end,'transit',transit,
      'valueMinor',case when manager then round((available+reserved+quarantine+damaged+expired)*cost_minor) end)
      order by (l.available+l.reserved+l.quarantine+l.transit+l.expired+l.damaged>0) desc,l.expires nulls last,l.created_at,l.id) from lots l),'[]')));
 end if;
 return (with lots as materialized (
 select * from bia.stock_lots where organization_id=org and location_id=site
 ),totals as (
 select variant_id,sum(case when expires<today then 0 else available end) sellable,
 count(*) batches,count(*) filter(where transit>0) inbound,
 sum(available+reserved+quarantine+damaged+expired) physical,
 sum(round((available+reserved+quarantine+damaged+expired)*cost_minor)) valuation
 from lots group by variant_id
 ),directory as (
 select v.id,v.sku,v.size,v.color,v.style,p.name,p.currency,p.unit,p.shelf_days,p.active,
 coalesce(t.sellable,0) available_qty,coalesce(m.minimum,0) minimum,coalesce(t.physical,0) physical,
 coalesce(t.batches,0) batches,coalesce(t.inbound,0) inbound,coalesce(t.valuation,0) valuation
 from bia.variants v join bia.products p on p.id=v.product_id and p.organization_id=org
 left join totals t on t.variant_id=v.id
 left join bia.stock_minimums m on m.organization_id=org and m.variant_id=v.id and m.location_id=site
 where v.organization_id=org and (p.active or t.variant_id is not null)
 )
 select jsonb_build_object('today',today,'operating',loc.status='operating','manager',manager,'writer',writer,
 'items',coalesce((select jsonb_agg(jsonb_build_object('id',d.id,'sku',d.sku,'name',d.name,'size',d.size,'color',d.color,'style',d.style,
 'unit',d.unit,'active',d.active,'currency',d.currency,'shelfDays',d.shelf_days,'minimum',d.minimum,
 'available',d.available_qty,'low',d.available_qty<=d.minimum,'physical',d.physical,'batches',d.batches,'inbound',d.inbound,
 'valuation',case when manager then d.valuation end) order by d.name,d.sku,d.id) from directory d),'[]'),
 'reviews',coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'variantId',e.variant_id,'lotId',e.lot_id,'batch',l.batch,'type',e.event,
      'reason',e.payload->>'reason','bucket',e.payload->>'bucket','delta',case when e.source is null then e.quantity else -e.quantity end,
      'canApprove',manager and p_actor<>e.actor and r.revision=l.revision,
      'canReject',manager and p_actor<>e.actor,'stale',r.revision<>l.revision,'author',p.display_name) order by e.happened_at)
      from bia.stock_reviews r join bia.stock_events e on e.organization_id=r.organization_id and e.id=r.id
      join lots l on l.id=e.lot_id left join bia.profiles p on p.id=e.actor
      where r.organization_id=org and e.location_id=site and r.state='pending' and writer),'[]')));

end $$;
revoke all on function bia.inventory_view(uuid,jsonb) from public;
grant execute on function bia.inventory_view(uuid,jsonb) to bia_runtime;