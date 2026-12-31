"use client";
import { useEffect, useState, useRef } from "react";
import { usePathname } from "next/navigation";
import { Icon, type Request } from "./navigation";
import Assistant from "./assistant";
import "./help.css";

export function Help({
  org,
  request,
  enabled = false,
  open,
  onToggle,
}: {
  org?: string;
  request?: Request;
  enabled?: boolean;
  open: boolean;
  onToggle: (open: boolean) => void;
}) {
  const control = useRef<HTMLButtonElement>(null),
    panel = useRef<HTMLDialogElement>(null);
  const [mounted, mount] = useState(false);
  useEffect(() => {
    const d = panel.current;
    if (open) {
      mount(true);
      if (d && !d.open) d.showModal();
    } else if (d?.open) {
      d.close();
      control.current?.focus();
    }
  }, [open]);
  return (
    <>
      <button
        className="swBubble"
        aria-expanded={open}
        aria-label={enabled ? "Ask StockWeave AI" : "StockWeave help"}
        title={enabled ? "Ask StockWeave AI" : "StockWeave help"}
        onClick={() => onToggle(true)}
        ref={control}
      >
        <Icon name="bot" size={27} />
        <Icon name="spark" size={15} />
      </button>
      <dialog
        className="swChat workspace"
        aria-label="StockWeave assistant"
        ref={panel}
        onCancel={() => onToggle(false)}
        onClick={(e) => {
          if (e.target === e.currentTarget) onToggle(false);
        }}
      >
        <div>
          <div className="swChatTop">
            <Icon name="bot" size={25} />
            <div>
              <strong>{enabled ? "Ask StockWeave" : "StockWeave help"}</strong>
              <small>
                {enabled ? "Read-only AI · English" : "Quick answers"}
              </small>
            </div>
            <button
              aria-label="Close assistant"
              onClick={() => onToggle(false)}
            >
              <Icon name="close" />
            </button>
          </div>
          <div className="swChatBody">
            {mounted && enabled && org && request ? (
              <Assistant
                key={org}
                org={org}
                request={request}
                embedded
                back={() => onToggle(false)}
              />
            ) : (
              <>
                {org ? (
                  <>
                    <p>
                      Business forecasts are available to managers and analysts
                      with reporting access.
                    </p>
                    <details>
                      <summary>How do I record a sale?</summary>
                      <p>
                        Open Point of sale, select your outlet and scan the
                        product. Confirm settlement before completing the sale.
                      </p>
                    </details>
                    <details>
                      <summary>What if my connection drops?</summary>
                      <p>
                        Keep the register open. Queued sales sync when you
                        reconnect. Check Receipts before billing again.
                      </p>
                    </details>
                    <details>
                      <summary>How do I find stock?</summary>
                      <p>
                        Open Inventory and choose an assigned location. Search
                        for a product or SKU to see available stock.
                      </p>
                    </details>
                  </>
                ) : (
                  <>
                    <p>
                      Sign in and select a workspace to access business
                      information.
                    </p>
                    <details>
                      <summary>How can I join my company?</summary>
                      <p>
                        Ask your administrator to invite your work email. Sign
                        in with that address and accept the invitation under
                        Profile & access.
                      </p>
                    </details>
                    <details>
                      <summary>Can I use Google?</summary>
                      <p>
                        Choose Continue with Google using the account associated
                        with your invitation.
                      </p>
                    </details>
                    <a href="/forgot-password">Reset my password</a>
                  </>
                )}
              </>
            )}
          </div>
        </div>
      </dialog>
    </>
  );
}
export function PublicHelp() {
  const path = usePathname();
  const [open, toggle] = useState(false);
  return path?.startsWith("/workspace") ? null : (
    <Help open={open} onToggle={toggle} />
  );
}
