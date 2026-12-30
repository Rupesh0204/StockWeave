import { test, expect } from "@playwright/test";
import { build } from "esbuild";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
test("alerts on mobile support read status, team actions and recovery history", async ({
  page,
}) => {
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
import {createRoot} from "react-dom/client"
import Alerts from "./app/workspace/alerts"
const a={id:"id",cause:"low",state:"open",quantity:2,minimum:3,name:"Embroidered silk wedding kurta",location:"Jaipur Central",sku:"IVORY-REGULAR-LARGE",unit:"piece",severity:"Medium",opened_at:"2025-09-09",checked_at:"2025-09-10"}
async function request(action,data){
 if(action==="alertUpdate"){
 a.read_at="2025-09-10"
 if(data.action==="acknowledge")a.state="acknowledged"
 if(data.action==="mitigate")a.state="mitigating"
 return {ok:true}
 }
 const items=data.filter==="resolved"?[{...a,state:"resolved"}]:data.filter==="unread"&&a.read_at?[]:[{...a}]
 return {items,canManage:true,total:items.length,active:1,unread:a.read_at?0:1,delayed:0}
}
createRoot(document.getElementById("root")).render(<Alerts org="demo" open task={link=>window.link=link} toggle={()=>{}} request={request}/>)
`,
    },
  });
  await page.setContent('<main class="workspace" id="root"></main>');
  for (const f of ["globals", "workspace/alerts"])
    await page.addStyleTag({
      content:
        "*{box-sizing:border-box}" +
        readFileSync("apps/web/app/" + f + ".css", "utf8"),
    });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  await expect(page.getByText("Low stock · Jaipur Central")).toBeVisible();
  for (const width of [320, 375, 768, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
  }
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await click("Team task");
  expect(await page.evaluate("window.link")).toEqual({
    alertId: "id",
    title: "Low stock · IVORY-REGULAR-LARGE",
  });
  await click("Mark as read");
  await expect(page.getByRole("status")).toContainText("0 unread");
  await click("Acknowledge");
  await click("Start mitigation");
  await expect(page.getByText(/Medium · mitigating/)).toBeVisible();
  await click("Unread");
  await expect(page.getByText(/No unread alerts/)).toBeVisible();
  await click("Resolved");
  await expect(page.getByText("✓ Resolved")).toBeVisible();
});
