import { PGlite } from "@electric-sql/pglite";
import { test, expect } from "vitest";
import { fixture, org, staff, other, scope } from "./stock-fixture.ts";
test("external events are scoped, previewed, atomic and deduplicated across operators", async () => {
  const db = new PGlite();
  try {
    await db.exec(
      fixture(false) +
        `update bia.memberships set staff_role='branch_manager' where user_id='${staff}';set role bia_runtime;`,
    );
    const call = async (
      event: object,
      actor = org,
      preview = false,
      locationId = org,
      op = "importEvent",
    ) =>
      (
        await db.query<{ r: { status: string; invoice: number } }>(
          "select bia.import_event($1,$2,$3) r",
          [actor, op, JSON.stringify({ ...scope, locationId, event, preview })],
        )
      ).rows[0].r;
    const receipt = {
      source: "erp",
      eventId: "1",
      kind: "receipt",
      quantity: 4,
      batch: "X",
      sku: "SW-01",
      expires: null,
    };
    const line = { sku: "SW-01", price: 499, currency: "INR", quantity: 2 };
    const sale = {
      source: "billing",
      eventId: "1",
      kind: "sale",
      items: [line],
      payment: "cash",
      taxBps: 0,
      discountBps: 0,
      confirmed: true,
    };
    expect((await call(receipt, org, true)).status).toBe("preview");
    await expect(call(sale)).rejects.toMatchObject({ code: "P6007" });
    await expect(call(receipt, other)).rejects.toMatchObject({ code: "42501" });
    await expect(call(receipt, staff, false, staff)).rejects.toMatchObject({
      code: "42501",
    });
    expect((await call(receipt)).status).toBe("posted");
    expect((await call(receipt, staff)).status).toBe("duplicate");
    await expect(call({ ...receipt, quantity: 3 })).rejects.toMatchObject({
      code: "P6001",
    });
    await expect(
      call({ ...sale, items: [{ ...line, sku: "NONE" }] }),
    ).rejects.toMatchObject({ code: "P2101" });
    const posted = await call(sale, staff);
    expect(posted.invoice).toBeGreaterThan(0);
    expect(await call(sale)).toMatchObject({
      invoice: posted.invoice,
      status: "duplicate",
    });
    expect(await call({}, org, false, org, "importHistory")).toHaveLength(2);
    await db.exec("reset role");
    expect(
      (await db.query("select available::int as qty from bia.stock_lots")).rows,
    ).toEqual([{ qty: 2 }]);
  } finally {
    await db.close();
  }
}, 30000);
