import { z } from "zod";
const org = { organizationId: z.uuid() };
const id = z.uuid().optional();
const money = z.number().int().min(0).max(2147483647);
const text = z.string().trim().max(80);
const variant = z.strictObject({
  id,
  sku: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^(?:[A-Z0-9][A-Z0-9._-]{0,47})?$/),
  barcode: z.string().trim().max(64),
  size: text,
  color: text,
  style: text,
  cost: money,
  price: money,
});
const product = z
  .strictObject({
    id,
    revision: z.number().int().positive().optional(),
    name: z.string().trim().min(1).max(120),
    categoryId: z.uuid(),
    unit: z.enum(["piece", "pair", "pack", "box", "kg", "litre"]),
    manufacturer: text,
    shelfDays: z.number().int().min(1).max(36500).nullable(),
    variants: z.array(variant).min(1).max(100),
  })
  .refine(
    (p) =>
      Boolean(p.id) === Boolean(p.revision) &&
      p.variants.every((v) => !v.id || (p.id && v.sku)) &&
      new Set(p.variants.flatMap((v) => (v.id ? [v.id] : []))).size ===
        p.variants.filter((v) => v.id).length,
  );
export const catalogActions = {
  catalog: z.strictObject({
    ...org,
    page: z.number().int().min(0).max(100000),
    search: z.string().trim().max(120),
    categoryId: id,
    status: z.enum(["all", "active", "discontinued"]),
  }),
  category: z.strictObject({
    ...org,
    id,
    name: text.min(1),
    subcategory: text,
  }),
  productStatus: z.strictObject({
    ...org,
    id: z.uuid(),
    revision: z.number().int().positive(),
    active: z.boolean(),
  }),
  saveProduct: z.strictObject({ ...org, products: z.array(product).length(1) }),
  importProducts: z
    .strictObject({ ...org, products: z.array(product).min(1).max(100) })
    .refine(
      (v) =>
        v.products.every((p) => !p.id) &&
        v.products.reduce((sum, p) => sum + p.variants.length, 0) <= 100,
    ),
};
