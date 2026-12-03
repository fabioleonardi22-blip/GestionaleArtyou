// Entrypoint del cron di backup DB QA (startCommand: node scripts/db-backup-qa.mjs).
// Fa solo il SUPERVISORE: avvia il lavoro vero (scripts/db-backup-worker.mjs) in un processo separato con il suo
// gruppo di processi e lo uccide, con tutti i figli, se supera DB_BACKUP_TIMEOUT_MS (+5 s), a prescindere dall'event loop del worker.
//   --selftest      verifica il meccanismo (nessun DB/Blob/rete), esce 0 solo se tutto funziona
//   DB_BACKUP_DIAGNOSE=1   controlli di sola lettura sul worker (vedi docs/backup-db-qa.md)
// Solo moduli built-in: se questo file parte, nei log compare sempre {"event":"boot","role":"supervisor"}.
import { fileURLToPath } from "node:url";
import { superviseWorker, verdict, selftest, watchdogMs, withMessage } from "../lib/db-backup-supervisor.js";

const worker = fileURLToPath(new URL("./db-backup-worker.mjs", import.meta.url));

if (process.env.DB_BACKUP_WORKER === "1") {
  // ricorsione impossibile: il worker e' un file diverso; se qualcuno lancia questo file come worker, esegue il worker
  await import("./db-backup-worker.mjs");
} else if (process.argv.includes("--selftest") || process.env.DB_BACKUP_SELFTEST === "1") {
  console.log(
    withMessage(
      JSON.stringify({ event: "boot", role: "supervisor", node: process.version, mode: "selftest" }),
    ),
  );
  process.exit((await selftest({ script: worker })) ? 0 : 1);
} else {
  const mode =
    process.env.DB_BACKUP_DIAGNOSE === "1"
      ? "diagnose"
      : process.env.DB_BACKUP_VERIFY === "1"
        ? "verify"
        : "backup";
  const timeoutMs = watchdogMs();
  console.log(
    withMessage(
      JSON.stringify({ event: "boot", role: "supervisor", node: process.version, mode, timeoutMs }),
    ),
  );
  const result = await superviseWorker({ script: worker, timeoutMs });
  const v = verdict(result);
  if (v.line) console.error(withMessage(JSON.stringify(v.line)));
  process.exit(v.exit);
}
