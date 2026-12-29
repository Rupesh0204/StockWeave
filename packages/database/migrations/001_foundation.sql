create schema if not exists extensions;
create extension if not exists postgis with schema extensions;
create schema bia;
create role bia_runtime login noinherit nobypassrls;
grant usage on schema bia, extensions to bia_runtime;

create table bia.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (trim(name) <> ''),
  created_at timestamptz not null default now()
);
create table bia.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null
);
create table bia.memberships (
  organization_id uuid references bia.organizations(id),
  user_id uuid references bia.profiles(id) on delete cascade,
  active boolean not null default true,
  primary key (organization_id, user_id)
);
create index memberships_by_user on bia.memberships(user_id,organization_id);
create table bia.regions (
  organization_id uuid references bia.organizations(id),
  id uuid default gen_random_uuid(),
  name text not null,
  primary key (organization_id,id),
  unique(organization_id,name)
);
create table bia.locations (
  organization_id uuid not null,
  id uuid default gen_random_uuid(),
  region_id uuid not null,
  name text not null,
  kind text not null check(kind in ('outlet','warehouse','factory','distribution_center','retailer')),
  timezone text not null default 'Asia/Kolkata',
  coordinates extensions.geography(point,4326),
  primary key (organization_id,id),
  foreign key (organization_id,region_id) references bia.regions(organization_id,id)
);
create index locations_region on bia.locations(organization_id,region_id);
create index locations_geo on bia.locations using gist (coordinates);

-- Transaction-local settings come only from the trusted API after authentication.
create function bia.actor() returns uuid language sql stable as $$
  select nullif(current_setting('bia.actor',true),'')::uuid
$$;
create function bia.tenant() returns uuid language sql stable as $$
  select nullif(current_setting('bia.tenant',true),'')::uuid
$$;

alter table bia.memberships enable row level security;
create policy own_membership on bia.memberships for select to bia_runtime
  using (active and user_id=bia.actor() and organization_id=bia.tenant());

create function bia.member_of(target uuid) returns boolean language sql stable as $$
  select exists(select 1 from bia.memberships where organization_id=target
    and user_id=bia.actor() and active and target=bia.tenant())
$$;

alter table bia.profiles enable row level security;
alter table bia.organizations enable row level security;
alter table bia.regions enable row level security;
alter table bia.locations enable row level security;
create policy own_profile on bia.profiles for select to bia_runtime
  using (id=bia.actor() and bia.member_of(bia.tenant()));
create policy member_org on bia.organizations for select to bia_runtime using (bia.member_of(id));
create policy member_region on bia.regions for select to bia_runtime using (bia.member_of(organization_id));
create policy member_location on bia.locations for select to bia_runtime using (bia.member_of(organization_id));

-- Add writes and finer location scopes alongside the corresponding role checks.
grant select on bia.organizations,bia.profiles,bia.memberships,bia.regions,bia.locations to bia_runtime;
