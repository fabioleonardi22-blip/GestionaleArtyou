import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  scryptSync,
} from "node:crypto";
import { gzipSync, gunzipSync } from "node:zlib";

const FORMAT = "ARTYOU_MYSQL_BACKUP_V1";
const KDF = Object.freeze({ name: "scrypt", N: 16384, r: 8, p: 1, keyLength: 32 });
const MAX_BACKUP_BYTES = 100 * 1024 * 1024;
const MIN_PASSPHRASE_LENGTH = 16;

const identifier = (value) => {
  const name = String(value || "");
  if (!/^[a-zA-Z0-9_]+$/.test(name)) throw new Error("Nome tabella non valido");
  return "`" + name + "`";
};

function requirePassphrase(value) {
  if (typeof value !== "string" || value.length < MIN_PASSPHRASE_LENGTH || value.length > 256)
    throw new Error("La passphrase deve contenere almeno 16 caratteri e non superare 256 caratteri");
  return value;
}

function encode(value) {
  if (Buffer.isBuffer(value) || value instanceof Uint8Array)
    return { $artyouType: "binary", base64: Buffer.from(value).toString("base64") };
  if (value instanceof Date) return { $artyouType: "date", iso: value.toISOString() };
  if (typeof value === "bigint") return { $artyouType: "bigint", value: value.toString() };
  if (Array.isArray(value)) return value.map(encode);
  if (value && typeof value === "object")
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, encode(value[key])]));
  return value;
}

function decode(value) {
  if (Array.isArray(value)) return value.map(decode);
  if (value && typeof value === "object") {
    if (value.$artyouType === "binary") return Buffer.from(value.base64, "base64");
    if (value.$artyouType === "date") return new Date(value.iso);
    if (value.$artyouType === "bigint") return BigInt(value.value);
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, decode(item)]));
  }
  return value;
}

const stableStringify = (value) => JSON.stringify(encode(value));
const sha256 = (value) => createHash("sha256").update(value).digest("hex");
export const normalizeCreateSql = (sql) => {
  const defaultCharset = /DEFAULT CHARSET=([a-z0-9_]+)/i.exec(String(sql || ""))?.[1];
  if (!defaultCharset) return String(sql || "");
  return String(sql).replace(
    new RegExp(" CHARACTER SET " + defaultCharset + "(?= COLLATE )", "gi"),
    "",
  );
};
const volatileAuthTables = (prefix = "") => new Set([
  prefix + "ag_auth_session",
  prefix + "ag_auth_verification",
  prefix + "ag_auth_rate_limit",
]);
const isVolatileAuthTable = (name, prefix = "") => volatileAuthTables(prefix).has(name);

const digestForTables = (tables, prefix = "") => {
  return sha256(
    stableStringify(
      tables.map(({ name, createSql, insertColumns, columnTypes, rows }) => ({
        name,
        createSql: normalizeCreateSql(createSql),
        insertColumns,
        columnTypes,
        rows: isVolatileAuthTable(name, prefix) ? [] : rows,
      })),
    ),
  );
};

export const databaseSnapshotDigest = (tables, prefix = "") => digestForTables(tables, prefix);

const keyFor = (passphrase, salt) =>
  scryptSync(requirePassphrase(passphrase), salt, KDF.keyLength, {
    N: KDF.N,
    r: KDF.r,
    p: KDF.p,
    maxmem: 128 * 1024 * 1024,
  });

function validatePrefix(prefix) {
  if (typeof prefix !== "string" || !/^[a-zA-Z0-9_]*$/.test(prefix))
    throw new Error("Prefisso tabelle non valido");
  return prefix;
}

export async function collectDatabaseSnapshot(pool, { tablePrefix = "" } = {}) {
  const prefix = validatePrefix(tablePrefix);
  const connection = await pool.getConnection();
  try {
    await connection.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
    await connection.query("START TRANSACTION WITH CONSISTENT SNAPSHOT");
    const [[databaseRow]] = await connection.query("SELECT DATABASE() AS name");
    if (!databaseRow?.name) throw new Error("Database MySQL non selezionato");
    const [foundTables] = await connection.query(
      "SELECT TABLE_NAME AS name, ENGINE AS engine FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_TYPE='BASE TABLE' ORDER BY TABLE_NAME",
    );
    const selectedTables = foundTables.filter(
      (row) => !prefix || row.name.startsWith(prefix),
    );
    const unsupportedEngines = selectedTables
      .filter((row) => String(row.engine || "").toUpperCase() !== "INNODB")
      .map((row) => row.name + " (" + String(row.engine || "engine sconosciuto") + ")");
    if (unsupportedEngines.length)
      throw new Error(
        "Backup coerente non sicuro: tutte le tabelle incluse devono usare InnoDB. Tabelle non compatibili: " +
          unsupportedEngines.join(", "),
      );
    const names = selectedTables.map((row) => row.name);
    const stateTable = prefix + "ag_state";
    if (!names.includes(stateTable)) throw new Error("Tabella archivio applicativo non trovata: " + stateTable);
    if (!names.length) throw new Error("Nessuna tabella applicativa trovata");

    const tables = [];
    let totalRows = 0;
    for (const name of names) {
      const quoted = identifier(name);
      const [definitionRows] = await connection.query("SHOW CREATE TABLE " + quoted);
      const createSql = definitionRows[0]?.["Create Table"];
      if (typeof createSql !== "string" || !createSql.startsWith("CREATE TABLE"))
        throw new Error("Definizione tabella non disponibile: " + name);
      const [columnRows] = await connection.query(
        "SELECT COLUMN_NAME AS name, DATA_TYPE AS dataType, EXTRA AS extra FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? ORDER BY ORDINAL_POSITION",
        [name],
      );
      const insertColumns = columnRows
        .filter((column) => !/(VIRTUAL|STORED)\s+GENERATED/i.test(String(column.extra || "")))
        .map((column) => column.name);
      // Le sessioni, le verifiche email e i rate limit sono effimeri: conserva lo schema,
      // ma non esportare token che potrebbero essere revocati prima di un ripristino.
      const rows = isVolatileAuthTable(name, prefix)
        ? []
        : (await connection.query("SELECT * FROM " + quoted))[0];
      const encodedRows = rows.map(encode);
      encodedRows.sort((left, right) => stableStringify(left).localeCompare(stableStringify(right)));
      totalRows += encodedRows.length;
      const columnTypes = Object.fromEntries(columnRows.map((column) => [column.name, String(column.dataType || "").toLowerCase()]));
      tables.push({ name, createSql, insertColumns, columnTypes, rowCount: encodedRows.length, rows: encodedRows });
    }

    const state = tables.find((table) => table.name === stateTable)?.rows?.[0];
    const revision = Number(state?.revision);
    if (!Number.isSafeInteger(revision) || revision < 0)
      throw new Error("Revisione archivio non valida");
    const contentDigest = digestForTables(tables, prefix);
    const snapshot = {
      format: "ARTYOU_MYSQL_SNAPSHOT",
      version: 1,
      meta: {
        databaseName: databaseRow.name,
        tablePrefix: prefix,
        revision,
        createdAt: new Date().toISOString(),
        tableCount: tables.length,
        totalRows,
        tables: tables.map(({ name, rowCount }) => ({ name, rowCount })),
        contentDigest,
      },
      tables,
    };
    await connection.commit();
    return snapshot;
  } catch (error) {
    await connection.rollback().catch(() => {});
    throw error;
  } finally {
    connection.release();
  }
}

export async function createDatabaseBackup(pool, passphrase, options = {}) {
  const snapshot = await collectDatabaseSnapshot(pool, options);
  return encryptDatabaseBackup(snapshot, passphrase);
}

export function encryptDatabaseBackup(snapshot, passphrase) {
  requirePassphrase(passphrase);
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = keyFor(passphrase, salt);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(FORMAT));
  const compressed = gzipSync(Buffer.from(stableStringify(snapshot)));
  if (compressed.length > MAX_BACKUP_BYTES) throw new Error("Backup MySQL oltre il limite di 100 MB");
  const ciphertext = Buffer.concat([cipher.update(compressed), cipher.final()]);
  return {
    format: FORMAT,
    kdf: KDF,
    salt: salt.toString("base64"),
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    ciphertext: ciphertext.toString("base64"),
  };
}

export function decryptDatabaseBackup(envelope, passphrase) {
  requirePassphrase(passphrase);
  if (
    !envelope ||
    envelope.format !== FORMAT ||
    envelope.kdf?.name !== KDF.name ||
    envelope.kdf?.N !== KDF.N ||
    envelope.kdf?.r !== KDF.r ||
    envelope.kdf?.p !== KDF.p
  )
    throw new Error("Formato backup MySQL non riconosciuto");
  const salt = Buffer.from(String(envelope.salt || ""), "base64");
  const iv = Buffer.from(String(envelope.iv || ""), "base64");
  const tag = Buffer.from(String(envelope.tag || ""), "base64");
  const ciphertext = Buffer.from(String(envelope.ciphertext || ""), "base64");
  if (salt.length !== 16 || iv.length !== 12 || tag.length !== 16 || !ciphertext.length || ciphertext.length > MAX_BACKUP_BYTES)
    throw new Error("Backup MySQL incompleto o troppo grande");
  try {
    const decipher = createDecipheriv("aes-256-gcm", keyFor(passphrase, salt), iv);
    decipher.setAAD(Buffer.from(FORMAT));
    decipher.setAuthTag(tag);
    const compressed = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    if (compressed.length > MAX_BACKUP_BYTES) throw new Error("Backup MySQL oltre il limite");
    const snapshot = JSON.parse(gunzipSync(compressed, { maxOutputLength: MAX_BACKUP_BYTES }).toString("utf8"));
    validateSnapshot(snapshot);
    return snapshot;
  } catch {
    throw new Error("Passphrase errata o backup MySQL alterato");
  }
}

function validateSnapshot(snapshot) {
  if (
    snapshot?.format !== "ARTYOU_MYSQL_SNAPSHOT" ||
    snapshot.version !== 1 ||
    !snapshot.meta?.databaseName ||
    !Number.isSafeInteger(Number(snapshot.meta.revision)) ||
    !Array.isArray(snapshot.tables) ||
    !snapshot.tables.length
  )
    throw new Error("Contenuto backup MySQL non valido");
  const seen = new Set();
  for (const table of snapshot.tables) {
    identifier(table.name);
    if (seen.has(table.name) || typeof table.createSql !== "string" || !Array.isArray(table.rows) || !Array.isArray(table.insertColumns) || !table.columnTypes || typeof table.columnTypes !== "object")
      throw new Error("Tabella backup MySQL non valida");
    seen.add(table.name);
    if (table.rowCount !== table.rows.length) throw new Error("Conteggio righe non coerente: " + table.name);
  }
  const expectedDigest = digestForTables(snapshot.tables, snapshot.meta.tablePrefix || "");
  if (expectedDigest !== snapshot.meta.contentDigest) throw new Error("Impronta backup MySQL non valida");
}

export async function verifyDatabaseBackup(pool, envelope, passphrase, options = {}) {
  const snapshot = decryptDatabaseBackup(envelope, passphrase);
  const current = await collectDatabaseSnapshot(pool, {
    tablePrefix: options.tablePrefix ?? snapshot.meta.tablePrefix,
  });
  if (
    current.meta.databaseName !== snapshot.meta.databaseName ||
    current.meta.tablePrefix !== snapshot.meta.tablePrefix ||
    current.meta.revision !== snapshot.meta.revision ||
    current.meta.contentDigest !== snapshot.meta.contentDigest
  )
    throw new Error("Il backup non corrisponde più al database corrente: aggiorna la copia prima del reset");
  return {
    ok: true,
    databaseName: snapshot.meta.databaseName,
    revision: snapshot.meta.revision,
    tableCount: snapshot.meta.tableCount,
    totalRows: snapshot.meta.totalRows,
    tables: snapshot.meta.tables,
    contentDigest: snapshot.meta.contentDigest,
  };
}

export async function restoreDatabaseBackup(pool, envelope, passphrase) {
  const snapshot = decryptDatabaseBackup(envelope, passphrase);
  const prefix = snapshot.meta.tablePrefix || "";
  const persistentTotalRows = snapshot.tables.reduce(
    (sum, table) => sum + (isVolatileAuthTable(table.name, prefix) ? 0 : table.rows.length),
    0,
  );
  const connection = await pool.getConnection();
  try {
    const [existing] = await connection.query(
      "SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_TYPE='BASE TABLE'",
    );
    if (existing.length) throw new Error("Il database di ripristino deve essere vuoto");
    await connection.query("SET FOREIGN_KEY_CHECKS=0");
    for (const table of snapshot.tables) await connection.query(table.createSql);
    for (const table of snapshot.tables) {
      if (isVolatileAuthTable(table.name, prefix) || !table.rows.length || !table.insertColumns.length) continue;
      const columns = table.insertColumns;
      const quotedColumns = columns.map(identifier).join(",");
      const placeholders = "(" + columns.map(() => "?").join(",") + ")";
      for (let offset = 0; offset < table.rows.length; offset += 100) {
        const batch = table.rows.slice(offset, offset + 100);
        const values = batch.flatMap((row) =>
          columns.map((column) => {
            const value = decode(row[column]);
            return table.columnTypes[column] === "json" &&
              value !== null &&
              typeof value === "object" &&
              !Buffer.isBuffer(value) &&
              !(value instanceof Date)
              ? JSON.stringify(value)
              : value;
          }),
        );
        const batchSql =
          "INSERT INTO " + identifier(table.name) + " (" + quotedColumns + ") VALUES " +
          batch.map(() => placeholders).join(",");
        await connection.query(batchSql, values);
      }
    }
    await connection.query("SET FOREIGN_KEY_CHECKS=1");
    var restoreResult = {
      ok: true,
      databaseName: snapshot.meta.databaseName,
      tableCount: snapshot.meta.tableCount,
      totalRows: persistentTotalRows,
      contentDigest: snapshot.meta.contentDigest,
    };
  } catch (error) {
    await connection.query("SET FOREIGN_KEY_CHECKS=1").catch(() => {});
    throw error;
  } finally {
    connection.release();
  }

  // Verifica end-to-end dopo aver rilasciato la connessione usata per il DDL.
  // Il database di destinazione può avere un nome diverso: confrontiamo schema e contenuto.
  const restoredSnapshot = await collectDatabaseSnapshot(pool, {
    tablePrefix: prefix,
  });
  if (
    restoredSnapshot.meta.tableCount !== snapshot.meta.tableCount ||
    restoredSnapshot.meta.totalRows !== persistentTotalRows ||
    restoredSnapshot.meta.contentDigest !== snapshot.meta.contentDigest
  )
    throw new Error("Ripristino MySQL incompleto: l'impronta del database ricreato non corrisponde al backup");

  return restoreResult;
}
