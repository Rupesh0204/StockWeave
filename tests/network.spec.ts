import { test, expect } from "@playwright/test";
import { build } from "esbuild";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
test("admin builds a regional supply network with isolated fixtures", async ({
  page,
}) => {
  const bundle = await build({
    bundle: true,
    loader: { ".css": "empty" },
    write: false,
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
    stdin: {
      resolveDir: resolve("apps/web"),
      loader: "tsx",
      contents: `
 import {createRoot} from "react-dom/client"
 import Network from "./app/workspace/network"
 const db={settings:{name:"Aster",timezone:"Asia/Kolkata",currency:"INR"},regions:[],locations:[],links:[]}
 async function request(action,data){
 if(action==="region")db.regions.push({...data,id:"west"})
 if(action==="location")db.locations.push({...data,id:data.kind})
 if(action==="route")db.links.push(data)
 return structuredClone(db)
 }
 createRoot(document.getElementById("root")).render(<Network request={request} org="demo" team={()=>{}} refresh={()=>{}}/>)
 `,
    },
  });
  await page.setContent('<main class="workspace" id="root"></main>');
  for (const path of [
    "globals.css",
    "workspace/network.css",
    "workspace/profile.css",
  ])
    await page.addStyleTag({
      content:
        "*{box-sizing:border-box}" +
        readFileSync("apps/web/app/" + path, "utf8"),
    });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click({ timeout: 4000 });
  await click("Set up regions");
  await page.locator("[name=name]").fill("Gujarat");
  await click("Add region");
  await click("Locations");
  for (const kind of ["warehouse", "outlet"]) {
    await click("+ Add location");
    await page
      .getByLabel("Location name")
      .fill(kind === "warehouse" ? "Surat" : "Ahmedabad");
    await page.locator("[name=kind]").selectOption(kind);
    await click("Save location");
  }
  await click("Supply routes");
  await page.locator("[name=sourceId]").selectOption("warehouse");
  await page.locator("[name=destinationId]").selectOption("outlet");
  await page.locator("[name=hours]").fill("6");
  await click("Save route");
  await expect(page.getByText("Surat → Ahmedabad")).toBeVisible();
  await expect(page.getByText("6 h · Available")).toBeVisible();
  await page.setViewportSize({ width: 370, height: 780 });
  await click("Locations");
  await expect(page.getByText("Ahmedabad", { exact: true })).toBeVisible();
  expect(
    await page.evaluate(() => document.body.scrollWidth),
  ).toBeLessThanOrEqual(370);
});
