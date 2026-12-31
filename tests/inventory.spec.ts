import { test, expect } from "@playwright/test";
import { build } from "esbuild";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
test("opening receipt, retry safety, reservation, history and mobile layout", async ({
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
 import Inventory from "./app/workspace/inventory"
 const item={id:"sku",name:"Oxford",sku:"SW-01",active:true,unit:"piece",available:0,minimum:2,low:true,currency:"INR"}
 const lot={id:"lot",variantId:"sku",available:0,damaged:0,quarantine:0,reserved:0,expired:0,transit:0}
 const events=[]
 const db={items:[item],lots:[],manager:true,writer:true,operating:true,reviews:[],today:"2026-12-29"}
 let retry=""
 async function request(action,data){
 if(action==="inventory"&&data.compact)return structuredClone({...db,lots:undefined,items:[{...item,physical:lot.available+lot.reserved,batches:db.lots.length,valuation:lot.valueMinor??0}]})
 if(action==="inventoryLots"&&data.variantId==="sku")return structuredClone({lots:db.lots})
 if(action==="batchJourney")return {total:2,events:["opening","sale"].map((event,i)=>({event,id:String(i),location:"Main",kind:"outlet",quantity:1,at:"2026-12-29T12:00:00Z",reason:i?"Invoice #170":"Recorded",actor:"Alex"}))}
 if(action==="stockHistory")return events
 if(action==="stockMove"){
 if(!retry){retry=data.requestId;throw Error("Connection lost")}
 if(data.action==="opening"){
 if(retry!==data.requestId)throw Error("Request ID changed")
 lot.batch=data.batch
 lot.available=data.quantity
 db.lots=[lot]
 }else if(data.action==="reserve"){lot.available-=data.quantity;lot.reserved+=data.quantity}
 item.available=lot.available;item.low=false;lot.valueMinor=12000
 events.push({...data,id:data.requestId,event:data.action,at:new Date().toISOString(),actor:"Alex",sku:item.sku})
 }
 return structuredClone(db)
 }
 const root=createRoot(document.getElementById("root"))
 window.showRole=role=>root.render(<Inventory role={role} request={request} org="demo" sites={[{id:"store",name:"Main",kind:"outlet"},{id:"external",name:"Retailer",kind:"retailer"}]} back={()=>{}}/>)
 window.showRole("branch_manager")
 `,
    },
  });
  await page.route("**/inventory-fixture", (r) =>
    r.fulfill({ contentType: "text/html", body: "<html></html>" }),
  );
  await page.goto("/inventory-fixture");
  await page.setContent('<main class="workspace" id="root"></main>');
  for (const path of [
    "globals.css",
    "workspace/network.css",
    "workspace/inventory.css",
    "workspace/journey.css",
  ])
    await page.addStyleTag({
      content:
        "*{box-sizing:border-box}" +
        readFileSync("apps/web/app/" + path, "utf8"),
    });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click({ timeout: 4000 });
  await click("Manage stock");
  await expect(
    page.getByLabel("Inventory location").locator("option"),
  ).toHaveCount(1);
  await page
    .getByRole("combobox", { name: "Operation" })
    .selectOption("opening");
  await page.getByLabel("Batch code").fill("A1");
  await page.locator("[name=quantity]").fill("8");
  await page.locator("[name=reason]").fill("Initial count");
  await click("Record change");
  await expect(page.getByText("Connection lost")).toBeVisible();
  await click("Record change");
  await expect(page.getByText(/8 available/)).toBeVisible();
  await click("Manage stock");
  await page
    .getByRole("combobox", { name: "Operation" })
    .selectOption("reserve");
  await page.locator("[name=quantity]").fill("2");
  await page.locator("[name=reason]").fill("Order 21");
  await click("Record change");
  await expect(page.getByText(/6 available.*8 on hand/)).toBeVisible();
  await click("View batches (1)");
  await expect(page.getByText(/A1/).first()).toBeVisible();
  await page.setViewportSize({ width: 370, height: 780 });
  expect(
    await page.evaluate(() => document.body.scrollWidth),
  ).toBeLessThanOrEqual(370);
  await page.evaluate('window.showRole("cashier")');
  await expect(page.getByRole("button", { name: "View timeline" })).toHaveCount(
    0,
  );
  await expect(page.getByText("A1", { exact: true })).toBeVisible();
  await page.evaluate('window.showRole("analyst")');
  await click("View timeline");
  await expect(page.getByRole("dialog")).toContainText("Invoice #170");
  await expect(page.getByText(/Sold to customer/)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await click("Movement history");
  await expect(page.getByText(/Order 21/)).toBeVisible();
});
