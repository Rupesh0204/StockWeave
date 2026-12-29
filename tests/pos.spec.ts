import { test, expect } from "@playwright/test";
import { build } from "esbuild";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
import { match, qr, totals } from "../apps/web/app/workspace/pos-data";
const item = {
  id: "12345678-1234-4123-8123-123456789012",
  name: "Linen",
  sku: "SW-01",
  barcode: "00001",
  currency: "INR",
  unit: "piece",
  price: 499,
  available: 5,
};
test("product identifiers and exact invoice rounding", () => {
  for (const code of [qr(item.id), "sw-01", "00001"])
    expect(match([item], code)).toEqual(item);
  expect(() => match([item, { ...item, sku: "00001" }], "00001")).toThrow(
    /Ambiguous/,
  );
  expect(totals([{ ...item, quantity: 3 }], 1000, 500)).toEqual({
    subtotal: 1497,
    discount: 150,
    tax: 67,
    total: 1414,
  });
});
test("label round trip, scan without deduction, payment and printable receipt", async ({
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
 import {BrowserMultiFormatReader} from "@zxing/browser"
 import Pos from "./app/workspace/pos"
 const item=${JSON.stringify(item)}
 window.decode=(canvas)=>new BrowserMultiFormatReader().decodeFromCanvas(canvas).getText()
 window.orders=[]
 async function request(action,data){
 if(action==="posRegister")return {date:"2026-12-29",operating:true,manager:true,pending:[],items:[item]}
 if(action==="posHistory")return {receipts:[],summary:[],count:0}
 window.orders.push(data)
 const line=data.items[0]
 return {...data,id:"sale",date:"2026-12-29",created:"2026-12-29T12:00:00Z",timezone:"Asia/Kolkata",company:"Aster",outlet:"West",cashier:"Ana",currency:"INR",number:42,subtotal:998,total:998,discount:0,refund:0,tax:0,lines:[{...item,...line,total:998,direction:"sold"}]}
 }
 createRoot(document.getElementById("root")).render(<Pos org="demo" sites={[{id:"store",name:"Main",kind:"outlet"},{id:"external",name:"Retailer",kind:"retailer"}]} request={request} back={()=>{}}/>)
 `,
    },
  });
  await page.route("**/pos-fixture", (r) =>
    r.fulfill({ contentType: "text/html", body: "<html></html>" }),
  );
  await page.goto("/pos-fixture");
  await page.setContent('<main class="workspace" id="root"></main>');
  for (const path of [
    "globals.css",
    "workspace/network.css",
    "workspace/pos.css",
  ])
    await page.addStyleTag({
      content:
        "*{box-sizing:border-box}" +
        readFileSync("apps/web/app/" + path, "utf8"),
    });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click({ timeout: 5000 });
  await click("QR & barcode");
  await expect(page.getByText("Print label")).toBeVisible();
  const decoded = await page.evaluate(async () => {
    const decode = (
      window as unknown as { decode: (canvas: HTMLCanvasElement) => string }
    ).decode;
    const svg = document.querySelector("svg")!;
    svg.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    const image = new Image();
    image.src = "data:image/svg+xml," + encodeURIComponent(svg.outerHTML);
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    canvas.getContext("2d")!.drawImage(image, 0, 0);
    return [decode(document.querySelector("canvas")!), decode(canvas)];
  });
  expect(decoded).toEqual([qr(item.id), item.sku]);
  await click("Close");
  const input = page.getByLabel("Scan or search");
  for (const code of decoded) {
    await input.fill(code);
    await input.press("Enter");
  }
  await expect(page.getByLabel("Quantity SW-01")).toHaveValue("2");
  await click("Complete sale");
  expect(await page.evaluate("window.orders.length")).toBe(0);
  await page.getByRole("checkbox").check();
  await click("Complete sale");
  await expect(page.getByText("#42 · sale")).toBeVisible();
  expect(await page.evaluate("window.orders[0].items[0].quantity")).toBe(2);
  await page.emulateMedia({ media: "print" });
  await expect(
    page.getByRole("button", { name: "Print / Save PDF" }),
  ).toBeHidden();
  await expect(page.getByText("#42 · sale")).toBeVisible();
  await page.emulateMedia({ media: "screen" });
  await page.setViewportSize({ width: 375, height: 760 });
  expect(
    await page.evaluate(() => document.body.scrollWidth),
  ).toBeLessThanOrEqual(375);
});
