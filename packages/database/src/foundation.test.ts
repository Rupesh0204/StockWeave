import { PGlite } from "@electric-sql/pglite";
import { postgis } from "@electric-sql/pglite-postgis";
import { readFileSync } from "node:fs";
import { test, expect } from "vitest";
test("real migration isolates memberships, enforces region ownership and prevents unapproved writes", async () => {
  const db = new PGlite({ extensions: { postgis } });
  try {
    await db.exec(
      "create schema auth; create table auth.users(id uuid primary key)",
    );
    await db.exec(readFileSync("migrations/001_foundation.sql", "utf8"));
    const seed = readFileSync("seed.sql", "utf8");
    await db.exec(seed);
    await db.exec(seed);
    const a = "00000000-0000-4000-8000-000000000001",
      b = "00000000-0000-4000-8000-000000000002";
    await expect(
      db.exec(
        `update bia.locations set region_id='${b}' where organization_id='${a}'`,
      ),
    ).rejects.toThrow(/foreign key/);
    await db.exec(`insert into auth.users values ('${a}');
insert into bia.profiles values ('${a}','Manager');
insert into bia.memberships values ('${a}','${a}',true);
set role bia_runtime`);
    const rows = async () =>
      (await db.query("select organization_id from bia.locations")).rows;
    expect(await rows()).toEqual([]);
    await db.exec(
      `begin; set local bia.actor='${a}'; set local bia.tenant='${a}'`,
    );
    expect(await rows()).toEqual([{ organization_id: a }]);
    await db.exec("commit");
    expect(await rows()).toEqual([]);
    await db.exec(`set bia.actor='${a}'; set bia.tenant='${b}'`);
    expect(await rows()).toEqual([]);
    await expect(db.exec("delete from bia.locations")).rejects.toThrow(
      /permission denied/,
    );
    await db.exec(
      `reset role; update bia.memberships set active=false; set role bia_runtime; set bia.tenant='${a}'`,
    );
    expect(await rows()).toEqual([]);
  } finally {
    await db.close();
  }
}, 60000);
