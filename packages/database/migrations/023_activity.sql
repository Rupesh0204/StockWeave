-- Read-only views of the existing append-only ledger. No direct table grants.
create index journey_batches on bia.stock_lots(organization_id,variant_id,batch,location_id);

create function bia.stock_watch(p_actor uuid,org uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,bia as $$
declare m bia.memberships;
begin
 select * into m from bia.memberships where organization_id=org and user_id=p_actor and active;
 if not found then raise insufficient_privilege; end if;
 return (with sites as materialized (
   select id,timezone from bia.locations where organization_id=org and kind<>'retailer'
   and (m.location_id is null or m.location_id=id) and (m.region_id is null or m.region_id=region_id)
 ) select jsonb_build_array(m.staff_role,
 (select jsonb_agg(jsonb_build_array(s.id,(now() at time zone s.timezone)::date,
   (select sum(1::bigint+revision) from bia.stock_lots where organization_id=org and location_id=s.id),
   (select id from bia.stock_events where organization_id=org and location_id=s.id order by happened_at desc,id desc limit 1)
 ) order by s.id) from sites s),
 (select sum(1::bigint+revision) from bia.transfers where organization_id=org
 and (source_id in (select id from sites) or destination_id in (select id from sites)))));
end $$;
revoke all on function bia.stock_watch(uuid,uuid) from public;
grant execute on function bia.stock_watch(uuid,uuid) to bia_runtime;

create function bia.batch_journey(p_actor uuid,data jsonb) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,bia as $$
declare
 org uuid:=(data->>'organizationId')::uuid;
 sku_id uuid:=(data->>'variantId')::uuid;
 code text:=data->>'batch';
 page_index int:=coalesce((data->>'page')::int,0);
 m bia.memberships;
begin
 select * into m from bia.memberships where organization_id=org and user_id=p_actor and active;
 if not found or m.staff_role not in ('owner','admin','regional_manager','branch_manager','warehouse_manager','inventory_staff','analyst') then raise insufficient_privilege;end if;
 if page_index not between 0 and 1000000 or length(code) not between 1 and 64 then raise check_violation; end if;
 return (with history as materialized (
 select e.id,e.happened_at as at,e.event,e.source,e.destination,e.quantity,s.name as location,s.kind,
 coalesce(p.display_name,'Former employee') as actor,
 left(e.payload->>'reason',300) as reason,e.payload->>'transferId' as transfer
 from bia.stock_lots l join bia.locations s on s.organization_id=org and s.id=l.location_id
 join bia.stock_events e on e.organization_id=org and e.location_id=l.location_id and e.variant_id=sku_id and e.lot_id=l.id
 left join bia.profiles p on p.id=e.actor
 where l.organization_id=org and l.variant_id=sku_id and l.batch=code and s.kind<>'retailer'
 and (m.location_id is null or m.location_id=s.id) and (m.region_id is null or m.region_id=s.region_id)
 ) select jsonb_build_object('total',(select count(*) from history),
 'events',coalesce((select jsonb_agg(h order by h.at,h.id) from
 (select * from history order by at,id offset page_index*25 limit 25) h),'[]')));
end $$;
revoke all on function bia.batch_journey(uuid,jsonb) from public;
grant execute on function bia.batch_journey(uuid,jsonb) to bia_runtime;
