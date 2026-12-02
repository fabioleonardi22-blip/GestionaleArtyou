import { test } from "node:test";
import assert from "node:assert/strict";
import {
  checkoutSpec,
  reserveEnrollmentCheckout,
  finishEnrollmentCheckout,
  recordStripeEvent,
} from "../lib/payments.js";
const sample = () => ({
  courses: [{ id: "c", nome: "Corso", mensile: 75 }],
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
  checkouts: [{ stripeSession: "session", enrollment: "e", amount: 7500 }],
});
test("Checkout amount is taken from server; foreign enrollment denied", () => {
  const s = sample();
  assert.equal(checkoutSpec(s, { id: "member" }, { iscrizione: "e", amount: 1 }).amount, 7500);
  assert.throws(() => checkoutSpec(s, { id: "intruder" }, { iscrizione: "e" }));
});
test("Checkout charges the residual rather than the full price after a partial payment", () => {
  const s = sample();
  s.payments = [{ iscrizione: "e", importo: 35, data: "2000-01-01" }];
  assert.equal(checkoutSpec(s, { id: "member" }, { iscrizione: "e", amount: 1 }).amount, 4000);
  // Una copia InfinityMundi dello stesso pagamento non riduce il residuo del gestionale.
  s.payments.push({ id: "im-pay-x", iscrizione: "e", importo: 40, data: "2000-01-01", fonte: "InfinityMundi · mirror" });
  assert.equal(checkoutSpec(s, { id: "member" }, { iscrizione: "e", amount: 1 }).amount, 4000);
});
test("Stripe webhook is idempotent and requires paid matching amount", () => {
  const s = sample();
  const event = {
    id: "evt",
    type: "checkout.session.completed",
    data: {
      object: {
        id: "session",
        payment_status: "paid",
        currency: "eur",
        amount_total: 7500,
        payment_intent: "pi_test",
      },
    },
  };
  assert.equal(recordStripeEvent(s, event), true);
  assert.equal(recordStripeEvent(s, event), false);
  assert.equal(s.payments.length, 1);
  assert.throws(() =>
    recordStripeEvent(sample(), { ...event, data: { object: { ...event.data.object, amount_total: 1 } } }),
  );
});
test("Stripe Sandbox test checkout is recorded with an explicit test marker", () => {
  const s = sample();
  s.checkouts = [{ id: "test-reservation", enrollment: "e", amount: 7500, creating: true, paid: false, testOnly: true }];
  const event = {
    id: "evt_test_only",
    type: "checkout.session.completed",
    data: {
      object: {
        id: "cs_test_only",
        client_reference_id: "e",
        metadata: { enrollment: "e", testOnly: "true" },
        payment_status: "paid",
        currency: "eur",
        amount_total: 7500,
        payment_intent: "pi_test_only",
      },
    },
  };
  assert.equal(recordStripeEvent(s, event), true);
  assert.equal(s.payments.length, 1);
  assert.equal(s.payments[0].testOnly, true);
  assert.equal(s.payments[0].fonte, "Collaudo Stripe Sandbox");
});
test("A different webhook event for the same paid session cannot double the payment", () => {
  const s = sample();
  const event = {
    id: "one",
    type: "checkout.session.completed",
    data: { object: { id: "session", payment_status: "paid", currency: "eur", amount_total: 7500 } },
  };
  recordStripeEvent(s, event);
  assert.equal(recordStripeEvent(s, { ...event, id: "two" }), false);
  assert.equal(s.payments.length, 1);
});

test("Course checkout reserves once and reuses the same open session", () => {
  const s = sample();
  s.checkouts = [];
  const first = reserveEnrollmentCheckout(s, { id: "member" }, { iscrizione: "e" });
  assert.equal(first.reservation.amount, 7500);
  finishEnrollmentCheckout(s, first.reservation.id, { id: "cs_new", url: "https://checkout.test/session" });
  const reused = reserveEnrollmentCheckout(s, { id: "member" }, { iscrizione: "e" });
  assert.equal(reused.reused, true);
  assert.equal(reused.url, "https://checkout.test/session");
  assert.equal(s.checkouts.length, 1);
});
test("Webhook can recover a reserved course checkout by metadata after an uncertain response", () => {
  const s = sample();
  s.checkouts = [{ id: "r", enrollment: "e", amount: 7500, creating: true, paid: false }];
  const event = {
    id: "recover",
    type: "checkout.session.completed",
    data: {
      object: {
        id: "cs_recovered",
        client_reference_id: "e",
        metadata: { enrollment: "e" },
        payment_status: "paid",
        currency: "eur",
        amount_total: 7500,
        payment_intent: "pi",
      },
    },
  };
  assert.equal(recordStripeEvent(s, event), true);
  assert.equal(s.payments.length, 1);
  assert.equal(s.checkouts[0].stripeSession, "cs_recovered");
});
test("Stripe webhook rejects live events on a test key and test events on a live key", () => {
  const base = {
    id: "evt_mode",
    type: "checkout.session.completed",
    data: { object: { id: "cs_x", payment_status: "paid", currency: "eur", amount_total: 7500 } },
  };
  const testEnv = { STRIPE_SECRET_KEY: "sk_test_x" };
  const liveEnv = { STRIPE_SECRET_KEY: "sk_live_x" };
  for (const env of [testEnv, {}]) {
    const s = sample();
    assert.throws(() => recordStripeEvent(s, { ...base, livemode: true }, env), { status: 400 });
    assert.equal(s.payments.length, 0);
    assert.equal(s.webhookEvents.length, 0);
  }
  assert.throws(() => recordStripeEvent(sample(), { ...base, livemode: false }, liveEnv), { status: 400 });
  assert.throws(() => recordStripeEvent(sample(), base, liveEnv), { status: 400 });
  // Un evento di test con chiave di test non è bloccato dal controllo di modalità.
  assert.doesNotThrow(() => recordStripeEvent(sample(), { ...base, livemode: false }, testEnv));
});
