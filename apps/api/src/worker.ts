// PostgreSQL owns the retry schedule for individual jobs. Back off here only
// when the whole batch fails (for example, a database connection outage).
export function startStockWorker(check: () => Promise<number>) {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  let backoff = 15000;
  async function tick() {
    let delay = 15000;
    try {
      const processed = await check();
      if (processed === 50) delay = 250;
      backoff = 15000;
    } catch {
      console.warn(
        "Inventory monitoring unavailable. Retrying in %d seconds.",
        backoff / 1000,
      );
      delay = backoff;
      backoff = Math.min(backoff * 2, 120000);
    }
    if (!stopped) timer = setTimeout(tick, delay).unref();
  }
  void tick();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
