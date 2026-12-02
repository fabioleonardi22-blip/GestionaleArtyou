import Stripe from "stripe";
import { randomUUID } from "node:crypto";
import { fail } from "./access.js";
import { enrollmentDues } from "../public/dues.js";
import { membershipSummary } from "../public/memberships.js";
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
    pending: state.checkouts?.find((c) => c.membership === card.id && (c.provider || "Stripe") === "Stripe" && !c.paid && !c.closed),
  };
}
export function reserveMembershipCheckout(state, actor, input) {
  const spec = membershipCheckoutSpec(state, actor, input);
  if (spec.pending) {
    if (spec.pending.url) return { reused: true, url: spec.pending.url };
    return { reservation: spec.pending, name: "Tessera · " + spec.campaign.nome, resumed: true };
  }
  const reservation = {
    id: randomUUID(),
    membership: spec.card.id,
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

export function finishPayPalOrder(state, id, order) {
  const pending = state.checkouts?.find((c) => c.id === id && c.provider === "PayPal" && !c.paid);
  if (!pending) fail(409, "Prenotazione PayPal assente");
  if (pending.paypalOrderId && pending.paypalOrderId !== order.id)
    fail(409, "Ordine PayPal differente");
  const approval = order.links?.find((link) => ["approve", "payer-action"].includes(link.rel));
  if (!order.id || !approval?.href) fail(503, "Ordine PayPal incompleto");
  pending.paypalOrderId = order.id;
  pending.url = approval.href;
  pending.creating = false;
  return { url: approval.href };
}

export function recordPayPalCapture(state, actor, order) {
  const pending = state.checkouts?.find((c) => c.paypalOrderId === order.id && c.provider === "PayPal");
  if (!pending) fail(404, "Ordine PayPal non riconosciuto");
  const enrollment = state.enrollments.find((e) => e.id === pending.enrollment && e.utente === actor.id && !e.sospesa);
  if (!enrollment) fail(403, "Ordine PayPal non accessibile");
  if (pending.paid) return false;
  const unit = order.purchase_units?.[0];
  const capture = unit?.payments?.captures?.[0];
  if (
    order.status !== "COMPLETED" ||
    unit?.custom_id !== pending.id ||
    capture?.status !== "COMPLETED" ||
    capture?.amount?.currency_code !== "EUR" ||
    Math.round(Number(capture?.amount?.value) * 100) !== pending.amount ||
    !capture?.id
  ) fail(409, "Pagamento PayPal non riconciliato");
  state.payments.push({
    id: randomUUID(),
    iscrizione: enrollment.id,
    scadenza: pending.scadenza,
    importo: pending.amount / 100,
    data: new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" }),
    metodo: "PayPal",
    paypalOrderId: order.id,
    paypalCaptureId: capture.id,
  });
  pending.paid = true;
  pending.paypalCaptureId = capture.id;
  return true;
}

export function recordPayPalWebhookEvent(state, event, order) {
  state.webhookEvents ??= [];
  if (!event?.id || typeof event.id !== "string") fail(400, "Evento PayPal non valido");
  if (state.webhookEvents.includes(event.id)) return false;
  if (event.event_type !== "PAYMENT.CAPTURE.COMPLETED") {
    state.webhookEvents.push(event.id);
    return false;
  }
  const orderId = event.resource?.supplementary_data?.related_ids?.order_id;
  if (!orderId || order?.id !== orderId) fail(409, "Ordine PayPal webhook non riconciliato");
  const pending = state.checkouts?.find(
    (checkout) => checkout.paypalOrderId === orderId && checkout.provider === "PayPal",
  );
  if (!pending) {
    state.webhookEvents.push(event.id);
    return false;
  }
  const enrollment = state.enrollments.find(
    (item) => item.id === pending.enrollment && !item.sospesa,
  );
  if (!enrollment) fail(409, "Iscrizione PayPal non disponibile");
  const recorded = recordPayPalCapture(state, { id: enrollment.utente }, order);
  state.webhookEvents.push(event.id);
  return recorded;
}

export function stripe() {
  if (!process.env.STRIPE_SECRET_KEY?.startsWith("sk_test_")) fail(503, "Stripe test non configurato");
  return new Stripe(process.env.STRIPE_SECRET_KEY);
}
export function checkoutSpec(state, actor, input) {
  const e = state.enrollments.find((e) => e.id === input.iscrizione && e.utente === actor.id && !e.sospesa);
  if (!e) fail(403, "Iscrizione non accessibile");
  const c = state.courses.find((c) => c.id === e.corso);
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
  const report = enrollmentDues(state, e, today);
  const installment = input.scadenza
    ? report.rows?.find((row) => row.data === input.scadenza && row.remaining > 0)
    : report.next;
  if (!c || !report.available || !installment || installment.remaining <= 0)
    fail(400, "Quota da verificare o nessuna rata residua");
  if (input.scadenza && installment.data.slice(0, 7) !== today.slice(0, 7))
    fail(400, "Puoi pagare online soltanto la quota del mese in corso");
  return {
    enrollment: e,
    course: c,
    installment,
    amount: installment.remaining,
    pending: state.checkouts?.find((x) => x.enrollment === e.id && x.scadenza === installment.data && (x.provider || "Stripe") === (input.provider === "PayPal" ? "PayPal" : "Stripe") && !x.paid && !x.closed),
  };
}
export function reserveEnrollmentCheckout(state, actor, input) {
  const spec = checkoutSpec(state, actor, input);
  if (spec.pending) {
    if (spec.pending.url) return { reused: true, url: spec.pending.url };
    return { reservation: spec.pending, name: "Corso · " + spec.course.nome + " · " + spec.installment.data, resumed: true };
  }
  const reservation = {
    id: randomUUID(),
    enrollment: spec.enrollment.id,
    scadenza: spec.installment.data,
    provider: input.provider === "PayPal" ? "PayPal" : "Stripe",
    amount: spec.amount,
    paid: false,
    creating: true,
    createdAt: new Date().toISOString(),
  };
  state.checkouts ??= [];
  state.checkouts.push(reservation);
  return { reservation, name: "Corso · " + spec.course.nome + " · " + spec.installment.data };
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
          c.creating && c.membership === session.metadata.membership && c.amount === session.amount_total,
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
          c.creating && (c.provider || "Stripe") === "Stripe" && c.enrollment === session.metadata.enrollment && c.amount === session.amount_total,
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
    metodo: "Stripe test",
    stripeID: session.payment_intent,
    stripeSession: session.id,
    ...(pending.scadenza ? { scadenza: pending.scadenza } : {}),
    ...(pending.testOnly === true
      ? { testOnly: true, fonte: "Collaudo Stripe Sandbox" }
      : {}),
  };
  if (pending.membership) {
    if (!state.memberships.some((m) => m.id === pending.membership)) fail(409, "Tessera non presente");
    state.membershipPayments ??= [];
    state.membershipPayments.push({ ...payment, tessera: pending.membership });
  } else {
    if (!state.enrollments.some((e) => e.id === pending.enrollment)) fail(409, "Iscrizione non presente");
    state.payments.push({ ...payment, iscrizione: pending.enrollment });
  }
  state.webhookEvents.push(event.id);
  pending.paid = true;
  return true;
}
