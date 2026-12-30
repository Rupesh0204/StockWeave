import { test, expect } from "vitest";
import { integrationActions } from "./integrations.js";
test("import contract requires explicit preview flag, settled sales and distinct SKU lines", () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const line = { sku: "sw-01", quantity: 2, price: 499, currency: "INR" };
  const event = {
    source: "STORE",
    eventId: "1",
    kind: "sale",
    confirmed: true,
    discountBps: 0,
    taxBps: 0,
    payment: "cash",
    items: [line],
  };
  const scope = { organizationId: id, locationId: id, preview: true, event };
  const schema = integrationActions.importEvent;
  expect(schema.parse(scope).event.source).toBe("store");
  for (const data of [
    { preview: undefined },
    { actor: id },
    { event: { ...event, confirmed: false } },
    { event: { ...event, items: [line, line] } },
  ])
    expect(schema.safeParse({ ...scope, ...data }).success).toBe(false);
});
