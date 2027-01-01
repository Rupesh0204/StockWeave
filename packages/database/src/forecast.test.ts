import { PGlite } from "@electric-sql/pglite";
import { postgis } from "@electric-sql/pglite-postgis";
import { test, expect } from "vitest";
import { fixture, org, other, staff, scope } from "./stock-fixture.ts";
test("daily forecast history respects outlet permissions, voids, gaps and local business day", async () => {
  const db = new PGlite({ extensions: { postgis } });
  try {
    await db.exec(
      fixture() +
        `
 update bia.memberships set location_id='${org}',staff_role='branch_manager' where user_id='${staff}';
 insert into bia.pos_receipts(organization_id,location_id,actor,request_id,payload,kind,business_day,receipt)
 select '${org}','${org}','${org}',gen_random_uuid(),'{}','sale',(now() at time zone 'Asia/Kolkata')::date-i,
 jsonb_build_object('lines',jsonb_build_array(jsonb_build_object('id','${org}','quantity',i+1,'direction','sold')))
 from generate_series(0,4) days(i) where i<>2;
 insert into bia.pos_receipts(organization_id,location_id,actor,request_id,payload,kind,business_day,receipt,original_id)
 select organization_id,location_id,actor,gen_random_uuid(),'{}','cancel',business_day,'{}',id from bia.pos_receipts
 where business_day=(now() at time zone 'Asia/Kolkata')::date-3;
 set role bia_runtime;`,
    );
    const roles = async (actor: string) =>
      (
        await db.query<{ s: { organizations: { role: string }[] } }>(
          "select bia.login_scope($1) s",
          [actor],
        )
      ).rows[0].s.organizations;
    expect(await roles(org)).toEqual([{ role: "owner" }]);
    expect(await roles(staff)).toEqual([{ role: "branch_manager" }]);
    await expect(
      roles("00000000-0000-4000-8000-000000000090"),
    ).rejects.toThrow();
    const cfg = {
      ...scope,
      variantId: org,
      horizon: 7,
      version: "weekly-ridge-v1",
    };
    async function call(data: object = {}, actor = staff, op = "forecast") {
      return (
        await db.query<{
          r: {
            values: number[];
            through: string;
            result: { issued: string };
            locations: unknown[];
          };
        }>("select bia.forecasting($1,$2,$3) r", [
          actor,
          op,
          JSON.stringify({ ...cfg, ...data }),
        ])
      ).rows[0].r;
    }
    const history = await call();
    expect(history.values).toEqual([5, 0, 0, 2]);
    expect((await call({}, staff, "forecastOptions")).locations).toHaveLength(
      1,
    );
    await expect(call({}, other)).rejects.toThrow();
    await expect(call({ locationId: staff })).rejects.toThrow();
    await expect(call({ organizationId: staff })).rejects.toThrow();
    await expect(call({ variantId: other })).rejects.toThrow();
    expect((await call({ locationId: staff }, org)).values).toEqual([]);
    const result = {
      version: cfg.version,
      through: history.through,
      horizon: 7,
      points: Array(7).fill({ units: 3 }),
    };
    const saved = await call({ result }, staff, "forecastSave");
    expect(saved.result.issued).toBeTruthy();
    expect(await call()).toEqual(saved);
    expect((await call({ horizon: 14 })).values).toEqual(history.values);
    await expect(
      call(
        { result: { ...result, through: "2000-01-01" } },
        staff,
        "forecastSave",
      ),
    ).rejects.toThrow();
  } finally {
    await db.close();
  }
}, 60000);
