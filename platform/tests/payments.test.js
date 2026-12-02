import { test } from "node:test";
import assert from "node:assert/strict";
import {
  checkoutSpec,
  reserveEnrollmentCheckout,
  finishEnrollmentCheckout,
  recordStripeEvent,
  finishPayPalOrder,
  recordPayPalCapture,
  recordPayPalWebhookEvent,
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


test("Unpaid webhook is not consumed and the same event can later confirm payment", () => {
  const s = sample();
  const event = {
    id: "evt_pending",
    type: "checkout.session.completed",
    data: { object: { id: "session", payment_status: "unpaid", currency: "eur", amount_total: 7500 } },
  };
  assert.equal(recordStripeEvent(s, event), false);
  assert.equal(s.payments.length, 0);
  assert.equal(s.webhookEvents.includes(event.id), false);
  event.data.object.payment_status = "paid";
  assert.equal(recordStripeEvent(s, event), true);
  assert.equal(s.payments.length, 1);
});

test("Expired checkout is closed, idempotent and can be replaced by a fresh reservation", () => {
  const s = sample();
  s.checkouts = [{ id: "expired", enrollment: "e", amount: 7500, stripeSession: "cs_expired", creating: false, paid: false }];
  const event = {
    id: "evt_expired",
    type: "checkout.session.expired",
    data: { object: { id: "cs_expired" } },
  };
  assert.equal(recordStripeEvent(s, event), false);
  assert.equal(s.checkouts[0].closed, true);
  assert.equal(recordStripeEvent(s, event), false);
  assert.equal(s.webhookEvents.filter((id) => id === event.id).length, 1);
  const next = reserveEnrollmentCheckout(s, { id: "member" }, { iscrizione: "e" });
  assert.equal(next.reservation.enrollment, "e");
  assert.notEqual(next.reservation.id, "expired");
  assert.equal(s.checkouts.length, 2);
});

test("Wrong currency and amount are rejected without recording a payment or consuming the event", () => {
  for (const patch of [{ currency: "usd" }, { amount_total: 7499 }]) {
    const s = sample();
    const event = {
      id: "evt_invalid_" + (patch.currency || patch.amount_total),
      type: "checkout.session.completed",
      data: { object: { id: "session", payment_status: "paid", currency: "eur", amount_total: 7500, ...patch } },
    };
    assert.throws(() => recordStripeEvent(s, event), /Pagamento non riconciliato/);
    assert.equal(s.payments.length, 0);
    assert.equal(s.webhookEvents.includes(event.id), false);
  }
});

test("Ambiguous metadata recovery never attaches one Stripe session to multiple reservations", () => {
  const s = sample();
  s.checkouts = [
    { id: "r1", enrollment: "e", amount: 7500, creating: true, paid: false },
    { id: "r2", enrollment: "e", amount: 7500, creating: true, paid: false },
  ];
  const event = {
    id: "evt_ambiguous",
    type: "checkout.session.completed",
    data: {
      object: {
        id: "cs_ambiguous",
        client_reference_id: "e",
        metadata: { enrollment: "e" },
        payment_status: "paid",
        currency: "eur",
        amount_total: 7500,
      },
    },
  };
  assert.equal(recordStripeEvent(s, event), false);
  assert.equal(s.payments.length, 0);
  assert.equal(s.checkouts.every((checkout) => !checkout.stripeSession), true);
});

test("Suspended enrollment and exhausted balance cannot start a checkout", () => {
  const suspended = sample();
  suspended.enrollments[0].sospesa = true;
  assert.throws(() => checkoutSpec(suspended, { id: "member" }, { iscrizione: "e" }));
  const paid = sample();
  paid.payments = [{ iscrizione: "e", importo: 75, data: "2000-01-01" }];
  assert.throws(() => checkoutSpec(paid, { id: "member" }, { iscrizione: "e" }));
});

test("Unknown webhook event and mismatched metadata cannot mutate payment state", () => {
  const s = sample();
  const unknown = {
    id: "evt_unknown",
    type: "charge.succeeded",
    data: { object: { id: "session", payment_status: "paid", currency: "eur", amount_total: 7500 } },
  };
  assert.equal(recordStripeEvent(s, unknown), false);
  const mismatch = {
    id: "evt_mismatch",
    type: "checkout.session.completed",
    data: {
      object: {
        id: "session_unknown",
        client_reference_id: "another-enrollment",
        metadata: { enrollment: "e" },
        payment_status: "paid",
        currency: "eur",
        amount_total: 7500,
      },
    },
  };
  assert.equal(recordStripeEvent(s, mismatch), false);
  assert.equal(s.payments.length, 0);
  assert.deepEqual(s.webhookEvents, []);
});


test("Student checkout reserves exactly the selected current-month installment", () => {
  const s = sample();
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
  s.enrollments[0].scadenze = [{ data: today, importo: 75 }];
  const spec = checkoutSpec(s, { id: "member" }, { iscrizione: "e", scadenza: today });
  assert.equal(spec.amount, 7500);
  assert.equal(spec.installment.data, today);
  const reserved = reserveEnrollmentCheckout(s, { id: "member" }, { iscrizione: "e", scadenza: today });
  assert.equal(reserved.reservation.scadenza, today);
  assert.equal(reserved.reservation.amount, 7500);
});

test("Student cannot start online checkout for a different month", () => {
  const s = sample();
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
  s.enrollments[0].scadenze = [{ data: today, importo: 75 }];
  assert.throws(() => checkoutSpec(s, { id: "member" }, { iscrizione: "e", scadenza: "2020-01-01" }));
});


test("PayPal capture is reconciled against the reserved month and is idempotent", () => {
  const s = sample();
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
  s.enrollments[0].scadenze = [{ data: today, importo: 75 }];
  const reserved = reserveEnrollmentCheckout(
    s,
    { id: "member" },
    { iscrizione: "e", scadenza: today, provider: "PayPal" },
  );
  const order = {
    id: "PAYPAL-ORDER-123456",
    status: "APPROVED",
    links: [{ rel: "approve", href: "https://paypal.example/approve" }],
  };
  finishPayPalOrder(s, reserved.reservation.id, order);
  const completed = {
    id: order.id,
    status: "COMPLETED",
    purchase_units: [{
      custom_id: reserved.reservation.id,
      payments: { captures: [{
        id: "PAYPAL-CAPTURE-123",
        status: "COMPLETED",
        amount: { currency_code: "EUR", value: "75.00" },
      }] },
    }],
  };
  assert.equal(recordPayPalCapture(s, { id: "member" }, completed), true);
  assert.equal(recordPayPalCapture(s, { id: "member" }, completed), false);
  assert.equal(s.payments.length, 1);
  assert.equal(s.payments[0].metodo, "PayPal");
  assert.equal(s.payments[0].scadenza, today);
});

test("PayPal capture rejects a mismatched amount", () => {
  const s = sample();
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
  s.enrollments[0].scadenze = [{ data: today, importo: 75 }];
  const reserved = reserveEnrollmentCheckout(s, { id: "member" }, {
    iscrizione: "e", scadenza: today, provider: "PayPal",
  });
  finishPayPalOrder(s, reserved.reservation.id, {
    id: "PAYPAL-ORDER-123456",
    links: [{ rel: "approve", href: "https://paypal.example/approve" }],
  });
  assert.throws(() => recordPayPalCapture(s, { id: "member" }, {
    id: "PAYPAL-ORDER-123456",
    status: "COMPLETED",
    purchase_units: [{
      custom_id: reserved.reservation.id,
      payments: { captures: [{
        id: "PAYPAL-CAPTURE-123",
        status: "COMPLETED",
        amount: { currency_code: "EUR", value: "1.00" },
      }] },
    }],
  }), /Pagamento PayPal non riconciliato/);
  assert.equal(s.payments.length, 0);
});

test("PayPal completed webhook records the authoritative order once", () => {
  const s = sample();
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
  s.enrollments[0].scadenze = [{ data: today, importo: 75 }];
  const reserved = reserveEnrollmentCheckout(s, { id: "member" }, {
    iscrizione: "e", scadenza: today, provider: "PayPal",
  });
  const orderId = "PAYPAL-WEBHOOK-ORDER-123";
  finishPayPalOrder(s, reserved.reservation.id, {
    id: orderId,
    links: [{ rel: "approve", href: "https://paypal.example/approve" }],
  });
  const order = {
    id: orderId,
    status: "COMPLETED",
    purchase_units: [{
      custom_id: reserved.reservation.id,
      payments: { captures: [{
        id: "PAYPAL-WEBHOOK-CAPTURE-123",
        status: "COMPLETED",
        amount: { currency_code: "EUR", value: "75.00" },
      }] },
    }],
  };
  const event = {
    id: "WH-evt-123",
    event_type: "PAYMENT.CAPTURE.COMPLETED",
    resource: { supplementary_data: { related_ids: { order_id: orderId } } },
  };
  assert.equal(recordPayPalWebhookEvent(s, event, order), true);
  assert.equal(recordPayPalWebhookEvent(s, event, order), false);
  assert.equal(s.payments.length, 1);
  assert.equal(s.payments[0].metodo, "PayPal");
  assert.equal(s.webhookEvents.filter((id) => id === event.id).length, 1);
});

test("PayPal webhook rejects an order mismatch without recording a payment", () => {
  const s = sample();
  const event = {
    id: "WH-evt-mismatch",
    event_type: "PAYMENT.CAPTURE.COMPLETED",
    resource: { supplementary_data: { related_ids: { order_id: "PAYPAL-OTHER-ORDER" } } },
  };
  assert.throws(() => recordPayPalWebhookEvent(s, event, { id: "PAYPAL-DIFFERENT-ORDER" }));
  assert.equal(s.payments.length, 0);
  assert.equal(s.webhookEvents?.includes(event.id) || false, false);
});

test("Unrelated verified PayPal webhook events are idempotently acknowledged", () => {
  const s = sample();
  const event = { id: "WH-evt-other", event_type: "CHECKOUT.ORDER.APPROVED", resource: {} };
  assert.equal(recordPayPalWebhookEvent(s, event, null), false);
  assert.equal(recordPayPalWebhookEvent(s, event, null), false);
  assert.deepEqual(s.webhookEvents, [event.id]);
});

