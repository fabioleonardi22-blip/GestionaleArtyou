// Backup cifrato del DB MySQL QA su Blob privato esterno + retention.
// Richiede: DATABASE_URL (QA), BACKUP_ENCRYPTION_KEY, BLOB_DB_BACKUP_RW_TOKEN, ARTYOU_ENV=beta,
// DB_BACKUP_CONFIRM=BACKUP_QA_DATABASE_TO_EXTERNAL_BLOB, mysqldump 8.4 nel PATH. Opzionale DB_BACKUP_KEEP.
// In caso di errore stampa solo {ok:false, phase, code}: mai host, utente, password, URL o messaggi del client.
import mysql from "mysql2/promise";
import { put, list, del } from "@vercel/blob";
import {
  createDatabaseBackup,
  applyRetention,
  parseDatabaseUrl,
  spawnRunner,
  phase,
  diagnosticLine,
} from "../lib/db-backup.js";

const required = [
  "DATABASE_URL",
  "BACKUP_ENCRYPTION_KEY",
  "BLOB_DB_BACKUP_RW_TOKEN",
  "ARTYOU_ENV",
  "DB_BACKUP_CONFIRM",
];
let conn;
try {
  const missing = required.filter((n) => !process.env[n]);
  if (missing.length) console.error("Variabili assenti: " + missing.join(", ")); // solo nomi
  await phase("config", async () => {
    if (missing.length) throw Object.assign(new Error("x"), { code: "MISSING_ENV_" + missing.length });
  });
  const source = await phase("config", async () => parseDatabaseUrl(process.env.DATABASE_URL));
  const bin = process.env.MYSQLDUMP_BIN || "mysqldump";
  await phase("preflight", () => spawnRunner({ bin, args: ["--version"], env: {} }));
  conn = await phase("connect", async () => {
    const c = await mysql.createConnection({
      ...source,
      ssl: process.env.MYSQL_SSL === "true" ? { rejectUnauthorized: true } : undefined,
    });
    await c.query("SET SESSION TRANSACTION READ ONLY");
    return c;
  });
  const query = async (sql, p) => (await conn.query(sql, p))[0];
  const token = process.env.BLOB_DB_BACKUP_RW_TOKEN;
  const result = await createDatabaseBackup({ put, token, query, source });
  const retention = await phase("retention", () =>
    applyRetention({ list, del, token, keep: Number(process.env.DB_BACKUP_KEEP || 14) }),
  );
  console.log(JSON.stringify({ ok: true, ...result, retention }));
} catch (e) {
  console.error(diagnosticLine(e));
  process.exitCode = 1;
} finally {
  await conn?.end().catch(() => {});
}
