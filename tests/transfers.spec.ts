import { test, expect } from "@playwright/test";
import { build } from "esbuild";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
test("transfer draft and mobile partial receipt require a discrepancy note", async ({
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
import Transfers from "./app/workspace/transfers"
const route={sourceId:"a",destinationId:"b",source:"Surat warehouse",destination:"Jaipur city branch",hours:6}
const item={id:"v",sku:"KUR-1",name:"Blue kurta",unit:"piece"}
const lot={id:"batch",batch:"A",quantity:5,accepted:0,held:0,disputed:0}
const order={...route,...item,id:"transfer",state:"shipped",quantity:5,revision:3,receive:true,created:"2026-12-01",history:[],lots:[lot]}
window.commands=[]
async function request(action,payload){
 if(action==="transfers")return {routes:[route],items:[item],orders:[structuredClone(order)]}
 window.commands.push(payload)
 if(payload.action==="receive"){order.revision++;order.state="partial";Object.assign(lot,payload)}
 return {id:"transfer"}
}
createRoot(document.getElementById("root")).render(<Transfers org="demo" draft={{sourceId:"a",destinationId:"b",variantId:"v",quantity:5}} request={request} back={()=>{}}/>)
`,
    },
  });
  await page.route("**/transfer-fixture", (route) =>
    route.fulfill({ contentType: "text/html", body: "<html></html>" }),
  );
  await page.goto("/transfer-fixture");
  await page.setContent(
    '<main class="workspace"><fieldset id="root"></fieldset></main>',
  );
  for (const f of ["globals", "workspace/transfers"])
    await page.addStyleTag({
      content:
        "*{box-sizing:border-box}" +
        readFileSync("apps/web/app/" + f + ".css", "utf8"),
    });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  page.on("dialog", (d) => d.accept());
  await expect(page.getByLabel(/Quantity/)).toHaveValue("5");
  for (const width of [1280, 768, 375, 320]) {
    await page.setViewportSize({ width, height: 800 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
  }
  await page.getByText("Submit request").click();
  await expect(page.getByRole("status")).toContainText("request");
  await page.getByLabel("Accept").fill("2");
  await page.getByLabel("Quarantine").fill("1");
  await page.getByLabel("Still disputed").fill("2");
  await page.getByText("Record delivery").click();
  await expect(page.getByRole("alert")).toContainText("note");
  await page.getByLabel("Receipt note").fill("One torn, two missing");
  await page.getByText("Record delivery").click();
  await expect(page.getByText(/Outstanding 2 · Disputed 2/)).toBeVisible();
  expect(await page.evaluate("window.commands.length")).toBe(2);
});
