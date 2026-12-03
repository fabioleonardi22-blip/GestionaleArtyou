// Verifica end-to-end del backup piu' recente, eseguibile nel container del cron (DB_BACKUP_VERIFY=1):
//  1. elenca lo store Blob esterno (nomi, dimensioni, date: nessun contenuto);
//  2. scarica l'ultimo backup completo, ne verifica cifratura (GCM), SHA-256 del gzip e del SQL;
//  3. ripristina il SQL in un server MySQL 8.4 EFFIMERO avviato nel container stesso (127.0.0.1, datadir in /tmp),
//     quindi distinto dalla sorgente, e confronta schema, righe e CHECKSUM TABLE con l'impronta del manifest.
// Non scrive nulla sullo store, non tocca la sorgente. Mai stampati host, utenti, password, chiavi, token.
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { DB_BACKUP_PREFIX, PhaseError, restoreTest, spawnRunner } from "./db-backup.js";

const MANIFEST_RE = /^artyou\/db-backups\/(\d{8}T\d{6}Z)-([a-f0-9]{16})\.manifest\.enc$/;
const DUMP_RE = /^artyou\/db-backups\/(\d{8}T\d{6}Z)-([a-f0-9]{16})\.sql\.gz\.enc$/;

export async function listStore({ list, token, maxPages = 20 }) {
  const blobs = [];
  let cursor;
  for (let i = 0; i < maxPages; i++) {
    const page = await list({ prefix: DB_BACKUP_PREFIX, limit: 1000, cursor, token });
    blobs.push(...(page.blobs || []));
    if (!page.hasMore || !page.cursor) break;
    cursor = page.cursor;
  }
  return blobs.map((b) => ({
    pathname: b.pathname,
    url: b.url,
    size: b.size,
    uploadedAt: b.uploadedAt instanceof Date ? b.uploadedAt.toISOString() : b.uploadedAt,
  }));
}

// Backup completo = dump + manifest con lo stesso id; il piu' recente per id (timestamp nel nome).
export function latestComplete(objects) {
  const ids = new Map();
  for (const o of objects) {
    const m = MANIFEST_RE.exec(o.pathname) || DUMP_RE.exec(o.pathname);
    if (m) ids.set(m[1] + "-" + m[2], [...(ids.get(m[1] + "-" + m[2]) || []), o.pathname]);
  }
  const complete = [...ids]
    .filter(([, ps]) => ps.length === 2)
    .map(([id]) => id)
    .sort();
  const id = complete.at(-1);
  return id
    ? { id, manifestPath: ids.get(id).find((p) => MANIFEST_RE.test(p)), complete: complete.length }
    : null;
}

// Server MySQL effimero: initialize-insecure su datadir temporaneo, solo loopback, senza binlog ne' performance schema.
export async function startEphemeralMysql({
  mysqld = process.env.MYSQLD_BIN || "mysqld",
  dir = "/tmp/artyou-restore-" + process.pid,
  port = 33306,
  connect,
  waitMs = 90_000,
}) {
  try {
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    mkdirSync(dir + "/data", { recursive: true, mode: 0o700 });
  } catch (e) {
    throw new PhaseError("ephemeral_filesystem", e);
  }
  const common = ["--no-defaults", "--datadir=" + dir + "/data", "--log-error=" + dir + "/mysqld.log"];
  try {
    await spawnRunner({ bin: mysqld, args: [...common, "--initialize-insecure"], env: {}, timeoutMs: 120_000 });
  } catch (e) {
    throw new PhaseError("ephemeral_initialize", e);
  }
  const child = spawn(
    mysqld,
    [
      ...common,
      "--port=" + port,
      "--bind-address=127.0.0.1",
      "--mysqlx=OFF",
      "--socket=" + dir + "/mysql.sock",
      "--pid-file=" + dir + "/mysqld.pid",
      "--skip-log-bin",
      "--performance-schema=OFF",
      "--innodb-buffer-pool-size=64M",
    ],
    { stdio: "ignore", detached: true },
  );
  child.unref();
  const stop = () => {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      /* gia' terminato */
    }
    rmSync(dir, { recursive: true, force: true });
  };
  const deadline = Date.now() + waitMs;
  for (;;) {
    try {
      const c = await connect({ host: "127.0.0.1", port, user: "root", password: "" });
      return { conn: c, stop, target: { host: "127.0.0.1", port, user: "root", password: "" } };
    } catch (e) {
      const exited = child.exitCode !== null || child.signalCode !== null;
      if (exited || Date.now() > deadline) {
        let log = "";
        try { log = readFileSync(dir + "/mysqld.log", "utf8").slice(-12000); } catch {}
        const code = /Permission denied/i.test(log) ? "EPHEMERAL_PERMISSION"
          : /unknown variable|unknown option/i.test(log) ? "EPHEMERAL_BAD_OPTION"
          : /Address already in use|Bind on TCP\/IP port/i.test(log) ? "EPHEMERAL_PORT_BUSY"
          : /ready for connections/i.test(log) ? "EPHEMERAL_CONNECT_FAILED"
          : /Can't.*(create|open|write)|OS errno 2|No such file or directory/i.test(log) ? "EPHEMERAL_PATH"
          : /InnoDB.*(error|fatal)|[Ff]atal error/i.test(log) ? "EPHEMERAL_ENGINE"
          : /lower_case_table_names/i.test(log) ? "EPHEMERAL_CASE_MODE"
          : !log ? "EPHEMERAL_LOG_EMPTY"
          : exited ? "EPHEMERAL_SERVER_EXITED_LOGGED" : "EPHEMERAL_START_TIMEOUT";
        stop();
        throw Object.assign(new Error("mysqld effimero non pronto: " + code), { code });
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}

export async function verifyLatestBackup({
  list,
  get,
  token,
  connect,
  sourceIdentity,
  env = process.env,
  onStep = () => {},
}) {
  onStep("store_list", "start");
  const objects = await listStore({ list, token });
  onStep("store_list", "end");
  const store = {
    count: objects.length,
    bytes: objects.reduce((s, o) => s + (o.size || 0), 0),
    objects: objects.map((o) => ({
      name: o.pathname.slice(DB_BACKUP_PREFIX.length),
      size: o.size,
      uploadedAt: o.uploadedAt,
    })),
  };
  const latest = latestComplete(objects);
  const urlByPath = new Map(objects.filter((o) => o.url).map((o) => [o.pathname, o.url]));
  if (!latest) return { ok: false, code: "NO_COMPLETE_BACKUP", store };
  onStep("ephemeral_mysql", "start");
  let eph;
  try {
    if (env.DB_BACKUP_VERIFY_MYSQL_HOST) {
      // GitHub Actions service container: MySQL 8.4 isolato dal DB sorgente.
      const target = {
        host: env.DB_BACKUP_VERIFY_MYSQL_HOST,
        port: Number(env.DB_BACKUP_VERIFY_MYSQL_PORT || 3306),
        user: env.DB_BACKUP_VERIFY_MYSQL_USER || "root",
        password: env.DB_BACKUP_VERIFY_MYSQL_PASSWORD || "",
      };
      const conn = await connect(target);
      eph = { conn, target, stop: () => {} };
    } else {
      eph = await startEphemeralMysql({ connect });
    }
  } catch (e) {
    throw e instanceof PhaseError ? e : new PhaseError("ephemeral_mysql", e);
  }
  onStep("ephemeral_mysql", "end");
  try {
    onStep("restore_compare", "start");
    const query = async (sql, p) => (await eph.conn.query(sql, p))[0];
    const result = await restoreTest({
      get: (pathname, options) => {
        const url = urlByPath.get(pathname);
        if (!url) throw Object.assign(new Error("URL Blob mancante per oggetto elencato"), { code: "BLOB_URL_MISSING" });
        return get(url, options);
      },
      token,
      manifestPath: latest.manifestPath,
      target: { ...eph.target, database: "restore_test_verify" },
      query,
      sourceIdentity,
      env: { ...env, MYSQL_SSL: "false", DB_RESTORE_TEST_CONFIRM: "RESTORE_TO_EPHEMERAL_DATABASE" },
    });
    onStep("restore_compare", "end");
    return { ok: true, store, backupId: latest.id, completeBackups: latest.complete, restore: result };
  } finally {
    await eph.conn.end().catch(() => {});
    eph.stop();
  }
}
