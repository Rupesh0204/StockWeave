import { PGlite } from "@electric-sql/pglite";
import { postgis } from "@electric-sql/pglite-postgis";
import { test, expect } from "vitest";
import { fixture, org, staff, other, move, scope } from "./stock-fixture.ts";
test("batch recalls protect shipments, sales and later receipts; disposal requires independent review", async () => {
  const db = new PGlite({ extensions: { postgis } });
  try {
    await db.exec(
      fixture() +
        `insert into bia.supply_links values ('${org}','${org}','${staff}',6);set role bia_runtime`,
    );
    type Lot = {
      id: string;
      site: string;
      batch: string;
      available: number;
      quarantine: number;
      recall: string;
      revision: number;
    };
    type Result = {
      id: string;
      lots: Lot[];
      orders: { id: string; lots: { id: string }[] }[];
      items: { available: number; severity: string }[];
      mismatches: number;
    };
    async function call(
      fn: string,
      op: string,
      args: object = {},
      actor = org,
    ) {
      return (
        await db.query<{ r: Result }>("select bia." + fn + "($1,$2,$3) r", [
          actor,
          op,
          JSON.stringify({ organizationId: org, ...args }),
        ])
      ).rows[0].r;
    }
    const post = (data: object) => call("inventory", "stockMove", data);
    const view = (actor = org) => call("quality_api", "quality", {}, actor);
    const cmd = (action: string, params: object) => ({
      requestId: crypto.randomUUID(),
      action,
      note: "Evidence QC-22",
      ...params,
    });
    const transfer = (action: string, data: object, actor = org) =>
      call("transfers_api", "transferUpdate", cmd(action, data), actor);
    const quality = (data: object, actor = org) =>
      call("quality_api", "qualityUpdate", data, actor);
    const lot = async () =>
      (await view()).lots.find((l) => l.site === org && l.batch === "A")!;
    const change = async (action: string, params: object = {}) => {
      const l = await lot();
      return cmd(action, {
        lotId: l.id,
        locationId: org,
        revision: l.revision,
        ...params,
      });
    };
    await post(move("opening", 12, { batch: "A" }));
    await db.exec(
      `reset role;update bia.memberships set staff_role='branch_manager',location_id='${staff}' where user_id='${staff}';set role bia_runtime`,
    );
    async function approve() {
      const { id } = await transfer(
        "request",
        { sourceId: org, destinationId: staff, variantId: org, quantity: 3 },
        staff,
      );
      await transfer("approve", { transferId: id, revision: 1 });
      return id;
    }
    const first = await approve();
    await transfer("dispatch", { transferId: first, revision: 2 });
    const second = await approve();
    const recall = await change("recall");
    await expect(quality(recall, staff)).rejects.toThrow();
    await expect(view(other)).rejects.toThrow();
    expect(await quality(recall)).toEqual(await quality(recall));
    expect(await lot()).toMatchObject({ available: 0, quarantine: 6 });
    expect((await view(staff)).lots).toHaveLength(1);
    expect((await call("alerts", "alerts")).items[0].severity).toBe("Critical");
    expect((await call("pos", "posRegister", scope)).items[0].available).toBe(
      0,
    );
    await expect(
      call("pos", "posCommit", {
        ...scope,
        requestId: crypto.randomUUID(),
        kind: "sale",
        payment: "cash",
        confirmed: true,
        items: [{ id: org, currency: "INR", quantity: 1, price: 499 }],
      }),
    ).rejects.toThrow(/INSUFFICIENT/);
    await expect(
      transfer("dispatch", { transferId: second, revision: 2 }),
    ).rejects.toThrow(/RECALLED/);
    await transfer("cancel", { transferId: second, revision: 2 });
    await transfer(
      "receive",
      { transferId: first, revision: 3, lotId: (await lot()).id, accepted: 3 },
      staff,
    );
    expect((await view(staff)).lots[0]).toMatchObject({
      available: 0,
      quarantine: 3,
    });
    await post(move("receipt", 2, { batch: "A" }));
    expect(await lot()).toMatchObject({ available: 0, quarantine: 11 });
    await expect(
      post(move("clear", 1, { lotId: (await lot()).id })),
    ).rejects.toThrow(/RECALLED/);
    await post(move("receipt", 1, { batch: "B" }));
    expect((await call("pos", "posRegister", scope)).items[0].available).toBe(
      1,
    );
    await quality(await change("close", { recallId: (await lot()).recall }));
    expect(await lot()).toMatchObject({ available: 0, quarantine: 11 });
    await quality(await change("clear", { quantity: 2 }));
    await quality(await change("rejectInspection", { quantity: 2 }));
    await db.exec(
      `reset role;update bia.memberships set staff_role='inventory_staff',location_id='${org}' where user_id='${staff}';set role bia_runtime`,
    );
    expect(await lot()).toMatchObject({ passed: 2, failed: 2 });
    const stale = await quality(
      await change("dispose", { quantity: 1, bucket: "damaged" }),
      staff,
    );
    await quality(await change("quarantine", { quantity: 1 }));
    const review = {
      reviewId: stale.id,
      locationId: org,
      lotId: (await lot()).id,
    };
    await expect(quality(cmd("approve", review))).rejects.toThrow(/STALE/);
    await quality(cmd("reject", review));
    const disposal = await quality(
      await change("dispose", { quantity: 2, bucket: "damaged" }),
      staff,
    );
    const decision = cmd("approve", {
      reviewId: disposal.id,
      locationId: org,
      lotId: (await lot()).id,
    });
    await expect(quality(decision, staff)).rejects.toThrow();
    expect(await quality(decision)).toEqual(await quality(decision));
    await expect(
      quality({ ...decision, requestId: crypto.randomUUID() }),
    ).rejects.toThrow();
    await post(move("receipt", 3, { batch: "OLD", expires: "2000-01-01" }));
    const expired = (await view()).lots.find((l) => l.batch === "OLD")!;
    const disposeOld = await quality(
      cmd("dispose", {
        lotId: expired.id,
        locationId: org,
        revision: expired.revision,
        quantity: 3,
        bucket: "expired",
      }),
      staff,
    );
    await quality(
      cmd("approve", {
        lotId: expired.id,
        locationId: org,
        reviewId: disposeOld.id,
      }),
    );
    expect((await view()).lots.find((l) => l.batch === "OLD")).toMatchObject({
      expired: 0,
    });
    for (const locationId of [org, staff])
      expect(
        (await call("inventory", "stockCheck", { locationId })).mismatches,
      ).toBe(0);
  } finally {
    await db.close();
  }
}, 60000);
