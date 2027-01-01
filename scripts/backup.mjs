import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  createReadStream,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { homedir } from "node:os";
import { parseEnv } from "node:util";

const root = resolve(
  process.env.STOCKWEAVE_BACKUP_DIR || join(homedir(), "StockWeave-backups"),
);
const ca = resolve("packages/database/supabase-ca.crt");
const bin =
  process.env.PG_BIN ||
  (process.platform === "win32" &&
  existsSync("C:/Program Files/PostgreSQL/19/bin/pg_dump.exe")
    ? "C:/Program Files/PostgreSQL/19/bin"
    : "");
const [action, file, confirmation] = process.argv.slice(2);

function connection(uri) {
  const u = URL.parse(uri || "");
  if (
    !u ||
    !["postgres:", "postgresql:"].includes(u.protocol) ||
    !/^postgres(\.|$)/.test(u.username) ||
    !u.password ||
    u.search ||
    u.hash ||
    u.port === "6543" ||
    !/^\/[\w-]+$/.test(u.pathname)
  )
    throw Error(
      "Use a direct or session postgres URL with a database name and no query string.",
    );
  return {
    PGHOST: u.hostname,
    PGUSER: decodeURIComponent(u.username),
    PGPASSWORD: decodeURIComponent(u.password),
    PGPORT: u.port || "5432",
    PGDATABASE: u.pathname.slice(1),
    PGCONNECT_TIMEOUT: "10",
    PGSSLMODE: "verify-full",
    PGSSLROOTCERT: process.env.PGSSLROOTCERT || ca,
  };
}
function tool(name, args, env = {}, discard = false) {
  const base = Object.fromEntries(
    Object.entries(process.env).filter(([key]) =>
      /^(path|systemroot|windir|temp|tmp|home|userprofile|appdata|localappdata|lang)$/i.test(
        key,
      ),
    ),
  );
  const run = spawnSync(bin ? join(bin, name) : name, args, {
    env: { ...base, ...env },
    windowsHide: true,
    encoding: "utf8",
    stdio: ["ignore", discard ? "ignore" : "pipe", "pipe"],
    timeout: 900000,
  });
  if (run.error?.code === "ENOENT")
    throw Error("Install PostgreSQL client tools or set PG_BIN.");
  if (run.error || run.status !== 0) {
    const reason = run.stderr?.match(
      /certificate verify failed|password authentication failed|server version mismatch|connection timed out|could not translate host name|permission denied|no space left on device|connection refused|could not open root certificate file|does not exist|unsupported version|could not read from input file/i,
    );
    throw Error(
      name +
        " failed. " +
        (reason?.[0] ||
          "Check connectivity, client version, permissions and recovery prerequisites."),
    );
  }
  return run.stdout;
}
async function digest(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}
async function verify(path) {
  const expected = readFileSync(path + ".sha256", "utf8").trim();
  if (!/^[a-f0-9]{64}$/.test(expected) || expected !== (await digest(path)))
    throw Error("Backup checksum mismatch.");
  const toc = tool("pg_restore", ["--list", path]);
  for (const table of [
    "bia organizations",
    "bia pos_receipts",
    "bia stock_lots",
    "bia_admin migrations",
  ]) {
    if (!toc.includes("TABLE DATA " + table + " "))
      throw Error("Missing archive entry for " + table);
  }
  // Decode every block without connecting to any database.
  tool("pg_restore", ["--file=-", path], {}, true);
  console.log("Verified checksum, required tables and archive readability.");
}
async function main() {
  if (action === "create") {
    const source = connection(
      process.env.DIRECT_DATABASE_URL ||
        parseEnv(readFileSync("packages/database/.env", "utf8"))
          .DIRECT_DATABASE_URL,
    );
    mkdirSync(root, { recursive: true, mode: 0o700 });
    const dir = join(root, new Date().toISOString().replaceAll(":", "-"));
    mkdirSync(dir, { mode: 0o700 });
    const path = join(dir, "stockweave.dump");
    const partial = path + ".partial";
    tool(
      "pg_dump",
      [
        "--no-password",
        "--format=custom",
        "--schema=bia",
        "--schema=bia_admin",
        "--lock-wait-timeout=10s",
        "--file",
        partial,
      ],
      source,
    );
    writeFileSync(partial + ".sha256", (await digest(partial)) + "\n", {
      mode: 0o600,
      flag: "wx",
    });
    await verify(partial);
    renameSync(partial + ".sha256", path + ".sha256");
    renameSync(partial, path);
    console.log("StockWeave application backup saved at " + path);
    return;
  }
  if (!file || !["verify", "restore"].includes(action))
    throw Error("Specify an archive file.");
  const path = resolve(file);
  await verify(path);
  if (action === "verify") return;
  if (
    confirmation !== "--confirm-empty-target" ||
    !process.env.STOCKWEAVE_RESTORE_URL
  )
    throw Error(
      "Restore requires STOCKWEAVE_RESTORE_URL and --confirm-empty-target.",
    );
  const target = connection(process.env.STOCKWEAVE_RESTORE_URL);
  const ready = tool(
    "psql",
    [
      "-X",
      "-w",
      "-At",
      "-v",
      "ON_ERROR_STOP=1",
      "-c",
      `select to_regnamespace('bia') is null and to_regnamespace('bia_admin') is null
 and to_regclass('auth.users') is not null and to_regclass('storage.objects') is not null
 and to_regprocedure('extensions.postgis_version()') is not null
 and exists(select from pg_roles where rolname='bia_runtime' and not rolsuper and not rolbypassrls and not rolinherit)`,
    ],
    target,
  );
  if (ready.trim() !== "t")
    throw Error(
      "Target must have empty application namespaces, Supabase prerequisites and a restricted bia_runtime role.",
    );
  tool(
    "pg_restore",
    [
      "--no-password",
      "--no-owner",
      "--single-transaction",
      "--exit-on-error",
      "--dbname",
      target.PGDATABASE,
      path,
    ],
    target,
  );
  console.log(
    "Application schemas restored. Complete Storage, grants and reconciliation checks before switching traffic.",
  );
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
