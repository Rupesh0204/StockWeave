import { test, expect } from "vitest";
import { compare, recommend, recommendInput } from "./recommend.js";
import type { Site } from "./impact.js";
const days = ["2026-01-01", "2026-01-02", "2026-01-03"];
const demand = (units: number) => ({
  through: "2025-12-31",
  model: "ridge",
  points: days.map((day) => ({ day, units, low: null, high: null })),
});
const target: Site = {
  id: "a",
  name: "Main",
  lots: [],
  sold: 0,
  recall: false,
  price: 1000,
  minimum: 0,
  today: days[0],
};
const source = {
  ...target,
  id: "b",
  minimum: 4,
  lots: [{ qty: 40, due: null, expires: null }],
};
const route = {
  id: "b",
  name: "West",
  kind: "outlet",
  reserve: 4,
  day: days[1],
  arrival: days[1],
  departure: days[0],
  lots: [{ qty: 40, expires: null, blocked: false }],
};
const stock = {
  sites: [target, source],
  unit: "piece",
  currency: "INR",
  price: 1000,
  room: 40,
  asOf: days[0],
  routes: [route],
};
const cost = { margin: 500, freight: 1000 };
const forecasts = new Map([["b", demand(10)]]);
test("outlet keeps its forecast and reserve, missing forecasts cannot donate", () => {
  expect(
    compare(stock, target, demand(10), forecasts, cost).options[0],
  ).toMatchObject({ quantity: 6, gap: 24, benefit: 2000, revenue: 6000 });
  expect(
    compare(stock, target, demand(10), new Map(), cost).options,
  ).toHaveLength(0);
  expect(
    compare(stock, { ...target, recall: true }, demand(10), forecasts, cost)
      .options,
  ).toHaveLength(0);
});
test("room, expiry, batch conflicts and break-even shipping limit transfers", () => {
  const warehouse = {
    ...route,
    kind: "warehouse",
    lots: [{ qty: 40, expires: days[1], blocked: false }],
  };
  const plan = (room: number, blocked = false) =>
    compare(
      {
        ...stock,
        room,
        routes: [{ ...warehouse, lots: [{ ...warehouse.lots[0], blocked }] }],
      },
      target,
      demand(10),
      forecasts,
      cost,
    ).options;
  expect(plan(40)[0]).toMatchObject({ quantity: 10, gap: 20 });
  expect(plan(5.5)[0].quantity).toBe(5);
  expect(plan(2)).toHaveLength(0);
  expect(plan(40, true)).toHaveLength(0);
});
test("live forecast request ranks equal benefits by earliest ETA and restricts inputs", async () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const input = {
    organizationId: id,
    variantId: id,
    destinationId: id,
    horizon: 7 as const,
    ...cost,
  };
  expect(recommendInput.safeParse({ ...input, freight: -1 }).success).toBe(
    false,
  );
  const warehouse = { ...route, kind: "warehouse", reserve: 30 };
  const points = Array.from({ length: 7 }, (_, i) => ({
    ...demand(10).points[0],
    day: "2026-01-0" + (i + 1),
  }));
  const result = await recommend(
    async (_, action) =>
      action === "recommend"
        ? {
            ...stock,
            sites: [{ ...target, id }],
            routes: [
              { ...warehouse, id: "late", arrival: days[2], day: days[2] },
              warehouse,
            ],
          }
        : { result: { ...demand(10), points } },
    "actor",
    input,
    "",
  );
  expect(result.options.map((o) => o.sourceId)).toEqual(["b", "late"]);
});
