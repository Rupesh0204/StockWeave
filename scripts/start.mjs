import { spawn } from "node:child_process";
import { randomBytes, X509Certificate } from "node:crypto";
import { existsSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { createRequire } from "node:module";
import { setTimeout as delay } from "node:timers/promises";

const env = process.env;
const smoke = process.argv.includes("--smoke");
if (smoke) {
  env.NEXT_PUBLIC_SUPABASE_URL ??= "https://fixture.supabase.co";
  env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??= "sb_publishable_smoke_fixture";
}
const port = Number(env.PORT || (smoke ? 3087 : 3000));
if (
  !Number.isInteger(port) ||
  port < 1 ||
  port > 65535 ||
  [4000, 8000].includes(port)
)
  throw Error("Invalid public PORT");
const frontend = smoke
  ? "https://stockweave.example"
  : env.FRONTEND_URL || env.RENDER_EXTERNAL_URL;
if (!frontend || (!smoke && URL.parse(frontend)?.protocol !== "https:"))
  throw Error("Configure the public HTTPS origin");
const required = [
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
];
if (!smoke) required.push("DATABASE_URL");
for (const key of required) if (!env[key]) throw Error("Missing " + key);
const publicConfig = {
  NEXT_PUBLIC_SUPABASE_URL: env.NEXT_PUBLIC_SUPABASE_URL,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:
    env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
};
const config = resolve("apps/web/.next/stockweave-public.json");
if (existsSync(config)) {
  const built = createRequire(import.meta.url)(config);
  if (Object.keys(publicConfig).some((key) => built[key] !== publicConfig[key]))
    throw Error("Supabase configuration changed. Rebuild the image.");
}
let cert = resolve("packages/database/supabase-ca.crt");
if (!smoke && env.SUPABASE_CA_BASE64) {
  const pem = Buffer.from(env.SUPABASE_CA_BASE64, "base64");
  new X509Certificate(pem);
  cert = join(mkdtempSync(join(tmpdir(), "stockweave-")), "ca.crt");
  writeFileSync(cert, pem, { mode: 0o600 });
}
if (!smoke && !existsSync(cert)) throw Error("Set SUPABASE_CA_BASE64");
const common = {
  NODE_ENV: "production",
  NEXT_TELEMETRY_DISABLED: "1",
  ...Object.fromEntries(
    Object.entries(env).filter(([key]) =>
      /^(path|home|userprofile|windir|systemroot|tmp|temp|tmpdir|lang|localappdata|appdata)$/i.test(
        key,
      ),
    ),
  ),
};
const key = randomBytes(32).toString("hex");
const services = new Set();
let stopping = false;
function stop(code) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  for (const proc of services) proc.kill("SIGTERM");
  setTimeout(() => {
    for (const proc of services) proc.kill("SIGKILL");
  }, 10000).unref();
}
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => stop(0));
function run(name, exe, args, vars) {
  const child = spawn(exe, args, {
    cwd: resolve("apps", name),
    env: { ...common, ...vars },
    stdio: "inherit",
    windowsHide: true,
  });
  services.add(child);
  child.once("error", () => {
    console.error(name + " launch failed");
    stop(1);
  });
  child.once("close", (code) => {
    services.delete(child);
    if (!stopping) {
      console.error(name + " exited unexpectedly", code);
      stop(1);
    }
  });
}
const python = resolve(
  "apps/intelligence/.venv",
  process.platform === "win32" ? "Scripts/python.exe" : "bin/python",
);
run(
  "intelligence",
  python,
  [
    "-m",
    "uvicorn",
    "main:app",
    "--host",
    "127.0.0.1",
    "--port",
    "8000",
    "--no-access-log",
  ],
  {
    STOCKWEAVE_INTERNAL_KEY: key,
    OPENBLAS_NUM_THREADS: "1",
    OMP_NUM_THREADS: "1",
    MKL_NUM_THREADS: "1",
    PYTHONDONTWRITEBYTECODE: "1",
  },
);
run("api", process.execPath, ["--import", "tsx", "src/index.ts"], {
  PORT: "4000",
  FRONTEND_URL: frontend,
  SUPABASE_URL: publicConfig.NEXT_PUBLIC_SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY: publicConfig.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  STOCKWEAVE_INTERNAL_KEY: key,
  DOTENV_CONFIG_PATH: resolve("apps/api/.env.example"),
  ...(smoke
    ? { DATABASE_URL: "" }
    : { DATABASE_URL: env.DATABASE_URL, NODE_EXTRA_CA_CERTS: cert }),
});
run(
  "web",
  process.execPath,
  [
    "node_modules/next/dist/bin/next",
    "start",
    "-H",
    smoke ? "127.0.0.1" : "0.0.0.0",
    "-p",
    String(port),
  ],
  {
    ...publicConfig,
    FRONTEND_URL: frontend,
    API_URL: "http://127.0.0.1:4000",
    STOCKWEAVE_SMOKE: smoke ? "1" : "0",
  },
);
if (smoke) {
  const base = "http://127.0.0.1:" + port;
  try {
    let ready = false;
    for (let i = 0; i < 60 && !stopping; i++) {
      await delay(500);
      if (
        await fetch(base + "/healthz", { signal: AbortSignal.timeout(4500) })
          .then((r) => r.ok)
          .catch(() => false)
      ) {
        ready = true;
        break;
      }
    }
    if (!ready) throw Error("Health check failed");
    const login = await fetch(base + "/login");
    if (!login.ok || !(await login.text()).includes("StockWeave"))
      throw Error("Login unavailable");
    const auth = await fetch(base + "/api/v1/account/overview", {
      method: "POST",
    });
    if (
      auth.status !== 401 ||
      (await auth.json()).error.code !== "AUTH_REQUIRED"
    )
      throw Error("Account proxy failed");
    const redirect = await fetch(base + "/workspace", { redirect: "manual" });
    if (redirect.headers.get("location") !== frontend + "/login")
      throw Error(
        "Unexpected auth redirect " +
          redirect.status +
          " " +
          redirect.headers.get("location"),
      );
    console.log(
      "Smoke checks passed for web, authentication, API and intelligence",
    );
    stop(0);
  } catch (error) {
    console.error(error.message);
    stop(1);
  }
}
