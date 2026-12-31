import { useCallback, useEffect, useRef, useState } from "react";
import { money, type CartLine, type Receipt } from "./pos-data";

type Pending = {
  at: number;
  id: string;
  total: number;
  label: string;
  payload: {
    camera?: true;
    items: CartLine[];
    requestId: string;
    payment: string;
    organizationId: string;
    locationId: string;
  };
  conflict?: string;
};
type Request = (
  action: string,
  data: object,
  operator?: string,
) => Promise<unknown>;
export function useQueue(
  org: string,
  site: string,
  operator: string,
  request: Request,
  ready: boolean,
  refresh: () => void,
) {
  const prefix = ["stockweave", "sale", operator, org, site, ""].join(":");
  const [entries, list] = useState<Pending[]>([]),
    [online, network] = useState(true),
    [message, status] = useState(""),
    [syncing, wait] = useState(false);
  const running = useRef(false);
  const read = useCallback(() => {
    const pending: Pending[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(prefix)) continue;
      const p = JSON.parse(localStorage.getItem(key) ?? "null") as Pending;
      if (
        !p ||
        p.payload.organizationId !== org ||
        p.payload.locationId !== site ||
        p.payload.requestId !== p.id ||
        key !== prefix + p.id ||
        !Array.isArray(p.payload.items) ||
        !p.payload.items.length ||
        p.payload.items.some(
          (l) =>
            !["INR", "USD"].includes(l.currency) ||
            !Number.isFinite(l.quantity),
        )
      )
        throw Error("Unreadable queued sale");
      pending.push(p);
    }
    pending.sort((a, b) => a.at - b.at);
    list(pending);
    return pending;
  }, [prefix, org, site]);
  const send = useCallback(
    async (p: Pending) => {
      let receipt: Receipt;
      try {
        receipt = (await request(
          "posCommit",
          { ...p.payload, kind: "sale" },
          operator,
        )) as Receipt;
        if (
          p.payload.camera &&
          (!receipt?.id || !receipt.number || receipt.total !== p.total)
        )
          throw Error("Invoice not confirmed. Check receipts before retrying.");
      } catch (e) {
        const err = e as Error & { rejected?: boolean };
        if (err.rejected && localStorage.getItem(prefix + p.id))
          localStorage.setItem(
            prefix + p.id,
            JSON.stringify({ ...p, conflict: err.message }),
          );
        throw e;
      }
      localStorage.removeItem(prefix + p.id);
      return receipt;
    },
    [request, operator, prefix],
  );
  const sync = useCallback(
    async (manual = false) => {
      if (!ready || !operator || running.current || !navigator.onLine) return;
      running.current = true;
      wait(true);
      let count = 0;
      try {
        const queue = read();
        for (const p of queue) {
          if ((p.conflict || p.payload.camera) && !manual) break;
          try {
            await send(p);
            count++;
          } catch (e) {
            status("Sync paused. " + (e as Error).message);
            break;
          }
        }
        if (count && count === queue.length)
          status(count + " sale(s) synced. Check Receipts.");
        read();
      } catch {
        status(
          "Cannot read device storage. Check this browser before continuing.",
        );
      } finally {
        running.current = false;
        wait(false);
        if (count) refresh();
      }
    },
    [ready, operator, read, send, refresh],
  );
  useEffect(() => {
    function reconnect() {
      network(true);
      void sync();
    }
    function disconnected() {
      network(false);
    }
    function changed() {
      try {
        read();
      } catch {
        status("Cannot read saved sales.");
      }
    }
    network(navigator.onLine);
    changed();
    void sync();
    window.addEventListener("online", reconnect);
    window.addEventListener("offline", disconnected);
    window.addEventListener("storage", changed);
    return () => {
      window.removeEventListener("online", reconnect);
      window.removeEventListener("offline", disconnected);
      window.removeEventListener("storage", changed);
    };
  }, [sync, read]);
  async function submit(payload: object, total: number, label: string) {
    if (!operator || running.current)
      throw Error("Wait for the register to finish syncing.");
    const sale = payload as Pending["payload"];
    const pending = {
      payload: sale,
      id: sale.requestId,
      total,
      label,
      at: Date.now(),
    };
    running.current = true;
    try {
      status("");
      const older = read();
      if (sale.camera && (!navigator.onLine || older.length))
        throw Error("Connection required");
      localStorage.setItem(prefix + pending.id, JSON.stringify(pending));
      try {
        if (navigator.onLine && !older.length) return await send(pending);
      } catch (e) {
        if (sale.camera && (e as Error & { rejected?: boolean }).rejected) {
          localStorage.removeItem(prefix + pending.id);
          throw e;
        }
        status(
          (sale.camera
            ? "Invoice status unknown. Check receipts before retrying this same sale. "
            : "Sale saved for review. ") + (e as Error).message,
        );
      }
      return null;
    } catch (e) {
      if (sale.camera && (e as Error & { rejected?: boolean }).rejected)
        throw e;
      throw Error(
        "Unable to save on this device. Check browser storage and receipts before retrying.",
      );
    } finally {
      running.current = false;
      try {
        read();
      } catch {
        status("Cannot read device storage. Check receipts before retrying.");
      }
    }
  }
  const panel = (
    <>
      {!online && (
        <p className="notice">
          Offline · Settled sales stay on this device. Stock and invoices are
          confirmed at sync. Returns require a connection.
        </p>
      )}
      {message && <p role="status">{message}</p>}
      {entries.length > 0 && (
        <section className="saleQueue">
          <h3>Pending sales ({entries.length})</h3>
          <p>
            Do not bill these sales again. Keep this browser’s data. Reopen this
            outlet as the same user to resume. Sales post on the outlet’s sync
            date. Reconcile conflicts before recording another bill for these
            goods.
          </p>
          {entries.map((p) => (
            <details key={p.id}>
              <summary>
                {date(p.at)} · {money(p.total, p.payload.items[0].currency)} ·{" "}
                {p.conflict ? "Review" : "Waiting"}
              </summary>
              <p>
                {p.label} · {p.payload.payment}
              </p>
              <small>{p.id}</small>
              {p.conflict && (
                <>
                  <p role="alert">{p.conflict}</p>
                  <button
                    type="button"
                    className="link"
                    disabled={syncing}
                    onClick={() => {
                      if (
                        confirm(
                          "Remove this rejected entry only after checking receipts and reconciling the payment?",
                        )
                      ) {
                        localStorage.removeItem(prefix + p.id);
                        read();
                        status(
                          "Removed rejected entry. Check remaining sales.",
                        );
                      }
                    }}
                  >
                    Remove reconciled entry
                  </button>
                </>
              )}
            </details>
          ))}
          <button
            type="button"
            disabled={!online || syncing}
            onClick={() => void sync(true)}
          >
            Retry sync
          </button>
        </section>
      )}
    </>
  );
  return { panel, entries, online, syncing, submit };
}
const date = (n: number) => new Date(n).toLocaleString();
