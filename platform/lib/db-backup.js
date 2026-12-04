// Backup SQL completo del database MySQL QA: mysqldump -> gzip -> AES-256-GCM a blocchi -> Blob privato esterno.
// Nessuna credenziale compare in argomenti di processo, log o manifest: la password passa solo da MYSQL_PWD.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { gzip, gunzipSync } from "node:zlib";
import { promisify } from "node:util";
const gzipAsync = promisify(gzip);
import { keyFrom } from "./attachment-backup.js";

export const DB_BACKUP_FORMAT = "artyou-db-backup-v1";
export const DB_BACKUP_PREFIX = "artyou/db-backups/";
const MAGIC = Buffer.from("ARTYDB1\n");
const CHUNK = 1024 * 1024;
const MAX_DUMP_BYTES = 1024 * 1024 * 1024;
const MAX_LIST_PAGES = 100;
const NAME_RE = /^artyou\/db-backups\/(\d{8}T\d{6}Z)-([a-f0-9]{16})\.sql\.gz\.enc$/;
const MANIFEST_RE = /^artyou\/db-backups\/(\d{8}T\d{6}Z)-([a-f0-9]{16})\.manifest\.enc$/;
const sha256 = (b) => createHash("sha256").update(b).digest("hex");

// ---- cifratura autenticata a blocchi (la troncatura o il riordino dei blocchi fanno fallire il tag) ----
// Layout: MAGIC | prefisso nonce (8) | { len u32 | final u8 | tag 16 | ciphertext } ...
// Nonce del blocco i = prefisso || i (u32); AAD = MAGIC || contesto || i || final.
function aadFor(context, i, final) {
  const tail = Buffer.alloc(5);
  tail.writeUInt32BE(i, 0);
  tail[4] = final ? 1 : 0;
  return Buffer.concat([MAGIC, Buffer.from(context), tail]);
}
const nonce = (prefix, i) => {
  const n = Buffer.alloc(12);
  prefix.copy(n, 0);
  n.writeUInt32BE(i, 8);
  return n;
};
export function encryptChunked(plain, key, context) {
  const prefix = randomBytes(8);
  const parts = [MAGIC, prefix];
  const total = Math.max(1, Math.ceil(plain.length / CHUNK));
  for (let i = 0; i < total; i++) {
    const final = i === total - 1;
    const c = createCipheriv("aes-256-gcm", key, nonce(prefix, i));
    c.setAAD(aadFor(context, i, final));
    const ct = Buffer.concat([c.update(plain.subarray(i * CHUNK, (i + 1) * CHUNK)), c.final()]);
    const head = Buffer.alloc(5);
    head.writeUInt32BE(ct.length, 0);
    head[4] = final ? 1 : 0;
    parts.push(head, c.getAuthTag(), ct);
  }
  return Buffer.concat(parts);
}
export function decryptChunked(blob, key, context) {
  if (blob.length < 16 + 21 || !blob.subarray(0, 8).equals(MAGIC))
    throw new Error("Backup cifrato non valido");
  const prefix = blob.subarray(8, 16);
  const out = [];
  let pos = 16;
  let i = 0;
  let sawFinal = false;
  while (pos < blob.length) {
    if (sawFinal || pos + 21 > blob.length) throw new Error("Backup cifrato non valido: struttura anomala");
    const len = blob.readUInt32BE(pos);
    const final = blob[pos + 4] === 1;
    const tag = blob.subarray(pos + 5, pos + 21);
    const ct = blob.subarray(pos + 21, pos + 21 + len);
    if (ct.length !== len) throw new Error("Backup cifrato non valido: troncato");
    const d = createDecipheriv("aes-256-gcm", key, nonce(prefix, i));
    d.setAAD(aadFor(context, i, final));
    d.setAuthTag(tag);
    try {
      out.push(d.update(ct), d.final());
    } catch {
      throw new Error("Autenticazione backup fallita: chiave errata o dati alterati");
    }
    sawFinal = final;
    pos += 21 + len;
    i++;
  }
  if (!sawFinal) throw new Error("Backup cifrato non valido: manca il blocco finale");
  return Buffer.concat(out);
}

// ---- connessione e runner ----
export function parseDatabaseUrl(url) {
  const u = new URL(url);
  if (u.protocol !== "mysql:") throw new Error("DATABASE_URL non e' un URL mysql");
  return {
    host: u.hostname,
    port: Number(u.port || 3306),
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    database: decodeURIComponent(u.pathname.replace(/^\//, "")),
  };
}
function clientArgs(c, env) {
  const a = ["--host=" + c.host, "--port=" + c.port, "--user=" + c.user];
  if (env.MYSQL_SSL === "true") a.push("--ssl-mode=VERIFY_IDENTITY");
  return a;
}
// Esegue un binario (mysqldump/mysql) senza shell; password solo via MYSQL_PWD.
// Il client gira in un proprio gruppo di processi: timeout, limite di output o errore uccidono (SIGKILL) tutto il gruppo,
// anche se ignora SIGTERM o ha generato figli. Si attende 'exit', non 'close' (le pipe possono restare aperte da un nipote).
export function spawnRunner({
  bin,
  args,
  env,
  stdin,
  timeoutMs = 20 * 60 * 1000,
  maxBytes = MAX_DUMP_BYTES,
  onProgress,
  progressMs = 10_000,
}) {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args, {
      env: { ...process.env, ...env },
      stdio: ["pipe", "pipe", "pipe"],
      detached: true,
    });
    const killAll = () => {
      try {
        process.kill(-p.pid, "SIGKILL");
      } catch {
        try {
          p.kill("SIGKILL");
        } catch {
          /* gia' terminato */
        }
      }
    };
    let done = false;
    const end = (fn, value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (beat) clearInterval(beat);
      killAll();
      p.stdout.destroy();
      p.stderr.destroy();
      fn(value);
    };
    const fail = (code, message) => end(reject, Object.assign(new Error(message), { code }));
    const timer = setTimeout(() => fail("CLIENT_TIMEOUT", "timeout " + bin), timeoutMs);
    const out = [];
    const err = [];
    let size = 0;
    let errSize = 0;
    // battito: solo contatori (byte ricevuti su stdout/stderr, ms), mai contenuti. Distingue "client muto" da "dump lento ma in corso".
    const t0 = Date.now();
    const beat = onProgress
      ? setInterval(
          () => onProgress({ stdoutBytes: size, stderrBytes: errSize, ms: Date.now() - t0 }),
          progressMs,
        )
      : null;
    p.stdout.on("data", (d) => {
      size += d.length;
      if (size > maxBytes) fail("DUMP_TOO_LARGE", "output troppo grande");
      else out.push(d);
    });
    p.stderr.on("data", (d) => {
      errSize += d.length;
      if (err.length < 64) err.push(d);
    });
    p.stdout.on("error", () => {});
    p.stderr.on("error", () => {});
    p.on("error", (e) =>
      fail(
        "ENOENT" === e.code ? "BINARY_NOT_FOUND" : "SPAWN_" + (e.code || "ERROR"),
        "avvio " + bin + " non riuscito",
      ),
    );
    p.on("exit", (code, signal) =>
      // breve attesa per i dati ancora nelle pipe, poi esito
      setTimeout(() => {
        if (code === 0) return end(resolve, Buffer.concat(out));
        // lo stderr dei client puo' contenere host o utente: se ne estrae solo il numero di errore MySQL
        const errno = /ERROR (\d{3,5})/.exec(Buffer.concat(err).toString())?.[1];
        fail(
          "CLIENT_EXIT_" + (code ?? "SIGNAL_" + signal) + (errno ? "_MYSQL_" + errno : ""),
          bin + " terminato con codice " + code,
        );
      }, 50),
    );
    p.stdin.on("error", () => {});
    p.stdin.end(stdin);
  });
}

// ---- impronta schema+dati (confrontata dopo il restore) ----
export async function fingerprint(query, database) {
  const tables = (
    await query(
      "SELECT TABLE_NAME AS t FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_TYPE='BASE TABLE' ORDER BY TABLE_NAME",
      [database],
    )
  ).map((r) => r.t);
  const result = {};
  for (const t of tables) {
    const id = "`" + database.replaceAll("`", "``") + "`.`" + t.replaceAll("`", "``") + "`";
    const [{ n }] = await query("SELECT COUNT(*) AS n FROM " + id);
    const [{ Checksum }] = await query("CHECKSUM TABLE " + id);
    const cols = await query(
      "SELECT COLUMN_NAME c, COLUMN_TYPE ty, IS_NULLABLE nu FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=? AND TABLE_NAME=? ORDER BY ORDINAL_POSITION",
      [database, t],
    );
    result[t] = { rows: Number(n), checksum: String(Checksum), schema: sha256(JSON.stringify(cols)) };
  }
  return result;
}

const stamp = (d) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");

export async function createDatabaseBackup({
  put,
  token,
  runner = spawnRunner,
  onProgress,
  query,
  source,
  env = process.env,
  now = new Date(),
}) {
  if (env.ARTYOU_ENV !== "beta" || env.DB_BACKUP_CONFIRM !== "BACKUP_QA_DATABASE_TO_EXTERNAL_BLOB")
    throw new PhaseError("config", { code: "CONFIRMATION_MISSING" });
  if (!token) throw new PhaseError("config", { code: "BLOB_TOKEN_MISSING" });
  const key = await phase("config", async () => keyFrom(env));
  const args = [
    ...clientArgs(source, env),
    "--single-transaction",
    "--routines",
    "--triggers",
    "--events",
    "--hex-blob",
    "--no-tablespaces",
    "--set-gtid-purged=OFF",
    "--default-character-set=utf8mb4",
    source.database,
  ];
  const sql = await phase(
    "dump",
    () =>
      runner({
        bin: env.MYSQLDUMP_BIN || "mysqldump",
        args,
        env: { MYSQL_PWD: source.password },
        timeoutMs: timeoutFor("dump", env),
        onProgress,
      }),
    timeoutFor("dump", env) + 5000,
  );
  if (!/-- Dump completed/.test(sql.subarray(-200).toString()) || !sql.includes("CREATE TABLE"))
    throw new PhaseError("dump", { code: "DUMP_INCOMPLETE" });
  // gzip nel threadpool (non blocca l'event loop: timer e watchdog restano vivi) e con tempo massimo
  const gz = await phase("compress", () => gzipAsync(sql, { level: 9 }), timeoutFor("compress", env));
  const dumpSha = sha256(sql);
  const id = stamp(now) + "-" + dumpSha.slice(0, 16);
  const dumpPath = DB_BACKUP_PREFIX + id + ".sql.gz.enc";
  const manifestPath = DB_BACKUP_PREFIX + id + ".manifest.enc";
  const manifest = {
    format: DB_BACKUP_FORMAT,
    createdAt: now.toISOString(),
    engine: "mysqldump --single-transaction",
    dumpPath,
    sqlSha256: dumpSha,
    sqlBytes: sql.length,
    gzipSha256: sha256(gz),
    fingerprint: await phase(
      "fingerprint",
      () => fingerprint(query, source.database),
      timeoutFor("fingerprint", env),
    ),
  };
  const opts = {
    access: "private",
    token,
    addRandomSuffix: false,
    contentType: "application/octet-stream",
    cacheControlMaxAge: 0,
  };
  const encDump = encryptChunked(gz, key, dumpPath);
  await phase("upload", () => put(dumpPath, encDump, opts), timeoutFor("upload", env));
  // il manifest si scrive per ultimo: un backup senza manifest e' considerato incompleto
  await phase(
    "upload",
    () => put(manifestPath, encryptChunked(Buffer.from(JSON.stringify(manifest)), key, manifestPath), opts),
    timeoutFor("upload", env),
  );
  return {
    manifestPath,
    dumpPath,
    sqlSha256: dumpSha,
    sqlBytes: sql.length,
    encryptedBytes: encDump.length,
    tables: Object.keys(manifest.fingerprint).length,
  };
}

// Retention: tiene i `keep` backup piu' recenti (default 14, minimo 3) e rimuove solo oggetti con nome riconosciuto.
export async function applyRetention({ list, del, token, keep = 14, now = new Date() }) {
  keep = Math.max(3, Math.floor(keep));
  const all = [];
  let cursor;
  const seen = new Set();
  for (let pages = 0; ; pages++) {
    // tetto di pagine e cursore ripetuto: un provider che risponde sempre hasMore non deve far girare il job all'infinito
    if (pages >= MAX_LIST_PAGES) throw new PhaseError("retention", { code: "RETENTION_PAGINATION_LIMIT" });
    const page = await list({ prefix: DB_BACKUP_PREFIX, limit: 1000, cursor, token });
    all.push(...(page.blobs || []).map((b) => b.pathname));
    cursor = page.hasMore ? page.cursor : undefined;
    if (!cursor) break;
    if (seen.has(cursor)) throw new PhaseError("retention", { code: "RETENTION_PAGINATION_LOOP" });
    seen.add(cursor);
  }
  const ids = new Map();
  for (const p of all) {
    const m = NAME_RE.exec(p) || MANIFEST_RE.exec(p);
    if (m) ids.set(m[1] + "-" + m[2], [...(ids.get(m[1] + "-" + m[2]) || []), p]);
  }
  const complete = [...ids]
    .filter(([, ps]) => ps.length === 2)
    .map(([id]) => id)
    .sort()
    .reverse();
  const doomed = complete.slice(keep).flatMap((id) => ids.get(id));
  // backup orfani (dump senza manifest) piu' vecchi di un giorno: scrittura interrotta
  for (const [id, ps] of ids) {
    if (
      ps.length === 1 &&
      now -
        Date.parse(
          id.slice(0, 4) +
            "-" +
            id.slice(4, 6) +
            "-" +
            id.slice(6, 8) +
            "T" +
            id.slice(9, 11) +
            ":" +
            id.slice(11, 13) +
            ":" +
            id.slice(13, 15) +
            "Z",
        ) >
        864e5
    )
      doomed.push(...ps);
  }
  if (doomed.length) await del(doomed, { token });
  return { kept: Math.min(keep, complete.length), deleted: doomed.length };
}

// Restore SOLO su database effimero: vieta host/db uguali alla sorgente e richiede nome restore_test_*.
export async function restoreTest({
  get,
  token,
  manifestPath,
  runner = spawnRunner,
  target,
  query,
  sourceIdentity,
  env = process.env,
}) {
  if (env.DB_RESTORE_TEST_CONFIRM !== "RESTORE_TO_EPHEMERAL_DATABASE")
    throw new Error("Test restore richiede conferma esplicita");
  if (!/^restore_test_[a-z0-9_]{1,40}$/.test(target.database))
    throw new Error("Il database di destinazione deve chiamarsi restore_test_*");
  if (
    sourceIdentity &&
    sourceIdentity.host === target.host &&
    Number(sourceIdentity.port) === Number(target.port)
  )
    throw new Error("Destinazione uguale alla sorgente: ripristino rifiutato");
  if (!MANIFEST_RE.test(manifestPath)) throw new Error("Percorso manifest non valido");
  const key = keyFrom(env);
  const read = async (p) => {
    const r = await get(p, { access: "private", token });
    if (!r) throw Object.assign(new Error("Blob assente o non accessibile"), { code: "BLOB_GET_EMPTY" });
    if (r.statusCode !== 200) throw Object.assign(new Error("Risposta Blob inattesa"), { code: "BLOB_HTTP_" + String(r.statusCode || "UNKNOWN") });
    if (!r.stream) throw Object.assign(new Error("Stream Blob assente"), { code: "BLOB_STREAM_MISSING" });
    const chunks = [];
    for await (const c of r.stream) chunks.push(Buffer.from(c));
    return Buffer.concat(chunks);
  };
  let manifest;
  try {
    manifest = JSON.parse(decryptChunked(await read(manifestPath), key, manifestPath).toString());
  } catch (e) { throw new PhaseError("restore_manifest", e); }
  if (manifest.format !== DB_BACKUP_FORMAT || !NAME_RE.test(manifest.dumpPath))
    throw new PhaseError("restore_manifest", { code: "MANIFEST_INVALID" });
  let gz;
  try {
    gz = decryptChunked(await read(manifest.dumpPath), key, manifest.dumpPath);
    if (sha256(gz) !== manifest.gzipSha256) throw Object.assign(new Error("hash"), { code: "GZIP_SHA_MISMATCH" });
  } catch (e) { throw new PhaseError("restore_dump", e); }
  let sql;
  try {
    sql = gunzipSync(gz);
    if (sha256(sql) !== manifest.sqlSha256 || sql.length !== manifest.sqlBytes)
      throw Object.assign(new Error("hash"), { code: "SQL_SHA_MISMATCH" });
  } catch (e) { throw new PhaseError("restore_decompress", e); }
  const c = clientArgs(target, env);
  const e = { MYSQL_PWD: target.password };
  try { await runner({
    bin: env.MYSQL_BIN || "mysql",
    args: [
      ...c,
      "-e",
      "DROP DATABASE IF EXISTS `" +
        target.database +
        "`; CREATE DATABASE `" +
        target.database +
        "` CHARACTER SET utf8mb4",
    ],
    env: e,
  }); } catch (err) { throw new PhaseError("restore_create_database", err); }
  try {
    await runner({
      bin: env.MYSQL_BIN || "mysql",
      args: [...c, "--default-character-set=utf8mb4", target.database],
      env: e,
      stdin: sql,
    });
  } catch (err) { throw new PhaseError("restore_import_sql", err); }
  let restored;
  try { restored = await fingerprint(query, target.database); }
  catch (err) { throw new PhaseError("restore_fingerprint", err); }
  const a = JSON.stringify(manifest.fingerprint);
  if (JSON.stringify(restored) !== a) {
    const diff = Object.keys({ ...manifest.fingerprint, ...restored }).filter(
      (t) => JSON.stringify(manifest.fingerprint[t]) !== JSON.stringify(restored[t]),
    );
    throw new PhaseError("restore_compare", { code: "FINGERPRINT_MISMATCH" });
  }
  return {
    ok: true,
    sqlSha256: manifest.sqlSha256,
    tables: Object.keys(restored).length,
    rows: Object.values(restored).reduce((s, t) => s + t.rows, 0),
  };
}

// Diagnostica non sensibile: fase + codice. Mai il messaggio originale (puo' contenere host, utenti o URL).
export class PhaseError extends Error {
  constructor(phase, cause) {
    super("fase " + phase);
    this.phase = phase;
    const raw = cause?.code ?? cause?.errno ?? cause?.name ?? "UNKNOWN";
    this.diagCode = /^[A-Za-z0-9_]{1,60}$/.test(String(raw)) ? String(raw) : "UNKNOWN";
  }
}
// Tempo massimo per fase (ms), sovrascrivibile con DB_BACKUP_TIMEOUT_<FASE>_MS (es. DB_BACKUP_TIMEOUT_UPLOAD_MS).
export const PHASE_TIMEOUTS = {
  preflight: 30_000,
  connect: 30_000,
  dump: 20 * 60_000,
  compress: 10 * 60_000,
  fingerprint: 5 * 60_000,
  upload: 10 * 60_000,
  retention: 5 * 60_000,
};
export const timeoutFor = (name, env = process.env) => {
  const v = Number(env["DB_BACKUP_TIMEOUT_" + name.toUpperCase() + "_MS"]);
  return Number.isFinite(v) && v > 0 ? v : PHASE_TIMEOUTS[name];
};
let observer = null;
export const setPhaseObserver = (fn) => (observer = fn);
export async function phase(name, fn, timeoutMs) {
  let timer;
  try {
    observer?.(name, "start");
    const run = Promise.resolve().then(fn);
    if (!timeoutMs) return await run;
    return await Promise.race([
      run,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject({ code: "PHASE_TIMEOUT" }), timeoutMs);
      }),
    ]);
  } catch (e) {
    throw e instanceof PhaseError ? e : new PhaseError(name, e);
  } finally {
    clearTimeout(timer);
    observer?.(name, "end");
  }
}
export const diagnosticLine = (e) =>
  JSON.stringify({
    ok: false,
    phase: e instanceof PhaseError ? e.phase : "unexpected",
    code: e instanceof PhaseError ? e.diagCode : "UNKNOWN",
  });
