import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { X509Certificate } from "node:crypto";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";
const ca = resolve("packages/database/supabase-ca.crt");
if (!process.argv.includes("--check-db")) {
  const child = spawnSync(process.execPath, [process.argv[1], "--check-db"], {
    stdio: "inherit",
    env: { ...process.env, NODE_EXTRA_CA_CERTS: ca },
  });
  process.exitCode = child.status ?? 1;
} else {
  try {
    const api = parseEnv(readFileSync("apps/api/.env", "utf8"));
    const web = parseEnv(readFileSync("apps/web/.env.local", "utf8"));
    const db = URL.parse(api.DATABASE_URL || "");
    const auth = URL.parse(web.NEXT_PUBLIC_SUPABASE_URL || "");
    if (
      !auth ||
      auth.protocol !== "https:" ||
      api.SUPABASE_URL !== web.NEXT_PUBLIC_SUPABASE_URL ||
      api.SUPABASE_PUBLISHABLE_KEY !==
        web.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
      !api.SUPABASE_PUBLISHABLE_KEY?.startsWith("sb_publishable_")
    )
      throw Error("public settings");
    if (!db || !/^bia_runtime(\.|$)/.test(db.username) || !db.password)
      throw Error("runtime URL");
    const cert = new X509Certificate(readFileSync(ca));
    if (Date.parse(cert.validTo) <= Date.now()) throw Error("expired CA");
    console.log(
      "Supabase public settings match. Certificate and restricted username checked.",
    );
    const module = createRequire(resolve("packages/database/package.json"))(
      "postgres",
    );
    const postgres = module.default ?? module;
    const sql = postgres(db.href, {
      ssl: "verify-full",
      connect_timeout: 10,
      prepare: false,
      max: 1,
    });
    try {
      const [row] =
        await sql`select current_user='bia_runtime' and extensions.postgis_version() is not null and not exists(select from bia.organizations) and has_function_privilege(current_user,'bia.login_scope(uuid)','execute') ok`;
      if (!row.ok) throw Error("database readiness");
      console.log(
        "Restricted database connection, PostGIS and migration 025 verified.",
      );
    } finally {
      await sql.end({ timeout: 3 });
    }
  } catch (error) {
    console.error(
      "Deployment check failed. Check the web and API env files, Supabase CA, restricted URL and migrations.",
      error.code || "",
    );
    process.exitCode = 1;
  }
}
