// Backup cifrato del DB MySQL QA su Blob privato esterno + retention.
// Richiede: DATABASE_URL (QA), BACKUP_ENCRYPTION_KEY, BLOB_DB_BACKUP_RW_TOKEN, ARTYOU_ENV=beta,
// DB_BACKUP_CONFIRM=BACKUP_QA_DATABASE_TO_EXTERNAL_BLOB, mysqldump 8.4 nel PATH. Opzionale DB_BACKUP_KEEP.
// DB_BACKUP_DIAGNOSE=1: solo controlli di sola lettura (vedi docs/backup-db-qa.md), nessun backup.
// In caso di errore stampa solo {ok:false, phase, code}: mai host, utente, password, URL o messaggi del client.
// Il primo output e' sempre una riga "boot": se nei log non compare, il processo non e' partito (immagine/avvio).
console.log(
  JSON.stringify({
    event: "boot",
    node: process.version,
    mode: process.env.DB_BACKUP_DIAGNOSE === "1" ? "diagnose" : "backup",
  }),
);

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
  const [mysql, blob, backup, diag] = await Promise.all([
    import("mysql2/promise"),
    import("@vercel/blob"),
    import("../lib/db-backup.js"),
    import("../lib/db-backup-diagnose.js"),
  ]);
  mods = { mysql: mysql.default, ...blob, ...backup, ...diag };
} catch (e) {
  fatal("startup_import", e); // es. ERR_MODULE_NOT_FOUND: dipendenza o file mancante nell'immagine
}
const {
  mysql,
  put,
  list,
  del,
  createDatabaseBackup,
  applyRetention,
  parseDatabaseUrl,
  spawnRunner,
  phase,
  diagnosticLine,
  runDiagnostics,
} = mods;
const sslOf = () => (process.env.MYSQL_SSL === "true" ? { rejectUnauthorized: true } : undefined);

if (process.env.DB_BACKUP_DIAGNOSE === "1") {
  const report = await runDiagnostics({
    connect: (s) => mysql.createConnection({ ...s, ssl: sslOf(), connectTimeout: 15000 }),
    listBlobs: list,
  });
  console.log(JSON.stringify({ event: "diagnose", ...report }));
  process.exit(report.ok ? 0 : 1);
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
  await phase("preflight", () => spawnRunner({ bin, args: ["--version"], env: {} }));
  conn = await phase("connect", async () => {
    const c = await mysql.createConnection({ ...source, ssl: sslOf(), connectTimeout: 15000 });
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
