import { test, expect } from "vitest";
import { project, runImpact } from "./impact.js";
const stock = {
  currency: "INR",
  price: 200000,
  unit: "piece",
  asOf: "2026-01-01",
};
const site = {
  id: "a",
  today: stock.asOf,
  name: "Test",
  minimum: 0,
  price: null,
  sold: 0,
  recall: false,
  lots: [],
};
const prediction = {
  through: "2025-12-31",
  model: "ridge",
  points: Array.from({ length: 8 }, (_, i) => ({
    day: "2026-01-0" + (i + 1),
    units: 30,
    low: 20,
    high: 40,
  })),
};
test("shipment before day two reduces three-day loss from 50 to 20 pairs", async () => {
  for (const shipment of [true, false]) {
    const r = await runImpact(
      async () => ({}),
      "actor",
      { organizationId: "a", example: true, shipment },
      "",
    );
    expect(r.sites[0].estimate).toMatchObject({
      risk: shipment ? 4000000 : 10000000,
      extra: shipment ? 20 : 50,
      first: shipment ? "2026-01-03" : "2026-01-02",
    });
  }
});
test("FEFO, today sales, expired lots and late arrivals preserve missed sales", () => {
  const r = project(
    {
      ...site,
      sold: 20,
      lots: [
        { qty: 40, expires: null, due: null },
        { qty: 15, expires: site.today, due: null },
        { qty: 200, due: "2026-01-04", expires: null },
      ],
    },
    stock,
    prediction,
  );
  expect(r.estimate?.days[1]).toMatchObject({ remaining: 10, expired: 5 });
  expect(r.estimate).toMatchObject({
    unmet: 20,
    risk: 4000000,
    range: [0, 9000000],
  });
  expect(r.severity).toBe("Medium");
});
test("severity separates missing history, recalls, current shortage and INR threshold", () => {
  expect(project(site, stock, null)).toMatchObject({
    severity: "Review",
    estimate: null,
  });
  expect(project({ ...site, recall: true }, stock, null).severity).toBe(
    "Critical",
  );
  expect(project(site, stock, prediction).severity).toBe("Critical");
  const supply = { ...site, lots: [{ qty: 160, due: null, expires: null }] };
  expect(project(supply, stock, prediction).severity).toBe("High");
  expect(
    project(supply, { ...stock, currency: "USD" }, prediction).severity,
  ).toBe("Medium");
});