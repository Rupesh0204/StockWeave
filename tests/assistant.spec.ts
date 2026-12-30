import { test, expect } from "@playwright/test";
import { build } from "esbuild";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
import { ask, assistantInput } from "../apps/api/src/assistant.js";
test("assistant scopes answers, shows evidence, clears stale results and separates sample planning", async ({
  page,
}) => {
  const id = "00000000-0000-4000-8000-000000000001";
  await page.exposeFunction("askStock", async (input: unknown) =>
    ask(
      async () => ({
        asOf: "2026-01-01",
        unit: "piece",
        currency: "INR",
        price: 300,
        sites: [
          {
            id,
            name: "Main",
            price: null,
            today: "2026-01-01",
            minimum: 5,
            recall: false,
            sold: 0,
            lots: [{ qty: 17, due: null, expires: null }],
          },
        ],
      }),
      "user",
      assistantInput.parse(input),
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
 import Assistant from "./app/workspace/assistant"
 const id="${id}"
 async function request(action,data){
 if(action==="forecastOptions")return {locations:[{id,name:"Main"}],variants:[{id,sku:"K-01",name:"Wedding kurta"}]}
 return window.askStock(data)
 }
 createRoot(document.getElementById("root")).render(<Assistant org={id} request={request} back={()=>{}}/>)
 `,
    },
  });
  await page.setContent(
    '<main class="workspace"><fieldset id="root"></fieldset></main>',
  );
  for (const name of ["globals", "workspace/impact", "workspace/assistant"])
    await page.addStyleTag({
      content:
        "*{box-sizing:border-box}" +
        readFileSync("apps/web/app/" + name + ".css", "utf8"),
    });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  await page.getByText("How much stock is available?").click();
  const result = page.locator(".askAnswer");
  await expect(result).toContainText("17");
  await page
    .getByRole("combobox", { name: "Outlet", exact: true })
    .selectOption(id);
  await expect(result).toHaveCount(0);
  await page.getByText("Worked example").click();
  const input = page.getByLabel("Your question");
  await input.fill("What revenue could we lose?");
  await input.press("Enter");
  await expect(result).toContainText("₹1,00,000");
  await page.getByText("View evidence").click();
  await expect(page.getByText(/50 unmet/)).toBeVisible();
  await page.getByRole("checkbox").check();
  await expect(result).toHaveCount(0);
  await page.getByText("How much revenue is at risk?").click();
  await expect(result).toContainText("₹40,000");
  await page.getByText("How much should we restock?").click();
  await expect(result).toContainText("20");
  await page.getByText("Plan replenishment").click();
  for (const width of [320, 390, 800, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
  }
  await page.getByText("Clear history").click();
  await expect(result).toHaveCount(0);
});
