import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import {
  encryptChunked,
  decryptChunked,
  applyRetention,
  createDatabaseBackup,
  restoreTest,
  parseDatabaseUrl,
} from "../lib/db-backup.js";

const key = randomBytes(32);
const env = {
  ARTYOU_ENV: "beta",
  DB_BACKUP_CONFIRM: "BACKUP_QA_DATABASE_TO_EXTERNAL_BLOB",
  BACKUP_ENCRYPTION_KEY: key.toString("hex"),
};

test("cifratura a blocchi: round trip multi-blocco e rifiuto di manomissioni", () => {
  const plain = randomBytes(2.5 * 1024 * 1024);
  const enc = encryptChunked(plain, key, "ctx");
  assert.ok(decryptChunked(enc, key, "ctx").equals(plain));
  assert.ok(decryptChunked(encryptChunked(Buffer.alloc(0), key, "ctx"), key, "ctx").length === 0);
  assert.throws(() => decryptChunked(enc, key, "altro"), /Autenticazione/);
  assert.throws(() => decryptChunked(enc, randomBytes(32), "ctx"), /Autenticazione/);
  const flipped = Buffer.from(enc);
  flipped[flipped.length - 1] ^= 1;
  assert.throws(() => decryptChunked(flipped, key, "ctx"), /Autenticazione/);
  const firstLen = enc.readUInt32BE(16);
  assert.throws(
    () => decryptChunked(enc.subarray(0, 16 + 21 + firstLen), key, "ctx"),
    /finale|Autenticazione/,
  ); // troncatura
  assert.throws(() => decryptChunked(enc.subarray(0, enc.length - 5), key, "ctx"), /troncato/);
});

test("retention tiene i piu' recenti, ignora nomi estranei, pulisce orfani vecchi", async () => {
  const mk = (d, h) => [
    `artyou/db-backups/${d}T000000Z-${h.repeat(16)}.sql.gz.enc`,
    `artyou/db-backups/${d}T000000Z-${h.repeat(16)}.manifest.enc`,
  ];
  const paths = ["20260101", "20260102", "20260103", "20260104", "20260105"].flatMap((d, i) =>
    mk(d, String(i)),
  );
  const orphan = "artyou/db-backups/20250101T000000Z-" + "a".repeat(16) + ".sql.gz.enc";
  const foreign = "artyou/documents/x.pdf";
  const deleted = [];
  const r = await applyRetention({
    list: async () => ({
      blobs: [...paths, orphan, foreign].map((pathname) => ({ pathname })),
      hasMore: false,
    }),
    del: async (p) => deleted.push(...p),
    token: "t",
    keep: 3,
    now: new Date("2026-02-01"),
  });
  assert.equal(r.deleted, 5);
  assert.deepEqual(deleted.sort(), [...mk("20260101", "0"), ...mk("20260102", "1"), orphan].sort());
  assert.ok(!deleted.includes(foreign));
  const small = await applyRetention({
    list: async () => ({ blobs: paths.map((pathname) => ({ pathname })) }),
    del: async (p) => deleted.push(...p),
    token: "t",
    keep: 0,
  });
  assert.equal(small.kept, 3); // minimo 3
});

test("backup e restore rifiutano ambienti non confermati e dump incompleti", async () => {
  const src = { host: "h", port: 3306, user: "u", password: "SEGRETO", database: "d" };
  await assert.rejects(
    createDatabaseBackup({ put() {}, token: "t", query() {}, source: src, env: {} }),
    (e) => e.phase === "config" && e.diagCode === "CONFIRMATION_MISSING",
  );
  await assert.rejects(
    createDatabaseBackup({
      put() {},
      token: "t",
      query() {},
      source: src,
      env,
      runner: async () => Buffer.from("CREATE TABLE x"),
    }),
    (e) => e.phase === "dump" && e.diagCode === "DUMP_INCOMPLETE",
  );
  let seen;
  await assert.rejects(
    createDatabaseBackup({
      put() {},
      token: "t",
      query() {},
      source: src,
      env,
      runner: async (o) => {
        seen = o;
        return Buffer.from("x");
      },
    }),
  );
  assert.ok(!seen.args.join(" ").includes("SEGRETO"));
  assert.equal(seen.env.MYSQL_PWD, "SEGRETO");
  const base = {
    get() {},
    token: "t",
    manifestPath: "artyou/db-backups/20260101T000000Z-" + "a".repeat(16) + ".manifest.enc",
    query() {},
    env: { ...env, DB_RESTORE_TEST_CONFIRM: "RESTORE_TO_EPHEMERAL_DATABASE" },
  };
  await assert.rejects(restoreTest({ ...base, target: { ...src, database: "produzione" } }), /restore_test_/);
  await assert.rejects(
    restoreTest({ ...base, target: { ...src, database: "restore_test_a" }, sourceIdentity: src }),
    /uguale alla sorgente/,
  );
  await assert.rejects(
    restoreTest({ ...base, env, target: { ...src, database: "restore_test_a" } }),
    /conferma/,
  );
});

test("parseDatabaseUrl decodifica le credenziali", () => {
  assert.deepEqual(parseDatabaseUrl("mysql://us%40r:p%3Aw@db.local:3307/app"), {
    host: "db.local",
    port: 3307,
    user: "us@r",
    password: "p:w",
    database: "app",
  });
});

test("diagnostica: solo fase e codice, mai host/utente/password", async () => {
  const { PhaseError, diagnosticLine, phase } = await import("../lib/db-backup.js");
  const leaky = Object.assign(new Error("Access denied for user 'root'@'10.1.2.3' mysql://u:SEGRETO@h/db"), {
    code: "ER_ACCESS_DENIED_ERROR",
  });
  const e = await phase("connect", () => Promise.reject(leaky)).catch((x) => x);
  const line = diagnosticLine(e);
  assert.deepEqual(JSON.parse(line), { ok: false, phase: "connect", code: "ER_ACCESS_DENIED_ERROR" });
  assert.ok(!/SEGRETO|10\.1\.2\.3|root/.test(line));
  assert.equal(new PhaseError("x", { code: "bad code with host=h" }).diagCode, "UNKNOWN");
  assert.deepEqual(JSON.parse(diagnosticLine(new Error("mysql://u:p@h"))), {
    ok: false,
    phase: "unexpected",
    code: "UNKNOWN",
  });
});
