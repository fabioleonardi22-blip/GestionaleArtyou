import { validDate } from "./dues.js";
import { activeOutgoings } from "./money-sources.js";
import { allowed } from "./demo-access.js";
export function financialAmount(value) {
  const amount = Number(value),
    cents = Math.round(amount * 100);
  if (
    !Number.isFinite(amount) ||
    cents <= 0 ||
    !Number.isSafeInteger(cents) ||
    Math.abs(amount * 100 - cents) > 1e-6
  )
    throw Error("Importo positivo con massimo due decimali richiesto");
  return cents;
}
export function offlineFinance(state, actor, filter = {}) {
  allowed(actor, ["Amministratore"]);
  const { from = "", to = "" } = filter;
  if ((from && !validDate(from)) || (to && !validDate(to)) || (from && to && from > to))
    throw Error("Intervallo non valido");
  const rows = [],
    pending = [],
    linked = new Set();
  const add = (collection, row, category, direction) => {
    if (!validDate(row.data)) throw Error("Data del movimento da verificare: " + row.id);
    const amount = financialAmount(row.importo);
    if ((from && row.data < from) || (to && row.data > to)) return;
    const enrollment = state.enrollments.find((e) => e.id === row.iscrizione);
    rows.push({
      id: row.id,
      collection,
      data: row.data,
      category,
      direction,
      amount,
      corso: row.corso || enrollment?.corso || "",
      corsi: row.corsi || [],
      utente: row.utente || enrollment?.utente || "",
      docente: row.docente || "",
      metodo: row.metodo || "",
      note: row.note || "",
      signed: direction === "Entrata" ? amount : -amount,
    });
  };
  for (const p of state.payments || [])
    if (p.metodo !== "Stripe test") add("payments", p, "Quote corsi", "Entrata");
  for (const p of state.membershipPayments || [])
    if (p.metodo !== "Stripe test")
      add(
        "membershipPayments",
        { ...p, utente: state.memberships.find((m) => m.id === p.tessera)?.utente },
        "Quote tessere",
        "Entrata",
      );
  // Uscite annullate e versamenti docente → associazione non sono costi (vedi money-sources.js).
  const out = activeOutgoings(state);
  for (const p of out.expenses) add("expenses", p, "Spese", "Uscita");
  for (const p of out.refunds) add("refunds", p, "Rimborsi docenti", "Uscita");
  for (const p of out.transfers) add("transfers", p, "Compensi docenti", "Uscita");
  for (const row of state.ledger || []) {
    const decision = (state.ledgerDecisions || []).find((d) => d.id === row.id);
    if (!decision) {
      pending.push(row);
      continue;
    }
    if (decision.mode === "linked") {
      const key = decision.collection + ":" + decision.target;
      if (linked.has(key)) throw Error("Lo stesso pagamento è collegato a più movimenti");
      linked.add(key);
      const target = state[decision.collection]?.find((p) => p.id === decision.target);
      if (!target || Math.round(Number(target.importo) * 100) !== Math.round(Number(row.importo) * 100))
        throw Error("Collegamento storico non riconciliato");
      continue;
    }
    if (decision.mode === "included")
      add(
        "ledger",
        { ...row, importo: Math.abs(Number(row.importo)) },
        "Storico riconciliato",
        Number(row.importo) > 0 ? "Entrata" : "Uscita",
      );
  }
  rows.sort((a, b) => b.data.localeCompare(a.data) || a.id.localeCompare(b.id));
  const incoming = rows.filter((r) => r.direction === "Entrata").reduce((n, r) => n + r.amount, 0),
    outgoing = rows.filter((r) => r.direction === "Uscita").reduce((n, r) => n + r.amount, 0);
  const courses = state.courses.map((c) => {
    let income = 0,
      expense = 0;
    for (const r of rows) {
      let amount = 0;
      if (r.corso === c.id) amount = r.amount;
      else if (r.corsi.includes(c.id)) {
        const ids = [...new Set(r.corsi)].sort();
        amount = Math.floor(r.amount / ids.length) + (ids.indexOf(c.id) < r.amount % ids.length ? 1 : 0);
      }
      if (r.direction === "Entrata") income += amount;
      else expense += amount;
    }
    return { id: c.id, nome: c.nome, incoming: income, outgoing: expense, net: income - expense };
  });
  return { rows, pending, incoming, outgoing, net: incoming - outgoing, courses, from, to };
}
export function offlineFinanceAction(state, actor, body) {
  allowed(actor, ["Amministratore"]);
  if (body.action === "reconcile") {
    const row = state.ledger.find((r) => r.id === body.id);
    if (!row) throw Error("Movimento storico assente");
    if (!["linked", "excluded", "included"].includes(body.mode)) throw Error("Scelta non valida");
    const decision = { id: row.id, mode: body.mode };
    if (body.mode === "linked") {
      if (!["payments", "membershipPayments"].includes(body.collection))
        throw Error("Collezione pagamento non valida");
      const target = state[body.collection]?.find((p) => p.id === body.target);
      if (!target || financialAmount(target.importo) !== financialAmount(row.importo))
        throw Error("Importi differenti: collegamento non consentito");
      if (
        (state.ledgerDecisions || []).some(
          (d) =>
            d.id !== row.id &&
            d.mode === "linked" &&
            d.collection === body.collection &&
            d.target === body.target,
        )
      )
        throw Error("Pagamento già collegato a un movimento storico");
      Object.assign(decision, { collection: body.collection, target: body.target });
    }
    if (body.mode === "included") financialAmount(Math.abs(Number(row.importo)));
    if (body.mode === "included" && !validDate(row.data)) throw Error("Data storica da verificare");
    state.ledgerDecisions ??= [];
    state.ledgerDecisions = state.ledgerDecisions.filter((d) => d.id !== row.id);
    state.ledgerDecisions.push(decision);
    return decision;
  }
  if (body.action !== "add" || !["expenses", "refunds", "transfers"].includes(body.kind))
    throw Error("Operazione contabile non valida");
  const amount = financialAmount(body.importo);
  if (!validDate(body.data)) throw Error("Data non valida");
  if (!String(body.note || "").trim()) throw Error("Inserisci la descrizione");
  if (body.corso && !state.courses.some((c) => c.id === body.corso)) throw Error("Corso non valido");
  if (body.kind !== "expenses" && !state.users.some((u) => u.id === body.docente && u.ruolo === "Docente"))
    throw Error("Docente non valido");
  const row = {
    id: globalThis.crypto?.randomUUID?.() || "fin-" + Date.now() + "-" + Math.random(),
    importo: amount / 100,
    data: body.data,
    note: String(body.note).trim().slice(0, 2000),
    metodo: body.metodo === "Bonifico" ? "Bonifico" : "Contanti",
    corso: body.corso || "",
    ...(body.kind === "expenses"
      ? { tipo: body.corso ? "Per Corso" : "Generale", corsi: body.corso ? [body.corso] : [] }
      : { docente: body.docente }),
  };
  state[body.kind].push(row);
  return row;
}
export function offlineFinanceCSV(report) {
  const quote = (value) =>
    '"' +
    String(value ?? "")
      .replace(/^[=+@\-\t\r]/, "'$&")
      .replaceAll('"', '""') +
    '"';
  const rows = [
    ["Data", "Categoria", "Tipo", "Importo EUR", "Metodo", "Descrizione", "ID"],
    ...report.rows.map((r) => [
      r.data,
      r.category,
      r.direction,
      (r.amount / 100).toFixed(2),
      r.metodo,
      r.note,
      r.id,
    ]),
  ];
  return "\uFEFF" + rows.map((r) => r.map(quote).join(";")).join("\r\n");
}
