import { test, expect, vi } from "vitest";
import { processSignals } from "./signals.js";
test("only verified responses complete a signal lease", async () => {
  const series = {
    through: "2025-07-07",
    days: Array.from({ length: 63 }, () => ({
      sold: 12,
      stocked: true,
      trading: true,
    })),
  };
  const lease = crypto.randomUUID();
  const store = {
    claimSignals: async () => [{ lease, series }],
    finishSignal: vi.fn(async () => {}),
  };
  const result = {
    version: "weekday-mad-v1",
    direction: "normal",
    pattern: "recovered",
    matches: 0,
    evidence: Array.from({ length: 7 }, (_, i) => ({
      day: "2025-07-0" + (i + 1),
      direction: "normal",
      sold: 12,
      stocked: true,
      expected: 12,
      samples: 8,
      change: 0,
    })),
  };
  const fetcher = vi.fn(async () => Response.json([result]));
  vi.stubEnv("STOCKWEAVE_INTERNAL_KEY", "demo");
  vi.stubGlobal("fetch", fetcher);
  try {
    fetcher.mockResolvedValueOnce(
      Response.json([{ ...result, direction: "surge" }]),
    );
    await expect(processSignals(store, "http://localhost")).rejects.toThrow();
    expect(store.finishSignal).not.toHaveBeenCalled();
    await processSignals(store, "http://localhost");
    expect(store.finishSignal).toHaveBeenCalledWith(lease, result);
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
