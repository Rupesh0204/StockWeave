"use client";
import { LiveStock } from "./live-stock";
import { type TaskLink } from "./tasks";

import {
  Availability,
  Status,
  ProfileFields,
  type WorkDetails,
} from "./profile";
import EmailCheck from "./email-check";
import { createReadPool, recoveryMessage } from "./requests";
import { ViewScope, Pages } from "./lists";
import Shell from "./shell";
import Dashboard from "./dashboard";
import { modules, initials, type Page, type Navigate } from "./navigation";
import { Help } from "./help";
import dynamic from "next/dynamic";

import { type Draft } from "./transfers";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { browser } from "../../lib/browser";

import "./network.css";
import Brand from "../brand";
function Loading() {
  return (
    <div role="status" className="swLoading">
      <b>Loading workspace…</b>
      <div />
      <div />
      <div />
    </div>
  );
}
const Tasks = dynamic(() => import("./tasks"), { loading: Loading });
const Reports = dynamic(() => import("./reports"), { loading: Loading });
const Integrations = dynamic(() => import("./integrations"), {
  loading: Loading,
});
const Scenarios = dynamic(() => import("./scenarios"), { loading: Loading });
const Impact = dynamic(() => import("./impact"), { loading: Loading });
const Signals = dynamic(() => import("./signals"), { loading: Loading });
const Forecast = dynamic(() => import("./forecast"), { loading: Loading });
const Quality = dynamic(() => import("./quality"), { loading: Loading });
const Transfers = dynamic(() => import("./transfers"), { loading: Loading });
const Supply = dynamic(() => import("./supply"), { loading: Loading });
const Alerts = dynamic(() => import("./alerts"), { loading: Loading });
const Analytics = dynamic(() => import("./analytics"), { loading: Loading });
const Simulator = dynamic(() => import("./simulator"), { loading: Loading });
const Pos = dynamic(() => import("./pos"), { loading: Loading });
const Inventory = dynamic(() => import("./inventory"), { loading: Loading });
const Catalog = dynamic(() => import("./catalog"), { loading: Loading });
const Network = dynamic(() => import("./network"), { loading: Loading });
type Named = { id: string; name: string };
type Staff = Named &
  WorkDetails & {
    role: string;
    active: boolean;
    regionId?: string;
    locationId?: string;
  };
type Entry = { action: string; display_name?: string; happened_at: string };
type Overview = {
  phone?: string | null;
  name: string;
  organizations: (Named & { role: string })[];
  invitations: (Named & { role: string })[];
  history: Entry[];
};
type Team = WorkDetails & {
  role: string;
  regions?: Named[];
  locations: (Named & { kind: string; status?: string; timezone?: string })[];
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
  const [challenge, requireCode] = useState(false);
  const [pool] = useState(createReadPool);
  const [info, setInfo] = useState<Overview>();
  const [page, setPage] = useState<Page>("home");
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState<Draft>({});
  const [tasks, setTasks] = useState<TaskLink>({});
  const [chat, toggleChat] = useState(false);
  const [lastLogin, login] = useState("");
  const [inFlight, count] = useState(0);
  const [version, refresh] = useState(0);
  const [team, setTeam] = useState<Team>();
  const [org, select] = useState("");
  const [operator, identify] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, tell] = useState("");
  const [revision, reload] = useState(0);
  const send = useCallback(
    async (
      action: string,
      data: object = {},
      expectedUser?: string,
      signal?: AbortSignal,
    ) => {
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
        signal: signal ?? AbortSignal.timeout(expectedUser ? 25000 : 60000),
        cache: "no-store",
      }).catch((error) => {
        if (signal?.aborted) throw error;
        throw Error(recoveryMessage(action));
      });
      if ([502, 503, 504].includes(response.status)) {
        throw Error(
          recoveryMessage(
            action,
            Number(response.headers.get("Retry-After")) || 3,
          ),
        );
      }
      if (response.status === 429)
        throw Error(
          "Too many requests. Retry in " +
            (response.headers.get("Retry-After") || "60") +
            " seconds.",
        );
      if (
        response.status === 403 &&
        (
          await response
            .clone()
            .json()
            .catch(() => null)
        )?.error?.code === "OTP_REQUIRED"
      ) {
        requireCode(true);
        throw Error("Email verification required.");
      }
      if (action === "watchStock" && !signal?.aborted) {
        const result = response.ok ? (await response.json()).data : undefined;
        if (response.status === 403 || result?.scopeChanged) {
          pool.clear();
          setSelection(undefined);
          setTeam(undefined);
          setInfo(undefined);
          setQuery("");
          setPage("home");
          toggleChat(false);
          reload((v) => v + 1);
          throw Error("Workspace access changed.");
        }
        if (response.ok) return result;
      }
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
    [api, pool],
  );
  const request = useCallback(
    async (action: string, data: object = {}, expectedUser?: string) => {
      let shown = false;
      const timer = setTimeout(() => {
        shown = true;
        count((n) => n + 1);
      }, 350);
      try {
        return await pool.run(action, data, () =>
          send(action, data, expectedUser),
        );
      } finally {
        clearTimeout(timer);
        if (shown) count((n) => Math.max(0, n - 1));
      }
    },
    [send, pool],
  );
  useEffect(() => {
    const auth = browser().auth;
    let identity = "";
    const {
      data: { subscription },
    } = auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT") {
        pool.clear();
        location.replace("/login");
        return;
      }
      if (session && identity && identity !== session.user.id) {
        pool.clear();
        location.reload();
        return;
      }
      if (session) identity = session.user.id;
      if (session) {
        identify(session.user.id);
        login(session.user.last_sign_in_at ?? "");
        setEmail(session.user.email || "");
      }
    });
    return () => subscription.unsubscribe();
  }, [pool]);
  const [selection, setSelection] = useState<{
    org: string;
    revision: number;
    info: Overview;
  }>();
  useEffect(() => {
    let active = true;
    async function load() {
      const overview: Overview =
        selection?.org === org && selection.revision === revision
          ? selection.info
          : await request("overview");
      if (!active) return;
      setInfo(overview);
      const selected =
        overview.organizations.find((o) => o.id === org)?.id ||
        overview.organizations[0]?.id ||
        "";
      if (selected !== org) {
        setTeam(undefined);
        setPage("home");
        setQuery("");
        toggleChat(false);
        setSelection({ org: selected, revision, info: overview });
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
        toggleChat(false);
        tell(e.message);
      }
    });
    return () => {
      active = false;
    };
  }, [request, revision, org, selection]);
  async function act(action: string, data: object, form?: HTMLFormElement) {
    setBusy(true);
    tell("");
    try {
      const result = await request(action, data);
      if (action !== "profile") form?.reset();
      if (action === "create" || action === "accept") {
        setPage("home");
        setQuery("");
        setSelection(undefined);
        select(result.organizationId);
      }
      setTeam(undefined);
      toggleChat(false);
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
  const go: Navigate = (next, value = "") => {
    tell("");
    setPage(next);
    setQuery(value);
    setDraft({});
    setTasks({});
    window.scrollTo(0, 0);
  };
  useEffect(() => {
    if (page === "profile" && query)
      document
        .getElementById("person-" + query)
        ?.scrollIntoView({ block: "center" });
  }, [page, query, team]);
  const banner = (
    <>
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
    </>
  );
  const account = info && (
    <fieldset disabled={busy} className="swAccount">
      <div className="swWelcome">
        <span className="swAvatar">{initials(info.name || email)}</span>
        <div>
          <h1>{info.name || "Welcome to StockWeave"}</h1>
          <span>
            {current
              ? current.name +
                " · " +
                human(team?.role ?? current.role) +
                " · " +
                (team?.locations.length ?? 0) +
                (team?.locations.length === 1 ? " location" : " locations")
              : email}
          </span>
          {team && (
            <div>
              <Availability person={team} />
            </div>
          )}
        </div>
      </div>
      <div className="columns">
        <div>
          {info.invitations.map((i) => (
            <section key={i.id}>
              <h2>{i.name}</h2>
              <p>You’re invited as {human(i.role)}.</p>
              <button onClick={() => act("accept", { invitationId: i.id })}>
                Accept invitation
              </button>
            </section>
          ))}
          {!org && (
            <section>
              <h2>Join a team</h2>
              <p>
                Invitations sent to {email} appear here. Ask your administrator
                to invite that address or start your own organization.
              </p>
            </section>
          )}
          {team && (
            <>
              <section>
                <h2>Location access</h2>
                <p>Your role · {human(team.role)}</p>
                {team.locations.map((l) => (
                  <div className="swMember line" key={l.id}>
                    <div>
                      <strong>{l.name}</strong>
                      <small>
                        {[human(l.kind), l.timezone]
                          .filter(Boolean)
                          .join(" · ")}
                      </small>
                    </div>
                    {l.status && <Status value={l.status} />}
                  </div>
                ))}
                {!team.locations.length && <p>No locations assigned yet.</p>}
              </section>
              {team.members && (
                <>
                  <section>
                    <h2>Invite an employee</h2>
                    <p>
                      Invitations appear in the employee’s account for seven
                      days. No email is sent.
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
                        <div>
                          {i.email} · {human(i.role)}
                          <small>
                            Expires {new Date(i.expires).toLocaleDateString()}
                          </small>
                        </div>
                        <Status value="pending" />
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
                    <Pages
                      key={query}
                      title="Team"
                      size={15}
                      rows={team.members}
                      initialIndex={team.members.findIndex(
                        (m) => m.id === query,
                      )}
                    >
                      {(m) => (
                        <div
                          id={"person-" + m.id}
                          className={
                            "line" + (query === m.id ? " swSelected" : "")
                          }
                          key={m.id}
                        >
                          <div className="swMember">
                            <span className="swAvatar">{initials(m.name)}</span>
                            <div>
                              <strong>{m.name}</strong>
                              <small>
                                {[human(m.role), m.jobTitle, m.department]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </small>
                              <small>
                                {team.locations.find(
                                  (l) => l.id === m.locationId,
                                )?.name ??
                                  team.regions?.find((r) => r.id === m.regionId)
                                    ?.name ??
                                  (m.locationId || m.regionId
                                    ? "Assigned scope"
                                    : "Organization-wide")}
                              </small>
                            </div>
                            <Availability person={m} />
                          </div>
                          {m.role !== "owner" &&
                            (team.role === "owner" || m.role !== "admin") && (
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
                      )}
                    </Pages>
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
            <div className="line">
              Sign-in email<small>{email}</small>
            </div>
            <div className="line">
              Last sign-in
              <small>
                {lastLogin
                  ? new Date(lastLogin).toLocaleString()
                  : "Unavailable"}
              </small>
            </div>
            <div className="line">
              Device time zone
              <small>{Intl.DateTimeFormat().resolvedOptions().timeZone}</small>
            </div>
            <form
              key={org + revision}
              onSubmit={submit("profile", org ? { organizationId: org } : {})}
            >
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
              <ProfileFields phone={info.phone} team={team} />
              <button>{busy ? "Saving…" : "Save profile"}</button>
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
    </fieldset>
  );
  if (challenge || !info || !team || !current)
    return (
      <main className="workspace swWork swOnboard">
        <header className="row">
          <Brand />
          <button className="link" onClick={logout}>
            Sign out
          </button>
        </header>
        {!challenge && banner}
        {challenge ? (
          <EmailCheck api={api} email={email} />
        ) : info && !current && !info.organizations.length ? (
          account
        ) : (
          !notice && <Loading />
        )}
        <Help open={chat} onToggle={toggleChat} />
      </main>
    );
  const permitted = modules(team.role, !!team.members).some(
    ([id]) => id === page,
  );
  return (
    <ViewScope key={operator + org + team.role}>
      <Shell
        key={operator + org}
        org={org}
        name={info.name}
        email={email}
        role={team.role}
        work={team}
        organizations={info.organizations}
        locations={team.locations}
        members={team.members}
        invites={info.invitations.length}
        page={page}
        go={go}
        switchOrg={(id) => {
          setTeam(undefined);
          go("home");
          toggleChat(false);
          setSelection(undefined);
          select(id);
        }}
        logout={logout}
        request={request}
        pending={inFlight > 0}
        refresh={() => refresh((v) => v + 1)}
        version={version}
        bot={chat}
        ask={toggleChat}
      >
        <LiveStock
          org={org}
          send={send}
          clear={pool.clear}
          enabled={[
            "home",
            "inventory",
            "pos",
            "quality",
            "transfers",
            "supply",
            "analytics",
          ].includes(page)}
        >
          {banner}
          {info.invitations.length > 0 && page === "home" && (
            <button className="link" onClick={() => go("profile")}>
              Review invitations ({info.invitations.length})
            </button>
          )}
          {!permitted ? (
            <button onClick={() => go("home")}>Return to overview</button>
          ) : page === "profile" ? (
            account
          ) : page === "tasks" ? (
            <Tasks
              key={org}
              org={org}
              request={request}
              link={tasks}
              back={() => go(tasks.alertId ? "alerts" : "home")}
            />
          ) : page === "reports" ? (
            <Reports
              org={org}
              key={org}
              company={current.name}
              sites={team.locations}
              warehouse={team.role === "warehouse_manager"}
              request={request}
              back={() => go("home")}
            />
          ) : page === "imports" ? (
            <Integrations
              key={org}
              org={org}
              sites={team.locations}
              request={request}
              back={() => go("home")}
            />
          ) : page === "scenarios" ? (
            <Scenarios
              org={org}
              key={org}
              request={request}
              back={() => go("home")}
            />
          ) : page === "impact" ? (
            <Impact
              plan={
                team.role === "analyst"
                  ? undefined
                  : (d) => {
                      go("transfers");
                      setDraft(d);
                    }
              }
              key={org}
              org={org}
              request={request}
              back={() => go("home")}
            />
          ) : page === "signals" ? (
            <Signals
              key={org}
              org={org}
              request={request}
              back={() => go("home")}
            />
          ) : page === "forecast" ? (
            <Forecast
              key={org}
              org={org}
              request={request}
              back={() => go("home")}
            />
          ) : page === "quality" ? (
            <Quality
              key={org}
              org={org}
              request={request}
              back={() => go("home")}
            />
          ) : page === "transfers" ? (
            <Transfers
              key={org}
              org={org}
              request={request}
              draft={draft}
              back={() => go("home")}
            />
          ) : page === "supply" ? (
            <Supply
              plan={
                team.role === "analyst"
                  ? undefined
                  : (d) => {
                      go("transfers");
                      setDraft(d);
                    }
              }
              key={org}
              org={org}
              request={request}
              back={() => go("home")}
            />
          ) : page === "alerts" ? (
            <Alerts
              key={org}
              org={org}
              request={request}
              open
              task={(link) => {
                go("tasks");
                setTasks(link);
              }}
              toggle={() => go("home")}
            />
          ) : page === "analytics" ? (
            <Analytics
              key={org}
              org={org}
              sites={team.locations}
              request={request}
              back={() => go("home")}
            />
          ) : page === "sim" ? (
            <Simulator key={org} back={() => go("home")} />
          ) : page === "pos" ? (
            <Pos
              role={team.role}
              operator={operator}
              key={org}
              org={org}
              sites={team.locations}
              request={request}
              back={() => go("home")}
            />
          ) : page === "inventory" ? (
            <Inventory
              role={team.role}
              initialSite={query}
              key={org + query}
              org={org}
              sites={team.locations}
              request={request}
              back={() => go("home")}
            />
          ) : page === "catalog" ? (
            <Catalog
              initialSearch={query}
              key={org + query}
              org={org}
              request={request}
              back={() => {
                go("home");
                reload((v) => v + 1);
              }}
            />
          ) : team.members && page === "network" ? (
            <Network
              key={org}
              org={org}
              request={request}
              refresh={() => reload((v) => v + 1)}
              team={() => go("profile")}
            />
          ) : (
            <Dashboard
              org={org}
              name={info.name || email}
              role={team.role}
              locations={team.locations}
              go={go}
              request={request}
              version={version}
              refresh={() => refresh((v) => v + 1)}
              ask={() => toggleChat(true)}
            />
          )}
        </LiveStock>
      </Shell>
    </ViewScope>
  );
}
