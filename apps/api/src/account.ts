import { stockChannel } from "./channel.js";
import { reportInput, runReport } from "./reports.js";
import { integrationActions } from "./integrations.js";
import { scenarioInput, runScenario } from "./scenario.js";
import { ask, assistantInput } from "./assistant.js";
import { recommendInput, recommend } from "./recommend.js";
import { impactInput, runImpact } from "./impact.js";
import { analyze, series } from "./signals.js";
import { forecastActions, runForecast } from "./forecast.js";
import { posActions, posErrors } from "./pos.js";
import { inventoryActions, stockConflicts } from "./inventory.js";
import { catalogActions } from "./catalog.js";
import { networkActions } from "./network.js";
import { Router, json } from "express";
import { z } from "zod";
export type AccountStore = {
  account: (actor: string, action: string, data: object) => Promise<unknown>;
};
const org = { organizationId: z.uuid() };
const taskScope = {
  ...org,
  locationId: z.uuid().optional(),
  alertId: z.uuid().optional(),
};
const taskNote = z.string().trim().max(800);
const taskRef = { ...org, taskId: z.uuid(), revision: z.int().nonnegative() };
const member = { ...org, userId: z.uuid() };
const name = z.string().trim().min(1).max(100);
const scope = {
  role: z.enum([
    "admin",
    "analyst",
    "regional_manager",
    "branch_manager",
    "warehouse_manager",
    "inventory_staff",
    "cashier",
  ]),
  regionId: z.uuid().optional(),
  locationId: z.uuid().optional(),
};
const transfer = {
  ...org,
  requestId: z.uuid(),
  note: z.string().trim().max(300),
};
const decision = {
  ...transfer,
  transferId: z.uuid(),
  revision: z.int().positive(),
};
const amount = z.number().min(0).max(1000000);
const qualityBase = {
  ...transfer,
  note: z.string().trim().min(1).max(300),
  locationId: z.uuid(),
  lotId: z.uuid(),
};
const qualityLot = { ...qualityBase, revision: z.int().nonnegative() };
const actions = {
  watchStock: z.strictObject({
    ...org,
    cursor: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
  }),
  batchJourney: z.strictObject({
    ...org,
    variantId: z.uuid(),
    batch: z.string().min(1).max(64),
    page: z.int().min(0).max(1000000).optional(),
  }),
  ...forecastActions,
  ...integrationActions,
  report: reportInput,
  scenario: scenarioInput,
  assistant: assistantInput,
  impact: impactInput,
  recommend: recommendInput,
  signals: z.strictObject(org),
  signalDemo: z.strictObject({ ...org, series }),
  quality: z
    .strictObject({
      ...org,
      page: z.int().min(0).max(1000000).default(0),
      search: z.string().trim().max(120).optional(),
      condition: z
        .enum([
          "All batches",
          "Recalls",
          "Expiring",
          "Expired",
          "Damaged",
          "Quarantine",
        ])
        .optional(),
      locationId: z.uuid().optional(),
      variantId: z.uuid().optional(),
      batch: z.string().max(64).optional(),
    })
    .refine((x) => !!x.variantId === !!x.batch),
  qualityUpdate: z.discriminatedUnion("action", [
    z.strictObject({ ...qualityLot, action: z.literal("recall") }),
    z.strictObject({
      ...qualityLot,
      action: z.literal("close"),
      recallId: z.uuid(),
    }),
    z.strictObject({
      ...qualityLot,
      action: z.enum(["quarantine", "clear", "rejectInspection", "damage"]),
      quantity: amount.positive(),
    }),
    z.strictObject({
      ...qualityLot,
      action: z.literal("dispose"),
      quantity: amount.positive(),
      bucket: z.enum(["damaged", "quarantine", "expired"]),
    }),
    z.strictObject({
      ...qualityBase,
      action: z.enum(["approve", "reject"]),
      reviewId: z.uuid(),
    }),
  ]),
  transfers: z.strictObject(org),
  transferUpdate: z.discriminatedUnion("action", [
    z.strictObject({
      ...transfer,
      action: z.literal("request"),
      quantity: amount.positive(),
      sourceId: z.uuid(),
      destinationId: z.uuid(),
      variantId: z.uuid(),
    }),
    z.strictObject({
      ...decision,
      action: z.enum(["approve", "reject", "cancel", "dispatch"]),
    }),
    z.strictObject({
      ...decision,
      action: z.literal("receive"),
      lotId: z.uuid(),
      accepted: amount,
      held: amount,
      disputed: amount,
    }),
  ]),
  ...networkActions,
  ...catalogActions,
  ...inventoryActions,
  ...posActions,
  supplyMap: z.strictObject({
    ...org,
    destinationId: z.uuid().optional(),
    variantId: z.uuid().optional(),
  }),
  tasks: z.strictObject({
    ...taskScope,
    filter: z
      .enum(["active", "mine", "review", "escalated", "overdue", "closed"])
      .optional(),
    page: z.int().min(0).max(1000000).optional(),
  }),
  taskUpdate: z.discriminatedUnion("action", [
    z.strictObject({
      ...taskScope,
      locationId: z.uuid(),
      title: z.string().trim().min(1).max(140),
      action: z.literal("create"),
      due: z.iso.date(),
      assignee: z.uuid(),
      note: taskNote,
    }),
    z.strictObject({
      ...taskRef,
      action: z.literal("assign"),
      assignee: z.uuid(),
      note: taskNote,
    }),
    z.strictObject({ ...taskRef, action: z.literal("start"), note: taskNote }),
    z.strictObject({
      ...taskRef,
      action: z.enum([
        "comment",
        "escalate",
        "acknowledge",
        "submit",
        "return",
        "close",
      ]),
      note: taskNote.min(1),
    }),
  ]),
  alerts: z.strictObject({
    ...org,
    filter: z.enum(["active", "unread", "resolved"]).optional(),
    page: z.int().min(0).max(1000000).optional(),
  }),
  alertUpdate: z.strictObject({
    ...org,
    alertId: z.uuid(),
    action: z.enum(["read", "acknowledge", "mitigate"]),
  }),
  dashboardSales: z
    .strictObject({ ...org, from: z.iso.date(), to: z.iso.date() })
    .refine(
      (x) =>
        x.from <= x.to &&
        Date.parse(x.to) - Date.parse(x.from) <= 59 * 86400000,
    ),
  analytics: z
    .strictObject({
      ...org,
      locationId: z.uuid().optional(),
      from: z.iso.date(),
      to: z.iso.date(),
    })
    .refine(
      ({ from, to }) =>
        from <= to && Date.parse(to) - Date.parse(from) <= 365 * 86400000,
    ),
  overview: z.strictObject({}),
  profile: z
    .strictObject({
      name,
      phone: z
        .string()
        .trim()
        .max(32)
        .transform((v) => v.replace(/[ ()-]/g, ""))
        .pipe(z.string().regex(/^(?:\+[1-9]\d{7,14})?$/))
        .optional(),
      organizationId: z.uuid().optional(),
      jobTitle: z.string().trim().max(80).optional(),
      department: z.string().trim().max(80).optional(),
      availability: z.enum(["available", "keep", "24", "48"]).optional(),
    })
    .refine(
      (v) =>
        !!v.organizationId ||
        (v.jobTitle === undefined &&
          v.department === undefined &&
          v.availability === undefined),
    ),
  create: z.strictObject({ name }),
  accept: z.strictObject({ invitationId: z.uuid() }),
  workspace: z.strictObject(org),
  invite: z.strictObject({ ...org, email: z.email().max(254), ...scope }),
  revoke: z.strictObject({ ...org, invitationId: z.uuid() }),
  assign: z.strictObject({ ...member, ...scope }),
  enable: z.strictObject(member),
  disable: z.strictObject(member),
};
export const accountActions = Object.keys(actions);
export function accountRouter(db?: Partial<AccountStore>, intelligence = "") {
  const router = Router();
  const changes = stockChannel();
  router.use(
    ["/saveProduct", "/importProducts", "/posCommit", "/importEvent"],
    json({ limit: "256kb" }),
  );
  router.use(json({ limit: "8kb" }));
  router.post("/:action", async (req, res, next) => {
    const fail = (status: number, code: string) => {
      res.status(status).json({ error: { code, requestId: req.id } });
    };
    if (!res.locals.user.emailVerified) return fail(403, "VERIFY_EMAIL");
    if (!db?.account) return fail(503, "DATABASE_UNAVAILABLE");
    const action = req.params.action;
    if (!Object.hasOwn(actions, action)) return fail(404, "UNKNOWN_ACTION");
    const input = actions[action as keyof typeof actions].safeParse(req.body);
    if (!input.success) return fail(422, "INVALID_INPUT");
    try {
      if (action === "watchStock") {
        const scope = actions.watchStock.parse(input.data);
        const account = db.account;
        const read = () =>
          account(res.locals.user.id, "watchStock", {
            organizationId: scope.organizationId,
          });
        const cursor = await changes.watch(
          scope.organizationId,
          scope.cursor,
          read,
          res,
          res.locals.user.id,
        );
        if (!res.destroyed)
          res.json({
            data: {
              cursor,
              scopeChanged:
                !!scope.cursor &&
                scope.cursor.slice(0, 24) !== cursor.slice(0, 24),
            },
          });
        return;
      }
      if (action === "report") {
        const data = await runReport(
          db.account,
          res.locals.user.id,
          reportInput.parse(input.data),
          intelligence,
        );
        res.json({ data });
        return;
      }
      if (action === "scenario") {
        const data = await runScenario(
          db.account,
          res.locals.user.id,
          scenarioInput.parse(input.data),
          intelligence,
        );
        res.json({ data });
        return;
      }
      if (action === "assistant") {
        const data = await ask(
          db.account,
          res.locals.user.id,
          assistantInput.parse(input.data),
          intelligence,
        );
        res.json({ data });
        return;
      }
      if (action === "recommend") {
        const data = await recommend(
          db.account,
          res.locals.user.id,
          recommendInput.parse(input.data),
          intelligence,
        );
        res.json({ data });
        return;
      }
      if (action === "impact") {
        const data = await runImpact(
          db.account,
          res.locals.user.id,
          impactInput.parse(input.data),
          intelligence,
        );
        res.json({ data });
        return;
      }
      if (action === "signalDemo" && "series" in input.data) {
        await db.account(res.locals.user.id, "forecastDemo", {
          organizationId: input.data.organizationId,
        });
        const result = await analyze(intelligence, [input.data.series]);
        if (!result) return fail(503, "SIGNALS_UNAVAILABLE");
        res.json({ data: result[0] });
        return;
      }
      if (action === "forecast" || action === "forecastDemo") {
        const result = await runForecast(
          db.account,
          res.locals.user.id,
          action,
          input.data,
          intelligence,
        );
        if (!result) return fail(503, "FORECAST_UNAVAILABLE");
        res.json({ data: result });
        return;
      }
      const result =
        res.locals.overview ??
        (await db.account(res.locals.user.id, action, input.data));
      if (
        "organizationId" in input.data &&
        input.data.organizationId &&
        [
          "posCommit",
          "stockMove",
          "transferUpdate",
          "qualityUpdate",
          "importEvent",
          "assign",
          "disable",
          "enable",
        ].includes(action)
      )
        changes.notify(input.data.organizationId);
      res.json({ data: result });
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (
        code &&
        [
          "57014",
          "55P03",
          "40P01",
          "40001",
          "53300",
          "57P01",
          "ECONNRESET",
          "ETIMEDOUT",
          "CONNECTION_CLOSED",
          "CONNECT_TIMEOUT",
        ].includes(code)
      ) {
        res.set("Retry-After", "3");
        return fail(503, "TEMPORARILY_UNAVAILABLE");
      }
      if (code && ["P1201", "P1202", "P1203", "P1204"].includes(code))
        return fail(
          409,
          (
            {
              P1201: "COMMITTED",
              P1202: "ROUTE",
              P1203: "CAPACITY",
              P1204: "BATCH_CONFLICT",
            } as Record<string, string>
          )[code],
        );
      if (code === "P2101") return fail(422, "UNKNOWN_SKU");
      if (code === "P1901") return fail(409, "STALE_TASK");
      if (code === "P1301") return fail(409, "RECALLED");
      if (code && posErrors[code]) return fail(409, posErrors[code]);
      if (code && stockConflicts[code]) return fail(409, stockConflicts[code]);
      if (code === "42501") return fail(403, "ACCESS_DENIED");
      if (code === "P0002") return fail(409, "STALE_PRODUCT");
      if (code === "23505") return fail(409, "ALREADY_EXISTS");
      if (code?.startsWith("23") || code === "22P02")
        return fail(422, "INVALID_SCOPE");
      next(error);
    }
  });
  return router;
}
