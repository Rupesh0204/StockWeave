"use client";
import { useState, useEffect } from "react";
import { money } from "./pos-data";
import "./analytics.css";
type Product = {
  site: string;
  variant: string;
  sku: string;
  name: string;
  currency: string;
  unit: string;
};
type Line = Product & {
  invoice: number;
  kind: string;
  direction: "sold" | "returned";
  qty: number;
  day: string;
  total: number;
};
type Report = {
  lines: Line[];
  stock: (Product & { available: number })[];
  tooLarge?: boolean;
};
type Site = { id: string; name: string; kind: string };
function localDate(offset: number) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
}
export default function Analytics({
  org,
  sites,
  back,
  request,
}: {
  org: string;
  sites: Site[];
  back: () => void;
  request: (action: string, data: object) => Promise<unknown>;
}) {
  const [from, setFrom] = useState(() => localDate(-29)),
    [to, setTo] = useState(() => localDate(0));
  const [site, setSite] = useState("");
  const [refresh, reload] = useState(0);
  const [result, save] = useState<{
    key: string;
    report?: Report;
    error?: string;
  }>();
  const key = JSON.stringify([org, from, to, site, refresh]);
  const valid =
    from.length === 10 &&
    to.length === 10 &&
    from <= to &&
    Date.parse(to) - Date.parse(from) <= 365 * 86400000;
  useEffect(() => {
    if (!valid) return;
    let active = true;
    request("analytics", {
      organizationId: org,
      from,
      to,
      locationId: site || undefined,
    })
      .then((data) => {
        if (active) save({ key, report: data as Report });
      })
      .catch((e) => {
        if (active) save({ key, error: e.message || "Unable to load report." });
      });
    return () => {
      active = false;
    };
  }, [key, valid, request, org, from, to, site]);
  const outlets = sites.filter(
    (s) => s.kind === "outlet" && (!site || site === s.id),
  );
  return (
    <div className="reports">
      <div className="row">
        <button className="link" onClick={back}>
          ← Workspace
        </button>
        <button className="link" onClick={() => reload((n) => n + 1)}>
          Refresh
        </button>
      </div>
      <h2>Business analytics</h2>
      <p>
        Each outlet uses its own business dates. Sales include tax and
        discounts. Refunds count on the day they were issued.
      </p>
      <div className="reportControls">
        <label>
          From
          <input
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
        </label>
        <label>
          Through
          <input
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
        </label>
        <label>
          Outlet
          <select value={site} onChange={(e) => setSite(e.target.value)}>
            <option value="">All assigned outlets</option>
            {sites
              .filter((s) => s.kind === "outlet")
              .map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
          </select>
        </label>
      </div>
      {!valid ? (
        <p role="alert">
          Select up to 366 consecutive days, with the start date first.
        </p>
      ) : result?.key !== key ? (
        <p role="status">Loading sales and stock…</p>
      ) : result.error ? (
        <p role="alert">{result.error}</p>
      ) : result.report?.tooLarge ? (
        <p role="alert">
          Over 10,000 invoice lines. Narrow the date range or select an outlet.
        </p>
      ) : (
        result.report && (
          <Breakdown key={key} data={result.report} sites={outlets} to={to} />
        )
      )}
    </div>
  );
}
function Breakdown({
  data,
  sites,
  to,
}: {
  data: Report;
  sites: Site[];
  to: string;
}) {
  const all = [...data.lines, ...data.stock];
  const currencies = [...new Set(all.map((i) => i.currency))];
  const [currency, choose] = useState(currencies[0]);
  const [variant, select] = useState("");
  const [page, go] = useState(0);
  if (!all.length)
    return (
      <section>
        No receipts or recorded stock for this selection. Try another outlet or
        date range.
      </section>
    );
  const variants = new Map(
    all.filter((i) => i.currency === currency).map((i) => [i.variant, i]),
  );
  const matches = (r: Product) =>
    r.currency === currency && (!variant || r.variant === variant);
  const lines = data.lines.filter(matches);
  const stock = data.stock.filter(matches);
  const fmt = (n: number) => money(n, currency);
  const bills = new Set<number>();
  const days = new Map<string, number>();
  const branches = new Map(sites.map((s) => [s.id, { name: s.name, net: 0 }]));
  const products = new Map<
    string,
    {
      item: Product;
      sold: number;
      back: number;
      net: number;
      available: number;
    }
  >();
  function product(i: Product) {
    if (!products.has(i.variant))
      products.set(i.variant, {
        item: i,
        sold: 0,
        back: 0,
        net: 0,
        available: 0,
      });
    return products.get(i.variant)!;
  }
  let charged = 0,
    refund = 0;
  for (const i of lines) {
    const p = product(i);
    if (i.direction === "sold") {
      charged += i.total;
      bills.add(i.invoice);
      p.sold += i.qty;
    } else {
      refund -= i.total;
      p.back += i.qty;
    }
    p.net += i.total;
    days.set(i.day, (days.get(i.day) || 0) + i.total);
    const branch = branches.get(i.site);
    if (branch) branch.net += i.total;
  }
  for (const i of stock) product(i).available += i.available;
  const trend = [...days].sort(([a], [b]) => a.localeCompare(b));
  const max = Math.max(1, ...trend.map(([, n]) => Math.abs(n)));
  return (
    <>
      <div className="reportControls">
        <label>
          Variant
          <select
            value={variant}
            onChange={(e) => {
              select(e.target.value);
              go(0);
            }}
          >
            <option value="">All variants</option>
            {[...variants].map(([id, i]) => (
              <option key={id} value={id}>
                {i.sku} · {i.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Currency
          <select
            value={currency}
            onChange={(e) => {
              choose(e.target.value);
              select("");
              go(0);
            }}
          >
            {currencies.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
      </div>
      <div className="networkSummary" aria-live="polite">
        <div>
          Net sales<strong>{fmt(charged - refund)}</strong>
        </div>
        <div>
          Charged<strong>{fmt(charged)}</strong>
        </div>
        <div>
          Refunds & voids<strong>{fmt(refund)}</strong>
        </div>
        <div>
          Sales bills<strong>{bills.size}</strong>
        </div>
      </div>
      <div className="columns">
        <section>
          <h2>Daily net sales</h2>
          {!trend.length ? (
            <p>No transactions in this period.</p>
          ) : (
            <div className="trend">
              {trend.map(([date, n]) => (
                <div key={date}>
                  <span>{date}</span>
                  <span className="track">
                    <span
                      style={{
                        width: (100 * Math.abs(n)) / max + "%",
                        background: n < 0 ? "#b84830" : "var(--lagoon)",
                      }}
                    />
                  </span>
                  <b>{fmt(n)}</b>
                </div>
              ))}
            </div>
          )}
          <small>Days with activity only. Red indicates a net refund.</small>
        </section>
        <section>
          <h2>Outlet comparison</h2>
          {[...branches]
            .sort(([, a], [, b]) => b.net - a.net)
            .map(([id, b]) => (
              <div className="line row" key={id}>
                <span>{b.name}</span>
                <b>{fmt(b.net)}</b>
              </div>
            ))}
        </section>
      </div>

      <section>
        <h2>Variant performance</h2>
        <p>
          Available stock through {to} excludes expired and reserved units.
          Today’s counts reflect recorded movements so far.
        </p>
        {[...products.values()]
          .sort((a, b) => b.net - a.net)
          .map(({ item: i, sold, back, available, net }) => (
            <details key={i.variant} className="line">
              <summary>
                {i.sku} · {i.name} · {fmt(net)}
              </summary>
              <div className="row">
                <span>
                  Sold {+sold.toFixed(3)} · Reversed {+back.toFixed(3)}
                </span>
                <strong>
                  Available {+available.toFixed(3)} {i.unit}
                </strong>
              </div>
              {stock
                .filter((r) => r.variant === i.variant)
                .map((r) => (
                  <div className="row" key={r.site}>
                    <small>{branches.get(r.site)?.name}</small>
                    <small>
                      {r.available} {r.unit}
                    </small>
                  </div>
                ))}
            </details>
          ))}
      </section>
      <section>
        <h2>Invoice lines</h2>
        <p>{lines.length} matching lines · newest invoice first</p>
        {lines.slice(page * 20, page * 20 + 20).map((i) => (
          <div
            className="line row"
            key={[i.invoice, i.variant, i.direction].join("-")}
          >
            <div>
              <strong>
                #{i.invoice} · {i.kind}
              </strong>
              <div>
                {i.day} · {branches.get(i.site)?.name}
              </div>
              <small>
                {i.sku} · {i.qty} {i.unit} {i.direction}
              </small>
            </div>
            <b>{fmt(i.total)}</b>
          </div>
        ))}
        {lines.length > 20 && (
          <div className="row">
            <button disabled={!page} onClick={() => go(page - 1)}>
              Previous
            </button>
            <span>
              {page + 1} / {Math.ceil(lines.length / 20)}
            </span>
            <button
              disabled={(page + 1) * 20 >= lines.length}
              onClick={() => go(page + 1)}
            >
              Next
            </button>
          </div>
        )}
      </section>
    </>
  );
}
