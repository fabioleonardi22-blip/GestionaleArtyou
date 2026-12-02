// Account Docente di collaudo per la sola Beta (ARTYOU_ENV=beta).
// Non tocca la registrazione pubblica né l'attivazione degli account reali: è uno script una tantum,
// attivo solo con BETA_TEACHER_TEST_ENABLED=true, che riguarda esclusivamente l'email fissa qui sotto.
// La password arriva da BETA_TEACHER_TEST_PASSWORD (minimo 12 caratteri) e non viene mai scritta nei log.
import { randomUUID } from "node:crypto";
import {
  checkNewPassword,
  replaceCredentials,
  issueActivationCode,
  redeemActivationCode,
} from "./activation-codes.js";

export const TEACHER_TEST_EMAIL = "docente-test-a1b2c3d4e5@example.com";
export const TEACHER_TEST_USER_ID = "teacher-test-account";
export const TEACHER_TEST_COURSES = [
  { id: "teacher-test-course-a", nome: "TEST · Corso dimostrativo Docente A" },
  { id: "teacher-test-course-b", nome: "TEST · Corso dimostrativo Docente B" },
];

export function guard(env = process.env) {
  if (env.BETA_TEACHER_TEST_ENABLED !== "true") return "disattivato";
  if (env.ARTYOU_ENV !== "beta") return "ARTYOU_ENV non è beta";
  if (env.ARTYOU_E2E_TEST_MODE !== "true") return "non è un job E2E isolato";
  if (env.BETA_SHARED_DB === "true") return "database beta condiviso: nessuna azione";
  if (env.EMAIL_DELIVERY_ENABLED === "true") return "invio email attivo: nessuna azione";
  if (String(env.STRIPE_SECRET_KEY || "").startsWith("sk_live_"))
    return "chiave Stripe live presente: nessuna azione";
  const passwordError = checkNewPassword(env.BETA_TEACHER_TEST_PASSWORD);
  if (passwordError) return "password temporanea non valida";
  return "";
}

// Aggiunge (o riallinea) utente e due corsi TEST, senza studenti, iscrizioni o pagamenti.
export function applyTeacherFixture(state, now = new Date()) {
  state.users ??= [];
  state.courses ??= [];
  const sameEmail = state.users.filter(
    (u) =>
      String(u.email || "")
        .trim()
        .toLowerCase() === TEACHER_TEST_EMAIL,
  );
  if (sameEmail.some((u) => u.id !== TEACHER_TEST_USER_ID || u.testOnly !== true))
    throw new Error("Email già presente nell'anagrafica come account non di collaudo: nessuna modifica");
  for (const course of TEACHER_TEST_COURSES) {
    const existing = state.courses.find((c) => c.id === course.id);
    if (existing && existing.testOnly !== true) throw new Error("Corso di collaudo in conflitto: nessuna modifica");
  }
  const iso = now.toISOString();
  const day = iso.slice(0, 10);
  state.users = state.users.filter((u) => u.id !== TEACHER_TEST_USER_ID);
  state.users.push({
    id: TEACHER_TEST_USER_ID,
    nome: "Docente Test Artyou",
    email: TEACHER_TEST_EMAIL,
    ruolo: "Docente",
    anno: "",
    telefono: "",
    taglia: "",
    testOnly: true,
    fonte: "Account di collaudo docente",
  });
  const ids = new Set(TEACHER_TEST_COURSES.map((c) => c.id));
  state.courses = state.courses.filter((c) => !ids.has(c.id));
  for (const course of TEACHER_TEST_COURSES)
    state.courses.push({
      id: course.id,
      nome: course.nome,
      sede: "Ambiente Beta · solo collaudo",
      anno: "1",
      posti: 0,
      tessera: false,
      descrizione: "Corso dimostrativo senza studenti reali, creato solo per collaudare il ruolo Docente.",
      inizio: day,
      fine: day,
      orario: "00:00",
      mensile: 0,
      treRate: 0,
      annuale: 0,
      giorni: "—",
      stato: "Bozza",
      docente: TEACHER_TEST_USER_ID,
      fonte: "Account di collaudo docente",
      testOnly: true,
    });
  state.audit ??= [];
  state.audit.push({
    id: randomUUID(),
    tipo: "collaudo",
    azione: "account docente di collaudo predisposto (Beta)",
    data: iso,
    registratoDa: "beta-bootstrap",
    recordId: TEACHER_TEST_USER_ID,
  });
}

// Conteggi senza dati personali, utili per riconoscere l'ambiente nei log di deploy.
const summarize = (state) =>
  `utenti=${(state.users || []).length} corsi=${(state.courses || []).length} iscrizioni=${(state.enrollments || []).length}`;

export async function provisionTeacherTestAccount({ env = process.env, log = console.log } = {}) {
  const blocked = guard(env);
  if (blocked) {
    if (blocked !== "disattivato") log("Account docente di collaudo non creato: " + blocked);
    return { skipped: true, reason: blocked };
  }
  const { auth } = await import("./auth.js");
  const { db, table, mutate, readState } = await import("./store.js");
  const password = env.BETA_TEACHER_TEST_PASSWORD;
  const hash = await (await auth().$context).password.hash(password);
  const before = (await readState()).state;
  log("Stato Beta prima: " + summarize(before));
  // Account di autenticazione: stessa API della registrazione, nessuna email (invio disattivo).
  const [existing] = await db().execute("SELECT id FROM " + table("ag_auth_user") + " WHERE email=?", [
    TEACHER_TEST_EMAIL,
  ]);
  let accountId = existing[0]?.id;
  if (!accountId) {
    const signup = await auth().api.signUpEmail({
      body: { name: "Docente Test Artyou", email: TEACHER_TEST_EMAIL, password },
    });
    accountId = signup?.user?.id;
    if (!accountId) throw new Error("Creazione account di autenticazione non riuscita");
  }
  // Dati e attivazione con codice monouso come nell'attivazione reale: il codice viene emesso e riscattato
  // nella stessa transazione, che imposta la password e verifica l'account. Il codice non esce da qui.
  await mutate(undefined, async (state, { connection }) => {
    applyTeacherFixture(state);
    const { code } = issueActivationCode(state, {
      accountId,
      email: TEACHER_TEST_EMAIL,
      userId: TEACHER_TEST_USER_ID,
      actorId: "beta-bootstrap",
    });
    const out = redeemActivationCode(state, { email: TEACHER_TEST_EMAIL, code });
    if (!out.ok) throw new Error("Riscatto del codice di attivazione non riuscito");
    await replaceCredentials(connection, table, accountId, hash);
    await connection.execute(
      "UPDATE " + table("ag_auth_user") + " SET emailVerified=1,updatedAt=CURRENT_TIMESTAMP WHERE id=?",
      [accountId],
    );
  });
  const after = (await readState()).state;
  log("Account docente di collaudo pronto. Stato Beta dopo: " + summarize(after));
  return { skipped: false, accountId };
}
