import { PGlite } from "@electric-sql/pglite";
import { postgis } from "@electric-sql/pglite-postgis";
import { test, expect } from "vitest";
import { fixture, org, staff, other, move, scope } from "./stock-fixture.ts";
test("FEFO, totals, retries, permissions, reversals and exchanges", async () => {
  const db = new PGlite({ extensions: { postgis } });
  try {
    await db.exec(fixture() + "set role bia_runtime");
    async function call(data: object, actor = org, op = "posCommit") {
      return (
        await db.query<{
          r: {
            id: string;
            total: number;
            requested: boolean;
            items: { available: number }[];
            pending: { id: string }[];
            summary: { net: number }[];
            mismatches: number;
          };
        }>("select bia.pos($1,$2,$3) r", [actor, op, JSON.stringify(data)])
      ).rows[0].r;
    }
    async function report(
      actor = org,
      locationId: string | undefined = undefined,
    ) {
      const result = await db.query<{
        r: { lines: { total: number }[]; stock: { available: number }[] };
      }>(
        "select bia.analytics($1,jsonb_build_object('organizationId',$2::text,'locationId',$3::text,'from',current_date-1,'to',current_date+1)) r",
        [actor, org, locationId ?? null],
      );
      return result.rows[0].r;
    }
    await expect(report(other)).rejects.toThrow();
    await expect(report(staff)).rejects.toThrow();
    await expect(report(org, other)).rejects.toThrow();
    expect((await report()).lines).toEqual([]);
    const register = () => call(scope, org, "posRegister");
    async function stock(
      batch: string,
      quantity: number,
      expires: string | null = null,
    ) {
      await db.query("select bia.inventory($1,'stockMove',$2)", [
        org,
        JSON.stringify(move("opening", quantity, { batch, expires })),
      ]);
    }
    await stock("B", 5);
    await stock("A", 2, "2099-05-12");
    await stock("expired", 1, "2001-01-01");
    expect((await register()).items[0].available).toBe(7);
    const sale = (quantity: number) => ({
      ...scope,
      kind: "sale",
      requestId: crypto.randomUUID(),
      items: [{ id: org, price: 499, currency: "INR", quantity }],
      payment: "cash",
      confirmed: true,
      discountBps: 1000,
      taxBps: 500,
    });
    await expect(call(sale(8))).rejects.toThrow(/INSUFFICIENT/);
    await expect(call(sale(1), staff)).rejects.toThrow();
    await expect(
      call({ ...sale(1), locationId: staff }, other),
    ).rejects.toThrow();
    await expect(call({ ...sale(1), confirmed: false })).rejects.toThrow();
    await expect(
      call({ ...sale(1), items: [{ ...sale(1).items[0], price: 9 }] }),
    ).rejects.toThrow(/PRICE_CHANGED/);
    const cmd = sale(3);
    const sold = await call(cmd, other);
    expect(sold.total).toBe(1414);
    expect(await call(cmd, other)).toEqual(sold);
    await expect(call({ ...cmd, taxBps: 0 }, other)).rejects.toThrow(
      /KEY_REUSED/,
    );
    expect((await register()).items[0].available).toBe(4);
    await db.exec("reset role");
    expect(
      (
        await db.query(
          "select available::int n from bia.stock_lots where batch='A'",
        )
      ).rows,
    ).toEqual([{ n: 0 }]);
    await db.exec("set role bia_runtime");
    const back = {
      ...scope,
      kind: "return",
      requestId: crypto.randomUUID(),
      reason: "Size",
      originalId: sold.id,
      returnVariant: org,
      returnQuantity: 1,
      expectedRefund: 471,
    };
    await expect(call(back, other)).rejects.toThrow();
    await expect(
      call({ ...back, ...sale(6), kind: "exchange" }),
    ).rejects.toThrow(/INSUFFICIENT/);
    expect((await call({ ...back, kind: "request" }, other)).requested).toBe(
      true,
    );
    const approval = {
      ...scope,
      kind: "approve",
      reviewId: (await register()).pending[0].id,
      requestId: crypto.randomUUID(),
    };
    const first = await call(approval);
    expect(first.total).toBe(-471);
    expect(await call(approval)).toEqual(first);
    await expect(call({ ...back, returnQuantity: 3 })).rejects.toThrow(
      /OVER_RETURN/,
    );
    const last = await call({
      ...back,
      expectedRefund: 943,
      returnQuantity: 2,
    });
    expect(last.total + first.total).toBe(-sold.total);
    expect((await register()).items[0].available).toBe(4);
    expect((await report()).lines.reduce((n, l) => n + l.total, 0)).toBe(0);
    const replacement = await call(sale(1));
    const exchange = await call({
      ...back,
      ...sale(1),
      kind: "exchange",
      expectedRefund: 471,
      originalId: replacement.id,
    });
    expect(exchange.total).toBe(0);
    const third = await call(sale(1));
    const cancel = {
      ...scope,
      originalId: third.id,
      kind: "cancel",
      reason: "Void",
      requestId: crypto.randomUUID(),
    };
    expect((await call(cancel)).total).toBe(-third.total);
    await expect(
      call({ ...cancel, requestId: crypto.randomUUID() }),
    ).rejects.toThrow(/OVER_RETURN|ALREADY_REVERSED/);
    expect((await call(scope, org, "posHistory")).summary[0].net).toBe(
      replacement.total,
    );
    expect(
      (
        await db.query<{ r: { mismatches: number } }>(
          "select bia.inventory($1,'stockCheck',$2) r",
          [org, JSON.stringify(scope)],
        )
      ).rows[0].r.mismatches,
    ).toBe(0);
    const summary = await report();
    expect(summary.lines.reduce((n, l) => n + l.total, 0)).toBe(
      replacement.total,
    );
    expect(summary.stock[0].available).toBe(
      (await register()).items[0].available,
    );
    expect((await report(org, staff)).lines).toEqual([]);
    await db.exec(
      "reset role; update bia.memberships set staff_role='branch_manager' where user_id='" +
        other +
        "'; set role bia_runtime",
    );
    await expect(report(other, staff)).rejects.toThrow();
    expect((await report(other)).lines).toEqual(summary.lines);
  } finally {
    await db.close();
  }
}, 60000);
