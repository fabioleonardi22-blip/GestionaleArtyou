import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { spawnSync } from "node:child_process";
import {
  BACKUP_CONFIRM,
  RESTORE_CONFIRM,
  createVolumeBackup,
  restoreVolumeBackup,
  listBackups,
} from "../lib/db-backup-volume.js";

const DUMP = Buffer.from("CREATE TABLE `a` (id int);\nINSERT INTO a VALUES (1);\n-- Dump completed on 2026-12-04\n");
const base = async (extra = {}) => ({
  DATABASE_URL: "mysql://u:p%40ss@db.internal:3306/app",
  DB_BACKUP_CONFIRM: BACKUP_CONFIRM,
  DB_BACKUP_DIR: await mkdtemp(join(tmpdir(), "bk-")),
  ...extra,
});

test("backup: senza conferma esplicita o senza cartella montata non scrive nulla", async () => {
  const env = await base();
  await assert.rejects(createVolumeBackup({ env: { ...env, DB_BACKUP_CONFIRM: "" }, runner: async () => DUMP }), { code: "CONFIRMATION_MISSING" });
  await assert.rejects(createVolumeBackup({ env: { ...env, DB_BACKUP_DIR: "/non/esiste/qui" }, runner: async () => DUMP }), { code: "BACKUP_DIR_MISSING" });
  await assert.rejects(createVolumeBackup({ env: { ...env, DATABASE_URL: "x" }, runner: async () => DUMP }), { code: "DATABASE_URL_INVALID" });
  assert.deepEqual(await readdir(env.DB_BACKUP_DIR), []);
});

test("backup: dump incompleto rifiutato, nessun file lasciato", async () => {
  const env = await base();
  await assert.rejects(createVolumeBackup({ env, runner: async () => Buffer.from("CREATE TABLE a (id int);") }), { code: "DUMP_INCOMPLETE" });
  assert.deepEqual(await readdir(env.DB_BACKUP_DIR), []);
});

test("backup: file leggibile, password solo in MYSQL_PWD e mai negli argomenti", async () => {
  const env = await base();
  let call;
  const r = await createVolumeBackup({ env, now: new Date("2026-12-04T10:00:00Z"), runner: async (c) => ((call = c), DUMP) });
  assert.ok(!call.args.join(" ").includes("p@ss"));
  assert.equal(call.env.MYSQL_PWD, "p@ss");
  assert.ok(call.args.includes("--single-transaction"));
  assert.equal(r.tables, 1);
  const files = await listBackups(env.DB_BACKUP_DIR);
  assert.equal(files.length, 1);
  assert.match(files[0], /^artyou-20261204T100000Z-[a-f0-9]{12}\.sql\.gz$/);
  assert.deepEqual(gunzipSync(await readFile(join(env.DB_BACKUP_DIR, files[0]))), DUMP);
  assert.ok(!(await readdir(env.DB_BACKUP_DIR)).some((f) => f.endsWith(".tmp")));
});

test("backup: retention conserva solo le ultime N copie", async () => {
  const env = await base({ DB_BACKUP_KEEP: "3" });
  for (let i = 1; i <= 5; i++)
    await createVolumeBackup({ env, now: new Date(Date.UTC(2026, 11, i, 3)), runner: async () => Buffer.from(DUMP + "-- " + i + "\n-- Dump completed\n") });
  const files = await listBackups(env.DB_BACKUP_DIR);
  assert.equal(files.length, 3);
  assert.ok(files[0].includes("20261203"));
});

test("ripristino: richiede conferma, rifiuta l'origine e nomi file non validi", async () => {
  const env = await base({ RESTORE_DATABASE_URL: "mysql://u:p@db.internal:3306/app", DB_RESTORE_CONFIRM: RESTORE_CONFIRM });
  await createVolumeBackup({ env, runner: async () => DUMP });
  const f = join(env.DB_BACKUP_DIR, (await listBackups(env.DB_BACKUP_DIR))[0]);
  await assert.rejects(restoreVolumeBackup({ file: f, env: { ...env, DB_RESTORE_CONFIRM: "" }, runner: async () => "" }), { code: "CONFIRMATION_MISSING" });
  await assert.rejects(restoreVolumeBackup({ file: f, env, runner: async () => "" }), { code: "TARGET_IS_SOURCE" });
  const other = { ...env, RESTORE_DATABASE_URL: "mysql://u:p@db.internal:3306/qa_copy" };
  await assert.rejects(restoreVolumeBackup({ file: join(env.DB_BACKUP_DIR, "x.sql.gz"), env: other, runner: async () => "" }), { code: "FILE_NAME_INVALID" });
  await assert.rejects(restoreVolumeBackup({ file: f, env: other, runner: async () => Buffer.from("tabella1") }), { code: "TARGET_NOT_EMPTY" });
});

// Prova vera con mysqldump/mysql: richiede un server (TEST_DATABASE_URL) e i client nel PATH.
const url = process.env.TEST_DATABASE_URL;
test("backup e ripristino reali su database vero (saltato senza TEST_DATABASE_URL)", { skip: !url }, async () => {
  const have = (n) => spawnSync("which", [n]).status === 0;
  const dumpBin = have("mysqldump") ? "mysqldump" : have("mariadb-dump") ? "mariadb-dump" : null;
  const cli = have("mysql") ? "mysql" : have("mariadb") ? "mariadb" : null;
  if (!dumpBin || !cli) return;
  const u = new URL(url);
  const sh = (db, sql) => spawnSync(cli, ["--host=" + u.hostname, "--port=" + (u.port || 3306), "--user=" + u.username, "-e", sql, ...(db ? [db] : [])], { env: { ...process.env, MYSQL_PWD: decodeURIComponent(u.password) } });
  sh(null, "DROP DATABASE IF EXISTS bk_src; DROP DATABASE IF EXISTS bk_dst; CREATE DATABASE bk_src; CREATE DATABASE bk_dst");
  sh("bk_src", "CREATE TABLE t (id INT PRIMARY KEY, v VARCHAR(20)); INSERT INTO t VALUES (1,'àè'),(2,'b'); CREATE TABLE ag_state (id INT, payload JSON); INSERT INTO ag_state VALUES (1,'{\"x\":1}')");
  const mk = (db) => `mysql://${u.username}:${u.password}@${u.hostname}:${u.port || 3306}/${db}`;
  const dir = await mkdtemp(join(tmpdir(), "bk-"));
  const env = { ...process.env, DATABASE_URL: mk("bk_src"), RESTORE_DATABASE_URL: mk("bk_dst"), DB_BACKUP_DIR: dir, DB_BACKUP_CONFIRM: BACKUP_CONFIRM, DB_RESTORE_CONFIRM: RESTORE_CONFIRM, MYSQLDUMP_BIN: dumpBin, MYSQL_BIN: cli };
  const r = await createVolumeBackup({ env });
  assert.equal(r.tables, 2);
  await restoreVolumeBackup({ file: join(dir, r.file), env });
  const rows = sh("bk_dst", "SELECT id,v FROM t ORDER BY id").stdout.toString();
  assert.match(rows, /1\tàè/);
  assert.match(rows, /2\tb/);
  await assert.rejects(restoreVolumeBackup({ file: join(dir, r.file), env }), { code: "TARGET_NOT_EMPTY" });
  sh(null, "DROP DATABASE bk_src; DROP DATABASE bk_dst");
});
