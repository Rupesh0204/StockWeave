import { test, expect } from "vitest";
import { posActions } from "./pos.js";
test("checkout only accepts confirmed, unique, positive, bounded lines", () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const item = { id, quantity: 1, price: 1200, currency: "INR" };
  const data = {
    organizationId: id,
    locationId: id,
    requestId: id,
    kind: "sale",
    items: [item],
    confirmed: true,
    discountBps: 0,
    taxBps: 500,
    payment: "cash",
  };
  expect(posActions.posCommit.safeParse(data).success).toBe(true);
  expect(
    posActions.posCommit.safeParse({
      ...data,
      camera: true,
      taxMode: "split",
      cashReceived: 1500,
      expectedDue: 1260,
      items: [{ ...item, taxBps: 150, discountBps: 1000 }],
    }).success,
  ).toBe(true);
  for (const change of [
    { camera: "yes" },
    { taxMode: "other" },
    { cashReceived: -1 },
    { items: [{ ...item, taxBps: 10001 }] },
    { items: [] },
    { items: [item, item] },
    { items: [{ ...item, quantity: 0 }] },
    { discountBps: 10001 },
    { confirmed: false },
    { actor: id },
    { payment: "pending" },
    { total: 0 },
  ]) {
    expect(posActions.posCommit.safeParse({ ...data, ...change }).success).toBe(
      false,
    );
  }
});
