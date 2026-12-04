// Backup MySQL QA semplice: dump SQL -> gzip -> archivio Blob privato.
// Nessuna cifratura applicativa: la riservatezza dipende dall'accesso privato allo store.
import { createHash } from "node:crypto";
import { gzip, gunzip } from "node:zlib";
import { promisify } from "node:util";
import { fingerprint, PhaseError, spawnRunner, parseDatabaseUrl } from "./db-backup.js";

const gzipAsync = promisify(gzip);
const gunzipAsync = promisify(gunzip);
export const SIMPLE_PREFIX = "artyou/db-backups-simple/";
const DUMP_RE = /^artyou\/db-backups-simple\/(\d{8}T\d{6}Z)-([a-f0-9]{16})\.sql\.gz$/;
const MANIFEST_RE = /^artyou\/db-backups-simple\/(\d{8}T\d{6}Z)-([a-f0-9]{16})\.json$/;
const sha256 = (b) => createHash("sha256").update(b).digest("hex");
const stamp = (d) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");

function mysqlArgs(c, env = process.env) {
  const args = ["--host=" + c.host, "--port=" + c.port, "--user=" + c.user];
  if (env.MYSQL_SSL === "true") args.push("--ssl-mode=VERIFY_IDENTITY");
  return args;
}

export async function createSimpleDatabaseBackup({ put, token, source, query, env = process.env, runner = spawnRunner, now = new Date() }) {
  if (env.ARTYOU_ENV !== "beta" || env.DB_BACKUP_CONFIRM !== "BACKUP_QA_DATABASE_TO_EXTERNAL_BLOB")
    throw new PhaseError("config", { code: "CONFIRMATION_MISSING" });
  if (!token) throw new PhaseError("config", { code: "BLOB_TOKEN_MISSING" });
  const sql = await runner({
    bin: env.MYSQLDUMP_BIN || "mysqldump",
    args: [
      ...mysqlArgs(source, env), "--single-transaction", "--routines", "--triggers", "--events",
      "--hex-blob", "--no-tablespaces", "--set-gtid-purged=OFF", "--default-character-set=utf8mb4",
      source.database,
    ],
    env: { MYSQL_PWD: source.password },
    timeoutMs: 20 * 60 * 1000,
  });
  if (!/-- Dump completed/.test(sql.subarray(-200).toString()) || !sql.includes("CREATE TABLE"))
    throw new PhaseError("dump", { code: "DUMP_INCOMPLETE" });
  const gz = await gzipAsync(sql, { level: 6 });
  const hash = sha256(sql);
  const id = stamp(now) + "-" + hash.slice(0, 16);
  const dumpPath = SIMPLE_PREFIX + id + ".sql.gz";
  const manifestPath = SIMPLE_PREFIX + id + ".json";
  const manifest = {
    format: "artyou-mysql-backup-simple-v1",
    createdAt: now.toISOString(),
    dumpPath,
    sqlSha256: hash,
    sqlBytes: sql.length,
    gzipSha256: sha256(gz),
    fingerprint: await fingerprint(query, source.database),
  };
  const opts = { access: "private", token, addRandomSuffix: false, contentType: "application/octet-stream", cacheControlMaxAge: 0 };
  await put(dumpPath, gz, opts);
  // Il manifest viene scritto per ultimo: solo le coppie complete sono ripristinabili.
  await put(manifestPath, Buffer.from(JSON.stringify(manifest)), { ...opts, contentType: "application/json" });
  return { ok: true, dumpPath, manifestPath, sqlBytes: sql.length, compressedBytes: gz.length, tables: Object.keys(manifest.fingerprint).length };
}

export async function simpleLatestComplete(list, token) {
  const all = [];
  let cursor;
  for (let pageNo = 0; pageNo < 20; pageNo++) {
    const page = await list({ prefix: SIMPLE_PREFIX, limit: 1000, cursor, token });
    all.push(...(page.blobs || []));
    if (!page.hasMore || !page.cursor) break;
    cursor = page.cursor;
  }
  const pairs = new Map();
  for (const item of all) {
    const m = DUMP_RE.exec(item.pathname) || MANIFEST_RE.exec(item.pathname);
    if (m) pairs.set(m[1] + "-" + m[2], [...(pairs.get(m[1] + "-" + m[2]) || []), item.pathname]);
  }
  const ids = [...pairs].filter(([, paths]) => paths.length === 2).map(([id]) => id).sort();
  const id = ids.at(-1);
  if (!id) return null;
  return { id, manifestPath: pairs.get(id).find((p) => MANIFEST_RE.test(p)), count: ids.length };
}


export async function applySimpleRetention({ list, del, token, keep = 14, now = new Date() }) {
  const all = [];
  let cursor;
  for (let pageNo = 0; pageNo < 20; pageNo++) {
    const page = await list({ prefix: SIMPLE_PREFIX, limit: 1000, cursor, token });
    all.push(...(page.blobs || []).map((item) => item.pathname));
    if (!page.hasMore || !page.cursor) break;
    cursor = page.cursor;
  }
  const groups = new Map();
  for (const pathname of all) {
    const match = DUMP_RE.exec(pathname) || MANIFEST_RE.exec(pathname);
    if (match) groups.set(match[1] + "-" + match[2], [...(groups.get(match[1] + "-" + match[2]) || []), pathname]);
  }
  const complete = [...groups].filter(([, paths]) => paths.length === 2).map(([id]) => id).sort().reverse();
  const remove = complete.slice(Math.max(3, Math.floor(keep))).flatMap((id) => groups.get(id));
  for (const [id, paths] of groups) {
    if (paths.length === 1) {
      const date = id.slice(0, 4) + "-" + id.slice(4, 6) + "-" + id.slice(6, 8) + "T" + id.slice(9, 11) + ":" + id.slice(11, 13) + ":" + id.slice(13, 15) + "Z";
      if (now.getTime() - Date.parse(date) > 86400000) remove.push(...paths);
    }
  }
  if (remove.length) await del(remove, { token });
  return { kept: Math.min(Math.max(3, Math.floor(keep)), complete.length), deleted: remove.length };
}

async function readBlob(get, pathname, token, maxBytes = 1024 * 1024 * 1024) {
  const result = await get(pathname, { access: "private", token });
  if (!result || result.statusCode !== 200 || !result.stream)
    throw Object.assign(new Error("Blob non leggibile"), { code: "BLOB_READ_FAILED" });
  const chunks = [];
  let size = 0;
  for await (const chunk of result.stream) {
    const b = Buffer.from(chunk);
    size += b.length;
    if (size > maxBytes) throw Object.assign(new Error("Backup oltre il limite"), { code: "BACKUP_TOO_LARGE" });
    chunks.push(b);
  }
  return Buffer.concat(chunks, size);
}

export async function verifyAndRestoreSimpleBackup({ list, get, token, connect, env = process.env, sourceIdentity }) {
  const latest = await simpleLatestComplete(list, token);
  if (!latest) return { ok: false, code: "NO_COMPLETE_BACKUP" };
  let manifest;
  let gz;
  try {
    manifest = JSON.parse((await readBlob(get, latest.manifestPath, token, 16 * 1024 * 1024)).toString("utf8"));
    if (manifest.format !== "artyou-mysql-backup-simple-v1" || !DUMP_RE.test(manifest.dumpPath))
      throw Object.assign(new Error("Manifest non valido"), { code: "MANIFEST_INVALID" });
    gz = await readBlob(get, manifest.dumpPath, token);
    if (sha256(gz) !== manifest.gzipSha256) throw Object.assign(new Error("Hash gzip non valido"), { code: "GZIP_SHA_MISMATCH" });
  } catch (e) {
    throw new PhaseError("restore_download", e);
  }
  let sql;
  try {
    sql = await gunzipAsync(gz);
    if (sha256(sql) !== manifest.sqlSha256 || sql.length !== manifest.sqlBytes)
      throw Object.assign(new Error("Hash SQL non valido"), { code: "SQL_SHA_MISMATCH" });
  } catch (e) {
    throw new PhaseError("restore_integrity", e);
  }

  const target = {
    host: env.DB_BACKUP_VERIFY_MYSQL_HOST,
    port: Number(env.DB_BACKUP_VERIFY_MYSQL_PORT || 3306),
    user: env.DB_BACKUP_VERIFY_MYSQL_USER || "root",
    password: env.DB_BACKUP_VERIFY_MYSQL_PASSWORD || "",
    database: "restore_test_verify",
  };
  if (!target.host) throw new PhaseError("restore_target", { code: "RESTORE_HOST_MISSING" });
  if (sourceIdentity && sourceIdentity.host === target.host && Number(sourceIdentity.port) === target.port)
    throw new PhaseError("restore_target", { code: "SOURCE_TARGET_SAME_HOST" });

  let conn;
  try {
    conn = await connect(target);
    await conn.query("DROP DATABASE IF EXISTS `restore_test_verify`");
    await conn.query("CREATE DATABASE `restore_test_verify` CHARACTER SET utf8mb4");
    await conn.end();
    conn = null;
  } catch (e) {
    await conn?.end().catch(() => {});
    throw new PhaseError("restore_create_database", e);
  }
  const runnerEnv = { MYSQL_PWD: target.password };
  try {
    await spawnRunner({
      bin: env.MYSQL_BIN || "mysql",
      args: [...mysqlArgs(target, { ...env, MYSQL_SSL: "false" }), "--default-character-set=utf8mb4", target.database],
      env: runnerEnv,
      stdin: sql,
      timeoutMs: 20 * 60 * 1000,
    });
  } catch (e) {
    throw new PhaseError("restore_import", e);
  }
  try {
    conn = await connect(target);
    const query = async (statement, params) => (await conn.query(statement, params))[0];
    const restored = await fingerprint(query, target.database);
    if (JSON.stringify(restored) !== JSON.stringify(manifest.fingerprint))
      throw Object.assign(new Error("Impronta diversa"), { code: "FINGERPRINT_MISMATCH" });
    return {
      ok: true,
      backupId: latest.id,
      tables: Object.keys(restored).length,
      rows: Object.values(restored).reduce((sum, table) => sum + table.rows, 0),
      sqlSha256: manifest.sqlSha256,
    };
  } catch (e) {
    throw new PhaseError("restore_compare", e);
  } finally {
    await conn?.end().catch(() => {});
  }
}
