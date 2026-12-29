import { readdirSync, readFileSync } from "node:fs";
export const org = "00000000-0000-4000-8000-000000000001",
  staff = "00000000-0000-4000-8000-000000000002",
  other = "00000000-0000-4000-8000-000000000003";
export function fixture(spatial = true) {
  const migrations = readdirSync("migrations")
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((f) => readFileSync("migrations/" + f, "utf8"))
    .join("\n");
  // The native PostgreSQL concurrency test can also run on a machine without PostGIS.
  const ddl = spatial
    ? migrations
    : migrations
        .replace(/^create extension if not exists postgis.*$/im, "")
        .replace(/extensions.geography\(point,4326\)/g, "text")
        .replace(/^create index locations_geo.*$/im, "")
        .replace("point extensions.geography;", "point text;");
  return `create schema auth;create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,last_sign_in_at timestamptz);
 create role authenticated;create function auth.uid() returns uuid language sql as $$select null::uuid$$;
 create schema storage;create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
 create table storage.objects(bucket_id text,name text);
 ${ddl}
 insert into auth.users(id) values ('${org}'),('${staff}'),('${other}');
 update auth.users set email='demo@example.org',email_confirmed_at=now(); insert into bia.profiles values ('${org}','Owner'),('${staff}','Staff'),('${other}','Cashier');
 insert into bia.organizations(id,name) values ('${org}','Apparel');
 insert into bia.regions values ('${org}','${org}','West');
 insert into bia.locations(organization_id,id,region_id,name,kind) values ('${org}','${org}','${org}','Main','outlet'),('${org}','${staff}','${org}','Second','outlet'),('${org}','${other}','${org}','Outside','retailer');
 insert into bia.memberships(organization_id,user_id,staff_role,location_id) values ('${org}','${org}','owner',null),('${org}','${staff}','inventory_staff','${org}'),('${org}','${other}','cashier','${org}');
 insert into bia.categories(organization_id,id,name) values ('${org}','${org}','Shirts');
 insert into bia.products(organization_id,id,name,category_id,unit,currency) values ('${org}','${org}','Blue','${org}','piece','INR');
 insert into bia.variants(organization_id,id,product_id,sku,cost_minor,price_minor) values ('${org}','${org}','${org}','SW-01',250,499);`;
}
export const scope = { organizationId: org, locationId: org };
export const move = (action: string, quantity: number, more: object = {}) => ({
  ...scope,
  variantId: org,
  action,
  quantity,
  requestId: crypto.randomUUID(),
  reason: "Test",
  ...more,
});
