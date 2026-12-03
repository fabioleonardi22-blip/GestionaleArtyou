// Bootstrap una tantum del primo amministratore per la sola Beta/QA, SENZA aprire la registrazione pubblica.
// Spento di default. Modalità (BETA_FIRST_ADMIN_MODE): "dry-run" (sola lettura, stampa solo conteggi e
// l'esito dei guard) oppure "create". Non scrive mai se un guard non è soddisfatto. Idempotente.
// La password arriva da BETA_FIRST_ADMIN_PASSWORD e non viene mai scritta nei log.
import { randomUUID } from "node:crypto";
import { checkNewPassword } from "./activation-codes.js";
import { bootstrapAdminEmails } from "./bootstrap-admins.js";

export const FIRST_ADMIN_EMAIL = "fabioleonardi22@gmail.com";
export const FIRST_ADMIN_CONFIRM = "CREATE_FIRST_QA_ADMIN";
// Ambiente Railway QA (identificativo non segreto): qualsiasi altro ambiente, Production compresa, è rifiutato.
export const QA_ENVIRONMENT_ID = "0b74123f-7642-48fe-8529-133ace24c796";
const LOCK_NAME = "artyou_first_qa_admin";

// Host e nome del database dalla DATABASE_URL, senza credenziali.
export function dbIdentity(url) {
  try {
    const u = new URL(url);
    return { host: u.hostname.toLowerCase(), database: decodeURIComponent(u.pathname.replace(/^\//, "")) };
  } catch {
    return { host: "", database: "" };
  }
}

// Guard puri: restituisce "" se si può procedere, altrimenti il motivo (mai valori sensibili).
export function guard(env = process.env) {
  const mode = env.BETA_FIRST_ADMIN_MODE;
  if (!mode) return "disattivato";
  if (mode !== "dry-run" && mode !== "create") return "modalità non valida";
  if (env.ARTYOU_ENV !== "beta") return "ARTYOU_ENV non è beta";
  if (env.BETA_SHARED_DB === "true") return "database beta condiviso: nessuna azione";
  if (env.BOOTSTRAP_SIGNUP_OPEN === "true") return "registrazione pubblica aperta: nessuna azione";
  if (env.EMAIL_DELIVERY_ENABLED === "true") return "invio email attivo: nessuna azione";
  if (String(env.STRIPE_SECRET_KEY || "").startsWith("sk_live_"))
    return "chiave Stripe live presente: nessuna azione";
  if (
    String(env.BETA_FIRST_ADMIN_EMAIL || "")
      .trim()
      .toLowerCase() !== FIRST_ADMIN_EMAIL
  )
    return "BETA_FIRST_ADMIN_EMAIL diversa dall'indirizzo ammesso";
  const configuredBootstrapAdmins = bootstrapAdminEmails(env);
  if (!configuredBootstrapAdmins.includes(FIRST_ADMIN_EMAIL))
    return "l'indirizzo non è tra gli amministratori bootstrap: non diventerebbe admin";
  // In beta ogni email nell'allowlist è amministratore anche senza una riga in anagrafica.
  // Creare il primo admin mentre esistono altri indirizzi bootstrap darebbe accesso admin
  // anche a quegli account: perciò il bootstrap è ammesso solo con allowlist esattamente singola.
  if (configuredBootstrapAdmins.length !== 1)
    return "sono configurati altri amministratori bootstrap: nessuna azione";
  if (env.RAILWAY_ENVIRONMENT_ID !== QA_ENVIRONMENT_ID) return "ambiente Railway diverso da QA";
  const id = dbIdentity(env.DATABASE_URL);
  if (!id.host || !id.database) return "DATABASE_URL non leggibile";
  if (!id.host.endsWith(".railway.internal")) return "host database non interno a Railway";
  const expectedHost = String(env.BETA_FIRST_ADMIN_DB_HOST || "")
    .trim()
    .toLowerCase();
  const expectedName = String(env.BETA_FIRST_ADMIN_DB_NAME || "").trim();
  if (!expectedHost || !expectedName) return "allowlist host/database mancante";
  if (id.host !== expectedHost || id.database !== expectedName) return "host o database non in allowlist";
  if (mode === "create") {
    if (env.BETA_FIRST_ADMIN_CONFIRM !== FIRST_ADMIN_CONFIRM) return "conferma esplicita mancante";
    if (checkNewPassword(env.BETA_FIRST_ADMIN_PASSWORD)) return "password non valida";
  }
  return "";
}

// Stato senza dati personali: solo conteggi (SELECT in sola lettura, nessuna email esce dal database).
export async function inspect({ db, table, readState }, run = db()) {
  const [[totals]] = await run.execute("SELECT COUNT(*) AS n FROM " + table("ag_auth_user"));
  const [[same]] = await run.execute(
    "SELECT COUNT(*) AS n FROM " + table("ag_auth_user") + " WHERE LOWER(email)=?",
    [FIRST_ADMIN_EMAIL],
  );
  const { state } = await readState();
  const lower = (v) =>
    String(v || "")
      .trim()
      .toLowerCase();
  return {
    authUsers: Number(totals.n),
    authUserWithEmail: Number(same.n),
    stateUsers: (state.users || []).length,
    stateAdminsOtherEmail: (state.users || []).filter(
      (u) => /Amministratore/.test(u.ruolo || "") && lower(u.email) !== FIRST_ADMIN_EMAIL,
    ).length,
  };
}

export async function provisionFirstAdmin({ env = process.env, log = console.log, deps } = {}) {
  const blocked = guard(env);
  if (blocked) {
    if (blocked !== "disattivato") log("Primo amministratore non creato: " + blocked);
    return { skipped: true, reason: blocked };
  }
  const { auth } = deps?.auth ? deps : await import("./auth.js");
  const store = deps?.store || (await import("./store.js"));
  const { db, table } = store;
  const id = dbIdentity(env.DATABASE_URL);
  // Verifica sulla connessione reale (non solo sull'URL) che il database sia quello in allowlist.
  const [[actual]] = await db().execute("SELECT DATABASE() AS name");
  if (actual?.name !== id.database)
    return { skipped: true, reason: "database connesso diverso da quello in allowlist" };
  log("Primo amministratore: host/db verificati (" + id.host + "/" + id.database + ")");
  const decide = (seen) => {
    if (seen.authUserWithEmail > 0) return "account già presente (idempotente)";
    if (seen.stateAdminsOtherEmail > 0) return "esiste già un altro amministratore";
    return "";
  };
  if (env.BETA_FIRST_ADMIN_MODE !== "create") {
    // Dry-run: soltanto SELECT, nessun lock, nessuna scrittura.
    const seen = await inspect(store);
    log("Dry-run " + JSON.stringify(seen));
    return { skipped: true, reason: decide(seen) || "dry-run", seen, wouldCreate: !decide(seen) };
  }
  const hash = await (await auth().$context).password.hash(env.BETA_FIRST_ADMIN_PASSWORD);
  const conn = await db().getConnection();
  let locked = false;
  try {
    // Un solo esecutore alla volta: un secondo avvio parallelo rinuncia senza scrivere.
    const [[lock]] = await conn.execute("SELECT GET_LOCK(?,0) AS got", [LOCK_NAME]);
    locked = Number(lock.got) === 1;
    if (!locked) return { skipped: true, reason: "esecuzione concorrente in corso" };
    const seen = await inspect(store, conn);
    const reason = decide(seen);
    log("Stato " + JSON.stringify(seen));
    if (reason) return { skipped: true, reason, seen };
    const userId = randomUUID();
    await conn.beginTransaction();
    try {
      // Nessun passaggio dalla registrazione pubblica: scrittura diretta dei soli due record di accesso.
      // L'indice univoco su email è l'ultima difesa contro i duplicati.
      await conn.execute(
        "INSERT INTO " +
          table("ag_auth_user") +
          " (id,name,email,emailVerified,createdAt,updatedAt) VALUES (?,?,?,1,CURRENT_TIMESTAMP(3),CURRENT_TIMESTAMP(3))",
        [userId, "Amministratore QA", FIRST_ADMIN_EMAIL],
      );
      await conn.execute(
        "INSERT INTO " +
          table("ag_auth_account") +
          " (id,accountId,providerId,userId,password,createdAt,updatedAt) VALUES (?,?,'credential',?,?,CURRENT_TIMESTAMP(3),CURRENT_TIMESTAMP(3))",
        [randomUUID(), userId, userId, hash],
      );
      await conn.commit();
    } catch (error) {
      await conn.rollback().catch(() => {});
      throw error;
    }
    log("Primo amministratore creato (id " + userId + ")");
    return { skipped: false, userId, seen };
  } finally {
    if (locked) await conn.execute("SELECT RELEASE_LOCK(?)", [LOCK_NAME]).catch(() => {});
    conn.release();
  }
}

// Esito sicuro (nessun dato personale, nessun messaggio d'errore grezzo) per log e diagnostica.
const REASON_CODES = [
  [/^disattivato/, "disabled"],
  [/^dry-run$/, "dry_run_ok"],
  [/idempotente/, "account_already_present"],
  [/altro amministratore$/, "other_admin_exists"],
  [/^modalità non valida/, "invalid_mode"],
  [/^ARTYOU_ENV/, "not_beta_env"],
  [/^ambiente Railway/, "not_qa_environment"],
  [/^database connesso diverso/, "connected_db_mismatch"],
  [
    /^host o database non in allowlist|^host database non interno|^DATABASE_URL non leggibile|^allowlist/,
    "db_guard",
  ],
  [/^BETA_FIRST_ADMIN_EMAIL|bootstrap/, "email_guard"],
  [/^database beta condiviso|^registrazione pubblica|^invio email|^chiave Stripe/, "unsafe_environment"],
];
export const reasonCode = (reason) =>
  REASON_CODES.find(([re]) => re.test(String(reason || "")))?.[1] || "other";
const safeToken = (v) =>
  v == null
    ? undefined
    : String(v)
        .replace(/[^A-Za-z0-9_.-]/g, "")
        .slice(0, 60) || undefined;
export const safeError = (error) => ({
  type: safeToken(error?.name) || "Error",
  code: safeToken(error?.code),
});
const COUNT_KEYS = ["authUsers", "authUserWithEmail", "stateUsers", "stateAdminsOtherEmail"];
export const safeCounts = (seen) =>
  seen
    ? Object.fromEntries(COUNT_KEYS.map((k) => [k, Number.isFinite(seen[k]) ? Number(seen[k]) : null]))
    : undefined;

// Riepilogo strutturato e sicuro del risultato di provisionFirstAdmin.
export function safeSummary(result) {
  const status =
    result.skipped === false ? "created" : result.seen && "wouldCreate" in result ? "dry-run" : "skipped";
  const out = { status, reasonCode: reasonCode(result.reason || (status === "created" ? "created" : "")) };
  if (status === "created") out.reasonCode = "created";
  if (status === "dry-run") out.wouldCreate = Boolean(result.wouldCreate);
  const counts = safeCounts(result.seen);
  if (counts) out.counts = counts;
  return out;
}

// Usato da migrate.js: un errore non blocca l'avvio, ma non viene mai ignorato: esito strutturato in una riga di log.
export async function runFirstAdminBootstrap({
  env = process.env,
  log = console.log,
  logError = console.error,
  provision = provisionFirstAdmin,
} = {}) {
  const mode = env.BETA_FIRST_ADMIN_MODE || "";
  let summary;
  try {
    summary = safeSummary(await provision({ env, log }));
  } catch (error) {
    summary = { status: "error", reasonCode: "exception", error: safeError(error) };
    logError("FIRST_ADMIN_BOOTSTRAP " + JSON.stringify({ mode, ...summary }));
    return summary;
  }
  if (mode) log("FIRST_ADMIN_BOOTSTRAP " + JSON.stringify({ mode, ...summary }));
  return summary;
}
