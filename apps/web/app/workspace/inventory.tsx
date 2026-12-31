import { Journey, type Batch } from "./journey";
import { Pages, useView } from "./lists";
import {
  useMemo,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type FormEvent,
} from "react";
import { useStockRevision } from "./live-stock";
import "./inventory.css";
type Site = { id: string; name: string; kind: string };
type Item = {
  physical?: number;
  batches?: number;
  inbound?: number;
  valuation?: number | null;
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
  batch?: string;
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
  lots?: Lot[];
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
  role: string;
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
function BatchDetails({
  org,
  site,
  item,
  request,
  initial,
  children,
}: {
  org: string;
  site: string;
  item: Item;
  request: Props["request"];
  initial?: Lot[];
  children: (rows: Lot[]) => ReactNode;
}) {
  const [rows, set] = useState(initial),
    [failed, fail] = useState(false),
    [rev, retry] = useState(0);
  useEffect(() => {
    if (rows) return;
    let active = true;
    request("inventoryLots", {
      organizationId: org,
      locationId: site,
      variantId: item.id,
    })
      .then((data) => {
        if (active) set((data as { lots: Lot[] }).lots);
      })
      .catch(() => {
        if (active) fail(true);
      });
    return () => {
      active = false;
    };
  }, [org, site, item.id, request, rev, rows]);
  return rows ? (
    children(rows)
  ) : failed ? (
    <button
      type="button"
      onClick={() => {
        fail(false);
        retry(rev + 1);
      }}
    >
      Retry batches
    </button>
  ) : (
    <p role="status">Loading batches…</p>
  );
}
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
  role,
  initialSite = "",
  org,
  sites,
  request,
  back,
}: Props) {
  const live = useStockRevision();
  const canTrace = [
    "owner",
    "admin",
    "regional_manager",
    "branch_manager",
    "warehouse_manager",
    "inventory_staff",
    "analyst",
  ].includes(role);
  const [tracking, track] = useState<Batch>();
  const owned = sites.filter((s) => s.kind !== "retailer");
  const [chosen, setSite] = useView(
    initialSite ? "" : "inventory.site",
    owned.find((l) => l.id === initialSite)?.id || owned[0]?.id || "",
  );
  const site = owned.some((l) => l.id === chosen) ? chosen : owned[0]?.id || "";
  const [stock, setStock] = useState<Snapshot>();
  const [log, setLog] = useState<Entry[]>([]);
  const [tab, switchTab] = useState<(typeof tabs)[number]>("Balances");
  const [search, find] = useView(initialSite ? "" : "inventory.search", ""),
    [low, filter] = useView(initialSite ? "" : "inventory.low", false);
  const [expanded, expand] = useState("");
  const [editor, edit] = useState(""),
    [sku, focusSku] = useState("");
  const [page, go] = useState(0),
    [revision, reload] = useState(0);
  const [notice, tell] = useState(""),
    [busy, wait] = useState(false);
  const retry = useRef({ payload: "", id: "" });
  const posting = useRef(false);
  const [logPending, pending] = useState(false);
  useEffect(() => {
    if (!site) return;
    let active = true;
    request("inventory", {
      compact: true,
      organizationId: org,
      locationId: site,
    })
      .then((data) => {
        if (active) setStock(data as Snapshot);
      })
      .catch((e) => {
        if (active) {
          setStock(undefined);
          tell(e.message);
        }
      });
    return () => {
      active = false;
    };
  }, [live, org, site, revision, request]);
  useEffect(() => {
    if (!site || tab !== "Movement history") return;
    let active = true;
    pending(true);
    setLog([]);
    request("stockHistory", {
      organizationId: org,
      locationId: site,
      page,
      variantId: sku || undefined,
    })
      .then((data) => {
        if (!active) return;
        const entries = data as Entry[];
        if (!entries.length && page) {
          go(page - 1);
          return;
        }
        setLog(entries);
      })
      .catch((e) => {
        if (active) tell(e.message);
      })
      .finally(() => {
        if (active) pending(false);
      });
    return () => {
      active = false;
    };
  }, [live, org, site, revision, request, sku, tab, page]);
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
  const { grouped, values, byId } = useMemo(() => {
    const grouped = new Map<string, Lot[]>();
    const values = new Map<string, number>();
    const byId = new Map(stock?.items.map((i) => [i.id, i]));
    for (const lot of stock?.lots ?? []) {
      const rows = grouped.get(lot.variantId) ?? [];
      rows.push(lot);
      grouped.set(lot.variantId, rows);
      const code = byId.get(lot.variantId)?.currency;
      if (code && lot.valueMinor !== null)
        values.set(code, (values.get(code) ?? 0) + lot.valueMinor);
    }
    if (!stock?.lots)
      for (const item of stock?.items ?? [])
        if (item.valuation != null)
          values.set(
            item.currency,
            (values.get(item.currency) ?? 0) + item.valuation,
          );
    return { grouped, values, byId };
  }, [stock]);
  const batches = (id: string) => grouped.get(id) ?? [];
  const term = search.trim().toLowerCase();
  const items =
    stock?.items.filter(
      (i) => (!low || i.low) && name(i).toLowerCase().includes(term),
    ) ?? [];
  return (
    <fieldset className="network inventory" disabled={busy}>
      {canTrace && tracking && (
        <Journey
          batch={tracking}
          org={org}
          request={request}
          close={() => track(undefined)}
        />
      )}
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
              [
                "Batches",
                stock.lots?.length ??
                  stock.items.reduce((n, i) => n + (i.batches ?? 0), 0),
              ],
              [
                "In-transit batches",
                stock.lots?.filter((l) => l.transit > 0).length ??
                  stock.items.reduce((n, i) => n + (i.inbound ?? 0), 0),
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
            <BatchDetails
              key={site + editor + revision}
              org={org}
              site={site}
              request={request}
              item={current}
              initial={stock.lots ? batches(editor) : undefined}
            >
              {(loaded) => (
                <Movement
                  key={editor}
                  item={current}
                  lots={loaded}
                  today={stock.today}
                  manager={stock.manager}
                  post={post}
                  cancel={() => edit("")}
                />
              )}
            </BatchDetails>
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
              <Pages key={site + term + low} rows={items} size={10} title="SKU">
                {(i) => {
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
                        {pretty(
                          i.physical ??
                            rows.reduce((s, l) => s + physical(l), 0),
                        )}{" "}
                        on hand · Minimum {pretty(i.minimum)} ({i.unit})
                      </p>
                      <button
                        className="link"
                        type="button"
                        aria-expanded={expanded === i.id}
                        onClick={() => expand(expanded === i.id ? "" : i.id)}
                      >
                        {expanded === i.id ? "Hide" : "View"} batches (
                        {i.batches ?? rows.length})
                      </button>
                      {expanded === i.id && (
                        <BatchDetails
                          key={site + i.id + revision + ":" + live}
                          org={org}
                          site={site}
                          request={request}
                          item={i}
                          initial={stock.lots ? rows : undefined}
                        >
                          {(loaded) => (
                            <Pages
                              rows={loaded}
                              size={5}
                              title={i.sku + " batches"}
                            >
                              {(l) => (
                                <div key={l.id} className="stockLot">
                                  <div>
                                    <strong>{l.batch}</strong>
                                    {canTrace && (
                                      <button
                                        type="button"
                                        className="link"
                                        onClick={() =>
                                          track({
                                            sku: i.sku,
                                            variant: i.id,
                                            unit: i.unit,
                                            batch: l.batch,
                                          })
                                        }
                                      >
                                        View timeline
                                      </button>
                                    )}
                                    <small>
                                      {l.expires
                                        ? "Expires " + l.expires
                                        : "No expiry"}
                                    </small>
                                  </div>
                                  {[...bins, "transit" as const].map((b) => (
                                    <div key={b}>
                                      <small>{b}</small>
                                      {pretty(l[b])}
                                    </div>
                                  ))}
                                </div>
                              )}
                            </Pages>
                          )}
                        </BatchDetails>
                      )}
                    </article>
                  );
                }}
              </Pages>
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
              {logPending ? (
                <p role="status">Loading movements…</p>
              ) : (
                !log.length && <p>No movements on this page.</p>
              )}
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
                <button
                  disabled={!page || logPending}
                  onClick={() => go(page - 1)}
                >
                  Previous
                </button>
                Page {page + 1}
                <button
                  disabled={logPending || log.length < 25}
                  onClick={() => go(page + 1)}
                >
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
                    {r.batch ??
                      stock.lots?.find((l) => l.id === r.lotId)?.batch}{" "}
                    · {labels[r.type]} · {r.bucket} · {r.delta > 0 ? "+" : ""}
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
