"use client";
import { useEffect, useState, type FormEvent } from "react";
import { download, printReport, type Report } from "./export-report";
import "./reports.css";
const titles = {
  management: "Management overview",
  inventory: "Inventory",
  sales: "Sales and refunds",
  forecast: "Demand forecast",
  impact: "Financial impact",
};
type Kind = keyof typeof titles;
type Variant = { id: string; sku: string; name: string };
function day(offset: number) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
}
function Preview({ report: r }: { report: Report }) {
  const [page, go] = useState(0),
    [error, fail] = useState(false);
  function exportFile(type: "csv" | "xlsx" | "pdf") {
    fail(false);
    try {
      if (type === "pdf") printReport(r);
      else download(r, type);
    } catch {
      fail(true);
    }
  }
  return (
    <section>
      <h3>{r.title}</h3>
      <p>{r.note}</p>
      <div className="reportMetrics">
        {r.summary.map((s) => (
          <strong key={s}>{s}</strong>
        ))}
      </div>
      <p>
        {r.rows.length} rows · Generated{" "}
        {new Date(r.generated).toLocaleString()}
      </p>
      {r.rows.length === 0 ? (
        <p>No matching records. Change the selection and try again.</p>
      ) : (
        <>
          <div className="row">
            <button onClick={() => exportFile("csv")}>Download CSV</button>
            <button onClick={() => exportFile("xlsx")}>Download Excel</button>
            <button onClick={() => exportFile("pdf")}>Print / Save PDF</button>
          </div>
          <p>
            Downloads include all rows. Select Save as PDF in your browser’s
            print dialog.
          </p>
          {error && (
            <p role="alert">
              Unable to export. Retry with a smaller selection.
            </p>
          )}
          <div
            className="reportGrid"
            tabIndex={0}
            role="region"
            aria-label="Report table"
          >
            <table>
              <thead>
                <tr>
                  {r.columns.map((c) => (
                    <th scope="col" key={c}>
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {r.rows.slice(page * 25, page * 25 + 25).map((row, i) => (
                  <tr key={i}>
                    {row.map((c, j) => (
                      <td key={j} data-label={r.columns[j]}>
                        {c === "" ? "—" : c}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {r.rows.length > 25 && (
            <div className="row">
              <button disabled={!page} onClick={() => go(page - 1)}>
                Previous
              </button>
              {page + 1} / {Math.ceil(r.rows.length / 25)}
              <button
                disabled={(page + 1) * 25 >= r.rows.length}
                onClick={() => go(page + 1)}
              >
                Next
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
export default function Reports({
  org,
  company,
  warehouse,
  sites,
  request,
  back,
}: {
  org: string;
  company: string;
  warehouse: boolean;
  sites: { id: string; name: string; kind: string }[];
  request: (action: string, data: object) => Promise<unknown>;
  back: () => void;
}) {
  const [type, choose] = useState<Kind>(warehouse ? "inventory" : "management"),
    [site, pick] = useState(""),
    [report, save] = useState<Report>(),
    [variants, load] = useState<Variant[]>(),
    [error, fail] = useState(""),
    [busy, wait] = useState(false),
    [retry, refresh] = useState(0);
  const history = type === "sales" || type === "management",
    predict = type === "forecast" || type === "impact";
  const locations = sites.filter((l) =>
    type === "inventory" ? l.kind !== "retailer" : l.kind === "outlet",
  );
  useEffect(() => {
    if (!predict) return;
    let active = true;
    request("forecastOptions", { organizationId: org })
      .then((result) => {
        if (active) load((result as { variants: Variant[] }).variants);
      })
      .catch(() => {
        if (active) fail("Could not load variants. Retry to refresh.");
      });
    return () => {
      active = false;
    };
  }, [predict, request, org, retry]);
  async function run(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    save(undefined);
    fail("");
    const from = String(f.get("from")),
      to = String(f.get("to"));
    if (
      history &&
      (from > to || Date.parse(to) - Date.parse(from) > 365 * 86400000)
    )
      return fail("Select a range of 1 to 366 days, earliest date first.");
    wait(true);
    try {
      const data = (await request("report", {
        organizationId: org,
        locationId: site || undefined,
        type,
        ...(history
          ? { from, to }
          : predict
            ? { variantId: f.get("variant"), horizon: Number(f.get("horizon")) }
            : {}),
      })) as Report | { issue: string };
      if ("issue" in data) fail(data.issue);
      else
        save({
          ...data,
          note: [
            company,
            locations.find((l) => l.id === site)?.name ??
              "All assigned locations",
            data.note,
          ].join(" · "),
        });
    } catch {
      fail(
        "Unable to generate report. Verify your access and selection, then retry.",
      );
    } finally {
      wait(false);
    }
  }
  return (
    <div className="reportCenter">
      <button className="link" onClick={back}>
        ← Workspace
      </button>
      <h2>Reports and exports</h2>
      <p>
        Review location data before sharing it. Reports include only locations
        within your access.
      </p>
      <form
        onSubmit={run}
        onChange={() => {
          save(undefined);
          fail("");
        }}
      >
        <fieldset disabled={busy}>
          <label>
            Report type
            <select
              value={type}
              onChange={(e) => {
                choose(e.target.value as Kind);
                pick("");
              }}
            >
              {Object.entries(titles)
                .filter(([k]) => !warehouse || k === "inventory")
                .map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
            </select>
          </label>
          <label>
            Location
            <select value={site} onChange={(e) => pick(e.target.value)}>
              <option value="">
                {type === "inventory"
                  ? "All assigned locations"
                  : "All assigned outlets"}
              </option>
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
          {history && (
            <>
              <label>
                From
                <input
                  type="date"
                  required
                  name="from"
                  defaultValue={day(-29)}
                />
              </label>
              <label>
                Through
                <input type="date" name="to" required defaultValue={day(0)} />
              </label>
            </>
          )}
          {predict && (
            <>
              <label>
                Product variant
                <select name="variant" required>
                  {variants?.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.sku} · {v.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Horizon
                <select name="horizon">
                  {[7, 14, 28].map((n) => (
                    <option key={n} value={n}>
                      {n} days
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
          <button disabled={predict && !variants?.length}>
            {busy ? "Generating…" : "Generate report"}
          </button>
        </fieldset>
      </form>
      {predict &&
        !variants &&
        (!error ? (
          <p>Loading products…</p>
        ) : (
          <button
            onClick={() => {
              fail("");
              refresh((n) => n + 1);
            }}
          >
            Retry
          </button>
        ))}
      {predict && variants?.length === 0 && (
        <p>Add an active product to run this report.</p>
      )}
      {error && <p role="alert">{error}</p>}
      {report && <Preview report={report} />}
    </div>
  );
}
