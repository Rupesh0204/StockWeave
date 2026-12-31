import { useView } from "./lists";
import { useState, useEffect } from "react";
import { useStockRevision } from "./live-stock";
import {
  Icon,
  modules,
  type Glyph,
  type Request,
  type Navigate,
} from "./navigation";
import "./dashboard.css";
type Props = {
  org: string;
  name: string;
  role: string;
  locations: { id: string; name: string; kind: string }[];
  go: Navigate;
  request: Request;
  version: number;
  refresh: () => void;
  ask: () => void;
};
type Position = {
  location: string;
  sku: string;
  name: string;
  unit: string;
  available: number;
  minimum: number;
  transit: number;
  status: string;
  recall: boolean;
};
type Line = { day: string; currency: string; total: number; bills: number };
type Sales = { lines: Line[]; tooLarge?: boolean };
type Data = { positions?: Position[]; sales?: Sales; time: string };
function iso(d: Date) {
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
}
function daysEnding(end: string, n: number) {
  return Array.from({ length: n }, (_, i) =>
    new Date(Date.parse(end) + (i + 1 - n) * 86400000)
      .toISOString()
      .slice(0, 10),
  );
}
const pretty = (n: number) =>
  n.toLocaleString(undefined, { maximumFractionDigits: 3 });
function Chart({
  current,
  previous,
  dates,
  fmt,
}: {
  current: number[];
  previous: number[];
  dates: string[];
  fmt: (n: number) => string;
}) {
  const [focus, point] = useState<number>();
  const max = Math.max(...current, ...previous, 0),
    min = Math.min(0, ...current, ...previous);
  if (max === min)
    return (
      <div className="swEmpty">
        <Icon name="chart" size={30} />
        No billed sales for this period.
      </div>
    );
  const x = (i: number) => (i * 600) / (dates.length - 1),
    y = (n: number) => 190 - ((n - min) * 180) / (max - min);
  function path(values: number[]) {
    return values
      .map((n, i) => {
        if (!i) return "M0 " + y(n);
        const mid = (x(i - 1) + x(i)) / 2;
        return (
          "C" +
          mid +
          " " +
          y(values[i - 1]) +
          " " +
          mid +
          " " +
          y(n) +
          " " +
          x(i) +
          " " +
          y(n)
        );
      })
      .join(" ");
  }
  const chosen = focus ?? current.indexOf(Math.max(...current));
  return (
    <>
      <div className="swTrend">
        <div className="swAxis">
          {[4, 3, 2, 1, 0].map((k) => (
            <span key={k}>{fmt(min + ((max - min) * k) / 4)}</span>
          ))}
        </div>
        <svg
          viewBox="0 0 600 200"
          role="img"
          aria-label="Daily net billed compared with the preceding period"
          preserveAspectRatio="none"
        >
          <defs>
            <linearGradient id="swShade" x1="0" y1="0" x2="0" y2="1">
              <stop stopColor="#8867ff" stopOpacity=".32" />
              <stop offset="1" stopColor="#c3c7ff" stopOpacity="0" />
            </linearGradient>
            <linearGradient id="swStroke">
              <stop stopColor="#6550ec" />
              <stop offset=".72" stopColor="#a168f1" />
              <stop offset="1" stopColor="#ee64ad" />
            </linearGradient>
          </defs>
          {[10, 55, 100, 145, 190].map((v) => (
            <path
              key={v}
              stroke="#dfe1ef"
              strokeDasharray="4 5"
              d={"M0 " + v + "h600"}
            />
          ))}
          <path
            d={path(previous)}
            stroke="#92a2bf"
            strokeWidth="2"
            fill="none"
            strokeDasharray="5 5"
          />
          <path d={path(current) + " V198H0Z"} fill="url(#swShade)" />
          <path
            d={path(current)}
            stroke="url(#swStroke)"
            strokeWidth="3"
            fill="none"
          />
          {current.map((n, i) => (
            <circle
              key={i}
              cx={x(i)}
              cy={y(n)}
              r={chosen === i ? 6 : 3}
              stroke="white"
              strokeWidth="2"
              fill="#8561ec"
            />
          ))}
        </svg>
        <div
          className="swTooltip"
          style={{
            left: Math.max(12, Math.min(88, x(chosen) / 6)) + "%",
            top: y(current[chosen]) / 2 + "%",
          }}
        >
          {dates[chosen].slice(5)} · {fmt(current[chosen])}
        </div>
        <div className="swDates">
          {dates.map((d, i) =>
            i % Math.ceil(dates.length / 6) === 0 || i === dates.length - 1 ? (
              <span key={d}>{d.slice(5)}</span>
            ) : null,
          )}
        </div>
        <input
          aria-label="Inspect daily sales"
          aria-valuetext={dates[chosen] + " " + fmt(current[chosen])}
          type="range"
          min={0}
          max={dates.length - 1}
          value={chosen}
          onChange={(e) => point(Number(e.target.value))}
          onPointerMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            point(
              Math.max(
                0,
                Math.min(
                  dates.length - 1,
                  Math.round(
                    ((e.clientX - rect.left) / rect.width) * (dates.length - 1),
                  ),
                ),
              ),
            );
          }}
        />
      </div>
    </>
  );
}
export default function Dashboard({
  org,
  name,
  role,
  locations,
  go,
  request,
  version,
  refresh,
  ask,
}: Props) {
  const links = modules(role, false);
  const allowed = (key: string) => links.some(([id]) => id === key);
  const sales = allowed("analytics"),
    stock = allowed("reports");
  const live = useStockRevision();
  const [period, change] = useView("home.period", 7),
    [currency, choose] = useView("home.currency", ""),
    [result, save] = useState<{ key: string; data: Data }>();
  const today = iso(new Date()),
    key = [version, today, period, org, role].join("/");
  useEffect(() => {
    if (!stock) return;
    let active = true;
    const dates = daysEnding(today, period * 2);
    Promise.all([
      request("report", { organizationId: org, type: "inventory" })
        .then((raw) => {
          const { rows } = raw as {
            rows: [
              string,
              string,
              string,
              string,
              number,
              number,
              number,
              number,
              number,
              number,
              number,
              string,
              string,
            ][];
          };
          return rows.map(
            ([
              location,
              sku,
              name,
              unit,
              available,
              minimum,
              ,
              ,
              ,
              ,
              transit,
              status,
              recall,
            ]) => ({
              location,
              sku,
              name,
              unit,
              available,
              minimum,
              transit,
              status,
              recall: recall === "Yes",
            }),
          );
        })
        .catch(() => undefined),
      sales
        ? request("dashboardSales", {
            organizationId: org,
            from: dates[0],
            to: today,
          })
            .then((r) => r as Sales)
            .catch(() => undefined)
        : undefined,
    ]).then(([positions, details]) => {
      if (active)
        save({
          key,
          data: {
            positions,
            sales: details,
            time: new Date().toLocaleTimeString(undefined, {
              hour: "2-digit",
              minute: "2-digit",
            }),
          },
        });
    });
    return () => {
      active = false;
    };
  }, [live, key, org, sales, stock, today, period, request]);
  const data = result?.key === key ? result.data : undefined;
  const positions = data?.positions ?? [],
    low = positions.filter((p) => p.status === "Low").length,
    out = positions.filter((p) => p.status === "Out").length,
    healthy = positions.length - out - low;
  const risks = positions
    .filter((p) => p.status !== "Available" || p.recall)
    .sort(
      (a, b) =>
        Number(b.recall) - Number(a.recall) || a.available - b.available,
    );
  const percent = positions.length
    ? Math.round((100 * healthy) / positions.length)
    : 0;
  const lines = data?.sales?.lines ?? [];
  const currencies = [...new Set(lines.map((l) => l.currency))],
    code = currencies.includes(currency) ? currency : currencies[0];
  const fmt = (n: number) =>
    code
      ? new Intl.NumberFormat(code === "INR" ? "en-IN" : "en-US", {
          style: "currency",
          currency: code,
          notation: "compact",
          maximumFractionDigits: 2,
        }).format(n / 100)
      : "—";
  const dates = daysEnding(today, period * 2);
  const selected = lines.filter((l) => l.currency === code);
  const daily = new Map<string, number>();
  for (const l of selected) daily.set(l.day, (daily.get(l.day) ?? 0) + l.total);
  const series = dates.map((d) => daily.get(d) ?? 0);
  const recent = series.slice(period),
    prior = series.slice(0, period);
  const total = (v: number[]) => v.reduce((n, v) => n + v, 0);
  const diff =
    total(prior) > 0
      ? Math.round((total(recent) / total(prior) - 1) * 1000) / 10
      : null;
  const bills = selected.reduce(
    (count, l) => (l.day >= dates[period] ? count + l.bills : count),
    0,
  );
  const noSales = !data?.sales || data.sales.tooLarge;
  function tile(
    icon: Glyph,
    label: string,
    value: string,
    note: string,
    target: Parameters<Navigate>[0],
  ) {
    return (
      <button className="swTile" onClick={() => go(target)}>
        <span>
          <i>
            <Icon name={icon} size={17} />
          </i>
          {label}
        </span>
        <strong>{value}</strong>
        <small>{note}</small>
      </button>
    );
  }
  const welcome = (
    <div className="swWelcome">
      <div>
        <small>YOUR WORKSPACE</small>
        <h1>Welcome, {name.split(" ")[0]}.</h1>
        <span>
          {role.replaceAll("_", " ")} · {locations.length} location
          {locations.length === 1 ? "" : "s"}
        </span>
      </div>
    </div>
  );
  const quick = (
    <div className="swQuick">
      {links
        .filter(([id]) =>
          [
            "pos",
            "catalog",
            "inventory",
            "tasks",
            "reports",
            "transfers",
            "quality",
          ].includes(id),
        )
        .map(([id, label, icon]) => (
          <button key={id} onClick={() => go(id)}>
            <Icon name={icon} />
            {label}
            <Icon name="up" size={14} />
          </button>
        ))}
    </div>
  );
  if (!stock)
    return (
      <>
        {welcome}
        <h2 className="swShift">Quick actions</h2>
        {quick}
      </>
    );
  return (
    <div className="swDash">
      <div className="swHeading swWelcome">
        <div>
          <div className="swOverline">Business overview</div>
          <h1>
            Welcome, {name.trim().split(/\s/)[0]}
            <span>.</span>
          </h1>
          <small>
            {data ? "Checked " + data.time : "Updating…"} · {locations.length}{" "}
            assigned location{locations.length === 1 ? "" : "s"}
          </small>
        </div>
        <div className="row">
          {currencies.length > 1 && (
            <select
              aria-label="Currency"
              value={code}
              onChange={(e) => choose(e.target.value)}
            >
              {currencies.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          )}
          {sales && (
            <select
              aria-label="Reporting period"
              value={period}
              onChange={(e) => change(Number(e.target.value))}
            >
              <option value={7}>Last 7 days</option>
              <option value={30}>Last 30 days</option>
            </select>
          )}
          <button
            title="Refresh overview"
            aria-label="Refresh overview"
            onClick={refresh}
          >
            <Icon name="reload" />
          </button>
          <button className="swDark" onClick={() => go("reports")}>
            <Icon name="report" size={16} />
            Reports
          </button>
        </div>
      </div>
      {!data ? (
        <div className="swLoading" role="status">
          <b>Checking stock and activity…</b>
          <div />
          <div />
          <div />
        </div>
      ) : (
        <>
          {(!data.positions || (sales && noSales)) && (
            <div className="notice" role="alert">
              {!data.positions ? "Stock data unavailable. " : ""}
              {sales &&
                noSales &&
                (data.sales?.tooLarge
                  ? "Too many invoice lines for this comparison. Choose a shorter period or open Reports."
                  : "Sales unavailable. ")}{" "}
              <button className="link" onClick={refresh}>
                Retry
              </button>
            </div>
          )}
          <div className="swStats">
            {sales
              ? tile(
                  "money",
                  "Net billed",
                  noSales ? "—" : code ? fmt(total(recent)) : "0",
                  diff === null
                    ? "After refunds, incl. tax"
                    : (diff > 0 ? "+" : "") + diff + "% vs prior period",
                  "analytics",
                )
              : tile(
                  "shop",
                  "Locations",
                  String(locations.length),
                  "Within your access",
                  "inventory",
                )}
            {tile(
              "box",
              "Tracked stock",
              data.positions ? pretty(positions.length) : "—",
              "SKU and location pairs",
              "inventory",
            )}
            {sales
              ? tile(
                  "sale",
                  "Sales invoices",
                  noSales ? "—" : pretty(bills),
                  code ?? "Selected period",
                  "analytics",
                )
              : tile(
                  "truck",
                  "In transit",
                  data.positions
                    ? pretty(positions.filter((p) => p.transit > 0).length)
                    : "—",
                  "Inbound positions",
                  "transfers",
                )}
            {tile(
              "warn",
              "Stock exceptions",
              data.positions ? pretty(risks.length) : "—",
              "Low, unavailable or recalled",
              "alerts",
            )}
          </div>
          <div className="swMiddle">
            {sales ? (
              <div className="swPlot swCard">
                <div className="row">
                  <h2>Sales performance</h2>
                  <button className="link" onClick={() => go("analytics")}>
                    Details <Icon name="up" size={15} />
                  </button>
                </div>
                <div className="swLegend">
                  <span>Net billed {code}</span>
                  <span>Previous {period} days</span>
                </div>
                {noSales ? (
                  <p>Comparison unavailable</p>
                ) : (
                  <Chart
                    key={key + code}
                    current={recent}
                    previous={prior}
                    dates={dates.slice(period)}
                    fmt={fmt}
                  />
                )}
              </div>
            ) : (
              welcome
            )}
            <div className="swStack">
              <button
                className="swInsight"
                onClick={sales ? ask : () => go("tasks")}
              >
                <span>
                  <Icon name={sales ? "spark" : "tasks"} />
                  {sales ? "StockWeave AI" : "Team tasks"}
                </span>
                <strong>
                  {sales
                    ? "Ask about stock and demand"
                    : "Review your team’s priorities"}
                </strong>
                <Icon name="up" size={22} />
              </button>
              <div className="swCard">
                <div className="row">
                  <h2>Stock health</h2>
                  <button
                    className="link"
                    aria-label="Inspect inventory"
                    onClick={() => go("inventory")}
                  >
                    <Icon name="up" />
                  </button>
                </div>
                <div className="swHealth">
                  <div
                    className="swRing"
                    style={{
                      background: positions.length
                        ? `conic-gradient(#755ce9 0 ${(100 * healthy) / positions.length}%,#20bec6 0 ${(100 * (healthy + low)) / positions.length}%,#ff995f 0)`
                        : "#e5e7f2",
                    }}
                  >
                    <strong>{positions.length ? percent + "%" : "—"}</strong>
                    <small>Available</small>
                  </div>
                  <div>
                    {["Above minimum", "Low stock", "Out of stock"].map(
                      (v, j) => (
                        <div className="row" key={v}>
                          <span>
                            <b>
                              {data.positions ? [healthy, low, out][j] : "—"}
                            </b>{" "}
                            {v}
                          </span>
                        </div>
                      ),
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
          <div className="swCard swWatch">
            <div className="row">
              <h2>Stock watchlist</h2>
              <button className="link" onClick={() => go("inventory")}>
                View inventory <Icon name="arrow" size={16} />
              </button>
            </div>
            {risks.slice(0, 6).map((r) => (
              <button
                key={r.location + "/" + r.sku}
                onClick={() =>
                  go(
                    "inventory",
                    locations.find((l) => l.name === r.location)?.id,
                  )
                }
              >
                <Icon name="box" />
                <span>
                  {r.name}
                  <small>{r.sku}</small>
                </span>
                <span>{r.location}</span>
                <span>
                  {pretty(r.available)} ({r.unit})
                </span>
                <em>
                  {r.recall
                    ? "Recall"
                    : r.status === "Out"
                      ? "Out of stock"
                      : "Low stock"}
                </em>
                <Icon name="right" size={15} />
              </button>
            ))}
            {!risks.length && (
              <p>
                {!data.positions
                  ? "Waiting for inventory data."
                  : positions.length
                    ? "All tracked stock is above minimum."
                    : "No stock tracked yet. Open Inventory to record a starting balance."}
              </p>
            )}
          </div>
          {quick}
        </>
      )}
    </div>
  );
}
