// Entrypoint del cron di backup: node scripts/db-backup-volume.mjs [--restore FILE]
import { createVolumeBackup, restoreVolumeBackup } from "../lib/db-backup-volume.js";
const i = process.argv.indexOf("--restore");
try {
  const result = i > 0 ? await restoreVolumeBackup({ file: process.argv[i + 1] }) : await createVolumeBackup();
  console.log(JSON.stringify({ event: i > 0 ? "restore" : "backup", ...result }));
} catch (e) {
  // Solo il codice, mai URL, password o output dei comandi.
  console.error(JSON.stringify({ ok: false, code: e.code || "UNKNOWN" }));
  process.exit(1);
}
