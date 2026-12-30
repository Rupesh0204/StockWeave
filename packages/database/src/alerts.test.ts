import { PGlite } from "@electric-sql/pglite";
import { postgis } from "@electric-sql/pglite-postgis";
import { test, expect } from "vitest";
import { fixture, org, staff, other, move } from "./stock-fixture.ts";
test("stock monitoring survives rollback, retries, expiry, role changes and recovery", async () => {
  const db = new PGlite({ extensions: { postgis } });
  try {
    await db.exec(fixture() + "set role bia_runtime");
    const post = (data: object) =>
      db.query("select bia.inventory($1,'stockMove',$2)", [
        org,
        JSON.stringify(data),
      ]);
    async function run() {
      return (await db.query<{ n: number }>("select bia.check_stock_jobs() n"))
        .rows[0].n;
    }
    async function alerts(actor = org, data: object = {}, op = "alerts") {
      return (
        await db.query<{
          r: {
            active: number;
            unread: number;
            delayed: number;
            items: {
              id: string;
              cause: string;
              state: string;
              quantity: number;
            }[];
          };
        }>("select bia.alerts($1,$2,$3) r", [
          actor,
          op,
          JSON.stringify({ organizationId: org, ...data }),
        ])
      ).rows[0].r;
    }
    const edit = (alertId: string, action: string, actor = org) =>
      alerts(actor, { alertId, action }, "alertUpdate");
    await db.exec("begin");
    await post(move("opening", 1, { batch: "A" }));
    await db.exec("rollback");
    expect(await run()).toBe(0);
    await post(move("opening", 4, { batch: "A" }));
    await post(move("minimum", 4));
    expect(await run()).toBe(1);
    expect(await run()).toBe(0);
    const low = (await alerts()).items[0];
    expect(low).toMatchObject({ cause: "low", quantity: 4, state: "open" });
    await edit(low.id, "read");
    expect((await alerts()).unread).toBe(0);
    expect((await alerts(staff)).unread).toBe(1);
    await expect(alerts(other)).rejects.toThrow();
    await expect(edit(low.id, "resolve")).rejects.toThrow();
    await edit(low.id, "acknowledge", staff);
    await edit(low.id, "mitigate");
    await post(move("minimum", 5));
    await run();
    expect((await alerts()).items).toMatchObject([
      { id: low.id, state: "mitigating" },
    ]);
    await post(move("receipt", 4, { batch: "B" }));
    await run();
    expect((await alerts()).active).toBe(0);
    expect((await alerts(org, { filter: "resolved" })).items[0].state).toBe(
      "resolved",
    );
    await post(move("minimum", 9));
    await run();
    expect((await alerts()).items[0].id).not.toBe(low.id);
    await db.exec(
      "reset role;update bia.memberships set location_id='" +
        staff +
        "' where user_id='" +
        staff +
        "';set role bia_runtime",
    );
    expect((await alerts(staff)).active).toBe(0);
    await expect(edit(low.id, "read", staff)).rejects.toThrow();
    const setup = async (sql: string) =>
      db.exec("reset role;" + sql + ";set role bia_runtime");
    await setup(
      "update bia.stock_lots set expires=(now() at time zone 'Asia/Kolkata')::date;update bia.stock_jobs set due=now()",
    );
    await run();
    expect((await alerts()).items.map((i) => i.cause)).toContain("expiring");
    await setup(
      "update bia.stock_lots set expires=current_date-3;update bia.stock_jobs set due=now()",
    );
    await run();
    expect((await alerts()).items.map((i) => i.cause).sort()).toEqual([
      "expired",
      "stockout",
    ]);
    await setup(
      "alter table bia.stock_alerts add constraint test_failure check (quantity<0) not valid; update bia.stock_jobs set due=now()",
    );
    for (let n = 1; n <= 5; n++) {
      await setup("update bia.stock_jobs set due=now()");
      expect(await run()).toBe(1);
      expect(await run()).toBe(0);
    }
    expect((await alerts()).delayed).toBe(1);
    await setup("alter table bia.stock_alerts drop constraint test_failure");
    await post(move("minimum", 1));
    expect(await run()).toBe(1);
    expect((await alerts()).delayed).toBe(0);
  } finally {
    await db.close();
  }
}, 60000);
