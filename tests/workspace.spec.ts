import { test, expect } from "@playwright/test";
import { build } from "esbuild";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";

test("responsive workspace keeps assistant drafts between tools", async ({
  page,
}) => {
  const bundle = await build({
    bundle: true,
    write: false,
    jsx: "automatic",
    loader: { ".css": "empty" },
    define: { "process.env.NODE_ENV": '"production"' },
    plugins: [
      {
        name: "local-session",
        setup(b) {
          b.onResolve(
            { filter: /^(next\/(image|navigation)|\.\.\/\.\.\/lib\/browser)$/ },
            (args) => ({ path: args.path, namespace: "fixture" }),
          );
          b.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({
            resolveDir: resolve("apps/web"),
            loader: "tsx",
            contents: `
const session={user:{id:"op",email:"example@example.com"},access_token:"fixture"};
export const browser=()=>({auth:{getSession:async()=>({data:{session}}),onAuthStateChange(cb){cb("INITIAL_SESSION",session);return {data:{subscription:{unsubscribe(){}}}}}}});
export const usePathname=()=>"/workspace"
export default function Image({unoptimized,...props}){return <img {...props}/>}`,
          }));
        },
      },
    ],
    stdin: {
      resolveDir: resolve("apps/web"),
      loader: "tsx",
      contents: `
import {createRoot} from "react-dom/client"
import Workspace from "./app/workspace/workspace"
createRoot(document.querySelector("#root")).render(<Workspace api=""/>)
`,
    },
  });
  const locations = [
    { id: "shop", name: "Ahmedabad", kind: "outlet", status: "maintenance" },
  ];
  const responses: Record<string, unknown> = {
    overview: {
      name: "Rupesh Patel",
      organizations: [{ id: "org", name: "Aster Apparel", role: "owner" }],
      history: [],
      invitations: [],
    },
    workspace: {
      role: "owner",
      locations,
      members: [
        { id: "op", name: "Rupesh Patel", role: "owner", active: true },
      ],
      history: [],
      pending: [],
      regions: [],
    },
    alerts: { unread: 1, active: 1, items: [] },
    report: {
      rows: ["Low", "Available", "Available", "Out"].map((s, i) => [
        "Ahmedabad",
        "SW-0" + i,
        ["Cotton kurta", "Blue shirt", "Trousers", "Linen shirt"][i],
        "piece",
        [6, 30, 40, 0][i],
        10,
        0,
        0,
        0,
        0,
        0,
        s,
        "No",
      ]),
    },
    forecastOptions: {
      locations,
      variants: [
        { id: "v", sku: "SW-01", name: "Cotton kurta", unit: "piece" },
      ],
    },
    catalog: {
      products: [],
      categories: [],
      manager: false,
      total: 0,
      currency: "INR",
    },
  };
  let watches = 0,
    salesReads = 0;
  await page.route("**/api/v1/account/*", (route) => {
    const req = route.request(),
      action = req.url().split("/").pop()!;
    if (action === "watchStock") {
      watches++;
      return route.fulfill({
        json: { data: { cursor: (watches === 1 ? "a" : "b").repeat(64) } },
      });
    }
    if (action === "profile") {
      Object.assign(responses.overview as object, {
        phone: req.postDataJSON().phone,
      });
      Object.assign(responses.workspace as object, {
        awayUntil: new Date(Date.now() + 86400000).toISOString(),
      });
      return route.fulfill({ json: { data: {} } });
    }
    if (action === "dashboardSales") {
      salesReads++;
      const end = Date.parse(req.postDataJSON().to);
      return route.fulfill({
        json: {
          data: {
            lines: [34, 20, 51, 41, 32, 24, 42, 16, 31, 22, 38, 12, 27, 18].map(
              (v, i) => ({
                day: new Date(end - i * 86400000).toISOString().slice(0, 10),
                bills: 1,
                site: "shop",
                currency: "INR",
                direction: "sold",
                total: v * 100000,
              }),
            ),
            stock: [],
          },
        },
      });
    }
    return route.fulfill({ json: { data: responses[action] } });
  });
  await page.route("**/shell-fixture", (r) =>
    r.fulfill({ contentType: "text/html", body: '<main id="root"></main>' }),
  );
  await page.goto("/shell-fixture");
  await page.addStyleTag({
    content:
      "*{box-sizing:border-box;border:0 solid;margin:0;padding:0}button,input,select{font:inherit;color:inherit;background:transparent}h1,h2,h3{font-size:inherit;font-weight:inherit}" +
      [
        "globals",
        "workspace/network",
        "workspace/impact",
        "workspace/assistant",
        "workspace/help",
        "workspace/profile",
        "workspace/shell",
        "workspace/dashboard",
      ]
        .map((file) => readFileSync("apps/web/app/" + file + ".css", "utf8"))
        .join("\n")
        .replace('@import "tailwindcss";', ""),
  });
  page.on("pageerror", (err) => {
    throw err;
  });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  await expect(page.locator(".swTrend")).toBeVisible();
  await expect.poll(() => salesReads).toBeGreaterThanOrEqual(2);
  expect(watches).toBeGreaterThanOrEqual(2);
  for (const width of [1366, 1024, 768, 375, 320]) {
    await page.setViewportSize({ width, height: 810 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBe(width);
  }
  const bot = page.getByLabel("Ask StockWeave AI", { exact: true });
  await bot.click();
  const input = page.getByPlaceholder(/Ask about this product/);
  await input.fill("What demand do we expect?");
  await page.keyboard.press("Escape");
  await page.getByLabel("Open navigation").click();
  await expect(
    page.getByRole("navigation", { name: "Workspace tools" }).last(),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+k");
  await page.getByPlaceholder("Search by name, SKU or tool").fill("Profile");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /Profile/ })
    .first()
    .click();
  await expect(page.getByText("Save profile")).toBeVisible();
  await bot.click();
  await expect(input).toHaveValue("What demand do we expect?");
  await page.getByLabel("Close assistant").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByText("Under maintenance")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
  const phone = page.getByLabel("Phone number");
  await phone.fill("123");
  expect(
    await phone.evaluate((el: HTMLInputElement) => el.checkValidity()),
  ).toBe(false);
  await phone.fill("+12025550123");
  await page.getByLabel("Job title").fill("Supervisor");
  await page.getByLabel("Department").fill("Operations");
  await page.getByRole("combobox", { name: "Availability" }).selectOption("24");
  const sent = page.waitForRequest("**/account/profile");
  await page.getByText("Save profile").click();
  expect((await sent).postDataJSON()).toMatchObject({
    phone: "+12025550123",
    jobTitle: "Supervisor",
    department: "Operations",
    availability: "24",
    organizationId: "org",
  });
  await expect(page.getByText("Away", { exact: true })).toBeVisible();
  await expect(phone).toHaveValue("+12025550123");
  responses.workspace = { role: "cashier", locations };
  await page.reload();
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  await page.getByLabel("StockWeave help", { exact: true }).click();
  await expect(page.getByText("How do I record a sale?")).toBeVisible();
  await expect(bot).toHaveCount(0);
});
