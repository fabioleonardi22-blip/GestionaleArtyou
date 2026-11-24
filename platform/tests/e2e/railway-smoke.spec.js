import { test, expect } from "@playwright/test";

const baseURL = process.env.PLAYWRIGHT_BASE_URL;
if (!baseURL) throw new Error("PLAYWRIGHT_BASE_URL is required");

test("health endpoint responds successfully", async ({ request }) => {
  const response = await request.get(new URL("/health", baseURL).toString());
  expect(response.status(), "health endpoint HTTP status").toBe(200);
});

test("test environment serves the application without gateway errors", async ({ page }) => {
  const response = await page.goto(baseURL, { waitUntil: "domcontentloaded" });
  expect(response, "application navigation should return a response").not.toBeNull();
  expect(response.status(), "application HTTP status").toBeLessThan(500);
  await expect(page.locator("body")).toBeVisible();
  await expect(page.locator("body")).not.toContainText(/502 Bad Gateway|Application failed to respond|connection refused/i);
  await page.screenshot({ path: "playwright-report/test-environment-home.png", fullPage: true });
});

test("login form is available without exposing credentials", async ({ page }) => {
  await page.goto(baseURL, { waitUntil: "domcontentloaded" });
  await expect(page.locator('input[type="email"]').first()).toBeVisible();
  await expect(page.locator('input[type="password"]').first()).toBeVisible();
});
