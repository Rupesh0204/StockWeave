import { drizzle } from "drizzle-orm/postgres-js";
import { dispatch } from "./index.ts";
// Opt-in native test. Starts its own disposable PostgreSQL cluster, never uses DATABASE_URL.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import assert from "node:assert/strict";
import postgres from "postgres";
import { fixture, move, org, scope, staff } from "./stock-fixture.ts";
const bin = process.env.PG_BIN || "";
const server = createServer();
await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
const addr = server.address();
if (!addr || typeof addr === "string") throw Error();
const port = addr.port;
const root = mkdtempSync(join(tmpdir(), "stockweave-"));
const data = join(root, "testcluster"),
  password = randomBytes(26).toString("hex"),
  pw = join(root, "pw");
function run(tool: string, args: string[]) {
  execFileSync(
    join(bin, tool + (process.platform === "win32" ? ".exe" : "")),
    args,
    { windowsHide: true, stdio: ["ignore", "ignore", "inherit"] },
  );
}
const sql = postgres({
  host: "127.0.0.1",
  database: "postgres",
  username: "tester",
  password,
  port,
  prepare: false,
  max: 5,
  connect_timeout: 4,
});
let running = false;
try {
  writeFileSync(pw, password, { mode: 0o600 });
  run("initdb", [
    "-D",
    data,
    "-U",
    "tester",
    "-A",
    "scram-sha-256",
    "--pwfile=" + pw,
    "--no-locale",
    "-E",
    "UTF8",
  ]);
  server.close();
  run("pg_ctl", [
    "-D",
    data,
    "-l",
    join(root, "pg.log"),
    "-o",
    "-h 127.0.0.1 -p " + port,
    "-w",
    "start",
  ]);
  running = true;
  await sql.unsafe(fixture(false));
  drizzle(sql);
  const task = await dispatch(sql, org, "taskUpdate", {
    ...scope,
    action: "create",
    title: "Check batch",
    due: "2027-01-02",
    assignee: staff,
    note: "",
  });
  const edits = await Promise.allSettled(
    [org, staff].map((actor) =>
      dispatch(sql, actor, "taskUpdate", {
        organizationId: org,
        taskId: task.id,
        revision: 0,
        action: "comment",
        note: "Counted",
      }),
    ),
  );
  assert.equal(edits.filter((e) => e.status === "fulfilled").length, 1);
  assert.equal(
    edits.find((e) => e.status === "rejected")?.reason.code,
    "P1901",
  );
  const board = await dispatch(sql, staff, "tasks", scope);
  assert.equal(board.items[0].history.length, 2);
  console.log(
    "Concurrent task edits preserved one update and rejected the stale revision.",
  );

  for (const action of ["workspace", "catalog"]) {
    const result = await dispatch(sql, org, action, scope);
    assert.ok(result && typeof result === "object");
  }
  await dispatch(sql, org, "region", { ...scope, name: "North" });
  const apply = (input: object) => dispatch(sql, org, "stockMove", input);
  const opening = move("opening", 1, { batch: "X" });
  const repeated = await Promise.all([apply(opening), apply(opening)]);
  assert.deepEqual(repeated[0], repeated[1]);
  const read = () => dispatch(sql, org, "inventory", scope);
  const lotId = (await read()).lots[0].id;
  const results = await Promise.allSettled([
    apply(move("issue", 1, { lotId })),
    apply(move("issue", 1, { lotId })),
  ]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(
    results.find((r) => r.status === "rejected")?.reason.code,
    "P6007",
  );
  assert.equal((await read()).lots[0].available, 0);
  assert.equal(
    (await sql`select count(*)::int as total from bia.stock_events`)[0].total,
    2,
  );
  console.log(
    "Concurrent duplicate receipt posted once. One final-unit issue succeeded and one was rejected.",
  );

  await apply(move("receipt", 2, { batch: "X" }));
  const checkout = (requestId = crypto.randomUUID()) =>
    dispatch(sql, org, "posCommit", {
      ...scope,
      requestId,
      kind: "sale",
      items: [{ id: org, quantity: 1, price: 499, currency: "INR" }],
      taxBps: 0,
      discountBps: 0,
      confirmed: true,
      payment: "cash",
    });
  const key = crypto.randomUUID();
  const copies = await Promise.all([checkout(key), checkout(key)]);
  assert.equal(copies[0].id, copies[1].id);
  const competition = await Promise.allSettled([checkout(), checkout()]);
  assert.equal(competition.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(
    competition.find((r) => r.status === "rejected")?.reason.code,
    "P6007",
  );
  assert.equal((await read()).lots[0].available, 0);
  assert.equal(
    (await sql`select count(*)::int as n from bia.pos_receipts`)[0].n,
    2,
  );
  console.log(
    "Duplicate checkout created one bill. Concurrent final-unit sales created one more.",
  );
  const workers = await Promise.all([
    sql`select bia.check_stock_jobs() as n`,
    sql`select bia.check_stock_jobs() as n`,
  ]);
  assert.equal(workers[0][0].n + workers[1][0].n, 1);
  const inbox = await dispatch(sql, org, "alerts", { organizationId: org });
  assert.equal(inbox.active, 1);
  assert.equal(inbox.items[0].cause, "stockout");
  console.log("Two workers processed one stockout from the final sale.");
  await sql`update bia.memberships set staff_role='branch_manager',location_id=${staff} where user_id=${staff}`;
  await sql`insert into bia.supply_links values(${org},${org},${staff},8)`;
  await apply(move("receipt", 1, { batch: "X" }));
  const request = () =>
    dispatch(sql, staff, "transferUpdate", {
      organizationId: org,
      action: "request",
      requestId: crypto.randomUUID(),
      sourceId: org,
      destinationId: staff,
      variantId: org,
      quantity: 1,
      note: "",
    });
  const orders = await Promise.all([request(), request()]);
  const reserve = await Promise.allSettled(
    orders.map((o) =>
      dispatch(sql, org, "transferUpdate", {
        organizationId: org,
        action: "approve",
        transferId: o.id,
        requestId: crypto.randomUUID(),
        revision: 1,
        note: "",
      }),
    ),
  );
  assert.equal(reserve.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(
    reserve.find((r) => r.status === "rejected")?.reason.code,
    "P6007",
  );
  assert.equal((await read()).lots[0].reserved, 1);
  console.log(
    "Only one of two simultaneous approvals reserved the final unit.",
  );
  const sourceLot = (await read()).lots[0];
  await Promise.all([
    dispatch(sql, org, "qualityUpdate", {
      ...scope,
      lotId: sourceLot.id,
      revision: sourceLot.revision,
      action: "recall",
      requestId: crypto.randomUUID(),
      note: "Concurrent receipt check",
    }),
    apply(move("receipt", 2, { locationId: staff, batch: "X" })),
  ]);
  const quality = await dispatch(sql, org, "quality", { organizationId: org });
  assert.equal(quality.lots.length, 2);
  assert.ok(
    quality.lots.every(
      (l: { recall: string; available: number }) =>
        l.recall && l.available === 0,
    ),
  );
  assert.equal(
    quality.lots.find((l: { site: string }) => l.site === staff).quarantine,
    2,
  );
  console.log(
    "Concurrent recall and first receipt at another site left no sellable recalled units.",
  );
  const external = {
    ...scope,
    locationId: staff,
    preview: false,
    event: {
      kind: "receipt",
      source: "erp",
      eventId: "R1",
      batch: "UNIQUE",
      quantity: 4,
      sku: "SW-01",
      expires: null,
    },
  };
  const imports = await Promise.all(
    [staff, org].map((actor) => dispatch(sql, actor, "importEvent", external)),
  );
  assert.deepEqual(imports.map((r) => r.status).sort(), [
    "duplicate",
    "posted",
  ]);
  const exported = await dispatch(sql, staff, "reportStock", {
    organizationId: org,
  });
  assert.equal(exported.positions.length, 1);
  assert.equal(exported.positions[0].available, 4);
  console.log(
    "Concurrent imports posted once and matched scoped inventory export.",
  );
} finally {
  if (server.listening) server.close();
  await sql.end();
  if (running) run("pg_ctl", ["-D", data, "-m", "fast", "-w", "stop"]);
  rmSync(root, { recursive: true, force: true });
}
