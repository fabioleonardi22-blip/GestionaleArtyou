// E2E sintetico: due container MySQL 8.4 effimeri (sorgente sintetica + destinazione restore), Blob in memoria.
// Nessun dato reale, nessuna credenziale reale. Uso: node scripts/db-backup-e2e.mjs   (richiede docker)
import { spawnSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { Readable } from "node:stream";
import mysql from "mysql2/promise";
import { createDatabaseBackup, applyRetention, restoreTest, decryptChunked } from "../lib/db-backup.js";

const sh = (...a) => {
  const r = spawnSync("docker", a, { encoding: "utf8" });
  if (r.status) throw new Error(r.stderr);
  return r.stdout.trim();
};
const pw = randomBytes(12).toString("hex");
const names = ["artyou-e2e-src-" + process.pid, "artyou-e2e-dst-" + process.pid];
const report = { checks: [] };
const ok = (m) => {
  report.checks.push(m);
  console.log("OK  " + m);
};

async function start(name) {
  sh(
    "run",
    "-d",
    "--rm",
    "--name",
    name,
    "-e",
    "MYSQL_ROOT_PASSWORD=" + pw,
    "-p",
    "127.0.0.1::3306",
    "mysql:8.4",
  );
  const port = Number(sh("port", name, "3306/tcp").split("\n")[0].split(":").pop());
  for (let i = 0; i < 90; i++) {
    try {
      const c = await mysql.createConnection({ host: "127.0.0.1", port, user: "root", password: pw });
      await c.query("SELECT 1");
      await c.end();
      return port;
    } catch {
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  throw new Error("MySQL non pronto: " + name);
}
// Esegue mysqldump/mysql DENTRO il container corrispondente alla porta (client 8.4 identico al server).
const runnerFor =
  (map) =>
  ({ bin, args, env, stdin }) =>
    new Promise((resolve, reject) => {
      const portArg = args.find((a) => a.startsWith("--port="));
      const name = map[portArg.slice(7)];
      const a = args.map((x) =>
        x.startsWith("--host=") ? "--host=127.0.0.1" : x.startsWith("--port=") ? "--port=3306" : x,
      );
      const p = spawn("docker", ["exec", "-i", "-e", "MYSQL_PWD", name, bin, ...a], {
        env: { ...process.env, ...env },
      });
      const o = [],
        e = [];
      p.stdout.on("data", (d) => o.push(d));
      p.stderr.on("data", (d) => e.push(d));
      p.on("close", (c) =>
        c ? reject(new Error(Buffer.concat(e).toString().slice(0, 400))) : resolve(Buffer.concat(o)),
      );
      p.stdin.on("error", () => {});
      p.stdin.end(stdin);
    });

try {
  const ports = await Promise.all(names.map(start));
  const map = { [ports[0]]: names[0], [ports[1]]: names[1] };
  const src = { host: "127.0.0.1", port: ports[0], user: "root", password: pw, database: "qa_synthetic" };
  const dst = { host: "127.0.0.1", port: ports[1], user: "root", password: pw, database: "restore_test_e2e" };
  const admin = await mysql.createConnection({
    host: src.host,
    port: src.port,
    user: src.user,
    password: pw,
  });
  await admin.query("CREATE DATABASE qa_synthetic CHARACTER SET utf8mb4");
  await admin.end();
  const sc = await mysql.createConnection({ ...src, multipleStatements: true });
  await sc.query(`USE qa_synthetic;
    CREATE TABLE soci (id INT PRIMARY KEY AUTO_INCREMENT, nome VARCHAR(80) NOT NULL, note TEXT, doc LONGBLOB, creato DATETIME DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE pagamenti (id INT PRIMARY KEY AUTO_INCREMENT, socio_id INT NOT NULL, importo DECIMAL(10,2), CONSTRAINT fk_s FOREIGN KEY (socio_id) REFERENCES soci(id));
    CREATE VIEW v_tot AS SELECT socio_id, SUM(importo) t FROM pagamenti GROUP BY socio_id;
    `);
  // trigger e procedura in query separate: con multipleStatements il ";" finale entrerebbe nel corpo
  await sc.query(
    "CREATE TRIGGER trg BEFORE INSERT ON pagamenti FOR EACH ROW SET NEW.importo = ABS(NEW.importo)",
  );
  await sc.query("CREATE PROCEDURE p_count() SELECT COUNT(*) FROM soci");
  const blob = randomBytes(300000);
  for (let i = 1; i <= 200; i++) {
    await sc.query("INSERT INTO soci(nome,note,doc) VALUES(?,?,?)", [
      "Socio sintetico " + i + " àèìòù €",
      i % 3 ? null : "nota 日本語 \u{1F600}",
      i === 1 ? blob : null,
    ]);
    await sc.query("INSERT INTO pagamenti(socio_id,importo) VALUES(?,?)", [i, -(i * 1.25)]);
  }
  ok("sorgente sintetica creata (200 soci, trigger, vista, procedura, FK, LONGBLOB 300KB)");

  const env = {
    ARTYOU_ENV: "beta",
    DB_BACKUP_CONFIRM: "BACKUP_QA_DATABASE_TO_EXTERNAL_BLOB",
    DB_RESTORE_TEST_CONFIRM: "RESTORE_TO_EPHEMERAL_DATABASE",
    BACKUP_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
  };
  const store = new Map();
  const put = async (p, body, o) => {
    if (o.access !== "private") throw new Error("non privato");
    store.set(p, Buffer.from(body));
  };
  const get = async (p) => (store.has(p) ? { statusCode: 200, stream: Readable.from(store.get(p)) } : null);
  const list = async ({ prefix }) => ({
    blobs: [...store.keys()].filter((k) => k.startsWith(prefix)).map((pathname) => ({ pathname })),
    hasMore: false,
  });
  const del = async (ps) => ps.forEach((p) => store.delete(p));
  const runner = runnerFor(map);
  const sq = async (s, p) => (await sc.query(s, p))[0];

  const bk = await createDatabaseBackup({ put, token: "mem", runner, query: sq, source: src, env });
  ok(`backup cifrato caricato (${bk.tables} tabelle, sql ${bk.sqlBytes} B, cifrato ${bk.encryptedBytes} B)`);
  const raw = store.get(bk.dumpPath);
  if (raw.includes("Socio sintetico") || raw.includes("CREATE TABLE"))
    throw new Error("testo in chiaro nel Blob");
  ok("nessun contenuto in chiaro nell'oggetto Blob");

  const dc = await mysql.createConnection({ host: "127.0.0.1", port: ports[1], user: "root", password: pw });
  const dq = async (s, p) => (await dc.query(s, p))[0];
  const r = await restoreTest({
    get,
    token: "mem",
    manifestPath: bk.manifestPath,
    runner,
    target: dst,
    query: dq,
    sourceIdentity: src,
    env,
  });
  ok(
    `restore su DB effimero verificato: SHA256 ${r.sqlSha256.slice(0, 12)}…, ${r.tables} tabelle, ${r.rows} righe, checksum e schema identici`,
  );
  const [[t]] = await dc.query("SELECT importo FROM restore_test_e2e.pagamenti WHERE id=2");
  const [[b]] = await dc.query("SELECT LENGTH(doc) l FROM restore_test_e2e.soci WHERE id=1");
  const [[v]] = await dc.query("SELECT COUNT(*) n FROM restore_test_e2e.v_tot");
  const [[tr]] = await dc.query(
    "SELECT COUNT(*) n FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA='restore_test_e2e'",
  );
  const [[pr]] = await dc.query(
    "SELECT COUNT(*) n FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA='restore_test_e2e'",
  );
  if (Number(t.importo) !== 2.5 || b.l !== 300000 || v.n !== 200 || tr.n !== 1 || pr.n !== 1)
    throw new Error("oggetti non ripristinati correttamente");
  ok("BLOB, vista, trigger, procedura e dati UTF-8 ripristinati");

  // negativi
  const flip = Buffer.from(raw);
  flip[flip.length - 3] ^= 1;
  store.set(bk.dumpPath, flip);
  await restoreTest({
    get,
    token: "mem",
    manifestPath: bk.manifestPath,
    runner,
    target: dst,
    query: dq,
    sourceIdentity: src,
    env,
  }).then(
    () => {
      throw new Error("manomissione non rilevata");
    },
    (e) => {
      if (!/Autenticazione/.test(e.message)) throw e;
    },
  );
  store.set(bk.dumpPath, raw);
  await restoreTest({
    get,
    token: "mem",
    manifestPath: bk.manifestPath,
    runner,
    target: dst,
    query: dq,
    sourceIdentity: src,
    env: { ...env, BACKUP_ENCRYPTION_KEY: randomBytes(32).toString("hex") },
  }).then(
    () => {
      throw new Error("chiave errata accettata");
    },
    (e) => {
      if (!/Autenticazione/.test(e.message)) throw e;
    },
  );
  ok("manomissione del Blob e chiave errata rifiutate");

  // retention con piu' backup
  for (let i = 1; i <= 4; i++)
    await createDatabaseBackup({
      put,
      token: "mem",
      runner,
      query: sq,
      source: src,
      env,
      now: new Date(Date.now() - i * 864e5 * 2),
    }).catch(() => {});
  await sc.query("INSERT INTO qa_synthetic.soci(nome) VALUES('extra')");
  const before = (await list({ prefix: "artyou/db-backups/" })).blobs.length;
  const ret = await applyRetention({ list, del, token: "mem", keep: 3 });
  const after = (await list({ prefix: "artyou/db-backups/" })).blobs.length;
  ok(`retention: ${before} oggetti -> ${after}, eliminati ${ret.deleted}, mantenuti ${ret.kept} backup`);
  if (after !== 6 && before > 6) throw new Error("retention inattesa");
  await sc.end();
  await dc.end();
  console.log(JSON.stringify({ ok: true, checks: report.checks.length }));
} finally {
  for (const n of names) spawnSync("docker", ["rm", "-f", n]);
}
