import { setTimeout as pause } from "node:timers/promises";
import type { AccountStore } from "./account.js";

// Share pending computations. Limit retained entries and return independent copies.
export function resultCache<T extends object>(limit: number, ttl: number) {
  const entries = new Map<
    string,
    { until: number; pending: Promise<T | null> }
  >();
  return {
    async get(key: string, load: () => Promise<T | null>) {
      const now = Date.now();
      let entry = entries.get(key);
      if (!entry || entry.until <= now) {
        entries.delete(key);
        if (entries.size >= limit) entries.delete(entries.keys().next().value!);
        entry = { until: now + ttl, pending: Promise.resolve().then(load) };
        entries.set(key, entry);
      }
      try {
        const value = await entry.pending;
        if (value === null && entries.get(key) === entry) entries.delete(key);
        return value === null ? null : structuredClone(value);
      } catch (error) {
        if (entries.get(key) === entry) entries.delete(key);
        throw error;
      }
    },
  };
}
const retryable = new Set([
  "40001",
  "40P01",
  "ECONNRESET",
  "EPIPE",
  "CONNECTION_CLOSED",
  "CONNECTION_ENDED",
  "08006",
  "08003",
  "EAI_AGAIN",
]);
const temporary = new Set([
  ...retryable,
  "57014",
  "55P03",
  "53300",
  "57P01",
  "57P02",
  "57P03",
  "ECONNREFUSED",
  "ETIMEDOUT",
  "CONNECT_TIMEOUT",
  "08001",
  "08004",
  "ENETUNREACH",
  "EHOSTUNREACH",
]);
export function transient(code?: string) {
  return !!code && temporary.has(code);
}
// Only explicitly reviewed reads may replay after a lost connection.
const reads = new Set([
  "dashboardSales",
  "analytics",
  "inventoryLots",
  "batchJourney",
  "watchStock",
  "forecastOptions",
  "posHistory",
  "reportStock",
  "supplyMap",
  "stockHistory",
]);
export function recoverReads(
  account: AccountStore["account"],
): AccountStore["account"] {
  return async (actor, action, data) => {
    try {
      return await account(actor, action, data);
    } catch (error) {
      const code = (error as { code?: string } | null)?.code;
      if (!reads.has(action) || !code || !retryable.has(code)) throw error;
      await pause(60 + Math.floor(Math.random() * 90));
      return account(actor, action, data);
    }
  };
}
