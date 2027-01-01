// Offline FINEST practice catalog. No live stock or customer data.
export const outlets = ["Chopda", "Chikhli"] as const;
export const products = [
  {
    sku: "FIN-FW-GRN-250G",
    name: "Green Beans · 250 g",
    paise: 8999,
    base: 10,
  },
  { sku: "FIN-FW-GRN-1KG", name: "Green Beans · 1 kg", paise: 19900, base: 6 },
  { sku: "FIN-FW-RED-250G", name: "Red Beans · 250 g", paise: 8999, base: 9 },
  { sku: "FIN-FW-RED-1KG", name: "Red Beans · 1 kg", paise: 19900, base: 5 },
  {
    sku: "FIN-SW-GRN-250G",
    name: "Salty Green Beans · 250 g",
    paise: 10999,
    base: 7,
  },
  {
    sku: "FIN-SW-GRN-1KG",
    name: "Salty Green Beans · 1 kg",
    paise: 29999,
    base: 4,
  },
  {
    sku: "FIN-SW-RED-250G",
    name: "Salty Red Beans · 250 g",
    paise: 10999,
    base: 6,
  },
  {
    sku: "FIN-SW-RED-1KG",
    name: "Salty Red Beans · 1 kg",
    paise: 29999,
    base: 3,
  },
  { sku: "FIN-LF-WRM-250G", name: "Worms · 250 g", paise: 25000, base: 4 },
  {
    sku: "FIN-LF-CRB-250G",
    name: "Fiddler Crabs · 250 g",
    paise: 45000,
    base: 4,
  },
  {
    sku: "FIN-LF-FSH-250G",
    name: "Small Feeder Fish · 250 g",
    paise: 30000,
    base: 4,
  },
  {
    sku: "FIN-SD-WHI-S",
    name: "White Sand · 1 kg · Small",
    paise: 12000,
    base: 2,
  },
  {
    sku: "FIN-SD-WHI-M",
    name: "White Sand · 1 kg · Medium",
    paise: 12000,
    base: 2,
  },
  {
    sku: "FIN-SD-WHI-L",
    name: "White Sand · 1 kg · Large",
    paise: 12000,
    base: 2,
  },
  {
    sku: "FIN-SD-YEL-S",
    name: "Yellow Sand · 1 kg · Small",
    paise: 12000,
    base: 2,
  },
  {
    sku: "FIN-SD-YEL-M",
    name: "Yellow Sand · 1 kg · Medium",
    paise: 12000,
    base: 2,
  },
  {
    sku: "FIN-SD-YEL-L",
    name: "Yellow Sand · 1 kg · Large",
    paise: 12000,
    base: 2,
  },
  {
    sku: "FIN-SD-RED-S",
    name: "Red Sand · 1 kg · Small",
    paise: 12000,
    base: 2,
  },
  {
    sku: "FIN-SD-RED-M",
    name: "Red Sand · 1 kg · Medium",
    paise: 12000,
    base: 2,
  },
  {
    sku: "FIN-SD-RED-L",
    name: "Red Sand · 1 kg · Large",
    paise: 12000,
    base: 2,
  },
  {
    sku: "FIN-RK-COL-S",
    name: "Colored Rocks · 1 kg · Small",
    paise: 12000,
    base: 2,
  },
  {
    sku: "FIN-RK-COL-M",
    name: "Colored Rocks · 1 kg · Medium",
    paise: 12000,
    base: 2,
  },
  {
    sku: "FIN-RK-COL-L",
    name: "Colored Rocks · 1 kg · Large",
    paise: 12000,
    base: 2,
  },
  {
    sku: "FIN-RK-WHI-S",
    name: "White Rocks · 1 kg · Small",
    paise: 12000,
    base: 2,
  },
  {
    sku: "FIN-RK-WHI-M",
    name: "White Rocks · 1 kg · Medium",
    paise: 12000,
    base: 2,
  },
  {
    sku: "FIN-RK-WHI-L",
    name: "White Rocks · 1 kg · Large",
    paise: 12000,
    base: 2,
  },
  {
    sku: "FIN-RK-BLA-S",
    name: "Black Rocks · 1 kg · Small",
    paise: 12000,
    base: 2,
  },
  {
    sku: "FIN-RK-BLA-M",
    name: "Black Rocks · 1 kg · Medium",
    paise: 12000,
    base: 2,
  },
  {
    sku: "FIN-RK-BLA-L",
    name: "Black Rocks · 1 kg · Large",
    paise: 12000,
    base: 2,
  },
  {
    sku: "FIN-RK-NAT-S",
    name: "Natural Rocks · 1 kg · Small",
    paise: 14000,
    base: 2,
  },
  {
    sku: "FIN-RK-NAT-M",
    name: "Natural Rocks · 1 kg · Medium",
    paise: 14000,
    base: 2,
  },
  {
    sku: "FIN-RK-NAT-L",
    name: "Natural Rocks · 1 kg · Large",
    paise: 14000,
    base: 2,
  },
] as const;
export function leadDays(outlet: Scenario["outlet"]) {
  return outlet === outlets[0] ? 2 : 4;
}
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
  outlet: outlets[0],
  sku: products[0].sku,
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
  const lead = leadDays(outlet);
  const daily = item.base * (outlet === outlets[1] ? 1.25 : 1);
  const substrate = sku.startsWith("FIN-SD-") || sku.startsWith("FIN-RK-");
  let stock = Math.ceil(daily * (lead + 5));
  // One outstanding shipment per SKU and outlet from an unconstrained demo warehouse.
  let due = -1,
    transit = 0;
  return Array.from({ length: 365 }, (_, day) => {
    const date = dateAt(day);
    const month = Number(date.slice(5, 7));
    // Model new aquarium setups in winter and increased feeding in warm months.
    const peak = substrate
      ? [11, 12, 1, 2].includes(month)
      : month >= 4 && month <= 6;
    const weekend = [0, 6].includes((day + 3) % 7);
    const typical = daily * (peak ? 1.5 : 1);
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
      revenueINR: (sold * item.paise) / 100,
      missedINR: (unmet * item.paise) / 100,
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
