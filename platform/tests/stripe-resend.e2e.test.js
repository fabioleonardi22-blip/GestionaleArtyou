// E2E con provider simulati: checkout Stripe (mock locale + SDK reale) e invio email Resend (sink su fetch).
// Nessuna rete esterna, nessun addebito, nessuna email. Le chiavi sono valori sintetici.
import "./helpers-env-beta.js";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import Stripe from "stripe";
import { startMockStripe } from "./helpers-mock-stripe.js";
import {
  stripe,
  reserveEnrollmentCheckout,
  finishEnrollmentCheckout,
  recordStripeEvent,
} from "../lib/payments.js";
import { sendEmail } from "../lib/auth.js";

const KEY = "sk_test_synthetic_not_real";
const WHSEC = "whsec_synthetic_not_real";
const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
const sample = () => ({
  users: [{ id: "member", ruolo: "Membro" }],
  courses: [{ id: "c", nome: "Corso Sintetico", mensile: 75 }],
  enrollments: [
    {
      id: "e",
      utente: "member",
      corso: "c",
      piano: "Mensile",
      sospesa: false,
      scadenze: [{ data: "2000-01-01", importo: 75 }],
    },
  ],
  payments: [],
  checkouts: [],
});
let mock;
const env = () => ({ STRIPE_SECRET_KEY: KEY, STRIPE_API_BASE_URL: mock.url });
before(async () => (mock = await startMockStripe()));
after(async () => mock.close());

const signed = (event) => {
  const payload = JSON.stringify(event);
  const header = new Stripe(KEY).webhooks.generateTestHeaderString({ payload, secret: WHSEC });
  return { payload, header };
};
const verify = ({ payload, header }) => new Stripe(KEY).webhooks.constructEvent(payload, header, WHSEC);
const completed = (session, id = "evt_test_1", livemode = false) => ({
  id,
  object: "event",
  type: "checkout.session.completed",
  livemode,
  data: { object: { ...session, payment_status: "paid", payment_intent: "pi_test_mock" } },
});

// Replica del percorso di server.js /api/checkout: prenota, crea la sessione, chiude la prenotazione.
async function checkout(state, client) {
  const claimed = reserveEnrollmentCheckout(state, { id: "member" }, { iscrizione: "e" });
  if (claimed.reused) return { reused: true, url: claimed.url };
  const { reservation, name } = claimed;
  const session = await client.checkout.sessions.create(
    {
      mode: "payment",
      line_items: [
        {
          price_data: { currency: "eur", unit_amount: reservation.amount, product_data: { name } },
          quantity: 1,
        },
      ],
      success_url: "https://app.example.test/?payment=complete",
      cancel_url: "https://app.example.test/?payment=cancelled",
      client_reference_id: reservation.enrollment,
      metadata: { enrollment: reservation.enrollment },
    },
    { idempotencyKey: reservation.id },
  );
  return { session, reservation, ...finishEnrollmentCheckout(state, reservation.id, session) };
}

test("stripe() rifiuta chiavi live e endpoint non loopback; la chiave non lascia mai la macchina", () => {
  assert.throws(
    () => stripe({ STRIPE_SECRET_KEY: "sk_live_x" }),
    (e) => e.status === 503,
  );
  assert.throws(
    () => stripe({ STRIPE_SECRET_KEY: KEY, STRIPE_API_BASE_URL: "https://evil.example/" }),
    (e) => e.status === 503,
  );
  assert.throws(
    () => stripe({ STRIPE_SECRET_KEY: KEY, STRIPE_API_BASE_URL: "http://example.com:80" }),
    (e) => e.status === 503,
  );
  assert.throws(
    () => stripe({ STRIPE_SECRET_KEY: KEY, STRIPE_API_BASE_URL: "non un url" }),
    (e) => e.status === 503,
  );
  assert.ok(stripe({ STRIPE_SECRET_KEY: KEY, STRIPE_API_BASE_URL: "http://127.0.0.1:1" }));
});

test("checkout Stripe test: importo dal server, sessione riutilizzata, pagamento registrato una sola volta dal webhook firmato", async () => {
  mock.requests.length = 0;
  const state = sample();
  const client = stripe(env());
  const first = await checkout(state, client);
  assert.match(first.url, /^https:\/\/checkout\.stripe\.test\//);
  const req = mock.requests[0];
  assert.equal(req.path, "/v1/checkout/sessions");
  assert.equal(req.auth, "Bearer " + KEY);
  assert.equal(req.idem, first.reservation.id);
  assert.equal(req.form.mode, "payment");
  assert.equal(req.form["line_items[0][price_data][unit_amount]"], "7500");
  assert.equal(req.form["line_items[0][price_data][currency]"], "eur");
  assert.equal(req.form.client_reference_id, "e");
  assert.equal(req.form["metadata[enrollment]"], "e");
  // seconda richiesta con checkout aperto: nessuna nuova sessione
  assert.equal((await checkout(state, client)).reused, true);
  assert.equal(mock.requests.length, 1);

  // webhook: firma reale verificata dall'SDK, poi registrazione
  const event = verify(signed(completed(first.session)));
  assert.equal(recordStripeEvent(state, event, { STRIPE_SECRET_KEY: KEY }), true);
  assert.equal(state.payments.length, 1);
  assert.equal(state.payments[0].importo, 75);
  assert.equal(state.payments[0].stripeSession, first.session.id);
  // replay dello stesso evento e secondo evento sulla stessa sessione: nessun doppio incasso
  assert.equal(recordStripeEvent(state, event, { STRIPE_SECRET_KEY: KEY }), false);
  assert.equal(
    recordStripeEvent(state, verify(signed(completed(first.session, "evt_test_2"))), {
      STRIPE_SECRET_KEY: KEY,
    }),
    false,
  );
  assert.equal(state.payments.length, 1);
});

test("webhook: firma errata, payload alterato, timestamp vecchio, importo diverso ed evento live sono rifiutati", async () => {
  const state = sample();
  const first = await checkout(state, stripe(env()));
  const ok = signed(completed(first.session));
  assert.throws(
    () => new Stripe(KEY).webhooks.constructEvent(ok.payload, ok.header, "whsec_altro"),
    /signature/i,
  );
  assert.throws(
    () => new Stripe(KEY).webhooks.constructEvent(ok.payload + " ", ok.header, WHSEC),
    /signature/i,
  );
  assert.throws(
    () => new Stripe(KEY).webhooks.constructEvent(ok.payload, "t=1,v1=00", WHSEC),
    /signature|timestamp/i,
  );
  const old = new Stripe(KEY).webhooks.generateTestHeaderString({
    payload: ok.payload,
    secret: WHSEC,
    timestamp: Math.floor(Date.now() / 1000) - 3600,
  });
  assert.throws(
    () => new Stripe(KEY).webhooks.constructEvent(ok.payload, old, WHSEC),
    /tolerance|timestamp/i,
  );
  const wrongAmount = completed({ ...first.session, amount_total: 100 });
  assert.throws(
    () => recordStripeEvent(state, verify(signed(wrongAmount)), { STRIPE_SECRET_KEY: KEY }),
    (e) => e.status === 400,
  );
  const live = completed(first.session, "evt_live", true);
  assert.throws(
    () => recordStripeEvent(state, verify(signed(live)), { STRIPE_SECRET_KEY: KEY }),
    (e) => e.status === 400,
  );
  assert.equal(state.payments.length, 0);
});

test("sessione scaduta chiude il checkout senza registrare pagamenti; evento non pertinente ignorato", async () => {
  const state = sample();
  const first = await checkout(state, stripe(env()));
  const unrelated = { id: "evt_x", type: "charge.refunded", livemode: false, data: { object: {} } };
  assert.equal(recordStripeEvent(state, verify(signed(unrelated)), { STRIPE_SECRET_KEY: KEY }), false);
  const expired = {
    id: "evt_exp",
    type: "checkout.session.expired",
    livemode: false,
    data: { object: first.session },
  };
  assert.equal(recordStripeEvent(state, verify(signed(expired)), { STRIPE_SECRET_KEY: KEY }), false);
  assert.equal(state.checkouts[0].closed, true);
  assert.equal(state.payments.length, 0);
});

test("errore Stripe 500: la creazione fallisce e il retry riusa la stessa chiave di idempotenza", async () => {
  mock.requests.length = 0;
  const state = sample();
  const client = stripe({ ...env() });
  mock.failNext(10); // l'SDK ritenta da solo (fino a 2 volte) con la stessa chiave di idempotenza
  await assert.rejects(checkout(state, client));
  const reservation = state.checkouts[0];
  assert.equal(reservation.creating, true);
  mock.failNext(0);
  const retry = await checkout(state, client);
  assert.equal(retry.session.id.startsWith("cs_test_mock_"), true);
  assert.ok(mock.requests.length >= 3, "tentativi automatici dell'SDK");
  const keys = new Set(mock.requests.map((r) => r.idem));
  assert.equal(keys.size, 1);
  assert.equal(state.checkouts.length, 1);
});

// ---- Resend: sink su fetch ----
function withSink(handler, fn) {
  const saved = { fetch: globalThis.fetch, err: console.error, env: { ...process.env } };
  const calls = [];
  const logs = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return handler(calls.length);
  };
  console.error = (...a) => logs.push(a.join(" "));
  Object.assign(process.env, {
    RESEND_API_KEY: "re_synthetic_secret_value",
    EMAIL_FROM: "Artyou <noreply@example.test>",
    EMAIL_DELIVERY_ENABLED: "true",
  });
  return fn(calls, logs).finally(() => {
    globalThis.fetch = saved.fetch;
    console.error = saved.err;
    for (const k of ["RESEND_API_KEY", "EMAIL_FROM", "EMAIL_DELIVERY_ENABLED"])
      if (saved.env[k] === undefined) delete process.env[k];
      else process.env[k] = saved.env[k];
  });
}
const json = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

test("Resend sink: payload, intestazioni e idempotenza dell'invio", () =>
  withSink(
    () => json(200, { id: "em_sink_1" }),
    async (calls) => {
      const r = await sendEmail({
        to: "dest@example.test",
        subject: "Oggetto",
        text: "Corpo",
        id: "draft-1",
      });
      assert.deepEqual(r, { id: "em_sink_1" });
      assert.equal(calls.length, 1);
      assert.equal(calls[0].url, "https://api.resend.com/emails");
      assert.equal(calls[0].init.method, "POST");
      assert.equal(calls[0].init.headers.Authorization, "Bearer re_synthetic_secret_value");
      assert.equal(calls[0].init.headers["Idempotency-Key"], "draft-1");
      assert.deepEqual(JSON.parse(calls[0].init.body), {
        from: "Artyou <noreply@example.test>",
        to: ["dest@example.test"],
        subject: "Oggetto",
        text: "Corpo",
      });
    },
  ));

test("Resend sink: 4xx definitivo, 5xx incerto, risposta senza id; la chiave non compare negli errori né nei log", () =>
  withSink(
    (n) =>
      n === 1
        ? json(422, { message: "dominio non verificato" })
        : n === 2
          ? json(503, { message: "down" })
          : json(200, {}),
    async (calls, logs) => {
      const a = await sendEmail({ to: "d@example.test", subject: "s", text: "t" }).catch((e) => e);
      assert.equal(a.providerStatus, 422);
      const b = await sendEmail({ to: "d@example.test", subject: "s", text: "t" }).catch((e) => e);
      assert.equal(b.providerStatus, 503);
      const c = await sendEmail({ to: "d@example.test", subject: "s", text: "t" }).catch((e) => e);
      assert.match(c.message, /non verificabile/);
      assert.equal(c.notAttempted, undefined);
      for (const text of [a.message, b.message, c.message, ...logs])
        assert.ok(!text.includes("re_synthetic_secret_value"));
      assert.equal(calls.length, 3);
    },
  ));

test("Resend sink: invio sospeso o non configurato non chiama mai il provider", () =>
  withSink(
    () => json(200, { id: "x" }),
    async (calls) => {
      delete process.env.RESEND_API_KEY;
      await assert.rejects(
        sendEmail({ to: "d@example.test", subject: "s", text: "t" }),
        (e) => e.notAttempted === true,
      );
      process.env.RESEND_API_KEY = "re_synthetic_secret_value";
      process.env.EMAIL_DELIVERY_ENABLED = "false";
      await assert.rejects(
        sendEmail({ to: "d@example.test", subject: "s", text: "t" }),
        (e) => e.notAttempted === true,
      );
      assert.equal(calls.length, 0);
    },
  ));

test("Resend sink: errore di rete e timeout sono esiti incerti, non 'non tentato'", () =>
  withSink(
    () => {
      throw Object.assign(new Error("ECONNRESET"), { code: "ECONNRESET" });
    },
    async () => {
      const e = await sendEmail({ to: "d@example.test", subject: "s", text: "t" }).catch((x) => x);
      assert.equal(e.notAttempted, undefined);
      assert.equal(e.providerStatus, undefined);
    },
  ));
