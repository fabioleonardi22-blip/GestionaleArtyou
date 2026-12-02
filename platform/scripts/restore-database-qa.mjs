import mysql from "mysql2/promise";
import { get } from "@vercel/blob";
import {
  assertQaRestoreTarget,
  decryptDatabaseSnapshot,
  restoreSnapshotToEmptyDatabase,
} from "../lib/full-database-backup.js";

const required = [
  "DATABASE_URL",
  "BLOB_READ_WRITE_TOKEN",
  "BACKUP_ENCRYPTION_KEY",
  "BACKUP_BLOB_PATH",
  "PRODUCTION_DATABASE_HOST",
  "PRODUCTION_DATABASE_NAME",
  "BACKUP_RESTORE_DATABASE_NAME",
];
for (const name of required) {
  if (!process.env[name]) throw new Error("Variabile richiesta assente: " + name);
}

const target = assertQaRestoreTarget();
if (target.database !== process.env.BACKUP_RESTORE_DATABASE_NAME) {
  throw new Error("Nome database QA non corrispondente alla destinazione esplicitamente autorizzata");
}

const blob = await get(process.env.BACKUP_BLOB_PATH, {
  access: "private",
  token: process.env.BLOB_READ_WRITE_TOKEN,
});
if (!blob || blob.statusCode !== 200 || !blob.stream) {
  throw new Error("Backup privato non trovato o non leggibile");
}
const bytes = Buffer.from(await new Response(blob.stream).arrayBuffer());
if (bytes.length > 360 * 1024 * 1024) throw new Error("File backup oltre il limite consentito");
const snapshot = decryptDatabaseSnapshot(JSON.parse(bytes.toString("utf8")));

const connection = await mysql.createConnection({
  uri: process.env.DATABASE_URL,
  dateStrings: true,
  supportBigNumbers: true,
  bigNumberStrings: true,
  timezone: "Z",
  ssl: process.env.MYSQL_SSL === "true" ? { rejectUnauthorized: true } : undefined,
});
try {
  const result = await restoreSnapshotToEmptyDatabase(connection, snapshot);
  console.log(JSON.stringify({
    ok: true,
    target: "QA",
    database: target.database,
    createdObjects: result.objectCount,
    tables: result.tableCount,
    views: result.viewCount,
    verifiedRows: result.rowCount,
  }));
} finally {
  await connection.end();
}
