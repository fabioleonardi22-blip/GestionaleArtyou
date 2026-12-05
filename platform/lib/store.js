// Accesso all'archivio del gestionale.
//
// Fonte autorevole: la riga JSON `ag_state` (revisione + stato completo).
// Copia relazionale: tabelle `ag_rec_*` (vedi relational.js), scritte nella stessa transazione
// con AG_RELATIONAL_MIRROR=true e lette al posto del JSON con AG_RELATIONAL_READ=true.
import mysql from "mysql2/promise";
import { automaticCheckpoint } from "./automatic-backups.js";
import { validateFinancialDecisions } from "./finance.js";
import { HttpError } from "./access.js";
import Model from "./model.cjs";
import { validateMembershipPayments } from "../public/memberships.js";
import { validateRendicontoData } from "./rendiconto-actions.js";
import {
  RELATIONAL_TABLES,
  relationalMirrorEnabled,
  relationalReadEnabled,
  mirrorInTransaction,
  readRelational,
  syncRelational,
  compareRelational,
  recordConflicts,
} from "./relational.js";

let pool;
export const betaMode = () => process.env.ARTYOU_ENV === "beta";
export const sharedBetaMode = () => betaMode() && process.env.BETA_SHARED_DB === "true";
export const table = (name) => (sharedBetaMode() ? "beta_" : "") + name;
export const MAX_ARCHIVE_BYTES = 15 * 1024 * 1024;

export function db() {
  if (!process.env.DATABASE_URL) throw new HttpError(503, "Database non configurato");
  if (!pool)
    pool = mysql.createPool({
      uri: process.env.DATABASE_URL,
      connectionLimit: 5,
      timezone: "Z",
      ssl: process.env.MYSQL_SSL === "true" ? { rejectUnauthorized: true } : undefined,
    });
  return pool;
}

let betaSetupPromise;
export async function ensureBetaStorage() {
  if (!sharedBetaMode()) return;
  if (!betaSetupPromise)
    betaSetupPromise = (async () => {
      const connection = await db().getConnection();
      try {
        for (const name of [
          "ag_state",
          "ag_backups",
          "ag_auth_user",
          "ag_auth_session",
          "ag_auth_account",
          "ag_auth_verification",
          "ag_auth_rate_limit",
          ...(relationalMirrorEnabled() ? RELATIONAL_TABLES : []),
        ]) {
          await connection.execute("CREATE TABLE IF NOT EXISTS " + table(name) + " LIKE " + name);
        }
        // Audit 10/10/2026 (A7): la beta non copia più l'archivio dei soci né gli account reali.
        // Parte vuota; per dati realistici usare scripts/build-beta-db.mjs (database separato, dati anonimizzati).
        await connection.execute(
          "INSERT IGNORE INTO " + table("ag_state") + "(id,revision,payload) VALUES(1,0,?)",
          [JSON.stringify(emptyState())],
        );
      } finally {
        connection.release();
      }
    })().catch((error) => {
      betaSetupPromise = undefined;
      throw error;
    });
  return betaSetupPromise;
}

export const COLLECTION_NAMES = [
  "users",
  "courses",
  "campaigns",
  "memberships",
  "enrollments",
  "lessons",
  "attendance",
  "payments",
  "expenses",
  "refunds",
  "transfers",
  "drafts",
  "archives",
  "audit",
  "ledger",
  "teacherReports",
  "outbox",
  "webhookEvents",
  "documents",
  "documentRequirements",
  "membershipPayments",
  "financialDecisions",
  "mirrorDecisions",
  "syncRuns",
  "otherMovements",
  "contracts",
];
export const emptyState = () => ({ ...Object.fromEntries(COLLECTION_NAMES.map((k) => [k, []])), receipts: [], receiptSequence: 0 });

const parsePayload = (payload) => (typeof payload === "string" ? JSON.parse(payload) : payload);

// Cache in memoria dell'ultimo stato letto, per revisione.
// Prima ogni richiesta API scaricava e analizzava l'intero archivio (fino a 15 MB); ora una richiesta
// legge solo il numero di revisione e, se è invariato, riceve una copia dello stato già in memoria.
// Ogni scrittura (anche da script esterni) incrementa la revisione, quindi la cache non resta indietro.
// Ogni chiamante riceve una copia indipendente: modificarla non tocca la cache.
let cache = null;
export function resetStateCache() {
  cache = null;
}
export { resetRelationalCache } from "./relational.js";
const remember = (revision, state) => {
  cache = { revision, state: structuredClone(state) };
};

async function loadState(revision) {
  if (relationalReadEnabled()) {
    const connection = await db().getConnection();
    try {
      const relational = await readRelational(connection, revision);
      if (relational) {
        // Le ricevute restano nel payload canonico JSON: non fanno parte dello schema relazionale.
        const [canonicalRows] = await connection.execute(
          "SELECT payload FROM " + table("ag_state") + " WHERE id=1",
        );
        const canonical = canonicalRows.length ? parsePayload(canonicalRows[0].payload) : {};
        relational.receipts = structuredClone(canonical.receipts || []);
        relational.receiptSequence = Number.isSafeInteger(canonical.receiptSequence)
          ? canonical.receiptSequence : relational.receipts.length;
        return relational;
      }
    } catch (error) {
      console.error("Lettura relazionale non riuscita:", error?.code || error?.message);
    } finally {
      connection.release();
    }
    console.warn("Copia relazionale non allineata alla revisione " + revision + ": lettura dal JSON");
  }
  const [rows] = await db().execute("SELECT revision,payload FROM " + table("ag_state") + " WHERE id=1");
  if (!rows.length) throw new HttpError(503, "Eseguire migrazione del database");
  return parsePayload(rows[0].payload);
}

export async function readState() {
  await ensureBetaStorage();
  const [rows] = await db().execute("SELECT revision FROM " + table("ag_state") + " WHERE id=1");
  if (!rows.length) throw new HttpError(503, "Eseguire migrazione del database");
  const revision = Number(rows[0].revision);
  if (cache?.revision === revision) return { revision, state: structuredClone(cache.state) };
  const state = await loadState(revision);
  state.receipts ??= [];
  state.receiptSequence ??= state.receipts.length;
  state.contracts ??= [];
  remember(revision, state);
  return { revision, state };
}

// Con { perRecord: true } un salvataggio partito da una revisione vecchia viene accettato se nessun
// record che modifica è stato cambiato da altri nel frattempo (vedi recordConflicts). Serve la copia
// relazionale attiva e allineata; altrimenti, e per importazioni e ripristini, il controllo resta globale.
export const conflictsPerRecordEnabled = (env = process.env) =>
  relationalMirrorEnabled(env) && env.AG_CONFLICTS_PER_RECORD !== "false";
const CONFLICT = "Dati modificati da un altro utente: aggiorna la pagina";

export async function mutate(expected, fn, { perRecord = false } = {}) {
  await ensureBetaStorage();
  const connection = await db().getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute(
      "SELECT revision,payload FROM " + table("ag_state") + " WHERE id=1 FOR UPDATE",
    );
    if (!rows.length) throw new HttpError(503, "Database non inizializzato");
    const revision = Number(rows[0].revision);
    const stale = expected !== undefined && Number(expected) !== revision;
    const scoped = stale && perRecord && conflictsPerRecordEnabled() && Number(expected) < revision;
    if (stale && !scoped) throw new HttpError(409, CONFLICT);
    const state = parsePayload(rows[0].payload);
    await automaticCheckpoint(connection, state, revision);
    const before = scoped ? structuredClone(state) : null;
    const result = await fn(state, { connection, revision });
    if (scoped) {
      // Se il confronto non riesce si resta prudenti: conflitto, come prima della fase 4.
      const conflicts = await recordConflicts(connection, before, state, Number(expected), revision).catch(
        (error) => {
          console.error("Controllo conflitti per record non riuscito:", error?.code || error?.message);
          return null;
        },
      );
      if (conflicts === null || conflicts.length) {
        const error = new HttpError(409, CONFLICT);
        if (conflicts?.length) error.conflicts = conflicts.slice(0, 20);
        throw error;
      }
    }
    const json = JSON.stringify(state);
    if (Buffer.byteLength(json) > MAX_ARCHIVE_BYTES) throw new HttpError(413, "Archivio oltre limite");
    await connection.execute("UPDATE " + table("ag_state") + " SET revision=?,payload=? WHERE id=1", [
      revision + 1,
      json,
    ]);
    // MySQL normalizza l'ordine delle chiavi nelle colonne JSON. La copia relazionale
    // deve quindi essere costruita dal payload effettivamente persistito, non dall'oggetto
    // ancora in memoria, altrimenti le impronte possono divergere pur con dati equivalenti.
    let mirrorState = state;
    if (relationalMirrorEnabled()) {
      const [persisted] = await connection.execute(
        "SELECT payload FROM " + table("ag_state") + " WHERE id=1",
      );
      mirrorState = parsePayload(persisted[0].payload);
    }
    const mirror = relationalMirrorEnabled()
      ? await mirrorInTransaction(connection, mirrorState, revision + 1)
      : null;
    await connection.commit();
    mirror?.commitCache?.();
    // La prossima lettura riparte dal database: così lo stato restituito è sempre quello salvato.
    resetStateCache();
    return { revision: revision + 1, result };
  } catch (e) {
    await connection.rollback();
    throw e;
  } finally {
    connection.release();
  }
}

// Controllo della copia relazionale: conteggi e impronte, nessun dato personale.
export async function checkRelationalCopy({ deep = false } = {}) {
  await ensureBetaStorage();
  const connection = await db().getConnection();
  try {
    const [rows] = await connection.execute(
      "SELECT revision,payload FROM " + table("ag_state") + " WHERE id=1",
    );
    if (!rows.length) throw new HttpError(503, "Eseguire migrazione del database");
    const report = await compareRelational(
      connection,
      parsePayload(rows[0].payload),
      Number(rows[0].revision),
      { deep },
    );
    return { attiva: relationalMirrorEnabled(), letturaDalleTabelle: relationalReadEnabled(), ...report };
  } finally {
    connection.release();
  }
}

// Riscrive l'intera copia relazionale dal JSON, con l'archivio bloccato e senza cambiare revisione.
export async function rebuildRelationalCopy() {
  if (!relationalMirrorEnabled()) throw new HttpError(409, "Copia relazionale non attiva");
  await ensureBetaStorage();
  const connection = await db().getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute(
      "SELECT revision,payload FROM " + table("ag_state") + " WHERE id=1 FOR UPDATE",
    );
    if (!rows.length) throw new HttpError(503, "Database non inizializzato");
    const revision = Number(rows[0].revision);
    const { commitCache, ...stats } = await syncRelational(
      connection,
      parsePayload(rows[0].payload),
      revision,
      { full: true },
    );
    await connection.commit();
    commitCache();
    return stats;
  } catch (e) {
    await connection.rollback();
    throw e;
  } finally {
    connection.release();
  }
}

// Eseguita da migrate.js a ogni avvio quando la copia relazionale è attiva.
// Se la copia non è allineata (prima attivazione, o dopo scritture esterne): salva prima un backup
// cifrato dell'archivio in ag_backups, poi riscrive la copia e la verifica. Non modifica mai ag_state.
// Stampa solo conteggi, mai dati personali.
export async function prepareRelationalCopy(log = console) {
  if (!relationalMirrorEnabled()) return { attiva: false };
  const before = await checkRelationalCopy();
  if (before.allineata) {
    log.log(`Copia relazionale già allineata alla revisione ${before.revisione}`);
    return { attiva: true, allineata: true, riallineata: false };
  }
  let backup = "non creato: BACKUP_ENCRYPTION_KEY assente";
  if (/^[a-f\d]{64}$/i.test(process.env.BACKUP_ENCRYPTION_KEY || "")) {
    const { encryptBackup } = await import("./operations.js");
    const { randomUUID } = await import("node:crypto");
    const [rows] = await db().execute("SELECT revision,payload FROM " + table("ag_state") + " WHERE id=1");
    const id = randomUUID();
    await db().execute("INSERT INTO " + table("ag_backups") + "(id,revision,payload) VALUES(?,?,?)", [
      id,
      Number(rows[0].revision),
      JSON.stringify(encryptBackup(parsePayload(rows[0].payload), Number(rows[0].revision))),
    ]);
    backup = `cifrato ${id} (revisione ${rows[0].revision})`;
  }
  log.log("Backup prima del riallineamento: " + backup);
  const stats = await rebuildRelationalCopy();
  const after = await checkRelationalCopy({ deep: true });
  const righe = after.collezioni.reduce((a, c) => a + c.tabella, 0);
  log.log(
    `Copia relazionale riallineata: ${stats.written} righe scritte in ${after.collezioni.length} collezioni ` +
      `(${righe} righe totali), revisione ${after.revisione}: ${after.allineata ? "ALLINEATA" : "NON ALLINEATA"}`,
  );
  for (const c of after.collezioni.filter((c) => !c.allineata))
    log.log(`  differenza in ${c.collezione}: JSON ${c.json}, tabella ${c.tabella}`);
  return { attiva: true, allineata: after.allineata, riallineata: true, backup };
}

export function importState(raw) {
  let state;
  try {
    state = Model.prepareImport(raw);
  } catch (error) {
    throw new HttpError(400, error?.message || "Backup non valido");
  }
  for (const kind of ["documents", "documentRequirements"]) {
    if (raw[kind] !== undefined && !Array.isArray(raw[kind]))
      throw new HttpError(400, "Formato documenti non valido");
    state[kind] = structuredClone(raw[kind] || []);
    const ids = new Set();
    for (const r of state[kind]) {
      if (!r || typeof r.id !== "string" || !r.id || ids.has(r.id))
        throw new HttpError(400, "ID documenti non valido");
      ids.add(r.id);
    }
  }
  for (const d of state.documents)
    if (
      !state.users.some((u) => u.id === d.utente) ||
      !state.documentRequirements.some((r) => r.id === d.requisito)
    )
      throw new HttpError(400, "Collegamento documenti non valido");
  state.membershipPayments = validateMembershipPayments(raw.membershipPayments, state);
  if (raw.receipts !== undefined && !Array.isArray(raw.receipts))
    throw new HttpError(400, "Formato ricevute non valido");
  state.receipts = structuredClone(raw.receipts || []);
  const receiptIds = new Set(), receiptNumbers = new Set();
  const paymentIds = new Set([...(state.payments || []), ...(state.membershipPayments || [])].map((p) => p.id));
  // Le ricevute restano consultabili anche dopo l’archiviazione del corso: il pagamento
  // originale è conservato nello snapshot immutabile dell’archivio.
  for (const archive of state.archives || []) {
    const archived = archive?.snapshot;
    for (const payment of [...(archived?.payments || []), ...(archived?.membershipPayments || [])])
      if (payment?.id) paymentIds.add(payment.id);
  }
  for (const receipt of state.receipts) {
    if (!receipt || typeof receipt.id !== "string" || !receipt.id || receiptIds.has(receipt.id) ||
        typeof receipt.number !== "string" || !receipt.number || receiptNumbers.has(receipt.number) ||
        !state.users.some((u) => u.id === receipt.userId) || !paymentIds.has(receipt.paymentId) ||
        !Number.isSafeInteger(receipt.amountCents) || receipt.amountCents <= 0)
      throw new HttpError(400, "Ricevuta pagamento non valida");
    receiptIds.add(receipt.id);
    receiptNumbers.add(receipt.number);
  }
  state.receiptSequence = Number.isSafeInteger(raw.receiptSequence) && raw.receiptSequence >= 0
    ? raw.receiptSequence : state.receipts.length;
  state.financialDecisions = validateFinancialDecisions(raw.financialDecisions, state);
  for (const kind of ["mirrorDecisions", "syncRuns"]) {
    if (raw[kind] !== undefined && !Array.isArray(raw[kind]))
      throw new HttpError(400, "Formato sincronizzazione non valido");
    state[kind] = structuredClone(raw[kind] || []);
  }
  if (raw.contracts !== undefined && !Array.isArray(raw.contracts))
    throw new HttpError(400, "Formato contratti non valido");
  if (raw.association !== undefined) state.association = structuredClone(raw.association);
  state.contracts = structuredClone(raw.contracts || []);
  const contractIds = new Set();
  for (const c of state.contracts) {
    if (!c || typeof c.id !== "string" || !c.id || contractIds.has(c.id) || !state.users.some((u) => u.id === c.docente) ||
        !c.ricevuta || !Number.isSafeInteger(c.ricevuta.lordoCent) || c.ricevuta.lordoCent <= 0)
      throw new HttpError(400, "Contratto docente non valido");
    contractIds.add(c.id);
  }
  Object.assign(state, validateRendicontoData(raw));
  state.outbox = [];
  state.webhookEvents = [];
  return state;
}
