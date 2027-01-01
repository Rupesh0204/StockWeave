"use client";
import { useEffect, useState } from "react";
import { initial, history, outlets, products } from "./simulation";
import "./forecast.css";

type Options = {
  locations: { id: string; name: string }[];
  variants: { id: string; sku: string; name: string; unit: string }[];
};
type Result = {
  days: number;
  positive: number;
  through: string;
  issued?: string;
  version: string;
  model: "ridge" | "seasonal" | "weekday" | "insufficient";
  peak: number | null;
  horizon: number;
  points: {
    day: string;
    units: number;
    low: number | null;
    high: number | null;
  }[];
  trend?: { lastWeek: number; typicalWeek: number; change: number | null };
  evaluation: null | {
    windows: number;
    holdoutStart: string;
    mae: number;
    baselineMAE: number;
    ridgeMAE: number;
    seasonalMAE?: number;
    bias?: number;
    actualTotal?: number;
    predictedTotal?: number;
    coverage: number;
    wape: number | null;
  };
};
const pretty = (n: number) =>
  n.toLocaleString(undefined, { maximumFractionDigits: 2 });
const weekdays = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];

function Report({
  result: r,
  actual,
  unit,
}: {
  result: Result;
  actual?: number[];
  unit: string;
}) {
  if (r.model === "insufficient")
    return (
      <section role="status">
        <h2>More sales history needed</h2>
        <p>
          This selection has {r.days} days of history and {r.positive} recent
          selling days. A forecast needs at least 28 days of history and sales
          on 7 of the most recent 56 days.
        </p>
        <small>Try another variant or explore the simulator above.</small>
      </section>
    );
  const e = r.evaluation;
  const total = r.points.reduce((sum, p) => sum + p.units, 0);
  const max = Math.max(
    1,
    ...r.points.map((p) => p.high ?? p.units),
    ...(actual || []),
  );
  const error = actual
    ? r.points.reduce((sum, p, i) => sum + Math.abs(p.units - actual[i]), 0) /
      r.horizon
    : null;
  return (
    <div className="forecastReport">
      {e && (e.coverage < 0.8 || (e.wape !== null && e.wape > 0.35)) && (
        <p role="alert" className="notice">
          <strong>Check recent sales before restocking.</strong>{" "}
          {e.coverage < 0.8 && (
            <>
              Only {Math.round(e.coverage * r.horizon)} of {r.horizon} test days
              fell inside the estimated 90% range.{" "}
            </>
          )}
          {e.wape !== null && e.wape > 0.35 && (
            <>
              Total absolute error was {pretty(e.wape * 100)}% of sales in the
              test period.{" "}
            </>
          )}
          Recent changes may make this estimate unreliable.
        </p>
      )}
      {actual && (
        <p>
          Unseen simulator dates · {pretty(actual.reduce((n, v) => n + v, 0))}{" "}
          units sold compared with {pretty(total)} predicted.
        </p>
      )}
      <div className="networkSummary" aria-live="polite">
        <div>
          Expected units · {r.horizon} days<strong>{pretty(total)}</strong>
        </div>
        <div>
          Daily average<strong>{pretty(total / r.horizon)}</strong>
        </div>
        <div>
          Recent peak weekday
          <strong>{r.peak === null ? "Even" : weekdays[r.peak]}</strong>
        </div>
        <div>
          Model used
          <strong>
            {r.model === "ridge"
              ? "Ridge regression"
              : r.model === "seasonal"
                ? r.days >= 371
                  ? "Seasonal blend"
                  : "28-day average"
                : "Weekday average"}
          </strong>
        </div>
      </div>
      <section>
        <div className="row">
          <h2>Daily outlook · {unit}</h2>
          <small>
            {r.days} days through {r.through}
          </small>
        </div>
        <p>
          Teal bars show expected sales.
          {e && " Pale bands show the estimated 90% range for each day."}
          {actual &&
            " Orange marks show simulated sales withheld from training."}
        </p>
        <div className="forecastPlot">
          {r.points.map((p, i) => (
            <div className="forecastDay" key={p.day}>
              <time dateTime={p.day}>
                {new Date(p.day + "T00:00:00Z").toLocaleDateString(undefined, {
                  timeZone: "UTC",
                  month: "short",
                  day: "numeric",
                  weekday: "short",
                })}
              </time>
              <div className="forecastTrack" aria-hidden="true">
                {p.low !== null && p.high !== null && (
                  <span
                    className="band"
                    style={{
                      left: (p.low / max) * 100 + "%",
                      width: ((p.high - p.low) / max) * 100 + "%",
                    }}
                  />
                )}
                <span
                  className="estimate"
                  style={{ width: (p.units / max) * 100 + "%" }}
                />
                {actual && (
                  <span
                    className="observed"
                    style={{ left: (actual[i] / max) * 100 + "%" }}
                  />
                )}
              </div>
              <div>
                <strong>{pretty(p.units)}</strong>
                {p.low !== null && p.high !== null && (
                  <small>
                    {" "}
                    {pretty(p.low)}–{pretty(p.high)}
                  </small>
                )}
                {actual && <small className="actual">Actual {actual[i]}</small>}
              </div>
            </div>
          ))}
        </div>
        {error !== null && (
          <p>
            Simulator comparison · average absolute error of {pretty(error)}{" "}
            units per day on the unseen dates above.
          </p>
        )}
      </section>
      <section>
        {r.trend && (
          <>
            <h2>Demand pulse</h2>
            <p>
              Last 7 days{" "}
              <b>
                {pretty(r.trend.lastWeek)} {unit}
              </b>{" "}
              · Prior three weeks averaged {pretty(r.trend.typicalWeek)} per
              week.{" "}
              {r.trend.change === null
                ? "No prior sales for comparison."
                : r.trend.change === 0
                  ? "No change."
                  : pretty(100 * Math.abs(r.trend.change)) +
                    "% " +
                    (r.trend.change >= 0 ? "higher" : "lower") +
                    "."}
            </p>
            <p>
              {e?.wape == null || e.wape > 0.35
                ? "Review sales and stockouts manually before committing a transfer."
                : r.trend.change !== null && r.trend.change >= 0.25
                  ? "Sales have accelerated. Check replenishment lead times and available supply."
                  : r.trend.change !== null && r.trend.change <= -0.25
                    ? "Sales have slowed. Check expiry dates before ordering more."
                    : "Check available stock against forecast demand."}
            </p>
          </>
        )}
        <h2>How accurate was the forecast?</h2>
        {e ? (
          <>
            <p>
              StockWeave compared the models across {e.windows} earlier windows
              and chose the lower average error. The final {r.horizon} days from{" "}
              {e.holdoutStart} through {r.through} were kept separate for this
              check.
            </p>
            <div className="row line">
              Weekday average <b>{pretty(e.baselineMAE)} units/day error</b>
            </div>
            <div className="row line">
              Ridge regression <b>{pretty(e.ridgeMAE)} units/day error</b>
            </div>
            <div className="row line">
              {e.seasonalMAE !== undefined && (
                <span>
                  Seasonal or local average error{" "}
                  <b>{pretty(e.seasonalMAE)} units/day</b>
                </span>
              )}
            </div>
            {e.actualTotal !== undefined && e.predictedTotal !== undefined && (
              <p>
                Test period total · predicted <b>{pretty(e.predictedTotal)}</b>{" "}
                vs <b>{pretty(e.actualTotal)}</b> sold. Difference of{" "}
                {pretty(Math.abs(e.actualTotal - e.predictedTotal))} {unit}.
              </p>
            )}
            {e.bias !== undefined && (
              <p>
                On the test period, the selected model{" "}
                {e.bias === 0
                  ? "matched total sales"
                  : (e.bias > 0 ? "overestimated" : "underestimated") +
                    " by " +
                    pretty(Math.abs(e.bias)) +
                    " units/day on average"}
                .
              </p>
            )}
            <div className="row line">
              Selected model · weighted absolute percentage error{" "}
              <b>
                {e.wape === null
                  ? "No sales in test period"
                  : pretty(e.wape * 100) + "%"}
              </b>
            </div>
            <div className="row line">
              Test days inside estimated range{" "}
              <b>{pretty(e.coverage * 100)}%</b>
            </div>
            <small>
              Lower errors are better. Ranges use past absolute errors and can
              miss sudden changes. The final test can favor a different model.
            </small>
          </>
        ) : (
          <p>
            Using the last four matching weekdays. More history is needed to
            compare models and estimate ranges. Try a shorter horizon.
          </p>
        )}
        <p>
          The peak weekday uses the latest {Math.min(56, r.days)} days.
          Regression uses recent sales and weekly patterns, with annual terms
          after a year of training data. The third model uses a 28-day average
          and blends in the same period 52 weeks earlier once 371 days are
          available. Sales may understate demand during stockouts.
        </p>
        <small>
          {r.version} ·{" "}
          {r.issued
            ? "Saved " + new Date(r.issued).toLocaleString()
            : "Simulation only"}
        </small>
      </section>
    </div>
  );
}

export default function Forecast({
  org,
  request,
  back,
}: {
  org: string;
  request: (action: string, data: object) => Promise<unknown>;
  back: () => void;
}) {
  const [options, setOptions] = useState<Options>();
  const [demo, simulate] = useState(false);
  const [site, pick] = useState("");
  const [sku, select] = useState("");
  const [horizon, setHorizon] = useState(7);
  const [result, save] = useState<Result>();
  const [error, fail] = useState("");
  const [busy, wait] = useState(false);
  const [revision, reload] = useState(0);
  useEffect(() => {
    let active = true;
    request("forecastOptions", { organizationId: org })
      .then((r) => {
        if (active) setOptions(r as Options);
      })
      .catch((e) => {
        if (active) fail(e.message);
      });
    return () => {
      active = false;
    };
  }, [org, request, revision]);
  const locations = demo
    ? outlets.map((name) => ({ id: name, name }))
    : options?.locations || [];
  const variants = demo
    ? products.map((p) => ({ ...p, id: p.sku, unit: "pack" }))
    : options?.variants || [];
  const locationId = site || locations[0]?.id;
  const item = variants.find((v) => v.id === sku) || variants[0];
  const lane = demo
    ? history(
        {
          ...initial,
          outlet: locationId as typeof initial.outlet,
          sku: item.id as typeof initial.sku,
        },
        locationId as typeof initial.outlet,
        item.id as typeof initial.sku,
      )
    : [];
  function clear() {
    save(undefined);
    fail("");
  }
  async function run() {
    clear();
    wait(true);
    try {
      const payload = demo
        ? { values: lane.slice(0, 337).map((d) => d.sold) }
        : { locationId, variantId: item.id };
      save(
        (await request(demo ? "forecastDemo" : "forecast", {
          organizationId: org,
          horizon,
          ...payload,
        })) as Result,
      );
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <div className="forecast">
      <div className="row">
        <button className="link" onClick={back}>
          ← Workspace
        </button>
      </div>
      <h2>Demand forecast</h2>
      <p>
        Estimate unit sales from completed trading days. Stockouts and closures
        can hide demand. A day without recorded sales counts as zero after the
        first sale.
      </p>
      <fieldset disabled={busy}>
        <div className="row sourceSwitch">
          {[false, true].map((d) => (
            <button
              key={String(d)}
              aria-pressed={demo === d}
              onClick={() => {
                clear();
                simulate(d);
                pick("");
                select("");
              }}
            >
              {d ? "Simulator" : "Live sales"}
            </button>
          ))}
        </div>
        {demo ? (
          <p className="notice">
            FINEST sample · Synthetic data only · 2025, seed 42. Training stops
            on December 3. Later simulated sales are shown for comparison and
            never saved.
          </p>
        ) : (
          <p>
            Live forecasts use up to 730 completed outlet days. Exchanges count
            as purchases. Same-day voids are excluded. Later returns don't erase
            earlier demand.
          </p>
        )}
        {!demo && !options ? (
          !error && <p role="status">Loading forecast options…</p>
        ) : !locationId || !item ? (
          <section>
            Choose Simulator above or add an assigned outlet and an active
            product first.
          </section>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void run();
            }}
          >
            <label>
              Outlet
              <select
                value={locationId}
                onChange={(e) => {
                  clear();
                  pick(e.target.value);
                }}
              >
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Product variant
              <select
                value={item.id}
                onChange={(e) => {
                  clear();
                  select(e.target.value);
                }}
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
                onChange={(e) => {
                  clear();
                  setHorizon(Number(e.target.value));
                }}
              >
                {[7, 14, 28].map((d) => (
                  <option key={d} value={d}>
                    {d} days
                  </option>
                ))}
              </select>
            </label>
            <button>{busy ? "Calculating…" : "Run forecast"}</button>
          </form>
        )}
      </fieldset>
      {error && (
        <p role="alert">
          {error}{" "}
          {!demo && !options && (
            <button
              className="link"
              onClick={() => {
                clear();
                reload((n) => n + 1);
              }}
            >
              Retry
            </button>
          )}
        </p>
      )}
      {result && (
        <Report
          result={result}
          unit={item.unit}
          actual={
            demo ? lane.slice(337, 337 + horizon).map((d) => d.sold) : undefined
          }
        />
      )}
    </div>
  );
}
