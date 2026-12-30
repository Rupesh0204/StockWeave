import { PGlite } from "@electric-sql/pglite";
import { test, expect } from "vitest";
import { fixture, org, staff, other } from "./stock-fixture.ts";
test("exports isolate authorized sites, exclude retailers and remove expired availability", async () => {
  const db = new PGlite();
  try {
    await db.exec(
      fixture(false) +
        `
 update bia.memberships set staff_role='branch_manager' where user_id='${staff}';
 insert into bia.stock_minimums values('${org}','${org}','${org}',3);
 insert into bia.stock_lots(organization_id,location_id,variant_id,batch,cost_minor,available,expires)
 values('${org}','${org}','${org}','A',200,4,null),('${org}','${org}','${org}','B',200,2,'2020-01-01');
 set role bia_runtime;`,
    );
    const call = async (actor: string, locationId?: string) =>
      (
        await db.query<{ r: { locations: unknown[]; positions: unknown[] } }>(
          "select bia.report_stock($1,$2) r",
          [actor, JSON.stringify({ organizationId: org, locationId })],
        )
      ).rows[0].r;
    expect((await call(org)).locations).toHaveLength(2);
    expect((await call(staff)).locations).toHaveLength(1);
    expect((await call(staff)).positions).toMatchObject([
      { available: 4, expired: 2, minimum: 3 },
    ]);
    await expect(call(staff, staff)).rejects.toMatchObject({ code: "42501" });
    await expect(call(other)).rejects.toMatchObject({ code: "42501" });
  } finally {
    await db.close();
  }
}, 30000);
