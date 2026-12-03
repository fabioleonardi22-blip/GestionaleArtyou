// Backup cifrato del DB MySQL QA su Blob privato esterno + retention.
// Richiede: DATABASE_URL (QA), BACKUP_ENCRYPTION_KEY, BLOB_DB_BACKUP_RW_TOKEN, ARTYOU_ENV=beta,
// DB_BACKUP_CONFIRM=BACKUP_QA_DATABASE_TO_EXTERNAL_BLOB, binario mysqldump 8.4 nel PATH. Opzionale DB_BACKUP_KEEP.
import mysql from "mysql2/promise";
import { put, list, del } from "@vercel/blob";
import { createDatabaseBackup, applyRetention, parseDatabaseUrl } from "../lib/db-backup.js";

for (const n of ["DATABASE_URL", "BACKUP_ENCRYPTION_KEY", "BLOB_DB_BACKUP_RW_TOKEN"])
  if (!process.env[n]) throw new Error("Variabile richiesta assente: " + n);
const source = parseDatabaseUrl(process.env.DATABASE_URL);
const conn = await mysql.createConnection({
  ...source,
  ssl: process.env.MYSQL_SSL === "true" ? { rejectUnauthorized: true } : undefined,
});
try {
  await conn.query("SET SESSION TRANSACTION READ ONLY");
  const query = async (sql, p) => (await conn.query(sql, p))[0];
  const token = process.env.BLOB_DB_BACKUP_RW_TOKEN;
  const result = await createDatabaseBackup({ put, token, query, source });
  const retention = await applyRetention({
    list,
    del,
    token,
    keep: Number(process.env.DB_BACKUP_KEEP || 14),
  });
  console.log(JSON.stringify({ ok: true, ...result, retention }));
} finally {
  await conn.end();
}
