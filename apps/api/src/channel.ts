import type { Response } from "express";
import { createHash } from "node:crypto";

// Separate membership and stock fingerprints so an access change also clears old views.
function fingerprint(data: unknown) {
  const digest = (value: unknown) =>
    createHash("sha256").update(JSON.stringify(value)).digest("hex");
  const [role, sites] = data as [string, unknown[][] | null];
  return (
    digest([role, sites?.map((site) => site[0])]).slice(0, 24) +
    digest(data).slice(0, 40)
  );
}
export function stockChannel(timeout = 20000) {
  const listeners = new Map<string, Set<() => void>>();
  const counts = new Map<string, number>();
  function notify(org: string) {
    for (const wake of listeners.get(org) ?? []) wake();
  }
  async function watch(
    org: string,
    previous: string | undefined,
    read: () => Promise<unknown>,
    response: Response,
    actor: string,
  ) {
    const cursor = async () => fingerprint(await read());
    if (!previous) return cursor();
    const group = listeners.get(org) ?? new Set<() => void>();
    const count = counts.get(actor) ?? 0;
    if (count >= 6 || group.size >= 200)
      throw Object.assign(Error("Stream busy"), { code: "53300" });
    counts.set(actor, count + 1);
    listeners.set(org, group);
    let wake!: () => void;
    let signal: Promise<void>;
    function reset() {
      signal = new Promise<void>((resolve) => {
        wake = resolve;
      });
    }
    reset();
    const pulse = () => wake();
    group.add(pulse);
    let done = false;
    const end = () => {
      done = true;
      pulse();
    };
    const timer = setTimeout(end, timeout);
    response.once("close", end);
    try {
      // Register before the first read. Never hold a DB connection while waiting.
      // An unrelated location can wake a check but must not send a client notification.
      while (true) {
        const now = await cursor();
        if (now !== previous || response.destroyed || done) return now;
        await signal!;
        if (response.destroyed) return now;
        reset();
      }
    } finally {
      clearTimeout(timer);
      group.delete(pulse);
      response.off("close", end);
      if (!group.size) listeners.delete(org);
      const remaining = (counts.get(actor) ?? 1) - 1;
      if (remaining) counts.set(actor, remaining);
      else counts.delete(actor);
    }
  }
  return { watch, notify };
}
