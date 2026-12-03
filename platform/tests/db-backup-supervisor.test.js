// Riproduce i blocchi che possono lasciare il cron in "running": event loop bloccato, figli/nipoti appesi, pipe ereditate,
// uscita 0 senza risultato, paginazione infinita. Nessun DB, Blob o rete; solo processi locali sintetici.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { superviseWorker, verdict } from "../lib/db-backup-supervisor.js";
import { spawnRunner, applyRetention } from "../lib/db-backup.js";

const entry = fileURLToPath(new URL("../scripts/db-backup-qa.mjs", import.meta.url));
const worker = fileURLToPath(new URL("../scripts/db-backup-worker.mjs", import.meta.url));
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sup = (mode, timeoutMs) => {
  let seen = "";
  return superviseWorker({
    script: worker,
    env: { PATH: process.env.PATH, DB_BACKUP_SELFTEST_MODE: mode },
    timeoutMs,
    graceMs: 0,
    out: { write: (d) => (seen += d) },
    err: { write() {} },
  }).then((r) => ({ r, seen }));
};

test("riproduzione: con event loop bloccato il timer interno NON scatta, il supervisore uccide comunque il worker", async () => {
  // il worker 'spin' imposta un timer a 300 ms che fa exit(3) e poi entra in un ciclo sincrono infinito
  const t0 = Date.now();
  const { r } = await sup("spin", 1000);
  assert.equal(r.timedOut, true, "il worker non si e' fermato da solo (timer interno bloccato)");
  assert.notEqual(r.code, 3);
  assert.ok(Date.now() - t0 < 6000);
  assert.equal(verdict(r).exit, 124);
  assert.equal(verdict(r).line.code, "GLOBAL_TIMEOUT");
  assert.equal(verdict(r).line.by, "supervisor");
});

test("il supervisore termina anche i nipoti che tengono aperte le pipe di stdout/stderr", async () => {
  const { r, seen } = await sup("orphan", 1000);
  const pid = JSON.parse(seen.split("\n").find((l) => l.includes("grandchild"))).grandchild;
  assert.equal(r.timedOut, true);
  await sleep(300);
  assert.equal(alive(pid), false, "il nipote 'sleep 600' e' ancora vivo");
});

test("successo solo con exit 0 e riga ok:true; exit 0 silenzioso e' un fallimento", async () => {
  assert.equal(verdict((await sup("ok", 5000)).r).exit, 0);
  const v = verdict((await sup("silent", 5000)).r);
  assert.equal(v.exit, 1);
  assert.equal(v.line.code, "WORKER_NO_RESULT");
});

test("worker ucciso da un segnale (es. OOM) e' riportato come WORKER_SIGNAL_*", () => {
  const v = verdict({ signal: "SIGKILL", code: null, lastPhase: "dump" });
  assert.equal(v.exit, 1);
  assert.deepEqual(v.line, {
    ok: false,
    phase: "supervisor",
    code: "WORKER_SIGNAL_SIGKILL",
    lastPhase: "dump",
  });
});

test("entrypoint --selftest: breve, deterministico, exit 0 e nessun processo residuo", () => {
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [entry, "--selftest"], {
    encoding: "utf8",
    timeout: 30000,
    env: { PATH: process.env.PATH },
  });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const line = JSON.parse(r.stdout.trim().split("\n").pop());
  assert.equal(line.ok, true);
  assert.equal(line.checks.length, 4);
  assert.ok(Date.now() - t0 < 15000);
});

test("entrypoint reale: worker bloccato oltre il timeout -> exit 124 senza ok:true (timeout del supervisore)", async () => {
  // DB_BACKUP_SELFTEST_MODE riusa il worker bloccato; il watchdog interno non puo' scattare
  const t0 = Date.now();
  const r = await new Promise((resolve) => {
    const p = spawn(process.execPath, [entry], {
      env: { PATH: process.env.PATH, DB_BACKUP_SELFTEST_MODE: "spin", DB_BACKUP_TIMEOUT_MS: "800" },
    });
    let out = "";
    let err = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("exit", (status) => resolve({ status, out, err }));
    setTimeout(() => p.kill("SIGKILL"), 30000).unref();
  });
  assert.equal(r.status, 124, r.out + r.err);
  assert.match(r.err, /"phase":"watchdog","code":"GLOBAL_TIMEOUT","by":"supervisor"/);
  assert.ok(!/"ok":true/.test(r.out));
  assert.ok(Date.now() - t0 < 15000);
});

// ---- spawnRunner ----
test("spawnRunner: client che ignora SIGTERM e supera il limite di output viene ucciso subito", async () => {
  const t0 = Date.now();
  const e = await spawnRunner({
    bin: "sh",
    args: ["-c", 'trap "" TERM; while :; do echo xxxxxxxxxxxxxxxxxxxxxxxxxxxxxx; done'],
    env: {},
    maxBytes: 2000,
    timeoutMs: 20000,
  }).catch((x) => x);
  assert.equal(e.code, "DUMP_TOO_LARGE");
  assert.ok(Date.now() - t0 < 5000);
});

test("spawnRunner: il timeout uccide anche i nipoti e non aspetta pipe tenute aperte", async () => {
  const t0 = Date.now();
  const e = await spawnRunner({
    bin: "sh",
    args: ["-c", "sleep 61 & echo $! ; wait"],
    env: {},
    timeoutMs: 500,
  }).catch((x) => x);
  assert.equal(e.code, "CLIENT_TIMEOUT");
  assert.ok(Date.now() - t0 < 5000);
  await sleep(300);
  const ps = spawnSync("ps", ["-eo", "args"], { encoding: "utf8" }).stdout;
  assert.ok(!/^sleep 61$/m.test(ps), "sleep 61 ancora attivo");
});

test("spawnRunner: uscita normale e codice di errore con errno MySQL senza altro testo", async () => {
  assert.equal((await spawnRunner({ bin: "echo", args: ["ciao"], env: {} })).toString().trim(), "ciao");
  const e = await spawnRunner({
    bin: "sh",
    args: ["-c", "echo 'ERROR 1045 (28000): Access denied for user x@host' >&2; exit 2"],
    env: {},
  }).catch((x) => x);
  assert.equal(e.code, "CLIENT_EXIT_2_MYSQL_1045");
  assert.ok(!/Access denied|host/.test(e.message));
});

// ---- retention ----
test("retention: provider che risponde sempre hasMore con lo stesso cursore -> errore, non loop infinito", async () => {
  let calls = 0;
  const e = await applyRetention({
    list: async () => (calls++, { blobs: [], hasMore: true, cursor: "same" }),
    del: async () => {},
    token: "t",
  }).catch((x) => x);
  assert.equal(e.phase, "retention");
  assert.equal(e.diagCode, "RETENTION_PAGINATION_LOOP");
  assert.equal(calls, 2);
});

test("retention: cursori sempre nuovi si fermano al tetto di pagine", async () => {
  let n = 0;
  const e = await applyRetention({
    list: async () => ({ blobs: [], hasMore: true, cursor: "c" + n++ }),
    del: async () => {},
    token: "t",
  }).catch((x) => x);
  assert.equal(e.diagCode, "RETENTION_PAGINATION_LIMIT");
  assert.equal(n, 100);
});

test("ogni riga JSON del worker esce con un campo message leggibile (Railway mostra le righe senza message come vuote)", async () => {
  const { withMessage } = await import("../lib/db-backup-supervisor.js");
  const o = JSON.parse(withMessage('{"event":"phase","phase":"dump","state":"start"}'));
  assert.equal(o.message, "event=phase phase=dump state=start");
  assert.equal(o.phase, "dump");
  assert.equal(withMessage("testo semplice"), "testo semplice");
  assert.equal(withMessage('{"message":"gia"}'), '{"message":"gia"}');
  const { seen } = await sup("ok", 5000);
  assert.ok(
    seen
      .trim()
      .split("\n")
      .every((l) => JSON.parse(l).message),
    "riga senza message: " + seen,
  );
});

test("spawnRunner: il battito riporta solo contatori di byte e fermate per timeout", async () => {
  const beats = [];
  await assert.rejects(
    spawnRunner({
      bin: process.execPath,
      args: ["-e", "console.log('x'.repeat(100));console.error('e');setInterval(()=>{},1000)"],
      env: {},
      timeoutMs: 1500,
      progressMs: 400,
      onProgress: (p) => beats.push(p),
    }),
    { code: "CLIENT_TIMEOUT" },
  );
  assert.ok(beats.length >= 2);
  assert.deepEqual(Object.keys(beats[0]).sort(), ["ms", "stderrBytes", "stdoutBytes"]);
  assert.ok(beats.at(-1).stdoutBytes >= 100 && beats.at(-1).stderrBytes >= 2);
});
