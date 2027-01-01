import { supabaseCodes } from "./email-check.ts";
import { startSignals } from "./signals.ts";
import { startStockWorker } from "./worker.ts";
import { frontendOrigin } from "./config.ts";
import { supabaseVerifier } from "./auth.ts";
import "dotenv/config";
import { connect } from "@stockweave/database";
import { createApp } from "./app.ts";
import { z } from "zod";
const env = z
  .object({
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    INTELLIGENCE_URL: z.url().default("http://127.0.0.1:8000"),
    FRONTEND_URL: frontendOrigin,
    SUPABASE_URL: z.url({ protocol: /^https$/ }),
    SUPABASE_PUBLISHABLE_KEY: z.string().startsWith("sb_publishable_"),
    DATABASE_URL: z.string().optional(),
  })
  .parse(process.env);
const db = env.DATABASE_URL ? connect(env.DATABASE_URL) : undefined;
const server = createApp(
  env.INTELLIGENCE_URL,
  {
    frontend: env.FRONTEND_URL,
    verify: supabaseVerifier(env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY),
  },
  db,
  supabaseCodes(env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY),
).listen(env.PORT, "127.0.0.1");
server.headersTimeout = 15000;
server.requestTimeout = 30000;
server.keepAliveTimeout = 5000;
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, () => {
    server.close(() => {
      void db?.close();
    });
  });
if (db)
  server.once("listening", () => {
    const stopSignals = startSignals(db, env.INTELLIGENCE_URL);
    server.once("close", stopSignals);
    const stop = startStockWorker(db.checkStock);
    server.once("close", stop);
  });
