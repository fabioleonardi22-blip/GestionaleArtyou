// Diagnostica QA in sola lettura del dry-run del primo amministratore.
// GET /internal/beta-first-admin-dry-run con "Authorization: Bearer <BETA_DIAGNOSTIC_SECRET>".
// Disponibile solo se: ARTYOU_ENV=beta, RAILWAY_ENVIRONMENT_ID = QA, BETA_FIRST_ADMIN_MODE=dry-run
// e BETA_DIAGNOSTIC_SECRET (almeno 32 caratteri) è impostato. In ogni altro caso risponde 404.
// Esegue soltanto le SELECT del dry-run; non crea nulla, non restituisce email, password o messaggi d'errore grezzi.
import { createHash, timingSafeEqual } from "node:crypto";
import { QA_ENVIRONMENT_ID, provisionFirstAdmin, safeError, safeSummary } from "./beta-first-admin.js";

export const DIAGNOSTIC_PATH = "/internal/beta-first-admin-dry-run";
export const MIN_SECRET_LENGTH = 32;

export function diagnosticEnabled(env = process.env) {
  return (
    env.ARTYOU_ENV === "beta" &&
    env.RAILWAY_ENVIRONMENT_ID === QA_ENVIRONMENT_ID &&
    env.BETA_FIRST_ADMIN_MODE === "dry-run" &&
    String(env.BETA_DIAGNOSTIC_SECRET || "").length >= MIN_SECRET_LENGTH
  );
}

const digest = (v) => createHash("sha256").update(String(v)).digest();
export function authorized(header, secret) {
  const m = /^Bearer (\S+)$/.exec(String(header || ""));
  return Boolean(m) && timingSafeEqual(digest(m[1]), digest(secret));
}

// Restituisce { status, body }. `deps` = { db, table, readState } (lo store); iniettabile nei test.
export async function firstAdminDiagnostic({ env = process.env, authorization, deps } = {}) {
  if (!diagnosticEnabled(env)) return { status: 404, body: { error: "Not found" } };
  if (!authorized(authorization, env.BETA_DIAGNOSTIC_SECRET))
    return { status: 401, body: { error: "Unauthorized" } };
  // Copia dell'ambiente senza credenziali di creazione: la modalità create non è raggiungibile da qui.
  const safeEnv = { ...env, BETA_FIRST_ADMIN_MODE: "dry-run" };
  for (const k of ["BETA_FIRST_ADMIN_PASSWORD", "BETA_FIRST_ADMIN_CONFIRM", "BETA_DIAGNOSTIC_SECRET"])
    delete safeEnv[k];
  try {
    const store = deps || (await import("./store.js"));
    const result = await provisionFirstAdmin({
      env: safeEnv,
      log() {},
      deps: { auth: () => null, store },
    });
    const summary = safeSummary(result);
    if (summary.status === "created") throw new Error("unexpected");
    return { status: 200, body: { ok: true, mode: "dry-run", ...summary } };
  } catch (error) {
    return {
      status: 500,
      body: { ok: false, mode: "dry-run", status: "error", reasonCode: "exception", error: safeError(error) },
    };
  }
}

export const diagnosticHandler = (getDeps) => async (req, res) => {
  const { status, body } = await firstAdminDiagnostic({
    authorization: req.headers.authorization,
    deps: getDeps?.(),
  });
  res.set("Cache-Control", "no-store").status(status).json(body);
};
