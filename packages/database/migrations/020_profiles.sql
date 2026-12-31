alter table bia.profiles add column phone text
  check (phone ~ '^[+][1-9][0-9]{7,14}$');

alter table bia.memberships
  add column job_title text check (length(job_title)<=80),
  add column department text check (length(department)<=80),
  add column away_until timestamptz;

alter table bia.locations drop constraint locations_status_check,
  add constraint locations_status_check check(status in ('operating','paused','maintenance','closed'));

-- Preserve the verified account and invitation flow. Only the wrapper may call it.
alter function bia.account(uuid,text,jsonb) rename to account_base;
revoke all on function bia.account_base(uuid,text,jsonb) from bia_runtime, public;

create function bia.account(p_actor uuid, op text, data jsonb)
returns jsonb language plpgsql security definer set search_path = pg_catalog,bia as $$
declare
  org uuid := (data->>'organizationId')::uuid;
  result jsonb;
begin
  result := bia.account_base(p_actor,op,data);
  if op='overview' then
    return result || (select jsonb_build_object('phone',phone) from bia.profiles where id=p_actor);
  elsif op='profile' then
    if data ? 'phone' then
      update bia.profiles set phone=nullif(data->>'phone','') where id=p_actor;
    end if;
    if org is not null then
      if data ? 'availability' and data->>'availability' not in ('keep','available','24','48') then
        raise check_violation;
      end if;
      update bia.memberships set
        job_title=nullif(trim(coalesce(data->>'jobTitle',job_title)),''),
        department=nullif(trim(coalesce(data->>'department',department)),''),
        away_until=case data->>'availability'
          when 'available' then null
          when '24' then now()+interval '24 hours'
          when '48' then now()+interval '48 hours'
          else away_until end
      where organization_id=org and user_id=p_actor and active;
      if not found then raise insufficient_privilege; end if;
    end if;
  elsif op='workspace' then
    -- Enrich only the locations and members returned by the existing access checks.
    result := result || (select jsonb_build_object('jobTitle',job_title,'department',department,
      'awayUntil',case when away_until>now() then away_until end)
      from bia.memberships where organization_id=org and user_id=p_actor);
    result := jsonb_set(result,'{locations}',coalesce((
      select jsonb_agg(item || jsonb_build_object('status',l.status,'timezone',l.timezone) order by l.name)
      from jsonb_array_elements(result->'locations') item
      join bia.locations l on l.organization_id=org and l.id=(item->>'id')::uuid
    ),'[]'::jsonb));
    if result ? 'members' then
      result := jsonb_set(result,'{members}',(
        select jsonb_agg(item || jsonb_build_object('jobTitle',m.job_title,'department',m.department,
          'awayUntil',case when m.active and m.away_until>now() then m.away_until end) order by item->>'name')
        from jsonb_array_elements(result->'members') item
        join bia.memberships m on m.organization_id=org and m.user_id=(item->>'id')::uuid
      ));
    end if;
  end if;
  return result;
end $$;
revoke all on function bia.account(uuid,text,jsonb) from public;
grant execute on function bia.account(uuid,text,jsonb) to bia_runtime;