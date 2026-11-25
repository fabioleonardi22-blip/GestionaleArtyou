import { table } from "./store.js";
import { randomUUID } from "node:crypto";
export const automaticBackupsEnabled = (env = process.env) =>
  /^[a-f\d]{64}$/i.test(env.BACKUP_ENCRYPTION_KEY || "") && env.AUTOMATIC_BACKUPS_ENABLED !== "false";
export async function automaticCheckpoint(connection, state, revision, env = process.env) {
  if (!automaticBackupsEnabled(env)) return { created: false, reason: "Non configurato o sospeso" };
  const [recent] = await connection.execute(
    "SELECT id FROM " +
      table("ag_backups") +
      " WHERE created_at >= DATE_SUB(CURRENT_TIMESTAMP, INTERVAL 1 HOUR) LIMIT 1",
  );
  if (recent.length) return { created: false, reason: "Checkpoint recente presente" };
  const { encryptBackup } = await import("./operations.js");
  const backup = encryptBackup(state, revision);
  await connection.execute("INSERT INTO " + table("ag_backups") + "(id,revision,payload) VALUES(?,?,?)", [
    randomUUID(),
    revision,
    JSON.stringify(backup),
  ]);
  await pruneCheckpoints(connection, env);
  return { created: true, revision };
}

// Le copie orarie restano nello stesso database: senza pulizia riempiono il volume.
// Si tengono gli ultimi BACKUP_RETENTION_DAYS giorni (default 14) e comunque le 24 copie più recenti.
export async function pruneCheckpoints(connection, env = process.env) {
  const days = Math.max(1, Math.min(365, Number.parseInt(env.BACKUP_RETENTION_DAYS || "14", 10) || 14));
  const name = table("ag_backups");
  const [result] = await connection.execute(
    "DELETE FROM " +
      name +
      " WHERE created_at < DATE_SUB(CURRENT_TIMESTAMP, INTERVAL " +
      days +
      " DAY) AND id NOT IN (SELECT id FROM (SELECT id FROM " +
      name +
      " ORDER BY created_at DESC LIMIT 24) recent)",
  );
  return { deleted: Number(result?.affectedRows || 0), days };
}
