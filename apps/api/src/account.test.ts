import { once } from "node:events";
import { test, expect, vi } from "vitest";
import { createApp } from "./app.ts";

test("account requests use only the verified actor and reject forged fields", async () => {
  const id = "12345678-1234-4123-8123-123456789012";
  const account = vi.fn<
    (actor: string, action: string, data: object) => Promise<object>
  >(async () => ({ name: "Example" }));
  const server = createApp(
    "http://localhost:8000",
    {
      frontend: "http://localhost:3000",
      verify: async (token) => ({
        id,
        email: "person@example.org",
        emailVerified: token === "verified.user.test",
      }),
    },
    { healthy: async () => true, account },
  ).listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw Error();
    const port = address.port;
    function post(action: string, data: object, token = "verified.user.test") {
      return fetch("http://127.0.0.1:" + port + "/api/v1/account/" + action, {
        method: "POST",
        headers: {
          authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(data),
      });
    }
    expect((await post("overview", {}, "unverified.user.test")).status).toBe(
      403,
    );
    expect((await post("create", { actor: id, name: "Other" })).status).toBe(
      422,
    );
    expect(
      (
        await post("invite", {
          organizationId: id,
          role: "owner",
          email: "member@example.org",
        })
      ).status,
    ).toBe(422);
    const assistant = {
      organizationId: id,
      example: true,
      shipment: false,
      question: "When will stock run out?",
    };
    expect((await post("assistant", { ...assistant, actor: id })).status).toBe(
      422,
    );
    expect(account).not.toHaveBeenCalled();
    account.mockRejectedValueOnce({ code: "42501" });
    expect((await post("assistant", assistant)).status).toBe(403);
    expect(account).toHaveBeenCalledWith(id, "forecastDemo", {
      organizationId: id,
    });
    expect(
      (await (await post("assistant", assistant)).json()).data.rows[0].value,
    ).toBe("2026-01-02");
    expect((await post("profile", { name: " Example " })).status).toBe(200);
    expect(account).toHaveBeenCalledWith(id, "profile", { name: "Example" });
    account.mockRejectedValueOnce({ code: "42501" });
    expect((await post("workspace", { organizationId: id })).status).toBe(403);
  } finally {
    server.close();
  }
});
