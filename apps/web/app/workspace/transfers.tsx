"use client";
import { Pages, useView } from "./lists";
import { useEffect, useState, useRef, type FormEvent } from "react";
import { useStockRevision } from "./live-stock";
import "./transfers.css";
export type Draft = {
  sourceId?: string;
  destinationId?: string;
  variantId?: string;
  quantity?: number;
  note?: string;
};
type Batch = {
  id: string;
  batch: string;
  expires: string | null;
  quantity: number;
  accepted: number;
  held: number;
  disputed: number;
};
type Order = {
  id: string;
  state: string;
  sku: string;
  unit: string;
  source: string;
  destination: string;
  quantity: number;
  revision: number;
  created: string;
  eta: string | null;
  mine: boolean;
  review: boolean;
  send: boolean;
  receive: boolean;
  cancel: boolean;
  lots: Batch[];
  history: {
    action: string;
    at: string;
    note: string;
    accepted?: number;
    held?: number;
    disputed?: number;
  }[];
};
type Board = {
  routes: {
    sourceId: string;
    destinationId: string;
    source: string;
    destination: string;
    hours: number;
  }[];
  items: { id: string; sku: string; name: string; unit: string }[];
  orders: Order[];
};
const step = (unit?: string) => (unit === "kg" || unit === "litre" ? 0.001 : 1);
const fmt = (s: string) => new Date(s).toLocaleString();
const left = (b: Batch) =>
  Number((b.quantity - b.accepted - b.held).toFixed(3));
export default function Transfers({
  org,
  draft,
  request,
  back,
}: {
  org: string;
  draft: Draft;
  request: (action: string, data: object) => Promise<unknown>;
  back: () => void;
}) {
  const live = useStockRevision();
  const [board, save] = useState<Board>();
  const [version, reload] = useState(0);
  const [busy, wait] = useState(false);
  const [message, tell] = useState("");
  const [error, fail] = useState("");
  const [route, choose] = useState(
    draft.sourceId ? draft.sourceId + "/" + draft.destinationId : "",
  );
  const [variantId, select] = useState(draft.variantId || "");
  const [filter, view] = useView(
    draft.variantId ? "" : "transfers.filter",
    "Active",
  );
  const last = useRef({ key: "", id: "" });
  const running = useRef(false);
  const notice = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let active = true;
    request("transfers", { organizationId: org })
      .then((result) => {
        if (active) save(result as Board);
      })
      .catch((e) => {
        if (active) fail(e.message);
      })
      .finally(() => {
        if (active && !running.current) wait(false);
      });
    return () => {
      active = false;
    };
  }, [live, org, request, version]);
  const routes = board?.routes || [];
  const selected = routes.find(
    (r) => r.sourceId + "/" + r.destinationId === route,
  );
  const product = board?.items.find((i) => i.id === variantId);
  const orders =
    board?.orders.filter(
      (o) =>
        ["rejected", "cancelled", "received"].includes(o.state) ===
        (filter === "History"),
    ) || [];
  function refresh() {
    wait(true);
    fail("");
    reload((n) => n + 1);
  }
  async function send(
    action: string,
    details: object,
    summary: string,
    form?: HTMLFormElement,
  ) {
    if (
      running.current ||
      !confirm(action.toUpperCase() + " · " + summary + "?")
    )
      return;
    const payload = { organizationId: org, action, note: "", ...details };
    const key = JSON.stringify(payload);
    if (key !== last.current.key)
      last.current = { key, id: crypto.randomUUID() };
    running.current = true;
    wait(true);
    fail("");
    tell("");
    try {
      const result = (await request("transferUpdate", {
        ...payload,
        requestId: last.current.id,
      })) as { id: string };
      last.current = { key: "", id: "" };
      tell("Transfer " + result.id.slice(0, 8) + " updated · " + action);
      if (action === "request") {
        form?.reset();
        choose("");
        select("");
        view("Active");
      }
      refresh();
    } catch (e) {
      fail((e as Error).message);
      wait(false);
    } finally {
      running.current = false;
      notice.current?.scrollIntoView({ block: "center" });
    }
  }
  function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!selected || !product) return;
    const f = new FormData(e.currentTarget);
    const quantity = Number(f.get("quantity"));
    void send(
      "request",
      {
        sourceId: selected.sourceId,
        destinationId: selected.destinationId,
        variantId,
        quantity,
        note: f.get("note"),
      },
      quantity +
        " " +
        product.sku +
        " · " +
        selected.source +
        " → " +
        selected.destination,
      e.currentTarget,
    );
  }
  return (
    <div className="ship">
      <div className="row">
        <button className="link" onClick={back}>
          ← Workspace
        </button>
        <button className="link" disabled={busy} onClick={refresh}>
          Refresh
        </button>
      </div>
      <h2>Stock transfers</h2>
      <p>
        Each request covers one variant. A different administrator or authorized
        regional manager must approve. Cross-region approvals require an owner
        or administrator.
      </p>
      <div ref={notice}>
        {error && <p role="alert">{error}</p>}
        {message && <p role="status">{message}</p>}
      </div>
      {!board ? (
        !error && <p>Loading shipments…</p>
      ) : (
        <fieldset disabled={busy}>
          <section>
            <h2>Request stock</h2>
            {!routes.length || !board.items.length ? (
              <p>
                Requests need an operating inbound route to an assigned site and
                an active product.
              </p>
            ) : (
              <form onSubmit={create} className="shipForm">
                <label>
                  Supply route
                  <select
                    required
                    value={route}
                    onChange={(e) => choose(e.target.value)}
                  >
                    <option value="">Choose source → destination</option>
                    {routes.map((r) => (
                      <option
                        key={r.sourceId + "/" + r.destinationId}
                        value={r.sourceId + "/" + r.destinationId}
                      >
                        {r.source} → {r.destination} · {r.hours} h
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Variant
                  <select
                    required
                    value={variantId}
                    onChange={(e) => select(e.target.value)}
                  >
                    <option value="">Choose a variant</option>
                    {board.items.map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.sku} · {i.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Quantity {product?.unit}
                  <input
                    name="quantity"
                    type="number"
                    min={step(product?.unit)}
                    step={step(product?.unit)}
                    max="1000000"
                    required
                    defaultValue={draft.quantity}
                  />
                </label>
                <label>
                  Request note
                  <input
                    defaultValue={draft.note}
                    name="note"
                    maxLength={300}
                  />
                </label>
                <button disabled={!selected || !product}>Submit request</button>
              </form>
            )}
          </section>
          <div className="row">
            {["Active", "History"].map((f) => (
              <button
                key={f}
                aria-pressed={filter === f}
                onClick={() => view(f)}
              >
                {f}
              </button>
            ))}
          </div>
          {!orders.length && <p>No transfers in this view.</p>}
          <Pages key={filter} title="Transfers" size={12} rows={orders}>
            {(o) => {
              const pending = o.state === "requested",
                approved = o.state === "approved",
                moving = ["partial", "shipped"].includes(o.state);
              const meta = { transferId: o.id, revision: o.revision };
              const summary =
                o.quantity +
                " " +
                o.sku +
                " · " +
                o.source +
                " → " +
                o.destination;
              const act = (action: string) => void send(action, meta, summary);
              return (
                <section key={o.id + "-" + o.revision}>
                  <div className="row">
                    <strong>
                      {o.source} → {o.destination}
                    </strong>
                    <b>{o.state}</b>
                  </div>
                  <h2>
                    {o.sku} · {o.quantity} {o.unit}
                  </h2>
                  <small>
                    #{o.id.slice(0, 8)} · {fmt(o.created)}{" "}
                    {o.mine && " · Your request"}
                  </small>
                  {o.eta && (approved || moving) && (
                    <p>Estimated arrival {fmt(o.eta)}</p>
                  )}
                  {pending && o.mine && <p>Waiting for a second approver.</p>}
                  <div className="row">
                    {pending && o.review && (
                      <>
                        <button onClick={() => act("approve")}>
                          Approve and reserve
                        </button>
                        <button className="link" onClick={() => act("reject")}>
                          Reject
                        </button>
                      </>
                    )}
                    {approved && o.send && (
                      <button onClick={() => act("dispatch")}>
                        Confirm dispatch
                      </button>
                    )}
                    {(pending || approved) && o.cancel && (
                      <button className="link" onClick={() => act("cancel")}>
                        Cancel transfer
                      </button>
                    )}
                  </div>
                  {o.lots.map((b) => (
                    <article key={b.id} className="line">
                      <strong>
                        Batch {b.batch} · {b.quantity} {o.unit}
                      </strong>
                      {b.expires && <small> · Expires {b.expires}</small>}
                      {(moving || o.state === "received") && (
                        <p>
                          Accepted {b.accepted} · Held {b.held} · Outstanding{" "}
                          {left(b)} · Disputed {b.disputed}
                        </p>
                      )}
                      {moving && o.receive && left(b) > 0 && (
                        <>
                          <small>
                            Enter newly received quantities and the total still
                            disputed after this delivery. Missing units remain
                            in transit. Expired deliveries go to expired stock.
                          </small>
                          <form
                            className="shipForm"
                            onSubmit={(e) => {
                              e.preventDefault();
                              const f = new FormData(e.currentTarget);
                              const accepted = Number(f.get("accepted")),
                                held = Number(f.get("held")),
                                disputed = Number(f.get("disputed")),
                                note = String(f.get("note")).trim();
                              if (
                                Math.round(
                                  (accepted + held + disputed) * 1000,
                                ) > Math.round(left(b) * 1000) ||
                                accepted + held + disputed === 0 ||
                                ((held || disputed) && !note)
                              ) {
                                fail(
                                  "Check outstanding quantity. Add a note for quarantined or disputed units.",
                                );
                                notice.current?.scrollIntoView();
                                return;
                              }
                              void send(
                                "receive",
                                {
                                  ...meta,
                                  lotId: b.id,
                                  accepted,
                                  held,
                                  disputed,
                                  note,
                                },
                                o.sku +
                                  " · " +
                                  b.batch +
                                  " at " +
                                  o.destination +
                                  " · Accept " +
                                  accepted +
                                  " · Hold " +
                                  held +
                                  " · Dispute " +
                                  disputed,
                              );
                            }}
                          >
                            {["accepted", "held", "disputed"].map((k) => (
                              <label key={k}>
                                {k === "held"
                                  ? "Quarantine"
                                  : k === "accepted"
                                    ? "Accept"
                                    : "Still disputed"}
                                <input
                                  name={k}
                                  type="number"
                                  step={step(o.unit)}
                                  required
                                  min="0"
                                  max={left(b)}
                                  defaultValue={
                                    k === "disputed" ? b.disputed : 0
                                  }
                                />
                              </label>
                            ))}
                            <label>
                              Receipt note
                              <input name="note" maxLength={300} />
                            </label>
                            <button>Record delivery</button>
                          </form>
                        </>
                      )}
                    </article>
                  ))}
                  <details>
                    <summary>Activity · {o.history.length}</summary>
                    {o.history.map((h, i) => (
                      <div key={i} className="line">
                        {fmt(h.at)} · {h.action}{" "}
                        {h.action === "receive" &&
                          " · Accepted " +
                            h.accepted +
                            " · Held " +
                            h.held +
                            " · Disputed " +
                            h.disputed}
                        <div>{h.note}</div>
                      </div>
                    ))}
                  </details>
                </section>
              );
            }}
          </Pages>
        </fieldset>
      )}
    </div>
  );
}
