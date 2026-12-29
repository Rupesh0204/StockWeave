import { once } from "node:events";
import { test, expect, vi } from "vitest";
import { createApp } from "./app.ts";
import { supabaseVerifier } from "./auth.ts";

const frontend = "http://localhost:3000";
const token = "test.only.token";
const profile = {
  id: "12345678-1234-4123-8123-123456789012",
  email: "person@example.com",
  email_confirmed_at: "2026-01-01T00:00:00Z",
  user_metadata: { admin: true },
};
const transport = vi.fn<typeof fetch>();
const verify = supabaseVerifier(
  "https://example.supabase.co",
  "sb_publishable_test",
  transport,
);
test("identity requires a token, checks Supabase and limits returned fields", async () => {
  const server = createApp("http://127.0.0.1:1", { frontend, verify }).listen(
    0,
    "127.0.0.1",
  );
  try {
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw Error();
    const url = "http://127.0.0.1:" + address.port + "/api/v1/auth/me";
    for (const origin of [frontend, "https://untrusted.example"]) {
      const r = await fetch(url, {
        method: "OPTIONS",
        headers: {
          origin,
          "Access-Control-Request-Method": "GET",
          "Access-Control-Request-Headers": "authorization",
        },
      });
      expect(r.headers.get("access-control-allow-origin")).toBe(
        origin === frontend ? frontend : null,
      );
    }
    for (const authorization of ["", "Basic abc", "Bearer malformed"]) {
      const r = await fetch(url, { headers: { authorization } });
      expect(r.status).toBe(401);
      expect(r.headers.get("www-authenticate")).toBe("Bearer");
    }
    expect(transport).not.toHaveBeenCalled();
    const request = () =>
      fetch(url, {
        headers: { authorization: "Bearer " + token, origin: frontend },
      });
    transport.mockResolvedValueOnce(Response.json(profile));
    const ok = await request();
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toBe("no-store");
    expect(await ok.json()).toEqual({
      data: { id: profile.id, email: profile.email, emailVerified: true },
    });
    const [endpoint, options] = transport.mock.calls[0];
    expect(String(endpoint)).toBe("https://example.supabase.co/auth/v1/user");
    expect(new Headers(options?.headers).get("authorization")).toBe(
      "Bearer " + token,
    );
    for (const [status, expected, code] of [
      [401, 401, "INVALID_TOKEN"],
      [503, 503, "AUTH_UNAVAILABLE"],
    ] as const) {
      transport.mockResolvedValueOnce(
        Response.json({ message: "private diagnostic" }, { status }),
      );
      const rejected = await request();
      expect(rejected.status).toBe(expected);
      expect(await rejected.json()).toEqual({
        error: { code, requestId: expect.anything() },
      });
    }
  } finally {
    server.close();
  }
});
