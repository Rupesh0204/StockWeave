"use client";
import { useEffect, useState } from "react";
import Planner, { type Planning } from "./planner";
import "./impact.css";
type Day = {
  day: string;
  incoming: number;
  expired: number;
  demand: number;
  remaining: number;
  unmet: number;
};
type Report = {
  asOf: string | null;
  unit: string;
  currency: string;
  sites: {
    id: string;
    name: string;
    minimum: number | null;
    available: number;
    arrival: string | null;
    severity: string;
    reason: string;
    price: number;
    catalog: boolean;
    sold: number;
    issue: string | null;
    estimate: null | {
      days: Day[];
      risk: number;
      range: number[] | null;
      extra: number;
      first: string | null;
      unmet: number;
      through: string;
      model: string;
      planningNote?: string | null;
    };
  }[];
};
type Variant = { id: string; name: string; sku: string };
function Results({
  report: r,
  planning,
}: {
  report: Report;
  planning: Planning;
}) {
  const money = (n: number) =>
    (n / 100).toLocaleString(r.currency === "INR" ? "en-IN" : "en-US", {
      style: "currency",
      currency: r.currency,
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    });
  const covered = r.sites.flatMap((s) => (s.estimate ? [s.estimate] : []));
  if (!r.sites.length)
    return <p role="status">No operating outlets in your scope.</p>;
  return (
    <>
      <div className="networkSummary">
        <div>
          Revenue at risk
          <strong>
            {covered.length
              ? money(covered.reduce((n, e) => n + e.risk, 0))
              : "Unknown"}
          </strong>
        </div>
        <div>
          Outlets estimated
          <strong>
            {covered.length} / {r.sites.length}
          </strong>
        </div>
        <div>
          Critical or high
          <strong>
            {
              r.sites.filter((s) => ["Critical", "High"].includes(s.severity))
                .length
            }
          </strong>
        </div>
        <div>
          Extra stock · {r.unit}
          <strong>
            {covered.length
              ? Number(covered.reduce((n, e) => n + e.extra, 0).toFixed(3))
              : "Unknown"}
          </strong>
        </div>
      </div>
      {covered.length < r.sites.length && (
        <p className="notice">
          Totals exclude outlets without a forecast. Live estimates need 28 days
          of history and sales on 7 of the last 56 days.
        </p>
      )}
      <small>
        {r.asOf
          ? "Stock checked " + new Date(r.asOf).toLocaleString()
          : "Illustrative figures only"}{" "}
        · Ranked by severity, then potential lost sales. Extra stock covers
        unmet demand if delivered before shortages.
      </small>
      {r.sites.map((s) => {
        const e = s.estimate;
        return (
          <section key={s.id}>
            <div className="row">
              <h3>{s.name}</h3>
              <span className="impactBadge" data-level={s.severity}>
                {s.severity}
              </span>
            </div>
            <p>
              {s.reason} · {s.available} available · Minimum{" "}
              {s.minimum ?? "unset"} · Next confirmed arrival{" "}
              {s.arrival ?? "unknown"}
            </p>
            {s.issue && <strong>{s.issue}</strong>}
            {e && (
              <>
                <div className="impactStats">
                  <div>
                    First shortage<b>{e.first ?? "None in period"}</b>
                  </div>
                  <div>
                    Revenue at risk<b>{money(e.risk)}</b>
                  </div>
                  <div>
                    Low to high demand
                    <b>
                      {e.range
                        ? e.range.map(money).join(" – ")
                        : "Range unavailable"}
                    </b>
                  </div>
                  <div>
                    Extra stock needed
                    <b>
                      {e.extra} {r.unit}
                    </b>
                  </div>
                </div>
                <details>
                  <summary>Daily projection · {e.days.length} days</summary>
                  <p>
                    {e.planningNote && <strong>{e.planningNote} </strong>}
                    {e.model === "example"
                      ? "Sample price"
                      : s.catalog
                        ? "Catalog price fallback"
                        : "30-day average after discounts, excluding tax"}{" "}
                    · {money(s.price)} per {r.unit}.{" "}
                    {r.asOf && (
                      <>
                        Sales through {e.through} · {e.model} model. Today’s
                        demand excludes {s.sold} already sold.
                      </>
                    )}
                  </p>
                  {e.days.map((d) => (
                    <div className="impactDay" key={d.day}>
                      <strong>{d.day}</strong>
                      <span>Arriving {d.incoming}</span>
                      <span>Expired {d.expired}</span>
                      <span>Demand {d.demand}</span>
                      <span>Left {d.remaining}</span>
                      <span className={d.unmet ? "short" : ""}>
                        Unmet {d.unmet}
                      </span>
                    </div>
                  ))}
                </details>
                {e.unmet > 0 && (
                  <Planner
                    {...planning}
                    currency={r.currency}
                    destinationId={s.id}
                  />
                )}
              </>
            )}
          </section>
        );
      })}
      <p>
        Estimates assume missed sales are lost. Shipped units count on their
        local arrival date, before demand. Overdue deliveries are excluded.
        Earlier expiries sell first. Stockouts can hide demand.
      </p>
    </>
  );
}
export default function Impact({
  org,
  plan,
  request,
  back,
}: {
  org: string;
  plan?: Planning["plan"];
  request: (action: string, data: object) => Promise<unknown>;
  back: () => void;
}) {
  const [variants, setVariants] = useState<Variant[]>([]),
    [variantId, choose] = useState(""),
    [horizon, period] = useState(7),
    [demo, example] = useState(false),
    [shipment, ship] = useState(false),
    [busy, wait] = useState(false),
    [report, show] = useState<Report>(),
    [error, fail] = useState(""),
    [loading, load] = useState(true);
  useEffect(() => {
    let active = true;
    request("forecastOptions", { organizationId: org })
      .then((data) => {
        if (!active) return;
        const list = (data as { variants: Variant[] }).variants;
        setVariants(list);
        choose(list[0]?.id ?? "");
      })
      .catch(() => {
        if (active)
          fail("Could not load products. Reopen Business impact to retry.");
      })
      .finally(() => {
        if (active) load(false);
      });
    return () => {
      active = false;
    };
  }, [org, request]);
  async function run() {
    wait(true);
    fail("");
    show(undefined);
    try {
      show(
        (await request("impact", {
          organizationId: org,
          ...(demo ? { example: true, shipment } : { variantId, horizon }),
        })) as Report,
      );
    } catch {
      fail(
        "Could not calculate impact. Check your access and services, then try again.",
      );
    } finally {
      wait(false);
    }
  }
  return (
    <div className="impact">
      <button className="link" onClick={back}>
        ← Workspace
      </button>
      <h2>Business impact</h2>
      <p>
        Compare potential lost sales across outlets for one product variant.
        These estimates are separate from recorded sales.
      </p>
      <fieldset disabled={busy} onChange={() => show(undefined)}>
        <div className="row">
          {[false, true].map((d) => (
            <button
              key={String(d)}
              aria-pressed={demo === d}
              onClick={() => {
                example(d);
                show(undefined);
                fail("");
              }}
            >
              {d ? "Worked example" : "Live outlets"}
            </button>
          ))}
        </div>
        {demo ? (
          <>
            <p>
              Chopda · Green Beans 1 kg · 40 packs on hand · 30 expected daily
              for 3 days · ₹199 per pack
            </p>
            <label className="impactCheck">
              <input
                type="checkbox"
                checked={shipment}
                onChange={(e) => ship(e.target.checked)}
              />
              Receive 30 packs before day two
            </label>
          </>
        ) : loading ? (
          <p>Loading products…</p>
        ) : !variants.length ? (
          <p>Add an active product to start.</p>
        ) : (
          <div className="impactInputs">
            <label>
              Product variant
              <select
                value={variantId}
                onChange={(e) => choose(e.target.value)}
              >
                {variants.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.sku} · {v.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Horizon
              <select
                value={horizon}
                onChange={(e) => period(Number(e.target.value))}
              >
                {[7, 14, 28].map((n) => (
                  <option value={n} key={n}>
                    {n} days
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}
        <button disabled={!demo && !variantId} onClick={run}>
          {busy ? "Estimating…" : "Calculate impact"}
        </button>
      </fieldset>
      {error && <p role="alert">{error}</p>}
      {report && (
        <Results
          report={report}
          planning={{ org, request, demo, shipment, horizon, variantId, plan }}
        />
      )}
    </div>
  );
}
