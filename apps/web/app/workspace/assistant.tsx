"use client";
import { useEffect, useState } from "react";
import Planner, { type Planning } from "./planner";
import "./impact.css";
import "./assistant.css";
type Options = {
  variants: { id: string; sku: string; name: string }[];
  locations: { id: string; name: string }[];
};
type Answer = {
  title: string;
  answer: string;
  source?: string;
  asOf?: string;
  currency: string;
  rows: {
    name: string;
    value: string;
    evidence: string;
    plan?: boolean;
    id: string;
  }[];
};
const prompts = [
  "How much stock is available?",
  "What demand do we expect?",
  "When will stock run out?",
  "How much revenue is at risk?",
  "How much should we restock?",
];
export default function Assistant({
  org,
  request,
  back,
  embedded = false,
}: Pick<Planning, "org" | "request"> & {
  back: () => void;
  embedded?: boolean;
}) {
  const [options, setOptions] = useState<Options>(),
    [demo, sample] = useState(false),
    [locationId, pick] = useState(""),
    [variantId, select] = useState(""),
    [horizon, period] = useState(7),
    [shipment, ship] = useState(false);
  const [question, edit] = useState(""),
    [busy, wait] = useState(false),
    [error, fail] = useState(false),
    [offline, unavailable] = useState(false),
    [revision, retry] = useState(0);
  const [history, save] = useState<{ q: string; data: Answer; id: number }[]>(
    [],
  );
  useEffect(() => {
    let active = true;
    request("forecastOptions", { organizationId: org })
      .then((data) => {
        if (!active) return;
        const list = data as Options;
        setOptions(list);
        select(list.variants[0]?.id ?? "");
      })
      .catch(() => {
        if (active) unavailable(true);
      });
    return () => {
      active = false;
    };
  }, [org, request, revision]);
  function reset() {
    save([]);
    fail(false);
    edit("");
  }
  async function ask(q: string) {
    if (busy || q.trim().length < 2) return;
    wait(true);
    fail(false);
    edit(q);
    try {
      const data = (await request("assistant", {
        organizationId: org,
        question: q.trim(),
        ...(demo
          ? { example: true, shipment }
          : { variantId, locationId: locationId || undefined, horizon }),
      })) as Answer;
      save((prev) => [{ q, data, id: Date.now() }, ...prev.slice(0, 4)]);
      edit("");
    } catch {
      fail(true);
    } finally {
      wait(false);
    }
  }
  const enabled = demo || Boolean(variantId);
  return (
    <div className="assistant impact">
      {!embedded && (
        <>
          <button className="link" onClick={back}>
            ← Workspace
          </button>
          <div className="row">
            <h2>Ask StockWeave</h2>
            <small>Read-only · English</small>
          </div>
        </>
      )}
      <p>
        Choose the scope here, then ask one question about stock, demand,
        shortages, revenue risk or replenishment.
      </p>
      <fieldset disabled={busy} onChange={reset}>
        <div className="row">
          {[false, true].map((d) => (
            <button
              key={String(d)}
              type="button"
              aria-pressed={demo === d}
              onClick={() => {
                reset();
                sample(d);
              }}
            >
              {d ? "Worked example" : "Live outlets"}
            </button>
          ))}
        </div>
        {demo ? (
          <>
            <p>
              Chopda · Green Beans 1 kg · 40 packs available · 30 expected daily
              for 3 days
            </p>
            <label className="impactCheck">
              <input
                type="checkbox"
                checked={shipment}
                onChange={(e) => ship(e.target.checked)}
              />
              Include 30 packs arriving before day two
            </label>
          </>
        ) : offline ? (
          <button
            type="button"
            onClick={() => {
              unavailable(false);
              retry((n) => n + 1);
            }}
          >
            Retry loading products
          </button>
        ) : !options ? (
          <p>Loading products…</p>
        ) : !variantId ? (
          <p>Add an active product or try the worked example.</p>
        ) : (
          <div className="impactInputs">
            <label>
              Product variant
              <select
                value={variantId}
                onChange={(e) => select(e.target.value)}
              >
                {options.variants.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.sku} · {v.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Outlet
              <select value={locationId} onChange={(e) => pick(e.target.value)}>
                <option value="">All operating outlets</option>
                {options.locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Forecast window
              <select
                value={horizon}
                onChange={(e) => period(Number(e.target.value))}
              >
                {[7, 14, 28].map((n) => (
                  <option key={n} value={n}>
                    {n} days
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}
      </fieldset>
      {enabled && (
        <fieldset disabled={busy}>
          <div className="askPrompts">
            {prompts.map((p) => (
              <button type="button" key={p} onClick={() => ask(p)}>
                {p}
              </button>
            ))}
          </div>
          <form
            className="askBox"
            onSubmit={(e) => {
              e.preventDefault();
              void ask(question);
            }}
          >
            <input
              aria-label="Your question"
              placeholder="Ask about this product…"
              value={question}
              maxLength={300}
              onChange={(e) => edit(e.target.value)}
            />
            <button disabled={question.trim().length < 2}>
              {busy ? "Checking…" : "Ask"}
            </button>
          </form>
        </fieldset>
      )}
      {error && (
        <p role="alert">
          Unable to answer. Check your access and services, then try again.
        </p>
      )}
      <div aria-live="polite">
        {history.map(({ q, data, id }, index) =>
          index ? (
            <details key={id}>
              <summary>{q}</summary>
              <p>
                {data.title} · {data.answer}
              </p>
              <small>
                {data.source}{" "}
                {data.asOf && new Date(data.asOf).toLocaleString()}
              </small>
            </details>
          ) : (
            <section key={id}>
              <small>{q}</small>
              <h3>{data.title}</h3>
              <strong className="askAnswer">{data.answer}</strong>
              {data.source && (
                <p>
                  {data.source}{" "}
                  {data.asOf && " · " + new Date(data.asOf).toLocaleString()}
                </p>
              )}
              {data.rows.map((r) => (
                <div className="line" key={r.id}>
                  <div className="row">
                    <b>{r.name}</b>
                    <strong>{r.value}</strong>
                  </div>
                  <details>
                    <summary>View evidence</summary>
                    <p>{r.evidence}</p>
                  </details>
                  {r.plan && (
                    <Planner
                      {...{ org, request, demo, shipment, horizon, variantId }}
                      destinationId={r.id}
                      currency={data.currency}
                    />
                  )}
                </div>
              ))}
            </section>
          ),
        )}
      </div>
      {!!history.length && (
        <button className="link" disabled={busy} onClick={reset}>
          Clear history
        </button>
      )}
    </div>
  );
}
