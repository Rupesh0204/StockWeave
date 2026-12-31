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
    expect(
      (await post("profile", { name: "Taylor", phone: "123" })).status,
    ).toBe(422);
    expect(
      (
        await post("profile", {
          name: "Taylor",
          organizationId: id,
          availability: "99",
        })
      ).status,
    ).toBe(422);
    expect(account).not.toHaveBeenCalled();
    expect(
      (await post("profile", { name: "Taylor", phone: "+1 (202) 555-0123" }))
        .ok,
    ).toBe(true);
    expect(account).toHaveBeenCalledWith(id, "profile", {
      name: "Taylor",
      phone: "+12025550123",
    });
    account.mockRejectedValueOnce({ code: "42501" });
    expect((await post("assistant", assistant)).status).toBe(403);
    expect(account).toHaveBeenCalledWith(id, "forecastDemo", {
      organizationId: id,
    });
    expect(
      (await (await post("assistant", assistant)).json()).data.rows[0].value,
    ).toBe("2026-01-02");
    const scenario = {
      organizationId: id,
      example: true,
      changes: {
        percent: 50,
        start: 2,
        end: 5,
        delay: 2,
        extra: 40,
        arrival: 4,
      },
    };
    expect((await post("scenario", { ...scenario, actor: id })).status).toBe(
      422,
    );
    account.mockRejectedValueOnce({ code: "42501" });
    expect((await post("scenario", scenario)).status).toBe(403);
    expect(
      (await (await post("scenario", scenario)).json()).data.protectedRevenue,
    ).toBe(8000000);
    const scope = { organizationId: id, locationId: id };
    const incoming = {
      ...scope,
      preview: true,
      event: {
        kind: "receipt",
        source: "ERP",
        eventId: "1",
        batch: "B",
        expires: null,
        quantity: 1,
        sku: "shirt",
      },
    };
    expect((await post("importEvent", { ...incoming, actor: id })).status).toBe(
      422,
    );
    expect((await post("importEvent", incoming)).status).toBe(200);
    expect(account).toHaveBeenCalledWith(id, "importEvent", {
      ...incoming,
      event: { ...incoming.event, sku: "SHIRT", source: "erp" },
    });
    account.mockRejectedValueOnce({ code: "42501" });
    expect((await post("report", { ...scope, type: "inventory" })).status).toBe(
      403,
    );
    expect((await post("reportStock", scope)).status).toBe(404);
    const task = {
      organizationId: id,
      taskId: id,
      revision: 0,
      action: "escalate",
      note: "Awaiting delivery",
    };
    expect((await post("taskUpdate", { ...task, actor: id })).status).toBe(422);
    expect((await post("taskUpdate", { ...task, note: " " })).status).toBe(422);
    account.mockRejectedValueOnce({ code: "P1901" });
    expect((await post("taskUpdate", task)).status).toBe(409);
    expect(account).toHaveBeenCalledWith(id, "taskUpdate", task);
    expect(
      (await post("tasks", { organizationId: id, filter: "mine" })).status,
    ).toBe(200);
    expect((await post("profile", { name: " Example " })).status).toBe(200);
    expect(account).toHaveBeenCalledWith(id, "profile", { name: "Example" });
    account.mockRejectedValueOnce({ code: "42501" });
    expect((await post("workspace", { organizationId: id })).status).toBe(403);
  } finally {
    server.close();
  }
});
