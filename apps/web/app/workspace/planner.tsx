import { useState } from "react";
import type { Draft } from "./transfers";
export type Planning = {
  org: string;
  request: (action: string, data: object) => Promise<unknown>;
  demo: boolean;
  shipment: boolean;
  horizon: number;
  variantId: string;
  plan?: (draft: Draft) => void;
};
type Comparison = {
  planningNote?: string | null;
  reason: string | null;
  unit: string;
  room: number | null;
  asOf: string;
  unmet: number | null;
  options: {
    sourceId: string;
    name: string;
    arrival: string;
    departure: string;
    day: string;
    quantity: number;
    saved: number;
    gap: number;
    benefit: number;
    revenue: number;
    reserve: number;
  }[];
};
export default function Planner({
  org,
  request,
  plan,
  demo,
  shipment,
  horizon,
  variantId,
  destinationId,
  currency,
}: Planning & { destinationId: string; currency: string }) {
  const [open, toggle] = useState(false),
    [result, show] = useState<Comparison>(),
    [busy, wait] = useState(false),
    [error, fail] = useState(false);
  const money = (n: number) =>
    (n / 100).toLocaleString(currency === "INR" ? "en-IN" : "en-US", {
      style: "currency",
      currency,
      minimumFractionDigits: 0,
    });
  const [margin, setMargin] = useState(demo ? "600" : ""),
    [freight, setFreight] = useState(demo ? "2000" : "");
  async function compare() {
    wait(true);
    fail(false);
    show(undefined);
    try {
      show(
        (await request("recommend", {
          organizationId: org,
          ...(demo
            ? { example: true, shipment }
            : { destinationId, variantId, horizon }),
          margin: Math.round(Number(margin) * 100),
          freight: Math.round(Number(freight) * 100),
        })) as Comparison,
      );
    } catch {
      fail(true);
    } finally {
      wait(false);
    }
  }
  return (
    <div className="replenish">
      <button type="button" aria-expanded={open} onClick={() => toggle(!open)}>
        {open ? "Close planner" : "Plan replenishment"}
      </button>
      {open && (
        <>
          <p>
            Compare one shipment at a time. Use selling price after discounts,
            less variable costs, for contribution. The same shipping and
            handling estimate applies to each route.
          </p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void compare();
            }}
            onChange={() => show(undefined)}
          >
            <fieldset disabled={busy} className="impactInputs">
              <label>
                Contribution per unit ({currency})
                <input
                  type="number"
                  step="0.01"
                  required
                  min="0.01"
                  max="10000000"
                  value={margin}
                  onChange={(e) => setMargin(e.target.value)}
                />
              </label>
              <label>
                Shipping and handling ({currency})
                <input
                  type="number"
                  step="0.01"
                  required
                  min="0"
                  max="10000000"
                  value={freight}
                  onChange={(e) => setFreight(e.target.value)}
                />
              </label>
              <button>{busy ? "Comparing…" : "Compare sources"}</button>
            </fieldset>
          </form>
          {error && (
            <p role="alert">
              Could not compare routes. Refresh impact and retry.
            </p>
          )}
          {result && (
            <div aria-live="polite">
              <small>
                {demo ? "Example only" : new Date(result.asOf).toLocaleString()}{" "}
                · Receiving capacity {result.room ?? "unset"} · Unmet demand{" "}
                {result.unmet ?? "unknown"}
              </small>
              {result.planningNote && (
                <p className="notice">{result.planningNote}</p>
              )}
              {result.reason && <p className="notice">{result.reason}</p>}
              {result.options.map((o, i) => (
                <article key={o.sourceId}>
                  <div className="row">
                    <strong>
                      {i === 0 ? "Best option" : "Alternative"} · {o.name}
                    </strong>
                    <b>{money(o.benefit)} net benefit</b>
                  </div>
                  <p>
                    Send {o.quantity} ({result.unit}) · Arrives {o.day} at
                    destination · Source minimum {o.reserve}
                  </p>
                  <p>
                    {o.saved} unmet units avoided · {money(o.revenue)} revenue
                    protected · {o.gap} still unmet
                  </p>
                  <small>
                    Dispatch {new Date(o.departure).toLocaleString()} → Arrival{" "}
                    {new Date(o.arrival).toLocaleString()} in your time zone
                  </small>
                  {!demo && plan && (
                    <button
                      type="button"
                      onClick={() =>
                        plan({
                          sourceId: o.sourceId,
                          destinationId,
                          variantId,
                          quantity: o.quantity,
                          note:
                            "Estimate for " +
                            o.quantity +
                            " over " +
                            horizon +
                            " days. ETA " +
                            o.day +
                            ". Avoid " +
                            o.saved +
                            " unmet units. Net " +
                            money(o.benefit) +
                            " at " +
                            money(Number(margin) * 100) +
                            " per unit less " +
                            money(Number(freight) * 100) +
                            " shipping and handling.",
                        })
                      }
                    >
                      Review transfer draft
                    </button>
                  )}
                </article>
              ))}
              {!!result.options[0]?.gap && (
                <p>Review purchasing or production for the remaining gap.</p>
              )}
              <small>
                Net benefit uses avoided unmet units × contribution less
                delivery costs. Outlet forecasts protect source demand.
                Warehouses and factories use available stock above minimum.
                Approval rechecks stock. No stock moves here.
              </small>
            </div>
          )}
        </>
      )}
    </div>
  );
}
