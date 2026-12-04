// Worker del backup (eseguito dal supervisore scripts/db-backup-qa.mjs con DB_BACKUP_WORKER=1).
// Modi DB_BACKUP_SELFTEST_MODE: solo per il selftest del supervisore, non toccano DB, Blob o rete.
const selftestMode = process.env.DB_BACKUP_SELFTEST_MODE;
if (selftestMode) {
  const { spawn } = await import("node:child_process");
  if (selftestMode === "ok") {
    console.log(JSON.stringify({ ok: true, selftest: true }));
    process.exit(0);
  }
  if (selftestMode === "silent") process.exit(0);
  if (selftestMode === "orphan") {
    // nipote che eredita stdout/stderr e non termina mai
    const g = spawn("sleep", ["600"], { stdio: "inherit" });
    console.log(JSON.stringify({ grandchild: g.pid }));
  }
  // timer interno che NON puo' scattare: l'event loop e' bloccato dal ciclo sincrono
  setTimeout(() => process.exit(3), 300);
  for (;;); // eslint-disable-line no-empty
}
// Backup cifrato del DB MySQL QA su Blob privato esterno + retention.
// Richiede: DATABASE_URL (QA), BACKUP_ENCRYPTION_KEY, BLOB_DB_BACKUP_RW_TOKEN, ARTYOU_ENV=beta,
// DB_BACKUP_CONFIRM=BACKUP_QA_DATABASE_TO_EXTERNAL_BLOB, mysqldump 8.4 nel PATH. Opzionale DB_BACKUP_KEEP.
// DB_BACKUP_DIAGNOSE=1: solo controlli di sola lettura (vedi docs/backup-db-qa.md), nessun backup.
// In caso di errore stampa solo {ok:false, phase, code}: mai host, utente, password, URL o messaggi del client.
// Il primo output e' sempre una riga "boot": se nei log non compare, il processo non e' partito (immagine/avvio).
console.log(
  JSON.stringify({
    event: "boot",
    role: "worker",
    node: process.version,
    mode:
      process.env.DB_BACKUP_DIAGNOSE === "1"
        ? "diagnose"
        : process.env.DB_BACKUP_VERIFY === "1"
          ? "verify"
          : "backup",
  }),
);

// Watchdog globale: qualunque cosa resti appesa, il job termina con errore (mai un "running" infinito, mai un successo fittizio).
const { watchdogMs } = await import("../lib/db-backup-supervisor.js");
const WATCHDOG_MS = watchdogMs();
let currentPhase = "boot";
setTimeout(() => {
  console.error(
    JSON.stringify({ ok: false, phase: "watchdog", code: "GLOBAL_TIMEOUT", lastPhase: currentPhase }),
  );
  process.exit(124);
}, WATCHDOG_MS);

const fatal = (phase, e) => {
  const raw = e?.code ?? e?.name ?? "UNKNOWN";
  console.error(
    JSON.stringify({
      ok: false,
      phase,
      code: /^[A-Za-z0-9_]{1,60}$/.test(String(raw)) ? String(raw) : "UNKNOWN",
    }),
  );
  process.exit(1);
};
process.on("uncaughtException", (e) => fatal("uncaught", e));
process.on("unhandledRejection", (e) => fatal("unhandled_rejection", e));

let mods;
try {
  const [mysql, blob, backup, diag, simple] = await Promise.all([
    import("mysql2/promise"),
    import("@vercel/blob"),
    import("../lib/db-backup.js"),
    import("../lib/db-backup-diagnose.js"),\n    import("../lib/db-backup-simple.js"),
  ]);
  mods = { mysql: mysql.default, ...blob, ...backup, ...diag, ...simple };
} catch (e) {
  fatal("startup_import", e); // es. ERR_MODULE_NOT_FOUND: dipendenza o file mancante nell'immagine
}
const {
  mysql,
  put,
  list,
  del,
  createSimpleDatabaseBackup,\n  verifyAndRestoreSimpleBackup,
  applyRetention,
  parseDatabaseUrl,
  spawnRunner,
  phase,
  diagnosticLine,
  runDiagnostics,
  setPhaseObserver,
  timeoutFor,
} = mods;
// Avanzamento leggibile nei log: una riga per inizio/fine fase (solo il nome della fase).
setPhaseObserver((name, state) => {
  if (state === "start") currentPhase = name;
  console.log(JSON.stringify({ event: "phase", phase: name, state }));
});
const connectTimeout =
  Number(process.env.DB_BACKUP_CONNECT_TIMEOUT_MS) > 0
    ? Number(process.env.DB_BACKUP_CONNECT_TIMEOUT_MS)
    : 15000;
const sslOf = () => (process.env.MYSQL_SSL === "true" ? { rejectUnauthorized: true } : undefined);

if (process.env.DB_BACKUP_DIAGNOSE === "1") {
  const report = await runDiagnostics({
    connect: (s) => mysql.createConnection({ ...s, ssl: sslOf(), connectTimeout }),
    listBlobs: list,
    onStep: (check, state) => console.log(JSON.stringify({ event: "diagnose_step", check, state })),
  });
  console.log(JSON.stringify({ event: "diagnose", ...report }));
  process.exit(report.ok ? 0 : 1);
}

if (process.env.DB_BACKUP_VERIFY === "1") {
  // verifica del backup piu' recente + restore su MySQL effimero locale al container (vedi lib/db-backup-verify.js)
  try {
    const { verifyLatestBackup } = await import("../lib/db-backup-verify.js");
    const { get } = await import("@vercel/blob");
    const out = await verifyLatestBackup({
      list,
      get,
      token: process.env.BLOB_DB_BACKUP_RW_TOKEN,
      connect: (s) => mysql.createConnection({ ...s, connectTimeout: 5000 }),
      sourceIdentity: process.env.DATABASE_URL ? parseDatabaseUrl(process.env.DATABASE_URL) : undefined,
      onStep: (check, state) => console.log(JSON.stringify({ event: "verify_step", check, state })),
    });
    console.log(JSON.stringify({ event: "verify", ...out }));
    process.exit(out.ok ? 0 : 1);
  } catch (e) {
    console.error(diagnosticLine(e));
    process.exit(1);
  }
}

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
  await phase(
    "preflight",
    () => spawnRunner({ bin, args: ["--version"], env: {}, timeoutMs: 20000 }),
    timeoutFor("preflight"),
  );
  conn = await phase(
    "connect",
    async () => {
      const c = await mysql.createConnection({ ...source, ssl: sslOf(), connectTimeout });
      await c.query("SET SESSION TRANSACTION READ ONLY");
      return c;
    },
    timeoutFor("connect"),
  );
  const query = async (sql, p) => (await conn.query(sql, p))[0];
  const token = process.env.BLOB_DB_BACKUP_RW_TOKEN;
  const result = await createSimpleDatabaseBackup({
    put,
    token,
    query,
    source,
    onProgress: (p) => console.log(JSON.stringify({ event: "dump_progress", ...p })),
  });
  const retention = await phase(
    "retention",
    () => applyRetention({ list, del, token, keep: Number(process.env.DB_BACKUP_KEEP || 14) }),
    timeoutFor("retention"),
  );
  console.log(JSON.stringify({ ok: true, ...result, retention }));
} catch (e) {
  console.error(diagnosticLine(e));
  process.exitCode = 1;
} finally {
  // chiusura con tempo massimo, poi uscita esplicita: socket residui (DB, HTTP keep-alive) non devono tenere vivo il processo
  await Promise.race([conn?.end().catch(() => {}), new Promise((r) => setTimeout(r, 5000))]);
  process.exit(process.exitCode ?? 0);
}
