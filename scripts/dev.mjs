import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { createConnection } from "node:net";

const cert = resolve("packages/database/supabase-ca.crt");
if (existsSync(cert)) process.env.NODE_EXTRA_CA_CERTS = cert;

function occupied(port) {
  return new Promise((done) => {
    const socket = createConnection({ host: "127.0.0.1", port });
    socket.once("connect", () => {
      socket.destroy();
      done(port);
    });
    socket.once("error", () => done(null));
  });
}
const busy = (await Promise.all([3000, 4000, 8000].map(occupied))).filter(
  Boolean,
);
if (busy.length) {
  const existing =
    busy.length === 3 &&
    (await Promise.all([
      fetch("http://127.0.0.1:4000/health", {
        signal: AbortSignal.timeout(8000),
      })
        .then((r) => r.json())
        .then((s) => s.api === "ready" && s.intelligence === "ready"),
      fetch("http://127.0.0.1:3000/login", {
        signal: AbortSignal.timeout(8000),
      })
        .then((r) => r.text())
        .then((s) => s.includes("StockWeave")),
    ])
      .then((checks) => checks.every(Boolean))
      .catch(() => false));
  if (existing)
    console.log("StockWeave is already running at http://localhost:3000");
  else {
    console.error(
      "Ports already in use: " +
        busy.join(", ") +
        ". Stop the previous dev session before retrying.",
    );
    process.exitCode = 1;
  }
} else {
  // API and FastAPI share an ephemeral key only for this local dev session.
  process.env.STOCKWEAVE_INTERNAL_KEY = randomBytes(32).toString("hex");
  const result = spawnSync(
    process.execPath,
    ["node_modules/turbo/bin/turbo", "dev"],
    { stdio: "inherit" },
  );
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}
