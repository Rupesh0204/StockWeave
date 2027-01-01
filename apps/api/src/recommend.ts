import { z } from "zod";
import type { AccountStore } from "./account.js";
import { forecastActions, runForecast } from "./forecast.js";
import {
  project,
  planningNote,
  type Snapshot,
  type Prediction,
  type Site,
} from "./impact.js";

const economics = {
  margin: z.int().positive().max(1000000000),
  freight: z.int().nonnegative().max(1000000000),
};
export const recommendInput = z.union([
  forecastActions.forecast
    .omit({ locationId: true })
    .extend({ destinationId: z.uuid(), ...economics }),
  z.strictObject({
    organizationId: z.uuid(),
    example: z.literal(true),
    shipment: z.boolean(),
    ...economics,
  }),
]);
type Route = {
  id: string;
  name: string;
  kind: string;
  reserve: number;
  arrival: string;
  departure: string;
  day: string;
  lots: { qty: number; expires: string | null; blocked: boolean }[];
};
type Network = Snapshot & { room: number | null; routes: Route[] };
type Economics = { margin: number; freight: number };
const round = (n: number) => Math.round(n * 1000) / 1000;

export function compare(
  stock: Network,
  target: Site,
  demand: Prediction | null,
  forecasts: Map<string, Prediction | null>,
  cost: Economics,
) {
  const before = project(target, stock, demand).estimate;
  const base = {
    asOf: stock.asOf,
    unmet: before?.unmet ?? null,
    currency: stock.currency,
    unit: stock.unit,
    room: stock.room,
    planningNote: planningNote(demand),
  };
  const skip = (reason: string) => ({ ...base, reason, options: [] });
  if (target.recall)
    return skip("Resolve the active recall before replenishing.");
  if (!before || !demand)
    return skip("Refresh the outlet forecast before planning.");
  if (!before.unmet) return skip("No shortage remains in this forecast.");
  if (stock.room === 0)
    return skip(
      "No receiving capacity remains. Review storage or existing transfers.",
    );
  const scale = ["kg", "litre"].includes(stock.unit) ? 1000 : 1;
  const options = [];
  const excluded = new Set<string>();
  for (const route of stock.routes) {
    if (
      route.day < target.today ||
      route.day > before.days[before.days.length - 1].day
    ) {
      excluded.add("Arrival outside the forecast window");
      continue;
    }
    const source = stock.sites.find((s) => s.id === route.id);
    const donor = forecasts.get(route.id);
    const outlet = route.kind === "outlet";
    if (
      outlet &&
      (!source ||
        !donor ||
        source.recall ||
        donor.points[0]?.day !== source.today ||
        donor.points.length !== demand.points.length)
    ) {
      excluded.add("Source forecast unavailable or recall active");
      continue;
    }
    const lots = route.lots;
    // Approval allocates in expiry order. Never skip an incompatible first batch.
    const conflict = lots.findIndex((l) => l.blocked);
    const usable = conflict < 0 ? lots : lots.slice(0, conflict);
    const total = lots.reduce((n, l) => n + l.qty, 0);
    const limit = Math.min(
      stock.room ?? Infinity,
      1000000,
      total - route.reserve,
      usable.reduce((n, l) => n + l.qty, 0),
    );
    let cap = Math.floor(limit * scale + 1e-7);
    if (cap <= 0) {
      excluded.add(
        conflict === 0 ? "Batch conflict" : "No transferable surplus",
      );
      continue;
    }
    function allocate(count: number) {
      let left = count / scale;
      return usable.flatMap((l) => {
        const qty = Math.min(l.qty, left);
        left = round(left - qty);
        return qty > 0 ? [{ qty, expires: l.expires, due: route.day }] : [];
      });
    }
    // Search in whole pieces or thousandths for the largest safe reservation.
    function safe(count: number) {
      if (!outlet || !source || !donor) return true;
      const bins = source.lots.map((l) => ({ ...l }));
      for (const part of allocate(count)) {
        let take = part.qty;
        for (const bin of bins) {
          if (bin.due || bin.expires !== part.expires) continue;
          const n = Math.min(take, bin.qty);
          bin.qty = round(bin.qty - n);
          take = round(take - n);
          if (!take) break;
        }
        if (take) return false;
      }
      const after = project({ ...source, lots: bins }, stock, donor).estimate;
      return (
        after?.days.every((d) => !d.unmet && d.remaining >= route.reserve) ??
        false
      );
    }
    if (outlet) {
      let lo = 0,
        hi = cap;
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        if (safe(mid)) lo = mid;
        else hi = mid - 1;
      }
      cap = lo;
    }
    if (!cap) {
      excluded.add("Source needs its stock");
      continue;
    }
    const remaining = (count: number) =>
      project(
        { ...target, lots: [...target.lots, ...allocate(count)] },
        stock,
        demand,
      ).estimate!.unmet;
    const gap = remaining(cap);
    const saved = round(before.unmet - gap);
    const benefit = Math.round(saved * cost.margin) - cost.freight;
    if (saved <= 0 || benefit <= 0) {
      excluded.add(
        saved <= 0
          ? "Delivery cannot prevent missed sales"
          : "Costs outweigh savings",
      );
      continue;
    }
    // Find the smallest shipment achieving the same improvement, even for perishable lots.
    let low = 1,
      high = cap;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (remaining(mid) <= gap) high = mid;
      else low = mid + 1;
    }
    options.push({
      sourceId: route.id,
      name: route.name,
      kind: route.kind,
      arrival: route.arrival,
      departure: route.departure,
      day: route.day,
      quantity: low / scale,
      saved,
      gap,
      benefit,
      revenue: Math.round(saved * (target.price ?? stock.price)),
      reserve: route.reserve,
    });
  }
  options.sort(
    (a, b) =>
      b.benefit - a.benefit || Date.parse(a.arrival) - Date.parse(b.arrival),
  );
  return {
    ...base,
    options,
    reason: options.length
      ? null
      : ([...excluded].join(". ") || "No eligible supply route in your scope") +
        ". Review purchasing or production.",
  };
}

export async function recommend(
  account: AccountStore["account"],
  actor: string,
  input: z.infer<typeof recommendInput>,
  url: string,
) {
  const { organizationId } = input;
  if ("example" in input) {
    await account(actor, "forecastDemo", { organizationId });
    const points = [1, 2, 3].map((i) => ({
      day: "2026-01-0" + i,
      units: 30,
      low: null,
      high: null,
    }));
    const lots: Site["lots"] = [{ qty: 40, due: null, expires: null }];
    if (input.shipment)
      lots.push({ qty: 30, due: points[1].day, expires: null });
    const target = {
      id: "demo",
      name: "Chopda",
      today: points[0].day,
      minimum: 5,
      price: 19900,
      recall: false,
      sold: 0,
      lots,
    };
    const routes = ["Nashik warehouse", "Khopoli warehouse"].map((name, i) => ({
      id: String(i),
      name,
      kind: "warehouse",
      reserve: 10,
      arrival: points[1 + i].day + "T03:00:00Z",
      departure: "2026-01-01T10:00:00Z",
      day: points[1 + i].day,
      lots: [{ qty: i ? 30 : 40, expires: null, blocked: false }],
    }));
    return compare(
      {
        unit: "pack",
        asOf: target.today,
        currency: "INR",
        price: 19900,
        sites: [target],
        room: 50,
        routes,
      },
      target,
      { points, model: "example", through: "2025-12-31" },
      new Map(),
      input,
    );
  }
  const stock = (await account(actor, "recommend", input)) as Network;
  const { destinationId, variantId, horizon } = input;
  const target = stock.sites.find((s) => s.id === destinationId)!;
  const forecasts = new Map<string, Prediction | null>();
  const ids = [
    destinationId,
    ...stock.routes
      .filter((r) => r.kind === "outlet" && r.lots.length)
      .map((r) => r.id),
  ];
  for (let i = 0; i < ids.length; i += 3) {
    await Promise.all(
      ids.slice(i, i + 3).map(async (locationId) => {
        const result = await runForecast(
          account,
          actor,
          "forecast",
          { organizationId, locationId, variantId, horizon },
          url,
        );
        forecasts.set(locationId, result as Prediction | null);
      }),
    );
  }
  return compare(
    stock,
    target,
    forecasts.get(destinationId) ?? null,
    forecasts,
    input,
  );
}
