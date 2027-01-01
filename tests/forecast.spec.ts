import { test, expect } from "@playwright/test";
import { build } from "esbuild";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
test("sparse outlet history, simulator holdout and responsive forecast chart", async ({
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
import Forecast from "./app/workspace/forecast"
async function request(action,payload){
 if(action==="forecastOptions")return {locations:[{id:"a",name:"Jaipur"}],variants:[{id:"b",sku:"K-02",name:"Wedding kurta",unit:"piece"}]}
 window.submitted=payload
 if(action==="forecast")return {days:5,positive:2,model:"insufficient"}
 return {days:337,positive:56,through:"2025-12-03",peak:6,model:"ridge",version:"weekly-ridge-v1",horizon:payload.horizon,
 evaluation:{windows:6,holdoutStart:"2025-11-06",mae:2,wape:.21,coverage:.036,baselineMAE:3,ridgeMAE:2},
 points:Array.from({length:payload.horizon},(_,i)=>({day:new Date(Date.UTC(2025,11,i+4)).toISOString().slice(0,10),units:10,low:5,high:15}))}
}
createRoot(document.getElementById("root")).render(<Forecast org="demo" request={request} back={()=>{}}/>)
`,
    },
  });
  await page.setContent(
    '<main class="workspace"><fieldset id="root"></fieldset></main>',
  );
  for (const f of ["globals", "workspace/network", "workspace/forecast"])
    await page.addStyleTag({
      content:
        "*{box-sizing:border-box}" +
        readFileSync("apps/web/app/" + f + ".css", "utf8"),
    });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const run = () => page.getByRole("button", { name: "Run forecast" }).click();
  await run();
  await expect(page.getByText("More sales history needed")).toBeVisible();
  expect(await page.evaluate("window.submitted")).toEqual({
    organizationId: "demo",
    locationId: "a",
    variantId: "b",
    horizon: 7,
  });
  await page.getByRole("button", { name: "Simulator" }).click();
  await page.getByLabel("Horizon").selectOption("28");
  await run();
  expect(await page.evaluate("window.submitted.values.length")).toBe(337);
  await expect(page.locator(".forecastDay")).toHaveCount(28);
  await expect(page.getByRole("alert")).toContainText("1 of 28");
  await expect(page.locator(".actual")).toHaveCount(28);
  for (const width of [1280, 800, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
  }
  await page.getByLabel("Outlet").selectOption("Chikhli");
  await expect(page.locator(".forecastDay")).toHaveCount(0);
});
