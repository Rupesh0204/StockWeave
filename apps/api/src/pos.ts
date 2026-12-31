import { z } from "zod";
const scope = { organizationId: z.uuid(), locationId: z.uuid() };
const command = { ...scope, requestId: z.uuid() };
const quantity = z
  .number()
  .positive()
  .max(10000)
  .refine((q) => Number(q.toFixed(3)) === q);
const rate = z.int().min(0).max(10000);
const payment = {
  camera: z.literal(true).optional(),
  expectedDue: z.int().optional(),
  cashReceived: z.int().nonnegative().optional(),
  taxMode: z.enum(["split", "igst"]).optional(),
  items: z
    .array(
      z.strictObject({
        id: z.uuid(),
        discountBps: rate.optional(),
        taxBps: rate.optional(),
        quantity,
        price: z.int().min(0).max(2147483647),
        currency: z.enum(["INR", "USD"]),
      }),
    )
    .min(1)
    .max(40)
    .refine((rows) => new Set(rows.map((r) => r.id)).size === rows.length),
  discountBps: z.int().min(0).max(10000),
  taxBps: z.int().min(0).max(10000),
  confirmed: z.literal(true),
  payment: z.enum(["cash", "card", "upi"]),
};
const reversal = {
  ...command,
  originalId: z.uuid(),
  reason: z.string().trim().min(1).max(200),
};
const refund = {
  ...reversal,
  returnVariant: z.uuid(),
  returnQuantity: quantity,
  expectedRefund: z.int().nonnegative(),
};
export const posActions = {
  posRegister: z.strictObject(scope),
  posHistory: z.strictObject({
    ...scope,
    date: z.iso.date(),
    page: z.int().min(0).max(100000),
  }),
  posCommit: z.discriminatedUnion("kind", [
    z.strictObject({ ...command, ...payment, kind: z.literal("sale") }),
    z.strictObject({ ...refund, ...payment, kind: z.literal("exchange") }),
    z.strictObject({ ...refund, kind: z.enum(["request", "return"]) }),
    z.strictObject({ ...reversal, kind: z.literal("cancel") }),
    z.strictObject({
      ...command,
      kind: z.enum(["approve", "reject"]),
      reviewId: z.uuid(),
    }),
  ]),
};
export const posErrors: Record<string, string> = {
  P7001: "PRICE_CHANGED",
  P7002: "OVER_RETURN",
  P7003: "MIXED_CURRENCY",
  P7004: "REVIEWED",
};
