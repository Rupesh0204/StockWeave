import { Pages, useView } from "./lists";
import { Status } from "./profile";
import { useState, useEffect, type FormEvent } from "react";
type Region = { id: string; name: string };
type Site = Region & {
  kind: string;
  address: string;
  regionId: string;
  capacity: number | null;
  latitude: number | null;
  longitude: number | null;
  opens: string;
  closes: string;
  cutoff: string;
  days: number[];
  timezone: string;
  status: string;
};
type NetworkData = {
  settings: { name: string; currency: string; timezone: string };
  regions: Region[];
  locations: Site[];
  links: { sourceId: string; destinationId: string; hours: number }[];
};
type Props = {
  org: string;
  request: (action: string, data: object) => Promise<NetworkData>;
  refresh: () => void;
  team: () => void;
};
const kinds: Record<string, string> = {
  outlet: "Outlet",
  warehouse: "Warehouse",
  factory: "Factory",
  distribution_center: "Distribution center",
  retailer: "Independent retailer",
};
const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const panels = ["Locations", "Supply routes", "Regions", "Settings"] as const;
type Panel = (typeof panels)[number];
export default function Network({ org, request, refresh, team }: Props) {
  const [data, setData] = useState<NetworkData>();
  const [panel, switchPanel] = useState<Panel>("Locations");
  const [editor, edit] = useState<Site | null | undefined>();
  const [region, setRegion] = useView("network.region", "");
  const [search, find] = useView("network.search", "");
  const [notice, tell] = useState("");
  const [saving, save] = useState(false);
  const [revision, reload] = useState(0);
  useEffect(() => {
    let current = true;
    request("network", { organizationId: org })
      .then((value) => {
        if (current) setData(value);
      })
      .catch((err) => {
        if (current) {
          setData(undefined);
          tell(err.message);
        }
      });
    return () => {
      current = false;
    };
  }, [request, org, revision]);
  function navigate(tab: Panel) {
    switchPanel(tab);
    edit(undefined);
    tell("");
  }
  async function write(
    action: string,
    payload: object,
    form?: HTMLFormElement,
  ) {
    save(true);
    tell("");
    try {
      await request(action, { organizationId: org, ...payload });
      form?.reset();
      edit(undefined);
      setRegion("");
      find("");
      refresh();
      reload((v) => v + 1);
      tell(action === "unlink" ? "Route removed." : "Changes saved.");
    } catch (err) {
      tell((err as Error).message);
    } finally {
      save(false);
    }
  }
  function submit(action: string, extra: object = {}) {
    return (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      const fields = new FormData(e.currentTarget);
      const payload: Record<string, unknown> = {
        ...Object.fromEntries(fields),
        ...extra,
      };
      for (const key of ["capacity", "latitude", "longitude", "hours"])
        if (key in payload)
          payload[key] = payload[key] === "" ? null : Number(payload[key]);
      if (action === "location") {
        payload.days = fields.getAll("days").map(Number);
        const { opens, closes, cutoff, latitude, longitude } = payload;
        if (!fields.has("days"))
          return tell("Choose at least one working day.");
        if ((latitude === null) !== (longitude === null))
          return tell("Enter both coordinates or leave both blank.");
        if (
          String(opens) >= String(closes) ||
          String(cutoff) < String(opens) ||
          String(cutoff) > String(closes)
        )
          return tell(
            "Opening must precede closing. Set dispatch within those hours.",
          );
      }
      void write(action, payload, e.currentTarget);
    };
  }
  if (!data)
    return (
      <section>
        <p role="status">{notice || "Loading locations…"}</p>
        {notice && <button onClick={() => reload((v) => v + 1)}>Retry</button>}
      </section>
    );
  const { locations, links, regions, settings } = data;
  const site = (id: string) => locations.find((l) => l.id === id);
  const regionName = (id: string) => regions.find((r) => r.id === id)?.name;
  const visible = locations.filter(
    (l) =>
      (!region || l.regionId === region) &&
      [l.name, l.address, kinds[l.kind], l.status]
        .join(" ")
        .toLowerCase()
        .includes(search.toLowerCase()),
  );
  const sources = locations.filter((l) => l.kind !== "retailer");
  return (
    <fieldset className="network" disabled={saving}>
      <div className="networkSummary">
        {[
          ["Regions", regions.length],
          [
            "Operating locations",
            locations.filter((l) => l.status === "operating").length,
          ],
          [
            "Retail partners",
            locations.filter((l) => l.kind === "retailer").length,
          ],
          ["Supply routes", links.length],
        ].map(([label, num]) => (
          <div key={label}>
            <span>{label}</span>
            <strong>{num}</strong>
          </div>
        ))}
      </div>
      <nav aria-label="Network sections">
        {panels.map((p) => (
          <button
            key={p}
            aria-pressed={panel === p}
            onClick={() => navigate(p)}
          >
            {p}
          </button>
        ))}
        <button onClick={team}>Team & profile</button>
      </nav>
      <datalist id="zones">
        {Array.from(
          new Set([
            "Asia/Kolkata",
            "UTC",
            ...Intl.supportedValuesOf("timeZone"),
          ]),
        ).map((z) => (
          <option key={z} value={z} />
        ))}
      </datalist>
      {notice && (
        <p role="status" className="notice">
          {notice}
        </p>
      )}
      {panel === "Settings" && (
        <section>
          <h2>Organization settings</h2>
          <p>
            Default time zone applies to new locations. Currency sets the
            reporting unit.
          </p>
          <form
            className="networkForm"
            key={settings.name + settings.currency + settings.timezone}
            onSubmit={submit("settings")}
          >
            <label>
              Organization name
              <input
                name="name"
                defaultValue={settings.name}
                maxLength={100}
                required
              />
            </label>
            <label>
              Currency
              <select name="currency" defaultValue={settings.currency}>
                <option>INR</option>
                <option>USD</option>
              </select>
            </label>
            <label>
              Default time zone
              <input
                name="timezone"
                list="zones"
                defaultValue={settings.timezone}
                required
              />
            </label>
            <button>Save settings</button>
          </form>
        </section>
      )}
      {panel === "Regions" && (
        <section>
          <h2>Regions</h2>
          <p>Group locations by the area a regional manager oversees.</p>
          <form className="inlineForm" onSubmit={submit("region")}>
            <label>
              New region
              <input
                name="name"
                required
                maxLength={100}
                placeholder="e.g. Gujarat"
              />
            </label>
            <button>Add region</button>
          </form>
          {regions.map((r) => (
            <form
              key={r.id + r.name}
              className="inlineForm line"
              onSubmit={submit("region", { id: r.id })}
            >
              <label>
                Region · {locations.filter((l) => l.regionId === r.id).length}{" "}
                locations
                <input
                  name="name"
                  required
                  maxLength={100}
                  defaultValue={r.name}
                />
              </label>
              <button>Rename</button>
            </form>
          ))}
        </section>
      )}
      {panel === "Locations" && editor === undefined && (
        <section>
          <div className="row">
            <h2>Location directory</h2>
            {regions.length > 0 && (
              <button onClick={() => edit(null)}>+ Add location</button>
            )}
          </div>
          {!regions.length ? (
            <>
              <p>
                Start with a region, then add your first store, warehouse or
                supplier.
              </p>
              <button onClick={() => navigate("Regions")}>
                Set up regions
              </button>
            </>
          ) : (
            <>
              <div className="inlineForm">
                <input
                  type="search"
                  aria-label="Search locations"
                  placeholder="Search by name, type, address or status"
                  value={search}
                  onChange={(e) => find(e.target.value)}
                />
                <select
                  aria-label="Filter by region"
                  value={region}
                  onChange={(e) => setRegion(e.target.value)}
                >
                  <option value="">All regions</option>
                  {regions.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </div>
              {!visible.length && (
                <p>
                  {locations.length
                    ? "No locations match these filters."
                    : "No locations yet."}
                </p>
              )}
              <Pages
                title="Locations"
                size={12}
                key={region + search}
                rows={visible}
              >
                {(l) => (
                  <div className="site line" key={l.id}>
                    <div>
                      <strong>{l.name}</strong>
                      <small>
                        {regionName(l.regionId)} · {kinds[l.kind]}
                      </small>
                    </div>
                    <div>
                      {l.opens} – {l.closes}
                      <small>
                        {l.timezone} · Dispatch by {l.cutoff}
                      </small>
                    </div>
                    <div>
                      {l.capacity === null
                        ? "Not set"
                        : l.capacity.toLocaleString()}
                      <small>Capacity in units</small>
                    </div>
                    <Status value={l.status} />
                    <button
                      className="link"
                      onClick={() => edit(l)}
                      aria-label={"Edit " + l.name}
                    >
                      Edit
                    </button>
                  </div>
                )}
              </Pages>
            </>
          )}
        </section>
      )}
      {panel === "Locations" && editor !== undefined && (
        <section>
          <div className="row">
            <h2>{editor ? "Edit location" : "New location"}</h2>
            <button className="link" onClick={() => edit(undefined)}>
              Cancel
            </button>
          </div>
          <p>
            Retailers are external partners. Location type stays fixed after
            creation to protect existing employee assignments.
          </p>
          <form
            className="networkForm"
            onSubmit={submit(
              "location",
              editor ? { id: editor.id, kind: editor.kind } : {},
            )}
          >
            <label>
              Location name
              <input
                name="name"
                required
                maxLength={100}
                defaultValue={editor?.name}
              />
            </label>
            <label>
              Type
              <select
                name="kind"
                disabled={!!editor}
                defaultValue={editor?.kind}
              >
                {Object.entries(kinds).map(([k, v]) => (
                  <option value={k} key={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Region
              <select
                name="regionId"
                defaultValue={editor?.regionId || region || regions[0]?.id}
              >
                {regions.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Street address
              <input
                name="address"
                maxLength={350}
                defaultValue={editor?.address}
              />
            </label>
            <label>
              Latitude
              <input
                type="number"
                name="latitude"
                step="any"
                min="-90"
                max="90"
                defaultValue={editor?.latitude ?? ""}
              />
            </label>
            <label>
              Longitude
              <input
                type="number"
                name="longitude"
                step="any"
                min="-180"
                max="180"
                defaultValue={editor?.longitude ?? ""}
              />
            </label>
            <label>
              Storage capacity (units)
              <input
                type="number"
                name="capacity"
                min="0"
                max="2147483647"
                defaultValue={editor?.capacity ?? ""}
              />
            </label>
            <label>
              Status
              <select name="status" defaultValue={editor?.status}>
                <option value="operating">Operating</option>
                <option value="paused">Paused</option>
                <option value="maintenance">Under maintenance</option>
                <option value="closed">Closed</option>
              </select>
            </label>
            <label>
              Time zone
              <input
                name="timezone"
                list="zones"
                required
                defaultValue={editor?.timezone || settings.timezone}
              />
            </label>
            {(["opens", "cutoff", "closes"] as const).map((key, i) => (
              <label key={key}>
                {["Opens", "Last dispatch", "Closes"][i]}
                <input
                  required
                  type="time"
                  name={key}
                  defaultValue={editor?.[key] || ["09:00", "16:00", "18:00"][i]}
                />
              </label>
            ))}
            <fieldset className="week">
              <legend>Working days</legend>
              {weekdays.map((day, i) => (
                <label key={day}>
                  <input
                    type="checkbox"
                    name="days"
                    value={i + 1}
                    defaultChecked={
                      editor ? editor.days.includes(i + 1) : i < 6
                    }
                  />
                  {day}
                </label>
              ))}
            </fieldset>
            <button>Save location</button>
          </form>
        </section>
      )}
      {panel === "Supply routes" && (
        <section>
          <h2>Supply routes</h2>
          <p>
            Enter the usual travel time between two locations. Saving the same
            pair updates its hours.
          </p>
          {locations.length < 2 || !sources.length ? (
            <p>Add a company location and a destination first.</p>
          ) : (
            <form className="networkForm" onSubmit={submit("route")}>
              {["sourceId", "destinationId"].map((key, i) => (
                <label key={key}>
                  {i ? "Destination" : "Source"}
                  <select required name={key} defaultValue="">
                    <option value="">Choose location</option>
                    {(i ? locations : sources).map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name} · {regionName(l.regionId)}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
              <label>
                Transit time (hours)
                <input name="hours" type="number" min="1" max="8760" required />
              </label>
              <button>Save route</button>
            </form>
          )}
          <Pages title="Routes" size={15} rows={links}>
            {(l) => (
              <div className="row line" key={l.sourceId + l.destinationId}>
                <strong>
                  {site(l.sourceId)?.name} → {site(l.destinationId)?.name}
                </strong>
                <span>
                  {l.hours} h ·{" "}
                  {[l.sourceId, l.destinationId].every(
                    (id) => site(id)?.status === "operating",
                  )
                    ? "Available"
                    : "Suspended"}
                </span>
                <button
                  className="link"
                  onClick={() => {
                    if (confirm("Remove this supply route?"))
                      void write("unlink", {
                        sourceId: l.sourceId,
                        destinationId: l.destinationId,
                      });
                  }}
                >
                  Remove
                </button>
              </div>
            )}
          </Pages>
        </section>
      )}
    </fieldset>
  );
}
