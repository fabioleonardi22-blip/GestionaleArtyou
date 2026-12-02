import { readFile } from "node:fs/promises";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import mysql from "mysql2/promise";
import { restoreDatabaseBackup } from "../lib/database-backups.js";

const path = process.argv[2];
if (!path) throw new Error("Uso: node scripts/restore-database-backup.mjs <backup.json>");
if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL deve puntare a un database MySQL vuoto");
if (process.env.RESTORE_CONFIRM !== "RESTORE_TO_EMPTY_DATABASE")
  throw new Error("Per procedere imposta RESTORE_CONFIRM=RESTORE_TO_EMPTY_DATABASE");

const envelope = JSON.parse(await readFile(path, "utf8"));
let passphrase = process.env.BACKUP_PASSPHRASE || "";
if (!passphrase) {
  const prompt = createInterface({ input: stdin, output: stdout });
  try {
    passphrase = await prompt.question("Passphrase del backup: ");
  } finally {
    prompt.close();
  }
}
const pool = mysql.createPool({ uri: process.env.DATABASE_URL, connectionLimit: 2 });
try {
  const result = await restoreDatabaseBackup(pool, envelope, passphrase);
  process.stdout.write(
    JSON.stringify(
      {
        restored: result.ok,
        tables: result.tableCount,
        rows: result.totalRows,
        sourceDatabase: result.databaseName,
      },
      null,
      2,
    ) + "\n",
  );
} finally {
  await pool.end();
}
