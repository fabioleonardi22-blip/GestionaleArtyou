import { accessRoles, rolesFor } from "../public/access-roles.js";
import Model from "./model.cjs";
import { checkMembershipEdit } from "../public/memberships.js";
import { fail, allowed, checkTeacherCourse } from "./access.js";
import { checkRegistryEditor } from "./registry-editors.js";
import { randomUUID } from "node:crypto";
import { installmentSchedule, validDate } from "../public/dues.js";
import { outgoingProblem } from "../public/money-sources.js";
function validEuroAmount(value, { allowZero = false } = {}) {
  const amount = Number(value), cents = amount * 100, rounded = Math.round(cents);
  return Number.isFinite(amount) && (allowZero ? amount >= 0 : amount > 0) && Number.isSafeInteger(rounded) && Math.abs(cents - rounded) <= 1e-7;
}
function modelSave(state, kind, record) {
  try {
    return Model.save(state, kind, record);
  } catch (error) {
    fail(409, error?.message || "Dati non validi");
  }
}
export function enqueue(state, user, type, text) {
  state.outbox ??= [];
  state.outbox.push({
    id: randomUUID(),
    utente: user.id,
    email: user.email,
    tipo: type,
    testo: text,
    stato: "Bozza",
    creazione: new Date().toISOString(),
  });
}
export function enroll(state, actor, input) {
  allowed(actor, ["Membro"]);
  const course = state.courses.find((c) => c.id === input.corso);
  if (!course || course.stato !== "Pubblicato")
    fail(400, "Corso non disponibile");
  // Le iscrizioni del gestionale non dipendono dallo stato delle importazioni InfinityMundi.
  const date = new Date().toLocaleDateString("sv-SE", {
    timeZone: "Europe/Rome",
  });
  const amount =
    input.piano === "Mensile"
      ? course.mensile
      : input.piano === "Annuale (3 rate)"
        ? course.treRate
        : input.piano === "Annuale (1 rata)"
          ? course.annuale
          : null;
  if (amount == null || amount <= 0) fail(400, "Piano non disponibile");
  const proposed = {
      utente: actor.id,
      corso: course.id,
      piano: input.piano,
      inizio: date < course.inizio ? course.inizio : date,
      sospesa: false,
    },
    plan = installmentSchedule(state, proposed);
  if (!plan.available) fail(400, plan.reason);
  proposed.scadenze = plan.rows.map((r) => ({
    data: r.data,
    importo: r.amount / 100,
  }));
  const record = modelSave(state, "enrollments", proposed);
  enqueue(
    state,
    actor,
    "iscrizione",
    `Iscrizione a ${course.nome} registrata.`,
  );
  return record;
}
export function attendance(state, actor, input) {
  const lesson = state.lessons.find((l) => l.id === input.lezione);
  if (!lesson || lesson.stato === "Annullata")
    fail(404, "Lezione assente o annullata");
  checkTeacherCourse(state, actor, lesson.corso);
  const enrollment = state.enrollments.find(
    (e) => e.id === input.iscrizione && e.corso === lesson.corso && !e.sospesa,
  );
  if (!enrollment) fail(400, "Iscrizione non valida");
  if (validDate(enrollment.inizio) && enrollment.inizio > lesson.data)
    fail(400, "Non è possibile registrare presenze prima dell'inizio dell'iscrizione");
  const index = state.attendance.findIndex(
      (a) => a.lezione === lesson.id && a.iscrizione === enrollment.id,
    ),
    old = index >= 0 ? state.attendance[index] : undefined;
  if (input.presente === null) {
    if (index >= 0) state.attendance.splice(index, 1);
    return { lezione: lesson.id, iscrizione: enrollment.id, presente: null };
  }
  if (typeof input.presente !== "boolean")
    fail(400, "Stato presenza non valido");
  const row = {
    id: old?.id || randomUUID(),
    lezione: lesson.id,
    iscrizione: enrollment.id,
    presente: input.presente,
  };
  if (old) Object.assign(old, row);
  else state.attendance.push(row);
  return row;
}
// Tetto di un singolo pagamento manuale: protegge dai refusi, non è una regola contabile.
const MAX_MANUAL_PAYMENT_CENTS = 500000;
export function cashPayment(state, actor, input) {
  const enrollment = state.enrollments.find((e) => e.id === input.iscrizione);
  if (!enrollment) fail(404, "Iscrizione assente");
  checkTeacherCourse(state, actor, enrollment.corso);
  if (!["Contanti", "Bonifico"].includes(input.metodo))
    fail(400, "Carta e PayPal sono registrati automaticamente dopo la conferma del provider");
  if (actor.ruolo === "Docente" && input.metodo !== "Contanti")
    fail(403, "Il docente può registrare manualmente solo pagamenti in contanti");
  // Importo in euro con al massimo due decimali e un tetto contro i refusi (1000 al posto di 10).
  // Rifiuta anche valori non numerici veri e propri: true diventerebbe 1 euro, "" diventerebbe 0.
  const cents = Number(input.importo) * 100;
  if (
    typeof input.importo === "boolean" ||
    input.importo === "" ||
    !Number.isFinite(cents) ||
    Math.abs(cents - Math.round(cents)) > 1e-6 ||
    Math.round(cents) < 1 ||
    Math.round(cents) > MAX_MANUAL_PAYMENT_CENTS
  )
    fail(400, "Importo non valido: da 0,01 a 5.000,00 euro, al massimo due decimali");
  const amount = Math.round(cents) / 100;
  // Un nuovo invio con lo stesso identificativo (rete lenta, doppio clic, ripetizione) non crea un
  // secondo movimento. Lo stesso identificativo con dati diversi viene rifiutato, non ignorato.
  const requestId = input.requestId == null ? "" : String(input.requestId);
  if (requestId && !/^[A-Za-z0-9-]{8,64}$/.test(requestId)) fail(400, "Identificativo richiesta non valido");
  if (requestId) {
    const same = (state.payments || []).find(
      (p) => p.richiestaId === requestId && p.registratoDa === actor.id,
    );
    if (same) {
      if (same.iscrizione !== enrollment.id || same.importo !== amount || same.metodo !== input.metodo)
        fail(409, "Identificativo richiesta già usato per un pagamento diverso");
      return same;
    }
  }
  return modelSave(state, "payments", {
    iscrizione: enrollment.id,
    importo: amount,
    data: new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" }),
    metodo: input.metodo,
    note: String(input.note || "").slice(0, 2000),
    registratoDa: actor.id,
    ...(requestId ? { richiestaId: requestId } : {}),
  });
}
export function membership(state, actor, input) {
  allowed(actor, ["Membro"]);
  const campaign = state.campaigns.find(
    (c) => c.id === input.campagna && c.stato === "Pubblicata",
  );
  if (!campaign) fail(400, "Campagna non disponibile");
  const today = new Date().toLocaleDateString("sv-SE", {
    timeZone: "Europe/Rome",
  });
  if (
    !campaign.inizio ||
    !campaign.fine ||
    today < campaign.inizio ||
    today > campaign.fine
  )
    fail(400, "Campagna fuori dal periodo di validità");
  if (campaign.valuta !== "EUR") fail(400, "Valuta campagna da verificare");
  if (
    campaign.importo == null ||
    !validEuroAmount(campaign.importo, { allowZero: true })
  )
    fail(400, "Importo della campagna da verificare");
  const row = modelSave(state, "memberships", {
    utente: actor.id,
    campagna: campaign.id,
    numero: "",
    stato: "In attesa",
    quota: Number(campaign.importo),
  });
  enqueue(
    state,
    actor,
    "tesseramento",
    "Richiesta tessera ricevuta, in attesa del pagamento.",
  );
  return row;
}
export function saveRecord(state, actor, kind, input) {
  if (kind === "lessons") {
    checkTeacherCourse(state, actor, input.corso);
    const existing = state.lessons.find((l) => l.id === input.id);
    if (existing) {
      checkTeacherCourse(state, actor, existing.corso);
      if (
        state.attendance.some((a) => a.lezione === existing.id) &&
        (existing.data !== input.data ||
          existing.corso !== input.corso ||
          existing.stato !== input.stato)
      )
        fail(409, "Lezione con presenze registrate: preservare lo storico");
    }
  } else allowed(actor, ["Amministratore"]);
  if (
    ![
      "users",
      "courses",
      "campaigns",
      "memberships",
      "enrollments",
      "lessons",
      "expenses",
      "refunds",
      "transfers",
      "drafts",
    ].includes(kind)
  )
    fail(400, "Sezione non modificabile");
  if (kind === "users") {
    checkRegistryEditor(state, actor);
    const email = String(input.email || "")
      .trim()
      .toLowerCase();
    if (
      !accessRoles.includes(input.ruolo) ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    )
      fail(400, "Ruolo o email non validi");
    if (
      state.users.some(
        (u) =>
          u.id !== input.id &&
          String(u.email || "")
            .trim()
            .toLowerCase() === email,
      )
    )
      fail(409, "Email già associata a un altro utente");
    const existing = state.users.find((u) => u.id === input.id);
    if (
      existing?.id === actor.id &&
      (email !==
        String(existing.email || "")
          .trim()
          .toLowerCase() ||
        input.ruolo !== existing.ruolo)
    )
      fail(
        409,
        "Per sicurezza non puoi cambiare la tua email o il tuo ruolo da questa schermata",
      );
    if (
      rolesFor(existing).includes("Amministratore") &&
      !rolesFor(input).includes("Amministratore") &&
      !state.users.some(
        (u) => u.id !== existing.id && rolesFor(u).includes("Amministratore"),
      )
    )
      fail(409, "Deve restare almeno un amministratore");
    input = { ...input, email };
  }
  if (kind === "courses" && (!validDate(input.inizio) || !validDate(input.fine)))
    fail(400, "Date del corso obbligatorie e non valide");
  if (kind === "campaigns" && (!validDate(input.inizio) || !validDate(input.fine)))
    fail(400, "Date della campagna obbligatorie e non valide");
  if (["courses", "campaigns", "lessons", "enrollments"].includes(kind)) {
    for (const k of ["inizio", "fine", "data"])
      if (input[k] !== undefined && !validDate(input[k]))
        fail(400, "Data non valida");
  }
  if (kind === "courses") {
    if (!validDate(input.inizio) || !validDate(input.fine))
      fail(400, "Date del corso obbligatorie e non valide");
    if (!["Bozza", "Pubblicato", "Chiuso"].includes(input.stato))
      fail(400, "Stato corso non valido");
    if (input.fine < input.inizio)
      fail(400, "Fine corso antecedente all’inizio");
    for (const key of ["mensile", "treRate", "annuale"])
      if (
        input[key] !== null &&
        input[key] !== "" &&
        input[key] !== undefined &&
        (!validEuroAmount(input[key], { allowZero: true }))
      )
        fail(400, "Prezzo corso non valido");
    if (
      input.docente &&
      !state.users.some(
        (u) => u.id === input.docente && rolesFor(u).includes("Docente"),
      )
    )
      fail(400, "Docente non valido");
  }
  if (kind === "campaigns") {
    if (!validDate(input.inizio) || !validDate(input.fine))
      fail(400, "Date della campagna obbligatorie e non valide");
    if (
      !["Bozza", "Pubblicata", "Chiusa"].includes(input.stato) ||
      input.valuta !== "EUR"
    )
      fail(400, "Stato o valuta campagna non validi");
    if (
      input.fine < input.inizio ||
      !validEuroAmount(input.importo, { allowZero: true })
    )
      fail(400, "Periodo o importo campagna non validi");
  }
  if (kind === "enrollments") {
    if (
      !["Mensile", "Annuale (3 rate)", "Annuale (1 rata)"].includes(input.piano)
    )
      fail(400, "Piano iscrizione non valido");
    const course = state.courses.find((c) => c.id === input.corso);
    if (
      course &&
      input.inizio &&
      (input.inizio < course.inizio || input.inizio > course.fine)
    )
      fail(400, "Data iscrizione fuori dal periodo del corso");
  }
  if (kind === "memberships") {
    if (!["In attesa", "Attiva", "Sospesa"].includes(input.stato))
      fail(400, "Stato tessera non valido");
    checkMembershipEdit(state, input);
  }
  if (["expenses", "refunds", "transfers"].includes(kind)) {
    const problem = outgoingProblem(state, kind, input);
    if (problem) fail(400, problem);
  }
  return modelSave(state, kind, input);
}

export function courseAction(state, actor, input) {
  allowed(actor, ["Amministratore"]);
  const course = state.courses.find((c) => c.id === input.id);
  if (!course) fail(404, "Corso non trovato");
  if (input.action === "duplicate") {
    const copy = { ...course };
    delete copy.id;
    delete copy.cestinato;
    delete copy.dataCestino;
    copy.nome = "COPIA - " + course.nome;
    copy.stato = "Bozza";
    copy.fonte = "Duplicato da " + course.nome;
    return modelSave(state, "courses", copy);
  }
  if (input.action === "trash") {
    course.cestinato = true;
    course.dataCestino = new Date().toISOString();
    course.stato = "Chiuso";
    state.audit ??= [];
    state.audit.push({
      data: new Date().toISOString(),
      azione: "cestino",
      tipo: "courses",
      id: course.id,
      attore: actor.id,
    });
    return { id: course.id, cestinato: true };
  }
  fail(400, "Azione corso non valida");
}

export function updateProfile(state, actor, input) {
  const row = state.users.find((u) => u.id === actor.id);
  if (!row) fail(404, "Profilo non presente");
  const telefono = String(input.telefono || "").trim();
  const taglia = String(input.taglia || "");
  if (
    telefono.length > 40 ||
    !["", "XS", "S", "M", "L", "XL", "XXL"].includes(taglia)
  )
    fail(400, "Telefono o taglia non validi");
  row.telefono = telefono;
  row.taglia = taglia;
  return { id: row.id, telefono, taglia };
}
