import { z } from "zod";
export const series = z.strictObject({
  through: z.iso.date().refine((d) => d >= "1900-01-01"),
  days: z
    .array(
      z.strictObject({
        sold: z.number().min(0).max(1e12),
        stocked: z.boolean(),
        trading: z.boolean(),
      }),
    )
    .length(63),
});
const direction = z.enum([
  "closed",
  "limited",
  "insufficient",
  "normal",
  "surge",
  "decline",
]);
const signal = z.object({
  version: z.literal("weekday-mad-v1"),
  direction,
  pattern: z.enum(["none", "single", "repeated", "sustained", "recovered"]),
  matches: z.int().min(0).max(5),
  evidence: z
    .array(
      z.object({
        day: z.iso.date(),
        sold: z.number().nonnegative(),
        stocked: z.boolean(),
        expected: z.number().nonnegative().nullable(),
        samples: z.int().min(0).max(8),
        change: z.number().nullable(),
        direction,
      }),
    )
    .length(7),
});
type Series = z.infer<typeof series>;
export async function analyze(url: string, batch: Series[]) {
  const key = process.env.STOCKWEAVE_INTERNAL_KEY;
  if (!key) return null;
  try {
    const response = await fetch(url + "/internal/signals", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(20000),
      headers: {
        Authorization: "Bearer " + key,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(batch),
    });
    if (!response.ok) return null;
    const results = z
      .array(signal)
      .length(batch.length)
      .parse(await response.json());
    for (const [i, r] of results.entries()) {
      if (
        r.direction !== r.evidence[6].direction ||
        r.evidence.some(
          (p, j) =>
            p.day !==
              new Date(Date.parse(batch[i].through) - (6 - j) * 86400000)
                .toISOString()
                .slice(0, 10) || p.sold !== batch[i].days[j + 56].sold,
        )
      )
        return null;
    }
    return results;
  } catch {
    return null;
  }
}
type Store = {
  claimSignals: () => Promise<unknown>;
  finishSignal: (lease: string, result: object) => Promise<void>;
};
export async function processSignals(store: Store, url: string) {
  const jobs = z
    .array(z.object({ lease: z.uuid(), series }))
    .max(20)
    .parse(await store.claimSignals());
  if (!jobs.length) return 0;
  const results = await analyze(
    url,
    jobs.map((j) => j.series),
  );
  if (!results) throw Error("Signals unavailable");
  for (const [i, job] of jobs.entries())
    await store.finishSignal(job.lease, results[i]);
  return jobs.length;
}
export function startSignals(store: Store, url: string) {
  let stopped = false;
  async function run() {
    let delay = 60000;
    try {
      if ((await processSignals(store, url)) === 20) delay = 500;
    } catch {
      console.warn("Demand checks delayed. The worker will retry.");
    }
    if (!stopped) timer = setTimeout(run, delay).unref();
  }
  let timer = setTimeout(run, 10000).unref();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
