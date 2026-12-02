import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
} from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";

export const FULL_BACKUP_FORMAT = "artyou-mysql-full-v1";
const MAX_BACKUP_BYTES = 256 * 1024 * 1024;
const IDENTIFIER = /^[A-Za-z0-9_$]+$/;

function encryptionKey(env = process.env) {
  const value = env.BACKUP_ENCRYPTION_KEY;
  if (!/^[a-f\d]{64}$/i.test(value || "")) {
    throw new Error("BACKUP_ENCRYPTION_KEY deve contenere 64 caratteri esadecimali");
  }
  return Buffer.from(value, "hex");
}

function identifier(value) {
  if (!IDENTIFIER.test(value || "")) throw new Error("Identificativo MySQL non valido");
  return "`" + value + "`";
}

function countObjects(rows) {
  return rows.reduce((total, row) => total + Number(row.rowCount || 0), 0);
}

function portableViewDefinition(sql) {
  return sql
    .replace(/\s+DEFINER=(?:`(?:``|[^`])*`|[^\s]+)@(?:`(?:``|[^`])*`|[^\s]+)/i, "")
    .replace(/\bSQL\s+SECURITY\s+DEFINER\b/i, "SQL SECURITY INVOKER");
}

export async function captureDatabaseSnapshot(connection) {
  const [schemaRows] = await connection.query(
    "SELECT DEFAULT_CHARACTER_SET_NAME AS charsetName, DEFAULT_COLLATION_NAME AS collationName " +
      "FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = DATABASE()",
  );
  if (!schemaRows.length) throw new Error("Database MySQL corrente non identificabile");

  const [unsupported] = await connection.query(
    "SELECT " +
      "(SELECT COUNT(*) FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = DATABASE()) AS triggersCount, " +
      "(SELECT COUNT(*) FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA = DATABASE()) AS routinesCount, " +
      "(SELECT COUNT(*) FROM information_schema.EVENTS WHERE EVENT_SCHEMA = DATABASE()) AS eventsCount",
  );
  const unsupportedCount = Object.values(unsupported[0] || {}).reduce((n, value) => n + Number(value || 0), 0);
  if (unsupportedCount) {
    throw new Error(
      "Backup interrotto: il database contiene trigger, routine o eventi non ancora supportati. Nessuna copia parziale caricata.",
    );
  }

  const [catalog] = await connection.query(
    "SELECT TABLE_NAME AS tableName, TABLE_TYPE AS tableType, ENGINE AS engine " +
      "FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() ORDER BY TABLE_NAME",
  );
  if (!catalog.length) throw new Error("Il database non contiene tabelle o viste");

  const objects = [];
  for (const item of catalog) {
    const name = String(item.tableName);
    const quoted = identifier(name);
    if (item.tableType === "VIEW") {
      const [definitionRows] = await connection.query("SHOW CREATE VIEW " + quoted);
      const createSql = definitionRows[0]?.["Create View"];
      if (typeof createSql !== "string" || !createSql.trim()) {
        throw new Error("Definizione vista non leggibile: " + name);
      }
      objects.push({ name, type: "VIEW", createSql: portableViewDefinition(createSql), rows: [], rowCount: 0 });
      continue;
    }
    if (item.tableType !== "BASE TABLE") throw new Error("Tipo oggetto MySQL non supportato: " + item.tableType);
    if (String(item.engine || "").toLowerCase() !== "innodb") {
      throw new Error("Backup interrotto: la tabella " + name + " non usa InnoDB; snapshot consistente non garantibile.");
    }
    const [definitionRows] = await connection.query("SHOW CREATE TABLE " + quoted);
    const createSql = definitionRows[0]?.["Create Table"];
    if (typeof createSql !== "string" || !createSql.trim()) {
      throw new Error("Definizione tabella non leggibile: " + name);
    }
    const [columnRows] = await connection.query("SHOW FULL COLUMNS FROM " + quoted);
    const columns = columnRows.map((column) => String(column.Field));
    const insertColumns = columnRows
      .filter((column) => !/GENERATED/i.test(String(column.Extra || "")))
      .map((column) => String(column.Field));
    if (!columns.length) throw new Error("Colonne non leggibili nella tabella: " + name);
    const [rows] = await connection.query(
      "SELECT " + columns.map(identifier).join(",") + " FROM " + quoted,
    );
    objects.push({ name, type: "TABLE", createSql, columns, insertColumns, rows, rowCount: rows.length });
  }

  return {
    format: FULL_BACKUP_FORMAT,
    createdAt: new Date().toISOString(),
    database: {
      charset: schemaRows[0].charsetName,
      collation: schemaRows[0].collationName,
    },
    objectCount: objects.length,
    rowCount: countObjects(objects),
    objects,
  };
}

export function encryptDatabaseSnapshot(snapshot, env = process.env) {
  if (snapshot?.format !== FULL_BACKUP_FORMAT || !Array.isArray(snapshot.objects) || !snapshot.objects.length) {
    throw new Error("Snapshot MySQL incompleto o non valido");
  }
  const plaintext = Buffer.from(JSON.stringify(snapshot), "utf8");
  if (plaintext.length > MAX_BACKUP_BYTES) {
    throw new Error("Backup oltre il limite di sicurezza di 256 MB");
  }
  const compressed = gzipSync(plaintext, { level: 9 });
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(env), iv);
  cipher.setAAD(Buffer.from(FULL_BACKUP_FORMAT));
  const ciphertext = Buffer.concat([cipher.update(compressed), cipher.final()]);
  return {
    format: FULL_BACKUP_FORMAT,
    algorithm: "aes-256-gcm+gzip",
    createdAt: snapshot.createdAt,
    objectCount: snapshot.objectCount,
    rowCount: snapshot.rowCount,
    plaintextBytes: plaintext.length,
    compressedBytes: compressed.length,
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    data: ciphertext.toString("base64"),
  };
}

export function decryptDatabaseSnapshot(envelope, env = process.env) {
  try {
    if (
      envelope?.format !== FULL_BACKUP_FORMAT ||
      envelope.algorithm !== "aes-256-gcm+gzip" ||
      typeof envelope.data !== "string" ||
      envelope.data.length > 360 * 1024 * 1024
    ) throw new Error("invalid envelope");
    const iv = Buffer.from(envelope.iv, "base64");
    const tag = Buffer.from(envelope.tag, "base64");
    if (iv.length !== 12 || tag.length !== 16) throw new Error("invalid auth data");
    const decipher = createDecipheriv("aes-256-gcm", encryptionKey(env), iv);
    decipher.setAAD(Buffer.from(FULL_BACKUP_FORMAT));
    decipher.setAuthTag(tag);
    const compressed = Buffer.concat([
      decipher.update(Buffer.from(envelope.data, "base64")),
      decipher.final(),
    ]);
    const plaintext = gunzipSync(compressed, { maxOutputLength: MAX_BACKUP_BYTES });
    const snapshot = JSON.parse(plaintext.toString("utf8"));
    if (
      snapshot?.format !== FULL_BACKUP_FORMAT ||
      !Array.isArray(snapshot.objects) ||
      snapshot.objects.length !== Number(envelope.objectCount) ||
      countObjects(snapshot.objects) !== Number(envelope.rowCount)
    ) throw new Error("invalid snapshot");
    for (const object of snapshot.objects) {
      if (
        !object ||
        !IDENTIFIER.test(object.name || "") ||
        !["TABLE", "VIEW"].includes(object.type) ||
        typeof object.createSql !== "string" ||
        !Array.isArray(object.rows) ||
        (object.type === "TABLE" && (!Array.isArray(object.columns) || !Array.isArray(object.insertColumns) || object.insertColumns.some((column) => !object.columns.includes(column)))) ||
        object.rowCount !== object.rows.length ||
        (object.type === "VIEW" && object.rows.length)
      ) throw new Error("invalid object");
    }
    return snapshot;
  } catch {
    throw new Error("Backup MySQL non valido, alterato o cifrato con una chiave diversa");
  }
}

function reviveBinary(value) {
  if (Buffer.isBuffer(value)) return value;
  if (Array.isArray(value)) return value.map(reviveBinary);
  if (value && typeof value === "object") {
    if (
      value.type === "Buffer" &&
      Array.isArray(value.data) &&
      value.data.every((byte) => Number.isInteger(byte) && byte >= 0 && byte <= 255)
    ) return Buffer.from(value.data);
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, reviveBinary(item)]));
  }
  return value;
}

function mysqlValue(value) {
  const restored = reviveBinary(value);
  return restored && typeof restored === "object" && !Buffer.isBuffer(restored)
    ? JSON.stringify(restored)
    : restored;
}

function orderTablesForRestore(tables) {
  const names = new Set(tables.map((item) => item.name));
  const dependencies = new Map();
  for (const item of tables) {
    const refs = [...item.createSql.matchAll(/\\bREFERENCES\\s+`?([A-Za-z0-9_$]+)`?/gi)]
      .map((match) => match[1])
      .filter((name) => name !== item.name && names.has(name));
    dependencies.set(item.name, new Set(refs));
  }
  const ordered = [];
  const remaining = new Set(tables.map((item) => item.name));
  while (remaining.size) {
    const ready = [...remaining].filter((name) =>
      [...dependencies.get(name)].every((dependency) => !remaining.has(dependency)),
    );
    if (!ready.length) {
      throw new Error("Ripristino interrotto: dipendenze circolari tra tabelle con chiavi esterne non supportate.");
    }
    for (const name of ready) {
      ordered.push(tables.find((item) => item.name === name));
      remaining.delete(name);
    }
  }
  return ordered;
}

export async function restoreSnapshotToEmptyDatabase(connection, snapshot) {
  if (snapshot?.format !== FULL_BACKUP_FORMAT || !Array.isArray(snapshot.objects)) {
    throw new Error("Snapshot MySQL non valido");
  }
  const [existing] = await connection.query(
    "SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()",
  );
  if (existing.length) {
    throw new Error("Ripristino annullato: il database QA di destinazione non è vuoto. Nessun dato è stato modificato.");
  }

  const charset = snapshot.database?.charset;
  const collation = snapshot.database?.collation;
  if (!/^[A-Za-z0-9_]+$/.test(charset || "") || !/^[A-Za-z0-9_]+$/.test(collation || "")) {
    throw new Error("Charset o collation del database nello snapshot non validi");
  }

  const tables = orderTablesForRestore(snapshot.objects.filter((item) => item.type === "TABLE"));
  const views = snapshot.objects.filter((item) => item.type === "VIEW");
  await connection.query("ALTER DATABASE CHARACTER SET " + charset + " COLLATE " + collation);
  await connection.query("SET FOREIGN_KEY_CHECKS = 0");
  try {
    for (const item of tables) {
      await connection.query(item.createSql);
    }
    for (const item of tables) {
      if (!item.rows.length) continue;
      const columns = item.columns;
      if (
        !columns.length ||
        item.rows.some((row) => JSON.stringify(Object.keys(row)) !== JSON.stringify(columns))
      ) {
        throw new Error("Struttura righe incoerente nella tabella " + item.name);
      }
      if (!item.insertColumns.length) continue;
      const columnSql = item.insertColumns.map(identifier).join(",");
      const chunkSize = Math.max(1, Math.floor(50000 / item.insertColumns.length));
      for (let offset = 0; offset < item.rows.length; offset += chunkSize) {
        const chunk = item.rows.slice(offset, offset + chunkSize);
        const tuple = "(" + item.insertColumns.map(() => "?").join(",") + ")";
        const sql = "INSERT INTO " + identifier(item.name) + " (" + columnSql + ") VALUES " +
          chunk.map(() => tuple).join(",");
        const values = chunk.flatMap((row) => item.insertColumns.map((column) => mysqlValue(row[column])));
        await connection.query(sql, values);
      }
    }
    for (const item of views) {
      await connection.query(item.createSql);
    }
  } finally {
    await connection.query("SET FOREIGN_KEY_CHECKS = 1");
  }

  const verified = [];
  for (const item of tables) {
    const [rows] = await connection.query("SELECT COUNT(*) AS total FROM " + identifier(item.name));
    const actual = Number(rows[0].total);
    if (actual !== item.rowCount) throw new Error("Verifica righe fallita per " + item.name);
    verified.push({ name: item.name, rows: actual });
  }
  return {
    objectCount: snapshot.objects.length,
    tableCount: tables.length,
    viewCount: views.length,
    rowCount: verified.reduce((total, item) => total + item.rows, 0),
    verified,
  };
}

export function assertQaRestoreTarget(env = process.env) {
  if (
    env.ARTYOU_ENV !== "beta" ||
    env.BETA_SHARED_DB === "true" ||
    env.BACKUP_RESTORE_TARGET !== "qa-empty-database" ||
    env.BACKUP_RESTORE_CONFIRM !== "RESTORE_TO_EMPTY_QA_ONLY" ||
    !env.DATABASE_URL ||
    !env.PRODUCTION_DATABASE_HOST ||
    !env.PRODUCTION_DATABASE_NAME ||
    !env.BACKUP_RESTORE_DATABASE_NAME
  ) {
    throw new Error("Ripristino consentito soltanto su un database QA dedicato, vuoto e confermato esplicitamente");
  }
  const target = new URL(env.DATABASE_URL);
  const productionHost = String(env.PRODUCTION_DATABASE_HOST).toLowerCase();
  const database = decodeURIComponent(target.pathname.slice(1));
  if (
    !target.hostname ||
    target.hostname.toLowerCase() === productionHost ||
    !database ||
    database !== env.BACKUP_RESTORE_DATABASE_NAME ||
    database === env.PRODUCTION_DATABASE_NAME
  ) {
    throw new Error("Ripristino bloccato: host o database QA non corrispondente alla destinazione autorizzata");
  }
  return { host: target.hostname, database };
}
