import { randomUUID } from "node:crypto";
import mysql from "mysql2/promise";
import { put } from "@vercel/blob";
import {
  captureDatabaseSnapshot,
  encryptDatabaseSnapshot,
} from "../lib/full-database-backup.js";

const required = ["DATABASE_URL", "BLOB_READ_WRITE_TOKEN", "BACKUP_ENCRYPTION_KEY"];
for (const name of required) {
  if (!process.env[name]) throw new Error("Variabile richiesta assente: " + name);
}

const connection = await mysql.createConnection({
  uri: process.env.DATABASE_URL,
  dateStrings: true,
  supportBigNumbers: true,
  bigNumberStrings: true,
  timezone: "Z",
  ssl: process.env.MYSQL_SSL === "true" ? { rejectUnauthorized: true } : undefined,
});

let locked = false;
try {
  const [lockRows] = await connection.query("SELECT GET_LOCK('artyou-full-database-backup', 0) AS acquired");
  if (Number(lockRows[0]?.acquired) !== 1) {
    throw new Error("Un altro backup MySQL è già in esecuzione");
  }
  locked = true;
  await connection.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
  await connection.query("START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY");
  let snapshot;
  try {
    snapshot = await captureDatabaseSnapshot(connection);
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  }

  const envelope = encryptDatabaseSnapshot(snapshot);
  const bytes = Buffer.from(JSON.stringify(envelope), "utf8");
  const date = new Date().toISOString().replace(/[:.]/g, "-");
  const pathname = "artyou/database-backups/" + date + "-" + randomUUID() + ".json.enc";
  const blob = await put(pathname, bytes, {
    access: "private",
    token: process.env.BLOB_READ_WRITE_TOKEN,
    addRandomSuffix: false,
    contentType: "application/octet-stream",
    cacheControlMaxAge: 0,
  });

  console.log(JSON.stringify({
    ok: true,
    pathname: blob.pathname,
    createdAt: snapshot.createdAt,
    objects: snapshot.objectCount,
    rows: snapshot.rowCount,
    encryptedBytes: bytes.length,
    storage: "private",
  }));
} finally {
  if (locked) {
    await connection.query("SELECT RELEASE_LOCK('artyou-full-database-backup')");
  }
  await connection.end();
}
