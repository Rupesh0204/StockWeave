-- Reuse both permission checks and the dispatch calendar. Expose only scoped routes.
create function bia.replenishment(p_actor uuid,data jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,bia as $$
declare
 org uuid:=(data->>'organizationId')::uuid;
 dest uuid:=(data->>'destinationId')::uuid;
 item uuid:=(data->>'variantId')::uuid;
 risk jsonb:=bia.impact(p_actor,data);
 route_map jsonb:=bia.supply_map(p_actor,data);
 zone_name text;
begin
 if not exists(select from jsonb_array_elements(risk->'sites') s where (s->>'id')::uuid=dest)
 then raise insufficient_privilege;end if;
 select timezone into zone_name from bia.locations where organization_id=org and id=dest;
 return risk||jsonb_build_object('room',route_map->'room','routes',coalesce((
 with paths as (
 select (s->>'id')::uuid src,s->>'name' as name,s->>'kind' kind,(s->>'minimum')::numeric reserve,
 (s->>'arrival')::timestamptz eta,(s->>'departure')::timestamptz departure,s->>'zone' tz
 from jsonb_array_elements(route_map->'locations') s where s->>'arrival' is not null and (s->>'id')::uuid<>dest
 )
 select jsonb_agg(jsonb_build_object('id',src,'name',name,'kind',kind,'reserve',reserve,
 'arrival',eta,'departure',departure,'day',(eta at time zone zone_name)::date,
 'lots',coalesce((select jsonb_agg(jsonb_build_object('qty',l.available,'expires',l.expires,
 'blocked',d.id is not null and (d.cost_minor<>l.cost_minor or d.expires is distinct from l.expires))
 order by l.expires nulls last,l.created_at,l.id)
 from bia.stock_lots l left join bia.stock_lots d on d.organization_id=org and d.location_id=dest
 and d.variant_id=item and d.batch=l.batch
 where l.organization_id=org and l.location_id=src and l.variant_id=item and l.available>0
 and (l.expires is null or l.expires>=greatest((eta at time zone tz)::date,(eta at time zone zone_name)::date))
 and not exists(select from bia.batch_recalls r where r.organization_id=org and r.variant_id=item
 and r.batch=l.batch and r.closed_at is null)),'[]'))) from paths
 ),'[]'));
end $$;
revoke all on function bia.replenishment(uuid,jsonb) from public;
grant execute on function bia.replenishment(uuid,jsonb) to bia_runtime;