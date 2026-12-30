import { vi, test, expect } from "vitest";
import { startStockWorker } from "./worker.ts";
test("worker never overlaps calls, drains full batches and stops cleanly", async () => {
  vi.useFakeTimers();
  try {
    let finish!: (value: number) => void;
    const first = new Promise<number>((resolve) => {
      finish = resolve;
    });
    const check = vi.fn().mockReturnValueOnce(first).mockResolvedValue(0);
    const stop = startStockWorker(check);
    await vi.advanceTimersByTimeAsync(30000);
    expect(check).toHaveBeenCalledTimes(1);
    finish(50);
    await vi.advanceTimersByTimeAsync(250);
    expect(check).toHaveBeenCalledTimes(2);
    stop();
    await vi.advanceTimersByTimeAsync(30000);
    expect(check).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});
