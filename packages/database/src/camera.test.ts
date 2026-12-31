import { PGlite } from "@electric-sql/pglite";
import { postgis } from "@electric-sql/pglite-postgis";
import { test, expect } from "vitest";
import { fixture, org, other, staff, scope, move } from "./stock-fixture.ts";
test("camera permissions, settlement, rollback, mixed rates and safe replay", async () => {
  const db = new PGlite({ extensions: { postgis } });
  try {
    await db.exec(
      fixture() +
        `update bia.memberships set staff_role='branch_manager' where user_id='${staff}'; set role bia_runtime`,
    );
    const run = async (actor: string, data: object, op = "posCommit") =>
      (
        await db.query<{
          d: {
            cameraAllowed: boolean;
            items: { available: number }[];
            number: number;
          };
        }>("select bia.pos($1,$2,$3) d", [
          actor,
          op,
          JSON.stringify({ ...scope, ...data }),
        ])
      ).rows[0].d;
    const reg = (actor = org) => run(actor, {}, "posRegister");
    await db.query("select bia.inventory($1,'stockMove',$2)", [
      org,
      JSON.stringify(move("opening", 8, { batch: "QR" })),
    ]);
    expect((await reg()).cameraAllowed).toBe(true);
    expect((await reg(other)).cameraAllowed).toBe(true);
    expect((await reg(staff)).cameraAllowed).toBe(false);
    const line = {
      id: org,
      price: 499,
      currency: "INR",
      quantity: 2,
      discountBps: 1000,
      taxBps: 150,
    };
    const sale = {
      kind: "sale",
      payment: "cash",
      confirmed: true,
      items: [line],
      camera: true,
      discountBps: 0,
      taxBps: 300,
      taxMode: "split",
      expectedDue: 911,
      cashReceived: 1000,
      requestId: crypto.randomUUID(),
    };
    await expect(run(staff, sale)).rejects.toThrow();
    for (const change of [
      { confirmed: false },
      { expectedDue: 900 },
      { cashReceived: 910 },
      { payment: "upi" },
      { items: [{ ...line, quantity: 9 }] },
    ]) {
      await expect(run(other, { ...sale, ...change })).rejects.toThrow();
      expect((await reg()).items[0].available).toBe(8);
    }
    const bill = await run(other, sale);
    expect(bill).toMatchObject({
      subtotal: 998,
      discount: 100,
      tax: 13,
      cgst: 6,
      sgst: 7,
      total: 911,
      changeDue: 89,
    });
    expect(await run(other, sale)).toEqual(bill);
    expect((await reg()).items[0].available).toBe(6);
    expect(
      await run(org, {
        ...sale,
        requestId: crypto.randomUUID(),
        payment: "upi",
        cashReceived: undefined,
        taxMode: "igst",
      }),
    ).toMatchObject({ igst: 13, total: 911 });
    expect(
      await run(staff, {
        ...sale,
        camera: undefined,
        requestId: crypto.randomUUID(),
      }),
    ).toMatchObject({ total: 911 });
    expect((await reg()).items[0].available).toBe(2);
    await db.exec(
      `reset role;insert into bia.variants(organization_id,id,product_id,sku,cost_minor,price_minor) values('${org}','${staff}','${org}','SW-02',100,12000);set role bia_runtime`,
    );
    await db.query("select bia.inventory($1,'stockMove',$2)", [
      org,
      JSON.stringify(move("opening", 2, { batch: "MIX", variantId: staff })),
    ]);
    const second = { id: staff, quantity: 1, currency: "INR", price: 12000 };
    const mixed = {
      ...sale,
      requestId: crypto.randomUUID(),
      items: [line, second],
      expectedDue: 13271,
      cashReceived: 14000,
    };
    await expect(
      run(other, { ...mixed, items: [line, { ...second, quantity: 4 }] }),
    ).rejects.toThrow();
    expect((await reg()).items.map((i) => i.available)).toEqual([2, 2]);
    const receipt = await run(other, mixed);
    expect(receipt).toMatchObject({
      subtotal: 12998,
      discount: 100,
      tax: 373,
      total: 13271,
      changeDue: 729,
      cgst: 186,
      sgst: 187,
    });
    expect(await run(other, mixed)).toEqual(receipt);
    expect((await reg()).items.map((i) => i.available)).toEqual([0, 1]);
    expect(await run(other, {}, "posHistory")).toMatchObject({ count: 4 });
  } finally {
    await db.close();
  }
}, 60000);
