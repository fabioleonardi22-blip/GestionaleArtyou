import Stripe from "stripe";
import { randomUUID } from "node:crypto";
import { fail } from "./access.js";
import { enrollmentDues } from "../public/dues.js";
import { membershipSummary } from "../public/memberships.js";
import { createPaymentReceipt } from "./payment-receipts.js";
export function membershipCheckoutSpec(state, actor, input) {
  const card = state.memberships.find(
    (m) => m.id === input.tessera && m.utente === actor.id && m.stato === "In attesa",
  );
  if (!card) fail(403, "Richiesta tessera non accessibile");
  const date = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" }),
    campaign = state.campaigns.find((c) => c.id === card.campagna),
    report = membershipSummary(state, card, date);
  if (
    !campaign ||
    date < campaign.inizio ||
    date > campaign.fine ||
    !report.available ||
    report.remaining <= 0
  )
    fail(409, "Quota da verificare, già saldata o campagna fuori validità");
  return {
    card,
    campaign,
    amount: report.remaining,
    pending: state.checkouts?.find((c) => c.membership === card.id && !c.paid && !c.closed && (c.provider || "stripe") === (input.provider || "stripe")),
  };
}
export function reserveMembershipCheckout(state, actor, input) {
  const provider = input.provider || "stripe";
  const spec = membershipCheckoutSpec(state, actor, input);
  if (spec.pending) {
    const url = provider === "paypal" ? spec.pending.paypalApprovalUrl : spec.pending.url;
    if (url) return { reused: true, url };
    return { reservation: spec.pending, name: "Tessera · " + spec.campaign.nome, resumed: true };
  }
  const reservation = {
    id: randomUUID(),
    membership: spec.card.id,
    provider,
    amount: spec.amount,
    paid: false,
    creating: true,
    createdAt: new Date().toISOString(),
  };
  state.checkouts ??= [];
  state.checkouts.push(reservation);
  return { reservation, name: "Tessera · " + spec.campaign.nome };
}
export function finishMembershipCheckout(state, id, session) {
  const pending = state.checkouts?.find((c) => c.id === id);
  if (!pending) fail(409, "Prenotazione pagamento assente");
  if (pending.stripeSession && pending.stripeSession !== session.id)
    fail(409, "Sessione pagamento differente");
  pending.stripeSession = session.id;
  pending.url = session.url;
  pending.creating = false;
  return { url: session.url };
}
export function stripeConfiguration(env = process.env) {
  const mode = String(env.STRIPE_MODE || "test").trim().toLowerCase();
  const secret = String(env.STRIPE_SECRET_KEY || "");
  const webhookSecret = String(
    mode === "live"
      ? env.STRIPE_WEBHOOK_SECRET_LIVE || ""
      : env.STRIPE_WEBHOOK_SECRET_TEST || env.STRIPE_WEBHOOK_SECRET || "",
  );
  const expectedPrefix = mode === "live" ? "sk_live_" : mode === "test" ? "sk_test_" : "";
  if (!expectedPrefix || !secret.startsWith(expectedPrefix)) return null;
  return { mode, secret, webhookSecret };
}
export function stripe(env = process.env) {
  const config = stripeConfiguration(env);
  if (!config) fail(503, "Configurazione Stripe non valida per l'ambiente selezionato");
  return new Stripe(config.secret);
}
export function checkoutSpec(state, actor, input) {
  const e = state.enrollments.find((e) => e.id === input.iscrizione && e.utente === actor.id && !e.sospesa);
  if (!e) fail(403, "Iscrizione non accessibile");
  const c = state.courses.find((c) => c.id === e.corso),
    report = enrollmentDues(state, e, new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" }));
  if (!c || !report.available || report.source !== "Registrato" || !report.next || report.next.remaining <= 0)
    fail(400, "Piano da verificare o nessuna rata residua");
  return {
    enrollment: e,
    course: c,
    amount: report.next.remaining,
    pending: state.checkouts?.find((x) => x.enrollment === e.id && !x.paid && !x.closed && (x.provider || "stripe") === (input.provider || "stripe")),
  };
}
export function reserveEnrollmentCheckout(state, actor, input) {
  const provider = input.provider || "stripe";
  const spec = checkoutSpec(state, actor, input);
  if (spec.pending) {
    const url = provider === "paypal" ? spec.pending.paypalApprovalUrl : spec.pending.url;
    if (url) return { reused: true, url };
    return { reservation: spec.pending, name: "Corso · " + spec.course.nome, resumed: true };
  }
  const reservation = {
    id: randomUUID(),
    enrollment: spec.enrollment.id,
    provider,
    amount: spec.amount,
    paid: false,
    creating: true,
    createdAt: new Date().toISOString(),
  };
  state.checkouts ??= [];
  state.checkouts.push(reservation);
  return { reservation, name: "Corso · " + spec.course.nome };
}
export function finishEnrollmentCheckout(state, id, session) {
  return finishMembershipCheckout(state, id, session);
}
export function recordStripeEvent(state, event) {
  state.webhookEvents ??= [];
  if (state.webhookEvents.includes(event.id)) return false;
  if (
    ![
      "checkout.session.completed",
      "checkout.session.async_payment_succeeded",
      "checkout.session.expired",
    ].includes(event.type)
  )
    return false;
  const session = event.data.object;
  let pending = state.checkouts?.find((x) => x.stripeSession === session.id);
  if (
    !pending &&
    session.metadata?.membership &&
    session.client_reference_id === session.metadata.membership
  ) {
    const matches =
      state.checkouts?.filter(
        (c) =>
          c.creating && (c.provider || "stripe") === "stripe" && c.membership === session.metadata.membership && c.amount === session.amount_total,
      ) || [];
    if (matches.length === 1) {
      pending = matches[0];
      pending.stripeSession = session.id;
    }
  }
  if (
    !pending &&
    session.metadata?.enrollment &&
    session.client_reference_id === session.metadata.enrollment
  ) {
    const matches =
      state.checkouts?.filter(
        (c) =>
          c.creating && (c.provider || "stripe") === "stripe" && c.enrollment === session.metadata.enrollment && c.amount === session.amount_total,
      ) || [];
    if (matches.length === 1) {
      pending = matches[0];
      pending.stripeSession = session.id;
    }
  }
  if (!pending) return false;
  if (event.type === "checkout.session.expired") {
    if (!pending.paid) pending.closed = true;
    state.webhookEvents.push(event.id);
    return false;
  }
  if (session.payment_status !== "paid") return false;
  if (session.currency !== "eur" || session.amount_total !== pending.amount)
    fail(400, "Pagamento non riconciliato");
  if (pending.paid) {
    state.webhookEvents.push(event.id);
    return false;
  }
  const payment = {
    id: randomUUID(),
    importo: pending.amount / 100,
    data: new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" }),
    metodo: "Stripe",
    stripeID: session.payment_intent,
    stripeSession: session.id,
  };
  if (pending.membership) {
    if (!state.memberships.some((m) => m.id === pending.membership)) fail(409, "Tessera non presente");
    state.membershipPayments ??= [];
    const savedPayment = { ...payment, tessera: pending.membership };
    state.membershipPayments.push(savedPayment);
    const card = (state.memberships || []).find((m) => m.id === pending.membership);
    const user = (state.users || []).find((u) => u.id === card?.utente);
    const campaign = (state.campaigns || []).find((c) => c.id === card?.campagna);
    if (user && campaign) createPaymentReceipt(state, savedPayment, user, { nome: "Tesseramento · " + campaign.nome });
  } else {
    if (!state.enrollments.some((e) => e.id === pending.enrollment)) fail(409, "Iscrizione non presente");
    const savedPayment = { ...payment, iscrizione: pending.enrollment };
    state.payments.push(savedPayment);
    const enrollment = state.enrollments.find((e) => e.id === pending.enrollment);
    const user = (state.users || []).find((u) => u.id === enrollment?.utente);
    const course = (state.courses || []).find((c) => c.id === enrollment?.corso);
    if (user && course) createPaymentReceipt(state, savedPayment, user, course);
  }
  state.webhookEvents.push(event.id);
  pending.paid = true;
  return true;
}

export function recordPayPalCapture(state, reservationId, capture) {
  const pending = state.checkouts?.find((row) => row.id === reservationId);
  if (!pending || pending.provider !== "paypal" || pending.paid) return false;
  if (
    capture?.status !== "COMPLETED" ||
    capture.orderId !== pending.paypalOrderId ||
    capture.amountCents !== pending.amount ||
    typeof capture.captureId !== "string" ||
    !capture.captureId
  ) fail(400, "Pagamento PayPal non riconciliato");
  const alreadyRecorded = [...(state.payments || []), ...(state.membershipPayments || [])]
    .some((row) => row.paypalCaptureId === capture.captureId);
  if (alreadyRecorded) fail(409, "Cattura PayPal già registrata");
  const payment = {
    id: randomUUID(),
    importo: pending.amount / 100,
    data: new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" }),
    metodo: "PayPal",
    paypalOrderId: pending.paypalOrderId,
    paypalCaptureId: capture.captureId,
  };
  if (pending.membership) {
    const card = (state.memberships || []).find((row) => row.id === pending.membership);
    if (!card) fail(409, "Tessera non presente");
    state.membershipPayments ??= [];
    const saved = { ...payment, tessera: pending.membership };
    state.membershipPayments.push(saved);
    const user = (state.users || []).find((row) => row.id === card.utente);
    const campaign = (state.campaigns || []).find((row) => row.id === card.campagna);
    if (user && campaign)
      createPaymentReceipt(state, saved, user, { nome: "Tesseramento · " + campaign.nome });
  } else {
    const enrollment = (state.enrollments || []).find((row) => row.id === pending.enrollment);
    if (!enrollment) fail(409, "Iscrizione non presente");
    state.payments ??= [];
    const saved = { ...payment, iscrizione: pending.enrollment };
    state.payments.push(saved);
    const user = (state.users || []).find((row) => row.id === enrollment.utente);
    const course = (state.courses || []).find((row) => row.id === enrollment.corso);
    if (user && course) createPaymentReceipt(state, saved, user, course);
  }
  pending.paid = true;
  pending.paypalCaptureId = capture.captureId;
  return true;
}
