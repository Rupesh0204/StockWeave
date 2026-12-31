import { z } from "zod";
const org = { organizationId: z.uuid() };
const named = { ...org, name: z.string().trim().min(1).max(100) };
const timezone = z.string().trim().min(1).max(80);
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const link = { ...org, sourceId: z.uuid(), destinationId: z.uuid() };
export const networkActions = {
  network: z.strictObject(org),
  settings: z.strictObject({
    ...named,
    currency: z.enum(["INR", "USD"]),
    timezone,
  }),
  region: z.strictObject({ ...named, id: z.uuid().optional() }),
  location: z
    .strictObject({
      ...named,
      id: z.uuid().optional(),
      regionId: z.uuid(),
      kind: z.enum([
        "factory",
        "outlet",
        "warehouse",
        "distribution_center",
        "retailer",
      ]),
      address: z.string().trim().max(350),
      capacity: z.number().int().min(0).max(2147483647).nullable(),
      status: z.enum(["operating", "paused", "maintenance", "closed"]),
      timezone,
      latitude: z.number().min(-90).max(90).nullable(),
      longitude: z.number().min(-180).max(180).nullable(),
      opens: time,
      closes: time,
      cutoff: time,
      days: z.array(z.number().int().min(1).max(7)).min(1).max(7),
    })
    .refine(
      (v) =>
        (v.latitude === null) === (v.longitude === null) &&
        v.opens < v.closes &&
        v.cutoff >= v.opens &&
        v.cutoff <= v.closes &&
        new Set(v.days).size === v.days.length,
    ),
  route: z
    .strictObject({ ...link, hours: z.number().int().min(1).max(8760) })
    .refine((v) => v.sourceId !== v.destinationId),
  unlink: z.strictObject(link),
};
