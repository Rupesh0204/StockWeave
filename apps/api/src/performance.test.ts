import { test, expect, vi } from "vitest";
import { resultCache, recoverReads } from "./performance.js";
test("cache shares work, isolates results, expires and evicts, drops failures", async () => {
  const cache = resultCache<{ n: number }>(2, 100);
  const load = vi.fn(async () => ({ n: 1 }));
  vi.useFakeTimers();
  try {
    const [a, b] = await Promise.all([
      cache.get("a", load),
      cache.get("a", load),
    ]);
    a!.n = 4;
    expect(b?.n).toBe(1);
    expect((await cache.get("a", load))?.n).toBe(1);
    expect(load).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(101);
    await cache.get("a", load);
    await cache.get("b", load);
    await cache.get("c", load);
    await cache.get("a", load);
    expect(load).toHaveBeenCalledTimes(5);
    await expect(
      cache.get("x", async () => {
        throw Error("offline");
      }),
    ).rejects.toThrow();
    expect(await cache.get("x", async () => null)).toBeNull();
    expect(await cache.get("x", load)).toEqual({ n: 1 });
  } finally {
    vi.useRealTimers();
  }
});
test("one retry for interrupted reads only", async () => {
  const error = { code: "ECONNRESET" };
  const db = vi
    .fn()
    .mockRejectedValueOnce(error)
    .mockResolvedValueOnce("ok")
    .mockRejectedValue(error);
  const read = recoverReads(db);
  expect(await read("a", "dashboardSales", {})).toBe("ok");
  await expect(read("a", "posHistory", {})).rejects.toBe(error);
  expect(db).toHaveBeenCalledTimes(4);
  for (const action of [
    "posCommit",
    "stockMove",
    "importEvent",
    "transferUpdate",
    "unknown",
  ]) {
    db.mockClear();
    await expect(read("a", action, {})).rejects.toBe(error);
    expect(db).toHaveBeenCalledTimes(1);
  }
  db.mockClear().mockRejectedValueOnce({ code: "42501" });
  await expect(read("a", "dashboardSales", {})).rejects.toMatchObject({
    code: "42501",
  });
  expect(db).toHaveBeenCalledTimes(1);
});
