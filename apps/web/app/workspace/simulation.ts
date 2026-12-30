export const outlets = ["Jaipur", "Pune"] as const;
export const products = [
  { sku: "KUR-IV-M", name: "Ivory kurta · M", price: 2499, base: 6 },
  { sku: "KUR-IV-L", name: "Ivory kurta · L", price: 2499, base: 4 },
  { sku: "RUN-NV-8", name: "Navy runners · 8", price: 3299, base: 7 },
  { sku: "TEE-GR-S", name: "Green tee · S", price: 799, base: 10 },
] as const;
export const events = {
  surge: "Regional surge",
  delay: "Delivery delay",
  slump: "Demand slowdown",
  normal: "Seasonal baseline",
};
export type Scenario = {
  seed: number;
  outlet: (typeof outlets)[number];
  sku: (typeof products)[number]["sku"];
  event: keyof typeof events;
  start: number;
  duration: number;
};
export const initial: Scenario = {
  seed: 42,
  outlet: "Jaipur",
  sku: "KUR-IV-M",
  event: "surge",
  start: 304, // November 1, zero-based
  duration: 14,
};
export function dateAt(day: number) {
  return new Date(Date.UTC(2025, 0, day + 1)).toISOString().slice(0, 10);
}

// Each lane has its own stream so changing a scenario never changes unrelated noise.
function noise(seed: number) {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export function history(
  config: Scenario,
  outlet: Scenario["outlet"],
  sku: Scenario["sku"],
) {
  const item = products.find((p) => p.sku === sku)!;
  const random = noise(
    config.seed +
      100003 * outlets.indexOf(outlet) +
      200003 * products.indexOf(item),
  );
  const lead = outlet === "Jaipur" ? 2 : 4;
  const daily =
    item.base *
    (sku.startsWith("KUR")
      ? outlet === "Jaipur"
        ? 1.35
        : 0.85
      : outlet === "Pune"
        ? 1.25
        : 1);
  let stock = Math.ceil(daily * (lead + 5));
  // One outstanding shipment per SKU and outlet from an unconstrained demo warehouse.
  let due = -1,
    transit = 0;
  return Array.from({ length: 365 }, (_, day) => {
    const date = dateAt(day);
    const month = Number(date.slice(5, 7));
    const wedding = sku.startsWith("KUR") && [1, 2, 11, 12].includes(month);
    const summer = sku.startsWith("TEE") && month >= 4 && month <= 6;
    const weekend = [0, 6].includes((day + 3) % 7);
    const typical = daily * (wedding ? 1.9 : summer ? 1.5 : 1);
    const baseline = Math.round(
      typical * (weekend ? 1.45 : 1) * (0.68 + random() * 0.64),
    );
    const offset = day - config.start;
    const event =
      outlet === config.outlet &&
      sku === config.sku &&
      offset >= 0 &&
      offset < config.duration
        ? config.event
        : "normal";
    const multiplier =
      event === "surge"
        ? 1 + 3 * (1 - offset / config.duration)
        : event === "slump"
          ? 0.4
          : 1;
    const demand = Math.round(baseline * multiplier);
    const opening = stock;
    const received = due <= day && event !== "delay" ? transit : 0;
    transit -= received;
    const sold = Math.min(opening + received, demand);
    stock = opening + received - sold;
    const ordered =
      !transit && stock <= Math.ceil(typical * (lead + 2))
        ? Math.ceil(typical * (lead + 6)) - stock
        : 0;
    if (ordered) {
      due = day + lead;
      transit = ordered;
    }
    const unmet = demand - sold;
    return {
      date,
      outlet,
      sku,
      event,
      baseline,
      demand,
      opening,
      received,
      sold,
      closing: stock,
      ordered,
      transit,
      unmet,
      revenueINR: sold * item.price,
      missedINR: unmet * item.price,
    };
  });
}

export function dataset(config: Scenario) {
  return outlets.flatMap((outlet) =>
    products.flatMap(({ sku }) => history(config, outlet, sku)),
  );
}

export function csv(config: Scenario) {
  const rows = dataset(config);
  // Only fixed labels, ISO dates and numeric fields are exported.
  return [
    "source,seed," + Object.keys(rows[0]).join(","),
    ...rows.map((row) =>
      ["synthetic", config.seed, ...Object.values(row)].join(","),
    ),
  ].join("\r\n");
}
