-- Read-only snapshot. Visibility and directed supply routes are checked independently.
create function bia.supply_map(p_actor uuid, data jsonb)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,bia as $$
declare
 org uuid:=(data->>'organizationId')::uuid;
 dest uuid:=(data->>'destinationId')::uuid;
 sku_id uuid:=(data->>'variantId')::uuid;
 member bia.memberships;
 sites uuid[];
 target bia.locations;
 room numeric;
begin
 select * into member from bia.memberships where organization_id=org and user_id=p_actor and active;
 if not found or member.staff_role not in ('owner','admin','regional_manager','branch_manager','warehouse_manager','analyst') then
  raise insufficient_privilege;
 end if;
 select array_agg(id order by name,id) into sites from bia.locations
 where organization_id=org and kind<>'retailer'
 and (member.region_id is null or region_id=member.region_id)
 and (member.location_id is null or id=member.location_id);
 if dest is not null and not coalesce(dest=any(sites),false) then raise insufficient_privilege; end if;
 if dest is null then
  select destination_id into dest from bia.supply_links where organization_id=org
    and source_id=any(sites) and destination_id=any(sites) order by destination_id limit 1;
  dest:=coalesce(dest,sites[1]);
 end if;
 select * into target from bia.locations where organization_id=org and id=dest;
 if target.capacity is not null then
  select greatest(0,target.capacity-coalesce(sum(available+reserved+damaged+expired+quarantine+transit),0))
   into room from bia.stock_lots where organization_id=org and location_id=dest;
 end if;
 if sku_id is not null and not exists(select 1 from bia.variants v join bia.products p
  on p.organization_id=org and p.id=v.product_id and p.active where v.organization_id=org and v.id=sku_id)
 then raise insufficient_privilege; end if;

 return (with variants as (
  select v.id,v.sku,p.name,p.unit from bia.variants v join bia.products p
  on p.organization_id=org and p.id=v.product_id and p.active where v.organization_id=org
 ), selected as (
  select coalesce(sku_id,(select id from variants order by sku limit 1)) as id
 ), network as (
  select l.*,r.name as region,b.transit_hours,
    (now() at time zone l.timezone) as local_now,
    round((extensions.st_distance(l.coordinates,target.coordinates)/1000)::numeric,2) as km
  from bia.locations l join bia.regions r on r.organization_id=org and r.id=l.region_id
  left join bia.supply_links b on b.organization_id=org and b.source_id=l.id and b.destination_id=dest
  where l.organization_id=org and l.id=any(sites)
 ), scheduled as (
  select n.*,d.departure,d.departure+make_interval(hours=>n.transit_hours) as arrival
  from network n left join lateral (
   select greatest(now(),((n.local_now::date+i)+n.opens) at time zone n.timezone) as departure
   from generate_series(0,7) as days(i)
   where extract(isodow from n.local_now::date+i)=any(n.working_days)
   and (i>0 or n.local_now::time<=n.dispatch_cutoff)
   order by i limit 1
  ) d on n.transit_hours is not null and n.status='operating' and target.status='operating'
 ), amounts as (
  select s.*,coalesce(m.minimum,0) as minimum,q.available,q.durable
  from scheduled s cross join selected v
  left join bia.stock_minimums m on m.organization_id=org and m.location_id=s.id and m.variant_id=v.id
  cross join lateral (
    select coalesce(sum(b.available),0) available,
      coalesce(sum(b.available) filter(where b.expires is null or b.expires>=greatest(
       (s.arrival at time zone target.timezone)::date,(s.arrival at time zone s.timezone)::date)),0) durable
    from bia.stock_lots b where b.organization_id=org and b.variant_id=v.id and b.location_id=s.id
     and (b.expires is null or b.expires>=s.local_now::date)
  ) q
 )
 select jsonb_build_object('asOf',now(),'destination',dest,'room',room,'variant',(select id from selected),
 'variants',coalesce((select jsonb_agg(v order by v.sku) from variants v),'[]'),
 'locations',coalesce((select jsonb_agg(jsonb_build_object(
  'id',a.id,'name',a.name,'region',a.region,'kind',a.kind,'status',a.status,'zone',a.timezone,
  'lat',extensions.st_y(a.coordinates::extensions.geometry),'lng',extensions.st_x(a.coordinates::extensions.geometry),
  'km',a.km,'hours',a.transit_hours,'departure',a.departure,'arrival',a.arrival,
  'available',a.available,'minimum',a.minimum,
  'surplus',case when a.arrival is null or sku_id is null and (select id from selected) is null then 0
      else greatest(a.durable-a.minimum,0) end
 ) order by a.name,a.id) from amounts a),'[]')));
end $$;
revoke all on function bia.supply_map(uuid,jsonb) from public;
grant execute on function bia.supply_map(uuid,jsonb) to bia_runtime;