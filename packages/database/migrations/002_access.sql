-- Scope is assigned by an organization administrator, never from OAuth metadata.
create type bia.staff_role as enum ('owner','admin','regional_manager','branch_manager','warehouse_manager','inventory_staff','cashier','analyst');
alter table bia.memberships
  add column staff_role bia.staff_role not null default 'analyst',
  add column region_id uuid,
  add column location_id uuid,
  add foreign key (organization_id,region_id) references bia.regions(organization_id,id),
  add foreign key (organization_id,location_id) references bia.locations(organization_id,id);
create function bia.valid_scope(r bia.staff_role, region uuid, site uuid)
returns boolean language sql immutable as $$
  select case
    when r in ('owner','admin','analyst') then region is null and site is null
    when r='regional_manager' then region is not null and site is null
    else region is null and site is not null end
$$;
alter table bia.memberships add check (bia.valid_scope(staff_role,region_id,location_id));
create table bia.invitations (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references bia.organizations,
 email text not null,
 staff_role bia.staff_role not null check(staff_role <> 'owner'),
 region_id uuid,
 location_id uuid,
 created_by uuid not null references bia.profiles,
 expires_at timestamptz not null default now()+interval '7 days',
 foreign key (organization_id,region_id) references bia.regions(organization_id,id),
 foreign key (organization_id,location_id) references bia.locations(organization_id,id),
 check (bia.valid_scope(staff_role,region_id,location_id)),
 unique(organization_id,email)
);
create index invitation_inbox on bia.invitations(email);
create table bia.access_history (
 id bigint generated always as identity primary key,
 actor uuid not null,
 organization_id uuid references bia.organizations,
 action text not null,
 subject uuid,
 happened_at timestamptz not null default now()
);
create unique index login_once on bia.access_history(actor,happened_at) where action='signed_in';
create index history_org on bia.access_history(organization_id,id desc);
create index history_actor on bia.access_history(actor,id desc);
alter table bia.invitations enable row level security;
alter table bia.access_history enable row level security;

-- Narrow the Phase 2 SELECT policies even for direct runtime queries.
alter policy member_location on bia.locations using (exists (
 select 1 from bia.memberships m where m.organization_id=locations.organization_id
 and (m.location_id is null or m.location_id=locations.id)
 and (m.region_id is null or m.region_id=locations.region_id)
));
alter policy member_region on bia.regions using (exists (
 select 1 from bia.memberships m where m.organization_id=regions.organization_id
 and (m.region_id is null or m.region_id=regions.id)
 and (m.location_id is null or exists(select 1 from bia.locations l
 where l.organization_id=regions.organization_id and l.id=m.location_id and l.region_id=regions.id))
));

-- API supplies the verified actor. Recheck the current verified email in Auth.
create function bia.account(p_actor uuid, op text, data jsonb)
returns jsonb language plpgsql security definer set search_path = pg_catalog,bia as $$
declare
 mail text;
 org uuid := (data->>'organizationId')::uuid;
 target uuid := (data->>'userId')::uuid;
 invitation bia.invitations;
 member bia.memberships;
 new_role bia.staff_role := (data->>'role')::bia.staff_role;
 region uuid := (data->>'regionId')::uuid;
 site uuid := (data->>'locationId')::uuid;
 label text := trim(data->>'name');
 result jsonb;
begin
 select lower(email) into mail from auth.users where id=p_actor and email_confirmed_at is not null;
 if mail is null then raise insufficient_privilege; end if;
 insert into bia.profiles(id,display_name) values(p_actor,split_part(mail,'@',1)) on conflict do nothing;
 if op='overview' then
   insert into bia.access_history(actor,action,happened_at)
     select p_actor,'signed_in',last_sign_in_at from auth.users where id=p_actor and last_sign_in_at is not null
     on conflict do nothing;
   return jsonb_build_object(
    'name',(select display_name from bia.profiles where id=p_actor),
    'organizations',coalesce((select jsonb_agg(jsonb_build_object('id',o.id,'name',o.name,'role',m.staff_role) order by o.name)
       from bia.memberships m join bia.organizations o on o.id=m.organization_id where m.user_id=p_actor and m.active),'[]'),
    'invitations',coalesce((select jsonb_agg(jsonb_build_object('id',i.id,'name',o.name,'role',i.staff_role))
       from bia.invitations i join bia.organizations o on o.id=i.organization_id where i.email=mail and i.expires_at>now()),'[]'),
    'history',coalesce((select jsonb_agg(h) from (select action,happened_at from bia.access_history where actor=p_actor order by id desc limit 12) h),'[]'));
 elsif op='profile' then
   update bia.profiles set display_name=label where id=p_actor;
 elsif op='create' then
   insert into bia.organizations(name) values(label) returning id into org;
   insert into bia.memberships(organization_id,user_id,staff_role) values(org,p_actor,'owner');
 elsif op='accept' then
   delete from bia.invitations where id=(data->>'invitationId')::uuid and email=mail and expires_at>now() returning * into invitation;
   if not found then raise insufficient_privilege; end if;
   org:=invitation.organization_id;
   insert into bia.memberships(organization_id,user_id,staff_role,region_id,location_id)
    values(org,p_actor,invitation.staff_role,invitation.region_id,invitation.location_id);
 
 else
   select * into member from bia.memberships where organization_id=org and user_id=p_actor and active for share;
   if not found then raise insufficient_privilege; end if;
   if op='workspace' then
     result:=jsonb_build_object('role',member.staff_role,
     'locations',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name,'kind',kind))
       from bia.locations where organization_id=org and (member.location_id is null or id=member.location_id)
       and (member.region_id is null or region_id=member.region_id)),'[]'));
     if member.staff_role in ('admin','owner') then
       result:=result||jsonb_build_object(
        'regions',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name)) from bia.regions where organization_id=org),'[]'),
        'members',(select jsonb_agg(jsonb_build_object('id',p.id,'name',p.display_name,'role',m.staff_role,'active',m.active,'locationId',m.location_id,'regionId',m.region_id))
           from bia.memberships m join bia.profiles p on m.user_id=p.id where m.organization_id=org),
        'pending',coalesce((select jsonb_agg(jsonb_build_object('id',id,'email',email,'role',staff_role,'expires',expires_at)) from bia.invitations where organization_id=org and expires_at>now()),'[]'),
        'history',coalesce((select jsonb_agg(h) from (select p.display_name, a.action,a.happened_at,a.subject from bia.access_history a left join bia.profiles p on p.id=a.actor where a.organization_id=org order by a.id desc limit 25) h),'[]'));
     end if;
     return result;
   end if;
   if member.staff_role not in ('admin','owner') then raise insufficient_privilege; end if;
   if op in ('assign','invite') then
     if new_role='owner' or (new_role='admin' and member.staff_role<>'owner') then raise insufficient_privilege; end if;
     if new_role in ('cashier','branch_manager','warehouse_manager') and not exists
       (select 1 from bia.locations where organization_id=org and id=site and
         case when new_role='warehouse_manager' then kind in ('warehouse','distribution_center','factory') else kind='outlet' end)
       then raise check_violation; end if;
   end if;
   if op='invite' then
     if exists(select 1 from bia.memberships m join auth.users u on u.id=m.user_id where m.organization_id=org and lower(u.email)=lower(data->>'email')) then raise unique_violation; end if;
     delete from bia.invitations where organization_id=org and email=lower(data->>'email') and expires_at<=now();
     insert into bia.invitations(organization_id,email,staff_role,created_by,region_id,location_id)
       values(org,lower(data->>'email'),new_role,p_actor,region,site) returning id into target;
   elsif op='revoke' then
     delete from bia.invitations where organization_id=org and id=(data->>'invitationId')::uuid returning id into target;
     if not found then raise insufficient_privilege; end if;
   elsif op in ('assign','disable','enable') then
     update bia.memberships set active=case when op='assign' then active else op='enable' end,
       staff_role=case when op='assign' then new_role else staff_role end,
       location_id=case when op='assign' then site else location_id end,
       region_id=case when op='assign' then region else region_id end
     where organization_id=org and user_id=target and target<>p_actor and staff_role<>'owner'
       and (member.staff_role='owner' or staff_role<>'admin');
     if not found then raise insufficient_privilege; end if;
     if op in ('disable','assign') then
       delete from bia.invitations where organization_id=org and created_by=target;
     end if;
   else raise insufficient_privilege;
   end if;
 end if;
 insert into bia.access_history(actor,organization_id,action,subject) values(p_actor,org,op,target);
 return jsonb_build_object('organizationId',org);
end $$;
revoke all on function bia.account(uuid,text,jsonb) from public;
grant execute on function bia.account(uuid,text,jsonb) to bia_runtime;
