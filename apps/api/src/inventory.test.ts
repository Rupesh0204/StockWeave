import { test, expect } from "vitest";
import { inventoryActions } from "./inventory.js";
test("stock commands enforce quantities, request keys, dates and review scope", () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const base = {
    locationId: id,
    variantId: id,
    organizationId: id,
    requestId: id,
    reason: "Receipt",
  };
  const parse = (v: object) =>
    inventoryActions.stockMove.safeParse({ ...base, ...v }).success;
  const receipt = {
    action: "receipt",
    quantity: 1.125,
    expires: "2027-05-20",
    batch: "blue",
  };
  expect(parse(receipt)).toBe(true);
  for (const change of [
    { quantity: 0 },
    { quantity: -1 },
    { quantity: 0.1111 },
    { expires: "2027-02-30" },
    { actor: id },
    { batch: "" },
    { requestId: null },
  ])
    expect(parse({ ...receipt, ...change })).toBe(false);
  const review = {
    action: "adjust",
    quantity: -1,
    bucket: "damaged",
    lotId: id,
    revision: 2,
  };
  expect(parse(review)).toBe(true);
  expect(parse({ ...review, action: "count" })).toBe(false);
  expect(parse({ ...review, action: "count", quantity: 0 })).toBe(true);
  expect(parse({ ...review, bucket: "transit" })).toBe(false);
  expect(parse({ action: "approve", quantity: 0, reviewId: id })).toBe(true);
});
