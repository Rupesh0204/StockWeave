import { createClient } from "@supabase/supabase-js";
import type { RequestHandler } from "express";
import { z } from "zod";

export const identity = z.object({
  id: z.uuid(),
  email: z.string().min(1),
  emailVerified: z.boolean(),
});
export type AuthConfig = {
  frontend: string;
  verify: (token: string) => Promise<z.infer<typeof identity> | null>;
};

export function supabaseVerifier(
  url: string,
  key: string,
  transport = fetch,
): AuthConfig["verify"] {
  const client = createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      fetch: (input, init) =>
        transport(input, {
          ...init,
          redirect: "error",
          signal: AbortSignal.timeout(5000),
        }),
    },
  });
  return async (token) => {
    // Delegate verification to Supabase Auth. Never infer privileges from user metadata.
    const {
      data: { user },
      error,
    } = await client.auth.getUser(token);
    if (error) {
      if ([400, 401, 403, 422].includes(error.status ?? 0)) return null;
      throw error;
    }
    if (!user || user.is_anonymous || !user.email) return null;
    return identity.parse({
      id: user.id,
      email: user.email,
      emailVerified: Boolean(user.email_confirmed_at),
    });
  };
}

export function requireUser(verify: AuthConfig["verify"]): RequestHandler {
  return async (req, res, next) => {
    res.set("Cache-Control", "no-store");
    const reject = (code: string) => {
      res.set("WWW-Authenticate", "Bearer");
      res.status(401).json({ error: { code, requestId: req.id } });
    };
    const header = req.get("authorization");
    if (!header) return reject("AUTH_REQUIRED");
    const token =
      /^Bearer +([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(
        header,
      )?.[1];
    if (!token) return reject("INVALID_TOKEN");
    try {
      const user = await verify(token);
      if (!user) return reject("INVALID_TOKEN");
      res.locals.user = user;
    } catch {
      res
        .status(503)
        .json({ error: { code: "AUTH_UNAVAILABLE", requestId: req.id } });
      return;
    }
    next();
  };
}
