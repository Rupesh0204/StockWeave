import "dotenv/config";
import postgres from "postgres";
import { readFileSync, readdirSync, existsSync, writeFileSync } from "node:fs";
import { randomBytes, createHash } from "node:crypto";
const url = URL.parse(process.env.DIRECT_DATABASE_URL || "");
if (!url || !/^postgres(\.|$)/.test(url.username) || !url.password || url.search)
  throw Error("Set DIRECT_DATABASE_URL in packages/database/.env using the postgres session URI without query parameters.");
const action = process.argv[2];
if (
  !["migrate", "seed"].includes(action) ||
  !/^postgres(ql)?:$/.test(url.protocol) ||
  url.port === "6543"
)
  throw Error(
    "Use a direct or session PostgreSQL connection and migrate or seed",
  );
const apiFile = "../../apps/api/.env";
const client = postgres(url.href, {
  max: 1,
  ssl: "verify-full",
  connect_timeout: 10,
  prepare: false,
});
try {
  await client.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(8274319)`;
    if (action === "seed") {
      await tx.unsafe(readFileSync("seed.sql", "utf8"));
      return;
    }
    await tx.unsafe(
      "create schema if not exists bia_admin; create table if not exists bia_admin.migrations (name text primary key, checksum text not null, applied_at timestamptz default now())",
    );
    for (const file of readdirSync("migrations")
      .filter((f) => f.endsWith(".sql"))
      .sort()) {
      const sql = readFileSync("migrations/" + file, "utf8").replace(/\r\n/g, "\n");
      const hash = createHash("sha256").update(sql).digest("hex");
      const [existing] =
        await tx`select checksum from bia_admin.migrations where name=${file}`;
      if (existing) {
        if (existing.checksum !== hash)
          throw Error("Applied migration changed: " + file);
        continue;
      }
      await tx.unsafe(sql);
      if (file === "001_foundation.sql") {
        const original = existsSync(apiFile)
          ? readFileSync(apiFile, "utf8")
          : "";
        if (/^DATABASE_URL=.+/m.test(original))
          throw Error(
            "Existing API database URL detected. Refusing to overwrite.",
          );
        const password = randomBytes(32).toString("hex");
        await tx.unsafe("alter role bia_runtime password '" + password + "'");
        url.username = url.username.replace(/^postgres(?=\.|$)/, "bia_runtime");
        url.password = password;
        writeFileSync(
          apiFile,
          original.replace(/^DATABASE_URL=\r?$/m, "") +
            "\nDATABASE_URL=" +
            url.href +
            "\n",
          { mode: 0o600 },
        );
      }
      await tx`insert into bia_admin.migrations(name,checksum) values (${file},${hash})`;
    }
  });
  console.log(action + " completed");
} catch (error) {
  console.error(
    "Database operation failed:",
    error instanceof Error ? error.message : "unknown error",
  );
  process.exitCode = 1;
} finally {
  await client.end();
}
