import { test, expect, vi } from "vitest";
import { scenarioInput, runScenario, compareScenarios } from "./scenario.js";
const id = "00000000-0000-4000-8000-000000000001";
const changes = {
  percent: 50,
  start: 2,
  end: 5,
  delay: 2,
  extra: 40,
  arrival: 4,
};
const input = { organizationId: id, example: true as const, changes };
const live = {
  organizationId: id,
  variantId: id,
  locationId: id,
  horizon: 7 as const,
  changes,
};
const points = Array.from({ length: 7 }, (_, i) => ({
  day: "2026-01-0" + (i + 1),
  units: 20,
  low: 16,
  high: 24,
}));
const prediction = { points, through: "2025-12-31", model: "weekday" };
const site = {
  id,
  name: "Main",
  today: points[0].day,
  minimum: 0,
  sold: 10,
  price: 100,
  recall: false,
  lots: [
    { qty: 50, due: null, expires: null },
    { qty: 20, due: points[1].day, expires: points[2].day },
  ],
};
const stock = { currency: "USD", unit: "piece", price: 100, asOf: site.today };
test("sample exposes the cost of a surge and the effect of late recovery", async () => {
  const account = vi.fn(async () => ({}));
  const result = await runScenario(account, id, input, "");
  expect(result).toMatchObject({
    riskChange: 8000000,
    protectedRevenue: 8000000,
  });
  expect(result.cases?.map((c) => c.unmet)).toEqual([0, 40, 0]);
  expect(result.cases?.[1].first).toBe("2026-01-04");
  const late = await runScenario(
    account,
    id,
    { ...input, changes: { ...changes, arrival: 7 } },
    "",
  );
  expect(late.protectedRevenue).toBe(0);
  expect(account.mock.calls).toEqual(
    Array(2).fill([id, "forecastDemo", { organizationId: id }]),
  );
});
test("live scenarios preserve original inputs and exclude stock expiring in transit", async () => {
  const snapshot = { ...stock, sites: [site] };
  const original = structuredClone({ snapshot, prediction });
  const account = vi.fn(async (_actor: string, action: string) =>
    action === "impact" ? snapshot : { result: prediction },
  );
  const result = await runScenario(
    account,
    id,
    { ...live, changes: { ...changes, start: 1 } },
    "",
  );
  expect(result.spoiled).toBe(20);
  expect(result.cases?.[1].days[0].demand).toBe(15);
  expect(result.cases?.[1].days[1].incoming).toBe(0);
  expect({ snapshot, prediction }).toEqual(original);
  expect(account.mock.calls.map((c) => c[1])).toEqual(["impact", "forecast"]);
});
test("cancellation, unchanged paths and sparse history are explicit", () => {
  const none = { ...changes, delay: 0, extra: 0, percent: 0 };
  const result = compareScenarios(site, stock, prediction, none);
  expect(result.cases?.[0]).toEqual(result.cases?.[2]);
  expect(
    compareScenarios(site, stock, prediction, { ...none, delay: null })
      .riskChange,
  ).toBe(2000);
  expect(compareScenarios(site, stock, null, none).issue).toBeTruthy();
  expect(
    compareScenarios(site, stock, prediction, { ...none, extra: 0.25 }).issue,
  ).toBeTruthy();
  expect(
    compareScenarios(site, { ...stock, unit: "kg" }, prediction, {
      ...none,
      extra: 0.25,
    }).protectedRevenue,
  ).toBe(25);
});
test("reject invalid windows, forged fields and unassigned outlets", async () => {
  for (const edit of [
    { start: 6 },
    { end: 8 },
    { delay: -1 },
    { arrival: 0 },
    { extra: 0.0001 },
    { percent: -101 },
  ])
    expect(
      scenarioInput.safeParse({ ...live, changes: { ...changes, ...edit } })
        .success,
    ).toBe(false);
  expect(scenarioInput.safeParse({ ...live, actor: id }).success).toBe(false);
  const account = vi.fn(async () => ({ ...stock, sites: [] }));
  expect((await runScenario(account, id, live, "")).issue).toBeTruthy();
  expect(account).toHaveBeenCalledTimes(1);
});
test("a temporary slowdown reduces projected sales even with no shortage", () => {
  const plenty = {
    ...site,
    sold: 0,
    lots: [{ qty: 200, due: null, expires: null }],
  };
  const result = compareScenarios(plenty, stock, prediction, {
    ...changes,
    percent: -50,
    start: 2,
    end: 3,
    extra: 0,
    delay: 0,
  });
  expect(result.cases?.map((c) => c.sales)).toEqual([14000, 12000, 12000]);
  expect(result.riskChange).toBe(0);
  expect(result.cases?.[1].days.map((d) => d.demand)).toEqual([
    20, 10, 10, 20, 20, 20, 20,
  ]);
});
