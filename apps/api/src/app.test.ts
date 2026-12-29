import { createApp } from "./app.ts";
import { test, expect } from "vitest";
import { once } from "node:events";
test("database failure is visible without leaking details", async () => {
  const server = createApp(
    "http://127.0.0.1:1",
    { frontend: "http://localhost:3000", verify: async () => null },
    {
      healthy: async () => {
        throw Error("private");
      },
    },
  ).listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw Error();
    const res = await fetch("http://127.0.0.1:" + address.port + "/health");
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({
      api: "ready",
      database: "offline",
      intelligence: "offline",
    });
  } finally {
    server.close();
  }
});
