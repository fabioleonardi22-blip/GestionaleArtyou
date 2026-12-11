// Rendiconto per cassa (schema della commercialista): calcolato dai movimenti del gestionale.
//
// Fonti, tutte già registrate durante l'anno:
// - entrate: quote corsi (payments) e quote associative (membershipPayments) del gestionale;
// - uscite: spese per categoria (expenses), compensi (transfers) e rimborsi (refunds) dei docenti;
// - altri movimenti (otherMovements): donazioni, 5 per mille, contributi, raccolte fondi, prestiti,
//   giroconti tra cassa e banca, uscite che non rientrano nelle categorie della pagina Uscite;
// - impostazioni (rendicontoSettings): saldi di inizio anno, voce di ogni categoria di spesa,
//   nome del rappresentante legale.
//
// Data di passaggio: fino a quella data (inclusa) fanno fede i movimenti conservati nell'archivio storico
// (registro "ledger": quote corsi e tessere), dal giorno dopo solo quelli registrati nel gestionale.
// Così l'anno è completo e niente è contato due volte. Le uscite vengono sempre dal gestionale.
// Importi in centesimi.
// Condiviso da server, browser e preview.
import { isActiveOutgoing, operationalPayments } from "./money-sources.js";

export const VOCI = {
  uscite: [
    ["U.A1.1", "A1.1 Materie prime, sussidiarie, di consumo e merci"],
    ["U.A2.1", "A2.1 Servizi"],
    ["U.A2.2", "A2.2 Spese per lavoro autonomo (occasionale e professionale)"],
    ["U.A2.3", "A2.3 Spese per attività svolte in convenzione"],
    ["U.A3.1", "A3.1 Godimento beni di terzi"],
    ["U.A3.2", "A3.2 Locazione e acquisto servizi per sede/i operativa/e"],
    ["U.A4.1", "A4.1 Personale dipendente e parasubordinato"],
    ["U.A4.2", "A4.2 Rimborso Spese Volontari"],
    ["U.A4.3", "A4.3 Assicurazione volontari"],
    ["U.A5.1", "A5.1 Uscite diverse di gestione"],
    ["U.A5.2", "A5.2 Beneficenza"],
  ],
  entrate: [
    ["E.A1.1", "A1.1 Entrate da quote associative e apporti dei fondatori"],
    ["E.A2.1", "A2.1 Altri contributi degli associati per attività istituzionali"],
    ["E.A3.1", "A3.1 Entrate per prestazioni e cessioni ad associati"],
    ["E.A4.1", "A4.1 Erogazioni liberali da privati"],
    ["E.A4.2", "A4.2 Donazioni e lasciti testamentari"],
    ["E.A5.1", "A5.1 Entrate del 5 per mille"],
    ["E.A6.1", "A6.1 Contributi privati da Enti Erogatori"],
    ["E.A7.1", "A7.1 Entrate per prestazioni e cessioni a terzi"],
    ["E.A8.1", "A8.1 Contributi da enti pubblici"],
    ["E.A8.2", "A8.2 Contributi da Organismi internazionali"],
    ["E.A9.1", "A9.1 Entrate da contratti e/o convenzioni con enti pubblici"],
    ["E.A10.1", "A10.1 Altre entrate"],
  ],
  usciteRaccolta: [
    ["U.C1.1", "C1.1 Uscite per raccolte fondi abituali"],
    ["U.C2.1", "C2.1 Uscite per raccolte fondi occasionali"],
  ],
  entrateRaccolta: [
    ["E.C1.1", "C1.1 Entrate da raccolte fondi abituali"],
    ["E.C2.1", "C2.1 Entrate da raccolte fondi occasionali"],
  ],
  uscitePrestiti: [
    ["U.P4.1", "4.1 Rimborso di finanziamenti e di prestiti ad associati"],
    ["U.P4.2", "4.2 Rimborso di finanziamenti e di prestiti a istituti"],
  ],
  entratePrestiti: [
    ["E.P4.1", "4.1 Ricevimento di finanziamenti e di prestiti da associati"],
    ["E.P4.2", "4.2 Ricevimento di finanziamenti e di prestiti da istituti"],
  ],
};
export const VOCE_LABEL = Object.fromEntries(Object.values(VOCI).flat());
// Voci registrabili a mano come "altri movimenti", per direzione.
export const VOCI_MANUALI = {
  Entrata: [...VOCI.entrate, ...VOCI.entrateRaccolta, ...VOCI.entratePrestiti].map(([k]) => k),
  Uscita: [...VOCI.uscite, ...VOCI.usciteRaccolta, ...VOCI.uscitePrestiti].map(([k]) => k),
};
export const MOVEMENT_TYPES = ["Entrata", "Uscita", "Giroconto"];
export const ACCOUNTS = ["Cassa", "Banca"];
export const MOVEMENT_METHODS = ["Contanti", "Bonifico", "Carta"];

// Voce di ciascuna categoria della pagina Uscite. Modificabile dalla pagina Commercialista.
export const DEFAULT_CATEGORY_MAP = {
  Materiali: "U.A1.1",
  "Materiali spettacolo": "U.A1.1",
  Magliette: "U.A1.1",
  Utenze: "U.A2.1",
  Promozione: "U.A2.1",
  "Servizi e consulenze": "U.A2.1",
  Assicurazioni: "U.A2.1",
  "Costo sale": "U.A3.1",
  "Affitto sale": "U.A3.1",
  Altro: "U.A5.1",
};
export const UNCATEGORIZED = "Senza categoria";
// Voci fisse delle fonti del gestionale (scelte con l'associazione, ottobre 2026).
export const FIXED_SOURCES = {
  membershipPayments: "E.A1.1",
  payments: "E.A3.1",
  transfers: "U.A2.2",
  refunds: "U.A4.2",
  // PROVVISORIA: biglietti di spettacoli e workshop dal sito. Da confermare con la commercialista;
  // si cambia qui (o con rendicontoSettings.voceBiglietti, se valorizzata con una voce di entrata).
  showReceipts: "E.A7.1",
};

// Scelta dell'associazione (12 ottobre 2026): l'archivio storico fa fede per tutto l'anno fino a oggi.
export const DEFAULT_SWITCH_DATE = "2026-10-12";
export function switchDate(state) {
  const d = state?.rendicontoSettings?.dataPassaggio;
  return typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : DEFAULT_SWITCH_DATE;
}

// Importi in centesimi: numeri o testi come "120", "120,50", "1.234,56", "€ 80".
const cents = (v) => {
  if (v === null || v === undefined || v === "") return null;
  let n = v;
  if (typeof v === "string") {
    let t = v.replace(/[€\s]/g, "");
    if (/,\d{1,2}$/.test(t)) t = t.replace(/\./g, "").replace(",", ".");
    else t = t.replace(/,/g, "");
    n = Number(t);
  }
  n = Number(n);
  if (!Number.isFinite(n)) return null;
  const c = Math.round(n * 100);
  return c > 0 ? c : null;
};
// Date in formato AAAA-MM-GG. Accetta anche le forme degli archivi importati:
// "12/03/2026", "12-03-2026", "12-mar-26", "2026-03-12T10:00:00Z".
const MONTHS = {
  gen: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  mag: 5,
  giu: 6,
  lug: 7,
  ago: 8,
  set: 9,
  ott: 10,
  nov: 11,
  dic: 12,
  jan: 1,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  dec: 12,
};
export function isoDate(value) {
  const s = String(value ?? "")
    .trim()
    .toLowerCase();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return m[1] + "-" + m[2] + "-" + m[3];
  const pad = (n) => String(n).padStart(2, "0");
  const fullYear = (y) => (y.length === 2 ? 2000 + Number(y) : Number(y));
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/);
  if (m && Number(m[2]) >= 1 && Number(m[2]) <= 12) return fullYear(m[3]) + "-" + pad(m[2]) + "-" + pad(m[1]);
  m = s.match(/^(\d{1,2})[-\s]([a-z]{3})[a-z]*[-\s](\d{2}|\d{4})$/);
  if (m && MONTHS[m[2]]) return fullYear(m[3]) + "-" + pad(MONTHS[m[2]]) + "-" + pad(m[1]);
  return "";
}
const year = (d) => (typeof d === "string" && /^\d{4}-\d{2}-\d{2}/.test(d) ? Number(d.slice(0, 4)) : null);

// Conto in cui finiscono i soldi: i contanti in cassa, tutto il resto in banca.
export function accountFor(method) {
  const m = String(method || "")
    .trim()
    .toLowerCase();
  if (m === "contanti" || m === "cash") return "Cassa";
  if (!m) return null;
  return "Banca";
}

export function categoryMap(state) {
  return { ...DEFAULT_CATEGORY_MAP, ...(state?.rendicontoSettings?.categorie || {}) };
}
export function expenseVoce(state, expense, map = categoryMap(state)) {
  const cat = expense?.categoria || UNCATEGORIZED;
  return map[cat] || "U.A5.1";
}

// Tutti i movimenti economici del gestionale in un'unica forma, ordinati per data.
// Ogni riga: { key, source, sourceId, data, direction: "in"|"out"|"move", voce, amount, account,
//              description, method, who }
export function cashMovements(state) {
  const users = new Map((state?.users || []).map((u) => [u.id, u]));
  const courses = new Map((state?.courses || []).map((c) => [c.id, c]));
  const enrollments = new Map((state?.enrollments || []).map((e) => [e.id, e]));
  const memberships = new Map((state?.memberships || []).map((m) => [m.id, m]));
  const name = (id) => users.get(id)?.nome || "";
  const rows = [],
    warnings = [],
    excluded = [];
  const cutoff = switchDate(state);
  // Pagamenti del gestionale datati entro il passaggio: già presenti nell'archivio storico.
  const beforeSwitch = (p, key, description) => {
    const d = isoDate(p.data);
    if (d && d <= cutoff) {
      excluded.push({ key, data: d, amount: cents(p.importo), description });
      return true;
    }
    return false;
  };
  const push = (row) => {
    if (row.amount === null || year(row.data) === null) {
      warnings.push({
        key: row.key,
        data: row.data,
        reason: "Data o importo non validi",
        description: row.description,
      });
      return;
    }
    if (!row.account) {
      warnings.push({
        key: row.key,
        data: row.data,
        reason: "Metodo di pagamento non indicato: conteggiato in banca",
        description: row.description,
      });
      row.account = "Banca";
    }
    rows.push(row);
  };

  for (const p of operationalPayments(state)) {
    if (p.metodo === "Stripe test") continue;
    const e = enrollments.get(p.iscrizione);
    const course = courses.get(e?.corso);
    if (beforeSwitch(p, "payments:" + p.id, "Quota corso" + (course ? " · " + course.nome : ""))) continue;
    push({
      key: "payments:" + p.id,
      source: "payments",
      sourceId: p.id,
      data: isoDate(p.data) || p.data,
      direction: "in",
      voce: FIXED_SOURCES.payments,
      amount: cents(p.importo),
      account: accountFor(p.metodo),
      method: p.metodo || "",
      description: "Quota corso" + (course ? " · " + course.nome : ""),
      who: name(e?.utente),
      registeredBy: name(p.registratoDa) || p.registratoDa || "",
    });
  }
  for (const p of state?.membershipPayments || []) {
    if (p.metodo === "Stripe test") continue;
    const m = memberships.get(p.tessera ?? p.membership);
    if (beforeSwitch(p, "membershipPayments:" + p.id, "Quota associativa")) continue;
    push({
      key: "membershipPayments:" + p.id,
      source: "membershipPayments",
      sourceId: p.id,
      data: isoDate(p.data) || p.data,
      direction: "in",
      voce: FIXED_SOURCES.membershipPayments,
      amount: cents(p.importo),
      account: accountFor(p.metodo),
      method: p.metodo || "",
      description: "Quota associativa" + (m?.numero ? " · tessera " + m.numero : ""),
      who: name(m?.utente),
      registeredBy: name(p.registratoDa) || p.registratoDa || "",
    });
  }
  // Movimenti dell'archivio storico fino alla data di passaggio.
  const ids = new Set(),
    stripeIds = new Set();
  for (const r of state?.ledger || []) {
    const ledgerDate = isoDate(r?.data);
    if (!r || !ledgerDate || ledgerDate > cutoff) continue;
    if (String(r.metodo || "") === "Stripe test") continue;
    if (ids.has(r.id) || (r.stripeID && stripeIds.has(r.stripeID))) continue;
    ids.add(r.id);
    if (r.stripeID) stripeIds.add(r.stripeID);
    const type = String(r.tipo || "").toLowerCase();
    const voce = /tesseramento/.test(type)
      ? FIXED_SOURCES.membershipPayments
      : /corso/.test(type)
        ? FIXED_SOURCES.payments
        : null;
    const course = courses.get(r.corso);
    const description = voce
      ? (voce === FIXED_SOURCES.payments ? "Quota corso" : "Quota associativa") +
        (course ? " · " + course.nome : r.nome && voce === FIXED_SOURCES.payments ? " · " + r.nome : "")
      : (r.tipo || "Movimento") + (r.nome ? " · " + r.nome : "");
    if (!voce) {
      warnings.push({
        key: "ledger:" + r.id,
        data: isoDate(r.data) || r.data,
        reason: "Movimento storico di tipo «" + (r.tipo || "?") + "» da classificare: non conteggiato",
        description: description + " · " + r.data,
      });
      continue;
    }
    if (cents(r.importo) === null) continue;
    push({
      key: "ledger:" + r.id,
      source: "ledger",
      sourceId: r.id,
      data: isoDate(r.data) || r.data,
      direction: "in",
      voce,
      amount: cents(r.importo),
      account: accountFor(r.metodo),
      method: r.metodo || "",
      description,
      who: r.nomeUtente || name(r.utente) || r.emailUtente || "",
      registeredBy: r.registratoDa || "",
    });
  }
  const map = categoryMap(state);
  for (const r of state?.expenses || []) {
    if (!isActiveOutgoing("expenses", r)) continue;
    push({
      key: "expenses:" + r.id,
      source: "expenses",
      sourceId: r.id,
      data: isoDate(r.data) || r.data,
      direction: "out",
      voce: expenseVoce(state, r, map),
      amount: cents(r.importo),
      account: accountFor(r.metodo),
      method: r.metodo || "",
      description: [r.categoria || (r.tipo === "Per Corso" ? "Spesa di corso" : "Spesa generale"), r.nome]
        .filter(Boolean)
        .join(" · "),
      who: r.fornitore || "",
      registeredBy: name(r.registratoDa) || r.registratoDa || "",
    });
  }
  for (const kind of ["transfers", "refunds"])
    for (const r of state?.[kind] || []) {
      if (!isActiveOutgoing(kind, r)) continue;
      const course = courses.get(r.corso);
      push({
        key: kind + ":" + r.id,
        source: kind,
        sourceId: r.id,
        data: isoDate(r.data) || r.data,
        direction: "out",
        voce: FIXED_SOURCES[kind],
        amount: cents(r.importo),
        account: accountFor(r.metodo),
        method: r.metodo || "",
        description:
          (kind === "transfers" ? "Compenso docente" : "Rimborso docente") +
          (course ? " · " + course.nome : "") +
          (r.nome ? " · " + r.nome : ""),
        who: name(r.docente),
        registeredBy: name(r.registratoDa) || r.registratoDa || "",
      });
    }
  // Biglietti di spettacoli e workshop (feed aggregato del sito). Solo importi verificati: online
  // in Banca, contanti in Cassa. Niente doppi conteggi: si salta ciò che l'archivio storico ha già.
  const feed = state?.showReceipts;
  if (feed?.available === true && Array.isArray(feed.receipts)) {
    const ledgerIds = new Set((state?.ledger || []).map((r) => String(r?.id || "")).filter(Boolean));
    const ledgerRefs = new Set((state?.ledger || []).map((r) => String(r?.stripeID || "")).filter(Boolean));
    const chosen = state?.rendicontoSettings?.voceBiglietti;
    const voce = VOCI.entrate.some(([k]) => k === chosen) ? chosen : FIXED_SOURCES.showReceipts;
    const seen = new Set();
    for (const r of feed.receipts) {
      const id = String(r?.id || ""),
        ref = String(r?.reference || "");
      if (!id || seen.has(id) || ledgerIds.has(id) || (ref && ledgerRefs.has(ref))) continue;
      seen.add(id);
      if (r.currency !== "EUR") continue;
      push({
        key: "showReceipts:" + id,
        source: "showReceipts",
        sourceId: id,
        data: isoDate(r.date) || r.date,
        direction: "in",
        voce,
        amount: cents(r.amount),
        account: r.provider === "cash" ? "Cassa" : "Banca",
        method: r.method || "",
        description: "Biglietti · " + (r.event || "Spettacolo"),
        who: "",
        registeredBy: "Feed aggregato sito",
      });
    }
  }
  for (const r of state?.otherMovements || []) {
    if (!r || r.annullata === true) continue;
    const move = r.tipo === "Giroconto";
    push({
      key: "otherMovements:" + r.id,
      source: "otherMovements",
      sourceId: r.id,
      data: isoDate(r.data) || r.data,
      direction: move ? "move" : r.tipo === "Entrata" ? "in" : "out",
      voce: move ? null : r.voce,
      amount: cents(r.importo),
      account: move ? r.da : accountFor(r.metodo),
      to: move ? r.a : undefined,
      method: move ? "Giroconto" : r.metodo || "",
      description: r.descrizione || (move ? "Giroconto" : VOCE_LABEL[r.voce] || ""),
      who: r.controparte || "",
      registeredBy: name(r.registratoDa) || r.registratoDa || "",
    });
  }
  rows.sort((a, b) => String(a.data).localeCompare(String(b.data)) || a.key.localeCompare(b.key));
  return { rows, warnings, excluded, cutoff };
}

// Saldi di inizio anno: quelli inseriti per l'anno, oppure quelli dell'ultimo anno impostato
// portati avanti con i movimenti degli anni intermedi. Senza saldi impostati si parte da zero.
export function openingBalances(state, targetYear, movements = cashMovements(state).rows) {
  const saldi = state?.rendicontoSettings?.saldi || {};
  const years = Object.keys(saldi)
    .map(Number)
    .filter((y) => Number.isInteger(y) && y <= targetYear)
    .sort((a, b) => b - a);
  const base = years[0];
  const toCents = (v) => Math.round(Number(v || 0) * 100);
  const result = {
    cassa: base ? toCents(saldi[base].cassa) : 0,
    banca: base ? toCents(saldi[base].banca) : 0,
    prestitiSoci: base ? toCents(saldi[base].prestitiSoci) : 0,
    source: base === targetYear ? "inserito" : base ? "calcolato dal " + base : "non impostato",
  };
  if (!base) return result;
  for (const r of movements) {
    const y = year(r.data);
    if (y < base || y >= targetYear) continue;
    applyBalance(result, r);
  }
  return result;
}
function applyBalance(b, r) {
  const field = (account) => (account === "Cassa" ? "cassa" : "banca");
  if (r.direction === "move") {
    b[field(r.account)] -= r.amount;
    b[field(r.to)] += r.amount;
    return;
  }
  b[field(r.account)] += r.direction === "in" ? r.amount : -r.amount;
  if (r.voce === "E.P4.1") b.prestitiSoci += r.amount;
  if (r.voce === "U.P4.1") b.prestitiSoci -= r.amount;
}

function yearReport(state, targetYear, movements) {
  const voci = Object.fromEntries(Object.keys(VOCE_LABEL).map((k) => [k, 0]));
  const detail = Object.fromEntries(Object.keys(VOCE_LABEL).map((k) => [k, []]));
  const opening = openingBalances(state, targetYear, movements);
  const closing = { cassa: opening.cassa, banca: opening.banca, prestitiSoci: opening.prestitiSoci };
  const moves = [];
  for (const r of movements) {
    if (year(r.data) !== targetYear) continue;
    applyBalance(closing, r);
    if (r.direction === "move") {
      moves.push(r);
      continue;
    }
    if (!(r.voce in voci)) continue;
    voci[r.voce] += r.amount;
    detail[r.voce].push(r);
  }
  const sum = (list) => list.reduce((n, [k]) => n + voci[k], 0);
  const t = {
    usciteA: sum(VOCI.uscite),
    entrateA: sum(VOCI.entrate),
    usciteC: sum(VOCI.usciteRaccolta),
    entrateC: sum(VOCI.entrateRaccolta),
    uscitePrestiti: sum(VOCI.uscitePrestiti),
    entratePrestiti: sum(VOCI.entratePrestiti),
  };
  t.avanzoA = t.entrateA - t.usciteA;
  t.avanzoC = t.entrateC - t.usciteC;
  t.avanzoEsercizio = t.avanzoA + t.avanzoC;
  t.avanzoPrestiti = t.entratePrestiti - t.uscitePrestiti;
  t.avanzoComplessivo = t.avanzoEsercizio + t.avanzoPrestiti;
  return {
    year: targetYear,
    voci,
    detail,
    totals: t,
    opening,
    closing: { ...closing, cassaBanca: closing.cassa + closing.banca },
    giroconti: moves,
    count: Object.values(detail).reduce((n, l) => n + l.length, 0),
  };
}

// Rendiconto dell'anno richiesto con il confronto dell'anno precedente.
export function rendiconto(state, targetYear) {
  const { rows, warnings, excluded, cutoff } = cashMovements(state);
  const y = Number(targetYear);
  const inYears = (d) => [y, y - 1].includes(year(d));
  return {
    current: yearReport(state, y, rows),
    previous: yearReport(state, y - 1, rows),
    warnings: warnings.filter((w) => year(w.data) === null || inYears(w.data)),
    switchDate: cutoff,
    excludedBeforeSwitch: excluded.filter((e) => inYears(e.data)),
    rappresentante: state?.rendicontoSettings?.rappresentante || "",
    categoryMap: categoryMap(state),
  };
}

// Anni con movimenti, dal più recente.
export function movementYears(state) {
  const years = new Set(cashMovements(state).rows.map((r) => year(r.data)));
  years.add(new Date().getFullYear());
  return [...years].filter(Boolean).sort((a, b) => b - a);
}

// Controlli di un "altro movimento" prima del salvataggio, uguali per server e preview.
export function otherMovementProblem(input) {
  if (!MOVEMENT_TYPES.includes(input?.tipo)) return "Tipo di movimento non valido";
  if (typeof input.data !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(input.data))
    return "Data del movimento non valida";
  if (cents(input.importo) === null) return "Importo deve essere positivo";
  if (input.descrizione !== undefined && String(input.descrizione).length > 300)
    return "Descrizione troppo lunga";
  if (input.controparte !== undefined && String(input.controparte).length > 200)
    return "Controparte troppo lunga";
  if (input.annullata === true && String(input.motivoAnnullamento || "").trim().length < 4)
    return "Indica il motivo dell'annullamento";
  if (input.tipo === "Giroconto") {
    if (!ACCOUNTS.includes(input.da) || !ACCOUNTS.includes(input.a) || input.da === input.a)
      return "Giroconto: scegli due conti diversi";
    return null;
  }
  if (!VOCI_MANUALI[input.tipo].includes(input.voce)) return "Voce del rendiconto non valida";
  if (!MOVEMENT_METHODS.includes(input.metodo)) return "Metodo di pagamento non valido";
  return null;
}

// Controlli delle impostazioni del rendiconto.
export function settingsProblem(input) {
  if (!input || typeof input !== "object") return "Impostazioni non valide";
  if (input.rappresentante !== undefined && String(input.rappresentante).length > 120)
    return "Nome del rappresentante troppo lungo";
  if (input.dataPassaggio !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(String(input.dataPassaggio)))
    return "Data di passaggio non valida";
  for (const [y, s] of Object.entries(input.saldi || {})) {
    if (!/^\d{4}$/.test(y)) return "Anno dei saldi non valido";
    for (const k of ["cassa", "banca", "prestitiSoci"]) {
      const n = Number(s?.[k] ?? 0);
      if (!Number.isFinite(n) || Math.abs(n) > 1e9) return "Saldo non valido";
      if (k === "prestitiSoci" && n < 0) return "I prestiti dei soci non possono essere negativi";
    }
  }
  if (input.raccolte !== undefined) {
    if (!Array.isArray(input.raccolte)) return "Raccolte fondi non valide";
    const ids = new Set();
    for (const r of input.raccolte) {
      if (!r || typeof r.id !== "string" || !r.id || ids.has(r.id)) return "ID raccolta fondi non valido";
      ids.add(r.id);
      const problem = raccoltaProblem(r);
      if (problem) return "Raccolta fondi non valida: " + problem;
    }
  }
  for (const [cat, voce] of Object.entries(input.categorie || {})) {
    if (String(cat).length > 80) return "Categoria non valida";
    if (!VOCI_MANUALI.Uscita.includes(voce) || voce.startsWith("U.P")) return "Voce di uscita non valida";
  }
  return null;
}

// Foglio del rendiconto in righe (etichetta, anno corrente, anno precedente, stile), nell'ordine
// del modello della commercialista. Usato dall'esportazione Excel e dai test.
export function rendicontoSheet(report) {
  const { current: c, previous: p } = report;
  const rows = [];
  const voce = (k) => rows.push({ label: VOCE_LABEL[k], cur: c.voci[k], prev: p.voci[k], kind: "voce" });
  const total = (label, f, kind = "total") => rows.push({ label, cur: f(c), prev: f(p), kind });
  const head = (label) => rows.push({ label, kind: "head" });
  head("A) Uscite da attività di interesse generale");
  VOCI.uscite.forEach(([k]) => voce(k));
  total("TOTALE", (r) => r.totals.usciteA);
  head("A) Entrate da attività di interesse generale");
  VOCI.entrate.forEach(([k]) => voce(k));
  total("TOTALE", (r) => r.totals.entrateA);
  total("Avanzo/disavanzo attività di interesse generale", (r) => r.totals.avanzoA, "result");
  head("C) Uscite da attività di raccolta fondi");
  VOCI.usciteRaccolta.forEach(([k]) => voce(k));
  total("TOTALE", (r) => r.totals.usciteC);
  head("C) Entrate da attività di raccolta fondi");
  VOCI.entrateRaccolta.forEach(([k]) => voce(k));
  total("TOTALE", (r) => r.totals.entrateC);
  total("Avanzo/disavanzo attività di raccolta fondi", (r) => r.totals.avanzoC, "result");
  total("Avanzo/disavanzo d’esercizio", (r) => r.totals.avanzoEsercizio, "result");
  head("Uscite da restituzioni di prestiti di terzi");
  VOCI.uscitePrestiti.forEach(([k]) => voce(k));
  total("TOTALE", (r) => r.totals.uscitePrestiti);
  head("Entrate da prestiti di terzi");
  VOCI.entratePrestiti.forEach(([k]) => voce(k));
  total("TOTALE", (r) => r.totals.entratePrestiti);
  total(
    "Avanzo/disavanzo da entrate e uscite per ricevimento e restituzione prestiti da terzi",
    (r) => r.totals.avanzoPrestiti,
    "result",
  );
  head("Riepilogo");
  total(
    "Avanzo/disavanzo d’esercizio prima di prestiti e restituzioni",
    (r) => r.totals.avanzoEsercizio,
    "result",
  );
  total(
    "Avanzo/disavanzo da entrate e uscite per prestiti e restituzioni",
    (r) => r.totals.avanzoPrestiti,
    "result",
  );
  total("Avanzo/disavanzo complessivo", (r) => r.totals.avanzoComplessivo, "result");
  total("cassa e banca", (r) => r.closing.cassaBanca, "result");
  total("cassa", (r) => r.closing.cassa);
  total("depositi bancari e postali", (r) => r.closing.banca);
  head("prestiti da soci");
  total("prestiti da soci a inizio anno", (r) => r.opening.prestitiSoci);
  total("prestiti da soci a fine anno", (r) => r.closing.prestitiSoci);
  return rows;
}

// Scritture della pagina Commercialista (server e preview): altri movimenti e impostazioni.
// I movimenti non si cancellano: si annullano con un motivo, come le uscite. Errori come Error.
const FIELDS = [
  "tipo",
  "data",
  "importo",
  "voce",
  "metodo",
  "da",
  "a",
  "descrizione",
  "controparte",
  "annullata",
  "motivoAnnullamento",
];

export function applyRendicontoAction(state, actor, input, newId) {
  state.audit ??= [];
  if (input?.action === "movement") {
    const raw = input.record || {};
    const record = Object.fromEntries(FIELDS.filter((k) => raw[k] !== undefined).map((k) => [k, raw[k]]));
    record.importo = Number(record.importo);
    if (record.tipo === "Giroconto") {
      delete record.voce;
      delete record.metodo;
    } else {
      delete record.da;
      delete record.a;
    }
    const problem = otherMovementProblem(record);
    if (problem) throw Error(problem);
    state.otherMovements ??= [];
    const existing = raw.id ? state.otherMovements.find((r) => r.id === raw.id) : null;
    if (raw.id && !existing) throw Error("Movimento non trovato");
    if (existing?.annullata === true) throw Error("Movimento annullato: non si modifica");
    const value = existing
      ? { ...existing, ...record, modificatoDa: actor.id, modificatoIl: new Date().toISOString() }
      : { id: newId(), ...record, registratoDa: actor.id, registratoIl: new Date().toISOString() };
    if (existing) Object.assign(existing, value);
    else state.otherMovements.push(value);
    state.audit.push({
      data: new Date().toISOString(),
      azione: existing ? (record.annullata ? "annullamento" : "modifica") : "creazione",
      tipo: "otherMovements",
      id: value.id,
      attore: actor.id,
    });
    return value;
  }
  if (input?.action === "settings") {
    const problem = settingsProblem(input.settings);
    if (problem) throw Error(problem);
    const current = state.rendicontoSettings || {};
    const next = {
      saldi: { ...(current.saldi || {}) },
      categorie: { ...(current.categorie || {}) },
      rappresentante: current.rappresentante || "",
    };
    for (const [y, s] of Object.entries(input.settings.saldi || {}))
      next.saldi[y] = {
        cassa: Number(s.cassa || 0),
        banca: Number(s.banca || 0),
        prestitiSoci: Number(s.prestitiSoci || 0),
      };
    if (current.raccolte) next.raccolte = current.raccolte;
    if (current.ente) next.ente = current.ente;
    for (const y of input.settings.rimuoviSaldi || []) delete next.saldi[y];
    Object.assign(next.categorie, input.settings.categorie || {});
    if (input.settings.rappresentante !== undefined)
      next.rappresentante = String(input.settings.rappresentante).trim();
    if (input.settings.dataPassaggio !== undefined) next.dataPassaggio = input.settings.dataPassaggio;
    else if (current.dataPassaggio) next.dataPassaggio = current.dataPassaggio;
    state.rendicontoSettings = next;
    state.audit.push({
      data: new Date().toISOString(),
      azione: "modifica",
      tipo: "rendicontoSettings",
      id: "rendiconto",
      attore: actor.id,
    });
    return next;
  }
  if (input?.action === "raccolta") {
    const raw = input.record || {};
    const record = cleanRaccolta(raw);
    const problem = raccoltaProblem(record);
    if (problem) throw Error(problem);
    const current = state.rendicontoSettings || {};
    const list = [...(current.raccolte || [])];
    const autoKey = typeof raw.autoKey === "string" && raw.autoKey ? raw.autoKey.slice(0, 200) : "";
    if (autoKey) record.autoKey = autoKey;
    const index = autoKey
      ? list.findIndex((r) => r.autoKey === autoKey)
      : raw.id
        ? list.findIndex((r) => r.id === raw.id)
        : -1;
    if (raw.id && !autoKey && index < 0) throw Error("Raccolta fondi non trovata");
    if (index >= 0 && list[index].annullata === true) throw Error("Raccolta annullata: non si modifica");
    const stamp = new Date().toISOString();
    const value =
      index >= 0
        ? { ...list[index], ...record, modificatoDa: actor.id, modificatoIl: stamp }
        : { id: newId(), ...record, registratoDa: actor.id, registratoIl: stamp };
    if (index >= 0) list[index] = value;
    else list.push(value);
    state.rendicontoSettings = { ...current, raccolte: list };
    if (input.ente !== undefined) {
      const ente = cleanEnte(input.ente);
      if (ente) state.rendicontoSettings.ente = ente;
    }
    state.audit.push({
      data: stamp,
      azione: index >= 0 ? (record.annullata ? "annullamento" : "modifica") : "creazione",
      tipo: "raccolteFondi",
      id: value.id,
      attore: actor.id,
    });
    return value;
  }
  throw Error("Operazione non valida");
}

// ---------------------------------------------------------------------------------------------
// Rendiconto della singola raccolta pubblica di fondi occasionale (art. 87 co. 6 e art. 79 co. 4
// lett. a, D.Lgs. 117/2017). Ogni raccolta ha il suo rendiconto e la sua relazione illustrativa,
// separati dal rendiconto per cassa dell'anno. Le voci sono quelle del modulo ufficiale.
// ---------------------------------------------------------------------------------------------
export const RACCOLTA_PROVENTI = [
  ["liberalitaMonetarie", "Liberalità monetarie"],
  ["liberalitaNonMonetarie", "Valore di mercato liberalità non monetarie"],
  ["altriProventi", "Altri proventi"],
];
export const RACCOLTA_ONERI = [
  ["beni", "Oneri per acquisto beni"],
  ["servizi", "Oneri per acquisto servizi"],
  ["noleggi", "Oneri per noleggi, affitti o utilizzo attrezzature"],
  ["promozionali", "Oneri promozionali per la raccolta"],
  ["lavoro", "Oneri per lavoro dipendente o autonomo"],
  ["rimborsiVolontari", "Oneri per rimborsi a volontari"],
  ["altriOneri", "Altri oneri"],
];
const RACCOLTA_TEXT = {
  evento: 120,
  descrizione: 600,
  costiDettaglio: 1500,
  attivita: 600,
  finalita: 1500,
  motivoDisavanzo: 1500,
  altroIncasso: 120,
};
const RACCOLTA_INCASSI = ["incassoContanti", "incassoBanca", "incassoAltro"];

function cleanEnte(input) {
  if (!input || typeof input !== "object") return null;
  const out = {};
  for (const [k, max] of [
    ["denominazione", 160],
    ["cf", 32],
    ["sede", 200],
  ])
    out[k] = String(input[k] ?? "")
      .trim()
      .slice(0, max);
  return out;
}

function cleanRaccolta(raw) {
  const out = {};
  for (const k of Object.keys(RACCOLTA_TEXT)) out[k] = String(raw[k] ?? "").trim();
  out.dal = raw.dal;
  out.al = raw.al;
  out.proventi = {};
  for (const [k] of RACCOLTA_PROVENTI) out.proventi[k] = Number(raw.proventi?.[k] || 0);
  out.oneri = {};
  for (const [k] of RACCOLTA_ONERI) out.oneri[k] = Number(raw.oneri?.[k] || 0);
  for (const k of RACCOLTA_INCASSI) out[k] = Number(raw[k] || 0);
  out.beniMateriali = Number(raw.beniMateriali || 0);
  if (raw.annullata === true) {
    out.annullata = true;
    out.motivoAnnullamento = String(raw.motivoAnnullamento ?? "").trim();
  }
  return out;
}

// Controlli di una raccolta fondi, uguali per server e preview.
export function raccoltaProblem(input) {
  if (!input || typeof input !== "object") return "Raccolta non valida";
  const iso = /^\d{4}-\d{2}-\d{2}$/;
  if (!String(input.evento || "").trim()) return "Indica la denominazione dell'evento";
  if (!iso.test(String(input.dal)) || !iso.test(String(input.al))) return "Date della raccolta non valide";
  if (input.al < input.dal) return "La fine della raccolta è prima dell'inizio";
  for (const [k, max] of Object.entries(RACCOLTA_TEXT))
    if (input[k] !== undefined && String(input[k]).length > max) return "Testo troppo lungo: " + k;
  const amounts = [
    ...RACCOLTA_PROVENTI.map(([k]) => input.proventi?.[k] ?? 0),
    ...RACCOLTA_ONERI.map(([k]) => input.oneri?.[k] ?? 0),
    ...RACCOLTA_INCASSI.map((k) => input[k] ?? 0),
    input.beniMateriali ?? 0,
  ];
  for (const n of amounts)
    if (!Number.isFinite(Number(n)) || Number(n) < 0 || Number(n) > 1e9) return "Importo non valido";
  if (input.autoKey !== undefined && String(input.autoKey).length > 200) return "Chiave raccolta non valida";
  if (input.annullata === true && String(input.motivoAnnullamento || "").trim().length < 4)
    return "Indica il motivo dell'annullamento";
  return null;
}

// Totali di una raccolta, in centesimi: a) proventi, b) oneri, risultato a-b.
export function raccoltaTotals(r) {
  const c = (v) => Math.round(Number(v || 0) * 100);
  const sum = (list, obj) => list.reduce((t, [k]) => t + c(obj?.[k]), 0);
  const proventi = sum(RACCOLTA_PROVENTI, r.proventi);
  const oneri = sum(RACCOLTA_ONERI, r.oneri);
  return {
    proventi,
    oneri,
    risultato: proventi - oneri,
    denaro: c(r.proventi?.liberalitaMonetarie),
    incassi: c(r.incassoContanti) + c(r.incassoBanca) + c(r.incassoAltro),
  };
}

// Raccolte che arrivano da sole dalla pagina Sostienici: un'offerta incassata (in sede o PayPal, confermata
// nel Negozio con «Segna pagato») entra nei proventi della campagna a cui appartiene. Gli oneri e la
// relazione restano a mano e si conservano nelle raccolte salvate con la stessa chiave.
export function fundraisingFeedStatus(state) {
  const feed = state?.fundraisingOrders;
  return {
    available: feed?.available === true,
    reason: feed?.available === false ? String(feed.reason || "") : "",
  };
}
export function automaticRaccolte(state) {
  const feed = state?.fundraisingOrders;
  if (feed?.available !== true || !Array.isArray(feed.orders)) return [];
  const groups = new Map();
  for (const o of feed.orders) {
    const key = o.campaign + "|" + (o.campaignStart || "");
    if (!groups.has(key)) groups.set(key, { key, campaign: o, orders: [] });
    groups.get(key).orders.push(o);
  }
  const euro = (cents) => cents / 100;
  const stored = state?.rendicontoSettings?.raccolte || [];
  return [...groups.values()].map(({ key, campaign, orders }) => {
    const paid = orders.filter((o) => o.paid);
    const open = orders.filter((o) => !o.paid);
    const by = (list, methods) =>
      euro(
        list.filter((o) => methods.includes(o.method)).reduce((t, o) => t + Math.round(o.amount * 100), 0),
      );
    const last =
      paid
        .map((o) => o.paidAt || o.orderedAt)
        .sort()
        .pop() || "";
    const dal = campaign.campaignStart || orders.map((o) => o.orderedAt).sort()[0] || "";
    const al = campaign.campaignEnd || last || dal;
    const saved = stored.find((r) => r.autoKey === key) || {};
    return {
      ...saved,
      id: saved.id || "auto:" + key,
      autoKey: key,
      automatica: true,
      evento: campaign.campaign,
      dal,
      al,
      proventi: {
        liberalitaMonetarie: euro(paid.reduce((t, o) => t + Math.round(o.amount * 100), 0)),
        liberalitaNonMonetarie: Number(saved.proventi?.liberalitaNonMonetarie || 0),
        altriProventi: Number(saved.proventi?.altriProventi || 0),
      },
      incassoContanti: by(paid, ["Contanti", "In sede"]),
      incassoBanca: by(paid, ["Carta", "Bonifico"]),
      incassoAltro: by(paid, ["PayPal"]),
      altroIncasso: by(paid, ["PayPal"]) ? "PayPal" : "",
      offerte: paid.length,
      daIncassare: {
        count: open.length,
        amount: euro(open.reduce((t, o) => t + Math.round(o.amount * 100), 0)),
      },
    };
  });
}

// Tutte le raccolte (a mano e automatiche); quelle automatiche già salvate non si ripetono.
export function allRaccolte(state) {
  const auto = automaticRaccolte(state);
  const keys = new Set(auto.map((r) => r.autoKey));
  const manual = (state?.rendicontoSettings?.raccolte || []).filter(
    (r) => !r.autoKey || !keys.has(r.autoKey),
  );
  return [...manual, ...auto];
}

// Raccolte di un anno (per data di fine), dalla più recente.
export function raccolteDellAnno(state, targetYear) {
  return allRaccolte(state)
    .filter((r) => year(r.al) === Number(targetYear))
    .sort((a, b) => String(b.al).localeCompare(String(a.al)));
}
export function raccolteYears(state) {
  const years = new Set(allRaccolte(state).map((r) => year(r.al)));
  years.add(new Date().getFullYear());
  return [...years].filter(Boolean).sort((a, b) => b - a);
}

// Disposizione del foglio della commercialista: uscite a sinistra, entrate a destra, blocchi affiancati.
// Usata da schermo, stampa ed Excel, così le tre versioni restano identiche.
export const SHEET_BLOCKS = [
  {
    left: { head: "A) Uscite da attività di interesse generale", voci: VOCI.uscite, total: "usciteA" },
    right: {
      head: "A) Entrate da attività di interesse generale",
      voci: VOCI.entrate,
      total: "entrateA",
      results: [["Avanzo/disavanzo attività di interesse generale", "avanzoA"]],
    },
  },
  {
    left: { head: "C) Uscite da attività di raccolta fondi", voci: VOCI.usciteRaccolta, total: "usciteC" },
    right: {
      head: "C) Entrate da attività di raccolta fondi",
      voci: VOCI.entrateRaccolta,
      total: "entrateC",
      results: [
        ["Avanzo/disavanzo attività di raccolta fondi", "avanzoC"],
        ["Avanzo/disavanzo d’esercizio", "avanzoEsercizio"],
      ],
    },
  },
  {
    left: {
      head: "Uscite da restituzioni di prestiti di terzi",
      voci: VOCI.uscitePrestiti,
      total: "uscitePrestiti",
    },
    right: {
      head: "Entrate da prestiti di terzi",
      voci: VOCI.entratePrestiti,
      total: "entratePrestiti",
      results: [
        [
          "Avanzo/disavanzo da entrate e uscite per ricevimento e restituzione prestiti da terzi",
          "avanzoPrestiti",
        ],
      ],
    },
  },
];
// Righe del riquadro finale: [etichetta, valore(anno), stile]; stile "result" | "head" | "plain".
export const SUMMARY_ROWS = [
  [
    "Avanzo/disavanzo d’esercizio prima di prestiti e restituzioni",
    (r) => r.totals.avanzoEsercizio,
    "result",
  ],
  [
    "Avanzo/disavanzo da entrate e uscite per prestiti e restituzioni",
    (r) => r.totals.avanzoPrestiti,
    "result",
  ],
  ["Avanzo/disavanzo complessivo", (r) => r.totals.avanzoComplessivo, "result"],
  null,
  ["cassa e banca", (r) => r.closing.cassaBanca, "result"],
  ["cassa", (r) => r.closing.cassa, "plain"],
  ["depositi bancari e postali", (r) => r.closing.banca, "plain"],
  ["prestiti da soci", null, "head"],
  ["prestiti da soci a inizio anno", (r) => r.opening.prestitiSoci, "plain"],
  ["prestiti da soci a fine anno", (r) => r.closing.prestitiSoci, "plain"],
];
// Righe di un blocco (una colonna): voci, totale, risultati.
export function blockRows(block) {
  return [
    { kind: "head", label: block.head },
    ...block.voci.map(([key, label]) => ({ kind: "voce", key, label })),
    { kind: "total", label: "TOTALE", total: block.total },
    ...(block.results || []).map(([label, total]) => ({ kind: "result", label, total })),
  ];
}
// Valore di una riga di blocco per un anno.
export function blockValue(row, yearReport) {
  if (row.kind === "voce") return yearReport.voci[row.key];
  if (row.kind === "total" || row.kind === "result") return yearReport.totals[row.total];
  return null;
}

// Riepilogo delle fonti per la pagina Commercialista: quanti dati ci sono in archivio e quanti
// entrano nel rendiconto. Serve a capire subito perché una voce è vuota.
export function sourceSummary(state) {
  const { rows, warnings, excluded, cutoff } = cashMovements(state);
  const counted = (src) => rows.filter((r) => r.source === src).length;
  const ledger = state?.ledger || [];
  const ledgerYears = {};
  let ledgerBadDate = 0;
  for (const r of ledger) {
    const d = isoDate(r?.data);
    if (!d) ledgerBadDate++;
    else ledgerYears[d.slice(0, 4)] = (ledgerYears[d.slice(0, 4)] || 0) + 1;
  }
  const payments = state?.payments || [];
  return {
    cutoff,
    ledger: { total: ledger.length, counted: counted("ledger"), years: ledgerYears, badDate: ledgerBadDate },
    payments: {
      total: payments.length,
      counted: counted("payments"),
      reference: (state?.referencePayments || []).length,
    },
    membershipPayments: {
      total: (state?.membershipPayments || []).length,
      counted: counted("membershipPayments"),
    },
    expenses: { total: (state?.expenses || []).length, counted: counted("expenses") },
    teachers: {
      total: (state?.transfers || []).length + (state?.refunds || []).length,
      counted: counted("transfers") + counted("refunds"),
    },
    otherMovements: { total: (state?.otherMovements || []).length, counted: counted("otherMovements") },
    showReceipts: { total: (state?.showReceipts?.receipts || []).length, counted: counted("showReceipts") },
    excluded: excluded.length,
    warnings: warnings.length,
  };
}
