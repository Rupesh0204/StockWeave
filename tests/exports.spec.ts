import { test, expect, type Page } from "@playwright/test";
import { build } from "esbuild";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createRequire } from "node:module";
const zip = createRequire(resolve("apps/web/package.json"))("fflate");
async function mount(page: Page, name: string, body: string) {
  const bundle = await build({
    bundle: true,
    write: false,
    jsx: "automatic",
    loader: { ".css": "empty" },
    define: { "process.env.NODE_ENV": '"production"' },
    stdin: {
      resolveDir: resolve("apps/web"),
      loader: "tsx",
      contents: `
 import {createRoot} from "react-dom/client";
 import Module from "./app/workspace/${name}";
 ${body}
 createRoot(document.getElementById("root")).render(<Module request={request} org="org" company="Demo" warehouse={false} sites={[{id:"A",name:"Main",kind:"outlet"}]} back={()=>{}}/>)
 `,
    },
  });
  await page.setContent(
    '<main class="workspace"><fieldset id="root"></fieldset></main>',
  );
  for (const f of ["globals", "workspace/" + name])
    await page.addStyleTag({
      content:
        "*{box-sizing:border-box}" +
        readFileSync("apps/web/app/" + f + ".css", "utf8"),
    });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
}
async function widths(page: Page) {
  for (const width of [320, 375, 768, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    expect(
      await page.evaluate(() => document.body.scrollWidth),
    ).toBeLessThanOrEqual(width);
  }
}
test("reports export full scoped selection as CSV, Excel and printable pages", async ({
  page,
}) => {
  await mount(
    page,
    "reports",
    `
 async function request(action,payload){
 window.payload=payload;
 return {generated:"2026-01-01T12:00:00Z",title:"Inventory",note:"Stock snapshot",summary:["26 positions"],columns:["Location","SKU","Available"],rows:Array.from({length:26},(_,i)=>["Main & South",i===25?"=bad()":"K-"+i,i])}}
 `,
  );
  await page
    .getByRole("combobox", { name: "Report type" })
    .selectOption("inventory");
  await page.getByRole("combobox", { name: "Location" }).selectOption("A");
  await page.getByText("Generate report").click();
  await expect(page.locator("tbody tr")).toHaveCount(25);
  expect(await page.evaluate("window.payload")).toEqual({
    organizationId: "org",
    locationId: "A",
    type: "inventory",
  });
  await widths(page);
  const get = async (name: string) => {
    const pending = page.waitForEvent("download");
    await page.getByText(name).click();
    return readFileSync(await (await pending).path());
  };
  const csv = (await get("Download CSV")).toString();
  expect(csv).toContain("'=bad()");
  expect(csv.trim().split("\n")).toHaveLength(27);
  const xlsx = zip.unzipSync(await get("Download Excel"));
  const sheet = zip.strFromU8(xlsx["xl/worksheets/sheet1.xml"]);
  expect(sheet).toContain("Main &amp; South");
  expect(sheet).toContain("<v>25</v>");
  expect(sheet).not.toContain("<f>");
  expect(zip.strFromU8(xlsx["xl/worksheets/sheet2.xml"])).toContain(
    "26 positions",
  );
  await page.getByText("Print / Save PDF").click();
  await expect(
    page.frameLocator("iframe[data-report]").locator("tbody tr"),
  ).toHaveCount(26);
  await page.getByText("Next", { exact: true }).click();
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await page.getByRole("combobox", { name: "Location" }).selectOption("");
  await expect(page.getByText("Download Excel")).toHaveCount(0);
});
test("integration preview requires confirmation and resets on edits", async ({
  page,
}) => {
  await mount(
    page,
    "integrations",
    `
 window.posts=[];
 async function request(action,data){
 if(action==="importHistory")return [];
 window.posts.push(data);
 return {status:data.preview?"preview":"posted"}}
 `,
  );
  const input = page.getByLabel("Event JSON");
  await input.fill(
    JSON.stringify({
      source: "warehouse",
      eventId: "1",
      kind: "receipt",
      sku: "K-01",
      batch: "B1",
      expires: null,
      quantity: 10,
    }),
  );
  await page.getByText("Preview import").click();
  await expect(page.getByText("Post verified events")).toBeVisible();
  await widths(page);
  page.once("dialog", (d) => d.dismiss());
  await page.getByText("Post verified events").click();
  expect(await page.evaluate("window.posts.length")).toBe(1);
  page.once("dialog", (d) => d.accept());
  await page.getByText("Post verified events").click();
  await expect(page.locator("summary").last()).toContainText("posted");
  expect(await page.evaluate("window.posts.map(p=>p.preview)")).toEqual([
    true,
    false,
  ]);
  await input.fill("[]");
  await page.getByText("Preview import").click();
  await expect(page.getByRole("alert")).toBeVisible();
});
