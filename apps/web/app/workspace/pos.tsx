"use client";
import { Pager, Stream, useView } from "./lists";
import { useQueue } from "./offline";
import {
  useMemo,
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { useStockRevision } from "./live-stock";
import {
  fractional,
  rounded,
  match,
  money,
  totals,
  type History,
  type Item,
  type Receipt,
  type Register,
  type CartLine,
} from "./pos-data";
import { Invoice, Label, Scanner } from "./pos-tools";
import "./pos.css";

type Props = {
  role: string;
  operator: string;
  org: string;
  sites: { id: string; name: string; kind: string }[];
  back: () => void;
  request: (
    action: string,
    payload: object,
    operator?: string,
  ) => Promise<unknown>;
};
type ReturnInfo = {
  originalId: string;
  returnVariant: string;
  returnQuantity: number;
  reason: string;
};
const pages = ["Register", "Receipts", "Return requests"] as const;
function Counter({
  role,
  operator,
  org,
  site,
  request,
}: {
  org: string;
  site: string;
  role: string;
  operator: string;
  request: Props["request"];
}) {
  const [tab, show] = useState<(typeof pages)[number]>("Register");
  const live = useStockRevision();
  const [snapshot, setRegister] = useState<Register>();
  const [history, setHistory] = useState<History>();
  const [day, date] = useState("");
  const [page, go] = useState(0);
  const [revision, reload] = useState(0);
  const [message, tell] = useState("");
  const [busy, wait] = useState(false);
  const [camera, scan] = useState(false);
  const [captured, setCaptured] = useState("");
  const [method, setMethod] = useState("cash"),
    [cash, setCash] = useState(""),
    [mode, setMode] = useState("split");
  const cameraAccess =
    (role === "owner" || role === "cashier") &&
    snapshot?.cameraAllowed === true;
  const scanner = useRef<HTMLDivElement>(null);
  function openScanner() {
    printLabel(undefined);
    tell("");
    scan(true);
    requestAnimationFrame(() =>
      scanner.current?.scrollIntoView({ block: "center" }),
    );
  }
  function changeRate(id: string, key: "taxBps" | "discountBps", rate: string) {
    update((lines) =>
      lines.map((l) =>
        l.id === id
          ? {
              ...l,
              [key]:
                rate === ""
                  ? undefined
                  : Math.round(
                      Math.max(0, Math.min(100, Number(rate) || 0)) * 100,
                    ),
            }
          : l,
      ),
    );
  }
  const [label, printLabel] = useState<Item>();
  const [query, search] = useState("");
  const [cart, update] = useState<CartLine[]>([]);
  const cameraBill = !!captured && cart.length > 0;
  const [discount, reduce] = useState("0"),
    [tax, levy] = useState("0");
  const [bill, view] = useState<Receipt>();
  const [exchange, credit] = useState<
    ReturnInfo & { amount: number; currency: string; invoice: number }
  >();
  const [returnId, choose] = useState("");
  const [qty, change] = useState("1");
  const [reason, explain] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const running = useRef(false);
  const last = useRef({ payload: "", id: "" });
  const scope = { organizationId: org, locationId: site };
  const amount = (n: number) =>
    money(n, cart[0]?.currency || exchange?.currency || "INR");
  const discountBps = Math.max(
      0,
      Math.min(10000, Math.round(Number(discount) * 100) || 0),
    ),
    taxBps = Math.max(0, Math.min(10000, Math.round(Number(tax) * 100) || 0));
  const sums = totals(cart, discountBps, taxBps);
  useEffect(() => {
    let active = true;
    request("posRegister", { organizationId: org, locationId: site })
      .then((data) => {
        if (active) {
          const latest = data as Register;
          setRegister(latest);
          if (!latest.cameraAllowed || !latest.operating) scan(false);
        }
      })
      .catch((e) => {
        if (active) tell(e.message);
      });
    return () => {
      active = false;
    };
  }, [live, org, site, tab, revision, request]);
  const historyDate = day || snapshot?.date;
  const [historyError, historyFailed] = useState(false);
  useEffect(() => {
    if (tab !== "Receipts" || !historyDate) return;
    let active = true;
    historyFailed(false);
    setHistory(undefined);
    request("posHistory", {
      organizationId: org,
      locationId: site,
      date: historyDate,
      page,
    })
      .then((data) => {
        if (!active) return;
        const result = data as History;
        if (page > 0 && page * 20 >= result.count) {
          go(Math.max(0, Math.ceil(result.count / 20) - 1));
          return;
        }
        setHistory(result);
      })
      .catch((e) => {
        if (active) {
          historyFailed(true);
          tell(e.message);
        }
      });
    return () => {
      active = false;
    };
  }, [live, org, site, tab, historyDate, page, revision, request]);
  const refresh = useCallback(() => {
    setHistory(undefined);
    reload((v) => v + 1);
  }, []);
  const queue = useQueue(org, site, operator, request, !!snapshot, refresh);
  const register = useMemo(() => {
    if (!snapshot) return undefined;
    const held = new Map<string, number>();
    for (const entry of queue.entries)
      for (const line of entry.payload.items)
        held.set(line.id, (held.get(line.id) ?? 0) + line.quantity);
    if (!held.size) return snapshot;
    return {
      ...snapshot,
      items: snapshot.items.map((item) => ({
        ...item,
        available: Math.max(
          0,
          Number((item.available - (held.get(item.id) ?? 0)).toFixed(3)),
        ),
      })),
    };
  }, [snapshot, queue.entries]);
  const ready = !!register?.operating;
  useEffect(() => {
    if (
      ready &&
      tab === "Register" &&
      window.matchMedia("(pointer: fine)").matches
    )
      input.current?.focus({ preventScroll: true });
  }, [ready, tab]);

  function clear() {
    update([]);
    setCaptured("");
    setCash("");
    setMethod("cash");
    setMode("split");
    scan(false);
    reduce("0");
    levy("0");
    credit(undefined);
  }
  function navigate(next: (typeof pages)[number]) {
    show(next);
    view(undefined);
    choose("");
    explain("");
    change("1");
    scan(false);
    printLabel(undefined);
    tell("");
    go(0);
    setHistory(undefined);
  }
  function add(item: Item, scanned = false, fromCamera = false) {
    if (!register?.operating) return tell("Sales are paused at this outlet.");
    if (item.available <= 0)
      return tell(
        "No sellable stock at this outlet. Check Inventory or switch outlets.",
      );
    if (
      (cart[0]?.currency || exchange?.currency || item.currency) !==
      item.currency
    )
      return tell("Use one currency per bill.");
    const existing = cart.find((l) => l.id === item.id);
    const quantity = Number(
      Math.min((existing?.quantity || 0) + 1, item.available).toFixed(3),
    );
    if (
      !quantity ||
      quantity <= (existing?.quantity || 0) ||
      quantity > item.available ||
      quantity > 10000
    )
      return tell("Insufficient stock or quantity limit reached.");
    if (!existing && cart.length >= 40)
      return tell("Maximum 40 distinct variants per invoice.");
    update(
      existing
        ? cart.map((l) => (l.id === item.id ? { ...l, quantity } : l))
        : [
            ...cart,
            {
              id: item.id,
              price: item.price,
              currency: item.currency,
              quantity,
            },
          ],
    );
    tell("");
    if (scanned) search("");
    if (fromCamera) {
      setCaptured(
        item.name +
          " · " +
          quantity +
          " " +
          item.unit +
          " · " +
          money(item.price, item.currency) +
          " each",
      );
      return;
    }
    if (scanned || window.matchMedia("(pointer: fine)").matches) {
      input.current?.focus({ preventScroll: true });
      input.current?.select();
    }
  }
  function lookup(value: string, allowName = false) {
    scan(false);
    try {
      add(match(register?.items || [], value, allowName), true);
    } catch (e) {
      tell((e as Error).message);
    }
  }
  async function commit(command: object) {
    if (running.current) return;
    running.current = true;
    wait(true);
    tell("");
    const payload = { ...scope, ...command };
    const signature = JSON.stringify(payload);
    if (last.current.payload !== signature)
      last.current = { payload: signature, id: crypto.randomUUID() };
    try {
      const data = { ...payload, requestId: last.current.id };
      const sale = "kind" in command && command.kind === "sale";
      if (!queue.online && !sale)
        throw Error("This operation requires a connection.");
      const receipt = (
        sale
          ? await queue.submit(
              data,
              sums.total,
              cart
                .map(
                  (l) =>
                    (register?.items.find((i) => i.id === l.id)?.sku ?? l.id) +
                    " × " +
                    l.quantity,
                )
                .join(", "),
            )
          : await request("posCommit", data)
      ) as (Receipt & { requested?: boolean; rejected?: boolean }) | null;
      if (!receipt) {
        last.current = { payload: "", id: "" };
        clear();
        tell("");
        return;
      }
      last.current = { payload: "", id: "" };
      if (receipt.requested || receipt.rejected) {
        navigate(receipt.rejected ? "Return requests" : "Receipts");
        tell(
          receipt.rejected
            ? "Request rejected."
            : "Return submitted to a manager.",
        );
      } else {
        if (receipt.kind === "sale" || receipt.kind === "exchange") clear();
        navigate("Receipts");
        date(receipt.date);
        view(receipt);
      }
      refresh();
    } catch (e) {
      tell((e as Error).message);
      refresh();
    } finally {
      running.current = false;
      wait(false);
    }
  }
  function checkout(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (
      !cart.length ||
      !new FormData(e.currentTarget).has("settled") ||
      !register?.operating ||
      running.current ||
      (cameraBill &&
        (!cameraAccess || !navigator.onLine || queue.entries.length)) ||
      shortCash ||
      camera
    )
      return;
    const back = exchange
      ? {
          originalId: exchange.originalId,
          returnVariant: exchange.returnVariant,
          returnQuantity: exchange.returnQuantity,
          expectedRefund: exchange.amount,
          reason: exchange.reason,
        }
      : {};
    void commit({
      ...back,
      kind: exchange ? "exchange" : "sale",
      payment: method,
      expectedDue: due,
      ...(cameraBill ? { camera: true } : {}),
      ...(isINR ? { taxMode: mode } : {}),
      ...(method === "cash" && due > 0 && cash !== ""
        ? { cashReceived: received }
        : {}),
      confirmed: true,
      discountBps,
      taxBps,
      items: cart,
    });
  }
  const returned = bill?.returned || {};
  const eligible =
    bill?.lines.filter(
      (l) => l.direction === "sold" && (returned[l.id] || 0) < l.quantity,
    ) || [];
  const selected = eligible.find((l) => l.id === returnId) || eligible[0];
  const previous = returned[selected?.id] || 0;
  const max = selected ? Number((selected.quantity - previous).toFixed(3)) : 0;
  const refund = selected
    ? refundShare(selected.total, selected.quantity, previous, Number(qty))
    : 0;
  function reverse(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!bill || !selected) return;
    const info = {
      originalId: bill.id,
      returnVariant: selected.id,
      returnQuantity: Number(qty),
      expectedRefund: refund,
      reason: reason.trim(),
    };
    const kind = (e.nativeEvent as SubmitEvent).submitter?.getAttribute(
      "value",
    );
    if (kind === "exchange") {
      if (cart.length || exchange)
        return tell("Finish or clear the current cart first.");
      credit({
        ...info,
        currency: bill.currency,
        amount: refund,
        invoice: bill.number,
      });
      navigate("Register");
    } else if (
      confirm(
        register?.manager
          ? "Confirm return and record refund?"
          : "Request manager approval?",
      )
    )
      void commit({ ...info, kind: register?.manager ? "return" : "request" });
  }
  if (!register)
    return (
      <p role="status">
        {message || "Opening register…"}{" "}
        <button className="link" onClick={refresh}>
          Retry
        </button>
      </p>
    );
  const results = register.items.filter((i) =>
    [i.name, i.sku, i.barcode]
      .join(" ")
      .toLowerCase()
      .includes(query.toLowerCase().trim()),
  );
  const due = sums.total - (exchange?.amount || 0);
  const isINR = cart[0]?.currency === "INR";
  const received = Math.round(Number(cash) * 100);
  const shortCash =
    method === "cash" &&
    due > 0 &&
    ((cameraBill && !cash) ||
      (cash !== "" && (!Number.isSafeInteger(received) || received < due)));
  const locked =
    cameraBill && (!cameraAccess || !queue.online || !!queue.entries.length);
  return (
    <fieldset className="network pos" disabled={busy || queue.syncing}>
      {queue.panel}
      <nav aria-label="Point of sale">
        {pages
          .filter((t) => t !== "Return requests" || register.manager)
          .map((t) => (
            <button
              key={t}
              aria-pressed={t === tab}
              onClick={() => navigate(t)}
            >
              {t}
              {t === "Return requests"
                ? " (" + register.pending.length + ")"
                : ""}
            </button>
          ))}
        <button onClick={refresh}>Refresh</button>
      </nav>
      {!register.operating && <p>Sales are paused at this outlet.</p>}
      {message && (
        <div className="notice" role="status">
          {message}
        </div>
      )}
      {tab === "Register" && (
        <div className="counter">
          <section>
            <h2>Find a product</h2>
            <p>Search by name, SKU or barcode.</p>
            <form
              className="scanRow"
              onSubmit={(e) => {
                e.preventDefault();
                lookup(query, true);
              }}
            >
              <input
                aria-label={cameraAccess ? "Scan or search" : "Search products"}
                ref={input}
                value={query}
                onChange={(e) => search(e.target.value)}
                placeholder="Enter a product name or code"
                autoComplete="off"
              />
              <button disabled={!register.operating || !query.trim()}>
                Add match
              </button>
            </form>
            {cameraAccess && (
              <div className="scanActions" ref={scanner}>
                {camera && register.operating ? (
                  <Scanner
                    preference={["stockweave", "camera", org, operator].join(
                      ":",
                    )}
                    close={() => scan(false)}
                    read={(code) => {
                      scan(false);
                      try {
                        add(match(register.items, code), true, true);
                      } catch (e) {
                        tell((e as Error).message);
                      }
                    }}
                  />
                ) : (
                  <>
                    {cameraBill && (
                      <span role="status">Last scan · {captured}</span>
                    )}
                    <button
                      type="button"
                      disabled={!register.operating || !queue.online}
                      onClick={openScanner}
                    >
                      {cameraBill ? "Scan another item" : "Scan with camera"}
                    </button>
                    {cameraBill && (
                      <button
                        className="link"
                        type="button"
                        onClick={() =>
                          document.getElementById("billHeading")?.focus()
                        }
                      >
                        Review bill · {amount(due)}
                      </button>
                    )}
                  </>
                )}
              </div>
            )}
            {query && (
              <button
                type="button"
                className="link"
                onClick={() => {
                  search("");
                  tell("");
                }}
              >
                Clear search
              </button>
            )}{" "}
            {label && (
              <Label item={label} close={() => printLabel(undefined)} />
            )}
            {!results.length && (
              <p>No matching products. Check the catalog and outlet.</p>
            )}
            {results.length > 0 && !results.some((i) => i.available > 0) && (
              <p className="stockHint">
                No sellable stock here. Check the outlet above or receive stock
                in Inventory. Reserved and expired units cannot be sold.
              </p>
            )}
            <div className="productResults" key={query}>
              <Stream rows={results} size={15} title="products">
                {(i) => {
                  const count = cart.find((l) => l.id === i.id)?.quantity || 0;
                  const blocked = !register.operating
                    ? "Sales paused"
                    : i.available <= 0
                      ? "Out of stock"
                      : count >= Math.min(i.available, 10000)
                        ? "Limit reached"
                        : "";
                  return (
                    <article className="line" key={i.id}>
                      <strong>{i.name}</strong>
                      <div className="row">
                        <small>
                          {i.sku} · {i.available} {i.unit} available
                        </small>
                        <b>{money(i.price, i.currency)}</b>
                      </div>
                      <div className="row">
                        <button
                          className="link"
                          onClick={() => {
                            printLabel(i);
                            scan(false);
                          }}
                        >
                          QR & barcode
                        </button>
                        <button
                          type="button"
                          disabled={!!blocked}
                          onClick={() => add(i)}
                        >
                          {blocked || "+ Add"}
                        </button>
                      </div>
                      <small role="status">
                        {count > 0 ? count + " " + i.unit + " in bill" : ""}
                      </small>
                    </article>
                  );
                }}
              </Stream>
            </div>
            {cart.length > 0 && (
              <button
                className="jumpBill"
                onClick={() => document.getElementById("billHeading")?.focus()}
              >
                View bill · {amount(due)} ↓
              </button>
            )}
          </section>
          <section className="cart">
            <div className="row">
              <h2 id="billHeading" tabIndex={-1}>
                Current bill
              </h2>
              <button
                className="link"
                onClick={() => {
                  clear();
                  tell("");
                }}
              >
                Clear
              </button>
            </div>
            {exchange && (
              <p>
                Exchange for invoice #{exchange.invoice} · Credit{" "}
                {amount(exchange.amount)}
              </p>
            )}
            {!cart.length && (
              <p>Adding products here leaves stock unchanged.</p>
            )}
            <form onSubmit={checkout}>
              {cart.map((l) => {
                const i = register.items.find((i) => i.id === l.id);
                return (
                  <div key={l.id} className="line">
                    <strong>{i?.name || "Unavailable"}</strong>
                    <div className="row">
                      <small>
                        {i?.sku} · {amount(l.price)} / {i?.unit}
                      </small>
                      <button
                        type="button"
                        className="link"
                        onClick={() => {
                          if (cart.length === 1) {
                            setCaptured("");
                            setCash("");
                          }
                          update(cart.filter((x) => x.id !== l.id));
                        }}
                      >
                        Remove
                      </button>
                    </div>
                    <div className="row">
                      <input
                        aria-label={"Quantity " + i?.sku}
                        className="cartQty"
                        type="number"
                        min={fractional(i?.unit || "") ? 0.001 : 1}
                        max={Math.min(i?.available || 0, 10000)}
                        step={fractional(i?.unit || "") ? 0.001 : 1}
                        required
                        value={l.quantity || ""}
                        onChange={(e) =>
                          update(
                            cart.map((x) =>
                              x.id === l.id
                                ? {
                                    ...x,
                                    quantity: Math.max(
                                      0,
                                      Math.min(
                                        10000,
                                        Number(e.target.value) || 0,
                                      ),
                                    ),
                                  }
                                : x,
                            ),
                          )
                        }
                      />
                      <b>{amount(totals([l], discountBps, taxBps).total)}</b>
                    </div>
                    <details className="lineRates">
                      <summary>
                        Item rates · {(l.discountBps ?? discountBps) / 100}% off
                        · {(l.taxBps ?? taxBps) / 100}% {isINR ? "GST" : "tax"}
                      </summary>
                      <div className="rates">
                        {(["discountBps", "taxBps"] as const).map((key) => (
                          <label key={key}>
                            {key === "taxBps"
                              ? isINR
                                ? "Item GST %"
                                : "Item tax %"
                              : "Item discount %"}
                            <input
                              aria-label={
                                (key === "taxBps"
                                  ? "Tax for "
                                  : "Discount for ") + i?.sku
                              }
                              type="number"
                              inputMode="decimal"
                              min="0"
                              max="100"
                              step=".01"
                              placeholder="Bill rate"
                              defaultValue={
                                l[key] === undefined ? "" : l[key] / 100
                              }
                              onChange={(e) =>
                                changeRate(l.id, key, e.target.value)
                              }
                            />
                          </label>
                        ))}
                      </div>
                      <small>
                        Blank fields use the bill rates. Each item rate replaces
                        its bill rate.
                      </small>
                    </details>
                  </div>
                );
              })}
              {cart.length > 0 && (
                <>
                  <strong>Bill rates</strong>
                  <div className="rates">
                    <label>
                      Discount %
                      <input
                        type="number"
                        value={discount}
                        onChange={(e) => reduce(e.target.value)}
                        min="0"
                        max="100"
                        step=".01"
                        required
                      />
                    </label>
                    <label>
                      {isINR ? "Total GST %" : "Tax %"}
                      <input
                        type="number"
                        value={tax}
                        onChange={(e) => levy(e.target.value)}
                        min="0"
                        max="100"
                        step=".01"
                        required
                      />
                    </label>
                  </div>
                  <div>
                    <div className="row">
                      Subtotal <span>{amount(sums.subtotal)}</span>
                    </div>
                    <div className="row">
                      Discount <span>{amount(-sums.discount)}</span>
                    </div>
                    {isINR && (
                      <label>
                        GST treatment
                        <select
                          value={mode}
                          onChange={(e) => setMode(e.target.value)}
                        >
                          <option value="split">CGST + SGST</option>
                          <option value="igst">IGST</option>
                        </select>
                      </label>
                    )}
                    {isINR && mode === "split" ? (
                      <>
                        <div className="row">
                          CGST <span>{amount(Math.floor(sums.tax / 2))}</span>
                        </div>
                        <div className="row">
                          SGST{" "}
                          <span>
                            {amount(sums.tax - Math.floor(sums.tax / 2))}
                          </span>
                        </div>
                      </>
                    ) : (
                      <div className="row">
                        {isINR ? "IGST" : "Tax"}
                        <span>{amount(sums.tax)}</span>
                      </div>
                    )}
                    {isINR && (
                      <small>
                        Enter the full GST rate. Tax is calculated after
                        discounts.
                      </small>
                    )}
                  </div>
                  <div className="row due">
                    {due < 0 ? "Refund due" : "Amount due"}
                    <strong>{amount(Math.abs(due))}</strong>
                  </div>
                  <label>
                    Recorded method
                    <select
                      name="payment"
                      value={method}
                      onChange={(e) => {
                        setMethod(e.target.value);
                        setCash("");
                      }}
                    >
                      <option value="cash">Cash</option>
                      <option value="card">Card</option>
                      <option value="upi">UPI</option>
                    </select>
                  </label>
                  {method === "cash" && due > 0 ? (
                    <div className="cashSettlement">
                      <label>
                        Cash received
                        <input
                          type="number"
                          min="0"
                          max="90071992547409"
                          inputMode="decimal"
                          step=".01"
                          required={cameraBill}
                          value={cash}
                          placeholder={
                            cameraBill ? "Enter amount" : "Exact amount"
                          }
                          onChange={(e) => setCash(e.target.value)}
                        />
                      </label>
                      <button
                        type="button"
                        className="link"
                        onClick={() => setCash((due / 100).toFixed(2))}
                      >
                        Exact cash
                      </button>
                      {cash && (
                        <strong role="status">
                          {received < due ? "Still due " : "Give change "}
                          {amount(Math.abs(received - due))}
                        </strong>
                      )}
                    </div>
                  ) : (
                    <p>
                      {due <= 0
                        ? "Confirm any refund before continuing."
                        : "Verify successful " +
                          method.toUpperCase() +
                          " payment in your payment app or terminal. StockWeave only records settlement."}
                    </p>
                  )}
                  {locked && (
                    <p role="alert">
                      Connect and resolve pending sales before completing this
                      camera bill.
                    </p>
                  )}
                  <label className="confirm">
                    <input
                      type="checkbox"
                      name="settled"
                      required
                      key={JSON.stringify([
                        cart,
                        tax,
                        discount,
                        exchange,
                        method,
                        cash,
                        mode,
                      ])}
                    />
                    I confirm this amount is settled.
                  </label>
                  <button
                    disabled={
                      camera ||
                      locked ||
                      shortCash ||
                      !register.operating ||
                      cart.some(
                        (l) =>
                          !register.items.some(
                            (i) =>
                              i.id === l.id &&
                              i.price === l.price &&
                              i.available >= l.quantity,
                          ),
                      )
                    }
                  >
                    {exchange
                      ? "Complete exchange"
                      : cameraBill || (queue.online && !queue.entries.length)
                        ? "Complete sale"
                        : "Queue settled sale"}
                  </button>
                  {cart.some(
                    (l) =>
                      !register.items.some(
                        (i) =>
                          i.id === l.id &&
                          i.price === l.price &&
                          i.available >= l.quantity,
                      ),
                  ) && <p>Check availability and re-add any repriced items.</p>}
                </>
              )}
            </form>
          </section>
        </div>
      )}
      {tab === "Receipts" &&
        (bill ? (
          <section className="printPanel">
            <div className="row noPrint">
              <button
                className="link"
                onClick={() => {
                  view(undefined);
                  choose("");
                  change("1");
                  explain("");
                }}
              >
                ← All receipts
              </button>
              <button onClick={() => window.print()}>Print / Save PDF</button>
            </div>
            <Invoice bill={bill} />
            {cameraAccess && (
              <button
                type="button"
                className="noPrint"
                onClick={() => navigate("Register")}
              >
                Next customer
              </button>
            )}
            {!!selected && register.operating && (
              <form className="noPrint" onSubmit={reverse}>
                <h2>Return a product</h2>
                <label>
                  Original sale line
                  <select
                    value={selected.id}
                    onChange={(e) => {
                      choose(e.target.value);
                      change("1");
                    }}
                  >
                    {eligible.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.sku} · {l.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Quantity · {max} remaining
                  <input
                    type="number"
                    min={fractional(selected.unit) ? 0.001 : 1}
                    max={max}
                    step={fractional(selected.unit) ? 0.001 : 1}
                    required
                    value={qty}
                    onChange={(e) => change(e.target.value)}
                  />
                </label>
                <label>
                  Reason
                  <input
                    required
                    maxLength={200}
                    value={reason}
                    onChange={(e) => explain(e.target.value)}
                  />
                </label>
                <strong>Refund · {money(refund, bill.currency)}</strong>
                <div className="row">
                  <button value="return">
                    {register.manager ? "Record return" : "Request return"}
                  </button>
                  {register.manager && (
                    <button value="exchange">Start exchange</button>
                  )}
                </div>
                {register.manager &&
                  bill.kind === "sale" &&
                  !Object.keys(returned).length && (
                    <button
                      type="button"
                      className="link"
                      disabled={!reason.trim()}
                      onClick={() => {
                        if (
                          confirm(
                            "Void this entire sale and restore eligible stock? Use only if the goods never left the outlet.",
                          )
                        )
                          void commit({
                            kind: "cancel",
                            originalId: bill.id,
                            reason: reason.trim(),
                          });
                      }}
                    >
                      Cancel full sale
                    </button>
                  )}
              </form>
            )}
          </section>
        ) : (
          <section>
            <div className="row">
              <h2>Daily sales</h2>
              <input
                aria-label="Business date"
                type="date"
                value={day || register.date}
                onChange={(e) => {
                  date(e.target.value);
                  go(0);
                  setHistory(undefined);
                }}
              />
            </div>
            {history?.summary.map((s) => (
              <div className="daily" key={s.currency}>
                {s.bills} bills · Charged {money(s.charged, s.currency)} ·
                Refunded {money(s.refunded, s.currency)} · Net{" "}
                {money(s.net, s.currency)}
              </div>
            ))}
            {historyError ? (
              <button type="button" onClick={refresh}>
                Retry receipts
              </button>
            ) : !history ? (
              <p>Loading…</p>
            ) : !history.count ? (
              <p>No transactions for this date.</p>
            ) : (
              history.receipts.map((r) => (
                <div className="row line" key={r.id}>
                  <button
                    className="link"
                    onClick={() => {
                      view(r);
                      change("1");
                      choose("");
                      explain("");
                    }}
                  >
                    Invoice #{r.number}
                  </button>
                  <span>
                    {r.kind} · {r.cashier}
                  </span>
                  <b>{money(r.total, r.currency)}</b>
                </div>
              ))
            )}
            <Pager
              title="Receipts"
              page={page}
              size={20}
              total={history?.count ?? 0}
              go={(n) => {
                setHistory(undefined);
                go(n);
              }}
            />{" "}
          </section>
        ))}
      {tab === "Return requests" && (
        <section>
          <h2>Pending returns</h2>
          {!register.pending.length && <p>No requests awaiting review.</p>}
          {register.pending.map((r) => (
            <div key={r.id} className="line">
              <strong>
                Invoice #{r.invoice} · {r.sku} × {r.quantity} ·{" "}
                {money(r.amount, r.currency)}
              </strong>
              <p>
                {r.actor} · {r.reason}
              </p>
              <div className="row">
                {["approve", "reject"].map((kind) => (
                  <button
                    key={kind}
                    disabled={!register.operating}
                    onClick={() => {
                      if (
                        confirm(
                          kind === "approve"
                            ? "Confirm receipt of the goods and record the refund?"
                            : "Reject this request?",
                        )
                      )
                        void commit({ kind, reviewId: r.id });
                    }}
                  >
                    {kind === "approve" ? "Approve and refund" : "Reject"}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </section>
      )}
    </fieldset>
  );
}
function refundShare(
  total: number,
  quantity: number,
  previous: number,
  amount: number,
) {
  const part = (q: number) =>
    rounded(total, Math.round(q * 1000), Math.round(quantity * 1000));
  return (
    part(Math.min(quantity, previous + Math.max(0, amount))) - part(previous)
  );
}
export default function Pos({
  role,
  operator,
  org,
  sites,
  back,
  request,
}: Props) {
  const outlets = sites.filter((s) => s.kind === "outlet");
  const [chosen, select] = useView("pos.site", outlets[0]?.id || "");
  const site = outlets.some((o) => o.id === chosen)
    ? chosen
    : outlets[0]?.id || "";
  return (
    <div className="point">
      <div className="row">
        <button className="link" onClick={back}>
          ← Workspace
        </button>
        {site && (
          <select
            aria-label="Sales outlet"
            value={site}
            onChange={(e) => {
              if (confirm("Switch outlets and clear the current cart?"))
                select(e.target.value);
            }}
          >
            {outlets.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        )}
      </div>
      {site ? (
        <Counter
          role={role}
          operator={operator}
          key={operator + role + site}
          site={site}
          org={org}
          request={request}
        />
      ) : (
        <section>
          Add an outlet in Manage network or ask for an outlet assignment.
        </section>
      )}
    </div>
  );
}
