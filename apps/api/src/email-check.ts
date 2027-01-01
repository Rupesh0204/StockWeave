import { createClient } from "@supabase/supabase-js";
import { json, Router } from "express";
import { z } from "zod";
import type { AccountStore } from "./account.ts";

export type MailCodes = {
  send: (email: string) => Promise<boolean>;
  check: (email: string, token: string) => Promise<string | undefined>;
};
export function supabaseCodes(url: string, key: string): MailCodes {
  const client = () =>
    createClient(url, key, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
      global: {
        fetch: (input, init) =>
          fetch(input, {
            ...init,
            redirect: "error",
            signal: AbortSignal.timeout(12000),
          }),
      },
    });
  return {
    async send(email) {
      const { error } = await client().auth.signInWithOtp({
        email,
        options: { shouldCreateUser: false },
      });
      return !error;
    },
    async check(email, token) {
      const isolated = client();
      const { error, data } = await isolated.auth.verifyOtp({
        email,
        token,
        type: "email",
      });
      if (error || !data.user || !data.session) return;
      await isolated.auth.signOut({ scope: "local" });
      return data.user.id;
    },
  };
}
const roles = new Set(["owner", "admin", "regional_manager"]);
const overview = z.object({
  organizations: z.array(z.object({ role: z.string() })),
});
const session = z.object({ sub: z.uuid(), session_id: z.uuid() });
export function verification(codes: MailCodes, db?: Partial<AccountStore>) {
  const router = Router();
  const grants = new Map<string, number>();
  const challenges = new Map<
    string,
    { key: string; until: number; attempts: number; ready: boolean }
  >();
  const cooldown = new Map<string, number>();
  router.use(async (req, res, next) => {
    const user = res.locals.user;
    if (!user.emailVerified || !db?.account) return res.sendStatus(403);
    const fail = (status: number, code: string) =>
      res.status(status).json({ error: { code, requestId: req.id } });
    try {
      const full = req.method === "POST" && req.path === "/overview";
      const info = await db.account(
        user.id,
        full ? "overview" : "loginScope",
        {},
      );
      const needs = overview
        .parse(info)
        .organizations.some((o) => roles.has(o.role));
      const now = Date.now();
      for (const [key, until] of grants) if (until <= now) grants.delete(key);
      for (const [id, c] of challenges)
        if (c.until <= now) challenges.delete(id);
      for (const [id, until] of cooldown) if (until <= now) cooldown.delete(id);
      if (needs) {
        // requireUser has already authenticated this exact bearer with Supabase.
        const payload = req.headers.authorization!.split(".")[1];
        const claims = session.parse(
          JSON.parse(Buffer.from(payload, "base64url").toString()),
        );
        if (claims.sub !== user.id) return fail(401, "INVALID_TOKEN");
        const key = [user.id, user.email, claims.session_id].join(":");
        if (!grants.has(key)) {
          if (
            req.method !== "POST" ||
            !["/otp/send", "/otp/verify"].includes(req.path)
          )
            return fail(403, "OTP_REQUIRED");
          res.locals.step = { key, id: user.id, email: user.email };
          return next();
        }
      }
      if (req.path.startsWith("/otp/"))
        return res.json({ data: { verified: true } });
      if (full) res.locals.overview = info;
      return next();
    } catch {
      res.set("Retry-After", "3");
      return fail(503, "VERIFICATION_UNAVAILABLE");
    }
  });
  router.post("/otp/send", async (_req, res) => {
    const { id, email, key } = res.locals.step;
    if (cooldown.has(id))
      return res.status(429).json({ error: { code: "OTP_WAIT" } });
    cooldown.set(id, Date.now() + 60000);
    const entry = {
      key,
      until: Date.now() + 600000,
      attempts: 0,
      ready: false,
    };
    challenges.set(id, entry);
    try {
      entry.ready = await codes.send(email);
    } catch {
      entry.ready = false;
    }
    if (!entry.ready)
      return res.status(503).json({ error: { code: "OTP_DELIVERY" } });
    res.json({ data: { sent: true } });
  });
  router.post("/otp/verify", json({ limit: "1kb" }), async (req, res) => {
    const { id, email, key } = res.locals.step;
    const c = challenges.get(id);
    const token = z
      .string()
      .regex(/^\d{6,10}$/)
      .safeParse(req.body?.token);
    if (!c?.ready || c.key !== key || !token.success || c.attempts >= 5)
      return res.status(403).json({ error: { code: "OTP_INVALID" } });
    c.ready = false;
    c.attempts++;
    try {
      if (
        (await codes.check(email, token.data)) === id &&
        challenges.get(id) === c &&
        c.until > Date.now()
      ) {
        challenges.delete(id);
        grants.set(key, Date.now() + 8 * 3600000);
        return res.json({ data: { verified: true } });
      }
    } catch {
      return res
        .status(503)
        .json({ error: { code: "VERIFICATION_UNAVAILABLE" } });
    } finally {
      c.ready = true;
    }
    return res.status(403).json({ error: { code: "OTP_INVALID" } });
  });
  // No business route can be reached through an unverified challenge.
  router.use((_req, res, next) =>
    res.locals.step ? res.sendStatus(403) : next(),
  );
  return router;
}
