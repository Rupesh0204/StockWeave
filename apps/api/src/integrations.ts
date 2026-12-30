import { z } from "zod";
const scope = { organizationId: z.uuid(), locationId: z.uuid() };
const base = {
  source: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9_-]{1,40}$/)
    .toLowerCase(),
  eventId: z.string().trim().min(1).max(100),
};
const line = {
  sku: z.string().trim().min(1).max(100).toUpperCase(),
  quantity: z
    .number()
    .positive()
    .max(10000)
    .refine((n) => Number(n.toFixed(3)) === n),
};
const rate = z.int().min(0).max(10000);
export const integrationActions = {
  importHistory: z.strictObject(scope),
  importEvent: z.strictObject({
    ...scope,
    preview: z.boolean(),
    event: z.discriminatedUnion("kind", [
      z.strictObject({
        ...base,
        kind: z.literal("sale"),
        confirmed: z.literal(true),
        payment: z.enum(["cash", "card", "upi"]),
        taxBps: rate,
        discountBps: rate,
        items: z
          .array(
            z.strictObject({
              ...line,
              price: z.int().min(0).max(2147483647),
              currency: z.enum(["INR", "USD"]),
            }),
          )
          .min(1)
          .max(40)
          .refine(
            (items) =>
              new Set(items.map((i) => i.sku)).size === items.length &&
              new Set(items.map((i) => i.currency)).size === 1,
          ),
      }),
      z.strictObject({
        ...base,
        kind: z.literal("receipt"),
        ...line,
        batch: z.string().trim().min(1).max(64).toUpperCase(),
        expires: z.iso.date().nullable(),
      }),
    ]),
  }),
};
