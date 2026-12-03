// Test restore di un backup su un database MySQL EFFIMERO (restore_test_*), mai sulla sorgente.
// Richiede: RESTORE_TEST_DATABASE_URL (server effimero), BACKUP_ENCRYPTION_KEY, BLOB_DB_BACKUP_RW_TOKEN,
// DB_BACKUP_MANIFEST_PATH, DB_RESTORE_TEST_CONFIRM=RESTORE_TO_EPHEMERAL_DATABASE. Opz. DATABASE_URL solo per il confronto host.
import mysql from "mysql2/promise";
import { get } from "@vercel/blob";
import { restoreTest, parseDatabaseUrl } from "../lib/db-backup.js";

for (const n of [
  "RESTORE_TEST_DATABASE_URL",
  "BACKUP_ENCRYPTION_KEY",
  "BLOB_DB_BACKUP_RW_TOKEN",
  "DB_BACKUP_MANIFEST_PATH",
])
  if (!process.env[n]) throw new Error("Variabile richiesta assente: " + n);
const target = parseDatabaseUrl(process.env.RESTORE_TEST_DATABASE_URL);
const sourceIdentity = process.env.DATABASE_URL ? parseDatabaseUrl(process.env.DATABASE_URL) : undefined;
const conn = await mysql.createConnection({
  host: target.host,
  port: target.port,
  user: target.user,
  password: target.password,
  multipleStatements: false,
});
try {
  const query = async (sql, p) => (await conn.query(sql, p))[0];
  const result = await restoreTest({
    get,
    token: process.env.BLOB_DB_BACKUP_RW_TOKEN,
    manifestPath: process.env.DB_BACKUP_MANIFEST_PATH,
    target,
    query,
    sourceIdentity,
  });
  console.log(JSON.stringify(result));
} finally {
  await conn.end();
}
