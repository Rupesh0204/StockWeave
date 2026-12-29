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
    async account(actor: string, action: string, data: object) {
      const [row] = catalogOperations.has(action)
        ? await client`select bia.catalog(${actor}::uuid,${action},${JSON.stringify(data)}::jsonb) as result`
        : [
              "network",
              "region",
              "settings",
              "location",
              "route",
              "unlink",
            ].includes(action)
          ? await client`select bia.network(${actor}::uuid,${action},${JSON.stringify(data)}::jsonb) as result`
          : await client`select bia.account(${actor}::uuid,${action},${JSON.stringify(data)}::jsonb) as result`;
      return row.result;
    },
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
