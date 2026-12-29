import { PGlite } from "@electric-sql/pglite";
import { postgis } from "@electric-sql/pglite-postgis";
import { test, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
test("catalog scope, pricing, image permissions, rollback and lifecycle", async () => {
  const db = new PGlite({ extensions: { postgis } });
  try {
    await db.exec(`create schema auth;create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,last_sign_in_at timestamptz);
create role authenticated;create function auth.uid() returns uuid language sql as $$select current_setting('test.uid')::uuid$$;
create schema storage;create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
create table storage.objects(bucket_id text,name text);alter table storage.objects enable row level security;
grant usage on schema storage to authenticated;grant select,insert,update,delete on storage.objects to authenticated;`);
    for (const file of readdirSync("migrations")
      .filter((f) => f.endsWith(".sql"))
      .sort())
      await db.exec(readFileSync("migrations/" + file, "utf8"));
    await db.exec(readFileSync("seed.sql", "utf8"));
    const a = "00000000-0000-4000-8000-000000000001",
      b = "00000000-0000-4000-8000-000000000002",
      c = "00000000-0000-4000-8000-000000000003";
    await db.exec(`insert into auth.users(id) values ('${a}'),('${b}'),('${c}');
insert into bia.profiles values ('${a}','Owner'),('${b}','Cashier'),('${c}','Other');
insert into bia.memberships(organization_id,user_id,staff_role,location_id) values ('${a}','${a}','owner',null),('${a}','${b}','cashier','${a}'),('${b}','${c}','owner',null);set role bia_runtime`);
    async function call(action: string, payload: object = {}, actor = a) {
      const rows = await db.query<{
        result: {
          id: string;
          total: number;
          products: {
            hasImage: boolean;
            variants: { id: string; sku: string; cost: number | null }[];
          }[];
        };
      }>("select bia.catalog($1,$2,$3) result", [
        actor,
        action,
        JSON.stringify({ organizationId: a, ...payload }),
      ]);
      return rows.rows[0].result;
    }
    const category = { name: "Apparel", subcategory: "Shirts" };
    const { id: categoryId } = await call("category", category);
    await expect(call("category", category, b)).rejects.toThrow();
    await expect(call("catalog", { organizationId: b })).rejects.toThrow();
    const variant = {
      sku: "",
      barcode: "00012",
      size: "L",
      style: "",
      color: "Teal",
      price: 129900,
      cost: 68000,
    };
    const product = {
      categoryId,
      name: "Linen",
      manufacturer: "Aster",
      unit: "piece",
      shelfDays: null,
      variants: [variant],
    };
    const { id } = await call("saveProduct", { products: [product] });
    const generated = (await call("catalog", { search: "teal" })).products[0]
      .variants[0];
    expect(generated.sku).toMatch(/^SW-/);
    expect(
      (await call("catalog", {}, b)).products[0].variants[0].cost,
    ).toBeNull();
    await expect(
      call("importProducts", {
        products: [
          { ...product, variants: [{ ...variant, barcode: "" }] },
          product,
        ],
      }),
    ).rejects.toThrow();
    expect((await call("catalog")).total).toBe(1);
    await call("saveProduct", {
      products: [
        {
          ...product,
          id,
          revision: 1,
          variants: [{ ...variant, ...generated, price: 10000 }],
        },
      ],
    });
    await expect(
      call("productStatus", { id, active: false, revision: 1 }),
    ).rejects.toThrow();
    await db.exec(
      `reset role;set role authenticated;set test.uid='${a}';insert into storage.objects values ('stockweave-products','${a}/${id}.webp');set test.uid='${c}'`,
    );
    expect((await db.query("select * from storage.objects")).rows).toHaveLength(
      0,
    );
    await db.exec(`set test.uid='${b}'`);
    expect((await db.query("select * from storage.objects")).rows).toHaveLength(
      1,
    );
    await expect(
      db.exec(
        `insert into storage.objects values ('stockweave-products','${a}/${id}.webp')`,
      ),
    ).rejects.toThrow();
    await db.exec("reset role;set role bia_runtime");
    expect((await call("catalog")).products[0].hasImage).toBe(true);
    await call("productStatus", { id, active: false, revision: 2 });
    expect((await call("catalog", {}, b)).total).toBe(0);
    await call("productStatus", { id, active: true, revision: 3 });
    expect((await call("catalog", { search: "00012" })).total).toBe(1);
  } finally {
    await db.close();
  }
}, 60000);
