import { test, expect } from "vitest";
import { once } from "node:events";
import { createApp } from "./app.js";
import { planningNote } from "./impact.js";
test("restock guidance flags uncertain demand", () => {
  expect(
    planningNote({
      points: [],
      model: "seasonal",
      through: "2026-12-01",
      evaluation: { predictedTotal: 180, actualTotal: 100, wape: 0.85 },
    }),
  ).toContain("Review local sales");
});
test("live updates, input validation, timeouts and employee quotas", async () => {
  const id = "00000000-0000-4000-8000-000000000001";
  let role = "admin";
  let revision = 0,
    reads = 0;
  let resolve!: () => void;
  const ready = new Promise<void>((done) => {
    resolve = done;
  });
  const server = createApp(
    "http://localhost:8000",
    {
      frontend: "http://localhost:3000",
      verify: async () => ({
        id,
        email: "test@example.org",
        emailVerified: true,
      }),
    },
    {
      healthy: async () => true,
      account: async (actor, action) => {
        expect(actor).toBe(id);
        if (action === "watchStock") {
          if (++reads === 2) resolve();
          return [role, [["branch", "today", revision]]];
        }
        if (action === "stockMove") {
          revision++;
          return {};
        }
        if (action === "batchJourney")
          throw Object.assign(Error("server details"), { code: "57014" });
        return {};
      },
    },
  ).listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const addr = server.address();
    if (!addr || typeof addr === "string") throw Error();
    const post = (path: string, data: object) =>
      fetch("http://127.0.0.1:" + addr.port + "/api/v1/account/" + path, {
        method: "POST",
        headers: {
          authorization: "Bearer abc.def.ghi",
          "content-type": "application/json",
        },
        body: JSON.stringify({ organizationId: id, ...data }),
        signal: AbortSignal.timeout(4000),
      });
    const first = await post("watchStock", {});
    const {
      data: { cursor },
    } = await first.json();
    expect(cursor).toMatch(/^[a-f0-9]{64}$/);
    expect(first.headers.get("x-frame-options")).toBe("DENY");
    expect((await post("watchStock", { cursor: "bad" })).status).toBe(422);
    const pending = post("watchStock", { cursor });
    await ready;
    expect(
      (
        await post("stockMove", {
          action: "receipt",
          locationId: id,
          requestId: id,
          variantId: id,
          batch: "ABC",
          quantity: 1,
          reason: "arrival",
          expires: null,
        })
      ).status,
    ).toBe(200);
    const updated = (await (await pending).json()).data;
    expect(updated.cursor).not.toBe(cursor);
    expect(updated.scopeChanged).toBe(false);
    role = "analyst";
    const changed = await post("watchStock", { cursor: updated.cursor });
    expect((await changed.json()).data.scopeChanged).toBe(true);
    const unavailable = await post("batchJourney", {
      variantId: id,
      batch: "ABC",
    });
    expect(unavailable.status).toBe(503);
    expect(unavailable.headers.get("retry-after")).toBe("3");
    expect(unavailable.headers.get("cache-control")).toContain("no-store");
    expect(await unavailable.text()).not.toContain("server details");
    for (let i = 0; i < 24; i++)
      expect((await post("forecast", {})).status).toBe(422);
    const limited = await post("forecast", {});
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await post("workspace", {})).status).toBe(200);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
