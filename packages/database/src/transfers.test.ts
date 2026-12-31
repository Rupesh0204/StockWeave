import { PGlite } from "@electric-sql/pglite";
import { postgis } from "@electric-sql/pglite-postgis";
import { test, expect } from "vitest";
import { fixture, org, staff, other, move } from "./stock-fixture.ts";
test("separated approvals, dispatch, protected lots, partial delivery and reconciliation", async () => {
  const db = new PGlite({ extensions: { postgis } });
  try {
    await db.exec(
      fixture() +
        `
 update bia.memberships set staff_role='branch_manager',location_id='${staff}' where user_id='${staff}';
 insert into bia.supply_links values ('${org}','${org}','${staff}',6);
 set role bia_runtime;`,
    );
    const post = (data: object) =>
      db.query("select bia.inventory($1,'stockMove',$2)", [
        org,
        JSON.stringify(data),
      ]);
    await post(move("opening", 8, { batch: "OK" }));
    await post(move("minimum", 3));
    async function call(actor: string, data?: object) {
      return (
        await db.query<{
          r: {
            id: string;
            orders: {
              id: string;
              revision: number;
              state: string;
              lots: { id: string; disputed: number }[];
            }[];
          };
        }>("select bia.transfers_api($1,$2,$3) r", [
          actor,
          data ? "transferUpdate" : "transfers",
          JSON.stringify({ organizationId: org, ...data }),
        ])
      ).rows[0].r;
    }
    const submit = (action: string, extra: object = {}) => ({
      action,
      requestId: crypto.randomUUID(),
      note: "test",
      ...extra,
    });
    const ask = (quantity: number) =>
      submit("request", {
        sourceId: org,
        destinationId: staff,
        variantId: org,
        quantity,
      });
    await expect(call(other)).rejects.toThrow();
    const request = ask(5);
    const { id } = await call(staff, request);
    expect((await call(staff, request)).id).toBe(id);
    const state = async () =>
      (await call(staff)).orders.find((o) => o.id === id)!;
    const step = (action: string, revision: number, extra: object = {}) =>
      submit(action, { transferId: id, revision, ...extra });
    await expect(call(staff, step("approve", 1))).rejects.toThrow();
    await db.exec(
      `reset role; update bia.locations set capacity=4 where id='${staff}';set role bia_runtime`,
    );
    await expect(call(org, step("approve", 1))).rejects.toThrow(/CAPACITY/);
    await db.exec(
      `reset role; update bia.locations set capacity=9 where id='${staff}';set role bia_runtime`,
    );
    const room = async () =>
      (
        await db.query<{ n: number }>(
          "select (bia.supply_map($1,$2)->>'room')::float8 n",
          [org, JSON.stringify({ organizationId: org, destinationId: staff })],
        )
      ).rows[0].n;
    await call(org, step("approve", 1));
    expect(await room()).toBe(4);
    const lotId = (await state()).lots[0].id;
    await expect(post(move("release", 1, { lotId }))).rejects.toThrow(
      /COMMITTED/,
    );
    await expect(call(staff, step("dispatch", 2))).rejects.toThrow();
    await call(org, step("dispatch", 2));
    expect(await room()).toBe(4);
    await expect(call(staff, step("cancel", 3))).rejects.toThrow();
    const info = async (locationId: string, op = "inventory") =>
      (
        await db.query<{
          r: {
            mismatches: number;
            lots: {
              id: string;
              available: number;
              transit: number;
              quarantine: number;
            }[];
          };
        }>("select bia.inventory($1,$2,$3) r", [
          org,
          op,
          JSON.stringify({ organizationId: org, locationId }),
        ])
      ).rows[0].r;
    const dest = (await info(staff)).lots[0];
    expect(dest.transit).toBe(5);
    await expect(
      post({ ...move("arrive", 1, { lotId: dest.id }), locationId: staff }),
    ).rejects.toThrow(/COMMITTED/);
    const partial = step("receive", 3, {
      lotId,
      accepted: 2,
      held: 1,
      disputed: 2,
    });
    await call(staff, partial);
    await call(staff, partial);
    expect((await state()).lots[0].disputed).toBe(2);
    expect((await info(staff)).lots[0]).toMatchObject({
      available: 2,
      quarantine: 1,
      transit: 2,
    });
    await expect(
      call(staff, step("receive", 4, { lotId, accepted: 3 })),
    ).rejects.toThrow();
    await call(staff, step("receive", 4, { lotId, accepted: 2 }));
    expect((await state()).state).toBe("received");
    expect((await info(staff)).lots[0]).toMatchObject({
      available: 4,
      quarantine: 1,
      transit: 0,
    });
    expect((await info(org)).lots[0].available).toBe(3);
    const second = (await call(staff, ask(1))).id;
    const approval = submit("approve", { transferId: second, revision: 1 });
    await expect(call(org, approval)).rejects.toThrow(/INSUFFICIENT/);
    await post(move("minimum", 1));
    await call(org, approval);
    await call(staff, submit("cancel", { transferId: second, revision: 2 }));
    expect((await info(org)).lots[0].available).toBe(3);
    const own = (await call(org, ask(1))).id;
    await expect(
      call(org, submit("approve", { transferId: own, revision: 1 })),
    ).rejects.toThrow();
    // Exercise a transfer through to the final sale without touching live inventory.
    await db.query("select bia.pos($1,'posCommit',$2)", [
      org,
      JSON.stringify({
        organizationId: org,
        locationId: staff,
        kind: "sale",
        requestId: crypto.randomUUID(),
        items: [{ id: org, price: 499, currency: "INR", quantity: 1 }],
        payment: "cash",
        confirmed: true,
        discountBps: 0,
        taxBps: 0,
      }),
    ]);
    const history = async (actor: string) =>
      (
        await db.query<{
          d: {
            events: {
              location: string;
              event: string;
              reason: string;
              transfer: string | null;
            }[];
          };
        }>("select bia.batch_journey($1,$2) d", [
          actor,
          JSON.stringify({ organizationId: org, variantId: org, batch: "OK" }),
        ])
      ).rows[0].d.events;
    const all = await history(org);
    expect(all.filter((e) => e.transfer === id).map((e) => e.event)).toEqual(
      expect.arrayContaining([
        "dispatch",
        "transferIncoming",
        "transferReceipt",
      ]),
    );
    expect(all.at(-1)).toMatchObject({
      location: "Second",
      event: "sale",
      reason: expect.stringContaining("Invoice #"),
    });
    expect((await history(staff)).every((e) => e.location === "Second")).toBe(
      true,
    );
    for (const site of [org, staff])
      expect((await info(site, "stockCheck")).mismatches).toBe(0);
  } finally {
    await db.close();
  }
}, 60000);
