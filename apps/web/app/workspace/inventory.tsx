import { useEffect, useRef, useState, type FormEvent } from "react";
import "./inventory.css";
type Site = { id: string; name: string; kind: string };
type Item = {
  id: string;
  sku: string;
  name: string;
  size: string;
  color: string;
  style: string;
  unit: string;
  active: boolean;
  currency: string;
  shelfDays: number | null;
  minimum: number;
  available: number;
  low: boolean;
};
const bins = [
  "available",
  "reserved",
  "quarantine",
  "damaged",
  "expired",
] as const;
type Bucket = (typeof bins)[number];
type Lot = Record<Bucket, number> & {
  id: string;
  batch: string;
  expires: string | null;
  revision: number;
  variantId: string;
  transit: number;
  valueMinor: number | null;
};
type Review = {
  id: string;
  variantId: string;
  lotId: string;
  type: string;
  author: string;
  reason: string;
  bucket: string;
  delta: number;
  canApprove: boolean;
  canReject: boolean;
  stale: boolean;
};
type Snapshot = {
  today: string;
  operating: boolean;
  manager: boolean;
  writer: boolean;
  items: Item[];
  lots: Lot[];
  reviews: Review[];
};
type Entry = {
  id: string;
  at: string;
  sku: string;
  batch: string;
  actor: string;
  event: string;
  quantity: number;
  reason: string;
  source: string;
  destination: string;
};
type Props = {
  initialSite?: string;
  org: string;
  sites: Site[];
  request: (action: string, payload: object) => Promise<unknown>;
  back: () => void;
};
const labels: Record<string, string> = {
  recallOpen: "Batch recalled",
  recallClose: "Recall closed",
  recallHold: "Recall quarantine",
  dispose: "Approved disposal",
  transferReserve: "Transfer reservation",
  transferRelease: "Transfer cancellation",
  dispatch: "Shipment dispatched",
  transferIncoming: "Shipment in transit",
  transferReceipt: "Shipment received",
  opening: "Opening stock",
  sale: "Sale",
  cancel: "Sale reversal",
  return: "Customer return",
  receipt: "Receive stock",
  inspect: "Receive into quarantine",
  incoming: "Record inbound shipment",
  arrive: "Receive from transit",
  issue: "Issue stock",
  reserve: "Reserve",
  release: "Release reservation",
  quarantine: "Quarantine",
  clear: "Release from quarantine",
  damage: "Mark damaged",
  rejectInspection: "Failed inspection",
  minimum: "Set minimum",
  count: "Physical count",
  adjust: "Adjustment",
  approve: "Approved correction",
  reject: "Rejected correction",
  expiry: "Expired",
};
const receipts = ["receipt", "opening", "inspect", "incoming"];
const pretty = (n: number) =>
  n.toLocaleString("en-IN", { maximumFractionDigits: 3 });
const physical = (l: Lot) => bins.reduce((n, b) => n + l[b], 0);
const name = (item: Item) =>
  [item.sku, item.name, item.size, item.color, item.style]
    .filter(Boolean)
    .join(" · ");
const tabs = ["Balances", "Movement history", "Count reviews"] as const;
function Movement({
  item,
  lots,
  today,
  manager,
  post,
  cancel,
}: {
  item: Item;
  lots: Lot[];
  today: string;
  manager: boolean;
  post: (data: object) => void;
  cancel: () => void;
}) {
  const [action, choose] = useState(item.active ? "receipt" : "count");
  const [selected, pick] = useState("");
  const lot = lots.find((l) => l.id === selected) || lots[0];
  const expired = lot?.expires && lot.expires < today;
  const receipt = receipts.includes(action);
  const review = action === "count" || action === "adjust";
  const [bucket, assign] = useState<Bucket>("available");
  const chosen = expired && bucket !== "damaged" ? "expired" : bucket;
  const step = item.unit === "kg" || item.unit === "litre" ? "0.001" : "1";
  function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const base = {
      variantId: item.id,
      action,
      quantity: Number(f.get("quantity")),
      reason: f.get("reason"),
    };
    post({
      ...base,
      ...(receipt
        ? { batch: f.get("batch"), expires: f.get("expires") || null }
        : action === "minimum"
          ? {}
          : { lotId: lot.id }),
      ...(review ? { bucket: chosen, revision: lot.revision } : {}),
    });
  }
  const options = [
    ...(item.active ? receipts : []),
    ...(lots.length
      ? [
          "arrive",
          ...(item.active ? ["issue", "reserve"] : []),
          "release",
          "quarantine",
          "clear",
          "damage",
          "rejectInspection",
          "count",
          "adjust",
        ]
      : []),
    ...(manager ? ["minimum"] : []),
  ];
  return (
    <section className="stockEditor">
      <div className="row">
        <h2>{name(item)}</h2>
        <button className="link" onClick={cancel}>
          Cancel
        </button>
      </div>
      <form onSubmit={send}>
        <label>
          Operation
          <select value={action} onChange={(e) => choose(e.target.value)}>
            {options.map((a) => (
              <option key={a} value={a}>
                {labels[a]}
              </option>
            ))}
          </select>
        </label>
        {receipt ? (
          <>
            <label>
              Batch code
              <input
                name="batch"
                required
                maxLength={64}
                placeholder="e.g. LOT-001"
                list="batches"
              />
            </label>
            <datalist id="batches">
              {lots.map((l) => (
                <option key={l.id} value={l.batch}>
                  {l.expires || "No expiry"}
                </option>
              ))}
            </datalist>
            <label>
              Expiry date {item.shelfDays ? "(required)" : "(optional)"}
              <input name="expires" type="date" required={!!item.shelfDays} />
            </label>
          </>
        ) : (
          action !== "minimum" && (
            <label>
              Batch
              <select value={lot?.id} onChange={(e) => pick(e.target.value)}>
                {lots.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.batch} · {l.expires || "No expiry"}
                  </option>
                ))}
              </select>
            </label>
          )
        )}
        {review && (
          <label>
            Stock condition
            <select
              value={chosen}
              onChange={(e) => assign(e.target.value as Bucket)}
            >
              {bins
                .filter((b) => !expired || b === "expired" || b === "damaged")
                .map((b) => (
                  <option key={b}>{b}</option>
                ))}
            </select>
          </label>
        )}
        <label>
          {action === "adjust"
            ? "Signed difference (+/−)"
            : action === "count"
              ? "Actual count"
              : "Quantity"}{" "}
          · {item.unit}
          <input
            key={action}
            type="number"
            name="quantity"
            min={
              action === "adjust"
                ? -1e9
                : review || action === "minimum"
                  ? 0
                  : step
            }
            step={step}
            required
            max={1e9}
            defaultValue={action === "minimum" ? item.minimum : undefined}
          />
        </label>
        <label>
          Reason or reference
          <input
            required
            name="reason"
            maxLength={200}
            placeholder="Reference or explanation"
          />
        </label>
        {review && (
          <small>
            Recorded {chosen} · {pretty(lot[chosen])}. A different manager must
            approve any variance.
          </small>
        )}
        {receipt && (
          <small>
            Use the same expiry for repeat receipts. Each batch retains its
            initial unit cost.
          </small>
        )}
        {action === "issue" && (
          <small>
            For non-sale withdrawals only. Customer purchases will use billing.
          </small>
        )}
        <button>{review ? "Submit for review" : "Record change"}</button>
      </form>
    </section>
  );
}
export default function Inventory({
  initialSite = "",
  org,
  sites,
  request,
  back,
}: Props) {
  const owned = sites.filter((s) => s.kind !== "retailer");
  const [site, setSite] = useState(
    owned.find((l) => l.id === initialSite)?.id || owned[0]?.id || "",
  );
  const [stock, setStock] = useState<Snapshot>();
  const [log, setLog] = useState<Entry[]>([]);
  const [tab, switchTab] = useState<(typeof tabs)[number]>("Balances");
  const [search, find] = useState(""),
    [low, filter] = useState(false);
  const [editor, edit] = useState(""),
    [sku, focusSku] = useState("");
  const [page, go] = useState(0),
    [revision, reload] = useState(0);
  const [notice, tell] = useState(""),
    [busy, wait] = useState(false);
  const retry = useRef({ payload: "", id: "" });
  const posting = useRef(false);
  useEffect(() => {
    if (!site) return;
    let active = true;
    const scope = { organizationId: org, locationId: site };
    async function read() {
      const result = (await request("inventory", scope)) as Snapshot;
      const entries =
        tab === "Movement history"
          ? ((await request("stockHistory", {
              ...scope,
              page,
              variantId: sku || undefined,
            })) as Entry[])
          : [];
      if (active) {
        setStock(result);
        setLog(entries);
      }
    }
    read().catch((e) => {
      if (active) {
        setStock(undefined);
        tell(e.message);
      }
    });
    return () => {
      active = false;
    };
  }, [org, site, tab, revision, request, sku, page]);
  const scope = { organizationId: org, locationId: site };
  async function post(input: object) {
    if (posting.current) return;
    posting.current = true;
    wait(true);
    tell("");
    const key = JSON.stringify({ ...scope, ...input });
    if (retry.current.payload !== key)
      retry.current = { payload: key, id: crypto.randomUUID() };
    try {
      await request("stockMove", {
        ...scope,
        ...input,
        requestId: retry.current.id,
      });
      retry.current = { payload: "", id: "" };
      edit("");
      setStock(undefined);
      reload((v) => v + 1);
      tell("Recorded successfully.");
    } catch (e) {
      tell((e as Error).message);
    } finally {
      posting.current = false;
      wait(false);
    }
  }
  async function reconcile() {
    wait(true);
    try {
      const result = (await request("stockCheck", scope)) as {
        lots: number;
        mismatches: number;
      };
      tell(
        "Checked " +
          result.lots +
          " batches against the ledger. " +
          result.mismatches +
          " balance discrepancies.",
      );
    } catch (e) {
      tell((e as Error).message);
    } finally {
      wait(false);
    }
  }
  const current = stock?.items.find((i) => i.id === editor);
  const batches = (id: string) =>
    stock?.lots.filter((l) => l.variantId === id) || [];
  const items =
    stock?.items.filter(
      (i) =>
        (!low || i.low) &&
        name(i).toLowerCase().includes(search.trim().toLowerCase()),
    ) || [];
  const values = new Map<string, number>();
  const byId = new Map(stock?.items.map((i) => [i.id, i]));
  for (const l of stock?.lots || []) {
    const code = byId.get(l.variantId)?.currency;
    if (code && l.valueMinor !== null)
      values.set(code, (values.get(code) || 0) + l.valueMinor);
  }
  return (
    <fieldset className="network inventory" disabled={busy}>
      <div className="row">
        <button className="link" onClick={back}>
          ← Workspace
        </button>
        {owned.length > 0 && (
          <select
            aria-label="Inventory location"
            value={site}
            onChange={(e) => {
              setSite(e.target.value);
              setStock(undefined);
              edit("");
              focusSku("");
              go(0);
              find("");
              filter(false);
              tell("");
              switchTab("Balances");
            }}
          >
            {owned.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} · {s.kind.replaceAll("_", " ")}
              </option>
            ))}
          </select>
        )}
        {site && (
          <button
            className="link"
            onClick={() => {
              tell("");
              edit("");
              reload((n) => n + 1);
            }}
          >
            Refresh
          </button>
        )}
      </div>
      {notice && (
        <div role="status" className="notice">
          {notice}
        </div>
      )}
      {!site ? (
        <section>
          <h2>No company locations</h2>
          <p>
            Add an owned location in Manage network or ask for an assignment.
            External retailers are excluded.
          </p>
        </section>
      ) : !stock ? (
        !notice && <p>Loading inventory…</p>
      ) : (
        <>
          <div className="networkSummary">
            {[
              ["SKUs", stock.items.length],
              [
                "Low or empty",
                stock.items.filter((i) => i.low && i.active).length,
              ],
              ["Batches", stock.lots.length],
              [
                "In-transit batches",
                stock.lots.filter((l) => l.transit > 0).length,
              ],
            ].map(([title, n]) => (
              <div key={title}>
                <span>{title}</span>
                <strong>{n}</strong>
              </div>
            ))}
          </div>
          <div className="row">
            {stock.manager && (
              <strong>
                On-hand value ·{" "}
                {[...values]
                  .map(([currency, value]) =>
                    new Intl.NumberFormat(
                      currency === "INR" ? "en-IN" : "en-US",
                      { style: "currency", currency },
                    ).format(value / 100),
                  )
                  .join(" + ") || "—"}
              </strong>
            )}
            <small>Local date · {stock.today}</small>
          </div>
          {!stock.operating && (
            <p>Stock changes are paused at this location.</p>
          )}
          <nav aria-label="Inventory sections">
            {tabs
              .filter((t) => t !== tabs[2] || stock.writer)
              .map((t) => (
                <button
                  key={t}
                  aria-pressed={tab === t}
                  onClick={() => {
                    switchTab(t);
                    go(0);
                    edit("");
                    tell("");
                    setLog([]);
                  }}
                >
                  {t}
                  {t === tabs[2] ? " (" + stock.reviews.length + ")" : ""}
                </button>
              ))}
            {stock.manager && (
              <button className="link" onClick={reconcile}>
                Check ledger
              </button>
            )}
          </nav>
          {tab === "Balances" && current && stock.operating && stock.writer && (
            <Movement
              key={editor}
              item={current}
              lots={batches(editor)}
              today={stock.today}
              manager={stock.manager}
              post={post}
              cancel={() => edit("")}
            />
          )}
          {tab === "Balances" && (
            <section>
              <div className="row">
                <h2>Inventory balances</h2>
                <button className="link" onClick={() => filter(!low)}>
                  {low ? "Show all" : "Low stock only"}
                </button>
              </div>
              <input
                type="search"
                aria-label="Find SKU"
                value={search}
                placeholder="Search product, SKU, size, color or style"
                onChange={(e) => find(e.target.value)}
              />
              {!items.length && (
                <p>
                  {stock.items.length
                    ? "No matching products."
                    : "Add a product in Product catalog first."}
                </p>
              )}
              {items.map((i) => {
                const rows = batches(i.id);
                return (
                  <article className="line" key={i.id}>
                    <div className="row">
                      <strong>{name(i)}</strong>
                      <span
                        className={
                          "badge " + (!i.low && i.active ? "operating" : "")
                        }
                      >
                        {!i.active
                          ? "Discontinued"
                          : i.low
                            ? "Low stock"
                            : "In stock"}
                      </span>
                      {stock.writer && stock.operating && (
                        <button
                          className="link"
                          onClick={() => {
                            edit(i.id);
                            tell("");
                            window.scrollTo({ top: 0, behavior: "smooth" });
                          }}
                        >
                          Manage stock
                        </button>
                      )}
                    </div>
                    <p>
                      {pretty(i.available)} available ·{" "}
                      {pretty(rows.reduce((s, l) => s + physical(l), 0))} on
                      hand · Minimum {pretty(i.minimum)} ({i.unit})
                    </p>
                    {rows.map((l) => (
                      <div key={l.id} className="stockLot">
                        <div>
                          <strong>{l.batch}</strong>
                          <small>
                            {l.expires ? "Expires " + l.expires : "No expiry"}
                          </small>
                        </div>
                        {[...bins, "transit" as const].map((b) => (
                          <div key={b}>
                            <small>{b}</small>
                            {pretty(l[b])}
                          </div>
                        ))}
                      </div>
                    ))}
                  </article>
                );
              })}
            </section>
          )}
          {tab === "Movement history" && (
            <section>
              <div className="row">
                <h2>Movement history</h2>
                <select
                  aria-label="Filter by SKU"
                  value={sku}
                  onChange={(e) => {
                    focusSku(e.target.value);
                    setLog([]);
                    go(0);
                  }}
                >
                  <option value="">All variants</option>
                  {stock.items.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.sku}
                    </option>
                  ))}
                </select>
              </div>
              {!log.length && <p>No movements on this page.</p>}
              {log.map((e) => (
                <div className="line" key={e.id}>
                  <div className="row">
                    <strong>
                      {e.sku} · {e.batch} · {labels[e.event] || e.event}
                    </strong>
                    <span>
                      {e.source || "—"} → {e.destination || "—"} ·{" "}
                      {pretty(e.quantity)}
                    </span>
                  </div>
                  <small>
                    {e.reason} · {e.actor} · {new Date(e.at).toLocaleString()}
                  </small>
                </div>
              ))}
              <div className="row">
                <button disabled={!page} onClick={() => go(page - 1)}>
                  Previous
                </button>
                Page {page + 1}
                <button disabled={log.length < 25} onClick={() => go(page + 1)}>
                  Next
                </button>
              </div>
            </section>
          )}
          {tab === "Count reviews" && (
            <section>
              <h2>Pending counts and adjustments</h2>
              {!stock.reviews.length && <p>No pending corrections.</p>}
              {stock.reviews.map((r) => (
                <div className="line" key={r.id}>
                  <strong>
                    {byId.get(r.variantId)?.sku} ·{" "}
                    {stock.lots.find((l) => l.id === r.lotId)?.batch} ·{" "}
                    {labels[r.type]} · {r.bucket} · {r.delta > 0 ? "+" : ""}
                    {pretty(r.delta)}
                  </strong>
                  <p>
                    {r.author} · {r.reason}
                    {r.stale ? " · Stock changed. Reject and recount." : ""}
                  </p>
                  {stock.operating && r.canReject && (
                    <div className="row">
                      {(["approve", "reject"] as const).map((action) => (
                        <button
                          key={action}
                          disabled={action === "approve" && !r.canApprove}
                          onClick={() =>
                            post({
                              variantId: r.variantId,
                              reviewId: r.id,
                              quantity: 0,
                              action,
                              reason: action + " " + r.type + " " + r.id,
                            })
                          }
                        >
                          {action === "approve" ? "Approve" : "Reject"}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </section>
          )}
        </>
      )}
    </fieldset>
  );
}
