import { test, expect } from "@playwright/test";

const baseURL = process.env.PLAYWRIGHT_BASE_URL;
const adminEmail = process.env.E2E_ADMIN_EMAIL;
const adminPassword = process.env.E2E_ADMIN_PASSWORD;
const teacherEmail = process.env.E2E_TEACHER_EMAIL || "docente.beta@example.com";
const teacherPassword = process.env.E2E_TEACHER_PASSWORD || "E2E-Only-Teacher-Password-2026!";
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


test("Docente can sign in independently with scoped access", async ({ page, request }) => {
  // Bootstrap the administrator in this isolated browser test, then provision
  // a separate auth identity through a clean API request context (no admin cookies).
  await page.goto(baseURL + "/?area=amministratore", { waitUntil: "domcontentloaded" });
  await page.locator("#access-area").selectOption("amministratore");
  await page.locator('#auth-form input[name="email"]').fill(adminEmail);
  await page.locator('#auth-form input[name="password"]').fill(adminPassword);
  await page.locator('#auth-form button[type="submit"]').click();
  await expect(page.locator("#workspace")).toBeVisible({ timeout: 15000 });

  const signup = await request.post(new URL("/api/auth/sign-up/email", baseURL).toString(), {
    data: {
      name: "E2E Teacher",
      email: teacherEmail,
      password: teacherPassword,
      callbackURL: baseURL,
    },
  });
  expect(
    signup.status(),
    "create a separate teacher authentication identity: " + (await signup.text()).slice(0, 300),
  ).toBeLessThan(300);

  const currentState = await page.evaluate(async () => {
    const response = await fetch("/api/state");
    return response.json();
  });
  let teacher = currentState.state.users.find((user) =>
    user.email?.toLowerCase() === teacherEmail.toLowerCase() && user.ruolo === "Docente"
  );
  if (!teacher) {
    const seeded = await page.evaluate(async (revision) => {
      const response = await fetch("/api/beta-self-test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ revision }),
      });
      return { status: response.status, body: await response.json() };
    }, currentState.revision);
    expect(seeded.status, "seed isolated teacher/course fixtures").toBe(200);
    const refreshed = await page.evaluate(async () => (await fetch("/api/state")).json());
    teacher = refreshed.state.users.find((user) =>
      user.email?.toLowerCase() === teacherEmail.toLowerCase() && user.ruolo === "Docente"
    );
  }
  expect(teacher, "the isolated workflow must provide a Docente registry profile").toBeTruthy();

  const signup = await request.post(new URL("/api/auth/sign-up/email", baseURL).toString(), {
    data: {
      name: "Docente Beta",
      email: teacherEmail,
      password: teacherPassword,
      callbackURL: baseURL,
    },
  });
  expect(
    signup.status(),
    "create a separate teacher authentication identity: " + (await signup.text()).slice(0, 300),
  ).toBeLessThan(300);

  await Promise.all([
    page.waitForNavigation({ waitUntil: "domcontentloaded" }),
    page.locator("#logout").click(),
  ]);
  await expect(page.locator("#auth-form")).toBeVisible({ timeout: 10000 });
  await page.goto(baseURL + "/?area=docenti", { waitUntil: "domcontentloaded" });
  await page.locator("#access-area").selectOption("docenti");
  await page.locator('#auth-form input[name="email"]').fill(teacherEmail);
  await page.locator('#auth-form input[name="password"]').fill(teacherPassword);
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
  expect(snapshot.body.state.courses.every((course) => course.docente === snapshot.body.actor.id)).toBe(true);
  const courseIds = new Set(snapshot.body.state.courses.map((course) => course.id));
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
  await expect(page.locator("#workspace")).toBeVisible({ timeout: 15000 });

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

  await expect(page.locator("#workspace")).toBeVisible({ timeout: 15000 });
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
