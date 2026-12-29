"use client";
import { useState, type FormEvent } from "react";
import { browser } from "../lib/browser";
import Brand from "./brand";
const modes = {
  login: ["Welcome back", "Sign in to your StockWeave workspace.", "Sign in"],
  register: [
    "Create your account",
    "Use your work email to find team invitations.",
    "Create account",
  ],
  forgot: [
    "Reset your password",
    "We’ll send a reset link to your email.",
    "Send reset link",
  ],
  reset: [
    "Set a new password",
    "Choose a password with at least 12 characters.",
    "Save password",
  ],
};
export default function Access({
  mode,
  invalid = false,
}: {
  mode: keyof typeof modes;
  invalid?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(
    invalid
      ? "This link expired or was opened in another browser. Please request a new one."
      : "",
  );
  const [visible, show] = useState(false);
  const [sent, setSent] = useState(false);
  const [resend, allowResend] = useState(false);
  const [title, subtitle, label] = modes[mode];
  const standard = mode === "register" || mode === "login";
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email") || "").trim(),
      password = String(form.get("password") || "");
    const action = (event.nativeEvent as SubmitEvent).submitter?.getAttribute(
      "value",
    );
    const auth = browser().auth;
    const emailRedirectTo = location.origin + "/auth/callback";
    setBusy(true);
    setMessage("");
    try {
      if (action === "google") {
        const { error } = await auth.signInWithOAuth({
          provider: "google",
          options: { redirectTo: emailRedirectTo },
        });
        if (error) throw error;
        return;
      }
      if (action === "resend") {
        const { error } = await auth.resend({
          type: "signup",
          email,
          options: { emailRedirectTo },
        });
        if (error) throw error;
      } else if (mode === "register") {
        const { data, error } = await auth.signUp({
          email,
          password,
          options: { emailRedirectTo },
        });
        if (error) throw error;
        if (data.session) {
          location.replace("/workspace");
          return;
        }
      } else if (mode === "login") {
        const { error } = await auth.signInWithPassword({ email, password });
        if (error) throw error;
        location.replace("/workspace");
        return;
      } else if (mode === "forgot") {
        const { error } = await auth.resetPasswordForEmail(email, {
          redirectTo: location.origin + "/auth/reset-password",
        });
        if (error) throw error;
      } else {
        const { error } = await auth.updateUser({ password });
        if (error) throw error;
        location.replace("/workspace");
        return;
      }
      setSent(true);
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code === "email_not_confirmed") allowResend(true);
      setMessage(
        code === "email_not_confirmed"
          ? "Verify your email before signing in."
          : code === "invalid_credentials"
            ? "Email or password is incorrect."
            : code === "over_email_send_rate_limit"
              ? "Too many email requests. Wait before trying again."
              : e instanceof Error
                ? e.message
                : "Please try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="entry">
      <section className="entryPanel">
        <Brand />
        <div className="accessBox">
          {sent ? (
            <>
              <h1>Check your inbox</h1>
              <p>
                If eligible, you’ll receive a{" "}
                {mode === "forgot" ? "password reset" : "verification"} link.
                Open it in this browser to continue.
              </p>
              <a href="/login">Return to sign in</a>
            </>
          ) : (
            <>
              <h1>{title}</h1>
              <p>{subtitle}</p>
              <form onSubmit={submit}>
                <button
                  type="submit"
                  hidden
                  aria-hidden="true"
                  tabIndex={-1}
                  style={{ display: "none" }}
                  disabled={busy}
                >
                  Submit
                </button>
                {standard && (
                  <>
                    <button
                      className="google"
                      value="google"
                      formNoValidate
                      disabled={busy}
                    >
                      <svg
                        aria-hidden="true"
                        width="19"
                        height="19"
                        viewBox="0 0 24 24"
                      >
                        <path
                          fill="#4285f4"
                          d="M22.6 12.3c0-.8-.1-1.5-.2-2.2H12v4.2h6a5.3 5.3 0 0 1-2.3 3.5l3.6 2.7c2.1-1.9 3.3-4.7 3.3-8.2Z"
                        />
                        <path
                          fill="#34a853"
                          d="M12 23c3 0 5.5-1 7.3-2.5l-3.6-2.7A6.5 6.5 0 0 1 5.8 14l-3.7 2.8A11 11 0 0 0 12 23Z"
                        />
                        <path
                          fill="#fbbc05"
                          d="M5.8 14a7 7 0 0 1 0-4L2.1 7.2a11 11 0 0 0 0 9.6Z"
                        />
                        <path
                          fill="#ea4335"
                          d="M5.8 10A6.5 6.5 0 0 1 12 5.4c1.6 0 3 .6 4.2 1.7l3.2-3.2A10.7 10.7 0 0 0 12 1 11 11 0 0 0 2.1 7.2Z"
                        />
                      </svg>
                      Continue with Google
                    </button>
                    <div className="divider">or use email</div>
                  </>
                )}
                {mode !== "reset" && (
                  <label>
                    Email address
                    <input
                      type="email"
                      name="email"
                      placeholder="you@company.com"
                      autoComplete="email"
                      required
                    />
                  </label>
                )}
                {mode !== "forgot" && (
                  <div>
                    <div className="row">
                      <label htmlFor="password">
                        {mode === "reset" ? "New password" : "Password"}
                      </label>
                      {mode === "login" && (
                        <a href="/forgot-password">Forgot password?</a>
                      )}
                    </div>
                    <div className="password">
                      <input
                        id="password"
                        type={visible ? "text" : "password"}
                        name="password"
                        required
                        minLength={mode === "login" ? 1 : 12}
                        placeholder={
                          mode === "login"
                            ? "Enter your password"
                            : "At least 12 characters"
                        }
                        autoComplete={
                          mode === "login" ? "current-password" : "new-password"
                        }
                      />
                      <button
                        type="button"
                        className="link"
                        onClick={() => show(!visible)}
                      >
                        {visible ? "Hide" : "Show"}
                      </button>
                    </div>
                  </div>
                )}
                {message && <p role="alert">{message}</p>}
                <button disabled={busy}>{busy ? "Please wait…" : label}</button>
                {resend && (
                  <button
                    value="resend"
                    formNoValidate
                    disabled={busy}
                    className="link"
                  >
                    Resend verification email
                  </button>
                )}
              </form>
              <div className="foot">
                {mode === "login" ? (
                  <>
                    New to StockWeave? <a href="/register">Create an account</a>
                  </>
                ) : (
                  <a href="/login">Back to sign in</a>
                )}
              </div>
            </>
          )}
        </div>
        <small>StockWeave — Your Business Impact Partner</small>
      </section>
      <aside className="visual" aria-label="StockWeave network illustration">
        <div className="eyebrow">Inventory intelligence</div>
        <h2>
          Every branch,
          <br />
          <em>in focus.</em>
        </h2>
        <svg viewBox="0 0 600 380" aria-hidden="true">
          {Array.from({ length: 23 }, (_, i) => (
            <path
              key={i}
              d={`M-5 ${100 + i * 6} C230 ${100 + i * 6}, 345 ${340 - i * 14}, 610 ${250 - i * 7}`}
              stroke={i % 4 === 0 ? "#bcffbd" : "#47b7a3"}
              strokeWidth="1.25"
              fill="none"
            />
          ))}
          {[
            [114, 137],
            [314, 188],
            [492, 232],
          ].map(([x, y]) => (
            <g key={x} transform={`translate(${x} ${y})`}>
              <circle r="24" fill="#bffed2" opacity=".13" />
              <circle r="12" fill="#083c3e" stroke="#bbffbd" />
              <circle r="5" fill="#bdffbb" />
            </g>
          ))}
        </svg>
        <p>
          Track inventory across locations, spot demand shifts and coordinate
          your team.
        </p>
      </aside>
    </main>
  );
}
