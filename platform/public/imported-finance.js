import { validDate } from "./dues.js";

const paymentKinds = ["payments", "membershipPayments"];
const cashMethod = (value) =>
  ({ cash: "cash", contanti: "cash", bank_transfer: "bank", bonifico: "bank", stripe: "stripe" })[
    String(value || "").toLowerCase()
  ] || String(value || "").toLowerCase();

const receiptCents = (row) => {
  const value = row?.importo;
  if (!["number", "string"].includes(typeof value) || (typeof value === "string" && !value.trim()))
    return null;
  const n = Number(value);
  const cents = Math.round(n * 100);
  return Number.isFinite(n) && Number.isSafeInteger(cents) && Math.abs(n * 100 - cents) < 1e-6 && cents >= 0
    ? cents
    : null;
};

function paymentReceipt(state, kind, payment) {
  const membership =
    kind === "membershipPayments"
      ? (state.memberships || []).find((m) => m.id === (payment.tessera ?? payment.membership))
      : null;
  const enrollment =
    kind === "payments" ? (state.enrollments || []).find((e) => e.id === payment.iscrizione) : null;
  const userId = membership?.utente || enrollment?.utente;
  const courseId = enrollment?.corso || "";
  const user = (state.users || []).find((u) => u.id === userId);
  const course = (state.courses || []).find((c) => c.id === courseId);
  if (!payment.id || !user || (kind === "payments" && (!enrollment || !course))) return null;
  return {
    ...payment,
    id: kind + ":" + payment.id,
    originalId: payment.id,
    collection: kind,
    origin: "Pagamento Artyou",
    tipo: kind === "membershipPayments" ? "Tesseramento" : "rinnovo corso",
    utente: userId,
    corso: courseId,
    nome: kind === "membershipPayments" ? "Tesseramento" : course?.nome || "Quota corso",
    nomeUtente: user.nome,
    registratoDa: payment.registratoDa
      ? (state.users || []).find((u) => u.id === payment.registratoDa)?.nome || payment.registratoDa
      : "—",
  };
}

export function financialReceipts(state) {
  const rows = [];
  const issues = [];
  let tests = 0;
  const seen = new Set();
  for (const kind of paymentKinds) {
    for (const payment of state[kind] || []) {
      const key = kind + ":" + payment.id;
      if (!payment.id || seen.has(key)) {
        issues.push({ id: key, reason: "ID pagamento mancante o duplicato" });
        continue;
      }
      seen.add(key);
      if (payment.metodo === "Stripe test") {
        tests++;
        continue;
      }
      const row = paymentReceipt(state, kind, payment);
      const amount = receiptCents(payment);
      if (!row || !validDate(payment.data) || amount === null || amount <= 0) {
        issues.push({ id: key, reason: "Pagamento con riferimenti, data o importo non validi" });
        continue;
      }
      rows.push({ ...row, amount, linked: kind === "membershipPayments" || Boolean(row.corso) });
    }
  }
  return { rows, issues, pending: [], duplicates: [], tests, added: rows.length };
}

function snapshotFinance(state, receipts, filter = {}) {
  const { from = "", to = "" } = filter;
  if ((from && !validDate(from)) || (to && !validDate(to)) || (from && to && from > to))
    throw Error("Intervallo non valido");
  const rows = [];
  const issues = [];
  const months = new Map();
  const inPeriod = (date) => (!from || date >= from) && (!to || date <= to);
  const month = (date) => {
    const key = date.slice(0, 7);
    if (!months.has(key)) months.set(key, { month: key, incoming: 0, outgoing: 0, net: 0 });
    return months.get(key);
  };

  for (const receipt of receipts) {
    if (!validDate(receipt.data) || !Number.isSafeInteger(receipt.amount) || receipt.amount <= 0) {
      issues.push({ id: receipt.id, reason: "Data o importo del pagamento non valido" });
      continue;
    }
    if (!inPeriod(receipt.data)) continue;
    rows.push(receipt);
    month(receipt.data).incoming += receipt.amount;
  }

  const expenses = (state.expenses || []).filter((expense) => {
    if (!validDate(expense.data) || receiptCents(expense) === null) {
      issues.push({ id: expense.id, reason: "Spesa non valida" });
      return false;
    }
    return inPeriod(expense.data);
  });
  for (const expense of expenses.filter((expense) => expense.tipo === "Generale"))
    month(expense.data).outgoing += receiptCents(expense);

  const courses = (state.courses || []).map((course) => {
    const courseReceipts = rows.filter((row) => row.collection === "payments" && row.corso === course.id);
    const incoming = courseReceipts.reduce((total, row) => total + row.amount, 0);
    let outgoing = 0;
    for (const expense of expenses) {
      const refs = expense.corsi || (expense.corso ? [expense.corso] : []);
      if (expense.tipo === "Per Corso" && refs.includes(course.id)) {
        const sorted = [...new Set(refs)].sort();
        const amount = receiptCents(expense);
        outgoing +=
          Math.floor(amount / sorted.length) + (sorted.indexOf(course.id) < amount % sorted.length ? 1 : 0);
      }
    }
    for (const row of [...(state.refunds || []), ...(state.transfers || [])])
      if (row.corso === course.id && validDate(row.data) && inPeriod(row.data) && receiptCents(row) !== null)
        outgoing += receiptCents(row);
    return { id: course.id, incoming, outgoing, net: incoming - outgoing, receipts: courseReceipts };
  });

  const monthly = [...months.values()]
    .sort((a, b) => b.month.localeCompare(a.month))
    .map((row) => ({ ...row, net: row.incoming - row.outgoing }));
  const incoming = monthly.reduce((total, row) => total + row.incoming, 0);
  const outgoing = monthly.reduce((total, row) => total + row.outgoing, 0);
  const unlinked = rows.filter((row) => row.collection === "payments" && !row.linked);
  return { rows, monthly, courses, incoming, outgoing, net: incoming - outgoing, unlinked, issues };
}

export function importedFinanceCSV(report) {
  const cell = (value) =>
    '"' +
    String(value ?? "")
      .replace(/^[=+@\-\t\r]/, "'$&")
      .replaceAll('"', '""') +
    '"';
  return (
    "\uFEFF" +
    [
      ["Tipo", "Nome", "Corso ID", "Data", "Metodo", "Importo EUR", "Utente", "Registrato da", "Collegamento corso", "Origine"],
      ...report.rows.map((row) => [
        row.tipo,
        row.nome,
        row.linked ? row.corso : "",
        row.data,
        row.metodo,
        (row.amount / 100).toFixed(2),
        row.nomeUtente || row.utente,
        row.registratoDa,
        row.linked ? "Verificato" : "Da verificare",
        row.origin || "Artyou",
      ]),
    ]
      .map((row) => row.map(cell).join(";"))
      .join("\r\n")
  );
}

export function importedFinance(state, filter = {}) {
  const unified = financialReceipts(state);
  const unique = (kind) => {
    const seen = new Set();
    return (state[kind] || []).filter((row) => {
      if (seen.has(row.id)) {
        unified.issues.push({ id: row.id, reason: "Movimento duplicato escluso: " + kind });
        return false;
      }
      seen.add(row.id);
      return true;
    });
  };
  const prepared = {
    ...state,
    expenses: unique("expenses"),
    refunds: unique("refunds"),
    transfers: unique("transfers"),
  };
  const report = snapshotFinance(prepared, unified.rows, filter);
  const inPeriod = (date) => (!filter.from || date >= filter.from) && (!filter.to || date <= filter.to);
  const monthly = new Map(report.monthly.map((row) => [row.month, { ...row }]));
  let unallocated = 0;
  for (const kind of ["expenses", "refunds", "transfers"]) {
    for (const row of prepared[kind]) {
      if (!validDate(row.data) || receiptCents(row) === null) continue;
      if (!inPeriod(row.data)) continue;
      if (kind === "expenses" && row.tipo === "Generale") continue;
      if (kind === "expenses" && row.tipo !== "Per Corso") {
        unified.issues.push({ id: row.id, reason: "Tipo spesa da classificare" });
        continue;
      }
      const key = row.data.slice(0, 7);
      if (!monthly.has(key)) monthly.set(key, { month: key, incoming: 0, outgoing: 0, net: 0 });
      monthly.get(key).outgoing += receiptCents(row);
      const refs = kind === "expenses" ? row.corsi || (row.corso ? [row.corso] : []) : row.corso ? [row.corso] : [];
      if (!refs.length || refs.some((id) => !(state.courses || []).some((course) => course.id === id)))
        unallocated += receiptCents(row);
    }
  }
  report.monthly = [...monthly.values()]
    .sort((a, b) => b.month.localeCompare(a.month))
    .map((row) => ({ ...row, net: row.incoming - row.outgoing }));
  report.outgoing = report.monthly.reduce((total, row) => total + row.outgoing, 0);
  report.net = report.incoming - report.outgoing;
  report.issues.push(...unified.issues);
  report.pending = [];
  report.duplicates = [];
  report.testPayments = unified.tests;
  report.newPayments = unified.added;
  report.historicalIncoming = 0;
  report.newIncoming = report.incoming;
  report.unallocatedOutgoing = unallocated;
  report.importedWarnings = [];
  report.source = "Pagamenti registrati nel Gestionale Artyou";
  return report;
}
