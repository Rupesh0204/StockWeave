const catalogOperations = new Set([
  "catalog",
  "category",
  "saveProduct",
  "productStatus",
  "importProducts",
]);
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { sql } from "drizzle-orm";
import { pgSchema, uuid, text } from "drizzle-orm/pg-core";
const schema = pgSchema("bia");
export const organizations = schema.table("organizations", {
  id: uuid().primaryKey(),
  name: text().notNull(),
});
export function connect(url: string) {
  if (!/^bia_runtime(\.|$)/.test(URL.parse(url)?.username ?? ""))
    throw Error("Use the restricted database role");
  const client = postgres(url, {
    ssl: "verify-full",
    prepare: false,
    max: 4,
    connect_timeout: 5,
  });
  const db = drizzle(client);
  return {
    close: () => client.end(),
    async claimSignals() {
      const [row] = await client`select bia.claim_signals() as jobs`;
      return row.jobs as unknown;
    },
    async finishSignal(lease: string, result: object) {
      await client`select bia.finish_signal(${lease}::uuid,${JSON.stringify(result)}::text::jsonb)`;
    },
    async checkStock() {
      const [row] = await client`select bia.check_stock_jobs() as processed`;
      return Number(row.processed);
    },
    account: (actor: string, action: string, data: object) =>
      dispatch(client, actor, action, data),
    async healthy() {
      const [row] = await db.execute(sql`select current_user='bia_runtime' and
extensions.postgis_version() is not null and not exists(select 1 from bia.organizations) as ok`);
      return row.ok === true;
    },
    async organizationsFor(actor: string, tenant: string) {
      return db.transaction(async (tx) => {
        await tx.execute(
          sql`select set_config('bia.actor',${actor},true),set_config('bia.tenant',${tenant},true)`,
        );
        return tx.select().from(organizations);
      });
    },
  };
}

// Bind as text so postgres.js and Drizzle do not serialize the same JSON twice.
export async function dispatch(
  client: postgres.Sql,
  actor: string,
  action: string,
  data: object,
) {
  if (action === "loginScope") {
    try {
      const [row] =
        await client`select bia.login_scope(${actor}::uuid) as result`;
      return row.result;
    } catch (error) {
      // During rolling upgrades older databases still require the full overview.
      if ((error as { code?: string }).code !== "42883") throw error;
      return dispatch(client, actor, "overview", {});
    }
  }
  if (action === "watchStock") {
    const [row] =
      await client`select bia.stock_watch(${actor}::uuid,${(data as { organizationId: string }).organizationId}::uuid) as result`;
    return row.result;
  }
  if (action === "batchJourney") {
    const [row] =
      await client`select bia.batch_journey(${actor}::uuid,${JSON.stringify(data)}::text::jsonb) as result`;
    return row.result;
  }
  if (action === "signals") {
    const [row] =
      await client`select bia.signals(${actor}::uuid,${JSON.stringify(data)}::text::jsonb) as result`;
    return row.result;
  }
  if (
    ["forecastOptions", "forecastDemo", "forecast", "forecastSave"].includes(
      action,
    )
  ) {
    const [row] =
      await client`select bia.forecasting(${actor}::uuid,${action},${JSON.stringify(data)}::text::jsonb) as result`;
    return row.result;
  }
  if (action === "recommend") {
    const [row] =
      await client`select bia.replenishment(${actor}::uuid,${JSON.stringify(data)}::text::jsonb) as result`;
    return row.result;
  }
  if (action === "impact") {
    const [row] =
      await client`select bia.impact(${actor}::uuid,${JSON.stringify(data)}::text::jsonb) as result`;
    return row.result;
  }
  if (action === "quality") {
    const [row] =
      await client`select bia.quality_page(${actor}::uuid,${JSON.stringify(data)}::text::jsonb) as result`;
    return row.result;
  }
  if (action === "qualityUpdate") {
    const [row] =
      await client`select bia.quality_api(${actor}::uuid,${action},${JSON.stringify(data)}::text::jsonb) as result`;
    return row.result;
  }
  if (action === "transfers" || action === "transferUpdate") {
    const [row] =
      await client`select bia.transfers_api(${actor}::uuid,${action},${JSON.stringify(data)}::text::jsonb) as result`;
    return row.result;
  }
  if (action === "supplyMap") {
    const [row] =
      await client`select bia.supply_map(${actor}::uuid,${JSON.stringify(data)}::text::jsonb) as result`;
    return row.result;
  }
  if (action === "importEvent" || action === "importHistory") {
    const [row] =
      await client`select bia.import_event(${actor}::uuid,${action},${JSON.stringify(data)}::text::jsonb) as result`;
    return row.result;
  }
  if (action === "tasks" || action === "taskUpdate") {
    const [row] =
      await client`select bia.collaboration(${actor}::uuid,${action},${JSON.stringify(data)}::text::jsonb) as result`;
    return row.result;
  }
  if (action === "alerts" || action === "alertUpdate") {
    const [row] =
      await client`select bia.alerts(${actor}::uuid,${action},${JSON.stringify(data)}::text::jsonb) as result`;
    return row.result;
  }
  if (action === "reportStock") {
    const [row] =
      await client`select bia.report_stock(${actor}::uuid,${JSON.stringify(data)}::text::jsonb) as result`;
    return row.result;
  }
  if (action === "dashboardSales") {
    const [row] =
      await client`select bia.dashboard_sales(${actor}::uuid,${JSON.stringify(data)}::text::jsonb) as result`;
    return row.result;
  }
  if (
    action === "inventoryLots" ||
    (action === "inventory" && "compact" in data && data.compact)
  ) {
    const [row] =
      await client`select bia.inventory_view(${actor}::uuid,${JSON.stringify(data)}::text::jsonb) as result`;
    return row.result;
  }
  if (action === "analytics") {
    const [row] =
      await client`select bia.analytics(${actor}::uuid,${JSON.stringify(data)}::text::jsonb) as result`;
    return row.result;
  }
  if (["posRegister", "posHistory", "posCommit"].includes(action)) {
    const [record] =
      await client`select bia.pos(${actor}::uuid,${action},${JSON.stringify(data)}::text::jsonb) as result`;
    return record.result;
  }
  const [row] = [
    "inventory",
    "stockMove",
    "stockHistory",
    "stockCheck",
  ].includes(action)
    ? await client`select bia.inventory(${actor}::uuid,${action},${JSON.stringify(data)}::text::jsonb) as result`
    : catalogOperations.has(action)
      ? await client`select bia.catalog(${actor}::uuid,${action},${JSON.stringify(data)}::text::jsonb) as result`
      : [
            "network",
            "region",
            "settings",
            "location",
            "route",
            "unlink",
          ].includes(action)
        ? await client`select bia.network(${actor}::uuid,${action},${JSON.stringify(data)}::text::jsonb) as result`
        : await client`select bia.account(${actor}::uuid,${action},${JSON.stringify(data)}::text::jsonb) as result`;
  return row.result;
}
