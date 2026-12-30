import { test, expect } from "@playwright/test";
import { build } from "esbuild";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
test("mobile batch tracing, recall confirmation and quarantine after closure", async ({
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
import Quality from "./app/workspace/quality"
const base={id:"a",site:"s",location:"Surat",sku:"KUR-01",variant:"v",batch:"A",name:"Ivory kurta",unit:"piece",revision:1,available:5,quarantine:0,expired:0,damaged:0,reserved:0,transit:0,sold:2,days:5,expires:"2026-12-31",passed:3,failed:1}
const lots=[base,{...base,id:"b",site:"d",location:"Jaipur"},{...base,batch:"B",id:"c"}]
async function request(action,data){
 if(action==="quality")return {admin:true,writer:true,reviews:[],history:[],lots:structuredClone(lots)}
 for(const l of lots.filter(v=>v.batch==="A")){
 l.available=0;l.quarantine=5;l.recall=data.action==="recall"?"active":null;l.reason=data.note;l.revision++
 }
}
createRoot(document.getElementById("root")).render(<Quality org="demo" request={request} back={()=>{}}/>)
`,
    },
  });
  await page.route("**/quality-fixture", (route) =>
    route.fulfill({ contentType: "text/html", body: "<html></html>" }),
  );
  await page.goto("/quality-fixture");
  await page.setContent(
    '<main class="workspace"><fieldset id="root"></fieldset></main>',
  );
  for (const f of ["globals", "workspace/network", "workspace/quality"])
    await page.addStyleTag({
      content:
        "*{box-sizing:border-box}" +
        readFileSync("apps/web/app/" + f + ".css", "utf8"),
    });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  await page.getByRole("button", { name: "Trace batch" }).first().click();
  await expect(page.locator("article")).toHaveCount(2);
  const first = page.locator("article").first();
  await first.locator("summary").click();
  await first.locator("select").selectOption("recall");
  for (const width of [1280, 768, 375, 320]) {
    await page.setViewportSize({ width, height: 800 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
  }
  page.on("dialog", (d) => d.accept());
  await first.getByLabel("Reason or evidence reference").fill("QC 09");
  await first.getByRole("button", { name: "Recall across all sites" }).click();
  await expect(page.locator(".recall")).toHaveCount(2);
  await first.locator("summary").click();
  await expect(first.locator('option[value="clear"]')).toHaveCount(0);
  await first.locator("select").selectOption("close");
  await first
    .getByLabel("Reason or evidence reference")
    .fill("Cleared for inspection");
  await first
    .getByRole("button", { name: "Close recall across all sites" })
    .click();
  await expect(page.locator(".recall")).toHaveCount(0);
  await expect(first.locator("dl")).toContainText("quarantine5");
});
