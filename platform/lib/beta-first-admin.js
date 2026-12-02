// Bootstrap una tantum del primo amministratore per la sola Beta/QA, SENZA aprire la registrazione pubblica.
// Spento di default. Modalità (BETA_FIRST_ADMIN_MODE): "dry-run" (sola lettura, stampa solo conteggi e
// l'esito dei guard) oppure "create". Non scrive mai se un guard non è soddisfatto. Idempotente.
// La password arriva da BETA_FIRST_ADMIN_PASSWORD e non viene mai scritta nei log.
import { randomUUID } from "node:crypto";
import { checkNewPassword } from "./activation-codes.js";
import { isBootstrapAdminEmail } from "./bootstrap-admins.js";

export const FIRST_ADMIN_EMAIL = "fabioleonardi22@gmail.com";
export const FIRST_ADMIN_CONFIRM = "CREATE_FIRST_QA_ADMIN";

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
  if (String(env.STRIPE_SECRET_KEY || "").startsWith("sk_live_")) return "chiave Stripe live presente: nessuna azione";
  if (String(env.BETA_FIRST_ADMIN_EMAIL || "").trim().toLowerCase() !== FIRST_ADMIN_EMAIL)
    return "BETA_FIRST_ADMIN_EMAIL diversa dall'indirizzo ammesso";
  if (!isBootstrapAdminEmail(FIRST_ADMIN_EMAIL, env))
    return "l'indirizzo non è tra gli amministratori bootstrap: non diventerebbe admin";
  const id = dbIdentity(env.DATABASE_URL);
  if (!id.host || !id.database) return "DATABASE_URL non leggibile";
  if (!id.host.endsWith(".railway.internal")) return "host database non interno a Railway";
  const expectedHost = String(env.BETA_FIRST_ADMIN_DB_HOST || "").trim().toLowerCase();
  const expectedName = String(env.BETA_FIRST_ADMIN_DB_NAME || "").trim();
  if (!expectedHost || !expectedName) return "allowlist host/database mancante";
  if (id.host !== expectedHost || id.database !== expectedName) return "host o database non in allowlist";
  if (mode === "create") {
    if (env.BETA_FIRST_ADMIN_CONFIRM !== FIRST_ADMIN_CONFIRM) return "conferma esplicita mancante";
    if (checkNewPassword(env.BETA_FIRST_ADMIN_PASSWORD)) return "password non valida";
  }
  return "";
}

// Stato senza dati personali: conteggi e presenza dell'email ammessa.
export async function inspect({ db, table, readState }) {
  const [users] = await db().execute("SELECT email FROM " + table("ag_auth_user"));
  const { state } = await readState();
  const email = FIRST_ADMIN_EMAIL;
  const lower = (v) => String(v || "").trim().toLowerCase();
  return {
    authUsers: users.length,
    authUserWithEmail: users.filter((u) => lower(u.email) === email).length,
    stateUsers: (state.users || []).length,
    stateAdminsOtherEmail: (state.users || []).filter(
      (u) => /Amministratore/.test(u.ruolo || "") && lower(u.email) !== email,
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
  const { db, table, readState } = store;
  const id = dbIdentity(env.DATABASE_URL);
  const seen = await inspect({ db, table, readState });
  log("Primo amministratore: host/db verificati (" + id.host + "/" + id.database + ") " + JSON.stringify(seen));
  if (seen.authUserWithEmail > 0) return { skipped: true, reason: "account già presente (idempotente)", seen };
  if (seen.stateAdminsOtherEmail > 0) return { skipped: true, reason: "esiste già un altro amministratore", seen };
  if (env.BETA_FIRST_ADMIN_MODE !== "create") return { skipped: true, reason: "dry-run", seen, wouldCreate: true };
  const hash = await (await auth().$context).password.hash(env.BETA_FIRST_ADMIN_PASSWORD);
  const userId = randomUUID();
  const conn = await db().getConnection();
  try {
    await conn.beginTransaction();
    // Nessun passaggio dalla registrazione pubblica: scrittura diretta dei soli due record di accesso.
    await conn.execute(
      "INSERT INTO " +
        table("ag_auth_user") +
        " (id,name,email,emailVerified,createdAt,updatedAt) VALUES (?,?,?,1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",
      [userId, "Amministratore QA", FIRST_ADMIN_EMAIL],
    );
    await conn.execute(
      "INSERT INTO " +
        table("ag_auth_account") +
        " (id,accountId,providerId,userId,password,createdAt,updatedAt) VALUES (?,?,'credential',?,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",
      [randomUUID(), userId, userId, hash],
    );
    await conn.commit();
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
  log("Primo amministratore creato (id " + userId + ")");
  return { skipped: false, userId, seen };
}
