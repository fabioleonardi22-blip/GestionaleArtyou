// Supervisore del job di backup: gira in un processo SEPARATO dal lavoro vero (worker), quindi il suo timeout
// non dipende dall'event loop del worker (CPU sincrona, write bloccanti, handle appesi) e uccide l'intero
// gruppo di processi (worker + mysqldump/mysql figli e nipoti). Solo moduli built-in: nessuna dipendenza che possa mancare.
// Il successo e' dichiarato SOLO se il worker esce con 0 E ha stampato una riga con "ok":true: mai un successo fittizio.
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";

const killGroup = (pid, signal = "SIGKILL") => {
  try {
    process.kill(-pid, signal); // gruppo (il worker e' leader di gruppo grazie a detached)
  } catch {
    try {
      process.kill(pid, signal);
    } catch {
      /* gia' terminato */
    }
  }
};

// Railway tratta come log strutturato ogni riga JSON e mostra solo il campo "message": una riga senza "message"
// compare VUOTA nei log (e nell'API/MCP dei log). Si aggiunge quindi un "message" leggibile (solo chiavi/valori gia' redatti).
export function withMessage(line) {
  if (!line.startsWith("{")) return line;
  try {
    const o = JSON.parse(line);
    if (!o || typeof o !== "object" || Array.isArray(o) || o.message !== undefined) return line;
    const text = Object.entries(o)
      .map(([k, v]) => k + "=" + (v !== null && typeof v === "object" ? JSON.stringify(v) : v))
      .join(" ");
    return JSON.stringify({ message: text, ...o });
  } catch {
    return line;
  }
}
// Scrittore per righe complete: inoltra a `sink` le righe arricchite con withMessage.
const lineWriter = (sink) => {
  let b = "";
  const write = (d) => {
    b += d.toString();
    let i;
    while ((i = b.indexOf("\n")) >= 0) {
      sink.write(withMessage(b.slice(0, i)) + "\n");
      b = b.slice(i + 1);
    }
    if (b.length > 65536) {
      sink.write(b + "\n");
      b = "";
    }
  };
  write.flush = () => {
    if (b) sink.write(withMessage(b) + "\n");
    b = "";
  };
  return write;
};

export function superviseWorker({
  script,
  args = [],
  env = process.env,
  timeoutMs,
  graceMs = 5000,
  out = process.stdout,
  err = process.stderr,
}) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(process.execPath, [script, ...args], {
      env: { ...env, DB_BACKUP_WORKER: "1" },
      stdio: ["ignore", "pipe", "pipe"],
      detached: true,
    });
    let lastPhase = "boot";
    let sawOk = false;
    let timedOut = false;
    let buf = "";
    const outLines = lineWriter(out);
    const errLines = lineWriter(err);
    const onOut = (d) => {
      outLines(d);
      buf += d.toString();
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        if (/"ok":true/.test(line)) sawOk = true;
        const m = /"event":"phase","phase":"([a-z_]+)","state":"start"/.exec(line);
        if (m) lastPhase = m[1];
      }
      if (buf.length > 65536) buf = "";
    };
    child.stdout.on("data", onOut);
    child.stderr.on("data", errLines);
    child.stdout.on("error", () => {});
    child.stderr.on("error", () => {});
    const forward = (sig) => () => {
      killGroup(child.pid, "SIGKILL");
      resolve({ code: 1, reason: "SUPERVISOR_" + sig, lastPhase, sawOk: false, ms: Date.now() - started });
    };
    const handlers = ["SIGTERM", "SIGINT"].map((s) => [s, forward(s)]);
    for (const [s, h] of handlers) process.once(s, h);
    // timer del supervisore: scade dopo il timeout del worker piu' un margine, cosi' di norma il worker si ferma da solo con la sua diagnostica
    const timer = setTimeout(() => {
      timedOut = true;
      killGroup(child.pid, "SIGKILL");
    }, timeoutMs + graceMs);
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      for (const [s, h] of handlers) process.removeListener(s, h);
      outLines.flush();
      errLines.flush();
      killGroup(child.pid, "SIGKILL"); // nipoti rimasti (es. mysqldump) non devono sopravvivere al job
      child.stdout.destroy();
      child.stderr.destroy();
      resolve({ lastPhase, sawOk, ms: Date.now() - started, ...result });
    };
    child.on("error", () => finish({ code: 1, reason: "WORKER_SPAWN_FAILED" }));
    // 'exit' e non 'close': 'close' attende la chiusura delle pipe, che un nipote puo' tenere aperte all'infinito
    child.on("exit", (code, signal) => setTimeout(() => finish({ code, signal, timedOut }), 100));
  });
}

// Traduce l'esito del worker nel codice di uscita del job e in una riga di diagnostica redatta.
export function verdict(r) {
  if (r.reason)
    return { exit: 1, line: { ok: false, phase: "supervisor", code: r.reason, lastPhase: r.lastPhase } };
  if (r.timedOut)
    return {
      exit: 124,
      line: {
        ok: false,
        phase: "watchdog",
        code: "GLOBAL_TIMEOUT",
        by: "supervisor",
        lastPhase: r.lastPhase,
      },
    };
  if (r.signal)
    return {
      exit: 1,
      line: { ok: false, phase: "supervisor", code: "WORKER_SIGNAL_" + r.signal, lastPhase: r.lastPhase },
    };
  if (r.code === 0 && !r.sawOk)
    return {
      exit: 1,
      line: { ok: false, phase: "supervisor", code: "WORKER_NO_RESULT", lastPhase: r.lastPhase },
    };
  if (r.code === 0) return { exit: 0, line: null };
  return { exit: r.code || 1, line: null }; // il worker ha gia' stampato la sua diagnostica di fase
}

// Selftest deterministico del meccanismo (nessun DB, nessun Blob, nessuna rete, nessun segreto).
export async function selftest({ script, out = process.stdout }) {
  const run = async (mode, timeoutMs) => {
    let seen = "";
    const r = await superviseWorker({
      script,
      env: { PATH: process.env.PATH, DB_BACKUP_SELFTEST_MODE: mode },
      timeoutMs,
      graceMs: 0,
      out: { write: (d) => (seen += d) },
      err: { write() {} },
    });
    return { r, seen };
  };
  const checks = [];
  const add = (check, ok) => checks.push({ check, ok });
  let x = await run("spin", 1200); // worker con event loop bloccato da un ciclo sincrono
  add("kills_blocked_event_loop", verdict(x.r).exit === 124 && x.r.ms < 8000);
  x = await run("orphan", 1500); // worker bloccato + nipote che tiene aperte le pipe
  const pid = Number(/"grandchild":(\d+)/.exec(x.seen)?.[1]);
  await new Promise((r) => setTimeout(r, 200));
  // un processo zombie (terminato, non ancora raccolto dal PID 1) conta come morto
  let alive = true;
  try {
    process.kill(pid, 0);
    alive = !/^\d+ \(.*\) Z /.test(readFileSync("/proc/" + pid + "/stat", "utf8"));
  } catch {
    alive = false;
  }
  add("kills_process_group", verdict(x.r).exit === 124 && Number.isInteger(pid) && !alive);
  x = await run("ok", 5000);
  add("accepts_real_success", verdict(x.r).exit === 0);
  x = await run("silent", 5000);
  add("rejects_exit0_without_result", verdict(x.r).line?.code === "WORKER_NO_RESULT");
  const ok = checks.every((c) => c.ok);
  out.write(withMessage(JSON.stringify({ event: "selftest", ok, checks })) + "\n");
  return ok;
}

// Variante storica (solo figlio diretto, senza gruppo): mantenuta per i test esistenti; l'entrypoint usa superviseWorker.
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
