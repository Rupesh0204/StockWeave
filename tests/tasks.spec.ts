import { test, expect } from "@playwright/test";
import { build } from "esbuild";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
test("alert task creation, assignment, escalation and mobile discussion", async ({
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
import Tasks from "./app/workspace/tasks"
const items=[]
const locations=[{id:"A",name:"Jaipur Central",people:[{id:"1",name:"Asha",role:"owner"},{id:"2",name:"Team member",role:"inventory_staff"}]}]
async function request(action,data){
 if(action==="tasks")return structuredClone({site:"A",locations,manager:true,write:true,me:"1",items,total:items.length,active:items.length,escalated:items[0]?.escalated?1:0,overdue:0,review:0})
 window.payload=data
 if(data.action==="create")items.push({...data,id:"task",state:"open",location:"Jaipur Central",assignedName:"Team member",alert:"open",sku:"K-01",revision:0,history:[]})
 else {items[0].revision++;items[0].escalated=true}
 items[0].history.push({actor:"Asha",action:data.action,note:data.note,at:"2026-01-01"})
 return {}
}
createRoot(document.getElementById("root")).render(<Tasks org="org" link={{alertId:"alert",title:"Low stock · K-01"}} back={()=>{}} request={request}/>)
`,
    },
  });
  await page.setContent('<main class="workspace" id="root"></main>');
  for (const f of ["globals", "workspace/tasks"])
    await page.addStyleTag({
      content:
        "*{box-sizing:border-box}" +
        readFileSync("apps/web/app/" + f + ".css", "utf8"),
    });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });

  await expect(page.getByLabel("Task title")).toHaveValue("Low stock · K-01");
  await page.getByRole("combobox", { name: "Assign to" }).selectOption("2");
  await page.getByLabel("Due date").fill("2027-02-01");
  await page.getByLabel("Instructions").fill("Check the stockroom");
  const widths = async () => {
    for (const width of [320, 375, 768, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
    }
  };
  await widths();
  await page.getByText("Create task").click();
  await page.locator("summary").click();
  expect(await page.evaluate("window.payload")).toMatchObject({
    alertId: "alert",
    locationId: "A",
    assignee: "2",
    note: "Check the stockroom",
  });
  await page.getByRole("combobox", { name: "Action" }).selectOption("escalate");
  await page
    .getByLabel("Update", { exact: true })
    .fill("Need help with shipment");
  await page.getByRole("button", { name: "Escalate to management" }).click();
  await expect(page.locator(".taskWarning")).toHaveText("Escalated");
  expect(await page.evaluate("window.payload")).toMatchObject({
    action: "escalate",
    taskId: "task",
    revision: 0,
  });
  await widths();
});
