const paths = {
  home: "M3 10 12 3l9 7v10H15v-7H9v7H3Z",
  grid: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  box: "M3 7 12 2l9 5v10l-9 5-9-5zM3 7l9 5 9-5M12 12v10M7.5 4.5l9 5",
  chart: "M4 20V10M10 20V4M16 20v-7M22 20V8",
  sale: "M4 3h16v18l-4-2-4 2-4-2-4 2zM8 8h8M8 12h4",
  swap: "M3 7h17l-4-4M21 17H4l4 4",
  users:
    "M15 21v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2M12.5 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M16 3a4 4 0 0 1 0 8M17 14a5 5 0 0 1 5 5v2",
  spark: "M10 4Q11 12 19 13Q11 14 10 22Q9 14 1 13Q9 12 10 4ZM19 1v7M15.5 4.5h7",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6",
  bell: "M4 17h16l-2-4V9a6 6 0 1 0-12 0v4zM10 20q2 3 4 0M12 2v1",
  right: "m9 6 6 6-6 6",
  down: "m6 9 6 6 6-6",
  arrow: "M4 12h16m-6-6 6 6-6 6",
  up: "M5 17 18 4M6 4h12v12",
  trend: "M2 17 9 10l4 4 9-10m-7 0h7v7",
  cal: "M3 5h18v16H3ZM7 3v4M17 3v4M3 10h18",
  shop: "M4 12v9h16v-9M2 9l2-6h16l2 6q-2 6-6.7 1-3.3 5-6.6 0Q4 15 2 9ZM9 21v-6h6v6",
  check: "M5 12l4 4L19 6",
  tasks: "M9 5H4v16h16V5h-5M9 3h6v4H9zM8 14l3 3 5-6",
  close: "M6 6l12 12M18 6 6 18",
  menu: "M3 6h18M3 12h18M3 18h18",
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 6v6l4 2",
  reload: "M20 10a8 8 0 1 0 0 5M20 4v6h-6",
  warn: "M10 4Q12 1 14 4L22 19Q23 21 20 21H4Q1 21 2 19ZM12 9v5m0 3v.2",
  report: "M5 2h10l5 5v15H5zM14 2v6h6M9 13h7M9 17h5",
  plus: "M4 12h16M12 4v16",
  bag: "M4 7h16l1 14H3zM8 9V6a4 4 0 0 1 8 0v3",
  truck:
    "M2 17V5h12v12H8M14 9h4l4 5v3h-2M8 18a2 2 0 1 1-4 0 2 2 0 1 1 4 0M20 18a2 2 0 1 1-4 0 2 2 0 1 1 4 0",
  filter: "M3 6h4m4 0h10M3 18h10m4 0h4M7 4h4v4H7zM13 16h4v4h-4z",
  pin: "M19 10c0 5-7 12-7 12S5 15 5 10a7 7 0 0 1 14 0M14 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0",
  gear: "M10 2h4l.7 2.6 2.1 1.2 2.7-.6 2 3.5-2 2v2.6l2 2-2 3.5-2.7-.6-2.1 1.2L14 22h-4l-.7-2.6-2.1-1.2-2.7.6-2-3.5 2-2v-2.6l-2-2 2-3.5 2.7.6 2.1-1.2ZM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0",
  money: "M5 4h14M5 9h14M7 4h4a5 5 0 0 1 0 10H7l8 7",
  bot: "M5 6h14a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3V9a3 3 0 0 1 3-3ZM12 3v3M8 11v2m8-2v2m-6 3h4",
  logout: "M10 4H4v16h6M9 12h12m-5-5 5 5-5 5",
  fold: "M3 4h18v16H3zM9 4v16m8-11-3 3 3 3",
} as const;
export type Glyph = keyof typeof paths;
export function Icon({ name, size = 18 }: { name: Glyph; size?: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}
const links = [
  ["home", "Overview", "grid", "Workspace", "all"],
  ["inventory", "Inventory", "box", "Workspace", "all"],
  ["catalog", "Product catalog", "bag", "Workspace", "all"],
  ["pos", "Point of sale", "sale", "Workspace", "sell"],
  ["transfers", "Transfers", "truck", "Workspace", "move"],
  ["supply", "Supply map", "pin", "Workspace", "report"],
  ["alerts", "Inventory alerts", "bell", "Operations", "staff"],
  ["quality", "Quality & recalls", "check", "Operations", "staff"],
  ["tasks", "Team tasks", "tasks", "Operations", "staff"],
  ["analytics", "Business analytics", "chart", "Intelligence", "insights"],
  ["signals", "Demand signals", "trend", "Intelligence", "insights"],
  ["forecast", "Demand forecast", "cal", "Intelligence", "insights"],
  ["impact", "Business impact", "money", "Intelligence", "insights"],
  ["scenarios", "What-if planning", "filter", "Intelligence", "insights"],
  ["sim", "Demand simulator", "swap", "Intelligence", "all"],
  ["reports", "Reports and exports", "report", "Intelligence", "report"],
  ["imports", "External integrations", "swap", "Administration", "move"],
  ["network", "Manage network", "shop", "Administration", "admin"],
  ["profile", "Profile & access", "users", "Account", "all"],
] as const;
export type Page = (typeof links)[number][0];
export type Navigate = (page: Page, query?: string) => void;
export type Request = (action: string, data: object) => Promise<unknown>;
export function modules(role: string, admin: boolean) {
  const insights = [
    "owner",
    "admin",
    "regional_manager",
    "branch_manager",
    "analyst",
  ].includes(role);
  const report = insights || role === "warehouse_manager";
  const allow = {
    all: true,
    staff: role !== "cashier",
    admin,
    report,
    insights,
    move: report && role !== "analyst",
    sell: (insights && role !== "analyst") || role === "cashier",
  };
  return links.filter(([, , , , access]) => allow[access]);
}
export function initials(name: string) {
  return (
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((s) => s[0])
      .join("")
      .toUpperCase() || "SW"
  );
}
