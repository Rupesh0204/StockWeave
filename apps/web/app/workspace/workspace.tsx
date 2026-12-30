"use client";
import Tasks, { type TaskLink } from "./tasks";
import Reports from "./reports";
import Integrations from "./integrations";
import Scenarios from "./scenarios";
import Assistant from "./assistant";
import Impact from "./impact";
import Signals from "./signals";
import Forecast from "./forecast";
import Quality from "./quality";
import Transfers, { type Draft } from "./transfers";
import Supply from "./supply";
import Alerts from "./alerts";
import Analytics from "./analytics";
import Simulator from "./simulator";
import Pos from "./pos";
import Inventory from "./inventory";
import Catalog from "./catalog";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { browser } from "../../lib/browser";
import Network from "./network";
import "./network.css";
import Brand from "../brand";
type Named = { id: string; name: string };
type Staff = Named & {
  role: string;
  active: boolean;
  regionId?: string;
  locationId?: string;
};
type Entry = { action: string; display_name?: string; happened_at: string };
type Overview = {
  name: string;
  organizations: (Named & { role: string })[];
  invitations: (Named & { role: string })[];
  history: Entry[];
};
type Team = {
  role: string;
  regions?: Named[];
  locations: (Named & { kind: string })[];
  members?: Staff[];
  pending?: { email: string; role: string; id: string; expires: string }[];
  history?: Entry[];
};
const roles = [
  "admin",
  "regional_manager",
  "branch_manager",
  "warehouse_manager",
  "cashier",
  "inventory_staff",
  "analyst",
];
const human = (text: string) => text.replaceAll("_", " ");
function RoleFields({ team, member }: { team: Team; member?: Staff }) {
  const [role, setRole] = useState(member?.role || "analyst");
  const sites = team.locations.filter(
    (l) =>
      role === "inventory_staff" ||
      (role === "warehouse_manager"
        ? ["warehouse", "factory", "distribution_center"].includes(l.kind)
        : l.kind === "outlet"),
  );
  return (
    <>
      <label>
        Role
        <select
          name="role"
          value={role}
          onChange={(e) => setRole(e.target.value)}
        >
          {roles
            .filter((r) => r !== "admin" || team.role === "owner")
            .map((r) => (
              <option key={r} value={r}>
                {human(r)}
              </option>
            ))}
        </select>
      </label>
      {role === "regional_manager" ? (
        <label>
          Region
          <select
            required
            name="regionId"
            defaultValue={member?.regionId || ""}
          >
            <option value="">Select region</option>
            {team.regions?.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </label>
      ) : (
        !["analyst", "admin"].includes(role) && (
          <label>
            Location
            <select
              required
              name="locationId"
              defaultValue={member?.locationId || ""}
            >
              <option value="">Select location</option>
              {sites.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
        )
      )}
    </>
  );
}
function Activity({ items }: { items: Entry[] }) {
  return (
    <details>
      <summary>Recent activity</summary>
      {items.map((item, i) => (
        <div className="row line" key={i}>
          <span>
            {item.display_name} {human(item.action)}
          </span>
          <small>{new Date(item.happened_at).toLocaleString()}</small>
        </div>
      ))}
    </details>
  );
}
export default function Workspace({ api }: { api: string }) {
  const [info, setInfo] = useState<Overview>();
  const [tasks, showTasks] = useState<TaskLink>();
  const [reports, showReports] = useState(false);
  const [imports, showImports] = useState(false);
  const [scenarios, showScenarios] = useState(false);
  const [assistant, showAssistant] = useState(false);
  const [impact, showImpact] = useState(false);
  const [signals, showSignals] = useState(false);
  const [forecast, showForecast] = useState(false);
  const [quality, showQuality] = useState(false);
  const [draft, openTransfers] = useState<Draft>();
  const [supply, showSupply] = useState(false);
  const [alerts, showAlerts] = useState(false);
  const [analytics, showAnalytics] = useState(false);
  const [sim, showSim] = useState(false);
  const [pos, showPos] = useState(false);
  const [inventory, showInventory] = useState(false);
  const [catalog, showCatalog] = useState(false);
  const [network, showNetwork] = useState(false);
  const [team, setTeam] = useState<Team>();
  const [org, select] = useState("");
  const [operator, identify] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, tell] = useState("");
  const [revision, reload] = useState(0);
  const request = useCallback(
    async (action: string, data: object = {}, expectedUser?: string) => {
      const {
        data: { session },
      } = await browser().auth.getSession();
      if (!session) {
        location.replace("/login");
        throw Error("Please sign in again.");
      }
      if (expectedUser && session.user.id !== expectedUser)
        throw Error("Sign in as the cashier who recorded this sale.");
      const response = await fetch(api + "/api/v1/account/" + action, {
        method: "POST",
        headers: {
          Authorization: "Bearer " + session.access_token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(data),
        signal: expectedUser ? AbortSignal.timeout(25000) : undefined,
        cache: "no-store",
      });
      if (
        !response.ok &&
        action.startsWith("task") &&
        response.status !== 401
      ) {
        const code = (await response.json()).error?.code;
        throw Error(
          code === "STALE_TASK"
            ? "This task changed. Review the updated discussion and retry."
            : response.status === 403
              ? "Check your access, assignment and alert status."
              : response.status === 409
                ? "There is already an active task for this alert."
                : response.status === 422
                  ? "Check the task fields and include a note for this action."
                  : "Could not load or save tasks. Refresh before retrying.",
        );
      }
      if (
        !response.ok &&
        action.startsWith("import") &&
        response.status !== 401
      ) {
        const code = (await response.json()).error?.code;
        throw Error(
          (
            {
              UNKNOWN_SKU: "Unknown or inactive SKU.",
              KEY_REUSED:
                "This reference already has different data. Check import history.",
              PRICE_CHANGED: "Price or currency does not match the catalog.",
              ACCESS_DENIED: "Check your role and location.",
              INSUFFICIENT: "Not enough sellable stock.",
              INVALID_INPUT: "Invalid data. Check the JSON template.",
              INVALID_SCOPE: "Check quantity, unit and expiry.",
              EXPIRY_CONFLICT: "Expiry conflicts with the existing batch.",
              SITE_INACTIVE: "This location is not operating.",
              RECALLED: "Batch is under recall.",
            } as Record<string, string>
          )[code] ||
            "Import unavailable. Retry with the same event references.",
        );
      }
      if (!response.ok && response.status !== 401 && action.startsWith("pos")) {
        const code = (await response.json()).error?.code;
        const errors: Record<string, string> = {
          RECALLED: "This batch has been recalled. Refresh your register.",
          PRICE_CHANGED:
            "Price or product changed. Remove the affected line and add it again.",
          INSUFFICIENT:
            "Insufficient sellable stock. Check the updated quantities.",
          OVER_RETURN:
            "Already reversed or above the remaining quantity. Reopen the receipt.",
          MIXED_CURRENCY: "Use one currency per transaction.",
          REVIEWED:
            "Return changed. Reopen the invoice to check the remaining refund.",
          ACCESS_DENIED:
            "This action requires access to this outlet or a manager.",
          SITE_INACTIVE: "This location is paused or closed.",
          INVALID_INPUT:
            "Check quantities, discount, tax and payment confirmation.",
          INVALID_SCOPE: "Check quantities and units.",
        };
        throw Object.assign(
          Error(
            errors[code] ||
              "Could not confirm this operation. Check receipts before retrying.",
          ),
          {
            rejected:
              [409, 422].includes(response.status) && code !== "KEY_REUSED",
          },
        );
      }
      if (
        !response.ok &&
        [
          "transfers",
          "transferUpdate",
          "quality",
          "qualityUpdate",
          "inventory",
          "stockHistory",
          "stockCheck",
          "stockMove",
        ].includes(action)
      ) {
        const code = (await response.json()).error?.code;
        const errors: Record<string, string> = {
          RECALLED:
            "This batch is under recall. Check Quality & recalls before proceeding.",
          ALREADY_EXISTS:
            "A recall is already active for this batch. Refresh for details.",
          COMMITTED:
            "This stock belongs to an active shipment. Use Transfers to cancel or receive it.",
          ROUTE: "This route is no longer configured.",
          CAPACITY:
            "The destination lacks room for this quantity, including approved transfers.",
          BATCH_CONFLICT:
            "The destination batch has a different expiry or cost. Check Inventory before dispatch.",
          KEY_REUSED: "This request was already used for another change.",
          SITE_INACTIVE: "This location is paused or closed.",
          STALE: "The balance or review changed. Refresh and try again.",
          ALREADY_OPEN: "This batch already exists. Use Receive stock.",
          EXPIRY_CONFLICT: "The expiry must match the existing batch.",
          EXPIRED: "Expired stock cannot be allocated.",
          INSUFFICIENT: "Insufficient stock in the selected condition.",
          ACCESS_DENIED: "This action is outside your access.",
          INVALID_INPUT: "Check the quantity, batch and reason.",
          INVALID_SCOPE:
            "Check the expiry date and quantity. Only kg and litre allow fractional amounts.",
        };
        if (response.status !== 401)
          throw Error(
            (action === "qualityUpdate" && code === "STALE"
              ? "Batch changed. Refresh and review quantities. Reject stale disposal requests and submit a new one."
              : "") ||
              (action === "transferUpdate" &&
                (
                  {
                    ACCESS_DENIED:
                      "Check your role. Only another authorized manager can approve.",
                    INSUFFICIENT:
                      "Not enough stock after minimum and expiry checks.",
                    STALE:
                      "Transfer changed. Refresh to see its latest status.",
                    INVALID_SCOPE:
                      "Check batch quantities, disputed balance and note.",
                    EXPIRED:
                      "Batch expires before arrival. Cancel the reservation and request again.",
                  } as Record<string, string>
                )[code]) ||
              errors[code] ||
              "Inventory is unavailable. Retry the same request.",
          );
      }
      if (response.status === 401) location.replace("/login");
      if (!response.ok && action.startsWith("signal"))
        throw Error(
          response.status === 403
            ? "Access denied for this demand report."
            : "Could not load demand signals. Check the services and retry.",
        );
      if (!response.ok && action.startsWith("forecast"))
        throw Error(
          response.status === 403
            ? "You don’t have access to this forecast."
            : response.status === 422
              ? "Check the outlet and variant, then retry."
              : "Forecast unavailable. Check the API and intelligence service, then retry.",
        );
      if (
        !response.ok &&
        [
          "category",
          "catalog",
          "saveProduct",
          "productStatus",
          "importProducts",
        ].includes(action)
      ) {
        const code = (await response.json()).error?.code;
        throw Error(
          code === "UNIT_IN_USE"
            ? "This product already has inventory. Keep its original unit."
            : code === "STALE_PRODUCT"
              ? "Product changed. Return to the workspace and reopen the catalog."
              : response.status === 409
                ? "Duplicate SKU, barcode or category. No changes saved."
                : response.status === 403
                  ? "You no longer have permission for this action."
                  : response.status === 422
                    ? "Check names, SKU format, variant count and prices."
                    : "Catalog unavailable. Please try again.",
        );
      }
      if (!response.ok)
        throw Error(
          (
            {
              403: "Access denied. Check your membership or invitation.",
              409: "This entry already exists. Check the name or membership.",
              422: "Check your entries, time zone and location assignments. Routes need two different sites.",
            } as Record<number, string>
          )[response.status] || "Could not load your account. Try again.",
        );
      return (await response.json()).data;
    },
    [api],
  );
  useEffect(() => {
    const auth = browser().auth;
    const {
      data: { subscription },
    } = auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT") location.replace("/login");
      if (session) {
        identify(session.user.id);
        setEmail(session.user.email || "");
      }
    });
    return () => subscription.unsubscribe();
  }, []);
  useEffect(() => {
    let active = true;
    async function load() {
      const overview: Overview = await request("overview");
      if (!active) return;
      setInfo(overview);
      const selected =
        overview.organizations.find((o) => o.id === org)?.id ||
        overview.organizations[0]?.id ||
        "";
      if (selected !== org) {
        select(selected);
        return;
      }
      if (selected) {
        const result = await request("workspace", { organizationId: selected });
        if (active) setTeam(result);
      }
    }
    load().catch((e) => {
      if (active) {
        setTeam(undefined);
        showAssistant(false);
        tell(e.message);
      }
    });
    return () => {
      active = false;
    };
  }, [request, revision, org]);
  async function act(action: string, data: object, form?: HTMLFormElement) {
    setBusy(true);
    tell("");
    try {
      const result = await request(action, data);
      form?.reset();
      if (action === "create" || action === "accept")
        select(result.organizationId);
      setTeam(undefined);
      showAssistant(false);
      reload((v) => v + 1);
      tell(
        action === "invite"
          ? "Invitation saved. Ask your colleague to sign in with that email within seven days."
          : "Changes saved.",
      );
    } catch (e) {
      tell((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function submit(action: string, extra: object = {}) {
    return (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      void act(
        action,
        { ...Object.fromEntries(new FormData(e.currentTarget)), ...extra },
        e.currentTarget,
      );
    };
  }
  async function logout() {
    const { error } = await browser().auth.signOut({ scope: "local" });
    if (error) tell(error.message);
    else location.replace("/login");
  }
  const current = info?.organizations.find((o) => o.id === org);
  return (
    <main className="workspace">
      <header className="row">
        <Brand />
        <button className="link" onClick={logout}>
          Sign out
        </button>
      </header>
      {notice && (
        <p className="notice" role="status">
          {notice}{" "}
          <button
            className="link"
            onClick={() => {
              tell("");
              reload((v) => v + 1);
            }}
          >
            Refresh
          </button>
        </p>
      )}
      {!info ? (
        !notice && <p>Loading your workspace…</p>
      ) : (
        <fieldset disabled={busy}>
          <div className="row">
            <h1>{current?.name || "Your workspace"}</h1>
            {info.organizations.length > 1 && (
              <select
                aria-label="Organization"
                value={org}
                onChange={(e) => {
                  setTeam(undefined);
                  showAssistant(false);
                  showImpact(false);
                  showSignals(false);
                  showForecast(false);
                  showQuality(false);
                  openTransfers(undefined);
                  showSupply(false);
                  showReports(false);
                  showImports(false);
                  showScenarios(false);
                  showTasks(undefined);
                  showAlerts(false);
                  showAnalytics(false);
                  showSim(false);
                  showPos(false);
                  showInventory(false);
                  showCatalog(false);
                  showNetwork(false);
                  select(e.target.value);
                }}
              >
                {info.organizations.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            )}
          </div>
          {team && current && tasks ? (
            <Tasks
              key={org}
              org={org}
              request={request}
              link={tasks}
              back={() => showTasks(undefined)}
            />
          ) : team && current && reports ? (
            <Reports
              org={org}
              key={org}
              company={current.name}
              sites={team.locations}
              warehouse={team.role === "warehouse_manager"}
              request={request}
              back={() => showReports(false)}
            />
          ) : team && current && imports ? (
            <Integrations
              key={org}
              org={org}
              sites={team.locations}
              request={request}
              back={() => showImports(false)}
            />
          ) : team && current && scenarios ? (
            <Scenarios
              org={org}
              key={org}
              request={request}
              back={() => showScenarios(false)}
            />
          ) : team && current && assistant ? (
            <Assistant
              key={org}
              org={org}
              request={request}
              back={() => showAssistant(false)}
            />
          ) : team && current && impact ? (
            <Impact
              plan={
                team.role === "analyst"
                  ? undefined
                  : (d) => {
                      showImpact(false);
                      openTransfers(d);
                    }
              }
              key={org}
              org={org}
              request={request}
              back={() => showImpact(false)}
            />
          ) : team && current && signals ? (
            <Signals
              key={org}
              org={org}
              request={request}
              back={() => showSignals(false)}
            />
          ) : team && current && forecast ? (
            <Forecast
              key={org}
              org={org}
              request={request}
              back={() => showForecast(false)}
            />
          ) : team && current && team.role !== "cashier" && quality ? (
            <Quality
              key={org}
              org={org}
              request={request}
              back={() => showQuality(false)}
            />
          ) : team && current && draft ? (
            <Transfers
              key={org}
              org={org}
              request={request}
              draft={draft}
              back={() => openTransfers(undefined)}
            />
          ) : team && current && supply ? (
            <Supply
              plan={
                team.role === "analyst"
                  ? undefined
                  : (d) => {
                      showSupply(false);
                      openTransfers(d);
                    }
              }
              key={org}
              org={org}
              request={request}
              back={() => showSupply(false)}
            />
          ) : team && current && team.role !== "cashier" && alerts ? (
            <Alerts
              key={org}
              org={org}
              request={request}
              open
              task={showTasks}
              toggle={() => showAlerts(false)}
            />
          ) : team && current && analytics ? (
            <Analytics
              key={org}
              org={org}
              sites={team.locations}
              request={request}
              back={() => showAnalytics(false)}
            />
          ) : team && current && sim ? (
            <Simulator key={org} back={() => showSim(false)} />
          ) : team && current && pos ? (
            <Pos
              operator={operator}
              key={org}
              org={org}
              sites={team.locations}
              request={request}
              back={() => showPos(false)}
            />
          ) : team && current && inventory ? (
            <Inventory
              key={org}
              org={org}
              sites={team.locations}
              request={request}
              back={() => showInventory(false)}
            />
          ) : team && current && catalog ? (
            <Catalog
              key={org}
              org={org}
              request={request}
              back={() => {
                showCatalog(false);
                reload((v) => v + 1);
              }}
            />
          ) : team?.members && current && network ? (
            <Network
              key={org}
              org={org}
              request={request}
              refresh={() => reload((v) => v + 1)}
              team={() => showNetwork(false)}
            />
          ) : (
            <>
              <nav className="modules" aria-label="Workspace tools">
                {team &&
                  current &&
                  [
                    "owner",
                    "admin",
                    "analyst",
                    "regional_manager",
                    "branch_manager",
                    "warehouse_manager",
                  ].includes(team.role) && (
                    <div className="row">
                      <button
                        onClick={() => {
                          tell("");
                          showReports(true);
                        }}
                      >
                        Reports and exports →
                      </button>
                      <small>
                        Review business performance and download reports
                      </small>
                    </div>
                  )}
                {team &&
                  current &&
                  [
                    "owner",
                    "admin",
                    "regional_manager",
                    "branch_manager",
                    "warehouse_manager",
                  ].includes(team.role) && (
                    <div className="row">
                      <button
                        onClick={() => {
                          tell("");
                          showImports(true);
                        }}
                      >
                        External integrations →
                      </button>
                      <small>Preview and import sales and stock receipts</small>
                    </div>
                  )}
                {team &&
                  current &&
                  [
                    "owner",
                    "admin",
                    "analyst",
                    "regional_manager",
                    "branch_manager",
                  ].includes(team.role) && (
                    <div className="row">
                      <button
                        onClick={() => {
                          tell("");
                          showScenarios(true);
                        }}
                      >
                        What-if planning →
                      </button>
                      <small>
                        Test demand changes, delivery delays and recovery plans
                      </small>
                    </div>
                  )}
                {team && current && team.role !== "cashier" && (
                  <div className="row">
                    <button
                      onClick={() => {
                        tell("");
                        showTasks({});
                      }}
                    >
                      Team tasks →
                    </button>
                    <small>
                      Assign work, discuss blockers and review escalations
                    </small>
                  </div>
                )}
                {team &&
                  current &&
                  [
                    "owner",
                    "admin",
                    "analyst",
                    "regional_manager",
                    "branch_manager",
                  ].includes(team.role) && (
                    <div className="row">
                      <button
                        onClick={() => {
                          tell("");
                          showAssistant(true);
                        }}
                      >
                        Ask StockWeave →
                      </button>
                      <small>Ask about stock, demand and revenue risk</small>
                    </div>
                  )}
                {team &&
                  current &&
                  [
                    "owner",
                    "admin",
                    "analyst",
                    "regional_manager",
                    "branch_manager",
                  ].includes(team.role) && (
                    <div className="row">
                      <button
                        onClick={() => {
                          tell("");
                          showImpact(true);
                        }}
                      >
                        Business impact →
                      </button>
                      <small>
                        Compare shortages, revenue at risk and stock needs
                      </small>
                    </div>
                  )}
                {team &&
                  current &&
                  [
                    "owner",
                    "admin",
                    "analyst",
                    "regional_manager",
                    "branch_manager",
                  ].includes(team.role) && (
                    <div className="row">
                      <button
                        onClick={() => {
                          tell("");
                          showSignals(true);
                        }}
                      >
                        Demand signals →
                      </button>
                      <small>
                        Spot sales spikes, slowdowns and regional patterns
                      </small>
                    </div>
                  )}
                {team &&
                  current &&
                  [
                    "owner",
                    "admin",
                    "analyst",
                    "regional_manager",
                    "branch_manager",
                  ].includes(team.role) && (
                    <div className="row">
                      <button
                        onClick={() => {
                          tell("");
                          showForecast(true);
                        }}
                      >
                        Demand forecast →
                      </button>
                      <small>
                        Estimate daily unit sales and compare forecast accuracy
                      </small>
                    </div>
                  )}
                {team && current && team.role !== "cashier" && (
                  <div className="row">
                    <button
                      onClick={() => {
                        tell("");
                        showQuality(true);
                      }}
                    >
                      Quality & recalls →
                    </button>
                    <small>
                      Inspect batches, review defects and manage recalls
                    </small>
                  </div>
                )}
                {team &&
                  current &&
                  [
                    "owner",
                    "admin",
                    "regional_manager",
                    "branch_manager",
                    "warehouse_manager",
                  ].includes(team.role) && (
                    <div className="row">
                      <button
                        onClick={() => {
                          tell("");
                          openTransfers({});
                        }}
                      >
                        Transfers →
                      </button>
                      <small>
                        Request stock, dispatch shipments and record deliveries
                      </small>
                    </div>
                  )}
                {team &&
                  current &&
                  [
                    "owner",
                    "admin",
                    "regional_manager",
                    "branch_manager",
                    "warehouse_manager",
                    "analyst",
                  ].includes(team.role) && (
                    <div className="row">
                      <button
                        onClick={() => {
                          tell("");
                          showSupply(true);
                        }}
                      >
                        Supply map →
                      </button>
                      <small>
                        Locate stock and compare replenishment routes
                      </small>
                    </div>
                  )}
                {team && current && team.role !== "cashier" && (
                  <Alerts
                    key={org}
                    org={org}
                    request={request}
                    open={false}
                    toggle={() => {
                      tell("");
                      showAlerts(true);
                    }}
                  />
                )}
                {team &&
                  current &&
                  [
                    "owner",
                    "admin",
                    "analyst",
                    "branch_manager",
                    "regional_manager",
                  ].includes(team.role) && (
                    <div className="row">
                      <button
                        onClick={() => {
                          tell("");
                          showAnalytics(true);
                        }}
                      >
                        Business analytics →
                      </button>
                      <small>
                        Compare outlets, sales, returns and closing stock
                      </small>
                    </div>
                  )}
                {team &&
                  current &&
                  [
                    "owner",
                    "admin",
                    "regional_manager",
                    "branch_manager",
                    "cashier",
                  ].includes(team.role) && (
                    <div className="row mt-5">
                      <button
                        onClick={() => {
                          tell("");
                          showPos(true);
                        }}
                      >
                        Point of sale →
                      </button>
                      <small>Checkout, labels, invoices and returns</small>
                    </div>
                  )}
                {team && current && (
                  <div className="row mt-5">
                    <button
                      onClick={() => {
                        tell("");
                        showInventory(true);
                      }}
                    >
                      Inventory →
                    </button>
                    <small>Stock levels, receipts, batches and counts</small>
                  </div>
                )}
                {team && current && (
                  <div className="row mt-5">
                    <button
                      onClick={() => {
                        tell("");
                        showCatalog(true);
                      }}
                    >
                      Product catalog →
                    </button>
                    <small>Products, variants and prices</small>
                  </div>
                )}
                {team && current && (
                  <div className="row mt-5">
                    <button
                      onClick={() => {
                        tell("");
                        showSim(true);
                      }}
                    >
                      Demand simulator →
                    </button>
                    <small>
                      Explore seasonal sales and stock shortages with synthetic
                      data
                    </small>
                  </div>
                )}
                {team?.members && current && (
                  <div className="row mt-5">
                    <button
                      onClick={() => {
                        tell("");
                        showNetwork(true);
                      }}
                    >
                      Manage network →
                    </button>
                    <small>
                      Regions, locations, supply routes and settings
                    </small>
                  </div>
                )}
              </nav>
              <div className="columns">
                <div>
                  {info.invitations.map((i) => (
                    <section key={i.id}>
                      <h2>{i.name}</h2>
                      <p>You’re invited as {human(i.role)}.</p>
                      <button
                        onClick={() => act("accept", { invitationId: i.id })}
                      >
                        Accept invitation
                      </button>
                    </section>
                  ))}
                  {!org && (
                    <section>
                      <h2>Join a team</h2>
                      <p>
                        Invitations sent to {email} appear here. Ask your
                        administrator to invite that address or start your own
                        organization.
                      </p>
                    </section>
                  )}
                  {team && (
                    <>
                      <section>
                        <h2>Location access</h2>
                        <p>Your role · {human(team.role)}</p>
                        {team.locations.map((l) => (
                          <div className="row line" key={l.id}>
                            {l.name}
                            <small>{human(l.kind)}</small>
                          </div>
                        ))}
                        {!team.locations.length && (
                          <p>No locations assigned yet.</p>
                        )}
                      </section>
                      {team.members && (
                        <>
                          <section>
                            <h2>Invite an employee</h2>
                            <p>
                              Invitations appear in the employee’s account for
                              seven days. No email is sent.
                            </p>
                            <form
                              onSubmit={submit("invite", {
                                organizationId: org,
                              })}
                            >
                              <label>
                                Work email
                                <input name="email" required type="email" />
                              </label>
                              <RoleFields team={team} />
                              <button>Create invitation</button>
                            </form>
                            {team.pending?.map((i) => (
                              <div key={i.id} className="row line">
                                {i.email} · {human(i.role)}
                                <button
                                  className="link"
                                  onClick={() =>
                                    act("revoke", {
                                      organizationId: org,
                                      invitationId: i.id,
                                    })
                                  }
                                >
                                  Revoke
                                </button>
                              </div>
                            ))}
                          </section>
                          <section>
                            <h2>Team members</h2>
                            {team.members.map((m) => (
                              <div className="line" key={m.id}>
                                <strong>{m.name}</strong> · {human(m.role)}{" "}
                                {!m.active && "· Disabled"}
                                {m.role !== "owner" &&
                                  (team.role === "owner" ||
                                    m.role !== "admin") && (
                                    <details>
                                      <summary>Manage access</summary>
                                      <form
                                        onSubmit={submit("assign", {
                                          organizationId: org,
                                          userId: m.id,
                                        })}
                                      >
                                        <RoleFields team={team} member={m} />
                                        <button>Save role</button>
                                      </form>
                                      <button
                                        className="link"
                                        onClick={() => {
                                          if (
                                            !m.active ||
                                            confirm(
                                              "Disable this membership and cancel their outstanding invitations?",
                                            )
                                          )
                                            void act(
                                              m.active ? "disable" : "enable",
                                              {
                                                organizationId: org,
                                                userId: m.id,
                                              },
                                            );
                                        }}
                                      >
                                        {m.active
                                          ? "Disable access"
                                          : "Restore access"}
                                      </button>
                                    </details>
                                  )}
                              </div>
                            ))}
                          </section>
                        </>
                      )}
                      {team.history && (
                        <section>
                          <Activity items={team.history} />
                        </section>
                      )}
                    </>
                  )}
                </div>
                <div>
                  <section>
                    <h2>My profile</h2>
                    <p>{email}</p>
                    <form onSubmit={submit("profile")}>
                      <label>
                        Display name
                        <input
                          key={info.name}
                          required
                          maxLength={100}
                          defaultValue={info.name}
                          name="name"
                        />
                      </label>
                      <button>Save profile</button>
                    </form>
                    <a href="/forgot-password">Reset password</a>
                    <Activity items={info.history} />
                  </section>
                  <section>
                    <h2>Create organization</h2>
                    <form onSubmit={submit("create")}>
                      <label>
                        Organization name
                        <input name="name" maxLength={100} required />
                      </label>
                      <button>Create workspace</button>
                    </form>
                  </section>
                </div>
              </div>
            </>
          )}{" "}
        </fieldset>
      )}
      <footer>
        <small>StockWeave — Your Business Impact Partner</small>
      </footer>
    </main>
  );
}
