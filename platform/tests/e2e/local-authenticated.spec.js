import { test, expect } from "@playwright/test";

const baseURL = process.env.PLAYWRIGHT_BASE_URL;
const adminEmail = process.env.E2E_ADMIN_EMAIL;
const adminPassword = process.env.E2E_ADMIN_PASSWORD;
if (!baseURL || !adminEmail || !adminPassword) {
  throw new Error("PLAYWRIGHT_BASE_URL, E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD are required");
}

test("isolated bootstrap administrator can sign in and inspect operational sections", async ({ page, request }) => {
  const blockedStudentSignup = await request.post(new URL("/api/register", baseURL).toString(), {
    data: { email: "student-blocked@artyou.test", password: adminPassword, passwordConfirm: adminPassword },
    headers: { Origin: new URL(baseURL).origin },
  });
  expect(blockedStudentSignup.status(), "public student registration stays closed during bootstrap").toBe(403);

  const signup = await request.post(new URL("/api/register", baseURL).toString(), {
    data: {
      email: adminEmail,
      password: adminPassword,
      passwordConfirm: adminPassword,
      callbackURL: baseURL,
    },
    headers: { Origin: new URL(baseURL).origin },
  });
  expect(signup.status(), "create the one-time bootstrap administrator in the disposable CI database").toBeLessThan(300);
  const bootstrapSession = await request.get(new URL("/api/auth/get-session", baseURL).toString());
  expect(bootstrapSession.status()).toBe(200);
  expect((await bootstrapSession.json()).user.emailVerified).toBe(true);

  await page.goto(baseURL, { waitUntil: "domcontentloaded" });
  await page.locator("#access-area").selectOption("amministratore");
  await page.locator('#auth-form input[name="email"]').fill(adminEmail);
  await page.locator('#auth-form input[name="password"]').fill(adminPassword);
  await page.locator('#auth-form button[type="submit"]').click();

  await expect(page.locator("#workspace")).toBeVisible({ timeout: 15000 });
  await expect(page.locator("#nav")).toContainText("Corsi", { timeout: 15000 });
  for (const legacyLabel of ["Movimenti importati", "Report docenti importati", "Da riconciliare"]) {
    await expect(page.locator("#nav")).not.toContainText(legacyLabel);
  }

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
  expect(roleReport.passed, JSON.stringify(roleReport.checks, null, 2)).toBe(true);
  expect(roleReport.checks.map((item) => item.name)).toEqual([
    "Creazione campagna",
    "Richiesta tessera",
    "Creazione corso",
    "Iscrizione studente",
    "Calendario lezione",
    "Registrazione presenza",
    "Pagamento manuale",
    "Ricevuta per pagamento manuale corso",
    "Ricevuta per tesseramento manuale",
    "Iscrizione duplicata rifiutata",
    "Ripetere la presenza aggiorna il record senza duplicarlo",
    "Pagamento con frazioni inferiori al centesimo rifiutato",
    "Docente non può registrare presenze nel corso di un altro docente",
    "Isolamento dati reali",
  ]);
  expect(roleReport.checks.every((item) => item.ok)).toBe(true);

  for (const section of ["Corsi", "Tesserati", "Calendario", "Presenze", "Pagamenti", "Finanza", "Report operativi"]) {
    await expect(page.locator("#nav")).toContainText(section);
  }
  await page.locator('#nav a[data-kind="finance"]').first().evaluate((link) => link.click());
  await expect(page.locator("#view")).not.toContainText("InfinityMundi");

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
  await page.goto(baseURL + "/?area=amministratore", { waitUntil: "domcontentloaded" });
  await page.locator("#access-area").selectOption("amministratore");
  await page.locator('#auth-form input[name="email"]').fill(adminEmail);
  await page.locator('#auth-form input[name="password"]').fill(adminPassword);
  await page.locator('#auth-form button[type="submit"]').click();
  await expect(page.locator("#workspace")).toBeVisible({ timeout: 15000 });

  const adminSnapshot = await page.evaluate(async () => (await fetch("/api/state")).json());
  const provisioned = await page.evaluate(async (revision) => {
    const response = await fetch("/api/teacher-test-access", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ revision }),
    });
    return { status: response.status, body: await response.json() };
  }, adminSnapshot.revision);
  expect(provisioned.status, "provision a separate Docente account and course in isolated CI").toBe(200);
  expect(provisioned.body.email).toMatch(/^docente-test-/);
  expect(provisioned.body.password).toBeTruthy();


  await Promise.all([
    page.waitForNavigation({ waitUntil: "domcontentloaded" }),
    page.locator("#logout").click(),
  ]);
  await expect(page.locator("#auth-form")).toBeVisible({ timeout: 10000 });
  await page.goto(baseURL + "/?area=docenti", { waitUntil: "domcontentloaded" });
  await page.locator("#access-area").selectOption("docenti");
  await page.locator('#auth-form input[name="email"]').fill(provisioned.body.email);
  await page.locator('#auth-form input[name="password"]').fill(provisioned.body.password);
  await page.locator('#auth-form button[type="submit"]').click();

  await expect(page.locator("#workspace")).toBeVisible({ timeout: 15000 });
  await expect(page.locator("#identity")).toContainText("Docente", { timeout: 15000 });
  for (const label of ["Corsi", "Calendario", "Presenze", "Pagamenti", "Report operativi"]) {
    await expect(page.locator("#nav")).toContainText(label);
  }
  for (const label of ["Finanza", "Utenti", "Tesserati", "Campagne", "Servizi e ripristino"]) {
    await expect(page.locator("#nav")).not.toContainText(label);
  }

  const snapshot = await page.evaluate(async () => {
    const response = await fetch("/api/state");
    return { status: response.status, body: await response.json() };
  });
  expect(snapshot.status).toBe(200);
  expect(snapshot.body.actor.ruolo).toBe("Docente");
  expect(snapshot.body.state.ledger).toBeUndefined();
  expect(snapshot.body.state.referencePayments).toBeUndefined();
  expect(snapshot.body.state.showReceipts).toBeUndefined();
  expect(snapshot.body.state.courses.length).toBeGreaterThan(0);
  expect(snapshot.body.state.courses.every((course) => course.docente === snapshot.body.actor.id)).toBe(true);
  const courseIds = new Set(snapshot.body.state.courses.map((course) => course.id));
  expect(snapshot.body.state.lessons.every((lesson) => courseIds.has(lesson.corso))).toBe(true);
  expect(snapshot.body.state.enrollments.every((enrollment) => courseIds.has(enrollment.corso))).toBe(true);

  const operations = await page.evaluate(async () => (await fetch("/api/operations")).status);
  expect(operations, "teacher cannot access administrator operations").toBe(403);
  const forbiddenWrite = await page.evaluate(async (revision) => {
    const response = await fetch("/api/records/courses", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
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

test("Studente can sign in independently with personal data only", async ({ page }) => {
  await page.goto(baseURL + "/?area=amministratore", { waitUntil: "domcontentloaded" });
  await page.locator("#access-area").selectOption("amministratore");
  await page.locator('#auth-form input[name="email"]').fill(adminEmail);
  await page.locator('#auth-form input[name="password"]').fill(adminPassword);
  await page.locator('#auth-form button[type="submit"]').click();
  await expect(
    page.locator("#workspace"),
    "bootstrap administrator login failed in student setup: " + (await page.locator("#auth-status").textContent()),
  ).toBeVisible({ timeout: 15000 });

  const adminSnapshot = await page.evaluate(async () => {
    const response = await fetch("/api/state");
    return response.json();
  });
  const provisioned = await page.evaluate(async (revision) => {
    const response = await fetch("/api/student-test-access", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ revision }),
    });
    return { status: response.status, body: await response.json() };
  }, adminSnapshot.revision);
  expect(provisioned.status, "provision an isolated student test account").toBe(200);
  expect(provisioned.body.email).toMatch(/^studente-test-/);
  expect(provisioned.body.password).toBeTruthy();

  // The browser login below is the authoritative end-to-end credential check.
  // Avoid consuming a second sign-in attempt through a separate API request context.

  await Promise.all([
    page.waitForNavigation({ waitUntil: "domcontentloaded" }),
    page.locator("#logout").click(),
  ]);
  await expect(page.locator("#auth-form")).toBeVisible({ timeout: 10000 });
  await page.goto(baseURL + "/?area=allievi", { waitUntil: "domcontentloaded" });
  await page.locator("#access-area").selectOption("allievi");
  await page.locator('#auth-form input[name="email"]').fill(provisioned.body.email);
  await page.locator('#auth-form input[name="password"]').fill(provisioned.body.password);
  await page.locator('#auth-form button[type="submit"]').click();

  await expect(
    page.locator("#workspace"),
    "student UI login failed: " + (await page.locator("#auth-status").textContent()),
  ).toBeVisible({ timeout: 15000 });
  await expect(page.locator("#identity")).toContainText("Membro", { timeout: 15000 });
  for (const label of ["Elenco Corsi", "Tesseramento", "Le mie iscrizioni", "Il mio calendario"]) {
    await expect(page.locator("#nav")).toContainText(label);
  }
  for (const label of ["Finanza", "Utenti", "Report operativi", "Movimenti InfinityMundi", "Servizi e ripristino"]) {
    await expect(page.locator("#nav")).not.toContainText(label);
  }

  const snapshot = await page.evaluate(async () => {
    const response = await fetch("/api/state");
    return { status: response.status, body: await response.json() };
  });
  expect(snapshot.status).toBe(200);
  expect(snapshot.body.actor.ruolo).toBe("Membro");
  expect(snapshot.body.actor.testAccount).toBe(true);
  // Require a populated, internally consistent student scenario: empty arrays
  // must not make the privacy assertions pass vacuously.
  expect(snapshot.body.state.courses.some((course) => course.id === "test-course" && course.testOnly === true)).toBe(true);
  expect(snapshot.body.state.enrollments).toHaveLength(1);
  expect(snapshot.body.state.enrollments[0]).toMatchObject({ id: "test-enrollment", utente: snapshot.body.actor.id, corso: "test-course" });
  expect(snapshot.body.state.memberships).toHaveLength(1);
  expect(snapshot.body.state.memberships[0]).toMatchObject({ id: "test-membership", utente: snapshot.body.actor.id, stato: "Attiva" });
  expect(snapshot.body.state.lessons.length).toBeGreaterThan(0);
  expect(snapshot.body.state.lessons.every((lesson) => lesson.corso === "test-course" && lesson.testOnly === true)).toBe(true);
  expect(snapshot.body.state.attendance.length).toBeGreaterThan(0);
  expect(snapshot.body.state.attendance.every((item) => item.iscrizione === "test-enrollment")).toBe(true);
  expect(snapshot.body.state.payments.length).toBeGreaterThan(0);
  expect(snapshot.body.state.payments.every((payment) => payment.iscrizione === "test-enrollment")).toBe(true);
  expect(snapshot.body.state.receipts).toHaveLength(1);
  expect(snapshot.body.state.receipts[0]).toMatchObject({
    id: "test-receipt-1",
    number: "ART-TEST-00001",
  });
  const receiptPdf = await page.evaluate(async () => {
    const response = await fetch("/api/my-receipts/test-receipt-1.pdf");
    return {
      status: response.status,
      type: response.headers.get("content-type"),
      signature: Array.from(new Uint8Array(await response.arrayBuffer()).slice(0, 8)),
    };
  });
  expect(receiptPdf.status).toBe(200);
  expect(receiptPdf.type).toContain("application/pdf");
  expect(receiptPdf.signature).toEqual([37, 80, 68, 70, 45, 49, 46, 52]);
  const receiptList = await page.evaluate(async () => {
    const response = await fetch("/api/my-receipts");
    return { status: response.status, body: await response.json() };
  });
  expect(receiptList.status).toBe(200);
  expect(receiptList.body.receipts).toHaveLength(1);
  expect(receiptList.body.receipts[0]).toMatchObject({
    id: "test-receipt-1",
    number: "ART-TEST-00001",
    amountCents: 7500,
    emailAvailable: true,
  });
  await page.locator('#nav a[href="#payments"]').click();
  await expect(page).toHaveURL(/#payments/);
  await expect(page.locator("#view")).toContainText("Le mie ricevute");
  await expect(page.locator("#view")).toContainText("ART-TEST-00001");
  await expect(page.locator("#view")).toContainText("Scarica PDF");
  await expect(page.locator("#view")).toContainText("Invia / riprova email");
  const testEmailAttempt = await page.evaluate(async () => {
    const response = await fetch("/api/my-receipts/test-receipt-1/send", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    return response.status;
  });
  expect(testEmailAttempt).toBe(503);
  expect(snapshot.body.dues).toHaveLength(1);
  const showBookings = await page.evaluate(async () => {
    const response = await fetch("/api/my-show-bookings");
    return { status: response.status, body: await response.json() };
  });
  expect(showBookings.status).toBe(200);
  expect(showBookings.body.available).toBe(false);
  expect(showBookings.body.bookings).toEqual([]);
  expect(snapshot.body.state.ledger).toBeUndefined();
  expect(snapshot.body.state.referencePayments).toBeUndefined();
  expect(snapshot.body.state.showReceipts).toBeUndefined();
  expect(snapshot.body.state.users.every((user) => user.id === snapshot.body.actor.id)).toBe(true);
  expect(snapshot.body.state.enrollments.every((enrollment) => enrollment.utente === snapshot.body.actor.id)).toBe(true);
  expect(snapshot.body.state.memberships.every((membership) => membership.utente === snapshot.body.actor.id)).toBe(true);
  const enrollmentIds = new Set(snapshot.body.state.enrollments.map((enrollment) => enrollment.id));
  expect(snapshot.body.state.payments.every((payment) => enrollmentIds.has(payment.iscrizione))).toBe(true);

  const operations = await page.evaluate(async () => (await fetch("/api/operations")).status);
  expect(operations, "student cannot access administrator operations").toBe(403);
  const forbiddenWrite = await page.evaluate(async (revision) => {
    const response = await fetch("/api/records/courses", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ revision, record: {} }),
    });
    return response.status;
  }, snapshot.body.revision);
  expect(forbiddenWrite, "student cannot create or edit courses").toBe(403);

  for (const [label, hash] of [
    ["Elenco Corsi", "#courses"],
    ["Le mie iscrizioni", "#enrollments"],
    ["Il mio calendario", "#lessons"],
    ["Tesseramento", "#memberships"],
  ]) {
    await page.locator("#nav a").filter({ hasText: label }).first().click();
    await expect(page).toHaveURL(new RegExp(hash.replace("#", "\\#")));
  }
});
