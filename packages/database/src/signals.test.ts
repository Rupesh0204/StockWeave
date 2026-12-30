import { PGlite } from "@electric-sql/pglite";
import { postgis } from "@electric-sql/pglite-postgis";
import { test, expect } from "vitest";
import { fixture, org, staff, other, move } from "./stock-fixture.ts";
test("daily observations, regional scope, retries, alerts and recovery", async () => {
  const db = new PGlite({ extensions: { postgis } });
  try {
    await db.exec(
      fixture() +
        `update bia.locations set working_days=array[1,2,3,4,5,6,7]::smallint[];`,
    );
    await db.exec(
      "update bia.locations set working_days=array[1,2,3,4,5,6]::smallint[]",
    );
    const closed = await db.query<{ s: { days: { trading: boolean }[] } }>(
      "select bia.sales_window($1,$1,$1,'2025-07-06') s",
      [org],
    );
    expect(closed.rows[0].s.days[62].trading).toBe(false);
    expect(closed.rows[0].s.days[61].trading).toBe(true);
    for (const locationId of [org, staff]) {
      await db.query("select bia.inventory($1,'stockMove',$2)", [
        org,
        JSON.stringify({ ...move("opening", 100, { batch: "X" }), locationId }),
      ]);
    }
    await db.exec(`alter table bia.stock_events disable trigger user;update bia.stock_events set happened_at=now()-interval '70 days';alter table bia.stock_events enable trigger user;
 insert into bia.pos_receipts(organization_id,location_id,actor,request_id,payload,kind,business_day,receipt)
 select '${org}',id,'${org}',gen_random_uuid(),'{}','sale',(now() at time zone timezone)::date-i,
 jsonb_build_object('lines',jsonb_build_array(jsonb_build_object('id','${org}','quantity',case when i=1 then 30 else 5 end,'direction','sold')))
 from bia.locations cross join generate_series(0,63) i where kind='outlet';set role bia_runtime`);
    type Job = {
      lease: string;
      series: { through: string; days: { sold: number; stocked: boolean }[] };
    };
    const claim = async () =>
      (await db.query<{ jobs: Job[] }>("select bia.claim_signals() jobs"))
        .rows[0].jobs;
    async function read(actor = org, alerts = false) {
      const query = alerts
        ? "select bia.alerts($1,'alerts',$2) r"
        : "select bia.signals($1,$2) r";
      return (
        await db.query<{
          r: {
            items: { peers: number; cause: string }[];
            active: number;
            pending: number;
          };
        }>(query, [actor, JSON.stringify({ organizationId: org })])
      ).rows[0].r;
    }
    const finish = async (job: Job, direction = "surge") =>
      (
        await db.query<{ ok: boolean }>("select bia.finish_signal($1,$2) ok", [
          job.lease,
          JSON.stringify({
            direction,
            pattern: direction === "normal" ? "recovered" : "single",
            evidence: Array(7).fill({
              day: job.series.through,
              sold: 30,
              expected: 5,
              direction,
            }),
          }),
        ])
      ).rows[0].ok;
    const batch = await claim();
    expect(batch).toHaveLength(2);
    expect(await claim()).toHaveLength(0);
    expect(batch[0].series.days).toHaveLength(63);
    expect(batch[0].series.days[62]).toMatchObject({ sold: 30, stocked: true });
    expect((await read()).pending).toBe(2);
    for (const job of batch) expect(await finish(job)).toBe(true);
    expect(await finish(batch[0])).toBe(false);
    expect((await read()).items[0].peers).toBe(2);
    expect((await read(org, true)).active).toBe(2);
    await expect(read(other)).rejects.toThrow();
    await expect(read(staff)).rejects.toThrow();
    expect((await read(staff, true)).active).toBe(0);
    await db.exec(
      `reset role;update bia.memberships set staff_role='branch_manager' where user_id='${staff}';set role bia_runtime`,
    );
    expect((await read(staff)).items[0].peers).toBe(1);
    expect((await read(staff)).items).toHaveLength(1);
    await db.exec(
      "reset role;update bia.demand_signals set business_day=business_day-1;update bia.signal_jobs set due=now(),checked_day=checked_day-1;set role bia_runtime",
    );
    for (const job of await claim()) await finish(job, "normal");
    expect((await read(org, true)).active).toBe(0);
  } finally {
    await db.close();
  }
}, 60000);
