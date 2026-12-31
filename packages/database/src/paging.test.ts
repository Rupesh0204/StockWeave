import { PGlite } from "@electric-sql/pglite";
import { postgis } from "@electric-sql/pglite-postgis";
import { test, expect } from "vitest";
import { fixture, org, staff, other } from "./stock-fixture.ts";
test("Quality pages preserve scoped totals, filters and trace across locations", async () => {
  const db = new PGlite({ extensions: { postgis } });
  try {
    await db.exec(
      fixture() +
        `insert into bia.stock_lots(organization_id,location_id,variant_id,batch,cost_minor,available,quarantine,expires)
 select '${org}',s.id,'${org}','TEST-'||i,100,5,case when i=12 then 2 else 0 end,current_date+3 from generate_series(1,24) i cross join bia.locations s where kind='outlet';set role bia_runtime`,
    );
    const list = async (params: object = {}, user = org) =>
      (
        await db.query<{
          d: {
            lots: { id: string }[];
            total: number;
            summary: { held: number; soon: number };
          };
        }>("select bia.quality_page($1,$2) d", [
          user,
          JSON.stringify({ organizationId: org, ...params }),
        ])
      ).rows[0].d;
    const inventory = async (params: object, actor = org) =>
      (
        await db.query<{
          d: {
            items: {
              physical: number;
              valuation: number | null;
              batches: number;
            }[];
            lots: object[];
          };
        }>("select bia.inventory_view($1,$2) d", [
          actor,
          JSON.stringify({ organizationId: org, locationId: org, ...params }),
        ])
      ).rows[0].d;
    expect((await inventory({})).items[0]).toMatchObject({
      batches: 24,
      physical: 122,
      valuation: 12200,
    });
    expect((await inventory({ variantId: org })).lots).toHaveLength(24);
    expect((await inventory({}, other)).items[0].valuation).toBeNull();
    await expect(inventory({ locationId: staff }, other)).rejects.toThrow();
    const chart = (actor: string) =>
      db.query("select bia.dashboard_sales($1,$2) d", [
        actor,
        JSON.stringify({
          organizationId: org,
          from: "2026-12-01",
          to: "2026-12-31",
        }),
      ]);
    expect((await chart(org)).rows[0]).toEqual({ d: { lines: [] } });
    await expect(chart(other)).rejects.toThrow();
    const one = await list(),
      two = await list({ page: 1 });
    expect(one.total).toBe(48);
    expect(one.lots).toHaveLength(20);
    expect(new Set([...one.lots, ...two.lots].map((l) => l.id)).size).toBe(40);
    expect(one.summary).toMatchObject({ held: 2, soon: 48 });
    expect((await list({ search: "test-12" })).total).toBe(2);
    expect((await list({ condition: "Quarantine" }, staff)).total).toBe(1);
    expect(
      (await list({ variantId: org, batch: "TEST-12" }, staff)).total,
    ).toBe(1);
    await expect(list({ locationId: staff }, staff)).rejects.toThrow();
    await expect(list({}, other)).rejects.toThrow();
  } finally {
    await db.close();
  }
}, 60000);
