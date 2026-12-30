import { expect, test, vi } from "vitest";
import { reportInput, runReport } from "./reports.js";
async function success(...args: Parameters<typeof runReport>) {
  const result = await runReport(...args);
  if ("issue" in result) throw Error(result.issue);
  return result;
}
const id = "00000000-0000-4000-8000-000000000001";
const scope = { organizationId: id, locationId: id };
const period = { ...scope, from: "2026-01-01", to: "2026-01-31" };
const line = {
  site: id,
  day: period.from,
  invoice: 42,
  sku: "A",
  name: "Kurta",
  currency: "INR",
  direction: "sold",
  total: 50000,
  kind: "sale",
  unit: "piece",
  qty: 1,
};
const stock = {
  asOf: "2026-01-01",
  locations: [{ id, name: "Main", kind: "outlet" }],
  positions: [
    {
      site: id,
      location: "Main",
      sku: "A",
      product: "Kurta",
      unit: "piece",
      currency: "INR",
      available: 0,
      minimum: 5,
      expired: 1,
      quarantine: 0,
      damaged: 0,
      reserved: 0,
      transit: 0,
      recall: false,
    },
  ],
};
test("management separates currencies and stockouts, counts bills once and nets refunds", async () => {
  const lines = [
    line,
    line,
    { ...line, direction: "returned", total: -50000, kind: "return" },
    { ...line, currency: "USD", invoice: 45, total: 897 },
  ];
  const account = vi.fn(async (_actor: string, op: string) =>
    op === "analytics" ? { lines } : stock,
  );
  const r = await success(account, id, { ...period, type: "management" }, "");
  expect(r.rows).toEqual([
    ["Main", "INR", 1, 1000, 500, 500, 1, 0, 1],
    ["Main", "USD", 1, 8.97, 0, 8.97, 0, 0, 0],
  ]);
  expect(account).toHaveBeenCalledWith(id, "analytics", period);
  expect(account).toHaveBeenCalledWith(id, "reportStock", scope);
  expect(
    (await success(account, id, { ...period, type: "sales" }, "")).rows?.[2].at(
      -1,
    ),
  ).toBe(-500);
  expect(
    (await success(account, id, { ...scope, type: "inventory" }, "")).rows?.[0],
  ).toContain("Out");
});
test("reports reject invalid dates and refuse truncated data", async () => {
  expect(
    reportInput.safeParse({ ...period, type: "sales", to: "2027-12-01" })
      .success,
  ).toBe(false);
  expect(
    await runReport(
      async () => ({ tooLarge: true }),
      id,
      { ...period, type: "sales" },
      "",
    ),
  ).toHaveProperty("issue");
});
test("forecast and risk exports preserve gaps and reject unauthorized outlets", async () => {
  const input = { ...scope, variantId: id, horizon: 7 as const };
  const options = {
    variants: [{ id, sku: "K", name: "Kurta" }],
    locations: [{ id }],
  };
  const account = async (_: string, action: string) =>
    action === "forecastOptions"
      ? options
      : action === "impact"
        ? {
            ...stock,
            price: 250,
            currency: "INR",
            unit: "pair",
            sites: [
              {
                id,
                name: "Main",
                lots: [],
                minimum: 0,
                price: null,
                today: period.from,
                sold: 0,
                recall: false,
              },
            ],
          }
        : { result: { model: "insufficient", points: [] } };
  expect(
    (await success(account, id, { ...input, type: "forecast" }, "")).rows?.[0],
  ).toContain("More sales history needed");
  expect(
    (await success(account, id, { ...input, type: "impact" }, "")).rows?.[0][9],
  ).toBe("");
  await expect(
    runReport(
      account,
      id,
      { ...input, locationId: "other", type: "impact" },
      "",
    ),
  ).rejects.toMatchObject({ code: "42501" });
});
