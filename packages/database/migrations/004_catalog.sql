create table bia.categories(
 organization_id uuid references bia.organizations,
 id uuid default gen_random_uuid(),
 name text not null check(length(trim(name)) between 1 and 80),
 subcategory text not null default '' check(length(subcategory)<=80),
 primary key(organization_id,id)
);
create unique index categories_path on bia.categories(organization_id,lower(name),lower(subcategory));

create table bia.products(
 organization_id uuid references bia.organizations,
 id uuid default gen_random_uuid(),
 category_id uuid not null,
 name text not null check(length(trim(name)) between 1 and 120),
 manufacturer text not null default '',
 unit text not null check(unit in ('piece','pair','pack','box','kg','litre')),
 shelf_days integer check(shelf_days between 1 and 36500),
 currency text not null check(currency in ('INR','USD')),
 active boolean not null default true,
 revision integer not null default 1,
 primary key(organization_id,id),
 foreign key(organization_id,category_id) references bia.categories
);
create index products_directory on bia.products(organization_id,category_id,active,name);
create table bia.variants(
 organization_id uuid not null,
 id uuid default gen_random_uuid(),
 product_id uuid not null,
 sku text not null check(sku ~ '^[A-Z0-9][A-Z0-9._-]{0,47}$'),
 barcode text,
 size text not null default '',
 color text not null default '',
 style text not null default '',
 cost_minor integer not null check(cost_minor>=0),
 price_minor integer not null check(price_minor>=0),
 primary key(organization_id,id),
 unique(organization_id,sku),
 unique(organization_id,barcode),
 foreign key(organization_id,product_id) references bia.products
);
create index variants_product on bia.variants(organization_id,product_id);
alter table bia.products enable row level security;
alter table bia.categories enable row level security;
alter table bia.variants enable row level security;

-- Product images live in a private bucket. Object bytes are managed by the Storage API.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 values('stockweave-products','stockweave-products',false,2097152,array['image/webp']);
create function bia.can_access_image(object_name text, writing boolean)
returns boolean language sql stable security definer set search_path=pg_catalog,bia as $$
 select exists(select 1 from bia.memberships m join bia.products p on p.organization_id=m.organization_id
 where m.user_id=auth.uid() and m.active and (not writing or m.staff_role in ('owner','admin'))
 and object_name=p.organization_id::text||'/'||p.id::text||'.webp')
$$;
revoke all on function bia.can_access_image(text,boolean) from public;
grant execute on function bia.can_access_image(text,boolean) to authenticated;
create policy stockweave_image_read on storage.objects for select to authenticated
 using(bucket_id='stockweave-products' and bia.can_access_image(name,false));
create policy stockweave_image_add on storage.objects for insert to authenticated
 with check(bucket_id='stockweave-products' and bia.can_access_image(name,true));
create policy stockweave_image_edit on storage.objects for update to authenticated
 using(bucket_id='stockweave-products' and bia.can_access_image(name,true))
 with check(bucket_id='stockweave-products' and bia.can_access_image(name,true));
create policy stockweave_image_remove on storage.objects for delete to authenticated
 using(bucket_id='stockweave-products' and bia.can_access_image(name,true));

create function bia.catalog(p_actor uuid, op text, data jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,bia as $$
declare
 org uuid := (data->>'organizationId')::uuid;
 member bia.memberships;
 manager boolean;
 currency_code text;
 category uuid;
 product uuid;
 variant uuid;
 item jsonb;
 v jsonb;
 q text:=lower(trim(coalesce(data->>'search','')));
 state text:=coalesce(data->>'status','all');
 filter_category uuid:=(data->>'categoryId')::uuid;
begin
 select * into member from bia.memberships where organization_id=org and user_id=p_actor and active for share;
 if not found then raise insufficient_privilege; end if;
 manager:=member.staff_role in ('owner','admin');
 select currency into currency_code from bia.organizations where id=org for share;
 if op='catalog' then
 return (with matches as (
 select p.* from bia.products p where p.organization_id=org
 and (filter_category is null or p.category_id=filter_category)
 and (state='all' or p.active=(state='active'))
 and (manager or p.active)
 and (q='' or strpos(lower(p.name||' '||p.manufacturer),q)>0 or exists(
 select 1 from bia.variants x where x.organization_id=org and x.product_id=p.id
 and strpos(lower(concat_ws(' ',x.sku,x.barcode,x.color,x.style,x.size)),q)>0))
 ), page as (select * from matches order by name,id limit 12 offset 12*coalesce((data->>'page')::int,0))
 select jsonb_build_object(
 'currency',currency_code,'manager',manager,'total',(select count(*) from matches),
 'categories',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'name',c.name,'subcategory',c.subcategory) order by c.name,c.subcategory) from bia.categories c where c.organization_id=org),'[]'),
 'products',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'categoryId',p.category_id,
 'manufacturer',p.manufacturer,'unit',p.unit,'shelfDays',p.shelf_days,'active',p.active,'revision',p.revision,'currency',p.currency,
 'hasImage',exists(select 1 from storage.objects o where o.bucket_id='stockweave-products' and o.name=org::text||'/'||p.id::text||'.webp'),
 'variants',(select jsonb_agg(jsonb_build_object('id',x.id,'sku',x.sku,'barcode',coalesce(x.barcode,''),'size',x.size,'color',x.color,'style',x.style,
 'cost',case when manager then x.cost_minor end,'price',x.price_minor) order by x.sku)
 from bia.variants x where x.organization_id=org and x.product_id=p.id)) order by p.name,p.id) from page p),'[]')));
 end if;
 if not manager then raise insufficient_privilege; end if;
 if op='category' then
   category:=(data->>'id')::uuid;
   if category is null then
    insert into bia.categories(organization_id,name,subcategory) values(org,data->>'name',data->>'subcategory') returning id into category;
   else
    update bia.categories set name=data->>'name',subcategory=data->>'subcategory' where organization_id=org and id=category;
    if not found then raise insufficient_privilege; end if;
   end if;
   insert into bia.access_history(actor,organization_id,action,subject) values(p_actor,org,'category_saved',category);
   return jsonb_build_object('id',category);
 elsif op='productStatus' then
   product:=(data->>'id')::uuid;
   update bia.products set active=(data->>'active')::boolean, revision=revision+1
    where organization_id=org and id=product and revision=(data->>'revision')::int;
   if not found then raise exception 'stale' using errcode='P0002'; end if;
   insert into bia.access_history(actor,organization_id,action,subject) values(p_actor,org,case when (data->>'active')::boolean then 'product_reactivated' else 'product_discontinued' end,product);
 elsif op in ('saveProduct','importProducts') then
   for item in select value from jsonb_array_elements(data->'products') loop
     product:=(item->>'id')::uuid;
     category:=(item->>'categoryId')::uuid;
     if product is null then
       insert into bia.products(organization_id,name,category_id,unit,currency,manufacturer,shelf_days)
       values(org,item->>'name',category,item->>'unit',currency_code,item->>'manufacturer',(item->>'shelfDays')::int) returning id into product;
     else
       if op='importProducts' then raise check_violation; end if;
       update bia.products set name=item->>'name',category_id=category,unit=item->>'unit',manufacturer=item->>'manufacturer',
         shelf_days=(item->>'shelfDays')::int,revision=revision+1
         where organization_id=org and id=product and revision=(item->>'revision')::int;
       if not found then raise exception 'stale' using errcode='P0002'; end if;
     end if;
     for v in select value from jsonb_array_elements(item->'variants') loop
       variant:=(v->>'id')::uuid;
       if variant is null then
         insert into bia.variants(organization_id,product_id,sku,cost_minor,price_minor)
           values(org,product,coalesce(nullif(v->>'sku',''),'SW-'||upper(left(replace(gen_random_uuid()::text,'-',''),12))),
           (v->>'cost')::int,(v->>'price')::int) returning id into variant;
       end if;
       update bia.variants set size=v->>'size',color=v->>'color',style=v->>'style',barcode=nullif(v->>'barcode',''),
         cost_minor=(v->>'cost')::int,price_minor=(v->>'price')::int
         where organization_id=org and product_id=product and id=variant and (v->>'sku'='' or sku=v->>'sku');
       if not found then raise check_violation; end if;
     end loop;
     if (select count(*) from bia.variants where organization_id=org and product_id=product)<>jsonb_array_length(item->'variants') then raise check_violation; end if;
     insert into bia.access_history(actor,organization_id,action,subject) values(p_actor,org,op,product);
   end loop;
 else raise insufficient_privilege;
 end if;
 return jsonb_build_object('id',product);
end $$;
revoke all on function bia.catalog(uuid,text,jsonb) from public;
grant execute on function bia.catalog(uuid,text,jsonb) to bia_runtime;
