import { test } from "node:test";
import assert from "node:assert/strict";
import {
  checkoutSpec,
  reserveEnrollmentCheckout,
  finishEnrollmentCheckout,
  recordStripeEvent,
  stripeConfiguration,
  reserveMembershipCheckout,
  recordPayPalCapture,
} from "../lib/payments.js";
import { createPaymentReceipt, paymentReceiptPdf, receiptEmail } from "../lib/payment-receipts.js";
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

test("Webhook ignores unpaid sessions without creating a payment or consuming the event", () => {
  const s = sample();
  const event = {
    id: "evt_unpaid",
    type: "checkout.session.completed",
    data: { object: { id: "session", payment_status: "unpaid", currency: "eur", amount_total: 7500 } },
  };
  assert.equal(recordStripeEvent(s, event), false);
  assert.equal(s.payments.length, 0);
  assert.equal(s.webhookEvents?.includes("evt_unpaid") ?? false, false);
});

test("Webhook rejects a paid session with the wrong currency and leaves the ledger untouched", () => {
  const s = sample();
  const event = {
    id: "evt_currency",
    type: "checkout.session.completed",
    data: { object: { id: "session", payment_status: "paid", currency: "usd", amount_total: 7500 } },
  };
  assert.throws(() => recordStripeEvent(s, event), /Pagamento non riconciliato/);
  assert.equal(s.payments.length, 0);
  assert.equal(s.checkouts[0].paid, undefined);
});

test("Expired checkout closes the reservation and a repeated expiration is harmless", () => {
  const s = sample();
  const event = {
    id: "evt_expired",
    type: "checkout.session.expired",
    data: { object: { id: "session" } },
  };
  assert.equal(recordStripeEvent(s, event), false);
  assert.equal(s.checkouts[0].closed, true);
  assert.equal(recordStripeEvent(s, event), false);
  assert.equal(s.checkouts[0].paid, undefined);
});

test("Webhook metadata recovery refuses ambiguous pending reservations", () => {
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
  assert.equal(s.checkouts.every((c) => !c.stripeSession && !c.paid), true);
});

test("Webhook cannot attach a valid payment to a missing enrollment", () => {
  const s = sample();
  s.checkouts[0].enrollment = "deleted-enrollment";
  const event = {
    id: "evt_missing_enrollment",
    type: "checkout.session.completed",
    data: { object: { id: "session", payment_status: "paid", currency: "eur", amount_total: 7500 } },
  };
  assert.throws(() => recordStripeEvent(s, event), /Iscrizione non presente/);
  assert.equal(s.payments.length, 0);
});


test("Confirmed Stripe course payment creates one student receipt with a valid PDF attachment", () => {
  const s = sample();
  s.users = [{ id: "member", nome: "Mario", cognome: "Rossi", email: "mario@example.test" }];
  const event = {
    id: "evt_receipt",
    type: "checkout.session.completed",
    data: { object: {
      id: "session", payment_status: "paid", currency: "eur", amount_total: 7500,
      payment_intent: "pi_receipt",
    } },
  };
  assert.equal(recordStripeEvent(s, event), true);
  assert.equal(s.receipts.length, 1);
  assert.equal(s.receipts[0].email, "mario@example.test");
  assert.equal(s.receipts[0].courseName, "Corso");
  assert.equal(s.receipts[0].amountCents, 7500);
  assert.equal(s.receipts[0].emailStatus, "pending");
  assert.equal(s.payments[0].receiptId, s.receipts[0].id);
  assert.equal(recordStripeEvent(s, { ...event, id: "evt_receipt_duplicate" }), false);
  assert.equal(s.receipts.length, 1);
  const pdf = paymentReceiptPdf(s.receipts[0], {
    ARTYOU_LEGAL_NAME: "Associazione ARTYOU",
    ARTYOU_ADDRESS: "Roma",
    ARTYOU_FISCAL_CODE: "123",
  });
  assert.equal(pdf.subarray(0, 8).toString(), "%PDF-1.4");
  const email = receiptEmail(s.receipts[0]);
  assert.equal(email.to, "mario@example.test");
  assert.equal(email.attachments[0].filename, s.receipts[0].number + ".pdf");
  assert.ok(Buffer.from(email.attachments[0].content, "base64").subarray(0, 8).toString() === "%PDF-1.4");
});

test("Receipt numbering is progressive and receipt creation is idempotent per payment", () => {
  const s = { receipts: [], users: [] };
  const user = { id: "m", email: "m@example.test", nome: "Mario" };
  const course = { nome: "Corso" };
  const firstPayment = { id: "p1", importo: 12.5, data: "2026-11-25", metodo: "Stripe test" };
  const first = createPaymentReceipt(s, firstPayment, user, course);
  assert.equal(createPaymentReceipt(s, firstPayment, user, course).id, first.id);
  const second = createPaymentReceipt(s, { ...firstPayment, id: "p2" }, user, course);
  assert.equal(s.receipts.length, 2);
  assert.notEqual(first.number, second.number);
});


test("Confirmed Stripe membership payment creates a receipt for the member", () => {
  const s = {
    ...sample(),
    checkouts: [{ stripeSession: "session", membership: "card", amount: 3000 }],
    memberships: [{ id: "card", utente: "member", campagna: "campaign" }],
    campaigns: [{ id: "campaign", nome: "2026/2027" }],
    membershipPayments: [],
    users: [{ id: "member", nome: "Mario", email: "mario@example.test" }],
  };
  const event = {
    id: "evt_membership_receipt",
    type: "checkout.session.completed",
    data: { object: {
      id: "session", payment_status: "paid", currency: "eur", amount_total: 3000,
      payment_intent: "pi_membership",
    } },
  };
  assert.equal(recordStripeEvent(s, event), true);
  assert.equal(s.membershipPayments.length, 1);
  assert.equal(s.receipts.length, 1);
  assert.equal(s.receipts[0].courseName, "Tesseramento · 2026/2027");
  assert.equal(s.receipts[0].amountCents, 3000);
});

test("Transactional receipt email sends the PDF attachment through Resend with an idempotency key", async () => {
  const { sendEmail } = await import("../lib/auth.js");
  const originalFetch = globalThis.fetch;
  const old = { enabled: process.env.EMAIL_DELIVERY_ENABLED, key: process.env.RESEND_API_KEY, from: process.env.EMAIL_FROM, env: process.env.ARTYOU_ENV };
  let request;
  process.env.ARTYOU_ENV = "beta";
  process.env.EMAIL_DELIVERY_ENABLED = "true";
  process.env.RESEND_API_KEY = "re_test_key";
  process.env.EMAIL_FROM = "Artyou <noreply@example.test>";
  globalThis.fetch = async (url, options) => {
    request = { url, options, body: JSON.parse(options.body) };
    return { ok: true, json: async () => ({ id: "resend_test_id" }) };
  };
  try {
    const receipt = { id: "receipt-test", number: "ART-2026-00001", email: "student@example.test", studentName: "Mario Rossi", courseName: "Corso test", amountCents: 7500, paymentDate: "2026-11-25", method: "Stripe" };
    const payload = receiptEmail(receipt);
    const result = await sendEmail(payload);
    assert.equal(result.id, "resend_test_id");
    assert.equal(request.url, "https://api.resend.com/emails");
    assert.equal(request.options.headers["Idempotency-Key"], payload.id);
    assert.equal(request.body.to[0], "student@example.test");
    assert.equal(request.body.attachments[0].filename, "ART-2026-00001.pdf");
    assert.equal(Buffer.from(request.body.attachments[0].content, "base64").subarray(0, 8).toString(), "%PDF-1.4");
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of Object.entries({ EMAIL_DELIVERY_ENABLED: old.enabled, RESEND_API_KEY: old.key, EMAIL_FROM: old.from, ARTYOU_ENV: old.env })) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});

test("Confirmed payment still creates a downloadable receipt when the student has no email address", () => {
  const s = sample();
  s.users = [{ id: "member", nome: "Mario", cognome: "Rossi" }];
  const event = { id: "evt_receipt_no_email", type: "checkout.session.completed", data: { object: { id: "session", payment_status: "paid", currency: "eur", amount_total: 7500 } } };
  assert.equal(recordStripeEvent(s, event), true);
  assert.equal(s.receipts.length, 1);
  assert.equal(s.receipts[0].emailStatus, "failed");
  assert.match(s.receipts[0].emailError, /email socio non disponibile/);
});

test("Receipt email reports provider failures so the student can retry", async () => {
  const { sendEmail } = await import("../lib/auth.js");
  const originalFetch = globalThis.fetch;
  const old = { enabled: process.env.EMAIL_DELIVERY_ENABLED, key: process.env.RESEND_API_KEY, from: process.env.EMAIL_FROM, env: process.env.ARTYOU_ENV };
  process.env.ARTYOU_ENV = "beta";
  process.env.EMAIL_DELIVERY_ENABLED = "true";
  process.env.RESEND_API_KEY = "re_test_key";
  process.env.EMAIL_FROM = "Artyou <noreply@example.test>";
  globalThis.fetch = async () => ({ ok: false, status: 503, text: async () => "temporary provider error" });
  try {
    await assert.rejects(() => sendEmail({ to: "student@example.test", subject: "Ricevuta", text: "Test", id: "receipt-retry-test" }), /Invio email fallito/);
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of Object.entries({ EMAIL_DELIVERY_ENABLED: old.enabled, RESEND_API_KEY: old.key, EMAIL_FROM: old.from, ARTYOU_ENV: old.env })) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});

test("Receipt numbering recovers the sequence from imported receipts when the counter is absent", () => {
  const state = { receipts: [{ id: "old", paymentId: "old-payment", number: "ART-2026-00042" }] };
  const receipt = createPaymentReceipt(state, { id: "new-payment", importo: 10, data: "2026-11-25", metodo: "Stripe" }, { id: "member", email: "member@example.test", nome: "Mario" }, { nome: "Corso" });
  assert.equal(receipt.number, "ART-2026-00043");
});

test("Stripe keeps legacy test webhook configuration while requiring explicit live mode", () => {
  const legacy = stripeConfiguration({
    STRIPE_SECRET_KEY: "sk_test_legacy",
    STRIPE_WEBHOOK_SECRET: "whsec_legacy",
  });
  assert.equal(legacy.mode, "test");
  assert.equal(legacy.webhookSecret, "whsec_legacy");
  assert.equal(stripeConfiguration({
    STRIPE_MODE: "live",
    STRIPE_SECRET_KEY: "sk_test_wrong",
    STRIPE_WEBHOOK_SECRET_LIVE: "whsec_live",
  }), null);
  assert.equal(stripeConfiguration({
    STRIPE_MODE: "live",
    STRIPE_SECRET_KEY: "sk_live_key",
    STRIPE_WEBHOOK_SECRET_LIVE: "whsec_live",
  }).mode, "live");
});

test("Stripe and PayPal reservations never reuse each other's checkout", () => {
  const state = sample();
  state.checkouts = [];
  const actor = { id: "member" };
  const stripeClaim = reserveEnrollmentCheckout(state, actor, { iscrizione: "e" });
  const paypalClaim = reserveEnrollmentCheckout(state, actor, { iscrizione: "e", provider: "paypal" });
  assert.equal(stripeClaim.reservation.provider, "stripe");
  assert.equal(paypalClaim.reservation.provider, "paypal");
  assert.notEqual(stripeClaim.reservation.id, paypalClaim.reservation.id);
  finishEnrollmentCheckout(state, stripeClaim.reservation.id, { id: "cs_test", url: "https://stripe.test/checkout" });
  paypalClaim.reservation.paypalApprovalUrl = "https://paypal.test/approve";
  const reused = reserveEnrollmentCheckout(state, actor, { iscrizione: "e", provider: "paypal" });
  assert.equal(reused.reused, true);
  assert.equal(reused.url, "https://paypal.test/approve");
});

test("Verified PayPal capture records one enrollment payment and receipt", () => {
  const state = sample();
  state.users = [{ id: "member", nome: "Mario", cognome: "Rossi", email: "mario@example.test" }];
  state.checkouts = [{ id: "checkout-paypal", enrollment: "e", provider: "paypal", amount: 7500, paypalOrderId: "ORDER-1", paid: false }];
  const capture = { orderId: "ORDER-1", status: "COMPLETED", captureId: "CAPTURE-1", amountCents: 7500 };
  assert.equal(recordPayPalCapture(state, "checkout-paypal", capture), true);
  assert.equal(state.payments.length, 1);
  assert.equal(state.payments[0].metodo, "PayPal");
  assert.equal(state.payments[0].paypalCaptureId, "CAPTURE-1");
  assert.equal(state.receipts.length, 1);
  assert.equal(recordPayPalCapture(state, "checkout-paypal", capture), false);
  assert.equal(state.payments.length, 1);
});

test("PayPal capture rejects mismatched order, amount and provider", () => {
  const state = sample();
  state.checkouts = [{ id: "checkout-paypal", enrollment: "e", provider: "paypal", amount: 7500, paypalOrderId: "ORDER-1", paid: false }];
  assert.throws(() => recordPayPalCapture(state, "checkout-paypal", {
    orderId: "OTHER-ORDER", status: "COMPLETED", captureId: "CAPTURE-X", amountCents: 7500,
  }), /non riconciliato/);
  assert.throws(() => recordPayPalCapture(state, "checkout-paypal", {
    orderId: "ORDER-1", status: "COMPLETED", captureId: "CAPTURE-X", amountCents: 100,
  }), /non riconciliato/);
  state.checkouts[0].provider = "stripe";
  assert.equal(recordPayPalCapture(state, "checkout-paypal", {
    orderId: "ORDER-1", status: "COMPLETED", captureId: "CAPTURE-X", amountCents: 7500,
  }), false);
});
