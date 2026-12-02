import statutoArtyou from "./lib/statuto-artyou.js";
import { portalOriginFor } from "./public/portal-origin.js";
import { registrationContext, registrationInput } from "./lib/registration.js";
import {
  consultationMode,
  consultationMessage,
  consultationRequestAllowed,
} from "./public/consultation.js";
import express from "express";
import { activationTarget, ACTIVATABLE_ROLES } from "./lib/account-activation.js";
import {
  issueActivationCode,
  redeemActivationCode,
  checkNewPassword,
  replaceCredentials,
} from "./lib/activation-codes.js";
import { financeAction } from "./lib/finance.js";
import { rendicontoAction } from "./lib/rendiconto-actions.js";
import { toNodeHandler, fromNodeHeaders } from "better-auth/node";
import { auth, emailEnabled, signupBlocked } from "./lib/auth.js";
import {
  actorLabel,
  recordStripeEventAndCancelReminders,
  reconcileOpenReminders,
  reminderOverview,
  requestManualReminder,
  setAutoEnabled,
} from "./lib/payment-reminders.js";
import { reminderConfig, romeClock } from "./lib/payment-reminder-rules.js";
import {
  db,
  readState,
  mutate,
  importState,
  table,
  ensureBetaStorage,
  betaMode,
  sharedBetaMode,
  checkRelationalCopy,
  rebuildRelationalCopy,
} from "./lib/store.js";
import { changeAccessRole } from "./lib/access-roles.js";
import {
  actorFor,
  allowed,
  visibleState,
  checkOrigin,
  applicationOrigins,
  HttpError,
} from "./lib/access.js";
import { stripeWebhookErrorStatus } from "./lib/stripe-webhook-errors.js";
import {
  enroll,
  attendance,
  cashPayment,
  membership,
  saveRecord,
  courseAction,
  updateProfile,
} from "./lib/workflows.js";
import {
  stripe,
  reserveMembershipCheckout,
  finishMembershipCheckout,
  reserveEnrollmentCheckout,
  finishEnrollmentCheckout,
  recordStripeEvent,
  finishPayPalOrder,
  recordPayPalCapture,
  recordPayPalWebhookEvent,
} from "./lib/payments.js";
import { membershipAction, verifyMembership } from "./public/memberships.js";
import { operationalReport } from "./public/reports.js";
import { archiveQuality } from "./public/quality.js";
import { randomUUID } from "node:crypto";
import { enrollmentDues } from "./public/dues.js";
import { operationalState, isReferencePayment } from "./public/money-sources.js";
import {
  calendarAction,
  composeCommunication,
  documentAction,
  canReadDocument,
  registerPlan,
  OperationError,
} from "./public/actions.js";
import {
  uploadDocument,
  documentBytes,
  cleanupDocument,
} from "./lib/documents.js";
import { Readable } from "node:stream";
import { sendEmail } from "./lib/auth.js";
import { fetchSiteBookings } from "./lib/site-bookings.js";
import { fileURLToPath } from "node:url";
import {
  readiness,
  encryptBackup,
  prepareRestore,
  claimDraft,
  settleDraft,
} from "./lib/operations.js";
import {
  mirrorImport,
  reconcileMirrorMovement,
  reconcileMirrorRoster,
} from "./lib/mirror-import.js";
import { mergeMirrorUsers } from "./lib/mirror-users.js";

import { createDatabaseBackup, verifyDatabaseBackup } from "./lib/database-backups.js";
import { savePrivateDatabaseBackup, verifyPrivateDatabaseBackup } from "./lib/database-backup-vault.js";
import { previewCleanStart, buildCleanStartState } from "./lib/clean-start.js";


import { legacyMirrorEnabled, requireLegacyMirrorEnabled } from "./lib/legacy-mirror-access.js";
import { canEditRegistry, checkRegistryUnchangedOrEditor } from "./lib/registry-editors.js";
function studentTestScenario(state, userId) {
  const copy = structuredClone(state),
    today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" }),
    year = Number(today.slice(0, 4)),
    month = Number(today.slice(5, 7));
  const iso = (y, m, d = 1) => {
    const date = new Date(Date.UTC(y, m - 1, d, 12));
    return date.toISOString().slice(0, 10);
  };
  const start = iso(year, month, 1),
    end = iso(year + (month + 8 > 12 ? 1 : 0), ((month + 8 - 1) % 12) + 1, 28);
  const campaignId = "test-campaign",
    courseId = "test-course",
    enrollmentId = "test-enrollment",
    membershipId = "test-membership";
  copy.campaigns = Array.isArray(copy.campaigns) ? copy.campaigns : [];
  copy.memberships = Array.isArray(copy.memberships) ? copy.memberships : [];
  copy.membershipPayments = Array.isArray(copy.membershipPayments)
    ? copy.membershipPayments
    : [];
  copy.courses = Array.isArray(copy.courses) ? copy.courses : [];
  copy.enrollments = Array.isArray(copy.enrollments) ? copy.enrollments : [];
  copy.lessons = Array.isArray(copy.lessons) ? copy.lessons : [];
  copy.attendance = Array.isArray(copy.attendance) ? copy.attendance : [];
  copy.payments = Array.isArray(copy.payments) ? copy.payments : [];
  copy.campaigns.push({
    id: campaignId,
    nome: "Tesseramento 2026/2027 · TEST",
    descrizione: "Scenario di collaudo isolato",
    importo: 30,
    valuta: "EUR",
    inizio: iso(year, 1, 1),
    fine: iso(year + 1, 12, 31),
    stato: "Pubblicata",
    testOnly: true,
  });
  copy.memberships.push({
    id: membershipId,
    utente: userId,
    campagna: campaignId,
    stato: "Attiva",
    numero: "TEST-" + userId.slice(-8).toUpperCase(),
    quota: 30,
    testOnly: true,
  });
  copy.membershipPayments.push({
    id: "test-membership-payment",
    tessera: membershipId,
    importo: 30,
    data: start,
    metodo: "Contanti",
    registratoDa: "scenario-test",
    testOnly: true,
  });
  copy.courses.push({
    id: courseId,
    nome: "Improvvisazione 1° anno · TEST",
    sede: "San Giovanni 83",
    anno: "1",
    posti: 15,
    tessera: true,
    descrizione: "Corso isolato per il collaudo dell’area studente.",
    inizio: start,
    fine: end,
    orario: "21:00",
    mensile: 75,
    treRate: 195,
    annuale: 570,
    giorni: "Gio",
    stato: "Pubblicato",
    docente: "",
    docenteFonte: "Docente Test",
    fonte: "Scenario di collaudo",
    testOnly: true,
  });
  copy.enrollments.push({
    id: enrollmentId,
    utente: userId,
    corso: courseId,
    piano: "Mensile",
    inizio: start,
    sospesa: false,
    scadenze: [],
    fonte: "Scenario di collaudo",
    testOnly: true,
  });
  for (let i = 0; i < 6; i++) {
    const d = new Date(start + "T12:00:00Z");
    d.setUTCDate(d.getUTCDate() + i * 7);
    if (d.toISOString().slice(0, 10) > end) break;
    copy.lessons.push({
      id: "test-lesson-" + i,
      corso: courseId,
      data: d.toISOString().slice(0, 10),
      stato: "Confermata",
      testOnly: true,
    });
  }
  copy.attendance.push({
    id: "test-attendance-0",
    lezione: "test-lesson-0",
    iscrizione: enrollmentId,
    presente: true,
    testOnly: true,
  });
  copy.payments.push({
    id: "test-payment-1",
    iscrizione: enrollmentId,
    importo: 75,
    metodo: "Contanti",
    data: start,
    fonte: "Scenario di collaudo",
    testOnly: true,
  });
  return copy;
}
function clearBetaStripeFixtures(state, userIds) {
  const courseIds = new Set(
    (state.courses || [])
      .filter((c) => c.testOnly === true && c.fonte === "Collaudo Stripe Sandbox")
      .map((c) => c.id),
  );
  const enrollmentIds = new Set(
    (state.enrollments || [])
      .filter((e) => userIds.has(e.utente) && e.testOnly === true)
      .map((e) => e.id),
  );
  const lessonIds = new Set(
    (state.lessons || []).filter((l) => courseIds.has(l.corso)).map((l) => l.id),
  );
  state.courses = (state.courses || []).filter((c) => !courseIds.has(c.id));
  state.enrollments = (state.enrollments || []).filter((e) => !enrollmentIds.has(e.id));
  state.lessons = (state.lessons || []).filter((l) => !lessonIds.has(l.id));
  state.attendance = (state.attendance || []).filter(
    (a) => !enrollmentIds.has(a.iscrizione) && !lessonIds.has(a.lezione),
  );
  state.payments = (state.payments || []).filter((p) => !enrollmentIds.has(p.iscrizione));
  state.checkouts = (state.checkouts || []).filter((c) => !enrollmentIds.has(c.enrollment));
}
const app = express();
app.disable("x-powered-by");
const returnOrigin = (req) => {
  const origin = String(req.headers.origin || "");
  const allowedOrigins = applicationOrigins();
  return allowedOrigins.includes(origin) ? origin : process.env.APP_ORIGIN;
};

function paypalBaseURL() {
  if (!process.env.PAYPAL_CLIENT_ID || !process.env.PAYPAL_CLIENT_SECRET)
    throw new HttpError(503, "PayPal non configurato");
  return process.env.PAYPAL_MODE === "live"
    ? "https://api-m.paypal.com"
    : "https://api-m.sandbox.paypal.com";
}
async function paypalRequest(path, { method = "GET", body, requestId } = {}) {
  const base = paypalBaseURL();
  const credentials = Buffer.from(
    process.env.PAYPAL_CLIENT_ID + ":" + process.env.PAYPAL_CLIENT_SECRET,
  ).toString("base64");
  const tokenResponse = await fetch(base + "/v1/oauth2/token", {
    method: "POST",
    headers: {
      Authorization: "Basic " + credentials,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: "grant_type=client_credentials",
  });
  if (!tokenResponse.ok) throw new HttpError(503, "Autenticazione PayPal non disponibile");
  const token = await tokenResponse.json();
  if (typeof token.access_token !== "string" || !token.access_token)
    throw new HttpError(503, "Token PayPal non valido");
  const headers = { Authorization: "Bearer " + token.access_token };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (requestId) headers["PayPal-Request-Id"] = requestId;
  const response = await fetch(base + path, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  let result = {};
  try { result = await response.json(); } catch {}
  if (!response.ok) throw new HttpError(503, "Operazione PayPal non completata (HTTP " + response.status + ")");
  return result;
}
app.use((req, res, next) => {
  res.set("X-Content-Type-Options", "nosniff");
  res.set("X-Frame-Options", "DENY");
  res.set("Referrer-Policy", "same-origin");
  res.set("X-Robots-Tag", "noindex, nofollow");
  res.set("Cache-Control", "no-store");
  res.set(
    "Content-Security-Policy",
    "default-src 'self'; base-uri 'self'; frame-ancestors 'none'; object-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; form-action 'self'",
  );
  res.set("Permissions-Policy", "camera=(self), microphone=(), geolocation=()");
  res.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  next();
});
app.use((req, res, next) => {
  if (consultationMode && !consultationRequestAllowed(req.method, req.path))
    return res.status(403).json({ error: consultationMessage });
  next();
});
app.get("/health", async (_req, res) => {
  const configured = Boolean(
    process.env.DATABASE_URL &&
    process.env.BETTER_AUTH_SECRET &&
    process.env.APP_ORIGIN,
  );
  if (!configured)
    return res
      .status(503)
      .json({ ok: false, configured: false, database: false });
  try {
    await db().query("SELECT 1");
    res.json({ ok: true, configured: true, database: true });
  } catch {
    res.status(503).json({ ok: false, configured: true, database: false });
  }
});
app.use(async (req, res, next) => {
  try {
    await ensureBetaStorage();
    next();
  } catch (error) {
    if (req.path === "/api/stripe-webhook") {
      console.error("[stripe-webhook] storage_initialization_failed", {
        method: req.method,
        errorName: error?.name || "Error",
        errorCode: typeof error?.code === "string" ? error.code : undefined,
        errorNumber: Number.isInteger(error?.errno) ? error.errno : undefined,
      });
    }
    next(error);
  }
});
function publicDocumentURL(value) {
  try { const url = new URL(value); return url.protocol === "https:" ? url.href : null; } catch { return null; }
}
app.get("/api/statuto-artyou", statutoArtyou);
const registrationRegulationsURL = () =>
  publicDocumentURL(process.env.REGISTRATION_REGULATIONS_URL) ||
  "https://gestionaleartyou.vercel.app/api/statuto-artyou";
const registrationPhotoURL = () =>
  publicDocumentURL(process.env.REGISTRATION_PHOTO_URL) || registrationRegulationsURL();
app.get("/api/access-settings", (_req, res) =>
  res.json({
    emailEnabled: emailEnabled(),
    consultation: consultationMode,
    beta: betaMode(),
    regulationsURL: registrationRegulationsURL(),
    photoReleaseURL: registrationPhotoURL(),
    paypalEnabled: Boolean(process.env.PAYPAL_CLIENT_ID && process.env.PAYPAL_CLIENT_SECRET),
  }),
);
// Elenco pubblico minimale: soltanto corsi pubblicati e nel periodo di iscrizione.
app.get("/api/registration-courses", async (_req, res, next) => {
  try {
    const { state } = await readState();
    const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
    const courses = (state.courses || [])
      .filter((course) =>
        course.stato === "Pubblicato" &&
        course.cestinato !== true &&
        course.readOnly !== true &&
        course.fine >= today
      )
      .sort((a, b) => String(a.nome || "").localeCompare(String(b.nome || ""), "it"))
      .map(({ id, nome, sede, anno, inizio, fine }) => ({ id, nome, sede, anno, inizio, fine }));
    res.json({ courses });
  } catch (error) {
    next(error);
  }
});
// IP reale del client per il rate limit di Better Auth: l'ultimo valore di X-Forwarded-For
// è quello aggiunto dal proxy di Railway; quelli precedenti possono essere inventati dal client.
app.use((req, _res, next) => {
  const list = String(req.headers["x-forwarded-for"] || "")
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);
  const ip = list.at(-1) || req.socket?.remoteAddress || "";
  if (ip) req.headers["x-artyou-client-ip"] = ip;
  else delete req.headers["x-artyou-client-ip"];
  next();
});
app.all("/api/auth/*splat", (req, res, next) => {
  try {
    return toNodeHandler(auth())(req, res);
  } catch (e) {
    next(e);
  }
});
app.post(
  "/api/stripe-webhook",
  express.raw({ type: "application/json", limit: "1mb" }),
  async (req, res, next) => {
    let phase = "configuration";
    let eventType;
    try {
      if (!process.env.STRIPE_WEBHOOK_SECRET)
        throw new HttpError(503, "Webhook non configurato");
      phase = "signature_verification";
      const event = stripe().webhooks.constructEvent(
        req.body,
        req.headers["stripe-signature"],
        process.env.STRIPE_WEBHOOK_SECRET,
      );
      eventType = event.type;
      phase = "database_mutation";
      // Il pagamento e l'annullamento dei promemoria aperti stanno nella stessa transazione.
      const outcome = await mutate(undefined, (state, { connection }) =>
        recordStripeEventAndCancelReminders(state, event, connection),
      );
      console.info("[stripe-webhook] processed", {
        eventType,
        eventId: event.id,
        recorded: outcome?.result === true,
      });
      res.json({ received: true });
    } catch (error) {
      console.error("[stripe-webhook] failed", {
        phase,
        eventType,
        errorName: error?.name || "Error",
        errorCode: typeof error?.code === "string" ? error.code : undefined,
        errorNumber: Number.isInteger(error?.errno) ? error.errno : undefined,
        httpStatus: Number.isInteger(error?.status) ? error.status : undefined,
      });
      if (phase === "signature_verification" && !Number.isInteger(error?.status)) error.stripeWebhookPhase = phase;
      next(error);
    }
  },
);
app.use("/api/database-backup-verify", express.raw({ type: "application/json", limit: "140mb" }));
app.use("/api/clean-start", express.raw({ type: "application/json", limit: "140mb" }));
app.use(express.json({ limit: "25mb" }));
app.post("/api/paypal-webhook", async (req, res, next) => {
  try {
    if (!process.env.PAYPAL_WEBHOOK_ID)
      throw new HttpError(503, "Webhook PayPal non configurato");
    const headers = {
      auth_algo: req.headers["paypal-auth-algo"],
      cert_url: req.headers["paypal-cert-url"],
      transmission_id: req.headers["paypal-transmission-id"],
      transmission_sig: req.headers["paypal-transmission-sig"],
      transmission_time: req.headers["paypal-transmission-time"],
    };
    if (Object.values(headers).some((value) => typeof value !== "string" || !value))
      throw new HttpError(400, "Intestazioni webhook PayPal incomplete");
    const event = req.body;
    if (!event || typeof event.id !== "string" || typeof event.event_type !== "string")
      throw new HttpError(400, "Evento PayPal non valido");
    const verification = await paypalRequest("/v1/notifications/verify-webhook-signature", {
      method: "POST",
      body: {
        ...headers,
        webhook_id: process.env.PAYPAL_WEBHOOK_ID,
        webhook_event: event,
      },
    });
    if (verification.verification_status !== "SUCCESS")
      throw new HttpError(400, "Firma webhook PayPal non valida");
    let order = null;
    if (event.event_type === "PAYMENT.CAPTURE.COMPLETED") {
      const orderId = event.resource?.supplementary_data?.related_ids?.order_id;
      if (!orderId) throw new HttpError(400, "Riferimento ordine PayPal assente");
      order = await paypalRequest("/v2/checkout/orders/" + encodeURIComponent(orderId));
    }
    const outcome = await mutate(undefined, (state) =>
      recordPayPalWebhookEvent(state, event, order),
    );
    res.json({ received: true, recorded: outcome.result === true });
  } catch (error) {
    next(error);
  }
});
// Riscatto del codice di attivazione: senza sessione, perché l'account non è ancora verificato.
const redeemAttempts = new Map();
function redeemLimited(req) {
  const ip = String(
    req.headers["x-artyou-client-ip"] || req.socket?.remoteAddress || "",
  );
  const now = Date.now();
  const item = redeemAttempts.get(ip);
  if (!item || item.reset < now) {
    redeemAttempts.set(ip, { n: 1, reset: now + 15 * 60 * 1000 });
    return false;
  }
  item.n++;
  if (redeemAttempts.size > 5000)
    for (const [k, v] of redeemAttempts)
      if (v.reset < now) redeemAttempts.delete(k);
  return item.n > 10;
}
app.post("/api/redeem-activation", async (req, res, next) => {
  try {
    checkOrigin(req, applicationOrigins());
    if (redeemLimited(req))
      throw new HttpError(429, "Troppi tentativi: riprova tra qualche minuto");
    const email = String(req.body?.email || ""),
      code = String(req.body?.code || "");
    if (!email || !code || email.length > 254 || code.length > 40)
      throw new HttpError(400, "Inserisci email e codice");
    // La password si sceglie qui, da chi possiede il codice: quella usata alla registrazione
    // potrebbe essere di qualcun altro che ha registrato per primo questa email.
    const passwordError = checkNewPassword(
      req.body?.newPassword,
      req.body?.confirmPassword,
    );
    if (passwordError) throw new HttpError(400, passwordError);
    const passwordHash = await (await auth().$context).password.hash(
      req.body.newPassword,
    );
    const { result } = await mutate(
      undefined,
      async (state, { connection }) => {
        const out = redeemActivationCode(state, { email, code });
        if (!out.ok) return out;
        const [accounts] = await connection.execute(
          "SELECT id,email,emailVerified FROM " +
            table("ag_auth_user") +
            " WHERE id=? FOR UPDATE",
          [out.accountId],
        );
        const account = accounts[0];
        if (
          !account ||
          String(account.email).trim().toLowerCase() !==
            email.trim().toLowerCase()
        )
          return {
            ok: false,
            status: 409,
            message: "Account cambiato: chiedi un nuovo codice alla segreteria",
          };
        await replaceCredentials(connection, table, account.id, passwordHash);
        await connection.execute(
          "UPDATE " +
            table("ag_auth_user") +
            " SET emailVerified=1,updatedAt=CURRENT_TIMESTAMP WHERE id=?",
          [account.id],
        );
        state.audit ??= [];
        state.audit.push({
          id: randomUUID(),
          tipo: "attivazione accesso",
          azione: "codice di attivazione riscattato",
          data: new Date().toISOString(),
          registratoDa: out.userId,
          recordId: out.userId,
          previous: { accountActive: !!account.emailVerified },
          next: {
            accountActive: true,
            passwordReplaced: true,
            sessionsRevoked: true,
          },
        });
        return { ok: true };
      },
    );
    if (!result.ok) throw new HttpError(result.status, result.message);
    res.json({ ok: true, activated: true });
  } catch (e) {
    next(e);
  }
});
// Registrazione completa: usa lo stesso handler auth e la sua protezione dai tentativi ripetuti.
app.post("/api/register", async (req, res, next) => {
  try {
    checkOrigin(req, applicationOrigins());
    if (redeemLimited(req)) throw new HttpError(429, "Troppi tentativi: riprova più tardi");
    if (!registrationRegulationsURL()) throw new HttpError(503, "Registrazione in preparazione: il regolamento deve essere collegato dall’amministrazione");
    let registration;
    if (!registrationPhotoURL()) throw new HttpError(503, "Registrazione in preparazione: la liberatoria foto deve essere collegata dall’amministrazione");
    try { registration = registrationInput(req.body); }
    catch (error) { throw new HttpError(400, error.message); }
    const email = String(req.body.email || "").trim().toLowerCase();
    // Mantiene prioritario il blocco della registrazione pubblica: nessun dettaglio del flusso viene esposto.
    if (await signupBlocked(email)) throw new HttpError(403, "Registrazione pubblica non disponibile");
    const bootstrapEmail = String(process.env.BOOTSTRAP_ADMIN_EMAIL || "").trim().toLowerCase();
    const isBootstrapAdmin = Boolean(bootstrapEmail && email === bootstrapEmail);
    // L'account amministratore iniziale non è un'iscrizione ai corsi e non deve scegliere una classe.
    if (!isBootstrapAdmin) {
      const selectedCourseId = String(req.body.courseId || "").trim();
      if (!selectedCourseId) throw new HttpError(400, "Seleziona il corso");
      const { state: registrationState } = await readState();
      const selectedCourse = (registrationState.courses || []).find(
        (course) => course.id === selectedCourseId &&
          course.stato === "Pubblicato" &&
          course.cestinato !== true &&
          course.readOnly !== true
      );
      const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
      if (!selectedCourse || selectedCourse.fine < today)
        throw new HttpError(400, "Il corso selezionato non è disponibile");
      registration.courseId = selectedCourse.id;
      registration.courseName = selectedCourse.nome;
    }
    const passwordError = checkNewPassword(req.body.password, req.body.passwordConfirm);
    if (passwordError) throw new HttpError(400, passwordError);
    const body = {name:registration.firstName+" "+registration.lastName,
      email,password:req.body.password,
      callbackURL:portalOriginFor(process.env) || process.env.APP_ORIGIN};
    const response = await registrationContext.run(registration, () =>
      auth().handler(new Request((portalOriginFor(process.env) || process.env.APP_ORIGIN)+"/api/auth/sign-up/email", {
        method:"POST",headers:fromNodeHeaders({...req.headers,"content-type":"application/json"}),body:JSON.stringify(body)
      })));
    for (const cookie of response.headers.getSetCookie()) res.append("Set-Cookie", cookie);
    res.status(response.status).type("application/json").send(await response.text());
  } catch (error) { next(error); }
});
app.use("/api", async (req, res, next) => {
  try {
    checkOrigin(req, applicationOrigins());
    const session = await auth().api.getSession({
      headers: fromNodeHeaders(req.headers),
    });
    const snapshot = await readState();
    req.session = { ...session, requestedRole: req.headers["x-artyou-role"] };
    req.actor = actorFor(snapshot.state, req.session);
    req.snapshot = snapshot;
    next();
  } catch (e) {
    next(e);
  }
});
app.get("/api/state", (req, res) => {
  const date = new Date().toLocaleDateString("sv-SE", {
      timeZone: "Europe/Rome",
    }),
    source =
      req.actor.testAccount === true
        ? studentTestScenario(req.snapshot.state, req.actor.id)
        : req.snapshot.state,
    // Docente, allievo e scadenze leggono solo i pagamenti registrati nel gestionale:
    // le copie InfinityMundi restano nell'archivio per il confronto in Finanze.
    operational = operationalState(source),
    visible = visibleState(operational, req.actor);
  // L'amministratore riceve le copie a parte, solo per consultarle nel confronto.
  if (req.actor.ruolo === "Amministratore")
    visible.referencePayments = (source.payments || []).filter(isReferencePayment);
  res.json({
    actor: {
      id: req.actor.id,
      nome: req.actor.nome,
      ruolo: req.actor.ruolo,
      ruoli: req.actor.ruoli || [req.actor.ruolo],
      testAccount: req.actor.testAccount === true,
    },
    revision: req.snapshot.revision,
    capabilities: {
      consultation: consultationMode,
      beta: betaMode(),
      legacyMirrorEnabled: legacyMirrorEnabled(),
      e2eTestMode: betaMode() && process.env.ARTYOU_E2E_TEST_MODE === "true",
      newEnrollments: !consultationMode,
      studentTestScenario: req.actor.testAccount === true,
      registryEdit: canEditRegistry(req.snapshot.state, req.actor),
    },
    dues: visible.enrollments.map((e) => ({
      id: e.id,
      ...enrollmentDues(source, e, date),
    })),
    state: visible,
  });
});
// Prenotazioni a spettacoli ed eventi fatte sul sito con l'email dell'account collegato.
// Gli account di prova non interrogano il sito: mostrerebbero dati di una persona reale.
app.get("/api/my-show-bookings", async (req, res, next) => {
  try {
    if (req.actor.testAccount === true)
      return res.json({ available: false, reason: "Non disponibile per l'account di prova", bookings: [] });
    res.json(await fetchSiteBookings(req.session?.user?.email));
  } catch (e) {
    next(e);
  }
});
app.get("/api/operations", (req, res, next) => {
  try {
    allowed(req.actor, ["Amministratore"]);
    res.json({ services: readiness(), revision: req.snapshot.revision });
  } catch (e) {
    next(e);
  }
});
app.post("/api/beta-self-test", async (req, res, next) => {
  try {
    allowed(req.actor, ["Amministratore"]);
    if (!betaMode())
      throw new HttpError(403, "Collaudo disponibile solo nella beta isolata");
    const result = await mutate(req.body.revision, (state) => {
      const sandbox = structuredClone(state),
        today = new Date().toLocaleDateString("sv-SE", {
          timeZone: "Europe/Rome",
        }),
        year = today.slice(0, 4);
      sandbox.importMetadata = {
        ...(sandbox.importMetadata || {}),
        iscrizioniComplete: true,
      };
      const admin = { ...req.actor },
        teacher = {
          id: "beta-teacher",
          nome: "Docente Beta",
          email: "docente.beta@example.com",
          ruolo: "Docente",
          anno: "",
          telefono: "",
          taglia: "",
        },
        student = {
          id: "beta-student",
          nome: "Studente Beta",
          email: "studente.beta@example.com",
          ruolo: "Membro",
          anno: "1",
          telefono: "",
          taglia: "",
        };
      sandbox.users.push(teacher, student);
      const campaign = saveRecord(sandbox, admin, "campaigns", {
        nome: "Campagna Beta " + year,
        descrizione: "Collaudo automatico",
        importo: 30,
        valuta: "EUR",
        inizio: year + "-01-01",
        fine: year + "-12-31",
        stato: "Pubblicata",
      });
      const card = membership(sandbox, student, { campagna: campaign.id });
      const course = saveRecord(sandbox, admin, "courses", {
        nome: "Corso Beta Automatico",
        sede: "Ambiente Beta",
        anno: "1",
        posti: 10,
        tessera: false,
        descrizione: "Collaudo automatico",
        inizio: year + "-01-01",
        fine: year + "-12-31",
        orario: "21:00",
        mensile: 75,
        treRate: 195,
        annuale: 570,
        giorni: "Gio",
        stato: "Pubblicato",
        docente: teacher.id,
      });
      const enrollment = enroll(sandbox, student, {
        corso: course.id,
        piano: "Mensile",
      });
      const lesson = saveRecord(sandbox, teacher, "lessons", {
        corso: course.id,
        data: today,
        stato: "Confermata",
      });
      const presence = attendance(sandbox, teacher, {
        lezione: lesson.id,
        iscrizione: enrollment.id,
        presente: true,
      });
      const payment = cashPayment(sandbox, teacher, {
        iscrizione: enrollment.id,
        importo: 75,
        metodo: "Contanti",
        note: "Collaudo beta",
      });
      const checks = [
        ["Creazione campagna", Boolean(campaign?.id)],
        ["Richiesta tessera", Boolean(card?.id)],
        ["Creazione corso", Boolean(course?.id)],
        ["Iscrizione studente", Boolean(enrollment?.id)],
        ["Calendario lezione", Boolean(lesson?.id)],
        ["Registrazione presenza", presence?.presente === true],
        ["Pagamento manuale", Number(payment?.importo) === 75],
        [
          "Isolamento dati reali",
          !state.users.some((u) => u.id === "beta-student") &&
            !state.courses.some((c) => c.id === course.id),
        ],
      ];
      return {
        checks: checks.map(([name, ok]) => ({ name, ok })),
        passed: checks.every(([, ok]) => ok),
        testedAt: new Date().toISOString(),
      };
    });
    res.json({ ok: true, revision: result.revision, ...result.result });
  } catch (e) {
    next(e);
  }
});

app.get("/api/pending-access", async (req, res, next) => {
  try {
    allowed(req.actor, ["Amministratore"]);
    const [accounts] = await db().execute(
      "SELECT id,email,name FROM " +
        table("ag_auth_user") +
        " WHERE emailVerified=0",
    );
    const rows = [];
    for (const account of accounts) {
      const users = req.snapshot.state.users.filter(
        (u) =>
          String(u.email || "")
            .trim()
            .toLowerCase() === String(account.email).trim().toLowerCase(),
      );
      if (
        users.length === 1 &&
        ACTIVATABLE_ROLES.includes(users[0].ruolo) &&
        !users[0].testAccount
      )
        rows.push({
          accountId: account.id,
          userId: users[0].id,
          email: account.email,
          name: users[0].nome,
          role: users[0].ruolo,
        });
    }
    res.json({ rows });
  } catch (e) {
    next(e);
  }
});
app.post("/api/activate-access", async (req, res, next) => {
  try {
    allowed(req.actor, ["Amministratore"]);
    if (typeof req.body.accountId !== "string" || !req.body.accountId)
      throw new HttpError(400, "Account non valido");
    const result = await mutate(
      req.body.revision,
      async (state, { connection }) => {
        const actor = actorFor(state, req.session);
        allowed(actor, ["Amministratore"]);
        const [accounts] = await connection.execute(
          "SELECT id,email,emailVerified FROM " +
            table("ag_auth_user") +
            " WHERE id=? FOR UPDATE",
          [req.body.accountId],
        );
        const account = accounts[0],
          target = activationTarget(state, actor, account, req.body);
        if (account.emailVerified)
          throw new HttpError(409, "Account già attivo");
        const [credentials] = await connection.execute(
          "SELECT id FROM " +
            table("ag_auth_account") +
            " WHERE userId=? AND providerId='credential'",
          [account.id],
        );
        if (credentials.length !== 1)
          throw new HttpError(409, "Registrazione con password non completa");
        // Niente più attivazione diretta: si genera un codice monouso da consegnare di persona al titolare (M12).
        const issued = issueActivationCode(state, {
          accountId: account.id,
          email: account.email,
          userId: target.user.id,
          actorId: actor.id,
        });
        state.audit ??= [];
        state.audit.push({
          id: randomUUID(),
          tipo: "attivazione accesso",
          azione: "codice di attivazione generato",
          data: new Date().toISOString(),
          registratoDa: actor.id,
          recordId: target.user.id,
          note: target.note,
          previous: { accountActive: false },
          next: { accountActive: false, codeExpiresAt: issued.expiresAt },
        });
        return {
          codeIssued: true,
          userId: target.user.id,
          code: issued.code,
          expiresAt: issued.expiresAt,
        };
      },
    );
    res.json(result);
  } catch (e) {
    next(e);
  }
});
app.post("/api/student-test-access", async (req, res, next) => {
  try {
    allowed(req.actor, ["Amministratore"]);
    if (!betaMode() || process.env.ARTYOU_E2E_TEST_MODE !== "true")
      throw new HttpError(404, "Fixture E2E non disponibile");
    const cleanup = async (email, authUserId) => {
      if (authUserId) {
        await db().execute(
          "DELETE FROM " + table("ag_auth_session") + " WHERE userId=?",
          [authUserId],
        );
        await db().execute(
          "DELETE FROM " + table("ag_auth_account") + " WHERE userId=?",
          [authUserId],
        );
        await db().execute(
          "DELETE FROM " + table("ag_auth_user") + " WHERE id=?",
          [authUserId],
        );
      } else if (email) {
        const [rows] = await db().execute(
          "SELECT id FROM " + table("ag_auth_user") + " WHERE email=?",
          [email],
        );
        for (const row of rows) {
          await db().execute(
            "DELETE FROM " + table("ag_auth_session") + " WHERE userId=?",
            [row.id],
          );
          await db().execute(
            "DELETE FROM " + table("ag_auth_account") + " WHERE userId=?",
            [row.id],
          );
          await db().execute(
            "DELETE FROM " + table("ag_auth_user") + " WHERE id=?",
            [row.id],
          );
        }
      }
    };
    const current = req.snapshot.state.testAccess;
    if (req.body.action === "delete") {
      if (current) await cleanup(current.email, current.authUserId);
      const result = await mutate(req.body.revision, (state) => {
        const ids = new Set(
          (state.users || [])
            .filter((u) => u.testAccount === true)
            .map((u) => u.id),
        );
        clearBetaStripeFixtures(state, ids);
        state.users = (state.users || []).filter((u) => !ids.has(u.id));
        state.enrollments = (state.enrollments || []).filter(
          (e) => !ids.has(e.utente),
        );
        state.memberships = (state.memberships || []).filter(
          (m) => !ids.has(m.utente),
        );
        delete state.testAccess;
        return { deleted: true };
      });
      return res.json({ ok: true, revision: result.revision, deleted: true });
    }
    if (current) await cleanup(current.email, current.authUserId);
    const suffix = randomUUID().replaceAll("-", "").slice(0, 10);
    const email = "studente-test-" + suffix + "@example.com";
    const password =
      "Artyou!" + randomUUID().replaceAll("-", "").slice(0, 14) + "9a";
    const signup = await auth().api.signUpEmail({
      body: { name: "Studente Test Artyou", email, password },
    });
    const authUserId = signup?.user?.id;
    if (!authUserId)
      throw new HttpError(500, "Creazione account test non riuscita");
    await db().execute(
      "UPDATE " + table("ag_auth_user") + " SET emailVerified=1 WHERE id=?",
      [authUserId],
    );
    // Verifica end-to-end delle credenziali prima di mostrarle all'amministratore.
    // Se Better Auth non riesce ad autenticare l'account appena creato, non lasciamo
    // un account orfano: lo eliminiamo e restituiamo un errore esplicito.
    try {
      const loginCheck = await auth().api.signInEmail({
        body: { email, password },
      });
      if (loginCheck?.user?.id !== authUserId) {
        throw new HttpError(500, "Verifica login dell'account studente test non riuscita");
      }
      await db().execute(
        "DELETE FROM " + table("ag_auth_session") + " WHERE userId=?",
        [authUserId],
      );
    } catch (error) {
      await cleanup(email, authUserId);
      throw new HttpError(
        500,
        "Account studente test creato ma verifica credenziali fallita: " +
          String(error?.message || "errore autenticazione").slice(0, 180),
      );
    }
    let result;
    try {
      result = await mutate(req.body.revision, (state) => {
        const oldIds = new Set(
          (state.users || [])
            .filter((u) => u.testAccount === true)
            .map((u) => u.id),
        );
        clearBetaStripeFixtures(state, oldIds);
        state.users = (state.users || []).filter((u) => !oldIds.has(u.id));
        state.enrollments = (state.enrollments || []).filter(
          (e) => !oldIds.has(e.utente),
        );
        state.memberships = (state.memberships || []).filter(
          (m) => !oldIds.has(m.utente),
        );
        const id = "student-test-" + suffix;
        state.users.push({
          id,
          nome: "Studente Test Artyou",
          email,
          ruolo: "Membro",
          anno: "1",
          telefono: "",
          taglia: "",
          testAccount: true,
          fonte: "Account di collaudo",
        });
        state.testAccess = {
          userId: id,
          authUserId,
          email,
          createdAt: new Date().toISOString(),
        };
        return { userId: id };
      });
    } catch (error) {
      await cleanup(email, authUserId);
      throw error;
    }
    res.json({ ok: true, revision: result.revision, email, password });
  } catch (e) {
    next(e);
  }
});
app.post("/api/beta-stripe-test-checkout", async (req, res, next) => {
  try {
    allowed(req.actor, ["Amministratore"]);
    if (!betaMode()) throw new HttpError(403, "Collaudo Stripe disponibile solo nella Beta isolata");
    if (!process.env.STRIPE_SECRET_KEY?.startsWith("sk_test_"))
      throw new HttpError(503, "Stripe Sandbox non configurato: nessuna chiave live verrà utilizzata");
    const testAccess = req.snapshot.state.testAccess;
    if (
      !testAccess?.userId ||
      !req.snapshot.state.users.some((u) => u.id === testAccess.userId && u.testAccount === true)
    )
      throw new HttpError(409, "Crea prima un accesso studente test in Avanzate");
    const client = stripe();
    const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
    const courseId = "beta-stripe-course-" + randomUUID();
    const enrollmentId = "beta-stripe-enrollment-" + randomUUID();
    const reservationId = randomUUID();
    const claimed = await mutate(req.body.revision, (state) => {
      const current = state.testAccess;
      if (!current || current.userId !== testAccess.userId)
        throw new HttpError(409, "L'accesso studente test è cambiato: aggiorna la pagina");
      const student = state.users.find((u) => u.id === current.userId && u.testAccount === true);
      if (!student) throw new HttpError(409, "Account studente test non disponibile");
      state.courses ??= [];
      state.enrollments ??= [];
      state.checkouts ??= [];
      state.courses.push({
        id: courseId,
        nome: "Checkout Stripe Sandbox · TEST",
        sede: "Ambiente isolato",
        anno: "1",
        posti: 1,
        tessera: false,
        descrizione: "Corso temporaneo creato esclusivamente per verificare Stripe Sandbox.",
        inizio: today,
        fine: today,
        orario: "00:00",
        mensile: 1,
        treRate: 3,
        annuale: 12,
        giorni: "—",
        stato: "Pubblicato",
        docente: "",
        fonte: "Collaudo Stripe Sandbox",
        testOnly: true,
      });
      state.enrollments.push({
        id: enrollmentId,
        utente: student.id,
        corso: courseId,
        piano: "Mensile",
        inizio: today,
        sospesa: false,
        scadenze: [{ data: today, importo: 1 }],
        fonte: "Collaudo Stripe Sandbox",
        testOnly: true,
      });
      const reservation = {
        id: reservationId,
        enrollment: enrollmentId,
        amount: 100,
        paid: false,
        creating: true,
        testOnly: true,
        createdAt: new Date().toISOString(),
      };
      state.checkouts.push(reservation);
      return reservation;
    });
    let session;
    try {
      const base = returnOrigin(req);
      session = await client.checkout.sessions.create(
        {
          mode: "payment",
          line_items: [{
            price_data: {
              currency: "eur",
              unit_amount: 100,
              product_data: { name: "Collaudo Stripe Sandbox · TEST" },
            },
            quantity: 1,
          }],
          success_url: base + "/?payment=complete",
          cancel_url: base + "/?payment=cancelled",
          client_reference_id: enrollmentId,
          metadata: { enrollment: enrollmentId, testOnly: "true" },
        },
        { idempotencyKey: reservationId },
      );
      if (!session.id || !session.url) throw new Error("Sessione Stripe incompleta");
    } catch (error) {
      await mutate(undefined, (state) => {
        const pending = state.checkouts?.find((c) => c.id === reservationId);
        if (pending) {
          pending.creating = false;
          pending.closed = true;
        }
      });
      throw new HttpError(503, "Checkout Sandbox non creato. Verifica Stripe e riprova: nessun pagamento è stato eseguito");
    }
    const finished = await mutate(undefined, (state) =>
      finishEnrollmentCheckout(state, reservationId, session),
    );
    res.json({
      ok: true,
      revision: finished.revision,
      url: finished.result.url,
      amount: 1,
      currency: "EUR",
      testOnly: true,
      enrollmentId,
    });
  } catch (e) {
    next(e);
  }
});
app.post("/api/backup", (req, res, next) => {
  try {
    allowed(req.actor, ["Amministratore"]);
    if (req.body.revision !== req.snapshot.revision)
      throw new HttpError(409, "Aggiorna la pagina prima del backup");
    res.json({
      backup: encryptBackup(req.snapshot.state, req.snapshot.revision),
    });
  } catch (e) {
    next(e);
  }
});
function parseLargeBackupRequest(req) {
  if (Buffer.isBuffer(req.body)) {
    try {
      req.body = JSON.parse(req.body.toString("utf8"));
    } catch {
      throw new HttpError(400, "File backup non valido");
    }
  }
  if (!req.body || typeof req.body !== "object")
    throw new HttpError(400, "Richiesta backup non valida");
}

app.post("/api/database-backup", async (req, res, next) => {
  try {
    allowed(req.actor, ["Amministratore"]);
    if (req.actor.testAccount === true)
      throw new HttpError(403, "Backup non disponibile per gli account di prova");
    if (req.body.revision !== req.snapshot.revision)
      throw new HttpError(409, "Aggiorna la pagina prima del backup MySQL");
    const backup = await createDatabaseBackup(db(), req.body.passphrase, {
      tablePrefix: sharedBetaMode() ? "beta_" : "",
    });
    const externalCopy = await savePrivateDatabaseBackup(backup, req.body.passphrase);
    res.json({ backup, externalCopy });
  } catch (e) {
    next(e);
  }
});

app.post("/api/database-backup-verify", async (req, res, next) => {
  try {
    parseLargeBackupRequest(req);
    allowed(req.actor, ["Amministratore"]);
    if (req.actor.testAccount === true)
      throw new HttpError(403, "Verifica non disponibile per gli account di prova");
    if (req.body.revision !== req.snapshot.revision)
      throw new HttpError(409, "Aggiorna la pagina prima di verificare il backup");
    const verified = await verifyDatabaseBackup(
      db(),
      req.body.backup,
      req.body.passphrase,
      { tablePrefix: sharedBetaMode() ? "beta_" : "" },
    );
    if (!req.body.externalCopyPathname)
      throw new HttpError(409, "La copia privata esterna del backup MySQL è obbligatoria prima del reset");
    // verifyPrivateDatabaseBackup restituisce 503 se il token Blob non è configurato:
    // il reset non deve mai diventare disponibile senza una copia indipendente verificata.
    await verifyPrivateDatabaseBackup(
      req.body.externalCopyPathname,
      req.body.backup,
      req.body.passphrase,
    );
    const emails = [
      process.env.BOOTSTRAP_ADMIN_EMAIL,
      ...String(process.env.BOOTSTRAP_ADMIN_EMAILS || "").split(/[;,]/),
    ]
      .map((email) => String(email || "").trim().toLowerCase())
      .filter(Boolean);
    if (!emails.length)
      throw new HttpError(503, "Allowlist amministratori non configurata: verifica e clean-start disabilitati");
    const keepAdminEmails = [...new Set(emails)];
    const resetPreview = previewCleanStart(req.snapshot.state, keepAdminEmails);
    res.json({ ...verified, resetPreview });
  } catch (e) {
    next(e);
  }
});

app.post("/api/clean-start", async (req, res, next) => {
  try {
    parseLargeBackupRequest(req);
    allowed(req.actor, ["Amministratore"]);
    if (consultationMode)
      throw new HttpError(403, "Azzeramento disattivato in modalità consultazione");
    if (req.actor.testAccount === true)
      throw new HttpError(403, "Reset non disponibile per gli account di prova");
    if (req.body.confirmation !== "AZZERA")
      throw new HttpError(400, "Conferma non valida: scrivi AZZERA");
    const emails = [
      process.env.BOOTSTRAP_ADMIN_EMAIL,
      ...String(process.env.BOOTSTRAP_ADMIN_EMAILS || "").split(/[;,]/),
    ]
      .map((email) => String(email || "").trim().toLowerCase())
      .filter(Boolean);
    if (!emails.length)
      throw new HttpError(503, "Allowlist amministratori non configurata: verifica e clean-start disabilitati");
    const keepAdminEmails = [...new Set(emails)];
    const tablePrefix = sharedBetaMode() ? "beta_" : "";
    await verifyDatabaseBackup(db(), req.body.backup, req.body.passphrase, { tablePrefix });
    if (!req.body.externalCopyPathname)
      throw new HttpError(409, "La copia privata esterna del backup MySQL è obbligatoria prima del reset");
    // verifyPrivateDatabaseBackup restituisce 503 se il token Blob non è configurato:
    // il reset non deve mai diventare disponibile senza una copia indipendente verificata.
    await verifyPrivateDatabaseBackup(
      req.body.externalCopyPathname,
      req.body.backup,
      req.body.passphrase,
    );
    const result = await mutate(
      req.body.revision,
      async (state, { connection, revision }) => {
        if (revision !== req.snapshot.revision)
          throw new HttpError(409, "Il database è cambiato: aggiorna, crea un nuovo backup e ripeti la verifica");
        await verifyDatabaseBackup(db(), req.body.backup, req.body.passphrase, { tablePrefix });
        const { state: clean, report } = buildCleanStartState(state, { keepAdminEmails });
        const actorEmail = String(req.actor.email || req.session?.user?.email || "").trim().toLowerCase();
        const retainedEmails = clean.users.map((user) => String(user.email || "").trim().toLowerCase()).filter(Boolean);
        if (!retainedEmails.includes(actorEmail))
          throw new HttpError(403, "L'account corrente non sarebbe conservato: reset annullato");
        const authTable = table("ag_auth_user");
        const placeholders = retainedEmails.map(() => "?").join(",");
        const [authRows] = await connection.execute(
          "SELECT id,email FROM " + authTable + " WHERE LOWER(email) IN (" + placeholders + ")",
          retainedEmails,
        );
        const authEmails = new Set(authRows.map((row) => String(row.email || "").trim().toLowerCase()));
        const missingAuth = retainedEmails.filter((email) => !authEmails.has(email));
        if (missingAuth.length)
          throw new HttpError(409, "Account amministratori mancanti nell'autenticazione: " + missingAuth.join(", "));
        await connection.execute("DELETE FROM " + table("ag_auth_session"));
        await connection.execute(
          "DELETE FROM " + table("ag_auth_account") +
            " WHERE userId NOT IN (SELECT id FROM " + authTable + " WHERE LOWER(email) IN (" + placeholders + "))",
          retainedEmails,
        );
        await connection.execute(
          "DELETE FROM " + authTable + " WHERE email IS NULL OR LOWER(email) NOT IN (" + placeholders + ")",
          retainedEmails,
        );
        await connection.execute("DELETE FROM " + table("ag_auth_verification"));
        await connection.execute("DELETE FROM " + table("ag_auth_rate_limit"));
        await connection.execute("DELETE FROM " + table("ag_backups"));
        for (const legacy of ["ledger", "teacherReports", "mirrorDecisions", "syncRuns", "financialDecisions"]) {
          const legacyTable = table("ag_rec_" + legacy);
          const [exists] = await connection.execute(
            "SELECT COUNT(*) AS total FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=?",
            [legacyTable],
          );
          if (Number(exists[0]?.total || 0) > 0) await connection.execute("DELETE FROM " + legacyTable);
        }
        const metaTable = table("ag_rec_meta");
        const [metaExists] = await connection.execute(
          "SELECT COUNT(*) AS total FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=?",
          [metaTable],
        );
        if (Number(metaExists[0]?.total || 0) > 0)
          await connection.execute(
            "DELETE FROM " + metaTable +
              " WHERE collection IN ('ledger','teacherReports','mirrorDecisions','syncRuns','financialDecisions')",
          );
        for (const key of Object.keys(state)) delete state[key];
        Object.assign(state, clean);
        state.audit ??= [];
        state.audit.push({
          id: randomUUID(),
          tipo: "avvio pulito Artyou",
          data: new Date().toISOString(),
          registratoDa: req.actor.id,
          dettagli: {
            contattiRimossi: report.contactsRemoved,
            amministratoriConservati: report.adminsRetained,
            corsiConservati: report.coursesRetained,
            righeOperativeAzzerate: report.totalOperationalRowsRemoved,
          },
        });
        return report;
      },
      { skipCheckpoint: true },
    );
    res.json({ ...result, reauthenticationRequired: true });
  } catch (e) {
    next(e);
  }
});

app.post("/api/restore-preview", (req, res, next) => {
  try {
    const plan = prepareRestore(
      req.snapshot.state,
      req.body.backup,
      req.session,
    );
    res.json({
      token: plan.token,
      createdAt: plan.createdAt,
      counts: plan.counts,
    });
  } catch (e) {
    next(e);
  }
});
app.get("/api/recovery-backup", async (req, res, next) => {
  try {
    allowed(req.actor, ["Amministratore"]);
    const [rows] = await db().execute(
      "SELECT payload FROM " +
        table("ag_backups") +
        " ORDER BY revision DESC,created_at DESC LIMIT 1",
    );
    if (!rows.length)
      throw new HttpError(404, "Nessuna copia di recupero disponibile");
    res.json({
      backup:
        typeof rows[0].payload === "string"
          ? JSON.parse(rows[0].payload)
          : rows[0].payload,
    });
  } catch (e) {
    next(e);
  }
});
app.post("/api/restore", async (req, res, next) => {
  try {
    const result = await mutate(
      req.body.revision,
      async (state, { connection, revision }) => {
        const plan = prepareRestore(state, req.body.backup, req.session);
        if (req.body.token !== plan.token)
          throw new HttpError(409, "Verifica nuovamente il backup");
        const checkpoint = encryptBackup(state, revision);
        await connection.execute(
          "INSERT INTO " +
            table("ag_backups") +
            "(id,revision,payload) VALUES(?,?,?)",
          [randomUUID(), revision, JSON.stringify(checkpoint)],
        );
        checkRegistryUnchangedOrEditor(state, plan.state, actorFor(state, req.session));
        for (const k of Object.keys(state)) delete state[k];
        Object.assign(state, plan.state);
        state.audit.push({
          id: randomUUID(),
          tipo: "ripristino",
          data: new Date().toISOString(),
          registratoDa: actorFor(state, req.session).id,
        });
        return { ok: true };
      },
    );
    res.json(result);
  } catch (e) {
    next(e);
  }
});
app.post("/api/mirror-roster", async (req, res, next) => {
  try {
    allowed(req.actor, ["Amministratore"]);
    requireLegacyMirrorEnabled();
    const result = await mutate(req.body.revision, (state) => {
      const before = structuredClone(state.users || []);
      const out = reconcileMirrorRoster(state, {
        courseId: req.body.courseId,
        names: req.body.names,
        actorId: req.actor.id,
      });
      checkRegistryUnchangedOrEditor({ ...state, users: before }, state, actorFor(state, req.session));
      return out;
    });
    res.json({ ok: true, revision: result.revision, result: result.result });
  } catch (e) {
    next(e);
  }
});
app.post("/api/mirror-reconcile", async (req, res, next) => {
  try {
    allowed(req.actor, ["Amministratore"]);
    requireLegacyMirrorEnabled();
    const result = await mutate(req.body.revision, (state) =>
      reconcileMirrorMovement(state, {
        ledgerId: req.body.ledgerId,
        courseId: req.body.courseId,
        actorId: req.actor.id,
      }),
    );
    res.json({ ok: true, revision: result.revision, result: result.result });
  } catch (e) {
    next(e);
  }
});
app.post("/api/mirror-import", async (req, res, next) => {
  try {
    allowed(req.actor, ["Amministratore"]);
    requireLegacyMirrorEnabled();
    const courses = Array.isArray(req.body.courses) ? req.body.courses : [],
      finance = Array.isArray(req.body.finance) ? req.body.finance : [],
      users = Array.isArray(req.body.users) ? req.body.users : [];
    if (!courses.length && !finance.length && !users.length)
      throw new HttpError(400, "Carica almeno un CSV InfinityMundi");
    if (users.length > 5000)
      throw new HttpError(413, "CSV utenti troppo grande");
    const planFor = (state) => {
      const userPlan = users.length
        ? mergeMirrorUsers(state, users, req.body.usersFilename)
        : null;
      const plan =
        courses.length || finance.length
          ? mirrorImport(userPlan?.state || state, courses, finance, { sourceFilename: req.body.financeFilename || "" })
          : {
              state: userPlan.state,
              stats: {
                coursesCreated: 0,
                coursesUpdated: 0,
                usersCreated: 0,
                enrollmentsCreated: 0,
                paymentsImported: 0,
                ledgerImported: 0,
                ambiguousCoursePayments: 0,
              },
              issues: [],
            };
      if (userPlan) {
        plan.stats = {
          ...plan.stats,
          ...userPlan.stats,
          usersCreated: plan.stats.usersCreated + userPlan.stats.usersCreated,
        };
        plan.issues.unshift(...userPlan.issues);
      }
      return plan;
    };
    if (courses.length > 5000 || finance.length > 50000)
      throw new HttpError(413, "Importazione troppo grande");
    if (req.body.preview) {
      const plan = planFor(req.snapshot.state);
      return res.json({
        ok: true,
        preview: true,
        stats: plan.stats,
        issues: plan.issues.slice(0, 200),
        issueCount: plan.issues.length,
      });
    }
    const result = await mutate(req.body.revision, (state) => {
      const actor = actorFor(state, req.session);
      allowed(actor, ["Amministratore"]);
      const plan = planFor(state);
      checkRegistryUnchangedOrEditor(state, plan.state, actor);
      for (const k of Object.keys(state)) delete state[k];
      Object.assign(state, plan.state);
      return {
        stats: plan.stats,
        issues: plan.issues.slice(0, 200),
        issueCount: plan.issues.length,
      };
    });
    res.json({ ok: true, revision: result.revision, ...result.result });
  } catch (e) {
    next(e);
  }
});
app.post("/api/import", async (req, res, next) => {
  try {
    allowed(req.actor, ["Amministratore"]);
    const imported = importState(req.body.state);
    const result = await mutate(req.body.revision, (state) => {
      allowed(actorFor(state, req.session), ["Amministratore"]);
      if (
        state.outbox?.some((r) => r.stato !== "Bozza") ||
        state.checkouts?.length ||
        state.webhookEvents?.length ||
        state.membershipPayments?.length
      )
        throw new HttpError(
          409,
          "Importazione sostitutiva bloccata dopo invii o pagamenti online: usa il ripristino protetto",
        );
      allowed(actorFor(imported, req.session), ["Amministratore"]);
      checkRegistryUnchangedOrEditor(state, imported, actorFor(state, req.session));
      for (const k of Object.keys(state)) delete state[k];
      Object.assign(state, imported);
    });
    res.json({ ok: true, revision: result.revision });
  } catch (e) {
    next(e);
  }
});
app.post("/api/access-role", async (req, res, next) => {
  try {
    const result = await mutate(req.body.revision, (state) =>
      changeAccessRole(state, actorFor(state, req.session), req.body),
    );
    res.json(result);
  } catch (e) {
    next(e);
  }
});
app.post("/api/records/:kind", async (req, res, next) => {
  try {
    const result = await mutate(
      req.body.revision,
      (state) =>
        saveRecord(
          state,
          actorFor(state, req.session),
          req.params.kind,
          req.body.record,
        ),
      { perRecord: true },
    );
    res.json(result);
  } catch (e) {
    next(e);
  }
});
app.post("/api/course-action", async (req, res, next) => {
  try {
    const result = await mutate(
      req.body.revision,
      (state) => courseAction(state, actorFor(state, req.session), req.body),
      { perRecord: true },
    );
    res.json(result);
  } catch (e) {
    next(e);
  }
});
app.post("/api/card-check", (req, res, next) => {
  try {
    res.json(verifyMembership(req.snapshot.state, req.actor, req.body.query));
  } catch (e) {
    next(e);
  }
});
app.post("/api/reports", (req, res, next) => {
  try {
    res.json(operationalReport(req.snapshot.state, req.actor, req.body));
  } catch (e) {
    next(e);
  }
});
app.get("/api/quality", (req, res, next) => {
  try {
    res.json(archiveQuality(req.snapshot.state, req.actor));
  } catch (e) {
    next(e);
  }
});
// Copia relazionale dell'archivio (fase 2): controllo per conteggi e impronte, riallineamento completo.
app.get("/api/relational-check", async (req, res, next) => {
  try {
    allowed(req.actor, ["Amministratore"]);
    res.json(await checkRelationalCopy({ deep: req.query.deep === "1" }));
  } catch (e) {
    next(e);
  }
});
app.post("/api/relational-rebuild", async (req, res, next) => {
  try {
    allowed(req.actor, ["Amministratore"]);
    await rebuildRelationalCopy();
    res.json(await checkRelationalCopy({ deep: true }));
  } catch (e) {
    next(e);
  }
});
app.post("/api/card-action", async (req, res, next) => {
  try {
    res.json(
      await mutate(
        req.body.revision,
        (state) =>
          membershipAction(state, actorFor(state, req.session), req.body),
        { perRecord: true },
      ),
    );
  } catch (e) {
    next(e);
  }
});
app.post("/api/membership-checkout", async (req, res, next) => {
  try {
    const client = stripe(),
      claimed = await mutate(req.body.revision, (state) =>
        reserveMembershipCheckout(
          state,
          actorFor(state, req.session),
          req.body,
        ),
      );
    if (claimed.result.reused)
      return res.json({
        revision: claimed.revision,
        result: { url: claimed.result.url },
      });
    const { reservation, name } = claimed.result;
    let session;
    try {
      const base = returnOrigin(req);
      session = await client.checkout.sessions.create(
        {
          mode: "payment",
          line_items: [
            {
              price_data: {
                currency: "eur",
                unit_amount: reservation.amount,
                product_data: { name },
              },
              quantity: 1,
            },
          ],
          success_url: base + "/?payment=complete",
          cancel_url: base + "/?payment=cancelled",
          client_reference_id: reservation.membership,
          metadata: { membership: reservation.membership },
        },
        { idempotencyKey: reservation.id },
      );
      if (!session.id || !session.url) throw Error();
    } catch {
      throw new HttpError(
        503,
        "Esito Stripe non verificabile. Riprova: verrà riutilizzato in sicurezza lo stesso tentativo di pagamento",
      );
    }
    res.json(
      await mutate(undefined, (state) =>
        finishMembershipCheckout(state, reservation.id, session),
      ),
    );
  } catch (e) {
    next(e);
  }
});
for (const [path, fn] of [
  ["finance-action", financeAction],
  ["enroll", enroll],
  ["attendance", attendance],
  ["payment", cashPayment],
  ["membership", membership],
  ["profile", updateProfile],
  ["calendar", calendarAction],
  ["compose", composeCommunication],
  ["documents", documentAction],
  ["plan", registerPlan],
  ["rendiconto", rendicontoAction],
])
  app.post("/api/" + path, async (req, res, next) => {
    try {
      const result = await mutate(
        req.body.revision,
        (state) => fn(state, actorFor(state, req.session), req.body),
        { perRecord: true },
      );
      if (path === "payment") {
        // Un pagamento registrato annulla subito i promemoria non più dovuti. Non blocca la risposta.
        try {
          const { state } = await readState();
          await reconcileOpenReminders(db(), state, {
            today: romeClock().date,
            actor: actorLabel(req.actor),
            source: "payment",
            cfg: reminderConfig(),
          });
        } catch (error) {
          console.error("[payment-reminders] riconciliazione non riuscita", { code: error?.code });
        }
      }
      res.json(result);
    } catch (e) {
      next(e);
    }
  });
// Promemoria di pagamento: solo amministratori, verificato sul server a ogni richiesta.
const reminderDeps = () => ({ exec: db(), readState, send: sendEmail, cfg: reminderConfig() });
const adminOnly = (req) => allowed(req.actor, ["Amministratore"]);
const enrollmentIdOf = (value) => {
  const id = String(value || "");
  if (!id || id.length > 64) throw new HttpError(400, "Iscrizione non valida");
  return id;
};
app.get("/api/payment-reminders/:enrollment", async (req, res, next) => {
  try {
    adminOnly(req);
    const id = enrollmentIdOf(req.params.enrollment);
    if (!req.snapshot.state.enrollments.some((e) => e.id === id)) throw new HttpError(404, "Iscrizione non trovata");
    res.json(await reminderOverview(reminderDeps(), id));
  } catch (e) {
    next(e);
  }
});
app.post("/api/payment-reminders/send", async (req, res, next) => {
  try {
    adminOnly(req);
    const result = await requestManualReminder(reminderDeps(), {
      enrollmentId: enrollmentIdOf(req.body?.enrollment),
      requestId: req.body?.requestId,
      actor: req.actor,
    });
    res.json({ result, overview: await reminderOverview(reminderDeps(), enrollmentIdOf(req.body.enrollment)) });
  } catch (e) {
    next(e);
  }
});
app.post("/api/payment-reminders/auto", async (req, res, next) => {
  try {
    adminOnly(req);
    const id = enrollmentIdOf(req.body?.enrollment);
    if (typeof req.body?.enabled !== "boolean") throw new HttpError(400, "Valore non valido");
    if (!req.snapshot.state.enrollments.some((e) => e.id === id)) throw new HttpError(404, "Iscrizione non trovata");
    await setAutoEnabled(db(), id, req.body.enabled, { actor: actorLabel(req.actor), source: "admin" });
    res.json(await reminderOverview(reminderDeps(), id));
  } catch (e) {
    next(e);
  }
});
app.post("/api/documents/upload", async (req, res, next) => {
  let uploaded;
  try {
    const result = await mutate(req.body.revision, async (state) => {
      uploaded = await uploadDocument(
        state,
        actorFor(state, req.session),
        req.body,
      );
      return { id: uploaded.id };
    });
    res.json(result);
  } catch (e) {
    if (uploaded)
      try {
        await cleanupDocument(uploaded);
      } catch {}
    next(e);
  }
});
app.get("/api/documents/:id/content", async (req, res, next) => {
  try {
    const row = req.snapshot.state.documents?.find(
      (d) => d.id === req.params.id,
    );
    if (!row || !canReadDocument(req.actor, row))
      throw new HttpError(404, "Documento non accessibile");
    const stream = await documentBytes(row);
    res.set("Content-Type", row.mime);
    res.set(
      "Content-Disposition",
      'attachment; filename="documento.' +
        (row.mime === "application/pdf"
          ? "pdf"
          : row.mime === "image/png"
            ? "png"
            : "jpg") +
        '"',
    );
    Readable.fromWeb(stream)
      .on("error", () => res.destroy())
      .pipe(res);
  } catch (e) {
    next(e);
  }
});
app.post("/api/checkout", async (req, res, next) => {
  try {
    const client = stripe(),
      claimed = await mutate(req.body.revision, (state) =>
        reserveEnrollmentCheckout(
          state,
          actorFor(state, req.session),
          req.body,
        ),
      );
    if (claimed.result.reused)
      return res.json({
        revision: claimed.revision,
        result: { url: claimed.result.url },
      });
    const { reservation, name } = claimed.result;
    let session;
    try {
      const base = returnOrigin(req);
      session = await client.checkout.sessions.create(
        {
          mode: "payment",
          line_items: [
            {
              price_data: {
                currency: "eur",
                unit_amount: reservation.amount,
                product_data: { name },
              },
              quantity: 1,
            },
          ],
          success_url: base + "/?area=allievi&payment=complete#payments",
          cancel_url: base + "/?area=allievi&payment=cancelled#payments",
          client_reference_id: reservation.enrollment,
          metadata: { enrollment: reservation.enrollment },
        },
        { idempotencyKey: reservation.id },
      );
      if (!session.id || !session.url) throw Error();
    } catch {
      throw new HttpError(
        503,
        "Esito Stripe non verificabile. Riprova: verrà riutilizzato in sicurezza lo stesso tentativo di pagamento",
      );
    }
    res.json(
      await mutate(undefined, (state) =>
        finishEnrollmentCheckout(state, reservation.id, session),
      ),
    );
  } catch (e) {
    next(e);
  }
});
app.post("/api/paypal/checkout", async (req, res, next) => {
  try {
    const claimed = await mutate(req.body.revision, (state) =>
      reserveEnrollmentCheckout(
        state,
        actorFor(state, req.session),
        { ...req.body, provider: "PayPal" },
      ),
    );
    if (claimed.result.reused)
      return res.json({ revision: claimed.revision, url: claimed.result.url });
    const { reservation, name } = claimed.result;
    const base = returnOrigin(req);
    const order = await paypalRequest("/v2/checkout/orders", {
      method: "POST",
      requestId: reservation.id,
      body: {
        intent: "CAPTURE",
        purchase_units: [{
          reference_id: reservation.enrollment,
          custom_id: reservation.id,
          description: name,
          amount: { currency_code: "EUR", value: (reservation.amount / 100).toFixed(2) },
        }],
        application_context: {
          return_url: base + "/?area=allievi&paypal=approved#payments",
          cancel_url: base + "/?area=allievi&paypal=cancelled#payments",
          user_action: "PAY_NOW",
        },
      },
    });
    const finished = await mutate(undefined, (state) =>
      finishPayPalOrder(state, reservation.id, order),
    );
    res.json({ revision: finished.revision, url: finished.result.url });
  } catch (error) {
    next(error);
  }
});
app.post("/api/paypal/capture", async (req, res, next) => {
  try {
    const orderId = String(req.body.orderId || "").trim();
    if (!/^[A-Z0-9-]{8,80}$/i.test(orderId)) throw new HttpError(400, "Ordine PayPal non valido");
    const actor = actorFor(req.snapshot.state, req.session);
    const pending = req.snapshot.state.checkouts?.find(
      (item) => item.paypalOrderId === orderId && item.provider === "PayPal",
    );
    const enrollment = pending && req.snapshot.state.enrollments.find(
      (item) => item.id === pending.enrollment && item.utente === actor.id && !item.sospesa,
    );
    if (!pending || !enrollment) throw new HttpError(403, "Ordine PayPal non accessibile");
    let order;
    try {
      order = await paypalRequest("/v2/checkout/orders/" + encodeURIComponent(orderId) + "/capture", {
        method: "POST",
        requestId: "capture-" + orderId,
        body: {},
      });
    } catch {
      // Un ritorno ripetuto può trovare l'ordine già catturato: leggiamo lo stato autorevole.
      order = await paypalRequest("/v2/checkout/orders/" + encodeURIComponent(orderId));
    }
    const result = await mutate(undefined, (state) =>
      recordPayPalCapture(state, actorFor(state, req.session), order),
    );
    res.json({ ok: true, recorded: result.result, revision: result.revision });
  } catch (error) {
    next(error);
  }
});

app.post("/api/reminders", async (req, res, next) => {
  try {
    const result = await mutate(req.body.revision, (state) => {
      allowed(actorFor(state, req.session), ["Amministratore"]);
      state.outbox ??= [];
      const today = new Date().toLocaleDateString("sv-SE", {
        timeZone: "Europe/Rome",
      });
      let count = 0;
      for (const e of state.enrollments.filter((e) => !e.sospesa)) {
        const report = enrollmentDues(state, e, today),
          user = state.users.find((u) => u.id === e.utente);
        const key = e.id + ":" + today;
        if (
          report.available &&
          report.source === "Registrato" &&
          report.overdue > 0 &&
          user?.email &&
          !state.outbox.some((x) => x.key === key)
        ) {
          state.outbox.push({
            id: randomUUID(),
            key,
            utente: user.id,
            email: user.email,
            tipo: "promemoria",
            testo:
              "Risulta un residuo scaduto di " +
              (report.overdue / 100).toFixed(2) +
              " EUR. Accedi alla tua area Artyou per consultare le quote.",
            stato: "Bozza",
          });
          count++;
        }
      }
      return { bozze: count };
    });
    res.json(result);
  } catch (e) {
    next(e);
  }
});
app.post("/api/send-draft", async (req, res, next) => {
  try {
    const claimed = await mutate(req.body.revision, (state) =>
      claimDraft(state, actorFor(state, req.session), req.body.id),
    );
    const row = claimed.result;
    let outcome;
    try {
      const delivery = await sendEmail({
        to: row.email,
        subject: row.oggetto || "Artyou · " + row.tipo,
        text: row.testo,
        id: row.id,
      });
      outcome = {
        status: "Inviata",
        providerId: delivery.id,
        note: "Accettata dal servizio email; consegna da verificare nel provider",
      };
    } catch (e) {
      outcome = e.notAttempted
        ? {
            status: "Errore configurazione",
            note: "Invio non tentato: configura il servizio email prima di riprovare",
          }
        : {
            status: "Esito da verificare",
            note: "Controlla il provider email prima di qualsiasi nuovo invio",
          };
    }
    const result = await mutate(undefined, (state) =>
      settleDraft(state, row.id, outcome),
    );
    res.json(result);
  } catch (e) {
    next(e);
  }
});
app.use(
  express.static(fileURLToPath(new URL("./public", import.meta.url)), {
    index: "index.html",
  }),
);
app.use((err, req, res, _next) => {
  const known = err instanceof HttpError || err instanceof OperationError;
  const stripeStatus = req.path === "/api/stripe-webhook" ? stripeWebhookErrorStatus(err, err?.stripeWebhookPhase) : null;
  const status = known ? err.status : stripeStatus || 503;
  console.error("[http-error]", {
    method: req.method,
    path: req.path,
    status,
    errorName: err?.name || "Error",
    errorCode: typeof err?.code === "string" ? err.code : undefined,
    errorNumber: Number.isInteger(err?.errno) ? err.errno : undefined,
  });
  res.status(status).json({
    error: known
      ? err.message
      : "Servizio non configurato o temporaneamente indisponibile",
  });
});
if (process.env.PORT) app.listen(Number(process.env.PORT));
export default app;
