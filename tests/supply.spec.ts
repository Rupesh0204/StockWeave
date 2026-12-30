import { test, expect } from "@playwright/test";
import { build } from "esbuild";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
test("map renders offline and ranks feasible supply, with list fallback and capacity limits", async ({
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
 import Supply from "./app/workspace/supply"
 const base={id:"1",name:"Jaipur",region:"West",kind:"outlet",zone:"Asia/Kolkata",lat:26.9,lng:75.8,status:"operating",available:3,minimum:4,surplus:0,km:0}
 const depot={...base,id:"2",name:"Surat",kind:"warehouse",lat:21.17,lng:72.8,available:11,minimum:3,surplus:8,km:710,hours:24,departure:"2026-12-10T12:00:00Z",arrival:"2026-12-11T12:00:00Z"}
 const sites=[base,depot,{...depot,id:"3",name:"Delhi",lat:28.6,lng:77.2,km:240,surplus:2,hours:36,arrival:"2026-12-12T00:00:00Z"},{...base,id:"4",name:"Pune",lat:null,lng:null,km:null}]
 async function request(action,data){
 return {asOf:"2026-12-10T12:00:00Z",locations:sites,variant:"v",variants:[{id:"v",sku:"KUR-M",name:"Ivory kurta",unit:"piece"}],room:9,destination:data.destinationId||"1"}
 }
 createRoot(document.getElementById("root")).render(<Supply org="demo" back={()=>{}} request={request}/>)
 `,
    },
  });
  await page.route("https://tile.openstreetmap.org/**", (r) =>
    r.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"/>',
    }),
  );
  await page.setContent(
    '<main class="workspace"><fieldset id="root"></fieldset></main>',
  );
  for (const f of [
    "apps/web/app/globals.css",
    "apps/web/node_modules/leaflet/dist/leaflet.css",
    "apps/web/app/workspace/supply.css",
  ])
    await page.addStyleTag({
      content: "*{box-sizing:border-box}" + readFileSync(f, "utf8"),
    });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  await expect(page.locator(".supplyPin")).toHaveCount(3);
  await expect(page.locator(".leaflet-tile-loaded").first()).toBeVisible();
  await expect(page.getByText("© OpenStreetMap contributors")).toBeVisible();
  await page.getByRole("button", { name: "Offline outlines" }).click();
  await expect(
    page.locator(".leaflet-overlay-pane path").first(),
  ).toBeAttached();
  await expect(page.locator(".source").first()).toContainText("Delhi");
  await page.getByLabel("Rank sources by").selectOption("arrival");
  await expect(page.locator(".source").first()).toContainText("Surat");
  await page.getByLabel("Additional quantity needed").fill("12");
  await expect(page.getByText(/Short by 3 piece/)).toBeVisible();
  await page.locator(".supplyPin[title=Surat]").click();
  await expect(page.locator(".supplyFocus")).toContainText("Surat");
  await page.getByRole("button", { name: "Use as destination" }).click();
  await expect(page.getByRole("combobox", { name: "Destination" })).toHaveValue(
    "2",
  );
  await expect(page.locator(".supplyPin")).toHaveCount(3);
  for (const width of [320, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
  }
  await page
    .locator(".source")
    .filter({ hasText: "Pune" })
    .getByRole("button")
    .click();
  await expect(page.locator(".supplyFocus")).toContainText("Pune");
  await page.route("https://tile.openstreetmap.org/**", (r) => r.abort());
  await page.getByRole("button", { name: "Streets", exact: true }).click();
  await page.locator(".leaflet-control-zoom-in").click();
  await expect(page.getByText(/Street tiles unavailable/)).toBeVisible();
  await expect(
    page.locator(".leaflet-overlay-pane path").first(),
  ).toBeAttached();
});