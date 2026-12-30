"use client";
import { useEffect, useState } from "react";
import "./integrations.css";
type History = {
  source: string;
  reference: string;
  kind: string;
  posted: string;
  result: { invoice?: number; id: string };
};
type Row = { status: string; invoice?: number; error?: string };
type EventData = { source: string; eventId: string; kind: string };
const examples = [
  {
    source: "store-pos",
    eventId: "invoice-1001",
    kind: "sale",
    payment: "cash",
    confirmed: true,
    taxBps: 0,
    discountBps: 0,
    items: [{ sku: "YOUR-SKU", price: 200000, currency: "INR", quantity: 1 }],
  },
  {
    source: "warehouse",
    eventId: "delivery-1001",
    kind: "receipt",
    sku: "YOUR-SKU",
    batch: "LOT-1",
    quantity: 10,
    expires: null,
  },
];
export default function Integrations({
  org,
  sites,
  request,
  back,
}: {
  org: string;
  sites: { id: string; name: string; kind: string }[];
  request: (action: string, data: object) => Promise<unknown>;
  back: () => void;
}) {
  const locations = sites.filter((l) => l.kind !== "retailer");
  const [site, select] = useState(locations[0]?.id ?? ""),
    [text, edit] = useState(""),
    [events, setEvents] = useState<EventData[]>([]),
    [rows, show] = useState<Row[]>([]),
    [history, save] = useState<History[]>(),
    [error, fail] = useState(""),
    [busy, wait] = useState(false),
    [revision, refresh] = useState(0);
  const location = locations.find((l) => l.id === site);
  useEffect(() => {
    if (!site) return;
    let active = true;
    request("importHistory", { organizationId: org, locationId: site })
      .then((data) => {
        if (active) save(data as History[]);
      })
      .catch(() => {
        if (active) fail("Could not load import history.");
      });
    return () => {
      active = false;
    };
  }, [org, request, site, revision]);
  function reset(value: string) {
    edit(value);
    setEvents([]);
    show([]);
    fail("");
  }
  async function run(preview: boolean) {
    if (
      !preview &&
      !confirm(
        "Post these events at " +
          location?.name +
          "? Each accepted event changes real stock. Completed sales generate receipts.",
      )
    )
      return;
    wait(true);
    fail("");
    try {
      const parsed = JSON.parse(text);
      const batch = Array.isArray(parsed) ? parsed : [parsed];
      if (
        !batch.length ||
        batch.length > 100 ||
        batch.some(
          (e) =>
            !e ||
            !["source", "eventId", "kind"].every(
              (k) => typeof e[k] === "string",
            ),
        )
      )
        throw Error();
      const keys = new Set(
        batch.map((e) =>
          JSON.stringify([e.source.trim().toLowerCase(), e.eventId.trim()]),
        ),
      );
      if (keys.size !== batch.length) {
        fail(
          "Repeated source and reference in this file. Keep one event per reference.",
        );
        return;
      }
      setEvents(batch);
      const results: Row[] = [];
      for (const event of batch) {
        try {
          const row = (await request("importEvent", {
            organizationId: org,
            locationId: site,
            event,
            preview,
          })) as Row;
          results.push(row);
        } catch (e) {
          results.push({ status: "Check", error: (e as Error).message });
        }
        show([...results]);
      }
      if (!preview) refresh((v) => v + 1);
    } catch {
      fail(
        "Use one JSON event or an array of 1–100 events following the example.",
      );
    } finally {
      wait(false);
    }
  }
  return (
    <div className="imports">
      <button onClick={back} className="link" disabled={busy}>
        ← Workspace
      </button>
      <h2>External integrations</h2>
      <p>
        Import settled outlet sales or incoming stock receipts from another
        system. Events use the location’s posting date. Keep the same source and
        reference for retries.
      </p>
      {!location ? (
        <p>No assigned company locations.</p>
      ) : (
        <fieldset disabled={busy}>
          <label>
            Destination
            <select
              value={site}
              onChange={(e) => {
                select(e.target.value);
                reset("");
                save(undefined);
              }}
            >
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
          <details>
            <summary>JSON examples and API access</summary>
            <p>
              Use a current StockWeave user access token as a Bearer token. POST
              one event per request to <code>/api/v1/account/importEvent</code>{" "}
              on the Express API. Send preview true first. Set it to false only
              to post. This screen accepts just the event or a list of events.
            </p>
            <pre>
              {JSON.stringify(
                {
                  organizationId: org,
                  locationId: site,
                  preview: true,
                  event: examples[location.kind === "outlet" ? 0 : 1],
                },
                null,
                2,
              )}
            </pre>
            <p>
              Prices are in paise or cents. Enter tax and discount in basis
              points (500 means 5%). Use a unique eventId per source and
              location. Sales support up to 40 distinct SKUs. Use one reference
              per stock receipt line. Never paste tokens, card numbers or
              customer details.
            </p>
            <pre>{JSON.stringify(examples, null, 2)}</pre>
          </details>
          <section>
            <h3>Import events</h3>
            <label>
              JSON file · up to 1 MB
              <input
                type="file"
                accept=".json,application/json"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (!file) return;
                  reset("");
                  if (file.size > 1000000)
                    return fail("Choose a file under 1 MB.");
                  wait(true);
                  try {
                    reset(await file.text());
                  } catch {
                    fail("Could not open file.");
                  } finally {
                    wait(false);
                  }
                }}
              />
            </label>
            <label>
              Event JSON
              <textarea
                rows={7}
                value={text}
                maxLength={1000000}
                onChange={(e) => reset(e.target.value)}
              />
            </label>
            <button disabled={!text.trim()} onClick={() => run(true)}>
              Preview import
            </button>
            <p>
              Preview checks format, SKUs, prices and duplicate references.
              Stock and batch checks run when posting. Each event posts
              independently.
            </p>
            {error && <p role="alert">{error}</p>}
            {busy && <p role="status">Processing…</p>}
            {rows.map((r, i) => (
              <details key={i}>
                <summary>
                  {events[i].source} · {events[i].eventId} · {events[i].kind} ·{" "}
                  {r.status} {r.invoice && " #" + r.invoice} {r.error}
                </summary>
                <pre>{JSON.stringify(events[i], null, 2)}</pre>
              </details>
            ))}
            {rows.length === events.length &&
              rows.some((r) => r.status === "preview") &&
              rows.every((r) => !r.error) && (
                <button onClick={() => run(false)}>Post verified events</button>
              )}
          </section>
          <section>
            <div className="row">
              <h3>Latest 50 imports</h3>
              <button className="link" onClick={() => refresh((v) => v + 1)}>
                Refresh
              </button>
            </div>
            {history?.length === 0 && <p>No imports yet.</p>}
            {history?.map((h) => (
              <div key={h.result.id} className="line">
                {h.source} · {h.reference} · {h.kind}{" "}
                {h.result.invoice && "#" + h.result.invoice}
                <br />
                <small>
                  {new Date(h.posted).toLocaleString()} · {h.result.id}
                </small>
              </div>
            ))}
          </section>
        </fieldset>
      )}
    </div>
  );
}
