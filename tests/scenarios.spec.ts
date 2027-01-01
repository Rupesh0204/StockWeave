import { test, expect } from "@playwright/test";
import { build } from "esbuild";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
import { runScenario, scenarioInput } from "../apps/api/src/scenario.js";
test("scenario comparison isolates edits, late arrivals and sparse history", async ({
  page,
}) => {
  const id = "00000000-0000-4000-8000-000000000001";

  await page.exposeFunction("scenario", async (input: unknown) =>
    runScenario(
      async (_, action) =>
        action === "impact"
          ? {
              sites: [
                {
                  id,
                  name: "Main",
                  lots: [],
                  minimum: null,
                  sold: 0,
                  price: null,
                  recall: false,
                  today: "2026-01-01",
                },
              ],
              unit: "piece",
              price: 100,
              currency: "INR",
              asOf: "2026-01-01",
            }
          : { result: { model: "insufficient", points: [] } },
      "actor",
      scenarioInput.parse(input),
      "",
    ),
  );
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
 import Scenarios from "./app/workspace/scenarios"
 const id="${id}"
 async function request(action,data){
 if(action==="forecastOptions")return {locations:[{id,name:"Main"}],variants:[{id,sku:"K-01",name:"Wedding kurta"}]}
 if(action!=="scenario")throw Error(action);return window.scenario(data)
 }
 createRoot(document.getElementById("root")).render(<Scenarios org={id} request={request} back={()=>{}}/>)
 `,
    },
  });
  await page.setContent(
    '<main class="workspace"><fieldset id="root"></fieldset></main>',
  );
  for (const name of ["globals", "workspace/impact", "workspace/scenarios"])
    await page.addStyleTag({
      content:
        "*{box-sizing:border-box}" +
        readFileSync("apps/web/app/" + name + ".css", "utf8"),
    });

  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  await expect(page.getByText("Live outlet", { exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.getByText("Worked example").click();
  const compare = () =>
    page.getByRole("button", { name: "Compare scenarios" }).click();
  const protectedSales = page.locator(".scenarioHero strong").last();
  await compare();
  await expect(protectedSales).toHaveText("₹7,960");
  await page.locator("summary").nth(3).click();
  await expect(page.locator("details").nth(3)).toContainText("40 arriving");
  for (const width of [320, 390, 800, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
  }
  await page.getByLabel("Arrival day").fill("7");
  await expect(protectedSales).toHaveCount(0);
  await compare();
  await expect(protectedSales).toHaveText("₹0");
  await page
    .getByRole("combobox", { name: "Confirmed arrivals" })
    .selectOption("cancel");
  await compare();
  await expect(page.getByText(/50 incoming units cancelled/)).toBeVisible();
  await page.getByLabel("Start day").fill("7");
  await compare();
  await expect(page.getByRole("alert")).toContainText("end day");
  await page.getByText("Reset assumptions").click();
  await expect(page.getByLabel("Start day")).toHaveValue("2");
  await page.getByText("Live outlet", { exact: true }).click();
  await compare();
  await expect(page.getByRole("alert")).toContainText(
    "More sales history needed",
  );
  await expect(protectedSales).toHaveCount(0);
});
