import "dotenv/config";
import { connect } from "@stockweave/database";
import { createApp } from "./app.ts";
import { z } from "zod";
const env = z
  .object({
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    INTELLIGENCE_URL: z.url().default("http://127.0.0.1:8000"),
    DATABASE_URL: z.string().optional(),
  })
  .parse(process.env);
const db = env.DATABASE_URL ? connect(env.DATABASE_URL) : undefined;
createApp(env.INTELLIGENCE_URL, db).listen(env.PORT, "127.0.0.1");
