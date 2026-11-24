import { OperationError } from "./actions.js";
import { validDate, euroCents, isTestPayment } from "./dues.js";
const membershipFail = (status, message) => {
  throw new OperationError(status, message);
};
const membershipID = () =>
  globalThis.crypto?.randomUUID?.() ||
  "card-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
const membershipNumber = (value) =>
  String(value ?? "")
    .trim()
    .toLowerCase();
export function checkMembershipEdit(state, input) {
  const old = state.memberships.find((m) => m.id === input.id);
  if (input.quota !== undefined && old?.quota === undefined)
    membershipFail(409, "La quota viene registrata con la richiesta tessera");
  if (
    old?.quota !== undefined &&
    (input.quota !== old.quota ||
      input.utente !== old.utente ||
      input.campagna !== old.campagna ||
      input.stato !== old.stato)
  )
    membershipFail(409, "Usa le azioni dedicate alla tessera; quota e collegamenti sono conservati");
  if (
    input.numero &&
    state.memberships.some(
      (m) => m.id !== input.id && membershipNumber(m.numero) === membershipNumber(input.numero),
    )
  )
    membershipFail(409, "Numero tessera già assegnato");
}
export function validateMembershipPayments(raw, state) {
  if (raw !== undefined && !Array.isArray(raw)) membershipFail(400, "Formato pagamenti tessere non valido");
  const rows = structuredClone(raw || []),
    ids = new Set();
  for (const row of rows) {
    if (
      !row ||
      typeof row.id !== "string" ||
      !row.id ||
      ids.has(row.id) ||
      !state.memberships.some((m) => m.id === row.tessera) ||
      euroCents(row.importo) === null ||
      !validDate(row.data)
    )
      membershipFail(400, "Pagamento tessera o collegamento non valido");
    ids.add(row.id);
  }
  return rows;
}
export function membershipSummary(state, card, date) {
  const campaign = state.campaigns.find((c) => c.id === card.campagna),
    quota = card.quota === 0 ? 0 : euroCents(card.quota),
    rows = (state.membershipPayments || []).filter((p) => p.tessera === card.id && !isTestPayment(p));
  const validRows = rows.every((p) => euroCents(p.importo) !== null && validDate(p.data)),
    paid = validRows ? rows.filter((p) => p.data <= date).reduce((n, p) => n + euroCents(p.importo), 0) : 0,
    available = quota !== null && validRows;
  return {
    available,
    quota,
    paid,
    remaining: available ? Math.max(0, quota - paid) : null,
    credit: available ? Math.max(0, paid - quota) : null,
    settled: available && paid >= quota,
    valid:
      card.stato === "Attiva" &&
      Boolean(
        campaign &&
          validDate(campaign.inizio) &&
          validDate(campaign.fine) &&
          campaign.inizio <= date &&
          date <= campaign.fine,
      ),
    reason: available ? "" : "Quota o pagamento originale da verificare: nessun importo inventato.",
  };
}
export function membershipAction(
  state,
  actor,
  input,
  date = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" }),
) {
  if (actor.ruolo !== "Amministratore") membershipFail(403, "Operazione riservata all’amministratore");
  const card = state.memberships.find((m) => m.id === input.id);
  if (!card) membershipFail(404, "Tessera assente");
  const report = membershipSummary(state, card, date);
  if (input.action === "payment") {
    if (!report.available || report.remaining <= 0) membershipFail(409, "Quota da verificare o già saldata");
    if (state.checkouts?.some((c) => c.membership === card.id && !c.paid && !c.closed))
      membershipFail(409, "Pagamento online aperto: attendere o verificare la sessione");
    if (!["Contanti", "Bonifico"].includes(input.metodo) || euroCents(input.importo) !== report.remaining)
      membershipFail(400, "Registra il residuo esatto con Contanti o Bonifico");
    state.membershipPayments ??= [];
    state.membershipPayments.push({
      id: membershipID(),
      tessera: card.id,
      importo: report.remaining / 100,
      data: date,
      metodo: input.metodo,
      registratoDa: actor.id,
    });
  } else if (input.action === "activate") {
    if (!report.settled) membershipFail(409, "Prima verifica e registra il pagamento della quota");
    const campaign = state.campaigns.find((c) => c.id === card.campagna);
    if (
      !campaign ||
      !validDate(campaign.inizio) ||
      !validDate(campaign.fine) ||
      date < campaign.inizio ||
      date > campaign.fine
    )
      membershipFail(409, "Campagna fuori validità");
    const number = String(input.numero || "").trim();
    if (!number || number.length > 80 || /[\r\n]/.test(number))
      membershipFail(400, "Numero tessera obbligatorio, massimo 80 caratteri");
    if (
      state.memberships.some((m) => m.id !== card.id && membershipNumber(m.numero) === number.toLowerCase())
    )
      membershipFail(409, "Numero tessera già assegnato");
    card.numero = number;
    card.stato = "Attiva";
  } else if (input.action === "suspend") {
    card.stato = "Sospesa";
  } else membershipFail(400, "Operazione tessera non valida");
  state.audit ??= [];
  state.audit.push({
    id: membershipID(),
    tipo: "tessera-" + input.action,
    tessera: card.id,
    registratoDa: actor.id,
    data: new Date().toISOString(),
  });
  return { id: card.id };
}
export function verifyMembership(
  state,
  actor,
  value,
  date = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" }),
) {
  let query = String(value || "").trim();
  if (!query || query.length > 500) membershipFail(400, "Inserisci numero, ID o contenuto del QR");
  if (query.startsWith("{")) {
    try {
      const parsed = JSON.parse(query);
      if (parsed.tipo !== "ARTYOU" || typeof parsed.tessera !== "string") throw Error();
      query = parsed.tessera;
    } catch {
      membershipFail(400, "QR Artyou non valido");
    }
  }
  const cards = state.memberships.filter(
    (m) => m.id === query || membershipNumber(m.numero) === query.toLowerCase(),
  );
  if (cards.length !== 1) membershipFail(404, "Tessera non accessibile o identificatore ambiguo");
  const card = cards[0];
  const authorized =
    actor.ruolo === "Amministratore" ||
    actor.id === card.utente ||
    (actor.ruolo === "Docente" &&
      state.enrollments.some(
        (e) =>
          e.utente === card.utente &&
          !e.sospesa &&
          state.courses.some((c) => c.id === e.corso && c.docente === actor.id),
      ));
  if (!authorized) membershipFail(404, "Tessera non accessibile o identificatore ambiguo");
  const campaign = state.campaigns.find((c) => c.id === card.campagna),
    summary = membershipSummary(state, card, date);
  return {
    numero: card.numero || "Da assegnare",
    intestatario: state.users.find((u) => u.id === card.utente)?.nome || "Da verificare",
    campagna: campaign?.nome || "Da verificare",
    inizio: campaign?.inizio,
    fine: campaign?.fine,
    stato: card.stato,
    valida: summary.valid,
    verificataIl: date,
  };
}
