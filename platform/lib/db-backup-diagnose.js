// Diagnostica non sensibile del cron di backup DB QA. Modalita' DB_BACKUP_DIAGNOSE=1: esegue solo controlli
// di sola lettura e stampa, per ogni controllo, ok/ko con un codice. Non fa backup, non scrive nulla,
// non finge successo: l'esito complessivo e' ok solo se tutti i controlli passano.
// Mai stampati: host, porta, utente, password, URL, token, chiavi, messaggi originali dei client.
import { parseDatabaseUrl, spawnRunner } from "./db-backup.js";

const safeCode = (e) => {
  const raw = e?.code ?? e?.name ?? "UNKNOWN";
  return /^[A-Za-z0-9_]{1,60}$/.test(String(raw)) ? String(raw) : "UNKNOWN";
};
// Ogni controllo ha un tempo massimo breve: un hang diventa ko(check, "CHECK_TIMEOUT") invece di bloccare il job.
const bounded = (fn, ms) => {
  let t;
  return Promise.race([
    Promise.resolve().then(fn),
    new Promise((_, rej) => {
      t = setTimeout(() => rej({ code: "CHECK_TIMEOUT" }), ms);
    }),
  ]).finally(() => clearTimeout(t));
};
const ok = (check, extra = {}) => ({ check, ok: true, ...extra });
const ko = (check, code) => ({ check, ok: false, code });

export async function runDiagnostics({
  env = process.env,
  runner = spawnRunner,
  connect,
  listBlobs,
  nodeVersion = process.version,
  onStep = () => {},
  checkTimeoutMs = Number(env.DB_BACKUP_DIAGNOSE_CHECK_TIMEOUT_MS) > 0
    ? Number(env.DB_BACKUP_DIAGNOSE_CHECK_TIMEOUT_MS)
    : 5000,
}) {
  const out = [];
  const step = async (check, fn) => {
    onStep(check, "start");
    try {
      return await bounded(fn, checkTimeoutMs);
    } finally {
      onStep(check, "end");
    }
  };
  const major = Number(/^v(\d+)/.exec(nodeVersion)?.[1]);
  out.push(major >= 20 ? ok("node", { version: nodeVersion }) : ko("node", "NODE_TOO_OLD"));

  const required = [
    "DATABASE_URL",
    "BACKUP_ENCRYPTION_KEY",
    "BLOB_DB_BACKUP_RW_TOKEN",
    "ARTYOU_ENV",
    "DB_BACKUP_CONFIRM",
  ];
  const missing = required.filter((n) => !env[n]);
  out.push(missing.length ? { ...ko("env_presence", "MISSING_ENV"), missing } : ok("env_presence")); // solo nomi
  const confirm =
    env.ARTYOU_ENV === "beta" && env.DB_BACKUP_CONFIRM === "BACKUP_QA_DATABASE_TO_EXTERNAL_BLOB";
  out.push(
    env.ARTYOU_ENV && env.DB_BACKUP_CONFIRM
      ? confirm
        ? ok("env_confirmation")
        : ko("env_confirmation", "CONFIRMATION_VALUE_MISMATCH")
      : ko("env_confirmation", "MISSING_ENV"),
  );
  out.push(
    /^[a-f\d]{64}$/i.test(env.BACKUP_ENCRYPTION_KEY || "")
      ? ok("encryption_key_format")
      : ko("encryption_key_format", "KEY_NOT_64_HEX"),
  );
  out.push(
    /^vercel_blob_rw_[A-Za-z0-9]+_/.test(env.BLOB_DB_BACKUP_RW_TOKEN || "")
      ? ok("blob_token_format")
      : ko("blob_token_format", "TOKEN_FORMAT_UNEXPECTED"),
  );

  for (const bin of [env.MYSQLDUMP_BIN || "mysqldump", "mysql"]) {
    const check = "binary_" + (bin.split("/").pop() || "bin");
    try {
      const v = (
        await step(check, () => runner({ bin, args: ["--version"], env: {}, timeoutMs: checkTimeoutMs }))
      ).toString();
      const version = /Ver (\d+\.\d+\.\d+)/.exec(v)?.[1];
      out.push(version?.startsWith("8.4.") ? ok(check, { version }) : ko(check, "VERSION_NOT_8_4"));
    } catch (e) {
      out.push(ko(check, safeCode(e)));
    }
  }

  let source;
  try {
    source = parseDatabaseUrl(env.DATABASE_URL || "");
    out.push(
      source.host && source.user && source.database
        ? ok("database_url_shape", { tls: env.MYSQL_SSL === "true" })
        : ko("database_url_shape", "URL_INCOMPLETE"),
    );
  } catch (e) {
    out.push(ko("database_url_shape", safeCode(e)));
  }
  if (source) {
    try {
      const conn = await step("database_connect", () => connect(source));
      try {
        await step("database_query", () => conn.query("SELECT 1"));
        out.push(ok("database_connect"));
        const [rows] = await step("database_tables", () =>
          conn.query("SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA = ?", [
            source.database,
          ]),
        );
        out.push(
          Number(rows[0].n) > 0
            ? ok("database_has_tables", { tables: Number(rows[0].n) })
            : ko("database_has_tables", "DATABASE_EMPTY"),
        );
      } finally {
        // chiusura limitata; se appesa si abbandona il socket (il processo esce comunque)
        await bounded(() => conn.end?.(), 1000).catch(() => conn.destroy?.());
      }
    } catch (e) {
      out.push(ko("database_connect", safeCode(e)));
    }
  }
  if (env.BLOB_DB_BACKUP_RW_TOKEN) {
    try {
      const page = await step("blob_list", () =>
        listBlobs({ prefix: "artyou/db-backups/", limit: 1, token: env.BLOB_DB_BACKUP_RW_TOKEN }),
      );
      out.push(ok("blob_list", { reachable: Array.isArray(page?.blobs) }));
    } catch (e) {
      out.push(ko("blob_list", safeCode(e)));
    }
  } else out.push(ko("blob_list", "MISSING_ENV"));
  return { ok: out.every((c) => c.ok), checks: out };
}
