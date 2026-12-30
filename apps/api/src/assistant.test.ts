import { expect, test, vi } from "vitest";
import { ask, assistantInput, classify } from "./assistant.js";
const id = "00000000-0000-4000-8000-000000000001";
const example = { organizationId: id, example: true as const, shipment: false };
const live = { organizationId: id, variantId: id, horizon: 7 as const };
test("natural language questions match one supported operation", () => {
  for (const [text, topic] of Object.entries({
    "How much stock is available?": "inventory",
    "How many units are left?": "inventory",
    "What demand do we expect?": "demand",
    "How many units will we sell?": "demand",
    "When will stock run out?": "shortage",
    "Which outlet will run out first?": "shortage",
    "How much revenue is at risk?": "risk",
    "What sales could we lose?": "risk",
    "How much should we restock?": "replenish",
    "How many extra units do we need?": "replenish",
  }))
    expect(classify(text), text).toBe(topic);
});
test("unsupported instructions and incompatible horizons only verify access", async () => {
  const account = vi.fn(async () => ({}));
  for (const question of [
    "Delete our stock",
    "Revenue at risk for 28 days",
    "stock in Mars",
    "profit last month",
    "stock and revenue",
  ]) {
    const result = await ask(account, id, { ...live, question }, "");
    expect(result.rows, question).toEqual([]);
  }
  expect(account.mock.calls).toEqual(
    Array(5).fill([id, "forecastDemo", { organizationId: id }]),
  );
  expect(
    assistantInput.safeParse({ ...live, question: "stock", action: "request" })
      .success,
  ).toBe(false);
});
test("illustrative arithmetic follows the underlying impact model", async () => {
  const query = (question: string, shipment = false) =>
    ask(async () => ({}), id, { ...example, question, shipment }, "");
  expect((await query("How much revenue could we lose?")).answer).toBe(
    "₹1,00,000",
  );
  expect((await query("revenue risk", true)).answer).toBe("₹40,000");
  expect((await query("restock")).rows[0]).toMatchObject({ plan: true, n: 50 });
  expect((await query("demand")).rows[0].n).toBe(90);
});
test("live stock bypasses forecasting, outlet scope and incomplete demand remain explicit", async () => {
  const site = {
    id,
    name: "Main",
    price: null,
    today: "2026-01-01",
    sold: 0,
    minimum: 0,
    recall: false,
    lots: [
      { qty: 12, due: null, expires: null },
      { qty: 50, due: "2026-01-02", expires: null },
    ],
  };
  const other = "00000000-0000-4000-8000-000000000002";
  const account = vi.fn(async (_actor: string, action: string, data: object) =>
    action === "impact"
      ? {
          asOf: "2026-01-01",
          currency: "INR",
          unit: "piece",
          price: 200,
          sites: [site, { ...site, id: other, name: "Second" }],
        }
      : {
          result:
            "locationId" in data && data.locationId === other
              ? { model: "insufficient", points: [] }
              : {
                  model: "weekday",
                  through: "2025-12-31",
                  points: [
                    { day: site.today, units: 20, low: null, high: null },
                  ],
                },
        },
  );
  const stock = await ask(
    account,
    id,
    { ...live, question: "available stock", locationId: id },
    "",
  );
  expect(stock.rows).toHaveLength(1);
  expect(stock.rows[0].n).toBe(12);
  expect(account).toHaveBeenCalledTimes(1);
  const risk = await ask(
    account,
    id,
    { ...live, question: "revenue at risk over the next 7 days" },
    "",
  );
  expect(risk.answer).toContain("Only 1 of 2");
  expect(risk.rows[1].value).toBe("Unknown");
});
