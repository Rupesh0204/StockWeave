"use client";
import { useEffect, useState } from "react";
import { useStockRevision } from "./live-stock";
import { SupplyMap } from "./supply-map";
import "./supply.css";

export type Site = {
  id: string;
  name: string;
  region: string;
  kind: string;
  status: string;
  zone: string;
  lat: number | null;
  lng: number | null;
  km: number | null;
  hours: number | null;
  departure: string | null;
  arrival: string | null;
  available: number;
  minimum: number;
  surplus: number;
};
type Snapshot = {
  asOf: string;
  destination: string | null;
  variant: string | null;
  room: number | null;
  locations: Site[];
  variants: { id: string; sku: string; name: string; unit: string }[];
};
function local(value: string, zone: string) {
  return new Date(value).toLocaleString(undefined, {
    timeZone: zone,
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "short",
  });
}
const distance = (s: Site) =>
  s.km === null ? "Unknown" : s.km.toLocaleString() + " km";
export default function Supply({
  org,
  request,
  back,
  plan,
}: {
  plan?: (draft: import("./transfers").Draft) => void;
  org: string;
  request: (action: string, payload: object) => Promise<unknown>;
  back: () => void;
}) {
  const [destinationId, destination] = useState<string>();
  const [variantId, variant] = useState<string>();
  const [snapshot, save] = useState<Snapshot>();
  const [failed, fail] = useState(false);
  const [revision, reload] = useState(0);
  const [order, sort] = useState("nearest");
  const [selected, pick] = useState("");
  const [amount, change] = useState("1");
  const live = useStockRevision();
  useEffect(() => {
    let active = true;
    request("supplyMap", { organizationId: org, destinationId, variantId })
      .then((data) => {
        if (active) {
          fail(false);
          save(data as Snapshot);
        }
      })
      .catch(() => {
        if (active) fail(true);
      });
    return () => {
      active = false;
    };
  }, [live, request, org, variantId, destinationId, revision]);
  function refresh(dest?: string, sku?: string) {
    destination(dest);
    variant(sku);
    save(undefined);
    fail(false);
    pick("");
    reload((n) => n + 1);
  }
  const sites = snapshot?.locations || [];
  const target = sites.find((s) => s.id === snapshot?.destination);
  const item = snapshot?.variants.find((v) => v.id === snapshot.variant);
  const chosen = sites.find((s) => s.id === selected) || target;
  const fractional = item?.unit === "kg" || item?.unit === "litre";
  const wanted = Number(amount);
  const valid =
    wanted > 0 &&
    wanted <= 1000000 &&
    (fractional ? /^\d*\.?\d{0,3}$/.test(amount) : Number.isInteger(wanted));
  const cap = snapshot?.room ?? Infinity;
  const supply = (s: Site) =>
    Math.min(s.surplus, fractional ? cap : Math.floor(cap));
  const sources = sites
    .filter((s) => s !== target)
    .sort((a, b) => {
      const usable = Number(supply(b) > 0) - Number(supply(a) > 0);
      if (usable) return usable;
      if (order === "surplus") return supply(b) - supply(a);
      if (order === "arrival")
        return (
          (a.arrival ? Date.parse(a.arrival) : Infinity) -
          (b.arrival ? Date.parse(b.arrival) : Infinity)
        );
      return (a.km ?? Infinity) - (b.km ?? Infinity);
    });
  const total = Math.min(
    cap,
    sources.reduce((sum, s) => sum + s.surplus, 0),
  );
  const gap = Number(
    Math.max(0, wanted - (fractional ? total : Math.floor(total))).toFixed(3),
  );
  return (
    <div className="supply">
      <div className="row">
        <button className="link" onClick={back}>
          ← Workspace
        </button>
        <button
          className="link"
          onClick={() =>
            refresh(
              snapshot?.destination ?? destinationId,
              snapshot?.variant ?? variantId,
            )
          }
        >
          Refresh
        </button>
      </div>
      <h2>Supply map</h2>
      <p>
        Choose a destination and compare stock at sites within your access. This
        is a planning view. No stock is moved or reserved.
      </p>
      {failed ? (
        <p role="alert">
          Could not load the network.{" "}
          <button className="link" onClick={() => refresh()}>
            Retry with default sites
          </button>
        </p>
      ) : !snapshot ? (
        <p role="status">Checking locations and supply routes…</p>
      ) : !target || !chosen ? (
        <section>
          No assigned company locations. Ask an administrator to set up the
          network.
        </section>
      ) : (
        <>
          <div className="supplyControls">
            <label>
              Destination
              <select
                value={target.id}
                onChange={(e) => refresh(e.target.value, item?.id)}
              >
                {sites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} · {s.region}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Product variant
              <select
                disabled={!item}
                value={item?.id || ""}
                onChange={(e) => refresh(target.id, e.target.value)}
              >
                {!item && <option value="">No active products</option>}
                {snapshot.variants.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.sku} · {v.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Additional quantity needed
              <input
                disabled={!item}
                type="number"
                min={fractional ? 0.001 : 1}
                step={fractional ? 0.001 : 1}
                max="1000000"
                value={amount}
                onChange={(e) => change(e.target.value)}
              />
            </label>
            <label>
              Rank sources by
              <select value={order} onChange={(e) => sort(e.target.value)}>
                <option value="nearest">Nearest first</option>
                <option value="arrival">Earliest arrival</option>
                <option value="surplus">Most stock to spare</option>
              </select>
            </label>
          </div>
          {item && !valid && (
            <p role="alert">
              Enter a positive quantity up to 1,000,000 in {item.unit} units.
            </p>
          )}
          <small>
            Snapshot {new Date(snapshot.asOf).toLocaleString()} · Distances are
            straight-line estimates. Lines indicate configured inbound routes.
          </small>
          <section>
            <SupplyMap
              sites={sites}
              destination={target.id}
              selected={chosen.id}
              pick={pick}
            />
            <div className="supplyFocus row">
              <div>
                <strong>
                  {sites.indexOf(chosen) + 1} · {chosen.name}
                </strong>
                <div>
                  {chosen.kind.replaceAll("_", " ")} · {chosen.region} ·{" "}
                  {chosen.status}
                </div>
                <small>
                  {chosen === target ? "Destination" : distance(chosen)}
                  {item &&
                    " · " + chosen.available + " " + item.unit + " available"}
                </small>
              </div>
              {chosen !== target && (
                <button onClick={() => refresh(chosen.id, item?.id)}>
                  Use as destination
                </button>
              )}
            </div>
          </section>
          {item && (
            <section>
              <h2>Replenishment at {target.name}</h2>
              <p>
                {target.available} {item.unit} available · Minimum{" "}
                {target.minimum} ·{" "}
                {snapshot.room === null
                  ? "Capacity unknown"
                  : snapshot.room + " capacity remaining"}
              </p>
              {target.status !== "operating" ? (
                <strong>
                  Destination is {target.status}. Replenishment is unavailable.
                </strong>
              ) : (
                valid && (
                  <strong>
                    {gap > 0
                      ? "Short by " +
                        gap +
                        " " +
                        item.unit +
                        " across visible routes. Review purchasing or production."
                      : "Visible sources can cover the requested quantity."}
                  </strong>
                )
              )}
              <p>
                Estimates keep the source minimum, exclude reserved units and
                check expiry through arrival. Incoming stock counts towards
                capacity. Confirm capacity before dispatch when it is unknown.
              </p>
            </section>
          )}
          <div className="row mt-5">
            <h2>Other locations · {sources.length}</h2>
            <button className="link" onClick={() => pick(target.id)}>
              Inspect destination
            </button>
          </div>
          {!sources.length && (
            <p>
              No other assigned locations. Ask an administrator to check your
              scope and supply network.
            </p>
          )}
          {sources.map((s) => (
            <section
              key={s.id}
              className={"source" + (chosen === s ? " chosen" : "")}
            >
              <div className="row">
                <strong>
                  {sites.indexOf(s) + 1} · {s.name}
                </strong>
                <button
                  className="link"
                  onClick={() => {
                    pick(s.id);
                    document
                      .querySelector(".supplyFocus")
                      ?.scrollIntoView({ block: "center" });
                  }}
                >
                  Inspect {s.name}
                </button>
              </div>
              <small>
                {s.kind.replaceAll("_", " ")} · {s.region} · {s.status}
              </small>
              <div className="metrics">
                <div>
                  <small>Distance</small>
                  {distance(s)}
                </div>
                <div>
                  <small>Route time</small>
                  {s.hours ? s.hours + " h" : "No route"}
                </div>
                {item && (
                  <>
                    <div>
                      <small>Available / minimum</small>
                      {s.available} / {s.minimum}
                    </div>
                    <div>
                      <small>Can supply</small>
                      <strong>
                        {supply(s)} {item.unit}
                      </strong>
                    </div>
                  </>
                )}
              </div>
              {s.departure && s.arrival ? (
                <>
                  {plan && item && valid && supply(s) > 0 && (
                    <button
                      className="mt-3"
                      onClick={() =>
                        plan({
                          sourceId: s.id,
                          destinationId: target.id,
                          variantId: item.id,
                          quantity: Math.min(wanted, supply(s)),
                        })
                      }
                    >
                      Plan transfer · {Math.min(wanted, supply(s))} {item.unit}
                    </button>
                  )}
                  <div>Dispatch {local(s.departure, s.zone)}</div>
                  <div>Estimated arrival {local(s.arrival, target.zone)}</div>
                  {item && (
                    <small>
                      {!s.surplus
                        ? "No surplus after minimum and expiry checks."
                        : !supply(s)
                          ? "No space at destination."
                          : valid && supply(s) < wanted
                            ? "Partial supply only."
                            : ""}
                    </small>
                  )}
                </>
              ) : (
                <small>
                  {s.status !== "operating" || target.status !== "operating"
                    ? "Both locations must be operating."
                    : "No inbound link. An administrator can add one in Manage network."}
                </small>
              )}
            </section>
          ))}
        </>
      )}
    </div>
  );
}
