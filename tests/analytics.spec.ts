import { test, expect } from "@playwright/test";
import { build } from "esbuild";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
test("outlet analytics trace refunds, separate currencies and show closing stock on mobile", async ({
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
import Analytics from "./app/workspace/analytics"
const product={name:"Ivory kurta with embroidered sleeves and decorative collar",sku:"KUR-02",variant:"v",site:"a",currency:"INR",unit:"piece"}
const line={...product,day:"2025-11-01",invoice:5,kind:"sale",direction:"sold",qty:3,total:30000}
const lines=[line,{...line,invoice:6,kind:"return",direction:"returned",qty:1,total:-10000},{...line,variant:"w",sku:"KUR-03",invoice:7,site:"b",total:10000},{...line,currency:"USD",variant:"usd",sku:"USA",invoice:8,total:15000}]
async function request(action,payload){
 const matches=r=>!payload.locationId||r.site===payload.locationId
 return {lines:lines.filter(matches),stock:[{...product,available:4}].filter(matches)}
}
createRoot(document.getElementById("root")).render(<Analytics org="demo" sites={[{id:"a",kind:"outlet",name:"Pune"},{id:"b",kind:"outlet",name:"Jaipur"}]} request={request} back={()=>{}}/>)
`,
    },
  });
  await page.setContent(
    '<main class="workspace"><fieldset id="root"></fieldset></main>',
  );
  for (const f of ["globals", "workspace/network", "workspace/analytics"])
    await page.addStyleTag({
      content:
        "*{box-sizing:border-box}" +
        readFileSync("apps/web/app/" + f + ".css", "utf8"),
    });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const net = page.locator(".networkSummary strong").first();
  await expect(net).toHaveText("₹300.00");
  await page.getByLabel("Currency").selectOption("USD");
  await expect(net).toHaveText("$150.00");
  await page.getByLabel("Currency").selectOption("INR");
  await page.getByLabel("Variant").selectOption("v");
  await expect(net).toHaveText("₹200.00");
  await page.getByLabel("Outlet").selectOption("a");
  await expect(net).toHaveText("₹200.00");
  await page.locator("summary").click();
  await expect(page.getByText("Available 4 piece")).toBeVisible();
  await expect(page.getByText("#6 · return")).toBeVisible();
  for (const width of [320, 375, 768, 900, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
  }
  await page.getByLabel("From").fill("2020-01-01");
  await expect(page.getByRole("alert")).toBeVisible();
});
