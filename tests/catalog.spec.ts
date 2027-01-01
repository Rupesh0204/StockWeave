import { test, expect } from "@playwright/test";
import { build } from "esbuild";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
import {
  parseCatalog,
  template,
  minor,
} from "../apps/web/app/workspace/catalog-data";

test("CSV preserves codes, validates amounts and rejects duplicate rows", () => {
  const cats = [
    { name: "Aquatic Feed", subcategory: "Freshwater", id: "shirts" },
  ];
  expect(minor("0.29")).toBe(29);
  expect(() => minor("1.999")).toThrow();
  const [p] = parseCatalog(
    template.replace("SAMPLE-250G,,", "SAMPLE-250G,00012,"),
    cats,
  );
  expect(p.variants).toHaveLength(2);
  expect(p.variants[0]).toMatchObject({ barcode: "00012", price: 8999 });
  expect(() =>
    parseCatalog(template.replace("SAMPLE-1KG", "sample-250g"), cats),
  ).toThrow(/Row 3/);
  expect(() => parseCatalog(template, [])).toThrow(/category/);
});
test("category, product, variants, pricing, CSV preview and mobile layout", async ({
  page,
}) => {
  const bundle = await build({
    bundle: true,
    write: false,
    jsx: "automatic",
    loader: { ".css": "empty" },
    define: {
      "process.env":
        '{"NEXT_PUBLIC_SUPABASE_URL":"https://fixture.supabase.co","NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY":"sb_publishable_test"}',
      "process.env.NODE_ENV": '"production"',
    },
    stdin: {
      resolveDir: resolve("apps/web"),
      loader: "tsx",
      contents: `
 import {createRoot} from "react-dom/client"
 import Catalog from "./app/workspace/catalog"
 const db={categories:[],products:[],currency:"INR",manager:true,total:0}
 async function request(action,data){
 if(action==="category")db.categories.push({...data,id:"shirts"})
 if(action==="saveProduct"||action==="importProducts"){
 for(const p of data.products){
 db.products.push({...p,id:String(++db.total),active:true,currency:'INR',variants:p.variants.map((v,i)=>({...v,id:String(i),sku:v.sku||'SW-001'}))})
 }
 return {id:String(db.total)}
 }
 return structuredClone(db)
 }
 createRoot(document.getElementById("root")).render(<Catalog request={request} org="demo" back={()=>{}}/>)
 `,
    },
  });
  let uploaded = false;
  await page.route("https://fixture.supabase.co/**", async (route) => {
    const req = route.request();
    if (
      req.method() === "POST" &&
      req.url().includes("stockweave-products/demo/1.webp")
    ) {
      uploaded = Boolean(req.postDataBuffer()?.includes(Buffer.from("WEBP")));
    }
    await route.fulfill({
      json: { Key: "demo/1.webp" },
      headers: { "Access-Control-Allow-Origin": "*" },
    });
  });
  await page.route("**/catalog-fixture", (r) =>
    r.fulfill({ contentType: "text/html", body: "<html></html>" }),
  );
  await page.goto("/catalog-fixture");
  await page.setContent('<main class="workspace" id="root"></main>');
  for (const path of [
    "globals.css",
    "workspace/network.css",
    "workspace/catalog.css",
  ])
    await page.addStyleTag({
      content:
        "*{box-sizing:border-box}" +
        readFileSync("apps/web/app/" + path, "utf8"),
    });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click({ timeout: 4000 });
  await click("Create first category");
  await page.locator("[name=name]").fill("Aquatic Feed");
  await page.locator("[name=subcategory]").fill("Freshwater");
  await click("Add category");
  await click("Products");
  await click("+ Add product");
  await page.getByLabel("Product name").fill("Red Beans");
  await click("+ Add variant");
  for (const i of [0, 1]) {
    await page
      .locator("[name=sku]")
      .nth(i)
      .fill("TEST-" + i);
    await page.locator("[name=cost]").nth(i).fill("99");
    await page.locator("[name=price]").nth(i).fill("289.55");
  }
  await page.locator("input[name=photo]").setInputFiles({
    name: "sample.png",
    mimeType: "image/png",
    buffer: await page.screenshot(),
  });
  await click("Save product");
  await expect(page.getByText("Product saved.", { exact: true })).toBeVisible();
  expect(uploaded).toBe(true);
  await expect(page.getByText("Red Beans")).toBeVisible();
  await page.locator("summary").first().click();
  await expect(page.getByText("TEST-1", { exact: true })).toBeVisible();
  await click("Import CSV");
  await page.getByLabel("Choose CSV").setInputFiles({
    name: "import.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(template),
  });
  await expect(page.getByText("Preview · 1 new products")).toBeVisible();
  await click("Confirm import");
  await expect(page.getByText("Sample Green Beans")).toBeVisible();
  await page.setViewportSize({ width: 360, height: 750 });
  expect(
    await page.evaluate(() => document.body.scrollWidth),
  ).toBeLessThanOrEqual(360);
});
