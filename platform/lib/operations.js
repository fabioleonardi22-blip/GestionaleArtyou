import { consultationMode } from "../public/consultation.js";
import { createCipheriv, createDecipheriv, randomBytes, createHash } from "node:crypto";
import { automaticBackupsEnabled } from "./automatic-backups.js";
import { HttpError, allowed, actorFor } from "./access.js";
import { importState } from "./store.js";

const digest = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const financialKeys = [
  "payments",
  "membershipPayments",
  "expenses",
  "refunds",
  "transfers",
  "ledger",
  "checkouts",
  "webhookEvents",
  "financialDecisions",
  "otherMovements",
];
const financialDigest = (state) => digest(financialKeys.map((k) => [k, state[k] || []]));
function key() {
  const value = process.env.BACKUP_ENCRYPTION_KEY;
  if (!/^[a-f\d]{64}$/i.test(value || ""))
    throw new HttpError(503, "Imposta una chiave backup di 64 caratteri esadecimali");
  return Buffer.from(value, "hex");
}
export function readiness(env = process.env) {
  return [
    [
      "Database",
      Boolean(env.DATABASE_URL),
      "Configurazione presente; la lettura dell’archivio è riuscita per questa sessione.",
    ],
    ["Accesso", Boolean(env.BETTER_AUTH_SECRET && env.APP_ORIGIN), "Autenticazione e origine applicazione."],
    [
      "Email",
      Boolean(
        !consultationMode && env.EMAIL_DELIVERY_ENABLED === "true" && env.RESEND_API_KEY && env.EMAIL_FROM,
      ),
      consultationMode
        ? "Invio disattivato in modalità consultazione."
        : env.EMAIL_DELIVERY_ENABLED === "true"
          ? "Configurazione presente; consegna e dominio mittente da collaudare."
          : "Invio sospeso dall’amministratore, comprese registrazioni e recupero password.",
    ],
    [
      "Documenti privati",
      Boolean(env.BLOB_READ_WRITE_TOKEN),
      env.BLOB_READ_WRITE_TOKEN
        ? "Configurazione presente; caricamento e lettura da collaudare."
        : "Archiviazione privata non configurata: caricamento documenti indisponibile.",
    ],
    [
      "Pagamenti di prova",
      Boolean(
        !consultationMode && env.STRIPE_SECRET_KEY?.startsWith("sk_test_") && env.STRIPE_WEBHOOK_SECRET,
      ),
      consultationMode
        ? "Pagamenti e webhook disattivati in modalità consultazione."
        : env.STRIPE_SECRET_KEY?.startsWith("sk_test_") && env.STRIPE_WEBHOOK_SECRET
          ? "Solo modalità test; webhook da collaudare."
          : "Credenziali sandbox e webhook non configurati: pagamenti di prova indisponibili.",
    ],
    [
      "Checkpoint automatici",
      automaticBackupsEnabled(env),
      "Prima della prima modifica di ogni ora, nella stessa transazione MySQL. Richiede una chiave backup; non include password o file allegati.",
    ],
    [
      "Backup cifrati",
      /^[a-f\d]{64}$/i.test(env.BACKUP_ENCRYPTION_KEY || ""),
      /^[a-f\d]{64}$/i.test(env.BACKUP_ENCRYPTION_KEY || "")
        ? "Backup JSON applicativo cifrato; esclusi password e allegati. Non sostituisce un backup SQL completo."
        : "Chiave di cifratura assente: backup applicativo cifrato indisponibile.",
    ],
  ].map(([nome, configurato, nota]) => ({ nome, configurato, nota }));
}
export function encryptBackup(state, revision) {
  const iv = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", key(), iv);
  cipher.setAAD(Buffer.from("artyou-backup-v1"));
  const { recoveryBackup, ...archive } = state;
  const payload = JSON.stringify({
    format: "artyou-state-v1",
    createdAt: new Date().toISOString(),
    revision,
    state: archive,
  });
  const data = Buffer.concat([cipher.update(payload, "utf8"), cipher.final()]).toString("base64");
  return {
    format: "artyou-encrypted-v1",
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    data,
  };
}
export function decryptBackup(envelope) {
  const secret = key();
  try {
    if (
      envelope?.format !== "artyou-encrypted-v1" ||
      typeof envelope.data !== "string" ||
      envelope.data.length > 22 * 1024 * 1024
    )
      throw Error();
    const iv = Buffer.from(envelope.iv, "base64"),
      tag = Buffer.from(envelope.tag, "base64");
    if (iv.length !== 12 || tag.length !== 16) throw Error();
    const cipher = createDecipheriv("aes-256-gcm", secret, iv);
    cipher.setAAD(Buffer.from("artyou-backup-v1"));
    cipher.setAuthTag(tag);
    const payload = JSON.parse(
      Buffer.concat([cipher.update(Buffer.from(envelope.data, "base64")), cipher.final()]).toString("utf8"),
    );
    if (payload.format !== "artyou-state-v1" || !payload.state) throw Error();
    return payload;
  } catch {
    throw new HttpError(400, "Backup non valido, alterato o cifrato con un’altra chiave");
  }
}
// importState() copies only the collections it validates, so server-owned top-level keys written
// outside those collections would silently vanish on restore. Keep them explicitly:
// - dataFixes: markers of one-off migrations; losing them makes `npm run migrate` apply the fix again.
//   The union of current and archived markers is kept, so a fix is never "un-applied".
// - activationCodes: hashed one-time codes with attempt counters; like outbox they must not roll back
//   (a rollback would reset the attempts). Current codes are kept for users that still exist.
// - registrationRequests: signup history, part of the archive; restored from it, validated.
// - testAccess: pointer to the beta test account; kept only while its user still exists.
function carryOverServerState(current, archived, restored) {
  const arrayOrEmpty = (v, label) => {
    if (v === undefined) return [];
    if (!Array.isArray(v)) throw new HttpError(400, "Formato non valido: " + label);
    return v;
  };
  const fixes = new Map();
  for (const f of [
    ...arrayOrEmpty(archived.dataFixes, "dataFixes"),
    ...arrayOrEmpty(current.dataFixes, "dataFixes"),
  ])
    if (f && typeof f.id === "string" && f.id) fixes.set(f.id, structuredClone(f));
  if (fixes.size) restored.dataFixes = [...fixes.values()];
  const codes = arrayOrEmpty(current.activationCodes, "activationCodes").filter((c) =>
    restored.users.some((u) => u.id === c.userId),
  );
  if (codes.length) restored.activationCodes = structuredClone(codes);
  const requests = arrayOrEmpty(archived.registrationRequests, "registrationRequests");
  const requestIds = new Set();
  for (const r of requests) {
    if (!r || typeof r.id !== "string" || !r.id || requestIds.has(r.id))
      throw new HttpError(400, "ID richieste di registrazione non valido");
    requestIds.add(r.id);
  }
  if (requests.length) restored.registrationRequests = structuredClone(requests);
  if (current.testAccess?.userId && restored.users.some((u) => u.id === current.testAccess.userId))
    restored.testAccess = structuredClone(current.testAccess);
}
export function prepareRestore(current, envelope, session) {
  allowed(actorFor(current, session), ["Amministratore"]);
  const payload = decryptBackup(envelope),
    restored = importState(payload.state);
  allowed(actorFor(restored, session), ["Amministratore"]);
  if (financialDigest(current) !== financialDigest(payload.state))
    throw new HttpError(
      409,
      "Pagamenti o movimenti sono cambiati: ripristino bloccato per preservare lo storico finanziario",
    );
  // External effects and deduplication must never roll back with an archive.
  for (const k of ["outbox", "checkouts", "webhookEvents", "stripeAnomalies"]) restored[k] = structuredClone(current[k] || []);
  for (const checkout of restored.checkouts)
    if (
      checkout.membership
        ? !restored.memberships.some((m) => m.id === checkout.membership)
        : !restored.enrollments.some((e) => e.id === checkout.enrollment)
    )
      throw new HttpError(409, "Il backup rimuove una tessera o iscrizione collegata a un pagamento online");
  for (const row of restored.outbox)
    if (!restored.users.some((u) => u.id === row.utente))
      throw new HttpError(409, "Il backup rimuove un destinatario con comunicazioni registrate");
  // Keep current file metadata: restoring old pointers could lose access to new uploads.
  restored.documents = structuredClone(current.documents || []);
  restored.documentRequirements = structuredClone(current.documentRequirements || []);
  for (const d of restored.documents)
    if (!restored.users.some((u) => u.id === d.utente))
      throw new HttpError(409, "Il backup rimuove il proprietario di un documento");
  restored.audit = structuredClone(current.audit || []);
  carryOverServerState(current, payload.state, restored);
  return {
    state: restored,
    token: digest(envelope),
    createdAt: payload.createdAt,
    counts: Object.fromEntries(
      ["users", "courses", "enrollments", "lessons", "attendance", "payments"].map((k) => [
        k,
        restored[k].length,
      ]),
    ),
  };
}
export function claimDraft(state, actor, id) {
  allowed(actor, ["Amministratore"]);
  const row = state.outbox?.find((r) => r.id === id);
  if (!row || !["Bozza", "Errore configurazione"].includes(row.stato))
    throw new HttpError(409, "Invio già avviato o esito da verificare: nessun reinvio automatico");
  const users = state.users.filter((u) => u.email?.trim().toLowerCase() === row.email?.trim().toLowerCase());
  if (users.length !== 1 || users[0].id !== row.utente)
    throw new HttpError(409, "Destinatario cambiato o ambiguo: ricrea la bozza");
  row.stato = "In invio";
  row.tentativi ??= [];
  row.tentativi.push({ data: new Date().toISOString(), stato: "In invio" });
  return structuredClone(row);
}
export function settleDraft(state, id, outcome) {
  const row = state.outbox?.find((r) => r.id === id);
  if (!row || row.stato !== "In invio") throw new HttpError(409, "Stato dell’invio cambiato");
  row.stato = outcome.status;
  Object.assign(row.tentativi.at(-1), { stato: outcome.status, nota: outcome.note });
  if (outcome.status === "Inviata") {
    row.invio = new Date().toISOString();
    if (outcome.providerId) row.providerId = outcome.providerId;
  }
  return { stato: row.stato };
}
