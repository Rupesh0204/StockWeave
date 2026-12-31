import { PGlite } from "@electric-sql/pglite";
import { postgis } from "@electric-sql/pglite-postgis";
import { test, expect } from "vitest";
import { readFileSync } from "node:fs";
test("organization network enforces tenant and administrator scope", async () => {
  const db = new PGlite({ extensions: { postgis } });
  try {
    await db.exec(
      "create schema auth; create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,last_sign_in_at timestamptz)",
    );
    for (const file of [
      "migrations/001_foundation.sql",
      "migrations/002_access.sql",
      "migrations/003_network.sql",
      "migrations/020_profiles.sql",
      "seed.sql",
    ])
      await db.exec(readFileSync(file, "utf8"));
    const a = "00000000-0000-4000-8000-000000000001",
      b = "00000000-0000-4000-8000-000000000002";
    await db.exec(`insert into auth.users(id) values ('${a}'),('${b}');
 insert into bia.profiles values ('${a}','Owner'),('${b}','Employee');
 insert into bia.memberships(organization_id,user_id,staff_role) values ('${a}','${a}','owner'),('${a}','${b}','analyst');set role bia_runtime`);
    async function call(action: string, payload: object = {}, actor = a) {
      const rows = await db.query<{
        result: {
          id: string;
          locations: { id: string; latitude: number; status: string }[];
          links: { hours: number }[];
        };
      }>("select bia.network($1,$2,$3) result", [
        actor,
        action,
        JSON.stringify({ organizationId: a, ...payload }),
      ]);
      return rows.rows[0].result;
    }
    await expect(call("network", {}, b)).rejects.toThrow();
    await expect(call("network", { organizationId: b })).rejects.toThrow();
    await call("settings", {
      name: "Aster",
      timezone: "Asia/Kolkata",
      currency: "INR",
    });
    const region = await call("region", { name: "West" });
    await call("region", { name: "Western", id: region.id });
    const site = {
      regionId: region.id,
      name: "Surat",
      kind: "warehouse",
      status: "operating",
      capacity: 200,
      address: "India",
      timezone: "Asia/Kolkata",
      latitude: 21.17,
      longitude: 72.83,
      opens: "08:00",
      closes: "18:00",
      cutoff: "16:00",
      days: [1, 2, 4],
    };
    const source = await call("location", site);
    await expect(call("location", { ...site, regionId: b })).rejects.toThrow();
    await expect(
      call("location", { ...site, cutoff: "19:00" }),
    ).rejects.toThrow();
    const link = { sourceId: source.id, destinationId: a, hours: 3 };
    await expect(
      call("route", { ...link, destinationId: b }),
    ).rejects.toThrow();
    await expect(
      call("route", { ...link, destinationId: source.id }),
    ).rejects.toThrow();
    await call("route", link);
    await call("route", { ...link, hours: 4 });
    await call("location", { ...site, id: source.id, status: "paused" });
    const network = await call("network");
    expect(network.links[0].hours).toBe(4);
    expect(network.locations.find((l) => l.id === source.id)).toMatchObject({
      latitude: 21.17,
      status: "paused",
    });
    await call("location", { ...site, id: source.id, status: "maintenance" });
    expect(
      (await call("network")).locations.find((l) => l.id === source.id)?.status,
    ).toBe("maintenance");
    await call("unlink", link);
    expect((await call("network")).links).toHaveLength(0);
  } finally {
    await db.close();
  }
}, 60000);
