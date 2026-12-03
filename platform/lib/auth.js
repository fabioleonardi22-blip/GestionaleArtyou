import { registrationContext, recordRegistration } from "./registration.js";
import { mutate } from "./store.js";
import { portalOriginFor } from "../public/portal-origin.js";
import { consultationMode } from "../public/consultation.js";
import { betterAuth } from "better-auth";
import { db, table, betaMode, readState } from "./store.js";
import { applicationOrigins } from "./access.js";
import { isBootstrapAdminEmail } from "./bootstrap-admins.js";
let instance;
export function emailEnabled(env = process.env) {
  return !consultationMode && env.EMAIL_DELIVERY_ENABLED === "true";
}
// Codice tecnico del rifiuto (campo "name" di Resend, es. validation_error), solo se ha la forma attesa.
async function providerErrorCode(response) {
  try {
    const name = (await response.json())?.name;
    return typeof name === "string" && /^[a-z0-9_]{1,50}$/.test(name) ? name : "unknown";
  } catch {
    return "unparsed";
  }
}
function resendHint(status) {
  if (status === 401 || status === 403) return "credenziali o permessi del provider rifiutati";
  if (status === 422 || status === 400) return "richiesta non valida (mittente, destinatario o contenuto)";
  if (status === 429) return "limite di invii del provider raggiunto";
  if (status >= 500) return "errore del provider, esito incerto";
  return "rifiuto del provider";
}
export async function sendEmail({ to, subject, text, id }) {
  if (!emailEnabled()) {
    const error = new Error("Invio email sospeso dall’amministratore");
    error.notAttempted = true;
    throw error;
  }
  if (!process.env.RESEND_API_KEY || !process.env.EMAIL_FROM) {
    const error = new Error("Invio email non configurato");
    error.notAttempted = true;
    throw error;
  }
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    signal: AbortSignal.timeout(15000),
    headers: {
      Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
      "Content-Type": "application/json",
      ...(id ? { "Idempotency-Key": id } : {}),
    },
    body: JSON.stringify({ from: process.env.EMAIL_FROM, to: [to], subject, text }),
  });
  if (!response.ok) {
    // Nessun corpo del provider nei log (puo' contenere indirizzi): solo stato, codice tecnico e descrizione fissa.
    const code = await providerErrorCode(response);
    console.error("Resend ha rifiutato l'email", {
      status: response.status,
      code,
      hint: resendHint(response.status),
      ref: typeof id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(id) ? id : undefined,
    });
    // Lo stato HTTP distingue un rifiuto definitivo (4xx) da un esito incerto (5xx): vedi lib/payment-reminders.js.
    throw Object.assign(new Error("Invio email fallito"), {
      providerStatus: response.status,
      providerCode: code,
    });
  }
  const result = await response.json();
  if (typeof result.id !== "string" || !result.id) throw new Error("Esito email non verificabile");
  return { id: result.id };
}
// Account riservati: l'email di bootstrap e gli amministratori dell'anagrafica non si
// possono registrare dal modulo pubblico (in beta l'email di bootstrap è admin anche senza
// verifica). Per creare l'account iniziale impostare temporaneamente BOOTSTRAP_SIGNUP_OPEN=true.
export async function signupBlocked(email, env = process.env, loadState = readState) {
  const normalized = String(email || "")
    .trim()
    .toLowerCase();
  if (!normalized) return true;
  if (isBootstrapAdminEmail(normalized, env)) return env.BOOTSTRAP_SIGNUP_OPEN !== "true";
  try {
    const { state } = await loadState();
    return (state.users || []).some(
      (u) =>
        String(u.email || "")
          .trim()
          .toLowerCase() === normalized && u.ruolo === "Amministratore",
    );
  } catch {
    // Fail closed: if the registry cannot be read, never create an unapproved identity.
    return true;
  }
}
export function auth() {
  if (!process.env.BETTER_AUTH_SECRET || !process.env.APP_ORIGIN)
    throw new Error("Autenticazione non configurata");
  if (!instance)
    instance = betterAuth({
      database: db(),
      secret: process.env.BETTER_AUTH_SECRET,
      baseURL: portalOriginFor(process.env) || process.env.APP_ORIGIN,
      basePath: "/api/auth",
      trustedOrigins: applicationOrigins(),
      user: { modelName: table("ag_auth_user") },
      session: { modelName: table("ag_auth_session") },
      account: { modelName: table("ag_auth_account") },
      verification: { modelName: table("ag_auth_verification") },
      rateLimit: { enabled: true, storage: "database", modelName: table("ag_auth_rate_limit") },
      advanced: { ipAddress: { ipAddressHeaders: ["x-artyou-client-ip"] } },
      databaseHooks: {
        user: {
          create: {
            before: async (user) => ((await signupBlocked(user?.email)) ? false : undefined),
            after: async (user) => {
              const registration = registrationContext.getStore();
              if (registration)
                await mutate(undefined, (state) => recordRegistration(state, user, registration));
            },
          },
        },
      },
      emailAndPassword: {
        enabled: true,
        requireEmailVerification: !betaMode(),
        minPasswordLength: 12,
        sendResetPassword: async ({ user, url }) =>
          sendEmail({
            to: user.email,
            subject: "Artyou · Recupera accesso",
            text: `Apri questo link per recuperare l’accesso: ${url}`,
          }),
      },
      emailVerification: {
        // Attivazione automatica: alla registrazione parte l'email con il link di conferma,
        // anche in beta. L'accesso resta limitato alle email presenti nell'anagrafica.
        sendOnSignUp: emailEnabled(),
        sendOnSignIn: emailEnabled(),
        autoSignInAfterVerification: false,
        sendVerificationEmail: async ({ user, url }) =>
          sendEmail({
            to: user.email,
            subject: "Artyou · Conferma il tuo account",
            text: `Ciao, per attivare il tuo accesso al gestionale Artyou apri questo link:\n\n${url}\n\nSe non hai creato tu l'account, ignora questa email.`,
          }),
      },
    });
  return instance;
}
