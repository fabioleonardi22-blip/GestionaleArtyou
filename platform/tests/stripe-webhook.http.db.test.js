// E2E HTTP del webhook Stripe: server.js reale + MySQL 8.4 EFFIMERO e sintetico (docker), eventi firmati localmente.
// Si esegue solo con E2E_DOCKER=1 (npm run test:e2e-payments). Nessuna rete esterna, nessun dato reale.
import "./helpers-env-beta.js";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import mysql from "mysql2/promise";
import Stripe from "stripe";

const skip = process.env.E2E_DOCKER === "1" ? false : "E2E_DOCKER=1 non impostata";
const KEY = "sk_test_synthetic_not_real";
const WHSEC = "whsec_synthetic_not_real";
const name = "artyou-e2e-webhook-" + process.pid;
let base, server, store, conn;
const sh = (...a) => {
  const r = spawnSync("docker", a, { encoding: "utf8" });
  if (r.status) throw new Error("docker: " + r.stderr.slice(0, 200));
  return r.stdout.trim();
};
const post = (body, header) =>
  fetch(base + "/api/stripe-webhook", {
    method: "POST",
    headers: { "content-type": "application/json", ...(header ? { "stripe-signature": header } : {}) },
    body,
  });
const sign = (payload, secret = WHSEC) =>
  new Stripe(KEY).webhooks.generateTestHeaderString({ payload, secret });
const event = (id, sessionId, extra = {}) => ({
  id,
  object: "event",
  type: "checkout.session.completed",
  livemode: false,
  data: {
    object: {
      id: sessionId,
      payment_status: "paid",
      currency: "eur",
      amount_total: 7500,
      payment_intent: "pi_test_mock",
      ...extra,
    },
  },
});

before(async () => {
  if (skip) return;
  const pw = randomBytes(10).toString("hex");
  sh(
    "run",
    "-d",
    "--rm",
    "--name",
    name,
    "-e",
    "MYSQL_ROOT_PASSWORD=" + pw,
    "-e",
    "MYSQL_DATABASE=synthetic",
    "-p",
    "127.0.0.1::3306",
    "mysql:8.4",
  );
  const port = Number(sh("port", name, "3306/tcp").split("\n")[0].split(":").pop());
  for (let i = 0; ; i++) {
    try {
      conn = await mysql.createConnection({
        host: "127.0.0.1",
        port,
        user: "root",
        password: pw,
        database: "synthetic",
      });
      break;
    } catch (e) {
      if (i > 60) throw e;
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  Object.assign(process.env, {
    DATABASE_URL: `mysql://root:${pw}@127.0.0.1:${port}/synthetic`,
    STRIPE_SECRET_KEY: KEY,
    STRIPE_WEBHOOK_SECRET: WHSEC,
    APP_ORIGIN: "https://app.example.test",
  });
  delete process.env.BACKUP_ENCRYPTION_KEY;
  delete process.env.PORT; // server.js apre da solo la porta se PORT e' impostata
  store = await import("../lib/store.js");
  const { REMINDER_DDL } = await import("../lib/payment-reminder-tables.js");
  await conn.query(
    "CREATE TABLE ag_state (id INT PRIMARY KEY, revision BIGINT NOT NULL, payload JSON NOT NULL)",
  );
  await conn.query(
    "CREATE TABLE ag_backups (id VARCHAR(36) PRIMARY KEY, revision BIGINT NOT NULL, payload JSON NOT NULL, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)",
  );
  const seed = {
    ...store.emptyState(),
    users: [{ id: "member", ruolo: "Membro", nome: "Socio Sintetico", email: "socio@example.test" }],
    courses: [{ id: "c", nome: "Corso Sintetico", mensile: 75 }],
    enrollments: [{ id: "e", utente: "member", corso: "c", piano: "Mensile", sospesa: false }],
    payments: [],
    checkouts: [
      {
        id: "r1",
        enrollment: "e",
        amount: 7500,
        paid: false,
        stripeSession: "cs_test_mock_1",
        url: "https://checkout.stripe.test/1",
      },
    ],
  };
  await conn.query("INSERT INTO ag_state(id,revision,payload) VALUES(1,0,?)", [JSON.stringify(seed)]);
  for (const sql of REMINDER_DDL) await conn.query(sql);
  const { default: app } = await import("../server.js");
  server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  base = "http://127.0.0.1:" + server.address().port;
});
after(async () => {
  server?.close();
  await conn?.end().catch(() => {});
  await store
    ?.db()
    .end()
    .catch(() => {});
  if (!skip) spawnSync("docker", ["rm", "-f", name]);
});
const payments = async () => (await store.readState()).state.payments;

test(
  "webhook senza firma, con firma errata o con payload alterato: 400 e nessun pagamento",
  { skip },
  async () => {
    const payload = JSON.stringify(event("evt_1", "cs_test_mock_1"));
    assert.equal((await post(payload)).status, 400);
    assert.equal((await post(payload, sign(payload, "whsec_altro"))).status, 400);
    assert.equal((await post(payload + " ", sign(payload))).status, 400);
    assert.equal((await payments()).length, 0);
  },
);

test("evento live su chiave di test e importo diverso: rifiutati, nessun pagamento", { skip }, async () => {
  const live = JSON.stringify({ ...event("evt_live", "cs_test_mock_1"), livemode: true });
  assert.equal((await post(live, sign(live))).status, 400);
  const low = JSON.stringify(event("evt_low", "cs_test_mock_1", { amount_total: 100 }));
  assert.equal((await post(low, sign(low))).status, 400);
  assert.equal((await payments()).length, 0);
});

test(
  "evento firmato valido: pagamento registrato; replay e secondo evento non lo duplicano",
  { skip },
  async () => {
    const payload = JSON.stringify(event("evt_ok", "cs_test_mock_1"));
    const res = await post(payload, sign(payload));
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { received: true });
    let list = await payments();
    assert.equal(list.length, 1);
    assert.equal(list[0].importo, 75);
    assert.equal(list[0].iscrizione, "e");
    assert.equal(list[0].metodo, "Stripe test");
    assert.equal((await post(payload, sign(payload))).status, 200);
    const second = JSON.stringify(event("evt_ok_2", "cs_test_mock_1"));
    assert.equal((await post(second, sign(second))).status, 200);
    list = await payments();
    assert.equal(list.length, 1);
    assert.equal((await store.readState()).state.checkouts[0].paid, true);
  },
);

test(
  "sessione pagata sconosciuta: 200, anomalia registrata una sola volta, log interno senza dati personali",
  { skip },
  async () => {
    const logs = [];
    const saved = console.error;
    console.error = (...a) =>
      logs.push(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" "));
    try {
      const payload = JSON.stringify(
        event("evt_unknown", "cs_test_other", {
          customer_email: "privata@example.test",
          customer_details: { name: "Mario Rossi" },
        }),
      );
      for (let i = 0; i < 2; i++) {
        const res = await post(payload, sign(payload));
        assert.equal(res.status, 200);
        assert.deepEqual(await res.json(), { received: true });
      }
    } finally {
      console.error = saved;
    }
    assert.equal((await payments()).length, 1);
    const { state } = await store.readState();
    assert.equal(state.stripeAnomalies.length, 1);
    assert.equal(state.stripeAnomalies[0].sessionId, "cs_test_other");
    assert.ok(!/privata|Rossi/.test(JSON.stringify(state.stripeAnomalies)));
    const alerts = logs.filter((l) => l.includes("ANOMALY"));
    assert.equal(alerts.length, 1);
    assert.match(alerts[0], /cs_test_other/);
    assert.ok(!/privata|Rossi/.test(logs.join("\n")));
  },
);

test("senza STRIPE_WEBHOOK_SECRET il webhook risponde 503 e non registra nulla", { skip }, async () => {
  const saved = process.env.STRIPE_WEBHOOK_SECRET;
  delete process.env.STRIPE_WEBHOOK_SECRET;
  try {
    const payload = JSON.stringify(event("evt_nosecret", "cs_test_mock_1"));
    assert.equal((await post(payload, sign(payload))).status, 503);
  } finally {
    process.env.STRIPE_WEBHOOK_SECRET = saved;
  }
  assert.equal((await payments()).length, 1);
});
