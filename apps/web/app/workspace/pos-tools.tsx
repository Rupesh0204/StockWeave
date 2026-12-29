import { useEffect, useRef, useState } from "react";
import { money, qr, type Item, type Receipt } from "./pos-data";

export function Scanner({
  read,
  close,
}: {
  read: (code: string) => void;
  close: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState("");
  const handler = useRef(read);
  useEffect(() => {
    handler.current = read;
  }, [read]);
  useEffect(() => {
    let stopped = false;
    let stop: (() => void) | undefined;
    const element = video.current!;
    async function start() {
      try {
        const { BrowserMultiFormatReader } = await import("@zxing/browser");
        if (stopped) return;
        const reader = new BrowserMultiFormatReader();
        const controls = await reader.decodeFromConstraints(
          { video: { facingMode: { ideal: "environment" } }, audio: false },
          element,
          (result, _error, control) => {
            if (result && !stopped) {
              stopped = true;
              control.stop();
              handler.current(result.getText());
            }
          },
        );
        stop = () => controls.stop();
        if (stopped) stop();
      } catch {
        if (!stopped)
          setError(
            "Camera unavailable. Check camera permission on localhost or HTTPS, or type the SKU.",
          );
      }
    }
    void start();
    return () => {
      stopped = true;
      stop?.();
      (element.srcObject as MediaStream | null)
        ?.getTracks?.()
        .forEach((t) => t.stop());
    };
  }, []);
  return (
    <div className="camera">
      <video muted playsInline ref={video} aria-label="Scan product label" />
      <p role="status">
        {error || "Center one QR code or barcode in the frame."}
      </p>
      <button type="button" className="link" onClick={close}>
        Close camera
      </button>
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
        </div>
      ))}
      <div className="line">
        {[
          ["Subtotal", amount(bill.subtotal)],
          [
            "Discount (" + bill.discountBps / 100 + "%)",
            amount(-bill.discount),
          ],
          ["Tax (" + bill.taxBps / 100 + "%)", amount(bill.tax)],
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
      <small>StockWeave · Payment record only</small>
    </div>
  );
}
