import { validDate, installmentSchedule } from "./dues.js";
export class OperationError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const reject = (status, message) => {
  throw new OperationError(status, message);
};
const actionID = () =>
  globalThis.crypto?.randomUUID?.() ||
  "demo-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
function auditAction(state, tipo, id, actor, azione) {
  state.audit ??= [];
  state.audit.push({ data: new Date().toISOString(), tipo, id, attore: actor.id, azione });
}
function ownCourse(state, actor, id) {
  if (!["Amministratore", "Docente"].includes(actor.ruolo))
    reject(403, "Operazione riservata ai docenti e amministratori");
  const c = state.courses.find((c) => c.id === id);
  if (!c || (actor.ruolo === "Docente" && c.docente !== actor.id)) reject(403, "Corso non assegnato");
  return c;
}
export function calendarAction(state, actor, input) {
  if (input.action === "series") {
    const c = ownCourse(state, actor, input.corso);
    if (
      !validDate(input.inizio) ||
      !validDate(input.fine) ||
      input.inizio < c.inizio ||
      input.fine > c.fine ||
      input.fine < input.inizio ||
      !Number.isInteger(input.giorno) ||
      input.giorno < 0 ||
      input.giorno > 6
    )
      reject(400, "Periodo o giorno della settimana non validi");
    let d = new Date(input.inizio + "T12:00:00Z");
    d.setUTCDate(d.getUTCDate() + ((input.giorno - d.getUTCDay() + 7) % 7));
    const rows = [];
    while (d.toISOString().slice(0, 10) <= input.fine) {
      if (rows.length >= 120) reject(400, "Serie oltre 120 lezioni");
      rows.push({ id: actionID(), corso: c.id, data: d.toISOString().slice(0, 10) });
      d.setUTCDate(d.getUTCDate() + 7);
    }
    const fresh = rows.filter((r) => !state.lessons.some((l) => l.corso === r.corso && l.data === r.data));
    state.lessons.push(...fresh);
    for (const l of fresh) auditAction(state, "lessons", l.id, actor, "creazione serie");
    return { create: fresh.length, esistenti: rows.length - fresh.length };
  }
  const l = state.lessons.find((l) => l.id === input.id);
  if (!l) reject(404, "Lezione assente");
  const c = ownCourse(state, actor, l.corso);
  if (state.attendance.some((a) => a.lezione === l.id))
    reject(409, "La lezione ha presenze registrate: conservarne lo storico prima di modificarla");
  if (input.action === "cancel") {
    l.stato = "Annullata";
    auditAction(state, "lessons", l.id, actor, "annullamento");
    return l;
  }
  if (input.action === "move") {
    if (
      !validDate(input.data) ||
      input.data < c.inizio ||
      input.data > c.fine ||
      state.lessons.some((x) => x.id !== l.id && x.corso === l.corso && x.data === input.data)
    )
      reject(400, "Data non disponibile nel periodo del corso");
    const old = l.data;
    l.data = input.data;
    auditAction(state, "lessons", l.id, actor, "spostamento da " + old + " a " + l.data);
    return l;
  }
  reject(400, "Azione calendario non valida");
}
export function communicationRecipients(state, input) {
  const ids = input.corso
    ? new Set(state.enrollments.filter((e) => e.corso === input.corso && !e.sospesa).map((e) => e.utente))
    : new Set(state.users.map((u) => u.id));
  const counts = new Map();
  for (const u of state.users) {
    const email = u.email?.trim().toLowerCase();
    if (email) counts.set(email, (counts.get(email) || 0) + 1);
  }
  return state.users
    .filter((u) => ids.has(u.id))
    .map((u) => ({
      id: u.id,
      nome: u.nome,
      email: u.email,
      valid:
        typeof u.email === "string" &&
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(u.email) &&
        counts.get(u.email.trim().toLowerCase()) === 1,
    }));
}
export function composeCommunication(state, actor, input) {
  if (actor.ruolo !== "Amministratore") reject(403, "Comunicazioni riservate all’amministratore");
  const subject = String(input.oggetto || "").trim(),
    text = String(input.testo || "").trim();
  if (!subject || subject.length > 180 || /[\r\n]/.test(subject) || !text || text.length > 8000)
    reject(400, "Oggetto o messaggio non validi");
  if (
    !Array.isArray(input.destinatari) ||
    !input.destinatari.length ||
    input.destinatari.length > 500 ||
    new Set(input.destinatari).size !== input.destinatari.length
  )
    reject(400, "Seleziona destinatari distinti");
  const candidates = communicationRecipients(state, input),
    users = input.destinatari.map((id) => candidates.find((u) => u.id === id && u.valid));
  if (users.some((u) => !u)) reject(400, "Destinatario assente, ambiguo o con email non valida");
  const course = state.courses.find((c) => c.id === input.corso),
    batch = actionID();
  state.outbox ??= [];
  for (const u of users) {
    const id = actionID();
    state.outbox.push({
      id,
      batch,
      utente: u.id,
      email: u.email,
      tipo: "comunicazione",
      oggetto: subject,
      testo: text.replaceAll("{nome}", u.nome || "").replaceAll("{corso}", course?.nome || "Artyou"),
      stato: "Bozza",
      creazione: new Date().toISOString(),
    });
    auditAction(state, "outbox", id, actor, "bozza di gruppo");
  }
  return { bozze: users.length };
}
export function documentContext(state, actor, input) {
  const owner = actor.ruolo === "Amministratore" ? input.utente || actor.id : actor.id;
  if (input.utente && input.utente !== owner) reject(403, "Documento non accessibile");
  const requirement = (state.documentRequirements || []).find(
    (r) => r.id === input.requisito && r.attivo !== false,
  );
  if (!requirement || !state.users.some((u) => u.id === owner)) reject(400, "Utente o requisito non valido");
  return { owner, requirement };
}
export function documentAction(state, actor, input) {
  state.documentRequirements ??= [];
  state.documents ??= [];
  if (input.action === "requirement") {
    if (actor.ruolo !== "Amministratore") reject(403, "Requisiti riservati all’amministratore");
    const nome = String(input.nome || "").trim();
    if (!nome || nome.length > 120) reject(400, "Nome requisito non valido");
    const row = { id: actionID(), nome, obbligatorio: input.obbligatorio === true, attivo: true };
    state.documentRequirements.push(row);
    auditAction(state, "documentRequirements", row.id, actor, "creazione");
    return row;
  }
  if (input.action === "review") {
    if (actor.ruolo !== "Amministratore") reject(403, "Verifica riservata all’amministratore");
    const row = state.documents.find((d) => d.id === input.id);
    if (!row) reject(404, "Documento assente");
    if (!["Approvato", "Da correggere"].includes(input.stato)) reject(400, "Esito non valido");
    row.stato = input.stato;
    row.note = String(input.note || "").slice(0, 2000);
    row.verificatoDa = actor.id;
    row.verifica = new Date().toISOString();
    auditAction(state, "documents", row.id, actor, "verifica " + row.stato);
    return row;
  }
  reject(400, "Azione documenti non valida");
}
export function canReadDocument(actor, row) {
  return actor.ruolo === "Amministratore" || row.utente === actor.id;
}
export function registerPlan(state, actor, input) {
  if (actor.ruolo !== "Amministratore") reject(403, "Piani originali riservati all’amministratore");
  const e = state.enrollments.find((e) => e.id === input.iscrizione);
  if (!e) reject(404, "Iscrizione assente");
  const report = installmentSchedule(
    { ...state, importMetadata: undefined },
    { ...e, sospesa: false, scadenze: input.scadenze },
  );
  if (input.scadenze === undefined || !report.available)
    reject(400, "Inserisci date e importi validi e distinti");
  e.scadenze = report.rows.map((r) => ({ data: r.data, importo: r.amount / 100 }));
  auditAction(state, "enrollments", e.id, actor, "registrazione piano originale");
  return { iscrizione: e.id, rate: e.scadenze.length };
}
