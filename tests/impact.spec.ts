import { recommend } from "../apps/api/src/recommend.js";
import { runImpact } from "../apps/api/src/impact.js";
import { test, expect } from "@playwright/test";
import { build } from "esbuild";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
test("impact distinguishes missing history and compares arrivals at mobile widths", async ({
  page,
}) => {
  await page.exposeFunction(
    "impact",
    async (payload: Parameters<typeof runImpact>[2]) =>
      runImpact(
        async (_actor, action) =>
          action === "impact"
            ? {
                unit: "pair",
                price: 200000,
                currency: "INR",
                asOf: "2026-01-01",
                sites: [
                  {
                    id: "00000000-0000-4000-8000-000000000001",
                    name: "Main",
                    today: "2026-01-01",
                    minimum: null,
                    sold: 0,
                    lots: [],
                    price: null,
                  },
                ],
              }
            : { result: { model: "insufficient", points: [] } },
        "actor",
        payload,
        "",
      ),
  );
  await page.exposeFunction(
    "compare",
    (input: Parameters<typeof recommend>[2]) =>
      recommend(async () => ({}), "demo", input, ""),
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
import Impact from "./app/workspace/impact"
async function request(action,payload){
 if(action==="forecastOptions")return {locations:[{id:"a",name:"Jaipur"}],variants:[{id:"00000000-0000-4000-8000-000000000002",sku:"K-02",name:"Wedding kurta",unit:"piece"}]}
 if(action==="recommend")return window.compare(payload)
 return window.impact(payload)
}
createRoot(document.getElementById("root")).render(<Impact org="00000000-0000-4000-8000-000000000003" request={request} back={()=>{}}/>)
`,
    },
  });
  await page.setContent(
    '<main class="workspace"><fieldset id="root"></fieldset></main>',
  );
  for (const f of ["globals", "workspace/network", "workspace/impact"])
    await page.addStyleTag({
      content:
        "*{box-sizing:border-box}" +
        readFileSync("apps/web/app/" + f + ".css", "utf8"),
    });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });

  const run = () =>
    page.getByRole("button", { name: "Calculate impact" }).click();
  await run();
  await expect(page.getByText("More sales history needed")).toBeVisible();
  await page.getByRole("button", { name: "Worked example" }).click();
  await run();
  await expect(page.locator(".networkSummary")).toContainText("₹1,00,000");
  await page.getByText("Plan replenishment").click();
  await page.getByText("Compare sources").click();
  await expect(page.locator("article").first()).toContainText(
    "₹16,000 net benefit",
  );
  await expect(page.getByText("Review transfer draft")).toHaveCount(0);
  await page.getByRole("checkbox").check();
  await expect(page.locator(".networkSummary")).toHaveCount(0);
  await run();
  await expect(page.locator(".networkSummary")).toContainText("₹40,000");
  await page.locator("summary").click();
  await expect(page.locator(".impactDay").last()).toContainText("Unmet 20");
  await page.getByText("Plan replenishment").click();
  await page.getByText("Compare sources").click();
  await expect(page.locator("article").first()).toContainText(
    "₹10,000 net benefit",
  );
  for (const width of [1280, 800, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
  }
});
