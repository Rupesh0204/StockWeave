import { test, expect } from "@playwright/test";
test("protected workspace, access forms and verification", async ({ page }) => {
  await page.goto("/workspace");
  await expect(page).toHaveURL(/\/login$/);
  await expect(
    page.getByRole("heading", { name: "Welcome back" }),
  ).toBeVisible();
  await page.route("**/auth/v1/token**", (route) =>
    route.fulfill({
      status: 400,
      json: {
        code: "invalid_credentials",
        message: "Invalid login credentials",
      },
    }),
  );
  await page.getByLabel("Email address").fill("demo@example.org");
  await page.locator("#password").fill("example-password");
  await page.locator("#password").press("Enter");
  await expect(page.locator("form [role=alert]")).toHaveText(
    /incorrect|Invalid login credentials/,
  );
  await page.getByText("Create an account").click();
  await page.route("**/auth/v1/signup**", (route) =>
    route.fulfill({ json: { id: "example", email: "demo@example.org" } }),
  );
  await page.getByLabel("Email address").fill("demo@example.org");
  await page.locator("#password").fill("example-password");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Check your inbox")).toBeVisible();
  await page.goto("/forgot-password");
  await page.route("**/auth/v1/recover**", (route) =>
    route.fulfill({ json: {} }),
  );
  await page.getByLabel("Email address").fill("demo@example.org");
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByText("Check your inbox")).toBeVisible();
});
test("mobile layout and Google callback destination", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto("/login");
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(360);
  await page.route("**/auth/v1/authorize**", (route) =>
    route.fulfill({ body: "OAuth redirect intercepted" }),
  );
  const navigation = page.waitForRequest("**/auth/v1/authorize**");
  await page.getByRole("button", { name: "Continue with Google" }).click();
  const url = new URL((await navigation).url());
  expect(url.searchParams.get("provider")).toBe("google");
  expect(url.searchParams.get("redirect_to")).toBe(
    "http://localhost:3000/auth/callback",
  );
});
