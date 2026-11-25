import { test } from "node:test";
import assert from "node:assert/strict";
import {
  membershipSummary,
  membershipAction,
  verifyMembership,
  checkMembershipEdit,
  validateMembershipPayments,
} from "../public/memberships.js";
import { demoSeed, createDemoEngine, today } from "../public/demo-engine.js";
import { enroll, membership, saveRecord } from "../lib/workflows.js";
import {
  membershipCheckoutSpec,
  reserveMembershipCheckout,
  finishMembershipCheckout,
  recordStripeEvent,
} from "../lib/payments.js";
import { visibleState } from "../lib/access.js";
import { createPaymentReceipt } from "../lib/payment-receipts.js";
import { encryptBackup, prepareRestore } from "../lib/operations.js";
const pending = () => {
  const s = demoSeed();
  s.memberships[0] = { ...s.memberships[0], quota: 30, stato: "In attesa", numero: "" };
  s.membershipPayments = [];
  return s;
};
const paidEvent = (id = "paid") => ({
  id,
  type: "checkout.session.completed",
  data: {
    object: {
      id: "card-session",
      currency: "eur",
      amount_total: 3000,
      payment_status: "paid",
      payment_intent: "pi-test",
    },
  },
});
test("Membership quote is frozen on request; imported cards do not invent revenue", () => {
  const s = demoSeed();
  assert.equal(membershipSummary(s, s.memberships[0], today()).available, false);
  s.memberships = [];
  const card = membership(
    s,
    s.users.find((u) => u.id === "m1"),
    { campagna: "ca1" },
  );
  assert.equal(card.quota, 30);
  s.campaigns[0].importo = 99;
  assert.equal(membershipSummary(s, card, today()).quota, 3000);
});
test("Manual receipt, activation and suspension preserve verified payment history", () => {
  const s = pending(),
    a = s.users[0];
  assert.throws(
    () => membershipAction(s, a, { action: "activate", id: "card0", numero: "TEST-1" }),
    /pagamento/,
  );
  assert.throws(() =>
    membershipAction(s, a, { action: "payment", id: "card0", importo: 1, metodo: "Contanti" }),
  );
  membershipAction(s, a, { action: "payment", id: "card0", importo: 30, metodo: "Bonifico" });
  const payment = s.membershipPayments[0];
  const receipt = createPaymentReceipt(
    s,
    payment,
    s.users.find((user) => user.id === "m1"),
    { nome: "Tesseramento · 2026/2027" },
  );
  assert.equal(receipt.paymentId, payment.id);
  assert.equal(receipt.amountCents, 3000);
  assert.equal(receipt.courseName, "Tesseramento · 2026/2027");
  assert.throws(() =>
    membershipAction(s, a, { action: "payment", id: "card0", importo: 30, metodo: "Bonifico" }),
  );
  membershipAction(s, a, { action: "activate", id: "card0", numero: "TEST-1" });
  assert(verifyMembership(s, a, "TEST-1").valida);
  membershipAction(s, a, { action: "suspend", id: "card0" });
  assert.equal(verifyMembership(s, a, "TEST-1").valida, false);
  assert.equal(s.membershipPayments.length, 1);
});
test("Activation requires valid campaign, distinct number and administrator role", () => {
  const s = pending();
  s.memberships[0].quota = 0;
  assert.throws(() => membershipAction(s, s.users[1], { action: "activate", id: "card0", numero: "FREE" }));
  assert.throws(
    () => membershipAction(s, s.users[0], { action: "activate", id: "card0", numero: "DEMO-101" }),
    /già assegnato/,
  );
  assert.throws(
    () => membershipAction(s, s.users[0], { action: "activate", id: "card0", numero: "FREE" }, "2099-01-01"),
    /validità/,
  );
  membershipAction(s, s.users[0], { action: "activate", id: "card0", numero: "FREE" });
  assert.equal(s.membershipPayments.length, 0);
});
test("Generic edits cannot forge quotas, ownership or activation of managed cards", () => {
  const s = pending(),
    card = s.memberships[0];
  assert.throws(() => saveRecord(s, s.users[0], "memberships", { ...card, stato: "Attiva" }), /dedicate/);
  assert.throws(() => checkMembershipEdit(s, { ...card, quota: 1 }));
  assert.throws(() => checkMembershipEdit(s, { ...card, utente: "m3" }));
  checkMembershipEdit(s, { ...card, numero: "UNCHANGED-STATUS" });
});
test("QR verification restricts owner and teacher course scope, including expiry", () => {
  const s = demoSeed(),
    qr = JSON.stringify({ tipo: "ARTYOU", tessera: "card0" });
  assert(
    verifyMembership(
      s,
      s.users.find((u) => u.id === "m1"),
      qr,
    ).valida,
  );
  assert(
    verifyMembership(
      s,
      s.users.find((u) => u.id === "t1"),
      qr,
    ).valida,
  );
  assert.throws(() =>
    verifyMembership(
      s,
      s.users.find((u) => u.id === "m2"),
      qr,
    ),
  );
  assert.throws(() =>
    verifyMembership(
      s,
      s.users.find((u) => u.id === "t1"),
      "card2",
    ),
  );
  assert.equal(verifyMembership(s, s.users[0], qr, "2099-01-01").valida, false);
  assert.throws(() => verifyMembership(s, s.users[0], '{"tipo":"OTHER"}'));
});
test("Membership checkout derives residual on server and reuses open session", () => {
  const s = pending(),
    m = s.users.find((u) => u.id === "m1");
  assert.equal(membershipCheckoutSpec(s, m, { tessera: "card0", amount: 1 }).amount, 3000);
  assert.throws(() =>
    membershipCheckoutSpec(
      s,
      s.users.find((u) => u.id === "m2"),
      { tessera: "card0" },
    ),
  );
  s.checkouts = [
    {
      stripeSession: "card-session",
      membership: "card0",
      amount: 3000,
      url: "https://checkout.example.test",
      paid: false,
    },
  ];
  assert(membershipCheckoutSpec(s, m, { tessera: "card0" }).pending);
  assert.throws(
    () =>
      membershipAction(s, s.users[0], { action: "payment", id: "card0", importo: 30, metodo: "Contanti" }),
    /aperto/,
  );
});
test("Durable reservation blocks duplicate creation and reconciles a webhook before checkout response", () => {
  const s = pending(),
    m = s.users.find((u) => u.id === "m1"),
    claim = reserveMembershipCheckout(s, m, { tessera: "card0" }),
    resume = reserveMembershipCheckout(s, m, { tessera: "card0" });
  assert.equal(resume.reservation.id, claim.reservation.id);
  assert.equal(resume.resumed, true);
  const event = paidEvent();
  event.data.object.metadata = { membership: "card0" };
  event.data.object.client_reference_id = "card0";
  assert.equal(recordStripeEvent(s, event), true);
  finishMembershipCheckout(s, claim.reservation.id, {
    id: "card-session",
    url: "https://checkout.example.test",
  });
  assert.equal(s.checkouts[0].paid, true);
  assert.equal(s.membershipPayments.length, 1);
  assert.throws(() =>
    finishMembershipCheckout(s, claim.reservation.id, { id: "other", url: "https://checkout.example.test" }),
  );
});
test("Membership webhook reconciles once, handles delayed payment and does not activate", () => {
  const s = pending();
  s.checkouts = [{ stripeSession: "card-session", membership: "card0", amount: 3000, paid: false }];
  const event = paidEvent();
  assert.equal(
    recordStripeEvent(s, { ...event, data: { object: { ...event.data.object, payment_status: "unpaid" } } }),
    false,
  );
  assert.equal(s.membershipPayments.length, 0);
  assert.throws(() =>
    recordStripeEvent(s, { ...event, data: { object: { ...event.data.object, amount_total: 1 } } }),
  );
  recordStripeEvent(s, { ...event, type: "checkout.session.async_payment_succeeded" });
  recordStripeEvent(s, paidEvent("second"));
  assert.equal(s.membershipPayments.length, 1);
  assert.equal(s.memberships[0].stato, "In attesa");
  assert.equal(membershipSummary(s, s.memberships[0], today()).settled, true);
});
test("Expired checkout frees a new attempt; payment import validates relations and scope", () => {
  const s = pending();
  s.checkouts = [{ stripeSession: "card-session", membership: "card0", amount: 3000 }];
  recordStripeEvent(s, { ...paidEvent("expire"), type: "checkout.session.expired" });
  assert.equal(
    membershipCheckoutSpec(
      s,
      s.users.find((u) => u.id === "m1"),
      { tessera: "card0" },
    ).pending,
    undefined,
  );
  membershipAction(s, s.users[0], { action: "payment", id: "card0", importo: 30, metodo: "Contanti" });
  assert.equal(validateMembershipPayments(s.membershipPayments, s).length, 1);
  assert.throws(() => validateMembershipPayments([{ ...s.membershipPayments[0], tessera: "missing" }], s));
  assert.equal(
    visibleState(
      s,
      s.users.find((u) => u.id === "m2"),
    ).membershipPayments.length,
    0,
  );
});
test("Restore rejects new membership receipts; preview blocks real checkout", () => {
  process.env.BACKUP_ENCRYPTION_KEY = "42".repeat(32);
  const s = pending(),
    backup = encryptBackup(s, 1);
  membershipAction(s, s.users[0], { action: "payment", id: "card0", importo: 30, metodo: "Contanti" });
  assert.throws(
    () => prepareRestore(s, backup, { user: { email: "a@example.test", emailVerified: true } }),
    /finanziario/,
  );
  const engine = createDemoEngine(pending());
  assert.throws(
    () => engine.perform("membership-checkout", { revision: 1, tessera: "card0" }, "Membro"),
    /non eseguito/,
  );
  engine.perform(
    "card-action",
    { revision: 1, action: "payment", id: "card0", importo: 30, metodo: "Contanti" },
    "Amministratore",
  );
  assert.equal(engine.perform("state", undefined, "Membro").state.membershipPayments.length, 1);
});


test("A campaign request by one member does not block other members", () => {
  const s = demoSeed();
  // Isola il test dalle tessere già presenti nel seed generale.
  s.memberships = [];
  const first = s.users.find((u) => u.id === "m2");
  const second = s.users.find((u) => u.id === "m1");
  const firstCard = membership(s, first, { campagna: "ca1" });
  const secondCard = membership(s, second, { campagna: "ca1" });
  assert.equal(firstCard.utente, first.id);
  assert.equal(secondCard.utente, second.id);
  assert.equal(s.memberships.filter((m) => m.campagna === "ca1").length, 2);
  assert.throws(() => membership(s, second, { campagna: "ca1" }), /Tessera già assegnata/);
});



test("Course enrollment and membership requests are restricted to members", () => {
  const s = demoSeed();
  const admin = s.users.find((u) => u.ruolo === "Amministratore");
  const teacher = s.users.find((u) => u.ruolo === "Docente");
  const course = s.courses.find((c) => c.stato === "Pubblicato");
  assert(admin && teacher && course);
  assert.throws(() => membership(s, admin, { campagna: "ca1" }), /Operazione non consentita/);
  assert.throws(() => membership(s, teacher, { campagna: "ca1" }), /Operazione non consentita/);
  assert.throws(() => enroll(s, admin, { corso: course.id, piano: "Mensile" }), /Operazione non consentita/);
  assert.throws(() => enroll(s, teacher, { corso: course.id, piano: "Mensile" }), /Operazione non consentita/);
});

test("Membership webhook rejects wrong currency without changing receipts or activation", () => {
  const s = pending();
  s.checkouts = [{ stripeSession: "card-session", membership: "card0", amount: 3000, paid: false }];
  const event = paidEvent("wrong-currency");
  event.data.object.currency = "usd";
  assert.throws(() => recordStripeEvent(s, event), /Pagamento non riconciliato/);
  assert.equal(s.membershipPayments.length, 0);
  assert.equal(s.checkouts[0].paid, false);
  assert.equal(s.webhookEvents.includes("wrong-currency"), false);
});

test("Membership webhook metadata recovery refuses ambiguous pending reservations", () => {
  const s = pending();
  s.checkouts = [
    { id: "r1", membership: "card0", amount: 3000, creating: true, paid: false },
    { id: "r2", membership: "card0", amount: 3000, creating: true, paid: false },
  ];
  const event = paidEvent("ambiguous-membership");
  event.data.object.metadata = { membership: "card0" };
  event.data.object.client_reference_id = "card0";
  assert.equal(recordStripeEvent(s, event), false);
  assert.equal(s.membershipPayments.length, 0);
  assert.equal(s.checkouts.every((item) => !item.stripeSession && !item.paid), true);
});

test("Membership webhook cannot attach a paid receipt to a deleted membership", () => {
  const s = pending();
  s.checkouts = [{ stripeSession: "card-session", membership: "deleted-membership", amount: 3000, paid: false }];
  assert.throws(() => recordStripeEvent(s, paidEvent("missing-membership")), /Tessera non presente/);
  assert.equal(s.membershipPayments.length, 0);
  assert.equal(s.checkouts[0].paid, false);
});

