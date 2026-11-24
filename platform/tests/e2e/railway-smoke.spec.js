import { test, expect } from "@playwright/test";

const baseURL = process.env.PLAYWRIGHT_BASE_URL;
if (!baseURL) throw new Error("PLAYWRIGHT_BASE_URL is required");
const apiURL = (path) => new URL(path, baseURL).toString();

test("health endpoint responds successfully and confirms database connectivity", async ({ request }) => {
  const response = await request.get(apiURL("/health"));
  expect(response.status(), "health endpoint HTTP status").toBe(200);
  const health = await response.json();
  expect(health).toMatchObject({ ok: true, configured: true, database: true });
});

test("public access settings keep external side effects disabled in test", async ({ request }) => {
  const response = await request.get(apiURL("/api/access-settings"));
  expect(response.status()).toBe(200);
  const settings = await response.json();
  expect(settings.beta).toBe(true);
  expect(settings.emailEnabled).toBe(false);
  expect(settings.regulationsURL).toMatch(/^https:\/\//);
  expect(settings.photoReleaseURL).toMatch(/^https:\/\//);
});

test("test environment serves the application without gateway errors", async ({ page }) => {
  const response = await page.goto(baseURL, { waitUntil: "domcontentloaded" });
  expect(response, "application navigation should return a response").not.toBeNull();
  expect(response.status(), "application HTTP status").toBeLessThan(500);
  await expect(page.locator("body")).toBeVisible();
  await expect(page.locator("body")).not.toContainText(/502 Bad Gateway|Application failed to respond|connection refused/i);
  await page.screenshot({ path: "playwright-report/test-environment-home.png", fullPage: true });
});

test("login form and role selector are available without exposing credentials", async ({ page }) => {
  await page.goto(baseURL, { waitUntil: "domcontentloaded" });
  await expect(page.locator('input[type="email"]').first()).toBeVisible();
  await expect(page.locator('input[type="password"]').first()).toBeVisible();
  await expect(page.locator("#access-area")).toBeVisible();
  await expect(page.locator("#register")).toBeVisible();
});

test("unauthenticated requests cannot read private state", async ({ request }) => {
  const response = await request.get(apiURL("/api/state"));
  expect([401, 403]).toContain(response.status());
});

test("unauthenticated requests cannot invoke core write workflows", async ({ request }) => {
  const paths = [
    "/api/enroll",
    "/api/attendance",
    "/api/payment",
    "/api/membership",
    "/api/calendar",
    "/api/finance-action",
    "/api/records/course",
  ];
  for (const path of paths) {
    const response = await request.post(apiURL(path), {
      data: {},
      headers: { Origin: new URL(baseURL).origin },
    });
    expect([401, 403]).toContain(response.status(), path + " must reject unauthenticated writes");
  }
});

test("write requests with an untrusted origin are rejected before authentication", async ({ request }) => {
  const response = await request.post(apiURL("/api/course-action"), {
    data: {},
    headers: { Origin: "https://untrusted.example" },
  });
  expect(response.status()).toBe(403);
});
