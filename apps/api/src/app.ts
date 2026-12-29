import express from "express";
import { pinoHttp } from "pino-http";
import swagger from "swagger-ui-express";
import { z } from "zod";
export const statusSchema = z.object({
  api: z.literal("ready"),
  database: z.enum(["ready", "unconfigured", "offline"]),
  intelligence: z.enum(["ready", "offline"]),
});
export type Status = z.infer<typeof statusSchema>;
export function createApp(
  intelligence: string,
  db?: { healthy(): Promise<boolean> },
) {
  const app = express();
  app.disable("x-powered-by");
  app.use(
    pinoHttp({ redact: ["req.headers.authorization", "req.headers.cookie"] }),
  );
  app.get("/health", async (_req, res) => {
    const [database, ai] = await Promise.all([
      db?.healthy().catch(() => false),
      fetch(intelligence + "/health", { signal: AbortSignal.timeout(2000) })
        .then(async (r) => r.ok && (await r.json()).status === "ready")
        .catch(() => false),
    ]);
    const status = statusSchema.parse({
      api: "ready",
      database: !db ? "unconfigured" : database ? "ready" : "offline",
      intelligence: ai ? "ready" : "offline",
    });
    res.status(db && !database ? 503 : 200).json(status);
  });
  app.use(
    "/docs",
    swagger.serve,
    swagger.setup({
      openapi: "3.1.0",
      info: { title: "StockWeave — Impact Analyzer", version: "0.1.0" },
      paths: {
        "/health": {
          get: {
            responses: {
              200: {
                description: "Service status",
                content: {
                  "application/json": { schema: z.toJSONSchema(statusSchema) },
                },
              },
              503: { description: "Database unavailable" },
            },
          },
        },
      },
    }),
  );
  const handler: express.ErrorRequestHandler = (err, req, res, next) => {
    if (res.headersSent) return next(err);
    req.log.error({ name: err.name }, "Request failed");
    res
      .status(500)
      .json({ error: { code: "INTERNAL_ERROR", requestId: req.id } });
  };
  app.use(handler);
  return app;
}
