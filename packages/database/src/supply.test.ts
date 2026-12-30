import { PGlite } from "@electric-sql/pglite";
import { postgis } from "@electric-sql/pglite-postgis";
import { test, expect } from "vitest";
import { fixture, org, staff, other, move } from "./stock-fixture.ts";
test("supply map scopes routes, preserves minimums and checks local dates through arrival", async () => {
  const db = new PGlite({ extensions: { postgis } });
  try {
    await db.exec(
      fixture() +
        `
 update bia.locations set coordinates=extensions.st_setsrid(extensions.st_makepoint(case when id='${org}' then 72 else 73 end,0),4326),
 working_days=array[1,2,3,4,5,6,7]::smallint[],dispatch_cutoff='00:01',opens='00:00' where kind='outlet';
 update bia.locations set capacity=12 where id='${staff}';
 insert into bia.supply_links values ('${org}','${org}','${staff}',72);
 set role bia_runtime;`,
    );
    type Site = {
      id: string;
      km: number | null;
      available: number;
      surplus: number;
      departure: string;
      arrival: string;
    };
    async function map(data: object = {}, actor = org) {
      return (
        await db.query<{
          r: {
            destination: string;
            variant: string;
            locations: Site[];
            room: number;
          };
        }>("select bia.supply_map($1,$2) r", [
          actor,
          JSON.stringify({ organizationId: org, ...data }),
        ])
      ).rows[0].r;
    }
    const post = (data: object) =>
      db.query("select bia.inventory($1,'stockMove',$2)", [
        org,
        JSON.stringify(data),
      ]);
    await post(move("opening", 8, { batch: "ok" }));
    await post(move("minimum", 3));
    await post(move("opening", 4, { batch: "inbound", locationId: staff }));
    await post(move("incoming", 2, { batch: "delivery", locationId: staff }));
    const soon = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    await post(move("opening", 5, { batch: "short", expires: soon }));
    const result = await map();
    expect(result.destination).toBe(staff);
    expect(result.variant).toBe(org);
    expect(result.room).toBe(6);
    expect(result.locations).toHaveLength(2);
    const src = result.locations.find((l) => l.id === org)!;
    expect(src.km).toBeCloseTo(111.32, 1);
    expect(src.available).toBe(13);
    expect(src.surplus).toBe(5);
    const recommend = (actor: string) =>
      db.query<{ r: { routes: unknown[] } }>(
        "select bia.replenishment($1,$2) r",
        [
          actor,
          JSON.stringify({
            organizationId: org,
            destinationId: staff,
            variantId: org,
          }),
        ],
      );
    expect((await recommend(org)).rows[0].r).toMatchObject({
      room: 6,
      routes: [{ id: org, reserve: 3, lots: [{ qty: 8, blocked: false }] }],
    });
    await expect(recommend(other)).rejects.toMatchObject({ code: "42501" });
    expect(Date.parse(src.arrival) - Date.parse(src.departure)).toBe(
      72 * 3600000,
    );
    expect(
      (await map({ destinationId: org })).locations.every((l) => !l.surplus),
    ).toBe(true);
    await expect(map({ destinationId: other })).rejects.toThrow();
    await expect(map({ variantId: other })).rejects.toThrow();
    await expect(map({}, other)).rejects.toThrow();
    await expect(map({ organizationId: other })).rejects.toThrow();
    await db.exec(
      `reset role;update bia.memberships set staff_role='branch_manager' where user_id='${staff}';update bia.locations set coordinates=null,status='paused' where id='${org}';set role bia_runtime`,
    );
    expect((await map({}, staff)).locations).toHaveLength(1);
    await expect(map({ destinationId: staff }, staff)).rejects.toThrow();
    expect((await map()).locations.find((l) => l.id === org)).toMatchObject({
      km: null,
      surplus: 0,
      arrival: null,
    });
  } finally {
    await db.close();
  }
}, 60000);
