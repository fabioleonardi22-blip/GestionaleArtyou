// Attivazione degli account con codice monouso consegnato di persona (audit 10/10/2026, M12).
// Prima l'amministratore attivava un account non verificato con una nota: chi registrava
// l'email di un socio poteva ottenerne i dati se l'attivazione avveniva per errore.
// Ora l'amministratore genera un codice per quell'account e lo consegna al titolare;
// l'account diventa attivo solo quando chi conosce email e codice lo inserisce.
import { randomInt, createHash, timingSafeEqual, randomUUID } from "node:crypto";

export const CODE_TTL_MS = 7 * 24 * 3600 * 1000;
export const MAX_ATTEMPTS = 5;
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // senza 0/O e 1/I

const normalizeEmail = (email) =>
  String(email || "")
    .trim()
    .toLowerCase();
const normalizeCode = (code) =>
  String(code || "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
const hash = (code, accountId) =>
  createHash("sha256")
    .update("artyou-activation-v1|" + accountId + "|" + normalizeCode(code))
    .digest("hex");

export function generateCode() {
  let raw = "";
  for (let i = 0; i < 10; i++) raw += ALPHABET[randomInt(ALPHABET.length)];
  return raw.slice(0, 5) + "-" + raw.slice(5);
}

// Registra un nuovo codice (sostituisce quelli precedenti dello stesso account) e lo restituisce in chiaro una sola volta.
export function issueActivationCode(
  state,
  { accountId, email, userId, actorId },
  now = Date.now(),
  code = generateCode(),
) {
  state.activationCodes = (state.activationCodes || []).filter(
    (c) => c.accountId !== accountId && c.expiresAt > now,
  );
  state.activationCodes.push({
    id: randomUUID(),
    accountId,
    userId,
    email: normalizeEmail(email),
    hash: hash(code, accountId),
    expiresAt: now + CODE_TTL_MS,
    attempts: 0,
    issuedBy: actorId,
    issuedAt: new Date(now).toISOString(),
  });
  return { code, expiresAt: new Date(now + CODE_TTL_MS).toISOString() };
}

// Verifica email + codice. Non lancia eccezioni sui codici errati: il contatore dei tentativi
// deve essere salvato, quindi il chiamante conferma la transazione e poi risponde con l'errore.
export function redeemActivationCode(state, { email, code }, now = Date.now()) {
  const normalized = normalizeEmail(email);
  const entry = (state.activationCodes || []).find((c) => c.email === normalized && c.expiresAt > now);
  if (!entry) return { ok: false, status: 400, message: "Codice non valido o scaduto" };
  if (entry.attempts >= MAX_ATTEMPTS)
    return { ok: false, status: 429, message: "Troppi tentativi: chiedi un nuovo codice alla segreteria" };
  const expected = Buffer.from(entry.hash, "hex"),
    given = Buffer.from(hash(code, entry.accountId), "hex");
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
    entry.attempts++;
    return { ok: false, status: 400, message: "Codice non valido o scaduto" };
  }
  state.activationCodes = state.activationCodes.filter((c) => c !== entry);
  return { ok: true, accountId: entry.accountId, userId: entry.userId };
}

// Audit 11/10/2026: il riscatto del codice imposta la password e azzera ogni accesso precedente.
// Senza questo passaggio chi registrava per primo l'email di un socio (con una password sua)
// si vedeva attivare l'account quando il vero socio inseriva il codice ricevuto dalla segreteria.
export const MIN_PASSWORD_LENGTH = 12;
export const MAX_PASSWORD_LENGTH = 128;

export function checkNewPassword(password, confirm) {
  const value = typeof password === "string" ? password : "";
  if (value.length < MIN_PASSWORD_LENGTH || value.length > MAX_PASSWORD_LENGTH)
    return `La nuova password deve avere da ${MIN_PASSWORD_LENGTH} a ${MAX_PASSWORD_LENGTH} caratteri`;
  if (confirm !== undefined && confirm !== value) return "Le due password non coincidono";
  return "";
}

// Da eseguire nella stessa transazione che consuma il codice, prima di attivare l'account.
// `tableName` restituisce il nome reale della tabella (prefisso beta incluso).
export async function replaceCredentials(connection, tableName, accountId, passwordHash) {
  if (!accountId || !passwordHash) throw new Error("Dati di attivazione incompleti");
  // Tutte le sessioni aperte prima dell'attivazione vengono chiuse.
  await connection.execute("DELETE FROM " + tableName("ag_auth_session") + " WHERE userId=?", [accountId]);
  // Nessun altro metodo di accesso collegato all'account sopravvive.
  await connection.execute(
    "DELETE FROM " + tableName("ag_auth_account") + " WHERE userId=? AND providerId<>'credential'",
    [accountId],
  );
  // Eventuali link di recupero password già emessi non valgono più.
  await connection.execute(
    "DELETE FROM " +
      tableName("ag_auth_verification") +
      " WHERE value=? AND identifier LIKE 'reset-password:%'",
    [accountId],
  );
  const [updated] = await connection.execute(
    "UPDATE " +
      tableName("ag_auth_account") +
      " SET password=?,updatedAt=CURRENT_TIMESTAMP WHERE userId=? AND providerId='credential'",
    [passwordHash, accountId],
  );
  if (!updated || updated.affectedRows === 0)
    await connection.execute(
      "INSERT INTO " +
        tableName("ag_auth_account") +
        " (id,accountId,providerId,userId,password,createdAt,updatedAt) VALUES (?,?,'credential',?,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",
      [randomUUID(), accountId, accountId, passwordHash],
    );
}
