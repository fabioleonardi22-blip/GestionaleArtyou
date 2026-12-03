// Supervisore del cron di backup: processo padre minimo (nessun lavoro, event loop sempre libero) che
// esegue il lavoro in un figlio e lo uccide con SIGKILL alla scadenza. Il watchdog dentro il figlio e' un
// setTimeout: non scatta se il figlio e' bloccato in codice sincrono/nativo (gzip, hash, GC in swap, addon).
// Il padre non puo' bloccarsi, quindi il job termina sempre. Output: solo fase/codice, mai segreti.
import { spawn } from "node:child_process";

export function superviseChild({
  cmd = process.execPath,
  args,
  env = process.env,
  hardTimeoutMs,
  exit = process.exit,
  log = (l) => console.error(l),
  spawnFn = spawn,
}) {
  let done = false;
  const finish = (code) => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    exit(code);
  };
  const child = spawnFn(cmd, args, { env, stdio: "inherit" });
  const timer = setTimeout(() => {
    log(JSON.stringify({ ok: false, phase: "supervisor", code: "HARD_TIMEOUT" }));
    try {
      child.kill("SIGKILL");
    } catch {}
    finish(124);
  }, hardTimeoutMs);
  child.on("error", () => {
    log(JSON.stringify({ ok: false, phase: "supervisor", code: "CHILD_SPAWN_FAILED" }));
    finish(1);
  });
  child.on("exit", (code, signal) => {
    if (signal && !done)
      log(JSON.stringify({ ok: false, phase: "supervisor", code: "CHILD_SIGNAL_" + signal }));
    finish(code ?? 1);
  });
  for (const s of ["SIGTERM", "SIGINT"])
    process.once(s, () => {
      try {
        child.kill("SIGKILL");
      } catch {}
      finish(143);
    });
  return { child, timer };
}

// Limite globale: 45 min per il backup, 30 s per la diagnostica (DB_BACKUP_DIAGNOSE=1). Mai oltre il massimo di setTimeout.
export function watchdogMs(env = process.env) {
  const diag = env.DB_BACKUP_DIAGNOSE === "1";
  const v = Number(diag ? env.DB_BACKUP_DIAGNOSE_TIMEOUT_MS : env.DB_BACKUP_TIMEOUT_MS);
  const ms = v > 0 ? v : diag ? 30_000 : 45 * 60 * 1000;
  return Math.min(ms, 2 ** 31 - 1 - 10_000);
}
