-- Source references are unique across all operators of a location.
create table bia.import_events(
 organization_id uuid, location_id uuid, source text, external_id text,
 actor uuid not null, payload jsonb not null, result jsonb not null,
 posted timestamptz not null default clock_timestamp(),
 primary key(organization_id,location_id,source,external_id),
 foreign key(organization_id,location_id) references bia.locations
);
alter table bia.import_events enable row level security;
create index imports_recent on bia.import_events(organization_id,location_id,posted desc);
create function bia.import_event(p_actor uuid,op text,data jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,bia as $$
declare
 org uuid:=(data->>'organizationId')::uuid;
 site uuid:=(data->>'locationId')::uuid;
 ev jsonb:=data->'event';
 provider text:=ev->>'source';
 ref text:=ev->>'eventId';
 prior bia.import_events;
 loc bia.locations;
 member bia.memberships;
 args jsonb:=jsonb_build_object('organizationId',org,'locationId',site,'requestId',gen_random_uuid());
 items jsonb:='[]';
 line jsonb;
 item record;
 output jsonb;
begin
 select * into loc from bia.locations where organization_id=org and id=site and kind<>'retailer' for share;
 if not found then raise insufficient_privilege;end if;
 select * into member from bia.memberships where organization_id=org and user_id=p_actor and active
 and (location_id is null or location_id=site) and (region_id is null or region_id=loc.region_id) for share;
 if not found or member.staff_role not in ('owner','admin','regional_manager','branch_manager','warehouse_manager') then raise insufficient_privilege;end if;
 if op='importHistory' then
  return (select coalesce(jsonb_agg(r order by posted desc),'[]') from (
   select source,external_id as reference,payload->>'kind' kind,posted,result from bia.import_events
   where organization_id=org and location_id=site order by posted desc limit 50
  ) r);
 end if;
 if op<>'importEvent' or provider is null or ref is null or ev->>'kind' not in ('sale','receipt') then raise check_violation;end if;
 if ev->>'kind'='sale' and (loc.kind<>'outlet' or member.staff_role='warehouse_manager') then raise insufficient_privilege;end if;
 perform pg_advisory_xact_lock(hashtextextended(jsonb_build_array(org,site,provider,ref)::text,0));
 select * into prior from bia.import_events where organization_id=org and location_id=site and source=provider and external_id=ref;
 if found then
  if prior.payload<>ev then raise exception 'KEY_REUSED' using errcode='P6001';end if;
  return prior.result||jsonb_build_object('status','duplicate');
 end if;
 if loc.status<>'operating' then raise exception 'SITE_INACTIVE' using errcode='P6002';end if;
 for line in select value from jsonb_array_elements(case when ev->>'kind'='sale' then ev->'items' else jsonb_build_array(ev) end) loop
  select v.id,v.price_minor,p.currency,p.unit,p.shelf_days into item from bia.variants v join bia.products p on p.organization_id=org and p.id=v.product_id and p.active
   where v.organization_id=org and v.sku=line->>'sku';
  if not found then raise exception 'UNKNOWN_SKU' using errcode='P2101';end if;
  if item.unit not in ('kg','litre') and (line->>'quantity')::numeric<>trunc((line->>'quantity')::numeric) then raise check_violation;end if;
  if ev->>'kind'='sale' then
   if item.price_minor<>(line->>'price')::int or item.currency<>line->>'currency' then raise exception 'PRICE_CHANGED' using errcode='P7001';end if;
   items:=items||jsonb_build_array((line-'sku')||jsonb_build_object('id',item.id));
  elsif item.shelf_days is not null and ev->>'expires' is null then raise check_violation;end if;
 end loop;
 if (data->>'preview')::boolean is distinct from false then return jsonb_build_object('status','preview');end if;
 if ev->>'kind'='sale' then
  output:=bia.pos(p_actor,'posCommit',args||(ev-'source'-'eventId')||jsonb_build_object('items',items));
  output:=jsonb_build_object('id',output->'id','invoice',output->'number');
 else
  output:=bia.inventory(p_actor,'stockMove',args||jsonb_build_object('action','receipt','variantId',item.id,
   'quantity',ev->'quantity','batch',ev->'batch','expires',ev->'expires','reason','Import '||provider||' '||ref));
 end if;
 insert into bia.import_events(organization_id,location_id,source,external_id,actor,payload,result)
 values(org,site,provider,ref,p_actor,ev,output);
 return output||jsonb_build_object('status','posted');
end $$;
revoke all on function bia.import_event(uuid,text,jsonb) from public;
grant execute on function bia.import_event(uuid,text,jsonb) to bia_runtime;