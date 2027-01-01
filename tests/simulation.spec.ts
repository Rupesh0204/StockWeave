import { test, expect } from "@playwright/test";
import { build } from "esbuild";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  initial,
  dataset,
  history,
  csv,
} from "../apps/web/app/workspace/simulation";

test("repeatable history isolates the event and conserves stock and shipments", () => {
  const normal = dataset({ ...initial, event: "normal" });
  const rows = dataset(initial);
  expect(rows).toHaveLength(23360);
  expect(rows).toEqual(dataset(initial));
  expect(new Set(rows.map((r) => r.sku)).size).toBe(32);
  expect([...new Set(rows.map((r) => r.outlet))]).toEqual([
    "Chopda",
    "Chikhli",
  ]);
  expect(rows[0].revenueINR).toBe((rows[0].sold * 8999) / 100);
  expect(rows.some((r) => r.unmet > 0 && r.event === "surge")).toBe(true);
  expect(
    rows
      .filter((r, i) => JSON.stringify(r) !== JSON.stringify(normal[i]))
      .every(
        (r) =>
          r.outlet === initial.outlet &&
          r.sku === initial.sku &&
          r.date >= "2025-11-01",
      ),
  ).toBe(true);
  expect(
    rows.every(
      (r, i) =>
        r.sold + r.unmet === r.demand &&
        r.closing >= 0 &&
        r.closing === r.opening + r.received - r.sold &&
        r.baseline === normal[i].demand &&
        (i % 365 === 0 ||
          (r.opening === rows[i - 1].closing &&
            r.transit === rows[i - 1].transit + r.ordered - r.received)),
    ),
  ).toBe(true);
  const delay = history(
    { ...initial, event: "delay" },
    initial.outlet,
    initial.sku,
  );
  expect(
    delay
      .filter((r) => r.event === "delay")
      .every((r) => !r.received && r.baseline === r.demand),
  ).toBe(true);
  expect(delay[initial.start + initial.duration].received).toBeGreaterThan(0);
  const low = history(
    { ...initial, event: "slump" },
    initial.outlet,
    initial.sku,
  );
  expect(low[initial.start].demand).toBeLessThan(low[initial.start].baseline);
  expect(low[initial.start + initial.duration].event).toBe("normal");
});
test("mobile replay, reset and offline CSV export", async ({ page }) => {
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
 import Simulator from "./app/workspace/simulator"
 createRoot(document.getElementById("root")).render(<Simulator back={()=>{}}/>)
 `,
    },
  });
  await page.setViewportSize({ width: 375, height: 812 });
  await page.setContent(
    '<main class="workspace"><fieldset id="root"></fieldset></main>',
  );
  for (const f of ["globals", "workspace/network", "workspace/simulator"])
    await page.addStyleTag({
      content:
        "*{box-sizing:border-box}fieldset{min-width:0}" +
        readFileSync("apps/web/app/" + f + ".css", "utf8"),
    });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  await expect(page.getByText("2025-11-01 · Regional surge")).toBeVisible();
  await page.getByLabel("Outlet").selectOption("Chikhli");
  await page.getByRole("combobox", { name: "Scenario" }).selectOption("delay");
  await page.getByLabel("Replay day").press("ArrowRight");
  await expect(page.getByText("2025-11-02 · Delivery delay")).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(375);
  const pending = page.waitForEvent("download");
  await page.getByText("Download CSV").click();
  const file = await pending;
  expect(readFileSync(await file.path(), "utf8")).toBe(
    csv({ ...initial, outlet: "Chikhli", event: "delay" }),
  );
  await page.getByText("Reset scenario").click();
  await expect(page.getByLabel("Outlet")).toHaveValue("Chopda");
  await expect(page.getByText("2025-11-01 · Regional surge")).toBeVisible();
});
