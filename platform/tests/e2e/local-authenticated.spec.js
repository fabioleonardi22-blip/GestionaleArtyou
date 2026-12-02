import { test, expect } from "@playwright/test";

const baseURL = process.env.PLAYWRIGHT_BASE_URL;
const adminEmail = process.env.E2E_ADMIN_EMAIL;
const adminPassword = process.env.E2E_ADMIN_PASSWORD;
const teacherEmail = process.env.E2E_TEACHER_EMAIL;
const teacherPassword = process.env.E2E_TEACHER_PASSWORD;
let e2eClientIpSequence = 10;

if (!baseURL || !adminEmail || !adminPassword || !teacherEmail || !teacherPassword) {
  throw new Error("PLAYWRIGHT_BASE_URL and isolated E2E administrator/teacher credentials are required");
}

const registrationPayload = (email, password) => ({
  email,
  password,
  passwordConfirm: password,
  firstName: "E2E",
  lastName: "Artyou",
  phone: "+390000000000",
  size: "M",
  year: "1",
  regulations: true,
  privacy: true,
  photo: true,
});

const signIn = async (page, area, email, password) => {
  // Ogni login usa un IP documentale distinto: il rate limit reale resta attivo,
  // ma gli accessi ripetuti dello stesso ruolo non esauriscono il budget tra test.
  const testClientIp = "198.51.100." + (++e2eClientIpSequence);
  if (testClientIp) await page.setExtraHTTPHeaders({ "X-Forwarded-For": testClientIp });
  await page.goto(baseURL + "/?area=" + area, { waitUntil: "domcontentloaded" });
  await page.locator("#access-area").selectOption(area);
  await page.locator('#auth-form input[name="email"]').fill(email);
  await page.locator('#auth-form input[name="password"]').fill(password);
  const responsePromise = page.waitForResponse(
    (response) => response.url().includes("/api/auth/sign-in/email") && response.request().method() === "POST",
    { timeout: 10000 },
  ).catch(() => null);
  await page.locator('#auth-form button[type="submit"]').click();
  const authResponse = await responsePromise;
  let responseInfo = "risposta sign-in non osservata";
  if (authResponse) {
    const raw = await authResponse.text().catch(() => "");
    let detail = "risposta non JSON";
    try {
      const body = JSON.parse(raw);
      detail = String(body.message || body.error || body.code || "nessun errore applicativo");
    } catch {}
    responseInfo = "HTTP " + authResponse.status() + " · " + detail;
  }
  try {
    await expect(page.locator("#workspace")).toBeVisible({ timeout: 15000 });
  } catch (error) {
    const message = await page.locator("#auth-form").innerText().catch(() => "form non disponibile");
    const status = await page.locator("#auth-status").innerText().catch(() => "stato login non disponibile");
    throw new Error(
      "Login failed for " + email + " in area " + area + ": " + message +
      " · " + responseInfo + " · stato UI: " + status + " · URL: " + page.url() + " | " + error.message,
    );
  }
};

const signOut = async (page) => {
  await Promise.all([
    page.waitForNavigation({ waitUntil: "domcontentloaded" }),
    page.locator("#logout").click(),
  ]);
  await expect(page.locator("#auth-form")).toBeVisible({ timeout: 10000 });
};

test("bootstrap administrator signs in and runs isolated operational checks", async ({ page, request }) => {
  const blockedSignup = await request.post(new URL("/api/register", baseURL).toString(), {
    data: registrationPayload("student-blocked@artyou.test", adminPassword),
    headers: { Origin: new URL(baseURL).origin },
  });
  expect(blockedSignup.status(), "public student registration remains closed").toBe(403);

  const signup = await request.post(new URL("/api/register", baseURL).toString(), {
    data: { ...registrationPayload(adminEmail, adminPassword), callbackURL: baseURL },
    headers: { Origin: new URL(baseURL).origin },
  });
  expect(signup.status(), "one-time bootstrap administrator is created only in disposable CI MySQL").toBeLessThan(300);
  const session = await request.get(new URL("/api/auth/get-session", baseURL).toString());
  expect(session.status()).toBe(200);
  expect((await session.json()).user.emailVerified).toBe(true);

  await signIn(page, "amministratore", adminEmail, adminPassword);
  const snapshot = await page.request.get(new URL("/api/state", baseURL).toString());
  expect(snapshot.status()).toBe(200);
  const state = await snapshot.json();
  expect(state.actor.ruolo).toBe("Amministratore");

  const response = await page.request.post(new URL("/api/beta-self-test", baseURL).toString(), {
    data: { revision: state.revision },
    headers: { Origin: new URL(baseURL).origin },
  });
  expect(response.status(), "administrator-only self-test runs only in isolated Beta").toBe(200);
  const report = await response.json();
  expect(report.passed, JSON.stringify(report.checks, null, 2)).toBe(true);
  expect(report.checks.map((item) => item.name)).toEqual([
    "Creazione campagna",
    "Richiesta tessera",
    "Creazione corso",
    "Iscrizione studente",
    "Calendario lezione",
    "Registrazione presenza",
    "Pagamento manuale",
    "Isolamento dati reali",
  ]);
  expect(report.checks.every((item) => item.ok)).toBe(true);

  for (const label of ["Corsi", "Tesserati", "Calendario", "Presenze", "Pagamenti", "Finanza"]) {
    await expect(page.locator("#nav")).toContainText(label);
  }
  for (const legacyLabel of ["Movimenti importati", "Report docenti importati", "Da riconciliare", "InfinityMundi"]) {
    await expect(page.locator("#nav")).not.toContainText(legacyLabel);
  }
});

test("teacher signs in with scoped courses and cannot use administrator operations", async ({ page }) => {
  await signIn(page, "docenti", teacherEmail, teacherPassword);
  await expect(page.locator("#identity")).toContainText("Docente");

  const response = await page.request.get(new URL("/api/state", baseURL).toString());
  expect(response.status()).toBe(200);
  const snapshot = await response.json();
  expect(snapshot.actor.ruolo).toBe("Docente");
  expect(snapshot.state.courses.length).toBeGreaterThan(0);
  expect(snapshot.state.courses.every((course) => course.docente === snapshot.actor.id)).toBe(true);
  expect(snapshot.state.ledger).toBeUndefined();
  expect(snapshot.state.referencePayments).toBeUndefined();
  expect(snapshot.state.showReceipts).toBeUndefined();

  const operations = await page.request.get(new URL("/api/operations", baseURL).toString());
  expect(operations.status(), "teacher cannot read administrator operations").toBe(403);
  const forbiddenWrite = await page.request.post(new URL("/api/records/courses", baseURL).toString(), {
    data: { revision: snapshot.revision, record: {} },
    headers: { Origin: new URL(baseURL).origin },
  });
  expect(forbiddenWrite.status(), "teacher cannot create or edit courses").toBe(403);

  for (const label of ["Corsi", "Calendario", "Presenze", "Pagamenti", "Report operativi"]) {
    await expect(page.locator("#nav")).toContainText(label);
  }
  for (const label of ["Finanza", "Utenti", "Tesserati", "Campagne", "Servizi e ripristino"]) {
    await expect(page.locator("#nav")).not.toContainText(label);
  }
});

test("student signs in, sees only the synthetic personal scenario, and can be cleaned up", async ({ page }) => {
  await signIn(page, "amministratore", adminEmail, adminPassword);
  const before = await page.request.get(new URL("/api/state", baseURL).toString());
  expect(before.status()).toBe(200);
  const beforeState = await before.json();

  const created = await page.request.post(new URL("/api/student-test-access", baseURL).toString(), {
    data: { action: "create", revision: beforeState.revision },
    headers: { Origin: new URL(baseURL).origin },
  });
  expect(created.status(), "temporary student provisioning is available only in isolated E2E mode").toBe(200);
  const credentials = await created.json();
  expect(credentials.email).toMatch(/^studente-test-/);
  expect(credentials.password).toBeTruthy();

  await signOut(page);
  await signIn(page, "allievi", credentials.email, credentials.password);
  await expect(page.locator("#identity")).toContainText("Membro");

  const response = await page.request.get(new URL("/api/state", baseURL).toString());
  expect(response.status()).toBe(200);
  const snapshot = await response.json();
  expect(snapshot.actor.ruolo).toBe("Membro");
  expect(snapshot.actor.testAccount).toBe(true);
  expect(snapshot.state.users).toHaveLength(1);
  expect(snapshot.state.users[0].id).toBe(snapshot.actor.id);
  expect(snapshot.state.courses.some((course) => course.id === "test-course" && course.testOnly === true)).toBe(true);
  expect(snapshot.state.enrollments).toHaveLength(1);
  expect(snapshot.state.enrollments[0]).toMatchObject({
    id: "test-enrollment",
    utente: snapshot.actor.id,
    corso: "test-course",
  });
  expect(snapshot.state.memberships).toHaveLength(1);
  expect(snapshot.state.memberships[0]).toMatchObject({
    id: "test-membership",
    utente: snapshot.actor.id,
    stato: "Attiva",
  });
  expect(snapshot.state.lessons.length).toBeGreaterThan(0);
  expect(snapshot.state.lessons.every((lesson) => lesson.id.startsWith("test-lesson-") && lesson.corso === "test-course")).toBe(true);
  expect(snapshot.state.attendance.length).toBeGreaterThan(0);
  expect(snapshot.state.attendance.every((item) => item.iscrizione === "test-enrollment")).toBe(true);
  expect(snapshot.state.payments.length).toBeGreaterThan(0);
  expect(snapshot.state.payments.every((payment) => payment.iscrizione === "test-enrollment")).toBe(true);
  expect(snapshot.dues).toHaveLength(1);

  const operations = await page.request.get(new URL("/api/operations", baseURL).toString());
  expect(operations.status(), "student cannot access administrator operations").toBe(403);
  const forbiddenWrite = await page.request.post(new URL("/api/records/courses", baseURL).toString(), {
    data: { revision: snapshot.revision, record: {} },
    headers: { Origin: new URL(baseURL).origin },
  });
  expect(forbiddenWrite.status(), "student cannot create or edit courses").toBe(403);
  const showBookings = await page.request.get(new URL("/api/my-show-bookings", baseURL).toString());
  expect(showBookings.status()).toBe(200);
  expect(await showBookings.json()).toMatchObject({ available: false, bookings: [] });

  for (const label of ["Elenco Corsi", "Tesseramento", "Le mie iscrizioni", "Il mio calendario"]) {
    await expect(page.locator("#nav")).toContainText(label);
  }
  for (const label of ["Finanza", "Utenti", "Report operativi", "Movimenti InfinityMundi", "Servizi e ripristino"]) {
    await expect(page.locator("#nav")).not.toContainText(label);
  }

  await signOut(page);
  await signIn(page, "amministratore", adminEmail, adminPassword);
  const adminState = await page.request.get(new URL("/api/state", baseURL).toString());
  const current = await adminState.json();
  const deleted = await page.request.post(new URL("/api/student-test-access", baseURL).toString(), {
    data: { action: "delete", revision: current.revision },
    headers: { Origin: new URL(baseURL).origin },
  });
  expect(deleted.status()).toBe(200);
  expect((await deleted.json()).deleted).toBe(true);
});


test("teacher records attendance for an assigned student and the student sees the persisted result", async ({ page }) => {
  await signIn(page, "amministratore", adminEmail, adminPassword);
  const initial = await page.request.get(new URL("/api/state", baseURL).toString());
  expect(initial.status()).toBe(200);
  const initialState = await initial.json();
  const teacher = initialState.state.users.find(
    (user) => String(user.email || "").toLowerCase() === teacherEmail.toLowerCase(),
  );
  expect(teacher, "the isolated teacher fixture exists in the registry").toBeTruthy();

  const createdStudent = await page.request.post(new URL("/api/student-test-access", baseURL).toString(), {
    data: { action: "create", revision: initialState.revision },
    headers: { Origin: new URL(baseURL).origin },
  });
  expect(createdStudent.status()).toBe(200);
  const studentCredentials = await createdStudent.json();

  const afterStudent = await page.request.get(new URL("/api/state", baseURL).toString());
  const studentState = await afterStudent.json();
  const student = studentState.state.users.find(
    (user) => String(user.email || "").toLowerCase() === studentCredentials.email.toLowerCase(),
  );
  expect(student, "the disposable student exists in the registry").toBeTruthy();

  const today = new Date().toISOString().slice(0, 10);
  const end = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const suffix = Date.now().toString();
  const courseId = "e2e-attendance-course-" + suffix;
  const enrollmentId = "e2e-attendance-enrollment-" + suffix;
  const lessonId = "e2e-attendance-lesson-" + suffix;

  const course = await page.request.post(new URL("/api/records/courses", baseURL).toString(), {
    data: {
      revision: studentState.revision,
      record: {
        id: courseId,
        nome: "Corso presenza E2E",
        sede: "Ambiente isolato",
        anno: "1",
        posti: 10,
        tessera: false,
        descrizione: "Fixture temporanea per verificare la presenza docente-allievo",
        inizio: today,
        fine: end,
        orario: "18:00",
        mensile: 75,
        treRate: 195,
        annuale: 570,
        giorni: "Lun",
        stato: "Pubblicato",
        docente: teacher.id,
        testOnly: true,
        fonte: "E2E attendance fixture",
      },
    },
    headers: { Origin: new URL(baseURL).origin },
  });
  expect(course.status(), await course.text()).toBe(200);

  const course2Id = "e2e-attendance-course-secondary-" + suffix;
  const afterFirstCourse = await page.request.get(new URL("/api/state", baseURL).toString());
  const firstCourseState = await afterFirstCourse.json();
  const secondCourse = await page.request.post(new URL("/api/records/courses", baseURL).toString(), {
    data: {
      revision: firstCourseState.revision,
      record: {
        id: course2Id,
        nome: "Corso destinazione E2E",
        sede: "Ambiente isolato",
        anno: "1",
        posti: 10,
        tessera: false,
        descrizione: "Secondo corso per testare la riassegnazione amministrativa",
        inizio: today,
        fine: end,
        orario: "19:00",
        mensile: 80,
        treRate: 210,
        annuale: 600,
        giorni: "Mar",
        stato: "Pubblicato",
        docente: teacher.id,
        testOnly: true,
        fonte: "E2E course assignment fixture",
      },
    },
    headers: { Origin: new URL(baseURL).origin },
  });
  expect(secondCourse.status(), await secondCourse.text()).toBe(200);

  const beforeRequestEdit = await page.request.get(new URL("/api/state", baseURL).toString());
  const requestEditState = await beforeRequestEdit.json();
  const studentRecord = requestEditState.state.users.find((item) => item.id === student.id);
  const requestCourseEdit = await page.request.post(new URL("/api/records/users", baseURL).toString(), {
    data: {
      revision: requestEditState.revision,
      record: { ...studentRecord, corsoRichiesto: courseId },
    },
    headers: { Origin: new URL(baseURL).origin },
  });
  expect(requestCourseEdit.status(), await requestCourseEdit.text()).toBe(200);
  const changedRequest = await page.request.get(new URL("/api/state", baseURL).toString());
  expect((await changedRequest.json()).state.users.find((item) => item.id === student.id).corsoRichiesto).toBe(courseId);

  const courseChoices = await page.request.get(new URL("/api/registration-courses", baseURL).toString());
  expect(courseChoices.status()).toBe(200);
  expect((await courseChoices.json()).courses.map((item) => item.id)).toEqual(
    expect.arrayContaining([courseId, course2Id]),
  );

  // La UI pubblica presenta entrambi i corsi nel menu, ma il test non apre la registrazione reale.
  await signOut(page);
  await page.locator("#register").click();
  await expect(page.locator("#registration-course option[value=\"" + courseId + "\"]")).toHaveCount(1);
  await expect(page.locator("#registration-course option[value=\"" + course2Id + "\"]")).toHaveCount(1);
  await signIn(page, "amministratore", adminEmail, adminPassword);

  const afterCourse = await page.request.get(new URL("/api/state", baseURL).toString());
  const courseState = await afterCourse.json();
  const enrollment = await page.request.post(new URL("/api/records/enrollments", baseURL).toString(), {
    data: {
      revision: courseState.revision,
      record: {
        id: enrollmentId,
        utente: student.id,
        corso: courseId,
        piano: "Mensile",
        inizio: today,
        sospesa: false,
        scadenze: [{ data: today, importo: 75 }],
        testOnly: true,
        fonte: "E2E attendance fixture",
      },
    },
    headers: { Origin: new URL(baseURL).origin },
  });
  expect(enrollment.status(), await enrollment.text()).toBe(200);

  // L'amministratore può cambiare la destinazione dello studente prima dell'avvio delle lezioni.
  const afterEnrollment = await page.request.get(new URL("/api/state", baseURL).toString());
  const enrollmentState = await afterEnrollment.json();
  const enrollmentRecord = enrollmentState.state.enrollments.find((item) => item.id === enrollmentId);
  expect(enrollmentRecord).toBeTruthy();
  const reassigned = await page.request.post(new URL("/api/records/enrollments", baseURL).toString(), {
    data: {
      revision: enrollmentState.revision,
      record: { ...enrollmentRecord, corso: course2Id },
    },
    headers: { Origin: new URL(baseURL).origin },
  });
  expect(reassigned.status(), await reassigned.text()).toBe(200);

  await signOut(page);
  await signIn(page, "docenti", teacherEmail, teacherPassword);
  const teacherStateResponse = await page.request.get(new URL("/api/state", baseURL).toString());
  expect(teacherStateResponse.status()).toBe(200);
  const teacherState = await teacherStateResponse.json();
  expect(teacherState.state.courses.some((item) => item.id === course2Id)).toBe(true);
  expect(teacherState.state.enrollments.some((item) => item.id === enrollmentId)).toBe(true);

  const lesson = await page.request.post(new URL("/api/records/lessons", baseURL).toString(), {
    data: {
      revision: teacherState.revision,
      record: { id: lessonId, corso: course2Id, data: today, stato: "Confermata", testOnly: true },
    },
    headers: { Origin: new URL(baseURL).origin },
  });
  expect(lesson.status(), await lesson.text()).toBe(200);

  const afterLesson = await page.request.get(new URL("/api/state", baseURL).toString());
  const lessonState = await afterLesson.json();
  const marked = await page.request.post(new URL("/api/attendance", baseURL).toString(), {
    data: { revision: lessonState.revision, lezione: lessonId, iscrizione: enrollmentId, presente: true },
    headers: { Origin: new URL(baseURL).origin },
  });
  expect(marked.status(), await marked.text()).toBe(200);

  const afterAttendance = await page.request.get(new URL("/api/state", baseURL).toString());
  const attendanceState = await afterAttendance.json();
  expect(attendanceState.state.attendance).toContainEqual(
    expect.objectContaining({ lezione: lessonId, iscrizione: enrollmentId, presente: true }),
  );

  const payment = await page.request.post(new URL("/api/payment", baseURL).toString(), {
    data: {
      revision: attendanceState.revision,
      iscrizione: enrollmentId,
      importo: 80,
      metodo: "Contanti",
      note: "Pagamento registrato dal docente nel test E2E",
      requestId: "e2e-payment-" + suffix,
    },
    headers: { Origin: new URL(baseURL).origin },
  });
  expect(payment.status(), await payment.text()).toBe(200);

  const persisted = await page.request.get(new URL("/api/state", baseURL).toString());
  const persistedState = await persisted.json();
  expect(persistedState.state.payments).toContainEqual(
    expect.objectContaining({ iscrizione: enrollmentId, importo: 80, metodo: "Contanti" }),
  );

  await signOut(page);
  await signIn(page, "allievi", studentCredentials.email, studentCredentials.password);
  const studentView = await page.request.get(new URL("/api/state", baseURL).toString());
  expect(studentView.status()).toBe(200);
  const visible = await studentView.json();
  expect(visible.state.courses.some((item) => item.id === course2Id)).toBe(true);
  expect(visible.state.lessons.some((item) => item.id === lessonId)).toBe(true);
  expect(visible.state.attendance).toContainEqual(
    expect.objectContaining({ lezione: lessonId, iscrizione: enrollmentId, presente: true }),
  );
  expect(visible.state.payments).toContainEqual(
    expect.objectContaining({ iscrizione: enrollmentId, importo: 80, metodo: "Contanti" }),
  );

  await signOut(page);
  await signIn(page, "amministratore", adminEmail, adminPassword);
  const finalState = await page.request.get(new URL("/api/state", baseURL).toString());
  const currentState = await finalState.json();
  const removed = await page.request.post(new URL("/api/student-test-access", baseURL).toString(), {
    data: { action: "delete", revision: currentState.revision },
    headers: { Origin: new URL(baseURL).origin },
  });
  expect(removed.status()).toBe(200);
  expect((await removed.json()).deleted).toBe(true);
});
