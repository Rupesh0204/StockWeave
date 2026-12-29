alter table bia.organizations
  add column currency text not null default 'INR' check(currency in ('INR','USD')),
  add column default_timezone text not null default 'Asia/Kolkata';

alter table bia.locations
  add column address text not null default '',
  add column capacity integer check(capacity >= 0),
  add column status text not null default 'operating' check(status in ('operating','paused','closed')),
  add column opens time not null default '09:00',
  add column closes time not null default '18:00',
  add column dispatch_cutoff time not null default '16:00',
  add column working_days smallint[] not null default '{1,2,3,4,5,6}',
  add constraint working_hours check(opens < closes and dispatch_cutoff between opens and closes),
  add constraint valid_days check(cardinality(working_days)>0 and working_days <@ array[1,2,3,4,5,6,7]::smallint[]);

create table bia.supply_links (
  organization_id uuid not null,
  source_id uuid not null,
  destination_id uuid not null,
  transit_hours integer not null check(transit_hours between 1 and 8760),
  primary key(organization_id,source_id,destination_id),
  check(source_id<>destination_id),
  foreign key(organization_id,source_id) references bia.locations(organization_id,id),
  foreign key(organization_id,destination_id) references bia.locations(organization_id,id)
);
alter table bia.supply_links enable row level security;
create index inbound_links on bia.supply_links(organization_id,destination_id);

-- Only network administrators may read organization-wide configuration or change it.
create function bia.network(p_actor uuid, op text, data jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,bia as $$
declare
 org uuid := (data->>'organizationId')::uuid;
 item uuid := (data->>'id')::uuid;
 label text := trim(data->>'name');
 zone text := data->>'timezone';
 point extensions.geography;
 src uuid := (data->>'sourceId')::uuid;
 dst uuid := (data->>'destinationId')::uuid;
 days smallint[];
begin
 perform 1 from bia.memberships m where m.organization_id=org and m.user_id=p_actor
   and m.active and m.staff_role in ('owner','admin') for share;
 if not found then raise insufficient_privilege; end if;

 if op='network' then
   return jsonb_build_object(
    'settings',(select jsonb_build_object('name',name,'currency',currency,'timezone',default_timezone) from bia.organizations where id=org),
    'regions',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name) order by name) from bia.regions where organization_id=org),'[]'),
    'locations',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name,'regionId',region_id,
      'kind',kind,'address',address,'capacity',capacity,'status',status,'timezone',timezone,
      'latitude',extensions.st_y(coordinates::extensions.geometry),'longitude',extensions.st_x(coordinates::extensions.geometry),
      'opens',to_char(opens,'HH24:MI'),'closes',to_char(closes,'HH24:MI'),'cutoff',to_char(dispatch_cutoff,'HH24:MI'),
      'days',working_days) order by name) from bia.locations where organization_id=org),'[]'),
    'links',coalesce((select jsonb_agg(jsonb_build_object('sourceId',source_id,'destinationId',destination_id,'hours',transit_hours) order by source_id,destination_id)
      from bia.supply_links where organization_id=org),'[]'));
 end if;
 if op in ('settings','location') and not exists(select 1 from pg_timezone_names where name=zone) then raise check_violation; end if;
 if op in ('settings','region','location') and coalesce(length(label),0) not between 1 and 100 then raise check_violation; end if;
 if op='settings' then
   update bia.organizations set name=label,currency=data->>'currency',default_timezone=zone where id=org;
 elsif op='region' then
   if item is null then
     insert into bia.regions(organization_id,name) values(org,label) returning id into item;
   else
     update bia.regions set name=label where organization_id=org and id=item;
     if not found then raise insufficient_privilege; end if;
   end if;
 elsif op='location' then
   if data->>'latitude' is not null then
     point:=extensions.st_setsrid(extensions.st_makepoint((data->>'longitude')::float8,(data->>'latitude')::float8),4326)::extensions.geography;
   end if;
   days:=array(select value::smallint from jsonb_array_elements_text(data->'days'));
   if item is null then
     insert into bia.locations(organization_id,region_id,name,kind)
     values(org,(data->>'regionId')::uuid,label,data->>'kind') returning id into item;
   end if;
   -- Keep the location kind stable so existing staff scopes remain valid.
   update bia.locations set name=label,region_id=(data->>'regionId')::uuid,
    coordinates=point,address=data->>'address',capacity=(data->>'capacity')::integer,
    status=data->>'status',timezone=zone,working_days=days,opens=(data->>'opens')::time,
    closes=(data->>'closes')::time,dispatch_cutoff=(data->>'cutoff')::time
    where organization_id=org and id=item and kind=data->>'kind';
   if not found then raise insufficient_privilege; end if;
 elsif op='route' then
   if not exists(select 1 from bia.locations where organization_id=org and id=src and kind<>'retailer') then raise check_violation; end if;
   insert into bia.supply_links values(org,src,dst,(data->>'hours')::integer)
    on conflict(organization_id,source_id,destination_id) do update set transit_hours=excluded.transit_hours;
   item:=src;
 elsif op='unlink' then
   delete from bia.supply_links where organization_id=org and source_id=src and destination_id=dst;
   if not found then raise insufficient_privilege; end if;
   item:=src;
 else raise insufficient_privilege;
 end if;
 insert into bia.access_history(actor,organization_id,action,subject) values(p_actor,org,op,item);
 return jsonb_build_object('id',item);
end $$;
revoke all on function bia.network(uuid,text,jsonb) from public;
grant execute on function bia.network(uuid,text,jsonb) to bia_runtime;
