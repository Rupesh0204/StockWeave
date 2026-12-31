import type { Request, Response, RequestHandler } from "express";
// Bounded per-process buckets. Keep the pre-auth IP budget separate from employee quotas.
export function limit(
  max: number,
  key: (req: Request, res: Response) => string | undefined,
  windowMs = 60000,
): RequestHandler {
  const entries = new Map<string, { until: number; count: number }>();
  let sweep = 0;
  return (req, res, next) => {
    const id = key(req, res);
    if (!id) return next();
    const now = Date.now();
    if (now >= sweep) {
      for (const [k, v] of entries) if (v.until <= now) entries.delete(k);
      sweep = now + windowMs;
    }
    let item = entries.get(id);
    if (!item || item.until <= now) {
      if (entries.size >= 10000 && !item) {
        res
          .set("Retry-After", "60")
          .status(429)
          .json({ error: { code: "RATE_LIMITED" } });
        return;
      }
      item = { until: now + windowMs, count: 0 };
      entries.set(id, item);
    }
    if (++item.count > max) {
      res
        .set({
          "Retry-After": String(
            Math.max(1, Math.ceil((item.until - now) / 1000)),
          ),
          "Cache-Control": "no-store",
        })
        .status(429)
        .json({ error: { code: "RATE_LIMITED", requestId: req.id } });
      return;
    }
    next();
  };
}
