import { z } from "zod";
import type { AccountStore } from "./account.js";
const organizationId = z.uuid();
const horizon = z.union([z.literal(7), z.literal(14), z.literal(28)]);
const version = "weekly-ridge-v1";
export const forecastActions = {
  forecastOptions: z.strictObject({ organizationId }),
  forecast: z.strictObject({
    organizationId,
    locationId: z.uuid(),
    variantId: z.uuid(),
    horizon,
  }),
  forecastDemo: z.strictObject({
    organizationId,
    horizon,
    values: z.array(z.int().min(0).max(100000)).length(337),
  }),
};
const metric = z.number().nonnegative();
const prediction = z.object({
  version: z.literal(version),
  through: z.iso.date(),
  days: z.int(),
  positive: z.int(),
  horizon,
  model: z.enum(["ridge", "weekday", "insufficient"]),
  peak: z.int().min(0).max(6).nullable(),
  evaluation: z
    .object({
      windows: z.int(),
      holdoutStart: z.iso.date(),
      mae: metric,
      baselineMAE: metric,
      ridgeMAE: metric,
      coverage: metric.max(1),
      wape: metric.nullable(),
    })
    .nullable(),
  points: z.array(
    z.object({
      day: z.iso.date(),
      units: metric,
      low: metric.nullable(),
      high: metric.nullable(),
    }),
  ),
});
export async function runForecast(
  account: AccountStore["account"],
  actor: string,
  action: "forecast" | "forecastDemo",
  input: object,
  url: string,
  options: { readOnly?: boolean } = {},
) {
  const demo = action === "forecastDemo";
  const params = forecastActions[action].parse(input);
  const scope = demo
    ? { organizationId: params.organizationId }
    : { ...params, version };
  const history = (await account(actor, action, scope)) as {
    result?: object;
    values: number[];
    through: string;
  };
  if (!demo && history.result) return history.result;
  const series =
    "values" in params
      ? { through: "2025-12-03", values: params.values }
      : history;
  const key = process.env.STOCKWEAVE_INTERNAL_KEY;
  if (!key) return null;
  let result: z.infer<typeof prediction>;
  try {
    const response = await fetch(url + "/internal/forecast", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(20000),
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + key,
      },
      body: JSON.stringify({
        through: series.through,
        values: series.values,
        horizon: params.horizon,
      }),
    });
    if (!response.ok) return null;
    result = prediction.parse(await response.json());
    if (
      result.through !== series.through ||
      result.horizon !== params.horizon ||
      result.days !== series.values.length ||
      result.points.some(
        (point, index) =>
          point.day !==
            new Date(Date.parse(result.through) + (index + 1) * 86400000)
              .toISOString()
              .slice(0, 10) ||
          (result.evaluation
            ? point.low === null ||
              point.high === null ||
              point.low > point.units ||
              point.high < point.units
            : point.low !== null || point.high !== null),
      ) ||
      result.points.length !==
        (result.model === "insufficient" ? 0 : params.horizon)
    )
      return null;
  } catch {
    return null;
  }
  if (options.readOnly || demo || result.model === "insufficient")
    return result;
  const saved = (await account(actor, "forecastSave", {
    ...scope,
    result,
  })) as { result: object };
  return saved.result;
}
