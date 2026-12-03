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
    pending: state.checkouts?.find((c) => c.membership === card.id && !c.paid && !c.closed),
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
export function stripe(env = process.env) {
  if (!env.STRIPE_SECRET_KEY?.startsWith("sk_test_")) fail(503, "Stripe test non configurato");
  // Solo per i test end-to-end: un mock Stripe locale (loopback, http). Qualsiasi altro host viene rifiutato,
  // così la chiave non può mai essere inviata a un server diverso da api.stripe.com o da localhost.
  if (env.STRIPE_API_BASE_URL) {
    let url;
    try {
      url = new URL(env.STRIPE_API_BASE_URL);
    } catch {
      fail(503, "Endpoint Stripe di test non valido");
    }
    if (url.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(url.hostname))
      fail(503, "Endpoint Stripe di test non valido");
    return new Stripe(env.STRIPE_SECRET_KEY, { host: url.hostname, port: url.port, protocol: "http" });
  }
  return new Stripe(env.STRIPE_SECRET_KEY);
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
    pending: state.checkouts?.find((x) => x.enrollment === e.id && !x.paid && !x.closed),
  };
}
export function reserveEnrollmentCheckout(state, actor, input) {
  const spec = checkoutSpec(state, actor, input);
  if (spec.pending) {
    if (spec.pending.url) return { reused: true, url: spec.pending.url };
    return { reservation: spec.pending, name: "Corso · " + spec.course.nome, resumed: true };
  }
  const reservation = {
    id: randomUUID(),
    enrollment: spec.enrollment.id,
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
// Modalità Stripe attesa dalla chiave segreta configurata: sk_test_ = test, sk_live_ = live.
// Senza una chiave riconoscibile nessun evento viene accettato come "live".
export function assertStripeEventMode(event, env = process.env) {
  const key = String(env.STRIPE_SECRET_KEY || "");
  const expectLive = key.startsWith("sk_live_");
  if (event.livemode === true && !expectLive) fail(400, "Evento Stripe live rifiutato: ambiente di test");
  if (event.livemode !== true && expectLive) fail(400, "Evento Stripe test rifiutato: ambiente live");
}
// Anomalie del webhook: pagamenti confermati da Stripe che non si riconducono a nessuna prenotazione.
// Solo identificativi tecnici e importo, nessun dato personale. Idempotenti per id evento, massimo MAX_ANOMALIES.
export const MAX_ANOMALIES = 200;
const SESSION_ID = /^cs_[A-Za-z0-9_]{1,200}$/;
export function recordStripeAnomaly(state, event, reason) {
  const session = event.data?.object || {};
  state.stripeAnomalies ??= [];
  if (state.stripeAnomalies.some((a) => a.eventId === event.id)) return null;
  const anomaly = {
    id: randomUUID(),
    eventId: String(event.id).slice(0, 80),
    eventType: String(event.type).slice(0, 80),
    sessionId: SESSION_ID.test(session.id || "") ? session.id : null,
    amountTotal: Number.isInteger(session.amount_total) ? session.amount_total : null,
    currency: /^[a-z]{3}$/.test(session.currency || "") ? session.currency : null,
    reason,
    status: "Da verificare",
    createdAt: new Date().toISOString(),
  };
  state.stripeAnomalies.push(anomaly);
  if (state.stripeAnomalies.length > MAX_ANOMALIES)
    state.stripeAnomalies.splice(0, state.stripeAnomalies.length - MAX_ANOMALIES);
  return anomaly;
}
// `onAnomaly` e' invocata solo la prima volta che l'anomalia viene registrata (per la notifica interna).
export function recordStripeEvent(state, event, env = process.env, { onAnomaly } = {}) {
  state.webhookEvents ??= [];
  if (state.webhookEvents.includes(event.id)) return false;
  assertStripeEventMode(event, env);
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
          c.creating && c.enrollment === session.metadata.enrollment && c.amount === session.amount_total,
      ) || [];
    if (matches.length === 1) {
      pending = matches[0];
      pending.stripeSession = session.id;
    }
  }
  if (!pending) {
    // Un pagamento confermato senza prenotazione non deve sparire in silenzio: si lascia traccia, la risposta resta 200.
    if (session.payment_status === "paid" && event.type !== "checkout.session.expired") {
      const anomaly = recordStripeAnomaly(
        state,
        event,
        "Sessione di pagamento senza prenotazione riconducibile",
      );
      if (anomaly) onAnomaly?.(anomaly);
    }
    return false;
  }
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
    ...(pending.testOnly === true ? { testOnly: true, fonte: "Collaudo Stripe Sandbox" } : {}),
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
