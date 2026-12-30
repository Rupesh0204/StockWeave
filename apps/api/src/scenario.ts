import { z } from "zod";
import type { AccountStore } from "./account.js";
import { forecastActions, runForecast } from "./forecast.js";
import {
  project,
  type Snapshot,
  type Site,
  type Prediction,
} from "./impact.js";
const day = z.int().min(1).max(28);
const changes = z.strictObject({
  percent: z.int().min(-100).max(500),
  start: day,
  end: day,
  delay: z.int().min(0).max(28).nullable(),
  extra: z.number().min(0).max(1000000).multipleOf(0.001),
  arrival: day,
});
export const scenarioInput = z
  .union([
    forecastActions.forecast.extend({ changes }),
    z.strictObject({
      organizationId: z.uuid(),
      example: z.literal(true),
      changes,
    }),
  ])
  .refine((input) => {
    const horizon = "example" in input ? 7 : input.horizon;
    const { start, end, arrival } = input.changes;
    return start <= end && end <= horizon && arrival <= horizon;
  });
const round = (n: number) => Math.round(n * 1000) / 1000;
function shift(day: string, delay: number) {
  return new Date(Date.parse(day) + delay * 86400000)
    .toISOString()
    .slice(0, 10);
}
export function compareScenarios(
  site: Site,
  stock: Omit<Snapshot, "sites">,
  forecast: Prediction | null,
  c: z.infer<typeof changes>,
) {
  if (!["kg", "litre"].includes(stock.unit) && !Number.isInteger(c.extra))
    return { issue: "Enter a whole number of units for this product." };
  const baseline = project(site, stock, forecast);
  if (!forecast || !baseline.estimate)
    return { issue: baseline.issue ?? "Forecast unavailable." };
  // Scale only demand still ahead of us, including the model's low and high paths.
  const points = forecast.points.map((p, i) => {
    if (i + 1 < c.start || i + 1 > c.end) return p;
    const sold = i === 0 ? site.sold : 0;
    const adjust = (n: number) =>
      sold + (Math.max(0, n - sold) * (100 + c.percent)) / 100;
    return {
      ...p,
      units: adjust(p.units),
      low: p.low === null ? null : adjust(p.low),
      high: p.high === null ? null : adjust(p.high),
    };
  });
  const last = points[points.length - 1].day;
  let affected = 0,
    spoiled = 0;
  const lots = site.lots.flatMap((l) => {
    if (!l.due || l.due > last || c.delay === 0) return [l];
    affected += l.qty;
    if (c.delay === null) return [];
    const due = shift(l.due, c.delay);
    if (l.expires && l.expires < due) {
      spoiled += l.qty;
      return [];
    }
    return [{ ...l, due }];
  });
  const changed = { ...forecast, points };
  const disrupted = project({ ...site, lots }, stock, changed);
  const recovery = project(
    {
      ...site,
      lots: [
        ...lots,
        { qty: c.extra, due: points[c.arrival - 1].day, expires: null },
      ],
    },
    stock,
    changed,
  );
  const cases = [baseline, disrupted, recovery].map((outcome) => {
    const e = outcome.estimate!;
    const demand = round(e.days.reduce((total, d) => total + d.demand, 0));
    return {
      demand,
      sales: Math.round(round(demand - e.unmet) * outcome.price),
      severity: outcome.severity,
      reason: outcome.reason,
      unmet: e.unmet,
      extra: e.extra,
      first: e.first,
      risk: e.risk,
      range: e.range,
      days: e.days,
      closing: e.days[e.days.length - 1].remaining,
    };
  });
  return {
    name: site.name,
    asOf: stock.asOf,
    currency: stock.currency,
    unit: stock.unit,
    price: baseline.price,
    catalog: baseline.catalog,
    model: forecast.model,
    through: forecast.through,
    available: baseline.available,
    recall: site.recall,
    affected: round(affected),
    spoiled: round(spoiled),
    cases,
    riskChange: cases[1].risk - cases[0].risk,
    protectedRevenue: cases[1].risk - cases[2].risk,
  };
}
export async function runScenario(
  account: AccountStore["account"],
  actor: string,
  input: z.infer<typeof scenarioInput>,
  url: string,
) {
  const { organizationId, changes } = input;
  if ("example" in input) {
    await account(actor, "forecastDemo", { organizationId });
    const today = "2026-01-01";
    const site = {
      id: "example",
      name: "Jaipur · Example",
      today,
      minimum: 5,
      price: 200000,
      recall: false,
      sold: 0,
      lots: [
        { qty: 100, due: null, expires: null },
        { qty: 50, due: shift(today, 3), expires: null },
      ],
    };
    const points = Array.from({ length: 7 }, (_, i) => ({
      day: shift(today, i),
      units: 20,
      low: 16,
      high: 24,
    }));
    return compareScenarios(
      site,
      { asOf: today, currency: "INR", unit: "pair", price: 200000 },
      { model: "example", through: "2025-12-31", points },
      changes,
    );
  }
  const { variantId, locationId, horizon } = input;
  const { sites, ...stock } = (await account(actor, "impact", {
    organizationId,
    variantId,
  })) as Snapshot;
  const site = sites.find((s) => s.id === locationId);
  if (!site) return { issue: "Choose an operating outlet within your access." };
  const forecast = (await runForecast(
    account,
    actor,
    "forecast",
    { organizationId, variantId, locationId, horizon },
    url,
    { readOnly: true },
  )) as Prediction | null;
  return compareScenarios(site, stock, forecast, changes);
}
