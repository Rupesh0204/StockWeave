import { z } from "zod";
import type { AccountStore } from "./account.js";
import { impactInput, runImpact } from "./impact.js";
const question = z.string().trim().min(2).max(300);
export const assistantInput = z.union([
  impactInput.options[0].extend({ question, locationId: z.uuid().optional() }),
  impactInput.options[1].extend({ question }),
]);

// Local nearest-example classifier. Question text is never used as a query or an action.
const examples = {
  inventory: [
    "stock",
    "available",
    "stock available",
    "inventory",
    "stock on hand",
    "sellable units",
    "current inventory",
    "stock left",
    "current stock",
    "stock in hand",
    "inventory left",
    "stock units",
    "stock available now",
    "units stock",
    "units available sell",
    "stock levels",
    "available units",
    "stock now",
    "inventory available",
    "units left",
    "available inventory",
    "most stock",
  ],
  demand: [
    "demand",
    "demand expect",
    "demand look like",
    "units expected sell",
    "forecast sales",
    "predicted sales",
    "expect sales",
    "forecast",
    "forecast demand",
    "expected sales",
    "predicted demand",
    "units sell",
    "units expect sell",
    "sales forecast",
    "forecasted demand",
    "highest demand",
    "expected demand",
    "units demand",
  ],
  shortage: [
    "stockout",
    "shortages",
    "stock shortages",
    "run out first",
    "stock run out first",
    "face shortage",
    "likely run out",
    "stock end",
    "low stock",
    "running out",
    "shortage",
    "run out",
    "stock run out",
    "out stock",
    "run out stock",
    "short stock",
    "stock last",
    "first shortage",
    "stockout risk",
    "run low",
    "stock run low",
    "stockouts",
    "stock finish",
    "stock running out",
  ],
  risk: [
    "revenue",
    "revenue risk",
    "highest revenue risk",
    "most revenue risk",
    "potential revenue loss",
    "potential sales loss",
    "revenue at stake",
    "stand lose",
    "sales lost",
    "revenue lose",
    "sales lose",
    "money lose",
    "lost sales",
    "potential lost revenue",
    "sales risk",
    "financial impact",
    "revenue loss",
    "highest risk",
    "revenue exposed",
    "risk",
    "money risk",
    "expected revenue loss",
    "revenue lost",
  ],
  replenish: [
    "replenish",
    "restock",
    "stock needed",
    "more units need",
    "units restock",
    "stock restock",
    "reorder",
    "units reorder",
    "stock reorder",
    "stock replenish",
    "replenish inventory",
    "replenishment",
    "transfer",
    "extra stock",
    "additional units",
    "stock need",
    "units need",
    "stock order",
    "units order",
    "stock transfer",
    "source stock",
    "need restock",
    "need replenish",
    "need more stock",
    "stock buy",
    "units transfer",
    "extra units",
    "need extra stock",
  ],
};
type Topic = keyof typeof examples;
const ignore = new Set(
  "a an the what which how much many is are should will can could do does we i our my have has would please tell me show give us to from for of at on in by this that these it all right per across each branch branches store stores outlet outlets location locations site sites product item variant sku there when where soon long any between during over next days day".split(
    " ",
  ),
);
const words = (s: string) =>
  new Set(
    s
      .toLowerCase()
      .replace(/['’]s\b/g, "")
      .split(/[^\p{L}\p{N}]+/u)
      .filter((w) => w && !ignore.has(w)),
  );
const corpus = Object.entries(examples).flatMap(([topic, lines]) =>
  lines.map((line) => ({ topic: topic as Topic, tokens: words(line) })),
);
const weights = new Map<string, number>();
for (const { tokens } of corpus)
  for (const t of tokens) weights.set(t, (weights.get(t) ?? 0) + 1);
const weight = (t: string) =>
  1 + Math.log((1 + corpus.length) / (1 + (weights.get(t) ?? 0)));
const norm = (tokens: Set<string>) =>
  Math.sqrt([...tokens].reduce((n, t) => n + weight(t) ** 2, 0));
export function classify(text: string): Topic | null {
  const tokens = words(text);
  if (!tokens.size || [...tokens].some((t) => !weights.has(t))) return null;
  const scores = new Map<Topic, number>();
  for (const sample of corpus) {
    const dot = [...sample.tokens].reduce(
      (sum, t) => sum + (tokens.has(t) ? weight(t) ** 2 : 0),
      0,
    );
    const score = dot / (norm(tokens) * norm(sample.tokens));
    scores.set(sample.topic, Math.max(scores.get(sample.topic) ?? 0, score));
  }
  const [first, second] = [...scores].sort((a, b) => b[1] - a[1]);
  return first[1] >= 0.67 && first[1] - second[1] > 0.09 ? first[0] : null;
}
const labels = {
  inventory: "Available stock",
  demand: "Expected demand",
  shortage: "First shortage",
  risk: "Revenue at risk",
  replenish: "Extra stock needed",
};
export async function ask(
  account: AccountStore["account"],
  actor: string,
  input: z.infer<typeof assistantInput>,
  url: string,
) {
  const demo = "example" in input;
  const horizon = demo ? 3 : input.horizon;
  const topic = classify(
    input.question.replace(
      new RegExp("\\b" + horizon + "[ -]days?\\b", "gi"),
      "",
    ),
  );
  if (!topic) {
    await account(actor, "forecastDemo", {
      organizationId: input.organizationId,
    });
    return {
      title: "Please rephrase",
      answer:
        "Choose a product, outlet and period in the controls. Ask about one topic at a time or try a suggested question.",
      rows: [],
    };
  }
  const report = await runImpact(
    account,
    actor,
    demo
      ? {
          organizationId: input.organizationId,
          example: true,
          shipment: input.shipment,
        }
      : {
          organizationId: input.organizationId,
          variantId: input.variantId,
          horizon: input.horizon,
        },
    url,
    {
      inventoryOnly: topic === "inventory",
      locationId: demo ? undefined : input.locationId,
    },
  );
  const units = (n: number) =>
    n.toLocaleString("en-US", { maximumFractionDigits: 3 }) +
    " (" +
    report.unit +
    ")";
  const money = (n: number) =>
    (n / 100).toLocaleString(report.currency === "INR" ? "en-IN" : "en-US", {
      style: "currency",
      currency: report.currency,
      minimumFractionDigits: 0,
    });
  const rows = report.sites.map((s) => {
    const e = s.estimate;
    const recall = s.recall ? "Active recall. " : "";
    const site = { id: s.id, name: s.name };
    if (topic === "inventory")
      return {
        ...site,
        n: s.available,
        value: units(s.available),
        evidence:
          recall +
          "Sellable lots on " +
          s.today +
          ". Minimum " +
          (s.minimum ?? "unset") +
          ". Reserved and expired units excluded.",
      };
    if (!e)
      return { ...site, n: null, value: "Unknown", evidence: recall + s.issue };
    const source = demo
      ? "Illustrative demand of 30 packs per day."
      : e.model +
        " forecast using sales through " +
        e.through +
        ". Today excludes " +
        s.sold +
        " already sold.";
    const evidence =
      recall +
      source +
      " Starting stock " +
      s.available +
      ". Incoming " +
      Number(e.days.reduce((a, d) => a + d.incoming, 0).toFixed(3)) +
      ".";
    if (topic === "risk")
      return {
        ...site,
        n: e.risk,
        value: money(e.risk),
        evidence:
          evidence +
          " " +
          e.unmet +
          " unmet × " +
          money(s.price) +
          (demo
            ? " sample price."
            : s.catalog
              ? " catalog price."
              : " average discounted price before tax (30 days).") +
          (e.range
            ? " Low to high demand " + e.range.map(money).join(" – ") + "."
            : ""),
      };
    if (topic === "shortage")
      return {
        ...site,
        n: e.first ? 1 : 0,
        value: e.first ?? "Covered",
        evidence: evidence + " " + s.reason + ".",
      };
    if (topic === "replenish")
      return {
        ...site,
        n: e.extra,
        value: units(e.extra),
        evidence:
          evidence +
          " " +
          e.unmet +
          " unmet before rounding. Assumes stock arrives before shortages.",
        plan: e.extra > 0 && !s.recall,
      };
    const n = e.days.reduce((a, d) => a + d.demand, 0);
    return { ...site, n, value: units(n), evidence };
  });
  rows.sort((a, b) =>
    topic === "shortage" && a.n && b.n
      ? a.value.localeCompare(b.value)
      : (b.n ?? -1) - (a.n ?? -1),
  );
  const known = rows.filter((r) => r.n !== null);
  const sum = known.reduce((n, r) => n + (r.n ?? 0), 0);
  const total =
    topic === "risk"
      ? money(sum)
      : topic === "shortage"
        ? sum +
          (sum === 1 ? " outlet with a shortage" : " outlets with a shortage") +
          (sum ? " · Earliest " + known[0].value : "")
        : units(sum);
  const answer = !rows.length
    ? "No operating outlet in this selection."
    : !known.length
      ? "No estimate available. Check the evidence below."
      : total +
        (known.length < rows.length
          ? " · Only " +
            known.length +
            " of " +
            rows.length +
            " outlets included"
          : "");
  return {
    title: labels[topic],
    answer,
    rows,
    asOf: report.asOf,
    currency: report.currency,
    source: demo
      ? "Worked example · 3 days"
      : topic === "inventory"
        ? "Inventory · Operating outlets"
        : "Inventory, transfers and sales forecast · " + horizon + " days",
  };
}
