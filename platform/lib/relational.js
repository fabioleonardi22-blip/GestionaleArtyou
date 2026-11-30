// Archivio relazionale (M11, fase 2 della ristrutturazione).
//
// Oggi l'archivio vive in una sola riga JSON (`ag_state`). Questo modulo ne tiene una copia
// fedele in tabelle MySQL, una per collezione, nella stessa transazione di ogni salvataggio:
//
//   ag_rec_<collezione>  una riga per record: chiave, posizione, JSON esatto (colonna `record`), impronta
//                        e colonne tipizzate indicizzate (email, corso, importo in centesimi…)
//   ag_rec_root          i valori non-lista dello stato (importMetadata, sourceExports, …)
//   ag_rec_meta          revisione, numero di righe e impronta complessiva per collezione
//
// Regole di sicurezza:
// - `ag_state` resta la fonte autorevole. Questo modulo non lo modifica mai.
// - Scrittura attiva solo con AG_RELATIONAL_MIRROR=true; lettura solo con AG_RELATIONAL_READ=true
//   e solo se la copia ha esattamente la stessa revisione del JSON (altrimenti si legge il JSON).
// - Un errore della copia non blocca il salvataggio: si torna al savepoint, la copia resta indietro
//   di revisione e viene riallineata al salvataggio successivo (la sincronizzazione è differenziale
//   rispetto a ciò che c'è davvero nelle tabelle, quindi si ripara da sola).
// - Il JSON di ogni record è salvato come testo, non come tipo JSON di MySQL, per restituire lo stato
//   identico byte per byte (MySQL riordina le chiavi dei JSON).
import { createHash } from "node:crypto";
import { table } from "./store.js";

export const relationalMirrorEnabled = (env = process.env) => env.AG_RELATIONAL_MIRROR === "true";
export const relationalReadEnabled = (env = process.env) =>
  relationalMirrorEnabled(env) && env.AG_RELATIONAL_READ === "true";

// Utility di normalizzazione per le colonne tipizzate: non lanciano mai eccezioni,
// un valore non interpretabile diventa NULL (il dato originale resta intatto nel JSON).
const str = (max) => (v) => (v === undefined || v === null || v === "" ? null : String(v).slice(0, max));
const email = (v) => (v ? String(v).trim().toLowerCase().slice(0, 254) || null : null);
const cents = (v) => {
  if (v === undefined || v === null || v === "") return null;
  const n = Math.round(Number(v) * 100);
  return Number.isSafeInteger(n) ? n : null;
};
const date = (v) => (/^\d{4}-\d{2}-\d{2}/.test(String(v ?? "")) ? String(v).slice(0, 10) : null);
const bool = (v) => (v === true ? 1 : v === false ? 0 : null);

const ID = "VARCHAR(64) NULL";
const col = (name, type, read) => ({ name, type, read });

// Colonne tipizzate per collezione. Sono solo per ricerche e controlli: il record completo è nel JSON.
// Le collezioni non elencate (audit, outbox, ledger, …) hanno solo chiave, posizione e JSON.
export const COLUMNS = {
  users: [
    col("nome", "VARCHAR(255) NULL", (r) => str(255)(r.nome)),
    col("email", "VARCHAR(254) NULL", (r) => email(r.email)),
    col("ruolo", "VARCHAR(32) NULL", (r) => str(32)(r.ruolo)),
    col("test_account", "TINYINT(1) NULL", (r) => bool(r.testAccount)),
  ],
  courses: [
    col("nome", "VARCHAR(255) NULL", (r) => str(255)(r.nome)),
    col("docente", ID, (r) => str(64)(r.docente)),
    col("stato", "VARCHAR(32) NULL", (r) => str(32)(r.stato)),
    col("inizio", "DATE NULL", (r) => date(r.inizio)),
    col("fine", "DATE NULL", (r) => date(r.fine)),
    col("posti", "INT NULL", (r) => (Number.isInteger(r.posti) ? r.posti : null)),
  ],
  campaigns: [
    col("stato", "VARCHAR(32) NULL", (r) => str(32)(r.stato)),
    col("importo_cent", "BIGINT NULL", (r) => cents(r.importo)),
    col("inizio", "DATE NULL", (r) => date(r.inizio)),
    col("fine", "DATE NULL", (r) => date(r.fine)),
  ],
  memberships: [
    col("utente", ID, (r) => str(64)(r.utente)),
    col("campagna", ID, (r) => str(64)(r.campagna)),
    col("numero", "VARCHAR(64) NULL", (r) => str(64)(r.numero)),
    col("stato", "VARCHAR(32) NULL", (r) => str(32)(r.stato)),
  ],
  enrollments: [
    col("utente", ID, (r) => str(64)(r.utente)),
    col("corso", ID, (r) => str(64)(r.corso)),
    col("piano", "VARCHAR(64) NULL", (r) => str(64)(r.piano)),
    col("inizio", "DATE NULL", (r) => date(r.inizio)),
    col("sospesa", "TINYINT(1) NULL", (r) => bool(r.sospesa)),
  ],
  lessons: [col("corso", ID, (r) => str(64)(r.corso)), col("data", "DATE NULL", (r) => date(r.data))],
  attendance: [
    col("lezione", ID, (r) => str(64)(r.lezione)),
    col("iscrizione", ID, (r) => str(64)(r.iscrizione)),
    col("presente", "TINYINT(1) NULL", (r) => bool(r.presente)),
  ],
  payments: [
    col("iscrizione", ID, (r) => str(64)(r.iscrizione)),
    col("importo_cent", "BIGINT NULL", (r) => cents(r.importo)),
    col("data", "DATE NULL", (r) => date(r.data)),
    col("metodo", "VARCHAR(64) NULL", (r) => str(64)(r.metodo)),
    col("stripe_session", "VARCHAR(255) NULL", (r) => str(255)(r.stripeSession)),
  ],
  membershipPayments: [
    col("tessera", ID, (r) => str(64)(r.tessera ?? r.membership)),
    col("importo_cent", "BIGINT NULL", (r) => cents(r.importo)),
    col("data", "DATE NULL", (r) => date(r.data)),
  ],
  expenses: [
    col("tipo", "VARCHAR(32) NULL", (r) => str(32)(r.tipo)),
    col("importo_cent", "BIGINT NULL", (r) => cents(r.importo)),
    col("data", "DATE NULL", (r) => date(r.data)),
  ],
  refunds: [
    col("docente", ID, (r) => str(64)(r.docente)),
    col("importo_cent", "BIGINT NULL", (r) => cents(r.importo)),
    col("data", "DATE NULL", (r) => date(r.data)),
  ],
  transfers: [
    col("docente", ID, (r) => str(64)(r.docente)),
    col("importo_cent", "BIGINT NULL", (r) => cents(r.importo)),
    col("data", "DATE NULL", (r) => date(r.data)),
  ],
  otherMovements: [
    col("tipo", "VARCHAR(32) NULL", (r) => str(32)(r.tipo)),
    col("voce", "VARCHAR(16) NULL", (r) => str(16)(r.voce)),
    col("importo_cent", "BIGINT NULL", (r) => cents(r.importo)),
    col("data", "DATE NULL", (r) => date(r.data)),
  ],
  documents: [col("utente", ID, (r) => str(64)(r.utente)), col("requisito", ID, (r) => str(64)(r.requisito))],
};

// Collezioni sempre presenti nello stato (stesso elenco di emptyState in store.js).
// Una collezione nuova comparsa nello stato viene comunque copiata, in una tabella creata dalla migrazione
// successiva: finché la tabella non esiste la copia segnala il ritardo e la lettura resta sul JSON.
export const COLLECTIONS = [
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
];

const snake = (name) => name.replace(/[A-Z]/g, (c) => "_" + c.toLowerCase());
export const tableFor = (collection) => "ag_rec_" + snake(collection);
const TABLE_OPTIONS = "ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci";

function collectionDDL(collection) {
  const extra = COLUMNS[collection] || [];
  const parts = [
    "rkey VARCHAR(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL PRIMARY KEY",
    "pos INT NOT NULL",
    "record LONGTEXT NOT NULL",
    "hash CHAR(64) NOT NULL",
    "revision BIGINT NOT NULL",
    ...extra.map((c) => `${c.name} ${c.type}`),
    `KEY idx_pos (pos)`,
    ...extra.filter((c) => c.name !== "nome").map((c) => `KEY idx_${c.name} (${c.name})`),
  ];
  return `CREATE TABLE IF NOT EXISTS ${tableFor(collection)} (${parts.join(", ")}) ${TABLE_OPTIONS}`;
}

export const RELATIONAL_DDL = [
  ...COLLECTIONS.map(collectionDDL),
  `CREATE TABLE IF NOT EXISTS ag_rec_root (k VARCHAR(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL PRIMARY KEY, record LONGTEXT NOT NULL, hash CHAR(64) NOT NULL, revision BIGINT NOT NULL) ${TABLE_OPTIONS}`,
  `CREATE TABLE IF NOT EXISTS ag_rec_meta (collection VARCHAR(64) NOT NULL PRIMARY KEY, revision BIGINT NOT NULL, row_count INT NOT NULL, digest CHAR(64) NOT NULL, updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP) ${TABLE_OPTIONS}`,
];
export const RELATIONAL_TABLES = [...COLLECTIONS.map(tableFor), "ag_rec_root", "ag_rec_meta"];
const ROOT = "__root__";

const sha = (text) => createHash("sha256").update(text).digest("hex");

// Chiave stabile di ogni record. Se tutti i record della collezione hanno un id testuale unico
// si usa l'id (le modifiche toccano solo le righe cambiate); altrimenti la posizione nella lista
// (audit e simili, dove l'id non è unico o manca).
export function recordKeys(rows) {
  const ids = rows.map((r) => (r && typeof r.id === "string" && r.id ? r.id : null));
  const unique = ids.every(Boolean) && new Set(ids).size === ids.length;
  if (!unique) return rows.map((_, i) => "@" + i);
  return ids.map((id) => (id.length <= 180 ? "id:" + id : "idh:" + sha(id)));
}

// Righe desiderate per una collezione, a partire dallo stato.
export function collectionRows(collection, list) {
  const rows = Array.isArray(list) ? list : [];
  const keys = recordKeys(rows);
  const extra = COLUMNS[collection] || [];
  return rows.map((record, pos) => {
    const data = JSON.stringify(record ?? null);
    const object = record && typeof record === "object" ? record : {};
    return { rkey: keys[pos], pos, data, hash: sha(data), columns: extra.map((c) => c.read(object)) };
  });
}

// Valori non-lista dello stato (e liste di collezioni sconosciute, finché non hanno una tabella).
export function rootRows(state) {
  return Object.entries(state)
    .filter(([k, v]) => v !== undefined && !(COLLECTIONS.includes(k) && Array.isArray(v)))
    .map(([k, v]) => {
      const data = JSON.stringify(v);
      return { k, data, hash: sha(data) };
    });
}

const byKey = (rows) => [...rows].sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : 0));

// Impronta complessiva: dipende da ordine, chiavi e contenuto. Uguale a parità di stato.
export const digestOf = (rows) => sha(rows.map((r) => (r.rkey ?? r.k) + ":" + r.hash).join("\n"));

// Differenza fra righe desiderate e righe presenti (solo chiave, posizione e impronta).
export function diffRows(desired, existing) {
  const current = new Map(existing.map((r) => [r.rkey, r]));
  const upserts = [];
  for (const row of desired) {
    const was = current.get(row.rkey);
    if (!was || was.hash !== row.hash || Number(was.pos) !== row.pos) upserts.push(row);
    current.delete(row.rkey);
  }
  return { upserts, deletes: [...current.keys()] };
}

const CHUNK = 200;
async function upsertCollection(connection, collection, rows, revision) {
  const extra = COLUMNS[collection] || [];
  const names = ["rkey", "pos", "record", "hash", "revision", ...extra.map((c) => c.name)];
  // La revisione di una riga cambia solo se cambia il contenuto: uno spostamento di posizione
  // (per esempio dopo una cancellazione più in alto nella lista) non conta come modifica del record.
  // `revision` è assegnata per prima, quando `hash` contiene ancora il valore precedente.
  const updates = [
    "revision=IF(hash=VALUES(hash),revision,VALUES(revision))",
    ...names.filter((n) => n !== "rkey" && n !== "revision").map((n) => `${n}=VALUES(${n})`),
  ];
  const placeholder = "(" + names.map(() => "?").join(",") + ")";
  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK);
    await connection.query(
      `INSERT INTO ${table(tableFor(collection))} (${names.join(",")}) VALUES ${chunk.map(() => placeholder).join(",")} ON DUPLICATE KEY UPDATE ${updates.join(",")}`,
      chunk.flatMap((r) => [r.rkey, r.pos, r.data, r.hash, revision, ...r.columns]),
    );
  }
}
async function deleteKeys(connection, name, keyColumn, keys) {
  for (let i = 0; i < keys.length; i += CHUNK) {
    const chunk = keys.slice(i, i + CHUNK);
    await connection.query(
      `DELETE FROM ${table(name)} WHERE ${keyColumn} IN (${chunk.map(() => "?").join(",")})`,
      chunk,
    );
  }
}
async function writeMeta(connection, collection, revision, count, digest) {
  await connection.query(
    `INSERT INTO ${table("ag_rec_meta")} (collection,revision,row_count,digest) VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE revision=VALUES(revision),row_count=VALUES(row_count),digest=VALUES(digest)`,
    [collection, revision, count, digest],
  );
}

// Ultima copia scritta da questo processo, per collezione: testo JSON della lista e righe.
// Serve solo a evitare letture e ricalcoli; è usata unicamente se la revisione registrata nel database
// per quella collezione coincide (durante il salvataggio la riga ag_state è bloccata, quindi nessun altro
// processo può scrivere nel frattempo). In ogni altro caso si confronta con le tabelle vere.
const lastWritten = new Map();
export const resetRelationalCache = () => lastWritten.clear();

// Riallinea le tabelle allo stato appena salvato. Scrive solo le righe cambiate.
// Con full=true riscrive ogni riga anche se l'impronta coincide (riallineamento completo).
export async function syncRelational(connection, state, revision, { full = false } = {}) {
  const stats = { revision, written: 0, deleted: 0, collections: 0, skipped: 0 };
  const [meta] = await connection.query(`SELECT collection,revision FROM ${table("ag_rec_meta")}`);
  const stored = new Map(meta.map((m) => [m.collection, Number(m.revision)]));
  const trusted = (name) => {
    const cached = lastWritten.get(name);
    return cached && stored.get(name) === cached.revision ? cached : null;
  };
  const pending = new Map();
  for (const collection of COLLECTIONS) {
    const text = JSON.stringify(state[collection] ?? []);
    const cached = full ? null : trusted(collection);
    if (cached && cached.text === text) {
      await writeMeta(connection, collection, revision, cached.rows.length, cached.digest);
      pending.set(collection, { ...cached, revision });
      stats.skipped++;
      continue;
    }
    const desired = collectionRows(collection, state[collection]);
    let existing = cached?.rows;
    if (!existing)
      [existing] = await connection.query(`SELECT rkey,pos,hash FROM ${table(tableFor(collection))}`);
    const diff = diffRows(desired, existing);
    const upserts = full ? desired : diff.upserts;
    const deletes = diff.deletes;
    await upsertCollection(connection, collection, upserts, revision);
    await deleteKeys(connection, tableFor(collection), "rkey", deletes);
    const digest = digestOf(desired);
    await writeMeta(connection, collection, revision, desired.length, digest);
    pending.set(collection, {
      revision,
      text,
      digest,
      rows: desired.map(({ rkey, pos, hash }) => ({ rkey, pos, hash })),
    });
    stats.written += upserts.length;
    stats.deleted += deletes.length;
    stats.collections++;
  }
  const roots = rootRows(state);
  const [existingRoots] = await connection.query(`SELECT k,hash FROM ${table("ag_rec_root")}`);
  const known = new Map(existingRoots.map((r) => [r.k, r.hash]));
  for (const r of roots) {
    if (full || known.get(r.k) !== r.hash)
      await connection.query(
        `INSERT INTO ${table("ag_rec_root")} (k,record,hash,revision) VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE record=VALUES(record),hash=VALUES(hash),revision=VALUES(revision)`,
        [r.k, r.data, r.hash, revision],
      );
    known.delete(r.k);
  }
  await deleteKeys(connection, "ag_rec_root", "k", [...known.keys()]);
  await writeMeta(connection, ROOT, revision, roots.length, digestOf(byKey(roots)));
  // La cache si aggiorna solo a copia riuscita; il commit avviene subito dopo nel chiamante.
  // Se il commit fallisse, le revisioni nel database non coinciderebbero e la cache verrebbe ignorata.
  return { ...stats, commitCache: () => pending.forEach((v, k) => lastWritten.set(k, v)) };
}

// Copia dentro la transazione del salvataggio, isolata da un savepoint:
// se fallisce, il salvataggio del JSON prosegue e la copia resta indietro (lo dirà il controllo).
export async function mirrorInTransaction(connection, state, revision, log = console) {
  await connection.query("SAVEPOINT ag_relational");
  try {
    const { commitCache, ...stats } = await syncRelational(connection, state, revision);
    await connection.query("RELEASE SAVEPOINT ag_relational");
    return { ok: true, ...stats, commitCache };
  } catch (error) {
    await connection.query("ROLLBACK TO SAVEPOINT ag_relational");
    lastWritten.clear();
    log.error?.("Copia relazionale non aggiornata:", error?.code || error?.message);
    return { ok: false, error: error?.code || "errore" };
  }
}

// Ricostruisce lo stato dalle tabelle. Restituisce null se la copia non è alla revisione attesa.
export async function readRelational(connection, expectedRevision) {
  const [meta] = await connection.query(`SELECT collection,revision FROM ${table("ag_rec_meta")}`);
  const revisions = new Map(meta.map((m) => [m.collection, Number(m.revision)]));
  for (const name of [...COLLECTIONS, ROOT]) if (revisions.get(name) !== expectedRevision) return null;
  const state = {};
  const [roots] = await connection.query(`SELECT k,record FROM ${table("ag_rec_root")}`);
  for (const r of roots) state[r.k] = JSON.parse(r.record);
  for (const collection of COLLECTIONS) {
    const [rows] = await connection.query(`SELECT record FROM ${table(tableFor(collection))} ORDER BY pos`);
    state[collection] = rows.map((r) => JSON.parse(r.record));
  }
  return state;
}

// Confronto completo JSON ↔ tabelle, per il pannello amministratore e lo script di verifica.
// Legge dalle tabelle solo chiavi, posizioni e impronte (nessun dato personale) e le confronta
// con quelle calcolate dal JSON. Con deep=true ricalcola anche l'impronta del testo salvato.
export async function compareRelational(connection, state, revision, { deep = false } = {}) {
  const [meta] = await connection.query(`SELECT collection,revision FROM ${table("ag_rec_meta")}`);
  const revisions = new Map(meta.map((m) => [m.collection, Number(m.revision)]));
  const collezioni = [];
  const push = (name, expected, actual, corrupted = 0) => {
    const expectedDigest = digestOf(expected);
    const actualDigest = digestOf(actual);
    const revisionAligned = revisions.get(name) === revision;
    const digestAligned = expectedDigest === actualDigest;
    collezioni.push({
      collezione: name === ROOT ? "(valori generali)" : name,
      json: expected.length,
      tabella: actual.length,
      revisioneCopia: revisions.get(name) ?? null,
      righeAlterate: corrupted,
      improntaJson: expectedDigest,
      improntaTabella: actualDigest,
      allineata: revisionAligned && corrupted === 0 && digestAligned,
    });
  };
  for (const collection of COLLECTIONS) {
    const [rows] = await connection.query(
      `SELECT rkey,hash${deep ? ",record" : ""} FROM ${table(tableFor(collection))} ORDER BY pos`,
    );
    const corrupted = deep ? rows.filter((r) => sha(r.record) !== r.hash).length : 0;
    push(collection, collectionRows(collection, state[collection]), rows, corrupted);
  }
  const [roots] = await connection.query(
    `SELECT k,hash${deep ? ",record" : ""} FROM ${table("ag_rec_root")}`,
  );
  const corrupted = deep ? roots.filter((r) => sha(r.record) !== r.hash).length : 0;
  push(ROOT, byKey(rootRows(state)), byKey(roots), corrupted);
  const allineata = collezioni.every((r) => r.allineata);
  // Una differenza trovata qui (per esempio una modifica manuale alle tabelle) rende inaffidabile
  // la cache dell'ultima scrittura: il salvataggio successivo riconfronterà con le tabelle vere.
  if (!allineata) lastWritten.clear();
  return { revisione: revision, allineata, collezioni };
}

// Conflitti per record (fase 4).
// Il client salva indicando la revisione dell'archivio che stava guardando. Se nel frattempo qualcuno
// ha salvato altro, prima l'operazione veniva sempre rifiutata. Ora si confrontano solo i record che
// questa operazione modifica: il conflitto c'è se almeno uno di loro è stato cambiato da altri dopo
// quella revisione. L'operazione stessa gira sempre sullo stato attuale, quindi i suoi controlli
// (posti, duplicati, permessi) valgono sui dati aggiornati.
// Restituisce null se non si può decidere (copia relazionale assente o non allineata): in quel caso
// il chiamante mantiene il comportamento rigido di prima.
export async function recordConflicts(connection, before, after, expected, current) {
  const [meta] = await connection.query(`SELECT collection,revision FROM ${table("ag_rec_meta")}`);
  const revisions = new Map(meta.map((m) => [m.collection, Number(m.revision)]));
  const touched = [];
  for (const collection of COLLECTIONS) {
    const a = JSON.stringify(before[collection] ?? []);
    const b = JSON.stringify(after[collection] ?? []);
    if (a === b) continue;
    if (revisions.get(collection) !== current) return null;
    const old = new Map(collectionRows(collection, before[collection]).map((r) => [r.rkey, r.hash]));
    const keys = [];
    for (const r of collectionRows(collection, after[collection])) {
      if (old.has(r.rkey) && old.get(r.rkey) !== r.hash) keys.push(r.rkey);
      old.delete(r.rkey);
    }
    keys.push(...old.keys()); // record cancellati
    if (keys.length) touched.push([collection, keys]);
  }
  const rootKeys = new Set([...Object.keys(before), ...Object.keys(after)]);
  const changedRoots = [...rootKeys].filter(
    (k) =>
      !(COLLECTIONS.includes(k) && (Array.isArray(before[k]) || Array.isArray(after[k]))) &&
      JSON.stringify(before[k]) !== JSON.stringify(after[k]),
  );
  if (changedRoots.length && revisions.get(ROOT) !== current) return null;
  const conflicts = [];
  for (const [collection, keys] of touched)
    for (let i = 0; i < keys.length; i += CHUNK) {
      const chunk = keys.slice(i, i + CHUNK);
      const [rows] = await connection.query(
        `SELECT rkey FROM ${table(tableFor(collection))} WHERE revision>? AND rkey IN (${chunk.map(() => "?").join(",")})`,
        [expected, ...chunk],
      );
      for (const r of rows) conflicts.push({ collezione: collection, chiave: r.rkey });
    }
  if (changedRoots.length) {
    const [rows] = await connection.query(
      `SELECT k FROM ${table("ag_rec_root")} WHERE revision>? AND k IN (${changedRoots.map(() => "?").join(",")})`,
      [expected, ...changedRoots],
    );
    for (const r of rows) conflicts.push({ collezione: "(valori generali)", chiave: r.k });
  }
  return conflicts;
}
