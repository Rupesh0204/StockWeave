import { PGlite } from "@electric-sql/pglite";
import { test, expect } from "vitest";
import { fixture, org, staff, other } from "./stock-fixture.ts";
test("impact isolates assigned outlets, excludes recalled stock and removes tax", async () => {
  const db = new PGlite();
  try {
    await db.exec(
      fixture(false) +
        `
 update bia.memberships set staff_role='branch_manager' where user_id='${staff}';
 insert into bia.stock_lots(organization_id,location_id,variant_id,batch,cost_minor,available)
 values ('${org}','${org}','${org}','A',20,40),('${org}','${org}','${org}','B',20,5);
 insert into bia.batch_recalls(organization_id,variant_id,batch,reason,opened_by) values('${org}','${org}','B','test','${org}');

 insert into bia.pos_receipts(organization_id,location_id,actor,request_id,payload,kind,business_day,receipt)
 values('${org}','${org}','${org}',gen_random_uuid(),'{}','sale',(now() at time zone 'Asia/Kolkata')::date,
 '{"lines":[{"direction":"sold","id":"${org}","quantity":2,"total":990,"tax":90}]}');
 set role bia_runtime;`,
    );
    const call = async (actor: string) =>
      (
        await db.query<{ r: { sites: unknown[] } }>(
          "select bia.impact($1,$2) r",
          [actor, JSON.stringify({ organizationId: org, variantId: org })],
        )
      ).rows[0].r.sites;
    expect(await call(org)).toHaveLength(2);
    expect(await call(staff)).toEqual([
      expect.objectContaining({
        sold: 2,
        price: 450,
        recall: true,
        lots: [{ qty: 40, due: null, expires: null }],
      }),
    ]);
    await expect(call(other)).rejects.toMatchObject({ code: "42501" });
  } finally {
    await db.close();
  }
}, 30000);
