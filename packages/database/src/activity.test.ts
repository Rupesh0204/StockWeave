import { PGlite } from "@electric-sql/pglite";
import { postgis } from "@electric-sql/pglite-postgis";
import { test, expect } from "vitest";
import { fixture, org, staff, other, move } from "./stock-fixture.ts";
test("stock change tokens and journeys follow location and actor scope", async () => {
  const db = new PGlite({ extensions: { postgis } });
  try {
    await db.exec(fixture() + "set role bia_runtime");
    const read = async (user: string, page = 0) =>
      (
        await db.query<{
          d: { events: { location: string }[]; total: number };
        }>("select bia.batch_journey($1,$2) d", [
          user,
          JSON.stringify({
            organizationId: org,
            variantId: org,
            batch: "TRACE",
            page,
          }),
        ])
      ).rows[0].d;
    const watch = async (user: string) =>
      (await db.query("select bia.stock_watch($1,$2)", [user, org])).rows;
    const initial = await watch(staff);
    for (const locationId of [staff, org]) {
      await db.query("select bia.inventory($1,'stockMove',$2)", [
        org,
        JSON.stringify(move("opening", 5, { batch: "TRACE", locationId })),
      ]);
      if (locationId === staff) expect(await watch(staff)).toEqual(initial);
    }
    expect(await watch(staff)).not.toEqual(initial);
    expect((await read(org)).total).toBe(2);
    expect((await read(staff)).events.map((e) => e.location)).toEqual(["Main"]);
    expect((await read(org, 1)).events).toEqual([]);
    await expect(read(other)).rejects.toThrow();
    await db.exec(
      "reset role;update bia.memberships set active=false where user_id='" +
        staff +
        "';set role bia_runtime",
    );
    await expect(watch(staff)).rejects.toThrow();
    await expect(read(staff)).rejects.toThrow();
  } finally {
    await db.close();
  }
}, 60000);
