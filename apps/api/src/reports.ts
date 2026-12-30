import { z } from "zod";
import type { AccountStore } from "./account.js";
import { runImpact } from "./impact.js";
import { forecastActions } from "./forecast.js";

const scope = { organizationId: z.uuid(), locationId: z.uuid().optional() };
export const reportInput = z.union([
  z.strictObject({ ...scope, type: z.literal("inventory") }),
  z
    .strictObject({
      ...scope,
      type: z.enum(["management", "sales"]),
      from: z.iso.date(),
      to: z.iso.date(),
    })
    .refine(
      (p) =>
        p.from <= p.to &&
        Date.parse(p.to) - Date.parse(p.from) <= 365 * 86400000,
    ),
  forecastActions.forecast.extend({
    locationId: z.uuid().optional(),
    type: z.enum(["impact", "forecast"]),
  }),
]);
type Cell = string | number;
type Stock = {
  asOf: string;
  locations: { id: string; name: string; kind: string }[];
  positions: {
    site: string;
    location: string;
    sku: string;
    product: string;
    unit: string;
    minimum: number;
    available: number;
    reserved: number;
    quarantine: number;
    damaged: number;
    expired: number;
    transit: number;
    recall: boolean;
    currency: string;
  }[];
};
type Line = {
  site: string;
  day: string;
  invoice: number;
  kind: string;
  sku: string;
  name: string;
  direction: string;
  qty: number;
  unit: string;
  currency: string;
  total: number;
};
function report(
  title: string,
  note: string,
  columns: string[],
  rows: Cell[][],
  summary: string[],
) {
  return {
    title,
    note,
    columns,
    rows,
    summary,
    generated: new Date().toISOString(),
  };
}
function amount(n: number, currency: string) {
  return (n / 100).toLocaleString(currency === "INR" ? "en-IN" : "en-US", {
    style: "currency",
    currency,
  });
}
export async function runReport(
  account: AccountStore["account"],
  actor: string,
  input: z.infer<typeof reportInput>,
  url: string,
) {
  const { organizationId, locationId, type } = input;
  const query = { organizationId, locationId };
  if ("variantId" in input) {
    const { variantId, horizon } = input;
    const options = (await account(actor, "forecastOptions", {
      organizationId,
    })) as {
      variants: { id: string; sku: string; name: string }[];
      locations: { id: string }[];
    };
    if (locationId && !options.locations.some((s) => s.id === locationId))
      throw Object.assign(Error("Denied"), { code: "42501" });
    const product = options.variants.find((v) => v.id === variantId);
    if (!product) return { issue: "Select an active product." };
    const data = await runImpact(
      account,
      actor,
      { organizationId, variantId, horizon },
      url,
      { locationId },
    );
    const { sites, currency, unit } = data;
    const valid = sites.flatMap((s) => (s.estimate ? [s.estimate] : []));
    const totals = [
      valid.length + " of " + sites.length + " outlets estimated",
    ];
    const note =
      product.sku +
      " · " +
      product.name +
      " · " +
      horizon +
      " days from each outlet’s local today. Stock snapshot " +
      data.asOf +
      ". ";
    if (type === "impact") {
      if (valid.length)
        totals.push(
          amount(
            valid.reduce((n, e) => n + e.risk, 0),
            currency,
          ) + " at risk",
        );
      totals.push(
        sites.filter((s) => ["Critical", "High"].includes(s.severity)).length +
          " high or critical",
      );
      return report(
        "Financial impact",
        note +
          "Potential missed sales before tax. Totals omit missing forecasts.",
        [
          "Outlet",
          "SKU",
          "Unit",
          "Severity",
          "Available",
          "First shortage",
          "Unmet",
          "Extra stock",
          "Currency",
          "Risk",
          "Price basis",
          "Explanation",
        ],
        sites.map((s) => [
          s.name,
          product.sku,
          unit,
          s.severity,
          s.available,
          s.estimate ? (s.estimate.first ?? "None") : "Unknown",
          s.estimate?.unmet ?? "",
          s.estimate?.extra ?? "",
          currency,
          s.estimate ? s.estimate.risk / 100 : "",
          s.catalog ? "Catalog" : "30-day average",
          s.issue ?? s.reason,
        ]),
        totals,
      );
    }
    const rows: Cell[][] = [];
    let demand = 0;
    for (const s of sites) {
      if (!s.estimate) {
        rows.push([
          s.name,
          product.sku,
          unit,
          "",
          "",
          "",
          "",
          "",
          "",
          s.issue ?? "Unknown",
        ]);
        continue;
      }
      for (const d of s.estimate.days) {
        demand += d.demand;
        rows.push([
          s.name,
          product.sku,
          unit,
          d.day,
          d.demand,
          d.incoming,
          d.expired,
          d.remaining,
          d.unmet,
          s.estimate.model,
        ]);
      }
    }
    if (valid.length)
      totals.push(Number(demand.toFixed(3)) + " (" + unit + ") demand");
    return report(
      "Demand forecast",
      note +
        "Today excludes completed sales. Incoming units count before demand.",
      [
        "Outlet",
        "SKU",
        "Unit",
        "Date",
        "Demand",
        "Arriving",
        "Expired",
        "Closing",
        "Unmet",
        "Model or status",
      ],
      rows,
      totals,
    );
  }
  const activity =
    "from" in input
      ? ((await account(actor, "analytics", {
          ...query,
          from: input.from,
          to: input.to,
        })) as { tooLarge?: boolean; lines: Line[] })
      : null;
  if (activity?.tooLarge)
    return {
      issue:
        "Over 10,000 invoice lines. Shorten the period or choose one outlet.",
    };
  const stock = (await account(actor, "reportStock", query)) as Stock;
  const positions = stock.positions;
  const status = (p: Stock["positions"][number]) =>
    p.available === 0 ? "Out" : p.available <= p.minimum ? "Low" : "Available";
  if (!("from" in input))
    return report(
      "Inventory",
      "Tracked positions at " +
        stock.asOf +
        ". Quantities are in the unit shown on each row.",
      [
        "Location",
        "SKU",
        "Product",
        "Unit",
        "Available",
        "Minimum",
        "Reserved",
        "Quarantine",
        "Damaged",
        "Expired",
        "Transit",
        "Status",
        "Recall",
      ],
      positions.map((p) => [
        p.location,
        p.sku,
        p.product,
        p.unit,
        p.available,
        p.minimum,
        p.reserved,
        p.quarantine,
        p.damaged,
        p.expired,
        p.transit,
        status(p),
        p.recall ? "Yes" : "No",
      ]),
      [
        positions.length + " positions",
        positions.filter((p) => status(p) === "Out").length + " out of stock",
        positions.filter((p) => status(p) === "Low").length + " low",
      ],
    );
  const period =
    input.from +
    " to " +
    input.to +
    " · Local business dates, including tax and discounts. Refunds appear on issue date.";
  const outlets = stock.locations.filter((l) => l.kind === "outlet");
  const names = new Map(outlets.map((l) => [l.id, l.name]));
  const lines = activity!.lines;
  const totals = new Map<string, number>();
  const groups = new Map<
    string,
    {
      site: string;
      currency: string;
      bills: Set<number>;
      sales: number;
      refunds: number;
      low: number;
      out: number;
      tracked: number;
    }
  >();
  function group(site: string, currency: string) {
    const key = site + "/" + currency;
    if (!groups.has(key))
      groups.set(key, {
        site,
        currency,
        bills: new Set(),
        sales: 0,
        refunds: 0,
        low: 0,
        out: 0,
        tracked: 0,
      });
    return groups.get(key)!;
  }
  for (const l of lines) {
    const g = group(l.site, l.currency);
    if (l.direction === "sold") {
      g.sales += l.total;
      g.bills.add(l.invoice);
    } else g.refunds -= l.total;
    totals.set(l.currency, (totals.get(l.currency) ?? 0) + l.total);
  }
  const summary = [...totals].map(
    ([currency, n]) => amount(n, currency) + " net billed",
  );
  if (type === "sales")
    return report(
      "Sales and refunds",
      period,
      [
        "Date",
        "Outlet",
        "Invoice",
        "Kind",
        "SKU",
        "Product",
        "Direction",
        "Quantity",
        "Unit",
        "Currency",
        "Signed total",
      ],
      lines.map((l) => [
        l.day,
        names.get(l.site) ?? l.site,
        l.invoice,
        l.kind,
        l.sku,
        l.name,
        l.direction,
        l.qty,
        l.unit,
        l.currency,
        l.total / 100,
      ]),
      summary,
    );
  for (const p of positions) {
    if (!names.has(p.site)) continue;
    const g = group(p.site, p.currency);
    g.tracked++;
    if (!p.available) g.out++;
    else if (p.available <= p.minimum) g.low++;
  }
  const seen = new Set([...groups.values()].map((g) => g.site));
  for (const o of outlets) if (!seen.has(o.id)) group(o.id, "—");
  const metrics = [...groups.values()].sort(
    (a, b) => b.out - a.out || b.low - a.low,
  );
  return report(
    "Management overview",
    period +
      " Inventory is current as of " +
      stock.asOf +
      ". Low excludes stockouts.",
    [
      "Outlet",
      "Currency",
      "Bills",
      "Sales",
      "Refunds",
      "Net billed",
      "Tracked SKUs",
      "Low",
      "Out of stock",
    ],
    metrics.map((g) => [
      names.get(g.site) ?? g.site,
      g.currency,
      g.bills.size,
      g.sales / 100,
      g.refunds / 100,
      (g.sales - g.refunds) / 100,
      g.tracked,
      g.low,
      g.out,
    ]),
    [
      ...summary,
      outlets.length + " outlets",
      metrics.reduce((n, g) => n + g.out, 0) + " stockouts",
      metrics.reduce((n, g) => n + g.low, 0) + " low",
    ],
  );
}
