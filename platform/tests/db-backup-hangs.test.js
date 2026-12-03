// Test deterministici per ogni possibile hang del cron di backup DB QA. Nessuna rete reale, nessun DB reale.
import test from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { superviseChild, watchdogMs } from "../lib/db-backup-supervisor.js";
import { spawnRunner, createDatabaseBackup } from "../lib/db-backup.js";
import { runDiagnostics } from "../lib/db-backup-diagnose.js";

const never = () => new Promise(() => {});

test("premessa: un setTimeout interno NON ferma un processo bloccato in codice sincrono", () => {
  const r = spawnSync(process.execPath, ["-e", "setTimeout(()=>process.exit(124),200); while(true){}"], {
    timeout: 1500,
  });
  assert.equal(r.error?.code, "ETIMEDOUT"); // il watchdog interno non e' mai scattato
});

test("supervisore: figlio bloccato nell'event loop viene ucciso con SIGKILL, exit 124, HARD_TIMEOUT", async () => {
  const t0 = Date.now();
  const res = await new Promise((resolve) => {
    const logs = [];
    const { child } = superviseChild({
      args: ["-e", "setTimeout(()=>process.exit(0),100000); while(true){}"],
      hardTimeoutMs: 400,
      log: (l) => logs.push(l),
      exit: (code) => resolve({ code, logs, child }),
    });
  });
  assert.equal(res.code, 124);
  assert.match(res.logs.join(), /"phase":"supervisor","code":"HARD_TIMEOUT"/);
  await new Promise((r) => setTimeout(r, 200));
  assert.ok(res.child.killed || res.child.signalCode === "SIGKILL");
  assert.ok(Date.now() - t0 < 3000);
});

test("supervisore: propaga l'exit del figlio e non scatta dopo la fine", async () => {
  for (const code of [0, 3]) {
    const res = await new Promise((resolve) =>
      superviseChild({
        args: ["-e", `process.exit(${code})`],
        hardTimeoutMs: 5000,
        log: () => {},
        exit: resolve,
      }),
    );
    assert.equal(res, code);
  }
});

test("supervisore: binario non avviabile -> CHILD_SPAWN_FAILED", async () => {
  const logs = [];
  const code = await new Promise((resolve) =>
    superviseChild({
      cmd: "/nonexistent-bin",
      args: [],
      hardTimeoutMs: 5000,
      log: (l) => logs.push(l),
      exit: resolve,
    }),
  );
  assert.equal(code, 1);
  assert.match(logs.join(), /CHILD_SPAWN_FAILED/);
});

test("watchdogMs: default 45 min, diagnostica 30 s, override e clamp", () => {
  assert.equal(watchdogMs({}), 45 * 60_000);
  assert.equal(watchdogMs({ DB_BACKUP_DIAGNOSE: "1" }), 30_000);
  assert.equal(watchdogMs({ DB_BACKUP_TIMEOUT_MS: "1500" }), 1500);
  assert.equal(watchdogMs({ DB_BACKUP_DIAGNOSE: "1", DB_BACKUP_DIAGNOSE_TIMEOUT_MS: "2000" }), 2000);
  assert.ok(watchdogMs({ DB_BACKUP_TIMEOUT_MS: "99999999999" }) < 2 ** 31);
  assert.equal(watchdogMs({ DB_BACKUP_TIMEOUT_MS: "abc" }), 45 * 60_000);
});

test("spawnRunner: nipote che tiene aperte le pipe non blocca il rigetto per timeout", async () => {
  const t0 = Date.now();
  const e = await spawnRunner({
    bin: "sh",
    args: ["-c", "sleep 30 & sleep 30"],
    env: {},
    timeoutMs: 300,
  }).catch((x) => x);
  assert.equal(e.code, "CLIENT_TIMEOUT");
  assert.ok(Date.now() - t0 < 3000);
});

test("spawnRunner: client che non legge stdin e non termina -> CLIENT_TIMEOUT", async () => {
  const e = await spawnRunner({
    bin: "sleep",
    args: ["30"],
    env: {},
    stdin: Buffer.alloc(8 * 1024 * 1024), // piu' del buffer della pipe
    timeoutMs: 300,
  }).catch((x) => x);
  assert.equal(e.code, "CLIENT_TIMEOUT");
});

test("gzip del dump non blocca l'event loop (timer e watchdog restano vivi)", async () => {
  const body = randomBytes(24 * 1024 * 1024).toString("base64");
  const sql = Buffer.from("CREATE TABLE t (id int);\n" + body + "\n-- Dump completed on 2026\n");
  let last = Date.now();
  let maxGap = 0;
  const tick = setInterval(() => {
    const n = Date.now();
    maxGap = Math.max(maxGap, n - last);
    last = n;
  }, 20);
  try {
    await createDatabaseBackup({
      put: async () => {},
      token: "t",
      query: async () => [],
      source: { host: "h", port: 1, user: "u", password: "p", database: "d" },
      runner: async () => sql,
      env: {
        ARTYOU_ENV: "beta",
        DB_BACKUP_CONFIRM: "BACKUP_QA_DATABASE_TO_EXTERNAL_BLOB",
        BACKUP_ENCRYPTION_KEY: "ab".repeat(32),
      },
    });
  } finally {
    clearInterval(tick);
  }
  assert.ok(maxGap < 400, "event loop bloccato per " + maxGap + " ms");
});

test("diagnostica: ogni controllo appeso diventa ko con codice e termina in pochi secondi", async () => {
  const t0 = Date.now();
  const steps = [];
  const env = {
    DATABASE_URL: "mysql://u:p@h:3306/d",
    BACKUP_ENCRYPTION_KEY: "ab".repeat(32),
    BLOB_DB_BACKUP_RW_TOKEN: "vercel_blob_rw_abc_x",
    ARTYOU_ENV: "beta",
    DB_BACKUP_CONFIRM: "BACKUP_QA_DATABASE_TO_EXTERNAL_BLOB",
  };
  const mk = (hangs) => ({
    query: (q) => (hangs.query ? never() : Promise.resolve([[{ n: 3 }]])),
    end: hangs.end ? never : async () => {},
    destroy: () => steps.push("destroy"),
  });
  for (const hangs of [{ connect: true }, { query: true }, { end: true }, {}]) {
    const r = await runDiagnostics({
      env,
      checkTimeoutMs: 150,
      runner: () => never(),
      connect: () => (hangs.connect ? never() : Promise.resolve(mk(hangs))),
      listBlobs: never,
      onStep: (c, s) => steps.push(c + ":" + s),
    });
    const by = Object.fromEntries(r.checks.map((c) => [c.check, c]));
    assert.equal(r.ok, false);
    assert.equal(by.blob_list.code, "CHECK_TIMEOUT");
    assert.equal(by.binary_mysqldump.code, "CHECK_TIMEOUT");
    if (hangs.connect || hangs.query) assert.equal(by.database_connect.code, "CHECK_TIMEOUT");
  }
  assert.ok(steps.includes("destroy"));
  assert.ok(steps.includes("blob_list:start") && steps.includes("blob_list:end"));
  assert.ok(Date.now() - t0 < 6000);
});

test("script diagnostica reale: server DB muto + Blob irraggiungibile -> termina < 15 s, fase/codice, nessun segreto", async () => {
  const sockets = [];
  const server = net.createServer((s) => sockets.push(s));
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  try {
    const r = await new Promise((resolve) => {
      const t0 = Date.now();
      const p = spawn(process.execPath, ["scripts/db-backup-qa.mjs"], {
        env: {
          PATH: process.env.PATH,
          MYSQLDUMP_BIN: "/bin/echo",
          DB_BACKUP_DIAGNOSE: "1",
          DB_BACKUP_DIAGNOSE_CHECK_TIMEOUT_MS: "500",
          DATABASE_URL: `mysql://utente_segreto:password_segreta@127.0.0.1:${port}/db_privato`,
          BLOB_DB_BACKUP_RW_TOKEN: "vercel_blob_rw_abc_tokensegreto",
          BACKUP_ENCRYPTION_KEY: "cd".repeat(32),
          ARTYOU_ENV: "beta",
          DB_BACKUP_CONFIRM: "BACKUP_QA_DATABASE_TO_EXTERNAL_BLOB",
        },
      });
      let out = "";
      let err = "";
      p.stdout.on("data", (d) => (out += d));
      p.stderr.on("data", (d) => (err += d));
      const guard = setTimeout(() => p.kill("SIGKILL"), 30000);
      p.on("close", (status) => {
        clearTimeout(guard);
        resolve({ status, out, err, ms: Date.now() - t0 });
      });
    });
    assert.equal(r.status, 1, r.err);
    assert.ok(r.ms < 15000, "durata " + r.ms);
    const report = JSON.parse(r.out.split("\n").find((l) => l.includes('"event":"diagnose"')));
    const by = Object.fromEntries(report.checks.map((c) => [c.check, c]));
    assert.equal(by.database_connect.code, "CHECK_TIMEOUT");
    assert.match(r.out, /"event":"diagnose_step","check":"database_connect","state":"start"/);
    assert.ok(!/segreta|segreto|db_privato|127\.0\.0\.1|cdcdcd/.test(r.out + r.err));
  } finally {
    sockets.forEach((s) => s.destroy());
    server.close();
  }
});
