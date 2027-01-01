"use client";
import { useState } from "react";
import {
  initial,
  leadDays,
  events,
  history,
  products,
  outlets,
  csv,
  dateAt,
  type Scenario,
} from "./simulation";
import "./simulator.css";

const money = (value: number) => "₹" + value.toLocaleString("en-IN");
function download(config: Scenario) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(
    new Blob([csv(config)], { type: "text/csv;charset=utf-8" }),
  );
  link.download =
    [
      "stockweave-synthetic",
      config.seed,
      config.outlet,
      config.sku,
      config.event,
      dateAt(config.start),
      config.duration,
    ].join("-") + ".csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
const descriptions = {
  normal: "Weekend traffic, summer feeding and winter aquarium setups.",
  surge: "Demand jumps to 4× the seasonal baseline and fades back to normal.",
  delay:
    "Warehouse deliveries pause. Pending shipments arrive when the delay ends or on their original due date, whichever is later.",
  slump: "Demand drops to 40% of the seasonal baseline during the event.",
};
export default function Simulator({ back }: { back: () => void }) {
  const [config, setConfig] = useState(initial);
  const [day, seek] = useState(initial.start);
  const { seed, outlet, sku, event, start, duration } = config;
  function update(change: Partial<Scenario>) {
    const next = { ...config, ...change };
    setConfig(next);
    seek(next.start);
  }
  const rows = history(config, outlet, sku);
  const base = history({ ...config, event: "normal" }, outlet, sku);
  const row = rows[day];
  const sum = (
    key: "sold" | "unmet" | "missedINR" | "revenueINR",
    data = rows,
  ) => data.reduce((total, r) => total + r[key], 0);
  const delta = sum("revenueINR") - sum("revenueINR", base);
  const first = Math.max(0, Math.min(304, day - 30));
  const view = rows.slice(first, first + 61);
  const peak = Math.max(...view.map((r) => Math.max(r.baseline, r.demand)));
  const path = (key: "baseline" | "demand" | "sold") =>
    view.map((r, i) => i * 10 + "," + (154 - (145 * r[key]) / peak)).join(" ");
  return (
    <div className="sim">
      <div className="row mt-5">
        <button className="link" onClick={back}>
          ← Workspace
        </button>
        <small>SYNTHETIC DATA · 2025</small>
      </div>
      <section>
        <div className="row">
          <h2>Demand simulator</h2>
          <button className="link" onClick={() => update(initial)}>
            Reset scenario
          </button>
        </div>
        <p>
          Practice with the FINEST sample catalog and simulated sales. Changing
          these controls never touches live sales or inventory.
        </p>
        <div className="simInputs">
          <label>
            Outlet
            <select
              value={outlet}
              onChange={(e) =>
                update({ outlet: e.target.value as Scenario["outlet"] })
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
              value={sku}
              onChange={(e) =>
                update({ sku: e.target.value as Scenario["sku"] })
              }
            >
              {products.map((p) => (
                <option key={p.sku} value={p.sku}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Scenario
            <select
              value={event}
              onChange={(e) =>
                update({ event: e.target.value as Scenario["event"] })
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
            Start month
            <select
              value={start}
              onChange={(e) => update({ start: Number(e.target.value) })}
            >
              {Array.from({ length: 12 }, (_, m) => (
                <option
                  key={m}
                  value={
                    (Date.UTC(2025, m, 1) - Date.UTC(2025, 0, 1)) / 86400000
                  }
                >
                  {new Date(Date.UTC(2025, m, 1)).toLocaleString("en", {
                    month: "long",
                    timeZone: "UTC",
                  })}
                </option>
              ))}
            </select>
          </label>
          <label>
            Duration
            <select
              disabled={event === "normal"}
              value={duration}
              onChange={(e) => update({ duration: Number(e.target.value) })}
            >
              {[7, 14, 28].map((d) => (
                <option key={d} value={d}>
                  {d} days
                </option>
              ))}
            </select>
          </label>
          <label>
            Data seed
            <select
              value={seed}
              onChange={(e) => update({ seed: Number(e.target.value) })}
            >
              {[42, 84, 126, 168].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
        </div>
        <p>
          {descriptions[event]}{" "}
          {event !== "normal" && (
            <>
              Active {dateAt(start)} through {dateAt(start + duration - 1)}.
            </>
          )}
        </p>
        <small>
          Use the same seed to replay the same traffic. Only the selected outlet
          and variant receive the event.
        </small>
      </section>
      <div className="networkSummary" aria-live="polite">
        <div>
          Units sold · year<strong>{sum("sold")}</strong>
        </div>
        <div>
          Unmet units · year<strong>{sum("unmet")}</strong>
        </div>
        <div>
          Missed sales · year<strong>{money(sum("missedINR"))}</strong>
        </div>
        <div>
          Revenue vs baseline
          <strong>
            {delta < 0 ? "−" : delta > 0 ? "+" : ""}
            {money(Math.abs(delta))}
          </strong>
        </div>
      </div>
      <section>
        <div className="row">
          <h2>
            {outlet} · {sku}
          </h2>
          <small>Daily units · peak {peak}</small>
        </div>
        <div className="simLegend">
          <span>Seasonal baseline</span>
          <span>Demand</span>
          <span>Sold</span>
        </div>
        <svg
          viewBox="0 0 600 160"
          preserveAspectRatio="none"
          role="img"
          aria-label="Daily baseline demand, simulated demand and units sold"
        >
          {view.map(
            (r, i) =>
              r.event !== "normal" && (
                <rect
                  key={r.date}
                  x={i * 10 - 5}
                  width="10"
                  height="155"
                  fill="#faecd7"
                />
              ),
          )}
          {[9, 81, 154].map((y) => (
            <path key={y} d={"M0 " + y + "h600"} stroke="#dce2da" />
          ))}
          <g fill="none" strokeWidth="2.5" strokeLinejoin="round">
            <polyline
              points={path("demand")}
              stroke="#c45626"
              strokeWidth="5"
            />
            <polyline points={path("sold")} stroke="#00766b" />
            <polyline
              points={path("baseline")}
              stroke="#344361"
              strokeDasharray="4 5"
            />
            <path
              d={"M" + (day - first) * 10 + " 0v155"}
              stroke="#103740"
              strokeWidth="1.5"
            />
          </g>
        </svg>
        <div className="row">
          <small>{view[0].date}</small>
          <small>{view[60].date}</small>
        </div>
        <input
          aria-label="Replay day"
          type="range"
          min="0"
          max="364"
          value={day}
          onChange={(e) => seek(Number(e.target.value))}
        />
        <div className="row">
          <strong>
            {row.date} · {events[row.event]}
          </strong>
          <button className="link" onClick={() => seek(start)}>
            Jump to start
          </button>
        </div>
        <dl>
          {(
            [
              "baseline",
              "demand",
              "opening",
              "received",
              "sold",
              "closing",
              "unmet",
              "transit",
            ] as const
          ).map((k) => (
            <div key={k}>
              <dt>{k === "transit" ? "In transit" : k}</dt>
              <dd>{row[k]}</dd>
            </div>
          ))}
        </dl>
        <small>
          Drag to inspect any day of the year. Shading marks the event. Missed
          sales equal unmet units × list price. The warehouse has unlimited
          supply with delivery in {leadDays(outlet)} days under normal
          conditions.
        </small>
      </section>
      <section className="row">
        <div>
          <h2>Export synthetic history</h2>
          <small>
            {outlets.length} outlets × {products.length} variants × 365 days ·{" "}
            {(outlets.length * products.length * 365).toLocaleString("en-IN")}{" "}
            daily rows · INR
          </small>
        </div>
        <button onClick={() => download(config)}>Download CSV</button>
      </section>
    </div>
  );
}
