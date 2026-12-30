import { PGlite } from "@electric-sql/pglite";
import { test, expect } from "vitest";
import { fixture, org, staff, other } from "./stock-fixture.ts";
test("tasks enforce location, assignment, escalation, review and stale revision checks", async () => {
  const db = new PGlite();
  try {
    await db.exec(
      fixture(false) +
        `
 insert into bia.stock_minimums values('${org}','${org}','${org}',5);
 insert into bia.stock_alerts(organization_id,id,location_id,variant_id,cause,quantity,minimum)
 values('${org}','${org}','${org}','${org}','low',2,5);
 set role bia_runtime;`,
    );
    const call = async (actor: string, data: object = {}, op = "tasks") =>
      (
        await db.query<{
          r: {
            id: string;
            total: number;
            items: { history: unknown[]; state: string; alert: string }[];
            escalated: number;
            overdue: number;
          };
        }>("select bia.collaboration($1,$2,$3) r", [
          actor,
          op,
          JSON.stringify({ organizationId: org, ...data }),
        ])
      ).rows[0].r;
    const create = {
      action: "create",
      locationId: org,
      assignee: staff,
      alertId: org,
      title: "Count shirts",
      due: "2020-01-01",
      note: "Check bins",
    };
    const deny = { code: "42501" };
    await expect(call(other)).rejects.toMatchObject(deny);
    await expect(
      call(staff, { ...create, assignee: org }, "taskUpdate"),
    ).rejects.toMatchObject(deny);
    await expect(
      call(org, { ...create, locationId: staff }, "taskUpdate"),
    ).rejects.toMatchObject(deny);
    await expect(
      call(
        org,
        { ...create, alertId: undefined, locationId: staff },
        "taskUpdate",
      ),
    ).rejects.toMatchObject(deny);
    await call(
      org,
      { ...create, alertId: undefined, locationId: staff, assignee: org },
      "taskUpdate",
    );
    const taskId = (await call(org, create, "taskUpdate")).id;
    await expect(call(org, create, "taskUpdate")).rejects.toMatchObject({
      code: "23505",
    });
    expect((await call(org)).total).toBe(2);
    expect(await call(staff, { filter: "mine" })).toMatchObject({
      total: 1,
      overdue: 1,
    });
    const change = (
      actor: string,
      revision: number,
      action: string,
      extra: object = {},
    ) =>
      call(
        actor,
        { taskId, action, revision, note: "checked", ...extra },
        "taskUpdate",
      );
    await change(staff, 0, "start");
    await expect(change(org, 0, "comment")).rejects.toMatchObject({
      code: "P1901",
    });
    await change(staff, 1, "escalate");
    expect((await call(org, { filter: "escalated" })).total).toBe(1);
    await change(staff, 2, "submit");
    await expect(change(org, 3, "close")).rejects.toMatchObject(deny);
    await change(org, 3, "acknowledge");
    await expect(change(staff, 4, "close")).rejects.toMatchObject(deny);
    await change(org, 4, "return");
    await change(org, 5, "comment");
    await change(staff, 6, "submit");
    await change(org, 7, "close");
    const [done] = (await call(staff, { filter: "closed" })).items;
    expect(done.history).toHaveLength(9);
    expect(done.alert).toBe("open");
    await expect(change(org, 8, "comment")).rejects.toMatchObject(deny);
    await db.exec(
      `reset role;update bia.memberships set active=false where user_id='${staff}';set role bia_runtime;`,
    );
    await expect(call(staff)).rejects.toMatchObject(deny);
    await expect(call(org, create, "taskUpdate")).rejects.toMatchObject(deny);
  } finally {
    await db.close();
  }
}, 30000);
