-- Current positions, independent of the period used for till activity.
create function bia.report_stock(p_actor uuid,data jsonb)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,bia as $$
declare
 org uuid:=(data->>'organizationId')::uuid;
 site uuid:=(data->>'locationId')::uuid;
 member bia.memberships;
 scope_ids uuid[];
begin
 select * into member from bia.memberships where organization_id=org and user_id=p_actor and active;
 if not found or member.staff_role not in ('owner','admin','analyst','regional_manager','branch_manager','warehouse_manager') then raise insufficient_privilege;end if;
 select array_agg(id) into scope_ids from bia.locations where organization_id=org and kind<>'retailer'
 and (member.region_id is null or member.region_id=region_id)
 and (member.location_id is null or member.location_id=id) and (site is null or site=id);
 if site is not null and scope_ids is null then raise insufficient_privilege;end if;
 return (with locations as (
 select id,name,kind,(now() at time zone timezone)::date today from bia.locations where organization_id=org and id=any(scope_ids)
 ), positions as (
 select l.id as site,l.name location,v.sku,p.name product,p.unit,p.currency,m.minimum,
 coalesce(sum(case when b.expires<l.today or r.id is not null then 0 else b.available end),0) available,
 coalesce(sum(case when b.expires<l.today then 0 else b.reserved end),0) reserved,
 coalesce(sum(case when b.expires<l.today then 0 else b.quarantine end),0) quarantine,
 coalesce(sum(b.damaged),0) damaged,coalesce(sum(b.transit),0) transit,
 coalesce(sum(b.expired+case when b.expires<l.today then b.available+b.reserved+b.quarantine else 0 end),0) expired,
 coalesce(bool_or(r.id is not null),false) recall
 from bia.stock_minimums m join locations l on m.location_id=l.id
 join bia.variants v on v.organization_id=org and v.id=m.variant_id
 join bia.products p on p.organization_id=org and p.id=v.product_id
 left join bia.stock_lots b on b.organization_id=org and b.location_id=l.id and b.variant_id=m.variant_id
 left join bia.batch_recalls r on r.organization_id=org and r.variant_id=m.variant_id and r.batch=b.batch and r.closed_at is null
 where m.organization_id=org group by l.id,l.name,v.sku,p.name,p.unit,p.currency,m.minimum
 )
 select jsonb_build_object('asOf',now(),'locations',coalesce((select jsonb_agg(l order by name) from locations l),'[]'),
 'positions',coalesce((select jsonb_agg(s order by location,sku) from positions s),'[]')));
end $$;
revoke all on function bia.report_stock(uuid,jsonb) from public;
grant execute on function bia.report_stock(uuid,jsonb) to bia_runtime;