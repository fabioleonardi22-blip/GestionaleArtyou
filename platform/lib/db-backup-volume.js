// Backup MySQL essenziale su volume locale: mysqldump -> gzip -> file scritto in modo atomico -> retention.
// Nessun servizio esterno, nessuna cifratura applicativa (vedi docs/backup-volume.md per i limiti).
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readdir, rename, stat, unlink, writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { gzip, gunzip } from "node:zlib";
import { promisify } from "node:util";

const gzipAsync = promisify(gzip);
const gunzipAsync = promisify(gunzip);
export const BACKUP_CONFIRM = "BACKUP_DATABASE_TO_LOCAL_VOLUME";
export const RESTORE_CONFIRM = "RESTORE_BACKUP_TO_EMPTY_DATABASE";
const FILE_RE = /^artyou-(\d{8}T\d{6}Z)-([a-f0-9]{12})\.sql\.gz$/;

export class BackupError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

export function parseDatabaseUrl(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    throw new BackupError("DATABASE_URL_INVALID");
  }
  if (!/^mysql:?$/.test(u.protocol.replace("//", "")) || !u.hostname || u.pathname.length < 2)
    throw new BackupError("DATABASE_URL_INVALID");
  return {
    host: u.hostname,
    port: u.port || "3306",
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    database: decodeURIComponent(u.pathname.slice(1)),
  };
}

// Esegue un programma e raccoglie stdout. La password passa solo da MYSQL_PWD, mai dagli argomenti.
export function spawnRunner({ bin, args, env, input, timeoutMs = 20 * 60 * 1000 }) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { env: { PATH: process.env.PATH, ...env }, stdio: ["pipe", "pipe", "pipe"] });
    const out = [];
    let err = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new BackupError("TIMEOUT"));
    }, timeoutMs);
    child.stdout.on("data", (d) => out.push(d));
    child.stderr.on("data", (d) => (err = (err + d).slice(-500)));
    child.on("error", () => {
      clearTimeout(timer);
      reject(new BackupError("BINARY_UNAVAILABLE"));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(Buffer.concat(out));
      else reject(new BackupError("COMMAND_FAILED"));
    });
    if (input) child.stdin.end(input);
    else child.stdin.end();
  });
}

const stamp = (d) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
const connArgs = (c, env) => [
  "--host=" + c.host,
  "--port=" + c.port,
  "--user=" + c.user,
  ...(env.MYSQL_SSL === "true" ? ["--ssl-mode=VERIFY_IDENTITY"] : []),
];

export async function listBackups(dir) {
  return (await readdir(dir)).filter((f) => FILE_RE.test(f)).sort();
}

export async function createVolumeBackup({ env = process.env, runner = spawnRunner, now = new Date() } = {}) {
  if (env.DB_BACKUP_CONFIRM !== BACKUP_CONFIRM) throw new BackupError("CONFIRMATION_MISSING");
  const source = parseDatabaseUrl(env.DATABASE_URL || "");
  const dir = env.DB_BACKUP_DIR || "/backups";
  // La cartella deve esistere già (volume montato): non si crea in silenzio su disco effimero.
  const info = await stat(dir).catch(() => null);
  if (!info?.isDirectory()) throw new BackupError("BACKUP_DIR_MISSING");
  const keep = Math.max(2, Number(env.DB_BACKUP_KEEP || 7) | 0);
  const sql = await runner({
    bin: env.MYSQLDUMP_BIN || "mysqldump",
    args: [
      ...connArgs(source, env),
      "--single-transaction",
      "--routines",
      "--triggers",
      "--events",
      "--hex-blob",
      "--no-tablespaces",
      "--default-character-set=utf8mb4",
      source.database,
    ],
    env: { MYSQL_PWD: source.password },
  });
  if (!/-- Dump completed/.test(sql.subarray(-300).toString()) || !sql.includes("CREATE TABLE"))
    throw new BackupError("DUMP_INCOMPLETE");
  const gz = await gzipAsync(sql, { level: 6 });
  const hash = createHash("sha256").update(sql).digest("hex");
  const name = `artyou-${stamp(now)}-${hash.slice(0, 12)}.sql.gz`;
  const tmp = join(dir, "." + name + ".tmp");
  await writeFile(tmp, gz, { mode: 0o600 });
  // Rilettura: il file deve decomprimersi allo stesso contenuto prima di essere reso visibile.
  const back = await gunzipAsync(await readFile(tmp));
  if (createHash("sha256").update(back).digest("hex") !== hash) {
    await unlink(tmp).catch(() => {});
    throw new BackupError("VERIFY_FAILED");
  }
  await rename(tmp, join(dir, name));
  const all = await listBackups(dir);
  const old = all.slice(0, Math.max(0, all.length - keep));
  for (const f of old) await unlink(join(dir, f));
  return {
    ok: true,
    file: name,
    sqlBytes: sql.length,
    compressedBytes: gz.length,
    tables: (sql.toString().match(/^CREATE TABLE /gm) || []).length,
    kept: all.length - old.length,
    deleted: old.length,
  };
}

// Ripristino SOLO verso un database vuoto e diverso da quello di origine.
export async function restoreVolumeBackup({ file, env = process.env, runner = spawnRunner }) {
  if (env.DB_RESTORE_CONFIRM !== RESTORE_CONFIRM) throw new BackupError("CONFIRMATION_MISSING");
  const target = parseDatabaseUrl(env.RESTORE_DATABASE_URL || "");
  if (env.DATABASE_URL) {
    const src = parseDatabaseUrl(env.DATABASE_URL);
    if (src.host === target.host && src.port === target.port && src.database === target.database)
      throw new BackupError("TARGET_IS_SOURCE");
  }
  if (!FILE_RE.test(String(file).split("/").pop())) throw new BackupError("FILE_NAME_INVALID");
  const sql = await gunzipAsync(await readFile(file));
  if (!/-- Dump completed/.test(sql.subarray(-300).toString())) throw new BackupError("DUMP_INCOMPLETE");
  const bin = env.MYSQL_BIN || "mysql";
  const tables = await runner({
    bin,
    args: [...connArgs(target, env), "--batch", "--skip-column-names", "-e", "SHOW TABLES", target.database],
    env: { MYSQL_PWD: target.password },
  });
  if (tables.toString().trim()) throw new BackupError("TARGET_NOT_EMPTY");
  await runner({
    bin,
    args: [...connArgs(target, env), target.database],
    env: { MYSQL_PWD: target.password },
    input: sql,
  });
  return { ok: true, restoredBytes: sql.length };
}
