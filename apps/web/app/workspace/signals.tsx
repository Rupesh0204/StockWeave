"use client";
import { Stream, useView, useVisible } from "./lists";
import { useEffect, useState } from "react";
import {
  events,
  initial,
  history,
  outlets,
  products,
  type Scenario,
} from "./simulation";
import "./signals.css";

const labels = {
  surge: "Sales surge",
  decline: "Sales decline",
  normal: "Within usual range",
  insufficient: "Limited history",
  closed: "Non-trading day",
  limited: "Stock constrained",
};
const patterns = {
  none: "",
  recovered: "Two normal trading days",
  single: "Single day",
  repeated: "Repeated",
  sustained: "Sustained",
};
type Point = {
  day: string;
  sold: number;
  expected: number | null;
  change: number | null;
  samples: number;
  stocked: boolean;
  direction: keyof typeof labels;
};
type Signal = {
  direction: keyof typeof labels;
  pattern: keyof typeof patterns;
  matches: number;
  evidence: Point[];
};
type Entry = {
  location_id: string;
  variant_id: string;
  region: string;
  location: string;
  sku: string;
  name: string;
  unit: string;
  peers: number;
  business_day: string;
  yesterday: string;
  result: Signal;
};
type Feed = { pending: number; items: Entry[] };
type Request = (action: string, data: object) => Promise<unknown>;
function unusual(r: Signal) {
  return r.direction === "surge" || r.direction === "decline";
}
const percent = (v: number | null) =>
  v === null ? "—" : (v > 0 ? "+" : "") + v + "%";
function Evidence({ result: r, unit }: { result: Signal; unit: string }) {
  const current = r.evidence[6];
  const max = Math.max(
    1,
    ...r.evidence.flatMap((p) => [p.sold, p.expected ?? 0]),
  );
  return (
    <div className="signalData" data-kind={r.direction}>
      <div className="row">
        <strong>{labels[r.direction]}</strong>
        <span>{patterns[r.pattern]}</span>
      </div>
      <p>
        {current.day} · {current.sold} {unit} sold
        {current.expected !== null && (
          <>
            {" "}
            · Usual {current.expected} · {percent(current.change)}
          </>
        )}
      </p>
      {unusual(r) && (
        <small>
          {r.matches} matching signals in the latest five trading days reviewed.{" "}
          {current.samples} earlier weekdays compared.
        </small>
      )}
      {r.direction === "insufficient" && (
        <small>
          Needs four comparable in-stock weekdays, including three with sales
          and a positive median.
        </small>
      )}
      {!current.stocked && r.direction !== "closed" && (
        <small>
          Availability was limited or unverified. Recorded sales may understate
          demand.
        </small>
      )}
      <details>
        <summary>Seven days of evidence</summary>
        <small>
          Bars show units sold. The vertical mark shows usual sales on that
          weekday.
        </small>
        {r.evidence.map((p) => (
          <div key={p.day} className="signalDay">
            <time>{p.day}</time>
            <div className="signalBar" aria-hidden="true">
              <span style={{ width: (p.sold / max) * 100 + "%" }} />
              {p.expected !== null && (
                <i style={{ left: (p.expected / max) * 100 + "%" }} />
              )}
            </div>
            <div>
              {p.sold} sold · {p.expected ?? "—"} usual
              <small>
                {labels[p.direction]} · {percent(p.change)}
              </small>
            </div>
          </div>
        ))}
      </details>
    </div>
  );
}
function Replay({ org, request }: { org: string; request: Request }) {
  const [config, set] = useState<Scenario>({ ...initial, start: 180 });
  const [day, seek] = useState(4);
  const [result, save] = useState<Signal>();
  const [busy, wait] = useState(false);
  const [error, fail] = useState("");
  function edit(change: Partial<Scenario>) {
    save(undefined);
    fail("");
    set({ ...config, ...change });
  }
  async function run() {
    wait(true);
    save(undefined);
    fail("");
    const end = config.start + day;
    const rows = history(config, config.outlet, config.sku).slice(
      end - 63,
      end,
    );
    try {
      const series = {
        through: rows[62].date,
        days: rows.map((d) => ({
          sold: d.sold,
          stocked: d.opening + d.received > 0 && d.closing > 0,
          trading: true,
        })),
      };
      save(
        (await request("signalDemo", {
          organizationId: org,
          series,
        })) as Signal,
      );
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <section>
      <h2>Simulator replay</h2>
      <p>
        FINEST sample · Synthetic sales only. The event begins June 30, 2025 and
        runs for 14 days. No live alerts are created.
      </p>
      <fieldset disabled={busy}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void run();
          }}
        >
          <label>
            Outlet
            <select
              value={config.outlet}
              onChange={(e) =>
                edit({ outlet: e.target.value as Scenario["outlet"] })
              }
            >
              {outlets.map((o) => (
                <option key={o}>{o}</option>
              ))}
            </select>
          </label>
          <label>
            Variant
            <select
              value={config.sku}
              onChange={(e) => edit({ sku: e.target.value as Scenario["sku"] })}
            >
              {products.map((p) => (
                <option key={p.sku} value={p.sku}>
                  {p.sku} · {p.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Scenario
            <select
              value={config.event}
              onChange={(e) =>
                edit({ event: e.target.value as Scenario["event"] })
              }
            >
              {Object.entries(events).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <label>
            Replay through
            <select
              value={day}
              onChange={(e) => {
                seek(Number(e.target.value));
                edit({});
              }}
            >
              {Array.from({ length: 21 }, (_, i) => (
                <option key={i} value={i + 1}>
                  Day {i + 1}
                  {i >= 14 ? " · after event" : ""}
                </option>
              ))}
            </select>
          </label>
          <button>{busy ? "Checking…" : "Detect changes"}</button>
        </form>
      </fieldset>
      {error && <p role="alert">{error}</p>}
      {result && <Evidence result={result} unit="packs" />}
    </section>
  );
}
export default function Signals({
  org,
  request,
  back,
}: {
  org: string;
  request: Request;
  back: () => void;
}) {
  const [feed, save] = useState<Feed>();
  const [error, fail] = useState("");
  const [revision, reload] = useState(0);
  const [demo, simulate] = useState(false);
  const [search, query] = useView("signals.search", "");
  const [filter, choose] = useView("signals.filter", "All");
  const visible = useVisible();
  useEffect(() => {
    if (!visible) return;
    if (demo) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const data = (await request("signals", {
          organizationId: org,
        })) as Feed;
        if (active) {
          save(data);
          fail("");
        }
      } catch (e) {
        if (active) {
          save(undefined);
          fail((e as Error).message);
        }
      } finally {
        if (active) timer = setTimeout(load, 60000);
      }
    }
    void load();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [visible, org, request, demo, revision]);
  const all = feed?.items || [];
  const flagged = all.filter((i) => unusual(i.result));
  const regional = flagged.filter((i) => i.peers >= 2);
  const rows = (
    filter === "Regional" ? regional : filter === "Changes" ? flagged : all
  )
    .filter((i) =>
      [i.name, i.sku, i.region, i.location]
        .join(" ")
        .toLowerCase()
        .includes(search.toLowerCase().trim()),
    )
    .sort((a, b) => Number(unusual(b.result)) - Number(unusual(a.result)));
  return (
    <div className="signals">
      <div className="row">
        <button className="link" onClick={back}>
          ← Workspace
        </button>
        {!demo && (
          <button className="link" onClick={() => reload((n) => n + 1)}>
            Refresh
          </button>
        )}
      </div>
      <h2>Demand signals</h2>
      <p>
        Compare completed outlet days with up to eight matching weekdays. These
        are changes in recorded sales. The cause needs investigation.
      </p>
      <div className="row sourceSwitch">
        <button aria-pressed={!demo} onClick={() => simulate(false)}>
          Live outlets
        </button>
        <button aria-pressed={demo} onClick={() => simulate(true)}>
          Simulator
        </button>
      </div>
      {demo ? (
        <Replay org={org} request={request} />
      ) : error ? (
        <p role="alert">{error}</p>
      ) : !feed ? (
        <p role="status">Loading signals…</p>
      ) : (
        <>
          <div className="networkSummary">
            <div>
              Outlet and SKU pairs<strong>{all.length}</strong>
            </div>
            <div>
              Surges
              <strong>
                {flagged.filter((i) => i.result.direction === "surge").length}
              </strong>
            </div>
            <div>
              Declines
              <strong>
                {flagged.filter((i) => i.result.direction === "decline").length}
              </strong>
            </div>
            <div>
              Checks pending<strong>{feed.pending}</strong>
            </div>
          </div>
          <p>
            Daily checks run after local midnight. Review active and resolved
            notifications in Inventory alerts.
          </p>
          <div className="signalFilters">
            <label>
              Search
              <input
                type="search"
                placeholder="Region, outlet, SKU or product"
                value={search}
                onChange={(e) => query(e.target.value)}
              />
            </label>
            <label>
              Show
              <select value={filter} onChange={(e) => choose(e.target.value)}>
                {["All", "Changes", "Regional"].map((f) => (
                  <option key={f}>{f}</option>
                ))}
              </select>
            </label>
          </div>
          {!rows.length && (
            <section>
              {!all.length
                ? "No completed checks yet. The simulator is available above."
                : "No matching sales signals."}
            </section>
          )}
          <Stream
            title="signals"
            key={JSON.stringify([filter, search])}
            rows={rows}
            size={8}
          >
            {(i) => (
              <section key={i.location_id + i.variant_id}>
                <h2>
                  {i.location} · {i.sku}
                </h2>
                <small>
                  {i.name} · {i.region}
                </small>
                {i.business_day !== i.yesterday && (
                  <p role="status">Previous result · latest check pending</p>
                )}
                {unusual(i.result) && i.peers >= 2 && (
                  <p className="notice">
                    Regional pattern · {i.peers} visible outlets in {i.region}{" "}
                    reported the same change for this SKU on {i.business_day}.
                  </p>
                )}
                <Evidence result={i.result} unit={i.unit} />
              </section>
            )}
          </Stream>
        </>
      )}
      <section>
        <details>
          <summary>How signals are evaluated</summary>
          <p>
            The baseline is the median of comparable weekdays. A change must
            reach 50% of usual sales, two units and 2.5 times the scaled median
            absolute deviation. Three matching flags in the last five trading
            days reviewed count as sustained. Two normal trading days close an
            alert. Unavailable stock blocks decline alerts. Regional patterns
            require two or more visible outlets in the same region on the same
            date.
          </p>
        </details>
      </section>
    </div>
  );
}
