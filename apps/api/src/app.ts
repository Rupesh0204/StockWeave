import { limit } from "./limits.js";
import { verification, type MailCodes } from "./email-check.js";
import { integrationActions } from "./integrations.js";
import { reportInput } from "./reports.js";
import { accountRouter, accountActions, type AccountStore } from "./account.js";
import cors from "cors";
import { requireUser, identity, type AuthConfig } from "./auth.js";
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
  auth: AuthConfig,
  db?: Partial<AccountStore> & { healthy(): Promise<boolean> },
  codes?: MailCodes,
) {
  const app = express();
  app.disable("x-powered-by");
  app.use((_req, res, next) => {
    res.set({
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer",
      "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    });
    next();
  });
  app.use(
    pinoHttp({
      serializers: {
        req: (r) => ({
          id: r.id,
          method: r.method,
          path: String(r.url).split("?")[0],
        }),
        res: (r) => ({ statusCode: r.statusCode }),
        err: (e) => ({ type: e.type }),
      },
    }),
  );
  app.use(
    cors({
      origin: (origin, callback) => callback(null, origin === auth.frontend),
      allowedHeaders: ["Authorization", "Content-Type"],
      exposedHeaders: ["Retry-After"],
      methods: ["GET", "POST", "OPTIONS"],
    }),
  );
  app.use(
    "/api/v1",
    (_req, res, next) => {
      res.set("Cache-Control", "private, no-store");
      next();
    },
    limit(900, (req) => req.ip ?? "unknown"),
  );
  app.get("/api/v1/auth/me", requireUser(auth.verify), (_req, res) => {
    res.json({ data: res.locals.user });
  });
  app.use(
    "/api/v1/account",
    requireUser(auth.verify),
    limit(240, (_req, res) => res.locals.user.id),
    limit(24, (req, res) =>
      /^\/(forecast|forecastDemo|signalDemo|assistant|impact|scenario|recommend|report)\/?$/i.test(
        req.path,
      )
        ? res.locals.user.id
        : undefined,
    ),
    ...(codes ? [verification(codes, db)] : []),
    accountRouter(db, intelligence),
  );
  app.get(
    "/health",
    limit(60, (req) => req.ip ?? "unknown"),
    async (_req, res) => {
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
    },
  );
  app.use(
    "/docs",
    swagger.serve,
    swagger.setup({
      openapi: "3.1.0",
      info: {
        title: "StockWeave — Your Business Impact Partner",
        version: "0.1.0",
      },
      components: {
        securitySchemes: {
          bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
        },
      },
      paths: {
        ...Object.fromEntries(
          Object.entries({ ...integrationActions, report: reportInput }).map(
            ([action, schema]) => [
              "/api/v1/account/" + action,
              {
                post: {
                  summary:
                    action === "report"
                      ? "Generate a scoped report"
                      : action === "importHistory"
                        ? "Last 50 posted imports"
                        : "Preview or post one sale or stock receipt",
                  description:
                    action === "importEvent"
                      ? "Use preview true to validate first. Keep source and eventId stable per location, including retries. An identical replay returns duplicate. A changed event with the same reference fails. Price is in minor currency units. Rates are basis points. Events post on the current local business date."
                      : "Uses the signed-in user's organization and location permissions.",
                  security: [{ bearerAuth: [] }],
                  requestBody: {
                    required: true,
                    content: {
                      "application/json": {
                        schema: z.toJSONSchema(schema, { io: "input" }),
                      },
                    },
                  },
                  responses: {
                    200: { description: "Scoped result in data" },
                    401: { description: "Sign in required" },
                    403: { description: "Access denied" },
                    409: {
                      description: "Conflicting reference, stock or price",
                    },
                    422: { description: "Invalid fields or SKU" },
                  },
                },
              },
            ],
          ),
        ),
        "/api/v1/account/{action}": {
          post: {
            security: [{ bearerAuth: [] }],
            parameters: [
              {
                in: "path",
                name: "action",
                required: true,
                schema: { type: "string", enum: accountActions },
              },
            ],
            requestBody: {
              required: true,
              content: { "application/json": { schema: { type: "object" } } },
            },
            responses: {
              200: { description: "Scoped account result" },
              403: { description: "Access denied" },
              422: { description: "Invalid action parameters" },
            },
          },
        },
        "/api/v1/auth/me": {
          get: {
            summary: "Current authenticated user",
            security: [{ bearerAuth: [] }],
            responses: {
              200: {
                description: "Verified identity",
                content: {
                  "application/json": {
                    schema: z.toJSONSchema(z.object({ data: identity })),
                  },
                },
              },
              401: { description: "Missing or invalid access token" },
              503: { description: "Authentication service unavailable" },
            },
          },
        },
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
    if (err.status === 415) {
      res
        .status(415)
        .json({ error: { code: "UNSUPPORTED_ENCODING", requestId: req.id } });
      return;
    }
    if (err.type === "entity.parse.failed" || err.type === "entity.too.large") {
      res
        .status(err.status)
        .json({ error: { code: "INVALID_BODY", requestId: req.id } });
      return;
    }
    req.log.error({ name: err.name }, "Request failed");
    res
      .status(500)
      .json({ error: { code: "INTERNAL_ERROR", requestId: req.id } });
  };
  app.use(handler);
  return app;
}
