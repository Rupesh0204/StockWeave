"use client";
import { useEffect, useState, useRef } from "react";
import { useStockRevision } from "./live-stock";
import "./quality.css";
import { Journey, type Batch } from "./journey";
import { Pager, useDelayed, useView } from "./lists";
type Lot = {
  id: string;
  site: string;
  location: string;
  variant: string;
  sku: string;
  name: string;
  unit: string;
  batch: string;
  expires: string | null;
  days: number | null;
  revision: number;
  available: number;
  reserved: number;
  quarantine: number;
  damaged: number;
  expired: number;
  transit: number;
  sold: number;
  recall: string | null;
  reason: string;
  passed: number;
  failed: number;
  invoices: number[] | null;
};
type Review = {
  context?: Pick<Lot, "id" | "site" | "sku" | "location" | "unit" | "batch">;
  id: string;
  lot: string;
  site: string;
  bucket: string;
  note: string;
  quantity: number;
  canReview: boolean;
};
type Data = {
  total?: number;
  locations?: [string, string][];
  summary?: { recalls: number; soon: number; held: number };
  admin: boolean;
  writer: boolean;
  lots: Lot[];
  reviews: Review[];
  history: {
    at: string;
    location: string;
    sku: string;
    batch: string;
    action: string;
    note: string;
    quantity: number | null;
    actor: string;
  }[];
};
const actions: Record<string, string> = {
  quarantine: "Hold for inspection",
  clear: "Pass inspection",
  rejectInspection: "Fail inspection",
  damage: "Record damage",
  dispose: "Request disposal",
  approve: "Approve disposal",
  reject: "Reject disposal",
  recall: "Recall across all sites",
  close: "Close recall across all sites",
};
const bins = [
  "available",
  "reserved",
  "quarantine",
  "damaged",
  "expired",
  "transit",
] as const;
const discard = ["damaged", "expired", "quarantine"] as const;
const fmt = (value: number) => Number(value.toFixed(3)).toLocaleString();
const soon = (l: Lot) =>
  l.days !== null &&
  l.days >= 0 &&
  l.days <= 7 &&
  l.available + l.reserved + l.quarantine + l.transit > 0;
type Target = Pick<Lot, "site" | "id" | "sku" | "batch" | "location" | "unit">;
const ref = (l: Target) => l.sku + " · " + l.batch + " · " + l.location;
type Submit = (
  lot: Target,
  action: string,
  note: string,
  details: object,
  summary: string,
) => void;
function Controls({
  lot,
  admin,
  send,
}: {
  lot: Lot;
  admin: boolean;
  send: Submit;
}) {
  const ops = [
    ...(lot.available ? ["quarantine", "damage"] : []),
    ...(lot.quarantine
      ? [...(!lot.recall ? ["clear"] : []), "rejectInspection"]
      : []),
    ...discard.filter((k) => lot[k] > 0).map((k) => "dispose-" + k),
    ...(admin ? [lot.recall ? "close" : "recall"] : []),
  ];
  const [choice, set] = useState(ops[0]);
  if (!ops.length) return null;
  const [action, bucket] = choice.split("-");
  const limit =
    action === "dispose"
      ? lot[bucket as (typeof discard)[number]]
      : action === "quarantine" || action === "damage"
        ? lot.available
        : action === "clear" || action === "rejectInspection"
          ? lot.quarantine
          : 0;
  const step = ["kg", "litre"].includes(lot.unit) ? 0.001 : 1;
  return (
    <details>
      <summary>Quality actions</summary>
      <form
        key={choice}
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const quantity = Number(f.get("quantity"));
          send(
            lot,
            action,
            String(f.get("note")),
            {
              revision: lot.revision,
              ...(limit ? { quantity } : {}),
              ...(bucket ? { bucket } : {}),
              ...(action === "close" ? { recallId: lot.recall } : {}),
            },
            limit
              ? quantity + " " + lot.unit + " " + (bucket || "")
              : "All locations for this SKU and batch",
          );
        }}
      >
        <label>
          Action
          <select value={choice} onChange={(e) => set(e.target.value)}>
            {ops.map((op) => {
              const [a, b] = op.split("-");
              return (
                <option key={op} value={op}>
                  {actions[a]}
                  {b && " · " + b}
                </option>
              );
            })}
          </select>
        </label>
        {limit > 0 ? (
          <label>
            Quantity · up to {fmt(limit)}
            <input
              type="number"
              name="quantity"
              min={step}
              max={limit}
              step={step}
              required
            />
          </label>
        ) : (
          <p>
            {action === "close"
              ? "Quarantined units stay on hold until inspection."
              : "This blocks sale and dispatch across your organization. Incoming units will be held."}
          </p>
        )}
        <label>
          Reason or evidence reference
          <input name="note" required maxLength={300} pattern={".*\\S.*"} />
        </label>
        <button>{actions[action]}</button>
      </form>
    </details>
  );
}
export default function Quality({
  org,
  request,
  back,
}: {
  org: string;
  request: (action: string, data: object) => Promise<unknown>;
  back: () => void;
}) {
  const live = useStockRevision();
  const [data, save] = useState<Data>();
  const [version, reload] = useState(0);
  const [busy, wait] = useState(false);
  const [error, fail] = useState("");
  const [message, tell] = useState("");
  const [filter, view] = useView("quality.filter", "All batches");
  const [query, search] = useView("quality.search", "");
  const [location, site] = useView("quality.location", "");
  const [tracking, track] = useState<Batch>();
  const [trace, focus] = useState<Lot>();
  const [page, go] = useView("quality.page", 0);
  const [tracePage, move] = useState(0);
  const activePage = trace ? tracePage : page;
  const term = useDelayed(query.trim());
  const lastView = useRef("");
  const submitting = useRef(false);
  const [loading, load] = useState(false);
  const top = useRef<HTMLDivElement>(null);
  const last = useRef({ signature: "", id: "" });
  const notice = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let active = true;
    const viewId = JSON.stringify([
      org,
      activePage,
      trace?.id,
      location,
      term,
      filter,
      version,
    ]);
    if (viewId !== lastView.current) load(true);
    lastView.current = viewId;
    request("quality", {
      organizationId: org,
      page: activePage,
      ...(trace
        ? { variantId: trace.variant, batch: trace.batch }
        : {
            search: term,
            locationId: location || undefined,
            condition: filter,
          }),
    })
      .then((d) => {
        if (!active) return;
        const next = d as Data;
        if (
          next.total !== undefined &&
          activePage > 0 &&
          activePage * 20 >= next.total
        ) {
          (trace ? move : go)(Math.max(0, Math.ceil(next.total / 20) - 1));
          return;
        }
        save(next);
      })
      .catch((e) => {
        if (active) {
          save(undefined);
          fail(e.message);
        }
      })
      .finally(() => {
        if (active) {
          if (!submitting.current) wait(false);
          load(false);
        }
      });
    return () => {
      active = false;
    };
  }, [
    live,
    request,
    version,
    org,
    activePage,
    trace,
    location,
    term,
    filter,
    go,
  ]);
  function refresh() {
    wait(true);
    fail("");
    reload((n) => n + 1);
  }
  const send: Submit = async (lot, action, note, details, summary) => {
    if (
      busy ||
      submitting.current ||
      !confirm(actions[action] + " · " + ref(lot) + " · " + summary + "?")
    )
      return;
    const payload = {
      organizationId: org,
      locationId: lot.site,
      lotId: lot.id,
      action,
      note: note.trim(),
      ...details,
    };
    const signature = JSON.stringify(payload);
    if (last.current.signature !== signature)
      last.current = { signature, id: crypto.randomUUID() };
    submitting.current = true;
    wait(true);
    fail("");
    tell("");
    try {
      await request("qualityUpdate", {
        ...payload,
        requestId: last.current.id,
      });
      last.current = { signature: "", id: "" };
      tell(actions[action] + " recorded · " + ref(lot));
      refresh();
    } catch (e) {
      fail((e as Error).message);
      wait(false);
    }
    submitting.current = false;
    notice.current?.scrollIntoView({ block: "center" });
  };
  const lots = data?.lots || [];
  const shown =
    data?.total !== undefined
      ? lots
      : lots.filter((l) =>
          trace
            ? l.variant === trace.variant && l.batch === trace.batch
            : (!location || l.site === location) &&
              (ref(l) + " " + l.name)
                .toLowerCase()
                .includes(query.toLowerCase().trim()) &&
              (filter === "All batches" ||
                (filter === "Recalls" && l.recall) ||
                (filter === "Expiring" && soon(l)) ||
                (filter === "Expired" && l.expired) ||
                (filter === "Damaged" && l.damaged) ||
                (filter === "Quarantine" && l.quarantine)),
        );
  return (
    <div className="quality">
      <div className="row">
        <button className="link" onClick={back}>
          ← Workspace
        </button>
        <button className="link" disabled={busy} onClick={refresh}>
          Refresh
        </button>
      </div>
      <h2>Quality & recalls</h2>
      <p>
        Inspect stock by batch. Expiry uses each location’s local date. The
        printed date is the last eligible day.
      </p>
      <div ref={notice}>
        {error && <p role="alert">{error}</p>}
        {message && <p role="status">{message}</p>}
      </div>
      {!data ? (
        !error && <p>Loading batches…</p>
      ) : (
        <fieldset disabled={busy}>
          <div className="networkSummary">
            <div>
              Active recalls
              <strong>
                {data.summary?.recalls ??
                  new Set(lots.map((l) => l.recall).filter(Boolean)).size}
              </strong>
            </div>
            <div>
              Expiring within 7 days
              <strong>{data.summary?.soon ?? lots.filter(soon).length}</strong>
            </div>
            <div>
              Lots on hold
              <strong>
                {data.summary?.held ??
                  lots.filter((l) => l.quarantine > 0).length}
              </strong>
            </div>
            <div>
              Disposal reviews<strong>{data.reviews.length}</strong>
            </div>
          </div>
          {data.reviews.map((r) => {
            const l =
              r.context ??
              lots.find((l) => l.id === r.lot && l.site === r.site);
            if (!l) return null;
            const summary = r.quantity + " " + l.unit + " · " + r.bucket;
            return (
              <section key={r.id}>
                <h2>Disposal review</h2>
                <strong>{ref(l)}</strong>
                <p>
                  {summary} · {r.note}
                </p>
                {r.canReview ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const f = new FormData(e.currentTarget);
                      send(
                        l,
                        String(f.get("decision")),
                        String(f.get("note")),
                        { reviewId: r.id },
                        summary,
                      );
                    }}
                  >
                    <label>
                      Decision
                      <select name="decision">
                        <option value="reject">Reject disposal</option>
                        <option value="approve">Approve disposal</option>
                      </select>
                    </label>
                    <label>
                      Decision evidence
                      <input name="note" required maxLength={300} />
                    </label>
                    <button>Record decision</button>
                  </form>
                ) : (
                  <small>Waiting for an independent manager.</small>
                )}
              </section>
            );
          })}
          <section>
            {tracking && (
              <Journey
                batch={tracking}
                org={org}
                request={request}
                close={() => track(undefined)}
              />
            )}
            {trace ? (
              <div className="row">
                <button
                  className="link"
                  type="button"
                  onClick={() => track(trace)}
                >
                  View timeline
                </button>
                <strong>
                  Tracing {trace.sku} · {trace.batch} across assigned sites
                </strong>
                <button className="link" onClick={() => focus(undefined)}>
                  Exit trace
                </button>
              </div>
            ) : (
              <div className="qualityFilters">
                <label>
                  Search batches
                  <input
                    type="search"
                    placeholder="SKU, product or batch"
                    value={query}
                    maxLength={120}
                    onChange={(e) => {
                      search(e.target.value);
                      go(0);
                    }}
                  />
                </label>
                <label>
                  Location
                  <select
                    value={location}
                    onChange={(e) => {
                      site(e.target.value);
                      go(0);
                    }}
                  >
                    <option value="">All assigned sites</option>
                    {(
                      data.locations ?? [
                        ...new Map(lots.map((l) => [l.site, l.location])),
                      ]
                    ).map(([id, name]) => (
                      <option key={id} value={id}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Condition
                  <select
                    value={filter}
                    onChange={(e) => {
                      view(e.target.value);
                      go(0);
                    }}
                  >
                    {[
                      "All batches",
                      "Recalls",
                      "Expiring",
                      "Expired",
                      "Damaged",
                      "Quarantine",
                    ].map((f) => (
                      <option key={f}>{f}</option>
                    ))}
                  </select>
                </label>
              </div>
            )}
            <div ref={top} style={{ scrollMarginTop: 100 }} />
            {loading || query.trim() !== term ? (
              <p role="status">Loading batches…</p>
            ) : (
              <>
                <p>{data.total ?? shown.length} matching lots</p>
                <Pager
                  title="Batch"
                  size={20}
                  total={data.total ?? shown.length}
                  page={activePage}
                  go={trace ? move : go}
                />
                {shown.map((l) => {
                  const inspected = l.passed + l.failed;
                  return (
                    <article
                      className="line"
                      key={l.site + l.id + l.revision + l.recall + version}
                    >
                      <div className="row">
                        <strong>
                          {l.name} · {l.sku}
                        </strong>
                        {!trace && (
                          <button
                            className="link"
                            onClick={() => {
                              move(0);
                              focus(l);
                              top.current?.scrollIntoView();
                            }}
                          >
                            Trace batch
                          </button>
                        )}
                      </div>
                      <div>
                        {l.location} · Batch {l.batch} · {l.unit}
                      </div>
                      {l.recall && (
                        <p className="recall">
                          Critical · Active recall · {l.reason}
                        </p>
                      )}
                      {l.expires && (
                        <p>
                          {(l.days ?? 0) < 0
                            ? "Expired"
                            : soon(l)
                              ? "Expiring soon"
                              : "Expires"}{" "}
                          · {l.expires}
                        </p>
                      )}
                      <dl>
                        {bins.map((k) => (
                          <div key={k}>
                            <dt>{k === "transit" ? "In transit" : k}</dt>
                            <dd>{fmt(l[k])}</dd>
                          </div>
                        ))}
                      </dl>
                      <small>
                        Net sold {fmt(l.sold)} ·{" "}
                        {inspected
                          ? fmt(inspected) +
                            " inspected · " +
                            ((100 * l.failed) / inspected).toFixed(1) +
                            "% failed"
                          : "No inspections recorded"}
                      </small>
                      {!!l.invoices?.length && (
                        <p>
                          Affected invoices{" "}
                          {l.invoices.map((i) => "#" + i).join(", ")}
                        </p>
                      )}
                      {data.writer && (
                        <Controls lot={l} admin={data.admin} send={send} />
                      )}
                    </article>
                  );
                })}
                <Pager
                  title="Batch"
                  size={20}
                  total={data.total ?? shown.length}
                  page={activePage}
                  go={(n) => {
                    (trace ? move : go)(n);
                    top.current?.scrollIntoView();
                  }}
                />
              </>
            )}
          </section>
          <section>
            <details>
              <summary>Recent quality activity · last 50</summary>
              {data.history.map((h, i) => (
                <div className="line" key={i}>
                  <strong>
                    {actions[h.action]} {h.quantity}
                  </strong>
                  <div>
                    {h.location} · {h.sku} · {h.batch} · {h.note}
                  </div>
                  <small>
                    {h.actor} · {new Date(h.at).toLocaleString()}
                  </small>
                </div>
              ))}
            </details>
          </section>
        </fieldset>
      )}
    </div>
  );
}
