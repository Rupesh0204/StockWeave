create table bia.team_tasks (
 organization_id uuid, id uuid default gen_random_uuid(),location_id uuid not null,alert_id uuid,
 title text not null check(length(btrim(title)) between 1 and 140),
 assignee uuid not null,due date not null,
 state text not null default 'open' check(state in ('open','working','review','closed')),
 escalated boolean not null default false,revision int not null default 0,
 updated timestamptz not null default clock_timestamp(),
 primary key(organization_id,id),
 foreign key(organization_id,location_id) references bia.locations,
 foreign key(organization_id,alert_id) references bia.stock_alerts
);
create unique index task_alert on bia.team_tasks(organization_id,alert_id) where state<>'closed';
create index task_site on bia.team_tasks(organization_id,location_id,updated desc);
create table bia.task_history(
 organization_id uuid,task_id uuid,revision int,actor uuid not null,
 action text not null,note text not null check(length(note)<=800),
 assigned uuid,created timestamptz not null default clock_timestamp(),
 primary key(organization_id,task_id,revision),
 foreign key(organization_id,task_id) references bia.team_tasks
);
alter table bia.team_tasks enable row level security;
alter table bia.task_history enable row level security;

create function bia.collaboration(p_actor uuid,op text,data jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,bia as $$
declare
 org uuid:=(data->>'organizationId')::uuid;
 site uuid:=(data->>'locationId')::uuid;
 linked uuid:=(data->>'alertId')::uuid;
 person uuid:=(data->>'assignee')::uuid;
 act text:=data->>'action';
 body text:=btrim(coalesce(data->>'note',''));
 tab text:=coalesce(data->>'filter','active');
 member bia.memberships;
 manager boolean;
 sites uuid[];
 job bia.team_tasks;
begin
 select * into member from bia.memberships where organization_id=org and user_id=p_actor and active for share;
 if not found or member.staff_role='cashier' then raise insufficient_privilege;end if;
 manager:=member.staff_role in ('owner','admin','regional_manager','branch_manager','warehouse_manager');
 select array_agg(id) into sites from bia.locations where organization_id=org and kind<>'retailer'
 and (member.location_id is null or member.location_id=id)
 and (member.region_id is null or member.region_id=region_id);
 if site is not null and not coalesce(site=any(sites),false) then raise insufficient_privilege;end if;
 if linked is not null then
  select location_id into site from bia.stock_alerts where organization_id=org and id=linked
   and location_id=any(sites) and (site is null or location_id=site) and (op='tasks' or resolved_at is null) for share;
  if not found then raise insufficient_privilege;end if;
 end if;
 if op='tasks' then
  return (with visible as (
    select t.*,l.name location,(t.due<(now() at time zone l.timezone)::date and t.state<>'closed') overdue
    from bia.team_tasks t join bia.locations l on l.organization_id=org and l.id=t.location_id
    where t.organization_id=org and t.location_id=any(sites) and (site is null or t.location_id=site)
     and (linked is null or t.alert_id=linked)
  ), filtered as (
    select * from visible where case tab when 'closed' then state='closed' when 'mine' then assignee=p_actor and state<>'closed'
    when 'escalated' then escalated and state<>'closed' when 'review' then state='review'
    when 'overdue' then overdue else state<>'closed' end
  ), page_rows as (
    select * from filtered order by escalated desc,overdue desc,updated desc,id limit 15 offset coalesce((data->>'page')::int,0)*15
  )
  select jsonb_build_object('manager',manager,'write',member.staff_role<>'analyst','me',p_actor,'site',site,
   'locations',coalesce((select jsonb_agg(jsonb_build_object('id',l.id,'name',l.name,'people',
    coalesce((select jsonb_agg(jsonb_build_object('id',m.user_id,'name',p.display_name,'role',m.staff_role) order by p.display_name)
     from bia.memberships m join bia.profiles p on p.id=m.user_id where m.organization_id=org and m.active
      and m.staff_role not in ('analyst','cashier') and (manager or m.user_id=p_actor)
      and (m.location_id is null or m.location_id=l.id) and (m.region_id is null or m.region_id=l.region_id)),'[]'))
    order by l.name) from bia.locations l where l.organization_id=org and l.id=any(sites)),'[]'),
   'total',(select count(*) from filtered),'active',(select count(*) from visible where state<>'closed'),
   'overdue',(select count(*) from visible where overdue),'escalated',(select count(*) from visible where escalated),
   'review',(select count(*) from visible where state='review'),
   'items',coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'title',t.title,'location',t.location,
    'locationId',t.location_id,'revision',t.revision,'assignee',t.assignee,'assignedName',coalesce(p.display_name,'Former member'),
    'due',t.due,'state',t.state,'escalated',t.escalated,'overdue',t.overdue,'alert',a.state,'sku',v.sku,
    'history',(select jsonb_agg(jsonb_build_object('action',h.action,'actor',coalesce(u.display_name,'Former member'),
     'assigned',n.display_name,'note',h.note,'at',h.created) order by h.revision)
     from bia.task_history h left join bia.profiles u on u.id=h.actor left join bia.profiles n on n.id=h.assigned
     where h.organization_id=org and h.task_id=t.id)) order by t.escalated desc,t.overdue desc,t.updated desc,t.id)
    from page_rows t left join bia.profiles p on p.id=t.assignee
    left join bia.stock_alerts a on a.organization_id=org and a.id=t.alert_id
    left join bia.variants v on v.organization_id=org and v.id=a.variant_id),'[]')));
 end if;
 if op<>'taskUpdate' or member.staff_role='analyst' then raise insufficient_privilege;end if;
 if act<>'create' then
  select * into job from bia.team_tasks where organization_id=org and id=(data->>'taskId')::uuid
   and location_id=any(sites) for update;
  if not found then raise insufficient_privilege;end if;
  if job.revision is distinct from (data->>'revision')::int then raise exception 'stale task' using errcode='P1901';end if;
  if job.state='closed' or (not manager and job.assignee<>p_actor and act not in ('comment','escalate')) then raise insufficient_privilege;end if;
  site:=job.location_id;
 end if;
 if act in ('assign','create') then
  if not manager and (act='assign' or person<>p_actor) then raise insufficient_privilege;end if;
  perform 1 from bia.memberships m join bia.locations l on l.organization_id=org and l.id=site
   where m.organization_id=org and m.user_id=person and m.active and m.staff_role not in ('analyst','cashier')
   and (m.location_id is null or m.location_id=site) and (m.region_id is null or m.region_id=l.region_id) for share of m;
  if not found then raise insufficient_privilege;end if;
 end if;
 if act in ('comment','escalate','submit','return','close','acknowledge') and body='' then raise check_violation;end if;
 if act='create' then
  insert into bia.team_tasks(organization_id,location_id,title,assignee,due,alert_id)
   values(org,site,btrim(data->>'title'),person,(data->>'due')::date,linked) returning * into job;
 else
  case
   when act='start' and job.state='open' then job.state:='working';
   when act='submit' and job.state='working' then job.state:='review';
   when act='return' and manager and job.state='review' then job.state:='working';
   when act='close' and manager and job.state='review' and not job.escalated then job.state:='closed';
   when act='escalate' and not job.escalated then job.escalated:=true;
   when act='acknowledge' and manager and job.escalated then job.escalated:=false;
   when act='assign' and manager and person<>job.assignee then job.assignee:=person;job.state:='open';
   when act='comment' then null;
   else raise insufficient_privilege;
  end case;
  update bia.team_tasks set state=job.state,assignee=job.assignee,escalated=job.escalated,revision=revision+1,updated=clock_timestamp()
   where organization_id=org and id=job.id returning * into job;
 end if;
 insert into bia.task_history(organization_id,task_id,revision,actor,action,note,assigned)
 values(org,job.id,job.revision,p_actor,act,body,case when act in ('create','assign') then person end);
 return jsonb_build_object('id',job.id,'revision',job.revision);
end $$;
revoke all on function bia.collaboration(uuid,text,jsonb) from public;
grant execute on function bia.collaboration(uuid,text,jsonb) to bia_runtime;