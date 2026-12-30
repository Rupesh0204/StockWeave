import { test, expect } from "@playwright/test";
import { build } from "esbuild";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
test("regional demand evidence, mobile layout and isolated replay", async ({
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
import Signals from "./app/workspace/signals"
const evidence=Array.from({length:7},(_,i)=>({day:"2025-07-0"+(i+1),direction:"surge",expected:5,sold:10,change:100,stocked:true,samples:8}))
const result={matches:4,direction:"surge",pattern:"sustained",evidence}
const base={variant_id:"v",name:"Blue kurta",region:"West",sku:"KUR-01",peers:2,unit:"piece",business_day:"2025-07-07",yesterday:"2025-07-07",result}
async function request(action,input){
 if(action==="signals")return {pending:0,items:["Pune","Mumbai"].map(location=>({...base,location,location_id:location}))}
 window.replay={action,input}
 return result
}
createRoot(document.getElementById("root")).render(<Signals org="demo" request={request} back={()=>{}}/>)
`,
    },
  });
  await page.setContent(
    '<main class="workspace"><fieldset id="root"></fieldset></main>',
  );
  for (const f of ["globals", "workspace/network", "workspace/signals"])
    await page.addStyleTag({
      content:
        "*{box-sizing:border-box}" +
        readFileSync("apps/web/app/" + f + ".css", "utf8"),
    });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  await page.getByLabel("Show").selectOption("Regional");
  await expect(page.getByText(/Regional pattern · 2/)).toHaveCount(2);
  await page.getByRole("searchbox").fill("Mumbai");
  await expect(page.getByText("Sustained", { exact: true })).toHaveCount(1);
  await page.getByText("Seven days of evidence").click();
  await expect(page.locator(".signalDay")).toHaveCount(7);
  for (const width of [1280, 760, 375, 320]) {
    await page.setViewportSize({ width, height: 800 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
  }
  await page.getByRole("button", { name: "Simulator" }).click();
  await page.getByRole("button", { name: "Detect changes" }).click();
  await expect(page.getByText("Sustained", { exact: true })).toBeVisible();
  expect(await page.evaluate("window.replay.action")).toBe("signalDemo");
  expect(await page.evaluate("window.replay.input.series.days.length")).toBe(
    63,
  );
  expect(
    await page.evaluate("Object.keys(window.replay.input.series.days[62])"),
  ).toEqual(["sold", "stocked", "trading"]);
});
