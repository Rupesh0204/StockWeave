// Coalesce simultaneous reads only. Completed requests never become a cache of stock or permissions.
const reads = new Set([
  "overview",
  "workspace",
  "catalog",
  "inventory",
  "inventoryLots",
  "batchJourney",
  "dashboardSales",
  "stockHistory",
  "posRegister",
  "posHistory",
  "quality",
  "alerts",
  "tasks",
  "network",
  "transfers",
  "forecastOptions",
  "report",
  "analytics",
  "signals",
  "supplyMap",
  "importHistory",
]);
export function createReadPool() {
  const pending = new Map<string, Promise<unknown>>();
  function clear() {
    pending.clear();
  }
  function run<T>(
    action: string,
    data: object,
    load: () => Promise<T>,
  ): Promise<T> {
    if (!reads.has(action)) {
      clear();
      return load().finally(clear);
    }
    const key = JSON.stringify([action, data]);
    const found = pending.get(key);
    if (found) return found as Promise<T>;
    const result = load().finally(() => {
      if (pending.get(key) === result) pending.delete(key);
    });
    pending.set(key, result);
    return result;
  }
  return { run, clear };
}
