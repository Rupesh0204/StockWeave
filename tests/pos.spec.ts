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
  expect(() => match([item, { ...item, id: "other" }], "Linen", true)).toThrow(
    /Multiple matches/,
  );
  expect(() => match([item], "Linen")).toThrow();
  for (const code of [qr(item.id), "sw-01", "00001"])
    expect(match([item], code)).toEqual(item);
  expect(() => match([item, { ...item, sku: "00001" }], "00001")).toThrow(
    /Multiple matches/,
  );
  expect(
    totals(
      [
        { ...item, quantity: 2, discountBps: 1000, taxBps: 150 },
        { ...item, id: "another", quantity: 1, price: 12000 },
      ],
      0,
      300,
    ),
  ).toEqual({ subtotal: 12998, discount: 100, tax: 373, total: 13271 });
  expect(totals([{ ...item, quantity: 3 }], 1000, 500)).toEqual({
    subtotal: 1497,
    discount: 150,
    tax: 67,
    total: 1414,
  });
});
async function register(
  page: import("@playwright/test").Page,
  operator = "cashier",
) {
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
 if(action==="posRegister")return {cameraAllowed:true,date:"2026-12-29",operating:data.locationId!=="paused",manager:true,pending:[],items:[item,{...item,id:"empty",name:"Sold out",sku:"SW-02",barcode:null,available:0}]}
 if(action==="posHistory")return {receipts:[],summary:[],count:0}
 window.orders.push(data)
 if(window.problem==="lost")throw Error("No response")
 if(window.problem==="conflict")throw Object.assign(Error("Insufficient stock"),{rejected:true})
 const line=data.items[0]
 return {...data,id:"sale",date:"2026-12-29",created:"2026-12-29T12:00:00Z",timezone:"Asia/Kolkata",company:"Aster",outlet:"West",cashier:"Ana",currency:"INR",number:42,subtotal:998,total:998,discount:0,refund:0,tax:0,lines:[{...item,...line,total:998,direction:"sold"}]}
 }
 createRoot(document.getElementById("root")).render(<Pos role="cashier" operator={${JSON.stringify(operator)}} org="demo" sites={[{id:"store",name:"Main",kind:"outlet"},{id:"paused",name:"Paused",kind:"outlet"},{id:"external",name:"Retailer",kind:"retailer"}]} request={request} back={()=>{}}/>)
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
  const add = page.getByRole("button", { name: "+ Add", exact: true });
  return { add, click };
}
test("label round trip, scan without deduction, payment and printable receipt", async ({
  page,
}) => {
  const { add, click } = await register(page);
  await expect(
    page.getByRole("button", { name: "Out of stock" }),
  ).toBeDisabled();
  for (const width of [320, 390, 768, 820, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await add.click({ timeout: 3000 });
    await expect(page.getByLabel("Quantity SW-01")).toHaveValue("1");
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    if (width <= 800)
      await page.getByRole("button", { name: /View bill/ }).click();
    await click("Clear");
  }
  await add.click();
  await page.getByLabel("Quantity SW-01").fill("5");
  await expect(
    page.getByRole("button", { name: "Limit reached" }),
  ).toBeDisabled();
  await click("Clear");
  page.on("dialog", (d) => d.accept());
  await page.getByLabel("Sales outlet").selectOption("paused");
  await expect(
    page.getByRole("button", { name: "Sales paused" }).first(),
  ).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Scan with camera" }),
  ).toBeDisabled();
  await page.getByLabel("Sales outlet").selectOption("store");
  await expect(add).toBeEnabled();
  await page.getByRole("button", { name: "QR & barcode" }).first().click();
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
  await input.fill("linen");
  await input.press("Enter");
  await expect(page.getByLabel("Quantity SW-01")).toHaveValue("1");
  await click("Clear");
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
test("offline sales replay using one key and pause on conflicts", async ({
  page,
  context,
}) => {
  const { add, click } = await register(page);
  await expect(add).toBeEnabled();
  await context.setOffline(true);
  await add.click();
  await page.getByRole("checkbox").check();
  await click("Queue settled sale");
  await expect(page.getByText("Pending sales (1)")).toBeVisible();
  expect(await page.evaluate("window.orders.length")).toBe(0);
  await page.evaluate('window.problem="lost"');
  await context.setOffline(false);
  await expect(page.getByText(/Sync paused/)).toBeVisible();
  await page.evaluate("window.problem=null");
  await click("Retry sync");
  await expect(page.getByText(/sale\(s\) synced/)).toBeVisible();
  expect(await page.evaluate("window.orders.length")).toBe(2);
  expect(
    await page.evaluate(
      "window.orders[0].requestId===window.orders[1].requestId",
    ),
  ).toBe(true);
  await page.evaluate('window.problem="conflict"');
  await add.click();
  await page.getByRole("checkbox").check();
  await click("Complete sale");
  await page.locator(".saleQueue summary").click();
  await expect(page.locator(".saleQueue [role=alert]")).toContainText(
    "Insufficient stock",
  );
  await page.setViewportSize({ width: 320, height: 800 });
  expect(
    await page.evaluate(() => document.body.scrollWidth),
  ).toBeLessThanOrEqual(320);
  page.on("dialog", (dialog) => dialog.accept());
  await click("Remove reconciled entry");
  await expect(page.locator(".saleQueue")).toHaveCount(0);
});
test("ambiguous checkout survives navigation and stays private to its original cashier", async ({
  page,
}) => {
  const { add, click } = await register(page);
  await page.evaluate('window.problem="lost"');
  await add.click();
  await page.getByRole("checkbox").check();
  await click("Complete sale");
  await expect(page.getByText("Pending sales (1)")).toBeVisible();
  const id = await page.evaluate("window.orders[0].requestId");
  await register(page, "another-user");
  await expect(page.getByLabel("Scan or search")).toBeVisible();
  await expect(page.locator(".saleQueue")).toHaveCount(0);
  expect(await page.evaluate("window.orders.length")).toBe(0);
  await register(page);
  await expect(page.getByText(/sale\(s\) synced/)).toBeVisible();
  expect(await page.evaluate("window.orders[0].requestId")).toBe(id);
});
