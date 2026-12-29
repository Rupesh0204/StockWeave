import { PGlite } from "@electric-sql/pglite";
import { postgis } from "@electric-sql/pglite-postgis";
import { test, expect } from "vitest";
import { fixture, org, staff, other, move, scope } from "./stock-fixture.ts";
test("inventory ledger, expiry, transit, permissions and two-person review", async () => {
  const db = new PGlite({ extensions: { postgis } });
  try {
    await db.exec(fixture() + "set role bia_runtime;");
    async function call(data: object = scope, user = org, op = "inventory") {
      const result = await db.query<{
        value: {
          id: string;
          lots: { id: string; revision: number }[];
          items: { low: boolean }[];
          mismatches: number;
        };
      }>("select bia.inventory($1,$2,$3) value", [
        user,
        op,
        JSON.stringify(data),
      ]);
      return result.rows[0].value;
    }
    const write = (data: object, user = staff) => call(data, user, "stockMove");
    const receipt = move("opening", 10, { batch: "A" });
    const event = await write(receipt);
    expect(await write(receipt)).toEqual(event);
    await expect(write({ ...receipt, quantity: 11 })).rejects.toThrow(
      /KEY_REUSED/,
    );
    await expect(write(move("opening", 1, { batch: "A" }))).rejects.toThrow(
      /ALREADY_OPEN/,
    );
    await expect(
      write(move("receipt", 1, { batch: "A" }), other),
    ).rejects.toThrow();
    await expect(
      call({ ...scope, locationId: staff }, staff),
    ).rejects.toThrow();
    await expect(call({ ...scope, locationId: other })).rejects.toThrow();
    const lotId = (await call()).lots[0].id;
    const lot = { lotId };
    await write(move("reserve", 4, lot));
    await expect(write(move("issue", 7, lot))).rejects.toThrow(/INSUFFICIENT/);
    await write(move("damage", 2, lot));
    await write(move("quarantine", 1, lot));
    await write(move("issue", 1, lot));
    await write(move("minimum", 2), org);
    const status = await call();
    expect(status.items[0].low).toBe(true);
    expect(status.lots[0]).toMatchObject({
      available: 2,
      reserved: 4,
      damaged: 2,
      quarantine: 1,
      valueMinor: 2250,
    });
    expect((await call(scope, staff)).lots[0]).toMatchObject({
      valueMinor: null,
    });
    const count = {
      ...lot,
      bucket: "available",
      revision: status.lots[0].revision,
    };
    const r = await write(move("count", 3, count));
    await expect(
      write(move("approve", 0, { reviewId: r.id })),
    ).rejects.toThrow();
    await write(move("approve", 0, { reviewId: r.id }), org);
    expect((await call()).lots[0]).toMatchObject({ available: 3 });
    await expect(
      write(move("approve", 0, { reviewId: r.id }), org),
    ).rejects.toThrow(/STALE/);
    const adjust = await write(
      move("adjust", -1, {
        ...count,
        revision: (await call()).lots[0].revision,
      }),
      org,
    );
    await expect(
      write(move("approve", 0, { reviewId: adjust.id }), org),
    ).rejects.toThrow();
    const pending = await write(
      move("adjust", -1, {
        ...count,
        revision: (await call()).lots[0].revision,
      }),
    );
    await write(move("release", 1, lot));
    await expect(
      write(move("approve", 0, { reviewId: pending.id }), org),
    ).rejects.toThrow(/STALE/);
    await write(move("reject", 0, { reviewId: pending.id }), org);
    await write(move("incoming", 5, { batch: "A" }));
    expect((await call()).lots[0]).toMatchObject({
      transit: 5,
      valueMinor: 2500,
    });
    await write(move("arrive", 2, lot));
    await write(move("receipt", 8, { batch: "X", expires: "2020-01-01" }));
    expect((await call()).lots[0]).toMatchObject({ available: 0, expired: 8 });
    await expect(
      write(move("issue", 1, { lotId: (await call()).lots[0].id })),
    ).rejects.toThrow(/EXPIRED/);
    expect((await call(scope, org, "stockCheck")).mismatches).toBe(0);
    expect(await call(scope, org, "stockHistory")).toBeInstanceOf(Array);
    await expect(db.exec("delete from bia.stock_events")).rejects.toThrow();
    await db.exec("reset role");
    await expect(db.exec("update bia.products set unit='kg'")).rejects.toThrow(
      /UNIT_IN_USE/,
    );
    await db.exec(
      "reset role;update bia.stock_lots set available=available+1 where batch='A';set role bia_runtime",
    );
    expect((await call(scope, org, "stockCheck")).mismatches).toBe(1);
  } finally {
    await db.close();
  }
}, 60000);
