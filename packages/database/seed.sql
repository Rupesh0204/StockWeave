-- Fictional tenants only. No credentials or live Auth accounts.
insert into bia.organizations(id,name) values
('00000000-0000-4000-8000-000000000001','Aster Apparel'),
('00000000-0000-4000-8000-000000000002','Indigo Footwear')
on conflict do nothing;

insert into bia.regions(organization_id,id,name)
select id,id,'Gujarat' from bia.organizations where id in
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002')
on conflict do nothing;

insert into bia.locations(organization_id,region_id,id,name,kind,coordinates)
select organization_id,id,id,'Ahmedabad Central','outlet',
  'SRID=4326;POINT(72.5714 23.0225)'::extensions.geography
from bia.regions where id=organization_id and id in
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002')
on conflict do nothing;
