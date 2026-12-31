import { useVisible } from "./lists";
import { Availability, type WorkDetails } from "./profile";
import Image from "next/image";
import { useState, useEffect, useRef, type ReactNode } from "react";
import {
  Icon,
  modules,
  initials,
  type Navigate,
  type Page,
  type Request,
} from "./navigation";
import { Help } from "./help";
import type { CatalogData } from "./catalog-data";
import "./shell.css";

type Named = { name: string; id: string };
type Props = {
  bot: boolean;
  ask: (open: boolean) => void;
  org: string;
  name: string;
  email: string;
  role: string;
  organizations: Named[];
  locations: (Named & { kind: string })[];
  work: WorkDetails;
  members?: (Named & WorkDetails & { active: boolean })[];
  invites: number;
  page: Page;
  go: Navigate;
  switchOrg: (id: string) => void;
  logout: () => void;
  request: Request;
  children: ReactNode;
  pending: boolean;
  refresh: () => void;
  version: number;
};
type Panel = "menu" | "search" | "profile" | "actions" | "notifications";
type Feed = {
  active: number;
  unread: number;
  items: {
    id: string;
    location: string;
    name: string;
    sku: string;
    cause: string;
  }[];
};
export default function Shell({
  work,
  bot,
  ask,
  org,
  name,
  email,
  role,
  organizations,
  locations,
  members,
  invites,
  page,
  go,
  switchOrg,
  logout,
  request,
  children,
  pending,
  refresh,
  version,
}: Props) {
  const [panel, show] = useState<Panel>(),
    [compact, fold] = useState(false),
    [query, find] = useState(""),
    [products, set] = useState<CatalogData>(),
    [error, fail] = useState(false),
    [offline, disconnect] = useState(false);
  const [alerts, save] = useState<Feed>(),
    [failed, warn] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const links = modules(role, !!members);
  const allowed = (key: Page) => links.some(([id]) => id === key);
  const canAsk = allowed("forecast"),
    notify = allowed("alerts");
  const active = links.find(([id]) => id === page);
  function close() {
    show(undefined);
    find("");
    set(undefined);
    fail(false);
  }
  function navigate(key: Page, value?: string) {
    close();
    go(key, value);
  }
  useEffect(() => {
    function listen(e: KeyboardEvent) {
      if (
        (e.metaKey || e.ctrlKey) &&
        e.key.toLowerCase() === "k" &&
        !document.querySelector("dialog[open]")
      ) {
        e.preventDefault();
        show("search");
      }
    }
    function status() {
      disconnect(!navigator.onLine);
    }
    status();
    document.addEventListener("keydown", listen);
    window.addEventListener("online", status);
    window.addEventListener("offline", status);
    return () => {
      document.removeEventListener("keydown", listen);
      window.removeEventListener("online", status);
      window.removeEventListener("offline", status);
    };
  }, []);
  useEffect(() => {
    const d = dialog.current;
    if (panel) {
      if (!d?.open) d?.showModal();
      d?.querySelector("input")?.focus();
    } else d?.close();
  }, [panel]);
  const visible = useVisible();
  useEffect(() => {
    if (!notify || offline || !visible) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const data = (await request("alerts", {
          organizationId: org,
          filter: "active",
          page: 0,
        })) as Feed;
        if (alive) {
          save(data);
          warn(false);
        }
      } catch {
        if (alive) {
          warn(true);
          save(undefined);
        }
      } finally {
        if (alive) timer = setTimeout(poll, 45000);
      }
    }
    void poll();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [visible, request, org, notify, offline, page, version]);
  const term = query.trim().toLowerCase();
  useEffect(() => {
    if (panel !== "search" || term.length < 2) return;
    let alive = true;
    const timer = setTimeout(() => {
      request("catalog", {
        organizationId: org,
        page: 0,
        search: term,
        status: "all",
      })
        .then((data) => {
          if (alive) set(data as CatalogData);
        })
        .catch(() => {
          if (alive) fail(true);
        });
    }, 250);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [term, request, org, panel]);
  const results = links.filter(([, label, , group]) =>
    (label + " " + group).toLowerCase().includes(term),
  );
  const places = locations
    .filter((l) => l.kind !== "retailer" && l.name.toLowerCase().includes(term))
    .slice(0, 6);
  const people =
    members
      ?.filter((m) =>
        [m.name, m.department, m.jobTitle].some((v) =>
          v?.toLowerCase().includes(term),
        ),
      )
      .slice(0, 6) ?? [];
  const profile = (
    <button
      className="swUser"
      onClick={() => show("profile")}
      aria-label="My profile"
    >
      <span className="swAvatar">{initials(name || email)}</span>
      <span>
        {name || email}
        <small>{role.replaceAll("_", " ")}</small>
      </span>
      <Icon name="down" size={15} />
    </button>
  );
  const side = (
    <>
      <div className="swLogo">
        <Image
          src="/parcel-pulse-dark.svg"
          unoptimized
          alt=""
          width="34"
          height="34"
        />
        <span>StockWeave</span>
      </div>
      <label className="swOrg">
        <Icon name="shop" />
        <select
          aria-label="Organization"
          value={org}
          onChange={(e) => {
            close();
            switchOrg(e.target.value);
          }}
        >
          {organizations.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </select>
        <Icon name="down" size={14} />
      </label>
      <nav aria-label="Workspace tools">
        {links.map(([id, label, icon, group], index) => (
          <div key={id}>
            {links[index - 1]?.[3] !== group && (
              <div className="swGroup">{group}</div>
            )}
            <button
              title={label}
              aria-label={label}
              aria-current={page === id ? "page" : undefined}
              onClick={() => navigate(id)}
            >
              <Icon name={icon} />
              <span>{label}</span>
              {id === "alerts" && !!alerts?.unread && <b>{alerts.unread}</b>}
              {id === "profile" && !!invites && <b>{invites}</b>}
            </button>
          </div>
        ))}
      </nav>
      <button
        className="swAsk"
        onClick={() => {
          close();
          ask(true);
        }}
        title="Ask StockWeave"
      >
        <Icon name="spark" />
        <span>{canAsk ? "Ask StockWeave" : "Quick help"}</span>
      </button>
      <button className="swExit" onClick={logout} title="Sign out">
        <Icon name="logout" />
        <span>Sign out</span>
      </button>
    </>
  );
  return (
    <div className={"swShell" + (compact ? " swFold" : "")}>
      <aside className="swRail">{side}</aside>
      <div className="swFrame">
        <header className="swBar">
          <button
            className="swIcon swMobile"
            aria-label="Open navigation"
            onClick={() => show("menu")}
          >
            <Icon name="menu" />
          </button>
          <button
            className="swIcon swDesktop"
            aria-label={compact ? "Expand sidebar" : "Collapse sidebar"}
            onClick={() => fold(!compact)}
          >
            <Icon name="fold" />
          </button>
          <button className="swCrumb" onClick={() => navigate("home")}>
            <span>Workspace</span>
            <Icon name="right" size={14} />
            <strong>{active?.[1]}</strong>
          </button>
          <button
            className="swSearch"
            aria-label="Search workspace"
            onClick={() => show("search")}
          >
            <Icon name="search" />
            <span>Search products, locations, tools…</span>
            <kbd>Ctrl K</kbd>
          </button>
          <button
            className="swIcon"
            aria-label="Quick actions"
            title="Quick actions"
            onClick={() => show("actions")}
          >
            <Icon name="plus" />
          </button>
          {notify && (
            <button
              className="swIcon"
              aria-label="Notifications"
              onClick={() => show("notifications")}
            >
              <Icon name="bell" />
              {!!alerts?.unread && <i />}
            </button>
          )}
          {profile}
          {pending && (
            <div
              role="progressbar"
              aria-label="Loading workspace data"
              className="swPending"
            />
          )}
        </header>
        <main className="workspace swWork">
          {offline && (
            <div className="notice" role="status">
              Offline · Displayed data may be out of date. Keep the register
              open to queue settled sales.
            </div>
          )}
          {children}
          <footer>
            <small>StockWeave — Your Business Impact Partner</small>
            <a href="/status" target="_blank" rel="noreferrer">
              Service status
            </a>
          </footer>
        </main>
      </div>
      <dialog
        className={"swPanel " + (panel === "menu" ? "swDrawer" : "")}
        ref={dialog}
        onCancel={close}
        onClick={(e) => {
          if (e.target === dialog.current) close();
        }}
        aria-label={panel ?? "Workspace menu"}
      >
        {panel === "menu" ? (
          <div className="swRail">
            <button
              className="swDismiss"
              aria-label="Close navigation"
              onClick={close}
            >
              <Icon name="close" />
            </button>
            {side}
          </div>
        ) : (
          <div className="swPanelBody">
            <div className="row">
              <h2>
                {
                  {
                    search: "Search workspace",
                    profile: "My profile",
                    notifications: "Notifications",
                    actions: "Quick actions",
                  }[panel ?? "actions"]
                }
              </h2>
              <button className="swIcon" onClick={close} aria-label="Close">
                <Icon name="close" />
              </button>
            </div>
            {panel === "search" && (
              <>
                <input
                  aria-label="Search pages, products and locations"
                  type="search"
                  value={query}
                  placeholder="Search by name, SKU or tool"
                  maxLength={80}
                  onChange={(e) => {
                    find(e.target.value);
                    set(undefined);
                    fail(false);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter")
                      dialog.current
                        ?.querySelector<HTMLButtonElement>(".swResult")
                        ?.click();
                  }}
                />
                {results.map(([id, label, icon, group]) => (
                  <button
                    className="swResult"
                    key={id}
                    onClick={() => navigate(id)}
                  >
                    <Icon name={icon} />
                    {label}
                    <small>{group}</small>
                  </button>
                ))}
                {term &&
                  places.map((l) => (
                    <button
                      className="swResult"
                      key={l.id}
                      onClick={() => navigate("inventory", l.id)}
                    >
                      <Icon name="pin" />
                      {l.name}
                      <small>Location</small>
                    </button>
                  ))}
                {term &&
                  people.map((m) => (
                    <button
                      className="swResult"
                      key={m.id}
                      onClick={() => navigate("profile", m.id)}
                    >
                      <Icon name="users" />
                      {m.name}
                      <Availability person={m} compact />
                    </button>
                  ))}
                {products?.products.slice(0, 8).map((p) => (
                  <button
                    className="swResult"
                    key={p.id}
                    onClick={() => navigate("catalog", term)}
                  >
                    <Icon name="bag" />
                    {p.name}
                    <small>
                      {p.variants.find((v) =>
                        v.sku.toLowerCase().includes(term),
                      )?.sku ?? "Product"}
                    </small>
                  </button>
                ))}
                {term.length >= 2 && !products && (
                  <p role="status">
                    {error
                      ? "Product search unavailable. Try again."
                      : "Searching catalog…"}
                  </p>
                )}
                {!results.length &&
                  !places.length &&
                  !people.length &&
                  (term.length < 2 || products?.products.length === 0) && (
                    <p>No matches. Try another name or SKU.</p>
                  )}
              </>
            )}
            {panel === "profile" && (
              <>
                <div className="swPerson">
                  <span className="swAvatar">{initials(name || email)}</span>
                  <div>
                    <b>{name || email}</b>
                    <small>{email}</small>
                    <Availability person={work} />
                  </div>
                </div>
                <p>
                  {role.replaceAll("_", " ")} · {locations.length} assigned
                  locations
                </p>
                <button
                  className="swResult"
                  onClick={() => navigate("profile")}
                >
                  <Icon name="users" />
                  Profile, permissions and invitations{" "}
                  {invites > 0 && "(" + invites + ")"}
                </button>
                <button className="swResult" onClick={logout}>
                  <Icon name="logout" />
                  Sign out
                </button>
              </>
            )}
            {panel === "notifications" && (
              <>
                {failed ? (
                  <button className="swResult" onClick={refresh}>
                    Retry loading alerts
                  </button>
                ) : !alerts ? (
                  <p>Checking alerts…</p>
                ) : (
                  <>
                    <p>
                      {alerts.active} active · {alerts.unread} unread
                    </p>
                    {alerts.items.slice(0, 5).map((a) => (
                      <button
                        className="swResult"
                        key={a.id}
                        onClick={() => navigate("alerts")}
                      >
                        <Icon name="warn" />
                        <span>
                          {a.name} · {a.sku}
                          <small>
                            {a.location} · {a.cause}
                          </small>
                        </span>
                      </button>
                    ))}
                  </>
                )}
                <button className="swResult" onClick={() => navigate("alerts")}>
                  Open inventory alerts <Icon name="arrow" />
                </button>
              </>
            )}
            {panel === "actions" &&
              links
                .filter(([id]) =>
                  [
                    "pos",
                    "inventory",
                    "tasks",
                    "transfers",
                    "reports",
                    "scenarios",
                  ].includes(id),
                )
                .map(([id, label, icon]) => (
                  <button
                    className="swResult"
                    key={id}
                    onClick={() => navigate(id)}
                  >
                    <Icon name={icon} />
                    {label}
                  </button>
                ))}
          </div>
        )}
      </dialog>
      <Help
        enabled={canAsk}
        open={bot}
        onToggle={ask}
        org={org}
        request={request}
      />
    </div>
  );
}
