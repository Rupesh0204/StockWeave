import { useEffect, useRef, useState } from "react";
import { Pager } from "./lists";
import { useStockRevision } from "./live-stock";
import "./journey.css";
export type Batch = {
  sku: string;
  variant: string;
  unit: string;
  batch: string;
};
type Entry = {
  id: string;
  at: string;
  location: string;
  kind: string;
  actor: string;
  reason: string | null;
  transfer: string | null;
  event: string;
  quantity: number;
  source: string | null;
  destination: string | null;
};
type Result = { events: Entry[]; total: number };
const labels: Record<string, string> = {
  opening: "Opening balance",
  sale: "Sold to customer",
  return: "Customer return",
  cancel: "Sale cancelled",
  dispatch: "Dispatched",
  transferIncoming: "In transit",
  transferReserve: "Reserved for transfer",
  transferReceipt: "Transfer received",
};
export function Journey({
  batch,
  org,
  request,
  close,
}: {
  batch: Batch;
  org: string;
  request: (action: string, data: object) => Promise<unknown>;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const live = useStockRevision();
  const [page, go] = useState(0),
    [retry, again] = useState(0);
  const [value, save] = useState<Result>(),
    [error, fail] = useState("");
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useEffect(() => {
    let active = true;
    fail("");
    request("batchJourney", {
      organizationId: org,
      variantId: batch.variant,
      batch: batch.batch,
      page,
    })
      .then((raw) => {
        if (!active) return;
        const data = raw as Result;
        if (page > 0 && page * 25 >= data.total) {
          go(Math.max(0, Math.ceil(data.total / 25) - 1));
          return;
        }
        save(data);
      })
      .catch((e) => {
        if (active) {
          save(undefined);
          fail(e.message || "Could not load events.");
        }
      });
    return () => {
      active = false;
    };
  }, [batch.variant, batch.batch, request, org, page, retry, live]);
  return (
    <dialog
      ref={dialog}
      onCancel={close}
      aria-labelledby="journeyTitle"
      className="swJourney"
    >
      <header>
        <button type="button" className="link" onClick={close}>
          Close timeline
        </button>
        <small>
          {batch.sku} · {batch.batch}
        </small>
        <h2 id="journeyTitle">Product timeline</h2>
        <p>
          Recorded events for this SKU and batch at your assigned locations,
          oldest first. Matching batch codes alone do not prove a transfer.
        </p>
        {value && (
          <Pager
            title="Event"
            total={value.total}
            size={25}
            page={page}
            go={(n) => {
              save(undefined);
              go(n);
              dialog.current?.scrollTo(0, 0);
            }}
          />
        )}
      </header>
      {error ? (
        <p role="alert">
          {error}{" "}
          <button type="button" onClick={() => again((v) => v + 1)}>
            Retry
          </button>
        </p>
      ) : !value ? (
        <p role="status">Loading timeline…</p>
      ) : !value.total ? (
        <p>No recorded movements for this batch.</p>
      ) : (
        <ol>
          {value.events.map((e) => (
            <li key={e.id}>
              <time dateTime={e.at}>{new Date(e.at).toLocaleString()}</time>
              <h3>
                {labels[e.event] ?? e.event.replace(/([A-Z])/g, " $1")} ·{" "}
                {e.quantity} {batch.unit}
              </h3>
              <strong>{e.location}</strong> · {e.kind} · {e.actor}
              {(e.source || e.destination) && (
                <p>{[e.source, e.destination].filter(Boolean).join(" → ")}</p>
              )}
              {e.reason && <small>{e.reason}</small>}
              {e.transfer && !e.reason?.includes(e.transfer) && (
                <small>Transfer {e.transfer}</small>
              )}
            </li>
          ))}
        </ol>
      )}
    </dialog>
  );
}
