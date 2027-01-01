"use client";
import { useEffect, useState, type FormEvent } from "react";
import "./impact.css";
import "./scenarios.css";
type Options = {
  locations: { id: string; name: string }[];
  variants: { id: string; name: string; sku: string; unit: string }[];
};
type Day = {
  day: string;
  demand: number;
  unmet: number;
  remaining: number;
  incoming: number;
  expired: number;
};
type Outcome = {
  days: Day[];
  risk: number;
  range: number[] | null;
  first: string | null;
  severity: string;
  reason: string;
  sales: number;
  demand: number;
  unmet: number;
  extra: number;
  closing: number;
};
type Report = {
  name: string;
  asOf: string;
  unit: string;
  currency: string;
  price: number;
  model: string;
  through: string;
  catalog: boolean;
  recall: boolean;
  available: number;
  affected: number;
  spoiled: number;
  cases: Outcome[];
  riskChange: number;
  protectedRevenue: number;
};
const labels = ["Baseline", "Disruption", "With extra stock"];
function Results({ r, supply }: { r: Report; supply: string }) {
  const money = (n: number) =>
    (n / 100).toLocaleString(r.currency === "INR" ? "en-IN" : "en-US", {
      style: "currency",
      currency: r.currency,
      minimumFractionDigits: 0,
    });
  const [base, shock, plan] = r.cases;
  const limit = Math.max(
    1,
    ...r.cases.flatMap((c) => c.days.map((d) => d.unmet)),
  );
  return (
    <div className="scenarioResults" aria-live="polite">
      <h3>
        {r.name} · {base.days[0].day} to {base.days[base.days.length - 1].day}
      </h3>
      <p>
        {r.model === "example"
          ? "Illustrative data"
          : "Stock as of " +
            new Date(r.asOf).toLocaleString() +
            " · " +
            r.model +
            " forecast using sales through " +
            r.through}{" "}
        · {r.available} available · {money(r.price)} per {r.unit}{" "}
        {r.catalog ? "(catalog fallback)" : ""}
      </p>
      {r.recall && (
        <p className="notice">
          Active recall. Review affected batches before planning a real
          shipment.
        </p>
      )}
      {supply !== "normal" && (
        <p>
          {r.affected
            ? r.affected +
              " incoming units " +
              (supply === "cancel" ? "cancelled" : "delayed") +
              "."
            : "No confirmed arrivals in this window to disrupt."}{" "}
          {r.spoiled > 0 && r.spoiled + " expire before delayed delivery."}
        </p>
      )}
      <div className="scenarioHero">
        <div>
          Change in revenue at risk
          <strong>
            {r.riskChange > 0 ? "+" : ""}
            {money(r.riskChange)}
          </strong>
        </div>
        <div>
          Revenue protected by extra stock
          <strong>{money(r.protectedRevenue)}</strong>
        </div>
      </div>
      <p>
        {plan.extra > 0
          ? plan.extra +
            " more units needed before shortages to cover remaining demand."
          : "Extra stock scenario covers projected demand."}{" "}
        Estimates exclude freight, handling and purchase costs.
      </p>
      <div className="scenarioCases">
        {r.cases.map((c, i) => (
          <section key={labels[i]}>
            <h3>{labels[i]}</h3>
            <span className="impactBadge" data-level={c.severity}>
              {c.severity}
            </span>
            <dl>
              {[
                ["Demand", c.demand],
                ["Unmet", c.unmet],
                ["First shortage", c.first ?? "None"],
                ["Closing stock", c.closing],
                ["Projected sales", money(c.sales)],
                ["Revenue at risk", money(c.risk)],
              ].map(([key, value]) => (
                <div key={key}>
                  <dt>{key}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
            <small>
              {c.reason} ·{" "}
              {c.range
                ? "Risk at low and high demand " +
                  c.range.map(money).join(" – ")
                : "Forecast range unavailable"}
            </small>
          </section>
        ))}
      </div>
      <section>
        <h3>Unmet demand by day</h3>
        <p>Open a day to inspect arrivals, expired stock and sales demand.</p>
        {shock.days.map((d, i) => (
          <details key={d.day}>
            <summary>
              <b>
                Day {i + 1} · {d.day}
              </b>
              {r.cases.map((c, j) => (
                <span className="scenarioBar" key={j}>
                  <span>{labels[j]}</span>
                  <span className="scenarioTrack">
                    <span
                      style={{ width: (100 * c.days[i].unmet) / limit + "%" }}
                    />
                  </span>
                  <b>{c.days[i].unmet}</b>
                </span>
              ))}
            </summary>
            {r.cases.map((c, j) => {
              const day = c.days[i];
              return (
                <p key={j}>
                  <b>{labels[j]}</b> · {day.incoming} arriving · {day.expired}{" "}
                  expired · {day.demand} demand · {day.remaining} left
                </p>
              );
            })}
          </details>
        ))}
      </section>
    </div>
  );
}
export default function Scenarios({
  org,
  request,
  back,
}: {
  org: string;
  request: (action: string, data: object) => Promise<unknown>;
  back: () => void;
}) {
  const [options, setOptions] = useState<Options>(),
    [demo, sample] = useState(false),
    [locationId, pick] = useState(""),
    [variantId, select] = useState(""),
    [horizon, period] = useState(7);
  const [busy, wait] = useState(false),
    [error, fail] = useState(""),
    [offline, unavailable] = useState(false),
    [revision, retry] = useState(0),
    [report, show] = useState<Report>();
  const [supply, mode] = useState("delay"),
    [reset, key] = useState(0);
  useEffect(() => {
    let active = true;
    request("forecastOptions", { organizationId: org })
      .then((data) => {
        if (!active) return;
        const list = data as Options;
        setOptions(list);
        select(list.variants[0]?.id ?? "");
        pick(list.locations[0]?.id ?? "");
      })
      .catch(() => {
        if (active) unavailable(true);
      });
    return () => {
      active = false;
    };
  }, [org, request, revision]);
  const unit = demo
    ? "pack"
    : options?.variants.find((v) => v.id === variantId)?.unit;
  const days = demo ? 7 : horizon;
  function clear() {
    show(undefined);
    fail("");
  }
  function resetChanges() {
    clear();
    key((n) => n + 1);
    mode("delay");
  }
  async function run(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    clear();
    const f = new FormData(e.currentTarget);
    const number = (k: string) => Number(f.get(k));
    const changes = {
      percent: number("percent"),
      start: number("start"),
      end: number("end"),
      extra: number("extra"),
      arrival: number("arrival"),
      delay:
        supply === "cancel" ? null : supply === "delay" ? number("delay") : 0,
    };
    if (changes.start > changes.end) {
      fail("Choose an end day on or after the start day.");
      return;
    }
    wait(true);
    try {
      const result = (await request("scenario", {
        organizationId: org,
        ...(demo ? { example: true } : { variantId, locationId, horizon }),
        changes,
      })) as Report | { issue: string };
      if ("issue" in result) fail(result.issue);
      else show(result);
    } catch {
      fail(
        "Unable to compare scenarios. Check your selections, access and services, then retry.",
      );
    } finally {
      wait(false);
    }
  }
  return (
    <div className="impact scenarios">
      <button className="link" onClick={back}>
        ← Workspace
      </button>
      <h2>What-if planning</h2>
      <p>
        Compare a disruption and a response against the same starting stock.
        Simulations never change inventory, orders or alerts.
      </p>
      <fieldset disabled={busy} onChange={clear}>
        <div className="row">
          {[false, true].map((d) => (
            <button
              key={String(d)}
              type="button"
              aria-pressed={demo === d}
              onClick={() => {
                if (d !== demo) {
                  sample(d);
                  resetChanges();
                }
              }}
            >
              {d ? "Worked example" : "Live outlet"}
            </button>
          ))}
        </div>
        {demo ? (
          <p>
            Chopda · Green Beans 1 kg · 100 packs on hand · 20 expected sales
            daily for 7 days · 50 packs due on day 4 · ₹199 per pack
          </p>
        ) : offline ? (
          <button
            onClick={() => {
              unavailable(false);
              retry((n) => n + 1);
            }}
          >
            Retry loading outlets
          </button>
        ) : !options ? (
          <p>Loading outlets…</p>
        ) : !variantId || !locationId ? (
          <p>Add an active product and an outlet to run a live comparison.</p>
        ) : (
          <div className="impactInputs">
            <label>
              Outlet
              <select value={locationId} onChange={(e) => pick(e.target.value)}>
                {options.locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Product variant
              <select
                value={variantId}
                onChange={(e) => select(e.target.value)}
              >
                {options.variants.map((v) => (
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
                onChange={(e) => {
                  period(Number(e.target.value));
                  resetChanges();
                }}
              >
                {[7, 14, 28].map((n) => (
                  <option key={n} value={n}>
                    {n} days
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}
        {(demo || !!(variantId && locationId)) && (
          <form key={reset} onSubmit={run}>
            <section>
              <h3>Demand shift</h3>
              <small>
                Day 1 starts today at the outlet. Use a negative percentage for
                a slowdown. Completed sales stay unchanged.
              </small>
              <div className="impactInputs">
                <label>
                  Change (%)
                  <input
                    type="number"
                    required
                    name="percent"
                    min={-100}
                    max={500}
                    defaultValue={50}
                  />
                </label>
                <label>
                  Start day
                  <input
                    type="number"
                    required
                    min={1}
                    max={days}
                    name="start"
                    defaultValue={2}
                  />
                </label>
                <label>
                  End day
                  <input
                    type="number"
                    required
                    min={1}
                    max={days}
                    name="end"
                    defaultValue={5}
                  />
                </label>
              </div>
              <h3>Incoming shipments</h3>
              <div className="impactInputs">
                <label>
                  Confirmed arrivals
                  <select value={supply} onChange={(e) => mode(e.target.value)}>
                    <option value="normal">On schedule</option>
                    <option value="delay">Delay all</option>
                    <option value="cancel">Cancel all</option>
                  </select>
                </label>
                {supply === "delay" && (
                  <label>
                    Delay (days)
                    <input
                      type="number"
                      required
                      min={1}
                      max={28}
                      name="delay"
                      defaultValue={2}
                    />
                  </label>
                )}
              </div>
              <h3>Test a response</h3>
              <small>
                Assume extra stock arrives before sales and stays usable
                throughout the window. Availability and capacity are
                hypothetical.
              </small>
              <div className="impactInputs">
                <label>
                  Extra stock ({unit})
                  <input
                    type="number"
                    required
                    name="extra"
                    min={0}
                    max={1000000}
                    step={unit === "kg" || unit === "litre" ? 0.001 : 1}
                    defaultValue={40}
                  />
                </label>
                <label>
                  Arrival day
                  <input
                    type="number"
                    required
                    min={1}
                    max={days}
                    name="arrival"
                    defaultValue={4}
                  />
                </label>
              </div>
              <div className="row">
                <button>{busy ? "Comparing…" : "Compare scenarios"}</button>
                <button type="button" className="link" onClick={resetChanges}>
                  Reset assumptions
                </button>
              </div>
            </section>
          </form>
        )}
      </fieldset>
      {error && <p role="alert">{error}</p>}
      {report && <Results r={report} supply={supply} />}
    </div>
  );
}
