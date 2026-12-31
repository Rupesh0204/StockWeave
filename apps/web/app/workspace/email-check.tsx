import { useState, type FormEvent } from "react";
import { browser } from "../../lib/browser";

export default function EmailCheck({
  api,
  email,
}: {
  api: string;
  email: string;
}) {
  const [busy, wait] = useState(false),
    [sent, sending] = useState(false),
    [message, tell] = useState("");
  async function run(token?: string) {
    wait(true);
    tell("");
    try {
      const {
        data: { session },
      } = await browser().auth.getSession();
      if (!session) {
        location.replace("/login");
        return;
      }
      const r = await fetch(
        api + "/api/v1/account/otp/" + (token ? "verify" : "send"),
        {
          method: "POST",
          headers: {
            Authorization: "Bearer " + session.access_token,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(token ? { token } : {}),
          cache: "no-store",
        },
      );
      const payload = await r.json();
      if (r.ok && payload.data?.verified) {
        location.reload();
        return;
      }
      if (r.ok && payload.data?.sent) {
        sending(true);
        tell("Check your inbox. Enter the code within 10 minutes.");
        return;
      }
      tell(
        (
          {
            OTP_WAIT: "Wait one minute before requesting another code.",
            OTP_INVALID:
              "Invalid or expired code. Check the code or request a new one.",
            OTP_DELIVERY:
              "Could not send an email. Ask the administrator to check Supabase email delivery.",
          } as Record<string, string>
        )[payload.error?.code] ?? "Verification unavailable. Try again.",
      );
    } catch {
      tell("Connection failed. Check your network and try again.");
    } finally {
      wait(false);
    }
  }
  function confirm(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    void run(String(new FormData(e.currentTarget).get("token")).trim());
  }
  return (
    <section style={{ maxWidth: 480, margin: "9vh auto" }}>
      <h1>Verify your email</h1>
      <p>
        Your role requires an additional code sent to <strong>{email}</strong>.
      </p>
      {message && (
        <p role="status" className="notice">
          {message}
        </p>
      )}
      {sent && (
        <form onSubmit={confirm}>
          <label>
            Email code
            <input
              name="token"
              required
              pattern="[0-9]{6,10}"
              maxLength={10}
              inputMode="numeric"
              autoComplete="one-time-code"
            />
          </label>
          <button disabled={busy}>Verify and continue</button>
        </form>
      )}
      <button
        disabled={busy}
        className={sent ? "link" : undefined}
        onClick={() => void run()}
      >
        {busy ? "Please wait…" : sent ? "Send a new code" : "Email me a code"}
      </button>
    </section>
  );
}
