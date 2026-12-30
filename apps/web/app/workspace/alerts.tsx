"use client";
import { useEffect, useState } from "react";
import "./alerts.css";

const causes = {
  surge: "Sales surge",
  decline: "Sales decline",
  recall: "Active batch recall",
  stockout: "Out of stock",
  low: "Low stock",
  expiring: "Expiring within 7 days",
  expired: "Expired stock",
  damaged: "Damaged stock",
};
type Alert = {
  id: string;
  cause: keyof typeof causes;
  state: string;
  location: string;
  sku: string;
  name: string;
  severity: string;
  unit: string;
  minimum: number;
  quantity: number;
  expiry: string | null;
  read_at: string | null;
  checked_at: string;
  opened_at: string;
};
type Feed = {
  items: Alert[];
  total: number;
  active: number;
  unread: number;
  delayed: number;
  canManage: boolean;
};
type Props = {
  org: string;
  request: (action: string, data: object) => Promise<unknown>;
  open: boolean;
  toggle: () => void;
  task?: (link: import("./tasks").TaskLink) => void;
};
const stamp = (s: string) =>
  new Date(s).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
const filters = ["active", "unread", "resolved"] as const;
export default function Alerts({ org, request, open, toggle, task }: Props) {
  const [filter, choose] = useState<(typeof filters)[number]>("active");
  const [page, go] = useState(0);
  const [revision, reload] = useState(0);
  const [busy, wait] = useState(false);
  const [feed, setFeed] = useState<Feed>();
  const [error, tell] = useState("");
  const [failed, offline] = useState(false);
  const [updated, at] = useState("");
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const next = (await request("alerts", {
          organizationId: org,
          filter,
          page,
        })) as Feed;
        if (!alive) return;
        if (page > 0 && page * 20 >= next.total) {
          go(page - 1);
          return;
        }
        setFeed(next);
        offline(false);
        at(new Date().toLocaleTimeString());
      } catch {
        if (alive) {
          offline(true);
          setFeed(undefined);
        }
      } finally {
        if (alive) timer = setTimeout(load, open ? 15000 : 30000);
      }
    }
    void load();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [org, request, filter, page, revision, open]);
  async function update(alertId: string, action: string) {
    wait(true);
    tell("");
    try {
      await request("alertUpdate", { organizationId: org, alertId, action });
    } catch {
      tell("Could not update the alert. Check your access and retry.");
    } finally {
      wait(false);
      reload((v) => v + 1);
    }
  }
  if (!open)
    return (
      <div className="row">
        <button onClick={toggle}>
          Inventory alerts {feed?.unread ? "(" + feed.unread + ") " : ""}→
        </button>
        <small>
          {failed
            ? "Alerts unavailable · open to retry"
            : feed
              ? feed.active +
                " active · " +
                feed.unread +
                " unread" +
                (feed.delayed ? " · Checks delayed" : "")
              : "Checking stock alerts…"}
        </small>
      </div>
    );
  return (
    <div className="alerts">
      <div className="row">
        <button className="link" onClick={toggle}>
          ← Workspace
        </button>
        <button className="link" onClick={() => reload((v) => v + 1)}>
          Refresh
        </button>
      </div>
      <h2>Inventory alerts</h2>
      <p>
        Track shortages, damage and expiry at assigned locations. Alerts close
        automatically when the stock check confirms recovery.
      </p>
      <div className="row">
        <nav aria-label="Alert filters">
          {filters.map((f) => (
            <button
              key={f}
              aria-pressed={filter === f}
              onClick={() => {
                if (f !== filter) {
                  setFeed(undefined);
                  choose(f);
                  go(0);
                  tell("");
                }
              }}
            >
              {f[0].toUpperCase() + f.slice(1)}
            </button>
          ))}
        </nav>
        {feed && <small>Inbox updated {updated}</small>}
      </div>
      {error && <p role="alert">{error}</p>}
      {failed ? (
        <p role="alert">
          Alerts unavailable. Check your connection and access, then refresh.
        </p>
      ) : !feed ? (
        <p role="status">Loading inventory checks…</p>
      ) : (
        <>
          {feed.delayed > 0 && (
            <p className="notice" role="alert">
              {feed.delayed} stock checks delayed. Verify balances in Inventory
              before acting.
            </p>
          )}
          <p role="status">
            {feed.active} active · {feed.unread} unread
          </p>
          {!feed.total && (
            <section>
              No {filter} alerts. Monitoring starts when you receive stock or
              set a minimum.
            </section>
          )}
          {feed.items.map((a) => {
            const supply = a.cause === "stockout" || a.cause === "low";
            return (
              <section key={a.id} className="alertCard" data-level={a.severity}>
                <div className="row">
                  <strong>
                    {causes[a.cause]} · {a.location}
                  </strong>
                  <span>
                    {a.state === "resolved"
                      ? "✓ Resolved"
                      : "⚠ " + a.severity + " · " + a.state}
                  </span>
                </div>
                <p>
                  {a.name} · {a.sku}
                </p>
                <div>
                  {a.quantity} {a.unit}{" "}
                  {supply
                    ? "available · Minimum " + a.minimum
                    : a.cause === "surge" || a.cause === "decline"
                      ? "sold"
                      : "affected"}
                  {(a.cause === "surge" || a.cause === "decline") && (
                    <> · Usual sales {a.minimum} · See Demand signals</>
                  )}
                  {a.expiry && " · Earliest expiry " + a.expiry}
                </div>
                <small>
                  Opened {stamp(a.opened_at)} · Checked {stamp(a.checked_at)}
                </small>
                {a.state !== "resolved" && (
                  <div className="row">
                    {task && feed.canManage && (
                      <button
                        className="link"
                        onClick={() =>
                          task({
                            alertId: a.id,
                            title: (causes[a.cause] + " · " + a.sku).slice(
                              0,
                              140,
                            ),
                          })
                        }
                      >
                        Team task
                      </button>
                    )}
                    {!a.read_at && (
                      <button
                        disabled={busy}
                        className="link"
                        onClick={() => update(a.id, "read")}
                      >
                        Mark as read
                      </button>
                    )}
                    {feed.canManage && a.state !== "mitigating" && (
                      <button
                        disabled={busy}
                        onClick={() =>
                          update(
                            a.id,
                            a.state === "open" ? "acknowledge" : "mitigate",
                          )
                        }
                      >
                        {a.state === "open"
                          ? "Acknowledge"
                          : "Start mitigation"}
                      </button>
                    )}
                  </div>
                )}
              </section>
            );
          })}
          {feed.total > 20 && (
            <div className="row">
              <button
                disabled={!page}
                onClick={() => {
                  setFeed(undefined);
                  go(page - 1);
                }}
              >
                Previous
              </button>
              {page + 1} / {Math.ceil(feed.total / 20)}
              <button
                disabled={(page + 1) * 20 >= feed.total}
                onClick={() => {
                  setFeed(undefined);
                  go(page + 1);
                }}
              >
                Next
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
