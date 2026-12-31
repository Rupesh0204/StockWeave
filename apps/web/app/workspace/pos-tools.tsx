import { useEffect, useRef, useState } from "react";
import { money, qr, type Item, type Receipt } from "./pos-data";

// Permission is requested only after a deliberate tap. Never upload or retain frames.
export function Scanner({
  read,
  close,
  preference,
}: {
  read: (code: string) => void;
  close: () => void;
  preference: string;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [allowed, allow] = useState(() => {
    try {
      return localStorage.getItem(preference) === "yes";
    } catch {
      return false;
    }
  });
  const [error, fail] = useState("");
  const [attempt, retry] = useState(0);
  const handler = useRef({ read, close });
  useEffect(() => {
    handler.current = { read, close };
  }, [read, close]);
  function choose(remember: boolean) {
    try {
      if (remember) localStorage.setItem(preference, "yes");
      else localStorage.removeItem(preference);
    } catch {
      /* Device storage is optional. */
    }
    allow(true);
  }
  useEffect(() => {
    if (!allowed) return;
    const element = video.current!;
    let stopped = false,
      stream: MediaStream | undefined,
      controls: { stop: () => void } | undefined;
    function stop() {
      stopped = true;
      controls?.stop();
      controls = undefined;
      stream?.getTracks().forEach((track) => track.stop());
      stream = undefined;
      element.srcObject = null;
    }
    function leave() {
      stop();
      handler.current.close();
    }
    function visibility() {
      if (document.hidden) leave();
    }
    async function start() {
      try {
        if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
          fail(
            "Open StockWeave over HTTPS on your phone, or enter the product code below.",
          );
          return;
        }
        const { BrowserMultiFormatReader } = await import("@zxing/browser");
        if (stopped) return;
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: "environment" },
            width: { ideal: 1280 },
          },
          audio: false,
        });
        if (stopped) {
          stop();
          return;
        }
        const reader = new BrowserMultiFormatReader();
        controls = await reader.decodeFromStream(
          stream,
          element,
          (result, _error, control) => {
            if (!result || stopped) return;
            controls = control;
            stop();
            handler.current.read(result.getText());
          },
        );
        if (stopped) stop();
      } catch (e) {
        if (stopped) return;
        stop();
        const code = (e as Error).name;
        fail(
          code === "NotAllowedError"
            ? "Camera access denied. Allow camera for this site in site settings, or type the SKU."
            : code === "NotFoundError"
              ? "No camera found. Enter a product code instead."
              : "Camera unavailable. Close other camera apps and retry.",
        );
      }
    }
    window.addEventListener("pagehide", leave);
    document.addEventListener("visibilitychange", visibility);
    void start();
    return () => {
      window.removeEventListener("pagehide", leave);
      document.removeEventListener("visibilitychange", visibility);
      stop();
    };
  }, [attempt, allowed]);
  return (
    <div className="camera" role="region" aria-label="Product scanner">
      {!allowed ? (
        <>
          <strong>Use the camera for this sale?</strong>
          <p>
            Scan one label at a time. Images stay on this device. Your browser
            may also ask for site permission.
          </p>
          <div className="row">
            <button type="button" onClick={() => choose(false)}>
              Allow this time
            </button>
            <button type="button" className="link" onClick={() => choose(true)}>
              Remember on this site
            </button>
            <button type="button" className="link" onClick={close}>
              Deny
            </button>
          </div>
          <small>
            Remember skips this step for this account. The camera only opens
            when you tap Scan.
          </small>
        </>
      ) : (
        <>
          <video
            muted
            playsInline
            hidden={!!error}
            ref={video}
            aria-label="Scan product label"
          />
          <p role="status">
            {error ||
              "Center one StockWeave QR code or barcode. Scanning stops after one match."}
          </p>
          <div className="row">
            {error && (
              <button
                type="button"
                onClick={() => {
                  fail("");
                  retry((x) => x + 1);
                }}
              >
                Retry camera
              </button>
            )}
            <button type="button" className="link" onClick={close}>
              Close camera
            </button>
            <button
              type="button"
              className="link"
              onClick={() => {
                try {
                  localStorage.removeItem(preference);
                } catch {}
                close();
              }}
            >
              Forget choice
            </button>
          </div>
        </>
      )}
    </div>
  );
}
export function Label({ item, close }: { item: Item; close: () => void }) {
  const matrix = useRef<HTMLCanvasElement>(null),
    barcode = useRef<SVGSVGElement>(null);
  const [state, set] = useState("Generating label…");
  useEffect(() => {
    let active = true;
    async function render() {
      try {
        const [{ default: QR }, { default: barcodeWriter }] = await Promise.all(
          [import("qrcode"), import("jsbarcode")],
        );
        if (!active) return;
        barcodeWriter(barcode.current!, item.sku, {
          format: "CODE128",
          height: 64,
          width: 2,
          margin: 12,
          fontSize: 17,
        });
        await QR.toCanvas(matrix.current!, qr(item.id), {
          width: 192,
          margin: 4,
          errorCorrectionLevel: "M",
        });
        if (active) set("");
      } catch {
        if (active) set("Could not generate label. Reopen to try again.");
      }
    }
    void render();
    return () => {
      active = false;
    };
  }, [item]);
  return (
    <section className="printPanel">
      <div className="row noPrint">
        <h2>Product label</h2>
        <button className="link" onClick={close}>
          Close
        </button>
      </div>
      <div className="paper sticker">
        <strong>StockWeave</strong>
        <div>{item.name}</div>
        <canvas ref={matrix} aria-label="Variant QR code" />
        <svg ref={barcode} aria-label="Code 128 SKU barcode" />
        <b>
          {money(item.price, item.currency)} / {item.unit}
        </b>
      </div>
      {state ? (
        <p role="status">{state}</p>
      ) : (
        <button className="noPrint" onClick={() => window.print()}>
          Print label
        </button>
      )}
    </section>
  );
}

export function Invoice({ bill }: { bill: Receipt }) {
  const amount = (n: number) => money(n, bill.currency);
  const custom = bill.lines.some(
    (l) =>
      l.direction === "sold" &&
      ((l.taxBps ?? bill.taxBps) !== bill.taxBps ||
        (l.discountBps ?? bill.discountBps) !== bill.discountBps),
  );
  return (
    <div className="paper">
      <div className="row">
        <h2>{bill.company}</h2>
        <strong>
          #{bill.number} · {bill.kind}
        </strong>
      </div>
      <div>
        {bill.outlet} · {bill.address}
      </div>
      <small>
        {new Date(bill.created).toLocaleString("en-IN", {
          timeZone: bill.timezone,
        })}{" "}
        ({bill.timezone}) · {bill.cashier}
      </small>
      {bill.originalNumber && (
        <p>
          Original invoice #{bill.originalNumber} · {bill.reason}
        </p>
      )}
      {bill.lines.map((l) => (
        <div className="line" key={l.direction + l.id}>
          <strong>{l.name}</strong>
          <div className="row">
            <span>
              {l.sku} · {l.direction === "returned" ? "Return " : ""}
              {l.quantity} {l.unit} × {amount(l.price)}
            </span>
            <span>{amount(l.total)}</span>
          </div>
          {l.direction === "sold" && l.taxBps != null && (
            <small>
              Discount {(l.discountBps ?? 0) / 100}% · {amount(l.discount ?? 0)}{" "}
              / {bill.taxMode ? "GST" : "Tax"} {l.taxBps / 100}% ·{" "}
              {amount(l.tax ?? 0)}
            </small>
          )}
        </div>
      ))}
      <div className="line">
        {[
          ["Subtotal", amount(bill.subtotal)],
          [
            custom ? "Discount" : "Discount (" + bill.discountBps / 100 + "%)",
            amount(-bill.discount),
          ],
          ...(bill.taxMode === "split"
            ? [
                ["CGST", amount(bill.cgst ?? 0)],
                ["SGST", amount(bill.sgst ?? 0)],
              ]
            : [
                [
                  bill.taxMode === "igst"
                    ? "IGST"
                    : custom
                      ? "Tax"
                      : "Tax (" + bill.taxBps / 100 + "%)",
                  amount(bill.tax),
                ],
              ]),
          ["Refund", amount(-bill.refund)],
        ].map(([name, value]) => (
          <div key={name} className="row">
            <span>{name}</span>
            <span>{value}</span>
          </div>
        ))}
      </div>
      <div className="row">
        <strong>
          {bill.total < 0 ? "Refunded" : "Total"} · {bill.payment.toUpperCase()}
        </strong>
        <strong>{amount(Math.abs(bill.total))}</strong>
      </div>
      {bill.cashReceived != null && (
        <div className="row">
          <span>Cash received {amount(bill.cashReceived)}</span>
          <span>Change {amount(bill.changeDue ?? 0)}</span>
        </div>
      )}
      <small>StockWeave · Payment record only</small>
    </div>
  );
}
