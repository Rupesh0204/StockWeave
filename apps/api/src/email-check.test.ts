import { test, expect, vi } from "vitest";
import { createApp } from "./app.ts";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
test("workspace enforces step-up for current privileged memberships across sessions", async () => {
  const id = randomUUID(),
    email = "person@example.org";
  const codes = {
    send: vi.fn(async () => true),
    check: vi.fn(async (_email: string, code: string) =>
      code === "123456" ? id : randomUUID(),
    ),
  };
  let role = "cashier";
  const db = {
    healthy: async () => true,
    account: vi.fn(async () => ({ organizations: [{ role }] })),
  };
  const server = createApp(
    "http://localhost:8000",
    {
      frontend: "http://localhost:3000",
      verify: async () => ({ id, email, emailVerified: true }),
    },
    db,
    codes,
  ).listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw Error();
    let session = randomUUID();
    const post = async (action: string, body: object = {}) =>
      fetch("http://127.0.0.1:" + address.port + "/api/v1/account/" + action, {
        method: "POST",
        headers: {
          Authorization:
            "Bearer test." +
            Buffer.from(
              JSON.stringify({ session_id: session, sub: id }),
            ).toString("base64url") +
            ".test",
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      });
    for (role of [
      "branch_manager",
      "warehouse_manager",
      "cashier",
      "inventory_staff",
      "analyst",
    ])
      expect((await post("overview")).status).toBe(200);
    for (role of ["owner", "admin", "regional_manager"])
      expect(
        (await post("workspace", { organizationId: randomUUID() })).status,
      ).toBe(403);
    expect(db.account).toHaveBeenLastCalledWith(id, "loginScope", {});
    expect(codes.send).not.toHaveBeenCalled();
    expect((await post("otp/send", { email: "another@example.org" })).ok).toBe(
      true,
    );
    expect(codes.send).toHaveBeenCalledWith(email);
    expect((await post("otp/send")).status).toBe(429);
    expect((await post("otp/verify", { token: "000000" })).status).toBe(403);
    expect((await post("overview")).status).toBe(403);
    expect((await post("otp/verify", { token: "123456" })).ok).toBe(true);
    expect((await post("overview")).status).toBe(200);
    session = randomUUID();
    expect((await post("overview")).status).toBe(403);
    expect((await post("otp/verify", { token: "123456" })).status).toBe(403);
  } finally {
    server.close();
  }
});
