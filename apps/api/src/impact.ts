import { z } from "zod";
import { forecastActions, runForecast } from "./forecast.js";
import type { AccountStore } from "./account.js";

export const impactInput = z.union([
  forecastActions.forecast.omit({ locationId: true }),
  z.strictObject({
    organizationId: z.uuid(),
    example: z.literal(true),
    shipment: z.boolean(),
  }),
]);
type Lot = { qty: number; due: string | null; expires: string | null };
export type Site = {
  id: string;
  name: string;
  today: string;
  minimum: number | null;
  price: number | null;
  recall: boolean;
  sold: number;
  lots: Lot[];
};
export type Snapshot = {
  asOf: string;
  currency: string;
  price: number;
  unit: string;
  sites: Site[];
};
type Point = {
  day: string;
  units: number;
  low: number | null;
  high: number | null;
};
export type Prediction = {
  evaluation?: {
    actualTotal: number;
    predictedTotal: number;
    wape: number | null;
  } | null;
  points: Point[];
  model: string;
  through: string;
};
const round = (n: number) => Math.round(n * 1000) / 1000;
const priorities = ["Critical", "High", "Medium", "Review", "Low"];

export function planningNote(forecast: Prediction | null) {
  if (!forecast || forecast.model === "example") return null;
  const e = forecast.evaluation;
  if (!e || !e.actualTotal || e.wape === null)
    return "No comparable test sales. Check demand before confirming stock movements.";
  const gap = Math.abs(e.actualTotal - e.predictedTotal) / e.actualTotal;
  return (
    "Last test period: " +
    Math.round(100 * gap) +
    "% total volume error, " +
    Math.round(e.wape * 100) +
    "% daily error. " +
    (gap > 0.2 || e.wape > 0.35
      ? "Review local sales and stockouts before committing stock."
      : "Verify availability before dispatch.")
  );
}
export function project(
  site: Site,
  stock: Omit<Snapshot, "sites">,
  forecast: Prediction | null,
) {
  const { today, sold, minimum, recall } = site;
  const lots = site.lots
    .filter((l) => l.expires === null || l.expires >= (l.due ?? today))
    .sort((a, b) => (a.expires ?? "9999").localeCompare(b.expires ?? "9999"));
  const available = round(lots.reduce((n, l) => n + (l.due ? 0 : l.qty), 0));
  const arrival = lots.flatMap((l) => (l.due ? [l.due] : [])).sort()[0] ?? null;
  const price = site.price ?? stock.price;
  const info = {
    id: site.id,
    name: site.name,
    available,
    arrival,
    minimum,
    recall,
    price,
    catalog: site.price === null,
    sold,
    today,
  };
  const safety = minimum !== null && minimum > 0 && available <= minimum;
  if (!forecast || forecast.points[0]?.day !== today) {
    return {
      ...info,
      severity: recall ? "Critical" : safety ? "Medium" : "Review",
      reason: recall
        ? "Active recall"
        : safety
          ? "At or below minimum"
          : "Missing forecast",
      issue:
        forecast?.model === "insufficient"
          ? "More sales history needed"
          : "Forecast unavailable. Retry analysis.",
      estimate: null,
    };
  }
  function simulate(points: Point[], field: "units" | "low" | "high") {
    const bins = lots.map((l) => ({ ...l }));
    return points.map(({ day, ...values }) => {
      const demand = round(
        Math.max(0, values[field]! - (day === today ? sold : 0)),
      );
      let unmet = demand,
        remaining = 0,
        incoming = 0,
        expired = 0;
      for (const l of bins) {
        if (l.due && l.due > day) continue;
        if (l.expires && l.expires < day) {
          expired += l.qty;
          l.qty = 0;
          continue;
        }
        if (l.due === day) incoming += l.qty;
        const take = Math.min(unmet, l.qty);
        unmet = round(unmet - take);
        l.qty = round(l.qty - take);
        remaining += l.qty;
      }
      return {
        day,
        demand,
        unmet,
        remaining: round(remaining),
        incoming: round(incoming),
        expired: round(expired),
      };
    });
  }
  const points = forecast.points;
  const days = simulate(points, "units");
  const lost = (rows: typeof days) =>
    round(rows.reduce((n, d) => n + d.unmet, 0));
  const amount = (rows: typeof days) => Math.round(lost(rows) * price);
  const first = days.findIndex((d) => d.unmet > 0);
  const breach =
    safety ||
    days.some((d) => minimum !== null && minimum > 0 && d.remaining <= minimum);
  const recovery = days.some((d) => d.incoming > 0 && d.unmet === 0);
  const [severity, reason] = recall
    ? ["Critical", "Active recall"]
    : available === 0 && first === 0 && !recovery
      ? ["Critical", "Out of stock with no projected recovery"]
      : first >= 0 && first < 2
        ? ["High", "Shortage within two days"]
        : stock.currency === "INR" && amount(days.slice(0, 7)) >= 10000000
          ? ["High", "Seven-day exposure ≥ ₹1,00,000"]
          : first >= 0 && first < 7
            ? ["Medium", "Shortage within a week"]
            : breach
              ? ["Medium", "At or below minimum"]
              : ["Low", first >= 0 ? "Later shortage" : "Demand covered"];
  const step = ["kg", "litre"].includes(stock.unit) ? 1000 : 1;
  return {
    ...info,
    severity,
    reason,
    issue: null,
    estimate: {
      days,
      model: forecast.model,
      planningNote: planningNote(forecast),
      through: forecast.through,
      first: days[first]?.day ?? null,
      unmet: lost(days),
      extra: Math.ceil(lost(days) * step - 1e-8) / step,
      risk: amount(days),
      range: points.every((p) => p.low !== null && p.high !== null)
        ? [amount(simulate(points, "low")), amount(simulate(points, "high"))]
        : null,
    },
  };
}

export async function runImpact(
  account: AccountStore["account"],
  actor: string,
  input: z.infer<typeof impactInput>,
  url: string,
  options: { locationId?: string; inventoryOnly?: boolean } = {},
) {
  if ("example" in input) {
    await account(actor, "forecastDemo", {
      organizationId: input.organizationId,
    });
    const base = { unit: "pair", price: 200000, currency: "INR", asOf: null };
    const points = ["2026-01-01", "2026-01-02", "2026-01-03"].map((day) => ({
      day,
      units: 30,
      low: 25,
      high: 35,
    }));
    const lots: Lot[] = [{ qty: 40, due: null, expires: null }];
    if (input.shipment)
      lots.push({ qty: 30, due: points[1].day, expires: null });
    return {
      ...base,
      sites: [
        project(
          {
            name: "Jaipur · Example",
            id: "sample",
            price: base.price,
            today: points[0].day,
            minimum: 5,
            sold: 0,
            recall: false,
            lots,
          },
          { ...base, asOf: points[0].day },
          { points, model: "example", through: "2025-12-31" },
        ),
      ],
    };
  }
  const { sites: outlets, ...stock } = (await account(
    actor,
    "impact",
    input,
  )) as Snapshot;
  const sites = options.locationId
    ? outlets.filter((s) => s.id === options.locationId)
    : outlets;
  const result: ReturnType<typeof project>[] = [];
  for (let i = 0; i < sites.length; i += 3) {
    result.push(
      ...(await Promise.all(
        sites.slice(i, i + 3).map(async (site) => {
          if (options.inventoryOnly) return project(site, stock, null);
          const prediction = (await runForecast(
            account,
            actor,
            "forecast",
            { ...input, locationId: site.id },
            url,
          )) as Prediction | null;
          return project(site, stock, prediction);
        }),
      )),
    );
  }
  result.sort(
    (a, b) =>
      priorities.indexOf(a.severity) - priorities.indexOf(b.severity) ||
      (b.estimate?.risk ?? -1) - (a.estimate?.risk ?? -1),
  );
  return { ...stock, sites: result };
}
