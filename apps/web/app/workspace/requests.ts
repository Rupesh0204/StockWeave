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
export function recoveryMessage(action: string, waitSeconds = 0) {
  if (action === "posCommit")
    return "Payment or invoice status is uncertain. Check receipts and pending sales before taking payment again.";
  if (
    reads.has(action) ||
    [
      "watchStock",
      "impact",
      "scenario",
      "assistant",
      "recommend",
      "forecast",
      "forecastDemo",
      "signalDemo",
    ].includes(action)
  )
    return waitSeconds > 0
      ? "Service temporarily unavailable. Retry in " + waitSeconds + " seconds."
      : "Connection interrupted. Check your network and retry.";
  return "Save status is uncertain. Refresh and check the latest record before submitting again.";
}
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
