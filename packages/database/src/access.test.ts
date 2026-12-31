import { PGlite } from "@electric-sql/pglite";
import { postgis } from "@electric-sql/pglite-postgis";
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
test("verified invitations, scoped membership, revocation and audit", async () => {
  const db = new PGlite({ extensions: { postgis } });
  try {
    const a = "00000000-0000-4000-8000-000000000001",
      b = "00000000-0000-4000-8000-000000000002",
      c = "00000000-0000-4000-8000-000000000003";
    await db.exec(`create schema auth; create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
alter table auth.users add column last_sign_in_at timestamptz default now(); insert into auth.users(id,email,email_confirmed_at) values ('${a}','owner@example.org',now()),('${b}','staff@example.org',now()),('${c}','other@example.org',now())`);
    for (const f of [
      "migrations/001_foundation.sql",
      "migrations/002_access.sql",
      "migrations/003_network.sql",
      "migrations/020_profiles.sql",
      "seed.sql",
    ])
      await db.exec(readFileSync(f, "utf8"));
    await db.exec(`insert into bia.profiles values ('${a}','Owner');
insert into bia.memberships(organization_id,user_id,staff_role) values ('${a}','${a}','owner');
insert into bia.locations(organization_id,region_id,name,kind) values('${a}','${a}','Other','outlet');set role bia_runtime`);
    async function call(user: string, op: string, payload: object = {}) {
      const query = await db.query<{
        result: {
          invitations: { id: string }[];
          locations: object[];
          members?: object[];
          history: object[];
        };
      }>("select bia.account($1,$2,$3) result", [
        user,
        op,
        JSON.stringify(payload),
      ]);
      return query.rows[0].result;
    }
    const org = { organizationId: a };
    await call(a, "invite", {
      ...org,
      email: "staff@example.org",
      role: "cashier",
      locationId: a,
    });
    const invite = {
      invitationId: (await call(b, "overview")).invitations[0].id,
    };
    await expect(call(c, "accept", invite)).rejects.toThrow();
    await call(b, "accept", invite);
    await expect(call(b, "accept", invite)).rejects.toThrow();
    const data = await call(b, "workspace", org);
    expect(data.locations).toHaveLength(1);
    expect(data.members).toBeUndefined();
    await expect(call(b, "workspace", { organizationId: b })).rejects.toThrow();
    await expect(
      call(b, "assign", { ...org, userId: b, role: "admin" }),
    ).rejects.toThrow();
    await db.exec(`set bia.actor='${b}'; set bia.tenant='${a}'`);
    expect((await db.query("select * from bia.locations")).rows).toHaveLength(
      1,
    );
    await call(a, "disable", { ...org, userId: b });
    await expect(call(b, "workspace", org)).rejects.toThrow();
    expect((await db.query("select * from bia.locations")).rows).toHaveLength(
      0,
    );
    await call(a, "enable", { ...org, userId: b });
    await call(a, "assign", {
      ...org,
      userId: b,
      role: "regional_manager",
      regionId: a,
    });
    expect((await call(b, "workspace", org)).locations).toHaveLength(2);
    expect((await call(a, "workspace", org)).history.length).toBeGreaterThan(3);
    const profile = {
      ...org,
      name: "Taylor",
      phone: "+12025550123",
      jobTitle: "Supervisor",
      department: "Operations",
      availability: "48",
    };
    await call(b, "profile", profile);
    expect(await call(b, "overview")).toMatchObject({ phone: profile.phone });
    expect(await call(b, "workspace", org)).toMatchObject({
      jobTitle: profile.jobTitle,
      awayUntil: expect.any(String),
      locations: expect.arrayContaining([
        expect.objectContaining({ status: "operating" }),
      ]),
    });
    const directory = (await call(a, "workspace", org)).members!;
    expect(directory).toContainEqual(
      expect.objectContaining({
        id: b,
        department: "Operations",
        awayUntil: expect.any(String),
      }),
    );
    expect(JSON.stringify(directory)).not.toContain(profile.phone);
    await expect(call(c, "profile", profile)).rejects.toThrow();
    await expect(
      call(b, "profile", { ...profile, phone: "abc" }),
    ).rejects.toThrow();
    await call(b, "profile", {
      ...profile,
      availability: "available",
      phone: "",
    });
    expect(await call(b, "workspace", org)).toMatchObject({ awayUntil: null });
    expect(await call(b, "overview")).toMatchObject({ phone: null });
    await call(c, "create", { name: "Third" });
  } finally {
    await db.close();
  }
}, 60000);
