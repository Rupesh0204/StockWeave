"use client";
import { Pager, useView, useVisible } from "./lists";
import { useEffect, useState, type FormEvent } from "react";
import "./tasks.css";

export type TaskLink = { alertId?: string; title?: string };
type Person = { id: string; name: string; role: string };
type Location = { id: string; name: string; people: Person[] };
const actions = {
  create: "Created",
  start: "Started",
  comment: "Commented",
  escalate: "Escalated",
  acknowledge: "Acknowledged escalation",
  assign: "Reassigned",
  submit: "Submitted for review",
  return: "Returned for changes",
  close: "Closed",
};
type Task = {
  id: string;
  revision: number;
  title: string;
  location: string;
  locationId: string;
  due: string;
  state: "open" | "working" | "review" | "closed";
  assignee: string;
  assignedName: string;
  escalated: boolean;
  overdue: boolean;
  sku: string | null;
  alert: string | null;
  history: {
    actor: string;
    assigned: string | null;
    at: string;
    action: keyof typeof actions;
    note: string;
  }[];
};
type Board = {
  items: Task[];
  locations: Location[];
  site: string | null;
  manager: boolean;
  me: string;
  write: boolean;
  total: number;
  active: number;
  overdue: number;
  review: number;
  escalated: number;
};
const filters = [
  "active",
  "mine",
  "overdue",
  "escalated",
  "review",
  "closed",
] as const;
const states = {
  open: "Open",
  working: "In progress",
  review: "In review",
  closed: "Closed",
};
const date = (s: string) =>
  new Date(s).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
function People({
  people,
  defaultId,
}: {
  people: Person[];
  defaultId?: string;
}) {
  return (
    <label>
      Assign to
      <select name="assignee" defaultValue={defaultId ?? ""} required>
        <option value="" disabled>
          Choose a teammate
        </option>
        {people.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name} · {p.role.replaceAll("_", " ")}
          </option>
        ))}
      </select>
    </label>
  );
}
type Send = (data: object) => Promise<boolean>;
function Thread({
  task: t,
  board: b,
  send,
}: {
  task: Task;
  board: Board;
  send: Send;
}) {
  const own = b.manager || b.me === t.assignee;
  const people =
    b.locations
      .find((l) => l.id === t.locationId)
      ?.people.filter((p) => p.id !== t.assignee) ?? [];
  const options = [["comment", "Post comment"]];
  if (!t.escalated) options.push(["escalate", "Escalate to management"]);
  else if (b.manager) options.push(["acknowledge", "Acknowledge escalation"]);
  if (own && t.state === "open") options.push(["start", "Start work"]);
  if (own && t.state === "working")
    options.push(["submit", "Submit for review"]);
  if (b.manager && t.state === "review") {
    options.push(["return", "Return for changes"]);
    if (!t.escalated) options.push(["close", "Approve and close"]);
  }
  if (b.manager && people.length)
    options.push(["assign", "Reassign and restart"]);
  const [selected, choose] = useState("comment");
  const [editing, begin] = useState<number>();
  const changed = editing !== undefined && editing !== t.revision;
  const action = options.some(([key]) => key === selected)
    ? selected
    : "comment";
  async function update(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (changed) return;
    const form = e.currentTarget;
    const data = new FormData(form);
    if (
      await send({
        action,
        taskId: t.id,
        revision: t.revision,
        note: data.get("note"),
        ...(action === "assign" ? { assignee: data.get("assignee") } : {}),
      })
    ) {
      begin(undefined);
      form.reset();
      choose("comment");
    }
  }
  const last = t.history[t.history.length - 1];
  return (
    <section>
      <div className="row">
        <strong>{t.location}</strong>
        <span className="taskStatus">{states[t.state]}</span>
      </div>
      <h3>{t.title}</h3>
      <p>
        {t.assignedName} · Due {t.due}{" "}
        {t.overdue && <b className="taskWarning">Overdue</b>}{" "}
        {t.escalated && <b className="taskWarning">Escalated</b>}
      </p>
      {t.alert && (
        <p>
          Inventory alert · {t.sku} · {t.alert}
        </p>
      )}
      <small>
        {last.actor} · {actions[last.action]} · {date(last.at)}
      </small>
      {last.note && <p className="taskNote">{last.note}</p>}
      <details>
        <summary>Activity and discussion ({t.history.length})</summary>
        <ol>
          {t.history.map((h, index) => (
            <li key={index}>
              <strong>{h.actor}</strong> · {actions[h.action]}{" "}
              {h.assigned && " → " + h.assigned}
              <br />
              <small>{date(h.at)}</small>
              {h.note && <p className="taskNote">{h.note}</p>}
            </li>
          ))}
        </ol>
        {t.state !== "closed" && b.write && (
          <form
            onSubmit={update}
            onChange={() => begin((old) => old ?? t.revision)}
          >
            {changed && (
              <div role="alert">
                This task changed while you were editing. Read the latest
                activity before continuing.{" "}
                <button
                  type="button"
                  onClick={() => {
                    begin(t.revision);
                    choose("comment");
                  }}
                >
                  Use latest version
                </button>
              </div>
            )}
            <label>
              Action
              <select value={action} onChange={(e) => choose(e.target.value)}>
                {options.map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            {action === "assign" && <People people={people} />}
            <label>
              Update
              <textarea
                name="note"
                rows={2}
                maxLength={800}
                required={!["start", "assign"].includes(action)}
                placeholder="Share progress, a blocker or evidence of completion"
              />
            </label>
            <button disabled={changed}>
              {options.find(([key]) => key === action)?.[1]}
            </button>
          </form>
        )}
      </details>
    </section>
  );
}
export default function Tasks({
  org,
  link,
  request,
  back,
}: {
  org: string;
  link: TaskLink;
  request: (action: string, data: object) => Promise<unknown>;
  back: () => void;
}) {
  const [board, save] = useState<Board>(),
    [busy, wait] = useState(false),
    [status, tell] = useState(""),
    [error, fail] = useState("");
  const [site, filterSite] = useView(link.alertId ? "" : "tasks.site", ""),
    [filter, choose] = useView<(typeof filters)[number]>(
      link.alertId ? "" : "tasks.filter",
      "active",
    ),
    [page, go] = useView(link.alertId ? "" : "tasks.page", 0),
    [revision, refresh] = useState(0);
  const [linked, connect] = useState(link.alertId),
    [creating, compose] = useState(Boolean(link.alertId)),
    [destination, pick] = useState("");
  const visible = useVisible();
  useEffect(() => {
    if (!visible) return;
    if (busy) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const result = (await request("tasks", {
          organizationId: org,
          locationId: site || undefined,
          filter,
          page,
          alertId: linked,
        })) as Board;
        if (!active) return;
        if (page && page * 15 >= result.total) {
          go(Math.max(0, Math.ceil(result.total / 15) - 1));
          return;
        }
        save(result);
      } catch (e) {
        if (active) {
          save(undefined);
          fail((e as Error).message);
        }
      } finally {
        if (active) timer = setTimeout(load, 20000);
      }
    }
    void load();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [visible, org, request, site, filter, page, revision, linked, busy]);
  function reset() {
    fail("");
    tell("");
    save(undefined);
    go(0);
    compose(false);
    pick("");
  }
  async function send(data: object) {
    wait(true);
    fail("");
    tell("");
    try {
      await request("taskUpdate", { organizationId: org, ...data });
      tell("Task saved.");
      return true;
    } catch (e) {
      fail((e as Error).message);
      return false;
    } finally {
      wait(false);
      refresh((n) => n + 1);
    }
  }
  const target =
    board?.locations.find(
      (l) => l.id === (linked ? board.site : destination || site),
    ) ?? board?.locations[0];
  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!target) return;
    const data = Object.fromEntries(new FormData(e.currentTarget));
    if (
      await send({
        ...data,
        action: "create",
        locationId: target.id,
        alertId: linked,
      })
    ) {
      compose(false);
      choose("active");
      go(0);
    }
  }
  const alreadyLinked = Boolean(linked && board?.active);
  return (
    <div className="taskBoard">
      <div className="row">
        <button className="link" onClick={back}>
          ← {link.alertId ? "Inventory alerts" : "Workspace"}
        </button>
        <button
          className="link"
          disabled={busy}
          onClick={() => {
            fail("");
            refresh((n) => n + 1);
          }}
        >
          Refresh
        </button>
      </div>
      <h2>Team tasks</h2>
      <p>
        Coordinate work by location. Escalated tasks appear first for managers.
        Updates refresh every 20 seconds.
      </p>
      {error && (
        <p className="notice" role="alert">
          {error}
        </p>
      )}
      {status && <p role="status">{status}</p>}
      {!board && !error && <p>Loading tasks…</p>}
      {board && (
        <fieldset disabled={busy}>
          {linked ? (
            <div className="row">
              <strong>
                {link.title} · {target?.name}
              </strong>
              <button
                className="link"
                onClick={() => {
                  reset();
                  connect(undefined);
                  choose("active");
                }}
              >
                All tasks
              </button>
            </div>
          ) : (
            <label>
              Location
              <select
                value={site}
                onChange={(e) => {
                  reset();
                  filterSite(e.target.value);
                }}
              >
                <option value="">All assigned locations</option>
                {board.locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <nav aria-label="Task filters">
            {filters.map((f) => (
              <button
                key={f}
                aria-pressed={filter === f}
                onClick={() => {
                  if (f !== filter) {
                    reset();
                    choose(f);
                  }
                }}
              >
                {f[0].toUpperCase() + f.slice(1)}{" "}
                {f !== "mine" && f !== "closed" ? board[f] : ""}
              </button>
            ))}
          </nav>
          {!target ? (
            <p>No company locations in your scope.</p>
          ) : (
            board.write &&
            !alreadyLinked && (
              <>
                <button onClick={() => compose(!creating)}>
                  {creating ? "Cancel new task" : "New task"}
                </button>
                {creating && (
                  <section>
                    <h3>New task</h3>
                    <form onSubmit={create}>
                      <label>
                        Task title
                        <input
                          name="title"
                          defaultValue={linked ? link.title : ""}
                          maxLength={140}
                          required
                        />
                      </label>
                      {!linked && (
                        <label>
                          Task location
                          <select
                            value={target.id}
                            onChange={(e) => pick(e.target.value)}
                          >
                            {board.locations
                              .filter((l) => !site || l.id === site)
                              .map((l) => (
                                <option key={l.id} value={l.id}>
                                  {l.name}
                                </option>
                              ))}
                          </select>
                        </label>
                      )}
                      <div className="taskPair">
                        <People
                          key={target.id}
                          people={target.people}
                          defaultId={board.me}
                        />
                        <label>
                          Due date
                          <input type="date" required name="due" />
                        </label>
                      </div>
                      <label>
                        Instructions
                        <textarea name="note" maxLength={800} rows={3} />
                      </label>
                      <button>Create task</button>
                    </form>
                  </section>
                )}
              </>
            )
          )}
          {board.items.map((t) => (
            <Thread task={t} key={t.id} board={board} send={send} />
          ))}
          {!board.total && (
            <p>No {filter === "mine" ? "assigned" : filter} tasks here.</p>
          )}
          <Pager
            size={15}
            title="Tasks"
            go={(n) => {
              save(undefined);
              go(n);
            }}
            page={page}
            total={board.total}
          />
        </fieldset>
      )}
    </div>
  );
}
