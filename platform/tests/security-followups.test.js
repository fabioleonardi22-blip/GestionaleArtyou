// Rilievi di sicurezza dell'audit Stripe/Resend: anomalie del webhook, log Resend redatti, diagnostica del cron.
import "./helpers-env-beta.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { recordStripeEvent, recordStripeAnomaly, MAX_ANOMALIES } from "../lib/payments.js";
import { sendEmail } from "../lib/auth.js";
import { runDiagnostics } from "../lib/db-backup-diagnose.js";

const env = { STRIPE_SECRET_KEY: "sk_test_synthetic" };
const paid = (id, sessionId, extra = {}) => ({
  id,
  type: "checkout.session.completed",
  livemode: false,
  data: {
    object: {
      id: sessionId,
      payment_status: "paid",
      currency: "eur",
      amount_total: 7500,
      customer_email: "persona.privata@example.test",
      customer_details: { name: "Mario Rossi", email: "persona.privata@example.test", phone: "+390000000" },
      payment_intent: "pi_x",
      ...extra,
    },
  },
});
const base = () => ({
  checkouts: [{ id: "r", enrollment: "e", amount: 7500, stripeSession: "cs_test_known" }],
  payments: [],
  enrollments: [{ id: "e" }],
});

test("webhook: sessione pagata senza prenotazione lascia un'anomalia idempotente senza dati personali", () => {
  const state = base();
  const seen = [];
  assert.equal(
    recordStripeEvent(state, paid("evt_1", "cs_test_unknown"), env, { onAnomaly: (a) => seen.push(a) }),
    false,
  );
  assert.equal(state.stripeAnomalies.length, 1);
  const a = state.stripeAnomalies[0];
  assert.deepEqual(Object.keys(a).sort(), [
    "amountTotal",
    "createdAt",
    "currency",
    "eventId",
    "eventType",
    "id",
    "reason",
    "sessionId",
    "status",
  ]);
  assert.equal(a.sessionId, "cs_test_unknown");
  assert.equal(a.amountTotal, 7500);
  assert.ok(!/persona|Rossi|390000/.test(JSON.stringify(state.stripeAnomalies)));
  assert.equal(seen.length, 1);
  // replay: nessun duplicato, nessuna nuova notifica
  recordStripeEvent(state, paid("evt_1", "cs_test_unknown"), env, { onAnomaly: (x) => seen.push(x) });
  assert.equal(state.stripeAnomalies.length, 1);
  assert.equal(seen.length, 1);
  // evento diverso: nuova anomalia; il contratto di pagamento non cambia
  assert.equal(recordStripeEvent(state, paid("evt_2", "cs_test_unknown2"), env), false);
  assert.equal(state.stripeAnomalies.length, 2);
  assert.equal(state.payments.length, 0);
  assert.deepEqual(state.webhookEvents ?? [], []);
});

test("webhook: nessuna anomalia per sessioni note, non pagate, scadute o eventi non pertinenti", () => {
  const state = base();
  assert.equal(recordStripeEvent(state, paid("evt_ok", "cs_test_known"), env), true);
  assert.equal(state.stripeAnomalies, undefined);
  recordStripeEvent(state, paid("evt_unpaid", "cs_test_x", { payment_status: "unpaid" }), env);
  recordStripeEvent(state, { ...paid("evt_exp", "cs_test_y"), type: "checkout.session.expired" }, env);
  recordStripeEvent(
    state,
    { id: "evt_o", type: "charge.refunded", livemode: false, data: { object: {} } },
    env,
  );
  assert.equal(state.stripeAnomalies, undefined);
});

test("anomalie: identificativi anomali scartati e numero limitato", () => {
  const state = {};
  const a = recordStripeAnomaly(
    state,
    { id: "evt", type: "t", data: { object: { id: "x<script>", currency: "EUR ", amount_total: "75" } } },
    "r",
  );
  assert.equal(a.sessionId, null);
  assert.equal(a.currency, null);
  assert.equal(a.amountTotal, null);
  for (let i = 0; i < MAX_ANOMALIES + 20; i++)
    recordStripeAnomaly(state, { id: "e" + i, type: "t", data: { object: {} } }, "r");
  assert.equal(state.stripeAnomalies.length, MAX_ANOMALIES);
});

// ---- Resend ----
async function failingSend(status, body, id) {
  const saved = { fetch: globalThis.fetch, err: console.error, env: { ...process.env } };
  const logs = [];
  console.error = (...a) =>
    logs.push(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" "));
  globalThis.fetch = async () =>
    new Response(typeof body === "string" ? body : JSON.stringify(body), { status: status });
  Object.assign(process.env, {
    RESEND_API_KEY: "re_synthetic_secret",
    EMAIL_FROM: "Artyou <noreply@example.test>",
    EMAIL_DELIVERY_ENABLED: "true",
  });
  try {
    const error = await sendEmail({
      to: "destinatario.privato@example.test",
      subject: "Oggetto riservato",
      text: "Corpo riservato",
      id,
    }).catch((e) => e);
    return { error, logs: logs.join("\n") };
  } finally {
    globalThis.fetch = saved.fetch;
    console.error = saved.err;
    for (const k of ["RESEND_API_KEY", "EMAIL_FROM", "EMAIL_DELIVERY_ENABLED"])
      if (saved.env[k] === undefined) delete process.env[k];
      else process.env[k] = saved.env[k];
  }
}

test("Resend: il log non contiene corpo del provider, destinatario, oggetto o chiave; resta stato, codice e riferimento", async () => {
  const body = {
    statusCode: 422,
    name: "validation_error",
    message: "The to address destinatario.privato@example.test is invalid for Mario Rossi",
  };
  const { error, logs } = await failingSend(422, body, "draft-123");
  assert.equal(error.providerStatus, 422);
  assert.equal(error.providerCode, "validation_error");
  assert.ok(
    !/destinatario\.privato|Rossi|invalid for|Oggetto riservato|Corpo riservato|re_synthetic|noreply/.test(
      logs + error.message,
    ),
    logs,
  );
  assert.match(logs, /422/);
  assert.match(logs, /validation_error/);
  assert.match(logs, /draft-123/);
});

test("Resend: codice non conforme, corpo non JSON e 5xx producono log redatti", async () => {
  let r = await failingSend(500, { name: "Contiene Spazi e dati@example.test", message: "x" });
  assert.equal(r.error.providerCode, "unknown");
  assert.ok(!r.logs.includes("dati@example.test"));
  r = await failingSend(502, "<html>destinatario.privato@example.test</html>", "bad id with spaces");
  assert.equal(r.error.providerCode, "unparsed");
  assert.equal(r.error.providerStatus, 502);
  assert.ok(!/destinatario\.privato|html|bad id/.test(r.logs));
  r = await failingSend(401, { name: "missing_api_key" });
  assert.match(r.logs, /credenziali/);
});

// ---- diagnostica cron ----
const goodEnv = {
  DATABASE_URL: "mysql://utente_segreto:password_segreta@host-privato.internal:3306/db_privato",
  BACKUP_ENCRYPTION_KEY: "ab".repeat(32),
  BLOB_DB_BACKUP_RW_TOKEN: "vercel_blob_rw_storeid123_tokensegreto",
  ARTYOU_ENV: "beta",
  DB_BACKUP_CONFIRM: "BACKUP_QA_DATABASE_TO_EXTERNAL_BLOB",
};
const okRunner = async ({ bin }) => Buffer.from(bin + "  Ver 8.4.13 for Linux on x86_64");
const okConnect = async () => ({
  query: async (sql) => (/COUNT/.test(sql) ? [[{ n: 3 }]] : [[{ 1: 1 }]]),
  end: async () => {},
});
const okBlobs = async () => ({ blobs: [] });

test("diagnostica cron: tutto a posto, nessun segreto nel report", async () => {
  const r = await runDiagnostics({
    env: goodEnv,
    runner: okRunner,
    connect: okConnect,
    listBlobs: okBlobs,
    nodeVersion: "v22.1.0",
  });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok(r.checks.length >= 10);
  assert.ok(!/segret|privat|storeid|abab/.test(JSON.stringify(r)));
});

test("diagnostica cron: ogni guasto e' un controllo ko con codice, mai un successo fittizio", async () => {
  const bad = { ...goodEnv, BACKUP_ENCRYPTION_KEY: "corta", ARTYOU_ENV: "production" };
  delete bad.BLOB_DB_BACKUP_RW_TOKEN;
  const r = await runDiagnostics({
    env: bad,
    runner: async () => {
      throw Object.assign(new Error("host-privato"), { code: "BINARY_NOT_FOUND" });
    },
    connect: async () => {
      throw Object.assign(new Error("access denied for utente_segreto@host-privato"), {
        code: "ER_ACCESS_DENIED_ERROR",
      });
    },
    listBlobs: okBlobs,
    nodeVersion: "v18.0.0",
  });
  assert.equal(r.ok, false);
  const by = Object.fromEntries(r.checks.map((c) => [c.check, c]));
  assert.equal(by.node.code, "NODE_TOO_OLD");
  assert.deepEqual(by.env_presence.missing, ["BLOB_DB_BACKUP_RW_TOKEN"]);
  assert.equal(by.env_confirmation.code, "CONFIRMATION_VALUE_MISMATCH");
  assert.equal(by.encryption_key_format.code, "KEY_NOT_64_HEX");
  assert.equal(by.binary_mysqldump.code, "BINARY_NOT_FOUND");
  assert.equal(by.database_connect.code, "ER_ACCESS_DENIED_ERROR");
  assert.equal(by.blob_list.code, "MISSING_ENV");
  assert.ok(!/segret|privat/.test(JSON.stringify(r)));
});

test("script cron: riga boot, esito non zero e nessun segreto in output (processo reale, nessuna rete)", () => {
  const run = (extra) =>
    spawnSync(process.execPath, ["scripts/db-backup-qa.mjs"], {
      encoding: "utf8",
      timeout: 60000,
      env: { PATH: process.env.PATH, MYSQLDUMP_BIN: "mysqldump-assente", ...extra },
    });
  const secrets = {
    DATABASE_URL: "mysql://utente_segreto:password_segreta@127.0.0.1:1/db_privato",
    BLOB_DB_BACKUP_RW_TOKEN: "vercel_blob_rw_abc_tokensegreto",
    BACKUP_ENCRYPTION_KEY: "cd".repeat(32),
    ARTYOU_ENV: "beta",
    DB_BACKUP_CONFIRM: "BACKUP_QA_DATABASE_TO_EXTERNAL_BLOB",
  };
  let r = run({});
  assert.equal(r.status, 1);
  assert.match(r.stdout.split("\n")[0], /"event":"boot"/);
  assert.match(r.stderr, /"phase":"config","code":"MISSING_ENV_5"/);
  r = run(secrets);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /"phase":"preflight","code":"BINARY_NOT_FOUND"/);
  r = run({ ...secrets, DB_BACKUP_DIAGNOSE: "1" });
  assert.equal(r.status, 1);
  const report = JSON.parse(r.stdout.split("\n").find((l) => l.includes('"event":"diagnose"')));
  assert.equal(report.ok, false);
  const by = Object.fromEntries(report.checks.map((c) => [c.check, c]));
  assert.equal(by.database_connect.code, "ECONNREFUSED");
  assert.equal(by.env_presence.ok, true);
  for (const out of [r.stdout, r.stderr])
    assert.ok(!/segreta|segreto|db_privato|127\.0\.0\.1|cdcdcd/.test(out), out);
});

// ---- cron: il comando deve sempre terminare ----
import net from "node:net";
import { spawnRunner, phase, createDatabaseBackup, PhaseError, timeoutFor } from "../lib/db-backup.js";

test("spawnRunner: un client appeso viene ucciso con codice CLIENT_TIMEOUT", async () => {
  const t0 = Date.now();
  const e = await spawnRunner({ bin: "sleep", args: ["30"], env: {}, timeoutMs: 300 }).catch((x) => x);
  assert.equal(e.code, "CLIENT_TIMEOUT");
  assert.ok(Date.now() - t0 < 5000);
});

test("phase: una fase che non risponde fallisce con PHASE_TIMEOUT e fase corretta", async () => {
  const e = await phase("upload", () => new Promise(() => {}), 200).catch((x) => x);
  assert.ok(e instanceof PhaseError);
  assert.equal(e.phase, "upload");
  assert.equal(e.diagCode, "PHASE_TIMEOUT");
  assert.equal(await phase("x", async () => 7, 200), 7);
  assert.equal(timeoutFor("upload", { DB_BACKUP_TIMEOUT_UPLOAD_MS: "1234" }), 1234);
  assert.equal(timeoutFor("upload", { DB_BACKUP_TIMEOUT_UPLOAD_MS: "-1" }), 600000);
});

test("createDatabaseBackup: upload bloccato -> errore di fase upload, nessun successo", async () => {
  const sql = Buffer.from("CREATE TABLE t (id int);\n-- Dump completed on 2026\n");
  const e = await createDatabaseBackup({
    put: () => new Promise(() => {}),
    token: "t",
    query: async (q) => (/TABLE_NAME/.test(q) ? [] : []),
    source: { host: "h", port: 1, user: "u", password: "p", database: "d" },
    runner: async () => sql,
    env: {
      ARTYOU_ENV: "beta",
      DB_BACKUP_CONFIRM: "BACKUP_QA_DATABASE_TO_EXTERNAL_BLOB",
      BACKUP_ENCRYPTION_KEY: "ab".repeat(32),
      DB_BACKUP_TIMEOUT_UPLOAD_MS: "300",
    },
  }).catch((x) => x);
  assert.equal(e.phase, "upload");
  assert.equal(e.diagCode, "PHASE_TIMEOUT");
});

async function blackhole() {
  const sockets = [];
  const server = net.createServer((s) => sockets.push(s)); // accetta e non risponde mai
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return {
    port: server.address().port,
    close: () => {
      sockets.forEach((s) => s.destroy());
      server.close();
    },
  };
}
const runScript = (env) =>
  new Promise((resolve) => {
    const t0 = Date.now();
    const p = spawn(process.execPath, ["scripts/db-backup-qa.mjs"], {
      env: { PATH: process.env.PATH, MYSQLDUMP_BIN: "/bin/echo", ...env },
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
import { spawn } from "node:child_process";
const cronEnv = (port) => ({
  DATABASE_URL: `mysql://utente_segreto:password_segreta@127.0.0.1:${port}/db_privato`,
  BLOB_DB_BACKUP_RW_TOKEN: "vercel_blob_rw_abc_tokensegreto",
  BACKUP_ENCRYPTION_KEY: "cd".repeat(32),
  ARTYOU_ENV: "beta",
  DB_BACKUP_CONFIRM: "BACKUP_QA_DATABASE_TO_EXTERNAL_BLOB",
});

test("script cron: server DB che non risponde -> termina con errore di fase connect entro il timeout", async () => {
  const hole = await blackhole();
  try {
    const r = await runScript({ ...cronEnv(hole.port), DB_BACKUP_CONNECT_TIMEOUT_MS: "800" });
    assert.equal(r.status, 1, r.err);
    assert.match(r.err, /"phase":"connect"/);
    assert.ok(r.ms < 15000);
    assert.match(r.out, /"event":"phase","phase":"connect","state":"start"/);
    assert.ok(!/"ok":true/.test(r.out));
    assert.ok(!/segret|db_privato|127\.0\.0\.1/.test(r.out + r.err));
  } finally {
    hole.close();
  }
});

test("script cron: watchdog globale termina il processo con codice 124 e ultima fase, senza successo", async () => {
  const hole = await blackhole();
  try {
    const r = await runScript({
      ...cronEnv(hole.port),
      DB_BACKUP_TIMEOUT_MS: "1200",
      DB_BACKUP_CONNECT_TIMEOUT_MS: "60000",
      DB_BACKUP_TIMEOUT_CONNECT_MS: "60000",
    });
    assert.equal(r.status, 124, r.err);
    assert.match(r.err, /"phase":"watchdog","code":"GLOBAL_TIMEOUT","lastPhase":"connect"/);
    assert.ok(!/"ok":true/.test(r.out));
    assert.ok(!/segret|db_privato/.test(r.out + r.err));
  } finally {
    hole.close();
  }
});
