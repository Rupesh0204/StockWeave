import { z } from "zod";
const location = { organizationId: z.uuid(), locationId: z.uuid() };
const sku = { ...location, variantId: z.uuid() };
const amount = z
  .number()
  .min(-1e9)
  .max(1e9)
  .refine((v) => Number(v.toFixed(3)) === v);
const base = {
  ...sku,
  requestId: z.uuid(),
  reason: z.string().trim().min(1).max(200),
};
const lot = { ...base, lotId: z.uuid() };
const review = {
  ...lot,
  revision: z.int().nonnegative(),
  bucket: z.enum(["available", "reserved", "quarantine", "damaged", "expired"]),
};
export const inventoryActions = {
  inventory: z.strictObject({ ...location, compact: z.boolean().optional() }),
  inventoryLots: z.strictObject(sku),
  stockHistory: z.strictObject({
    ...location,
    variantId: z.uuid().optional(),
    page: z.int().min(0).max(100000),
  }),
  stockCheck: z.strictObject(location),
  stockMove: z.discriminatedUnion("action", [
    z.strictObject({
      ...base,
      action: z.enum(["receipt", "opening", "incoming", "inspect"]),
      quantity: amount.positive(),
      batch: z.string().trim().min(1).max(64).toUpperCase(),
      expires: z.iso.date().nullable(),
    }),
    z.strictObject({
      ...lot,
      action: z.enum([
        "reserve",
        "release",
        "issue",
        "quarantine",
        "damage",
        "clear",
        "rejectInspection",
        "arrive",
      ]),
      quantity: amount.positive(),
    }),
    z.strictObject({
      ...base,
      action: z.literal("minimum"),
      quantity: amount.nonnegative(),
    }),
    z.strictObject({
      ...review,
      action: z.literal("count"),
      quantity: amount.nonnegative(),
    }),
    z.strictObject({
      ...review,
      action: z.literal("adjust"),
      quantity: amount.refine((n) => n !== 0),
    }),
    z.strictObject({
      ...base,
      action: z.enum(["approve", "reject"]),
      quantity: z.literal(0),
      reviewId: z.uuid(),
    }),
  ]),
};
export const stockConflicts: Record<string, string> = {
  P6001: "KEY_REUSED",
  P6002: "SITE_INACTIVE",
  P6003: "STALE",
  P6004: "ALREADY_OPEN",
  P6005: "EXPIRY_CONFLICT",
  P6006: "EXPIRED",
  P6008: "UNIT_IN_USE",
  P6007: "INSUFFICIENT",
};
