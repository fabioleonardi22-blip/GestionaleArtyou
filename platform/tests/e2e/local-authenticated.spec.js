import { test, expect } from "@playwright/test";

const baseURL = process.env.PLAYWRIGHT_BASE_URL;
const adminEmail = process.env.E2E_ADMIN_EMAIL;
const adminPassword = process.env.E2E_ADMIN_PASSWORD;
const teacherEmail = process.env.E2E_TEACHER_EMAIL || adminEmail;
const teacherPassword = process.env.E2E_TEACHER_PASSWORD || adminPassword;
if (!baseURL || !adminEmail || !adminPassword) {
  throw new Error("PLAYWRIGHT_BASE_URL, E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD are required");
}

test("isolated bootstrap administrator can sign in and inspect operational sections", async ({ page, request }) => {
  const signup = await request.post(new URL("/api/auth/sign-up/email", baseURL).toString(), {
    data: {
      name: "E2E Administrator",
      email: adminEmail,
      password: adminPassword,
      callbackURL: baseURL,
    },
  });
  expect(signup.status(), "create bootstrap identity in the disposable CI database").toBeLessThan(300);

  await page.goto(baseURL, { waitUntil: "domcontentloaded" });
  await page.locator("#access-area").selectOption("amministratore");
  await page.locator('#auth-form input[name="email"]').fill(adminEmail);
  await page.locator('#auth-form input[name="password"]').fill(adminPassword);
  await page.locator('#auth-form button[type="submit"]').click();

  await expect(page.locator("#workspace")).toBeVisible({ timeout: 15000 });
  await expect(page.locator("#nav")).toContainText("Corsi", { timeout: 15000 });

  const stateResponse = await page.request.get(new URL("/api/state", baseURL).toString());
  expect(stateResponse.status()).toBe(200);
  const snapshot = await stateResponse.json();
  expect(snapshot.actor.ruolo).toBe("Amministratore");
  expect(snapshot.state).toBeTruthy();

  const roleFlows = await page.request.post(new URL("/api/beta-self-test", baseURL).toString(), {
    data: { revision: snapshot.revision },
    headers: { Origin: new URL(baseURL).origin },
  });
  expect(roleFlows.status(), "administrator-only isolated role workflow").toBe(200);
  const roleReport = await roleFlows.json();
  expect(roleReport.passed).toBe(true);
  expect(roleReport.checks.map((item) => item.name)).toEqual([
    "Creazione campagna",
    "Richiesta tessera",
    "Creazione corso",
    "Iscrizione studente",
    "Calendario lezione",
    "Registrazione presenza",
    "Pagamento manuale",
    "Isolamento dati reali",
  ]);
  expect(roleReport.checks.every((item) => item.ok)).toBe(true);

  for (const section of ["Corsi", "Tesserati", "Calendario", "Presenze", "Pagamenti", "Finanza", "Report operativi"]) {
    await expect(page.locator("#nav")).toContainText(section);
  }

  for (const [label, hash] of [
    ["Corsi", "#courses"],
    ["Tesserati", "#memberships"],
    ["Calendario", "#lessons"],
    ["Presenze", "#attendance"],
    ["Pagamenti Corsi", "#payments"],
    ["Finanza", "#finance"],
  ]) {
    const link = page.locator("#nav a").filter({ hasText: label }).first();
    if (await link.isVisible().catch(() => false)) {
      await link.click();
    } else {
      const more = page.locator("#admin-more");
      await expect(more).toBeVisible();
      await more.selectOption(hash.slice(1));
    }
    await expect(page).toHaveURL(new RegExp(hash.replace("#", "\\#")));
  }
});


test("Docente can sign in independently with scoped access", async ({ page }) => {
  await page.goto(baseURL + "/?area=docenti", { waitUntil: "domcontentloaded" });
  await page.locator("#access-area").selectOption("docenti");
  await page.locator('#auth-form input[name="email"]').fill(teacherEmail);
  await page.locator('#auth-form input[name="password"]').fill(teacherPassword);
  await page.locator('#auth-form button[type="submit"]').click();

  await expect(page.locator("#workspace")).toBeVisible({ timeout: 15000 });
  await expect(page.locator("#identity")).toContainText("Docente", { timeout: 15000 });
  await expect(page.locator("#nav")).toContainText("Corsi");
  await expect(page.locator("#nav")).toContainText("Calendario");
  await expect(page.locator("#nav")).toContainText("Presenze");
  await expect(page.locator("#nav")).toContainText("Pagamenti");
  await expect(page.locator("#nav")).toContainText("Report operativi");
  await expect(page.locator("#nav")).not.toContainText("Finanza");
  await expect(page.locator("#nav")).not.toContainText("Utenti");
  await expect(page.locator("#nav")).not.toContainText("Tesserati");

  const snapshot = await page.evaluate(async () => {
    const response = await fetch("/api/state", { headers: { "X-Artyou-Role": "Docente" } });
    return { status: response.status, body: await response.json() };
  });
  expect(snapshot.status).toBe(200);
  expect(snapshot.body.actor.ruolo).toBe("Docente");
  expect(snapshot.body.state.ledger).toBeUndefined();
  expect(snapshot.body.state.referencePayments).toBeUndefined();
  expect(snapshot.body.state.showReceipts).toBeUndefined();
  expect(snapshot.body.state.courses.every((course) => course.docente === snapshot.body.actor.id)).toBe(true);
  const courseIds = new Set(snapshot.body.state.courses.map((course) => course.id));
  expect(snapshot.body.state.enrollments.every((enrollment) => courseIds.has(enrollment.corso))).toBe(true);

  const operations = await page.evaluate(async () => {
    const response = await fetch("/api/operations");
    return response.status;
  });
  expect(operations, "teacher cannot access administrator operations").toBe(403);

  const forbiddenWrite = await page.evaluate(async (revision) => {
    const response = await fetch("/api/records/courses", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Artyou-Role": "Docente" },
      body: JSON.stringify({ revision, record: {} }),
    });
    return response.status;
  }, snapshot.body.revision);
  expect(forbiddenWrite, "teacher cannot create or edit courses").toBe(403);

  for (const [label, hash] of [
    ["Corsi", "#courses"],
    ["Calendario", "#lessons"],
    ["Presenze", "#attendance"],
    ["Pagamenti", "#payments"],
  ]) {
    await page.locator("#nav a").filter({ hasText: label }).first().click();
    await expect(page).toHaveURL(new RegExp(hash.replace("#", "\\#")));
  }
});
