import { validDate } from "./dues.js";
function snapshotFinance(state, filter = {}) {
  const { from = "", to = "" } = filter;
  if ((from && !validDate(from)) || (to && !validDate(to)) || (from && to && from > to))
    throw Error("Intervallo non valido");
  const rows = [],
    issues = [],
    months = new Map(),
    ids = new Set(),
    stripeIds = new Set();
  const inPeriod = (d) => (!from || d >= from) && (!to || d <= to),
    amount = (r) => receiptCents(r);
  const month = (d) => {
    const key = d.slice(0, 7);
    if (!months.has(key)) months.set(key, { month: key, incoming: 0, outgoing: 0, net: 0 });
    return months.get(key);
  };
  for (const r of state.ledger || []) {
    if (!validDate(r.data) || amount(r) === null) {
      issues.push({ id: r.id, reason: "Data o importo non valido" });
      continue;
    }
    if (!inPeriod(r.data)) continue;
    if (ids.has(r.id) || (r.stripeID && stripeIds.has(r.stripeID))) {
      issues.push({ id: r.id, reason: "Movimento duplicato escluso" });
      continue;
    }
    ids.add(r.id);
    if (r.stripeID) stripeIds.add(r.stripeID);
    if (r.metodo === "Stripe test") continue;
    const type = String(r.tipo || "").toLowerCase();
    if (!["tesseramento", "nuovo corso", "rinnovo corso"].includes(type)) {
      issues.push({ id: r.id, reason: "Tipo movimento da classificare" });
      continue;
    }
    const linked = type !== "tesseramento" && state.courses.some((c) => c.id === r.corso);
    const row = { ...r, amount: amount(r), linked };
    rows.push(row);
    month(r.data).incoming += row.amount;
  }
  const expenses = (state.expenses || []).filter((r) => {
    if (!validDate(r.data) || amount(r) === null) {
      issues.push({ id: r.id, reason: "Spesa non valida" });
      return false;
    }
    return inPeriod(r.data);
  });
  for (const e of expenses.filter((e) => e.tipo === "Generale")) month(e.data).outgoing += amount(e);
  const monthly = [...months.values()]
    .sort((a, b) => b.month.localeCompare(a.month))
    .map((m) => ({ ...m, net: m.incoming - m.outgoing }));
  const courses = state.courses.map((c) => {
    const receipts = rows.filter((r) => r.linked && r.corso === c.id),
      incoming = receipts.reduce((n, r) => n + r.amount, 0);
    let outgoing = 0;
    for (const e of expenses) {
      const refs = e.corsi || (e.corso ? [e.corso] : []);
      if (e.tipo === "Per Corso" && refs.includes(c.id)) {
        const sorted = [...new Set(refs)].sort();
        outgoing +=
          Math.floor(amount(e) / sorted.length) + (sorted.indexOf(c.id) < amount(e) % sorted.length ? 1 : 0);
      }
    }
    for (const r of [...(state.refunds || []), ...(state.transfers || [])])
      if (r.corso === c.id && validDate(r.data) && inPeriod(r.data) && amount(r) !== null)
        outgoing += amount(r);
    return { id: c.id, incoming, outgoing, net: incoming - outgoing, receipts };
  });
  const incoming = monthly.reduce((n, m) => n + m.incoming, 0),
    outgoing = monthly.reduce((n, m) => n + m.outgoing, 0),
    unlinked = rows.filter((r) => String(r.tipo).toLowerCase() !== "tesseramento" && !r.linked);
  return {
    rows,
    monthly,
    courses,
    incoming,
    outgoing,
    net: incoming - outgoing,
    unlinked,
    issues,
    newPayments: (state.payments || []).length + (state.membershipPayments || []).length,
    source: state.importMetadata?.origine || "Archivio dei movimenti importati",
  };
}
export function importedFinanceCSV(report) {
  const cell = (v) =>
    '"' +
    String(v ?? "")
      .replace(/^[=+@\-\t\r]/, "'$&")
      .replaceAll('"', '""') +
    '"';
  return (
    "\uFEFF" +
    [
      [
        "Tipo",
        "Nome",
        "Corso ID",
        "Data",
        "Metodo",
        "Importo EUR",
        "Utente",
        "Registrato da",
        "Collegamento corso",
        "Origine",
      ],
      ...report.rows.map((r) => [
        r.tipo,
        r.nome,
        r.linked ? r.corso : "",
        r.data,
        r.metodo,
        (r.amount / 100).toFixed(2),
        r.nomeUtente || r.utente,
        r.registratoDa,
        r.linked
          ? "Verificato"
          : String(r.tipo).toLowerCase() === "tesseramento"
            ? "Non applicabile"
            : "Da riconciliare",
        r.origin || "Importato",
      ]),
    ]
      .map((r) => r.map(cell).join(";"))
      .join("\r\n")
  );
}

const paymentKinds = ["payments", "membershipPayments"];
const cashMethod = (value) =>
  ({ cash: "cash", contanti: "cash", bank_transfer: "bank", bonifico: "bank", stripe: "stripe" })[
    String(value || "").toLowerCase()
  ] || String(value || "").toLowerCase();
const receiptCents = (row) => {
  const value = row?.importo;
  if (!["number", "string"].includes(typeof value) || (typeof value === "string" && !value.trim()))
    return null;
  const n = Number(value),
    c = Math.round(n * 100);
  return Number.isFinite(n) && Number.isSafeInteger(c) && Math.abs(n * 100 - c) < 1e-6 && c >= 0 ? c : null;
};
function paymentReceipt(state, kind, p) {
  const card =
    kind === "membershipPayments" ? (state.memberships || []).find((m) => m.id === p.tessera) : null;
  const enrollment =
    kind === "payments" ? (state.enrollments || []).find((e) => e.id === p.iscrizione) : null;
  const user = card?.utente || enrollment?.utente,
    course = enrollment?.corso || "";
  if (
    !user ||
    !(state.users || []).some((u) => u.id === user) ||
    (kind === "payments" && !(state.courses || []).some((c) => c.id === course))
  )
    return null;
  return {
    ...p,
    id: kind + ":" + p.id,
    originalId: p.id,
    collection: kind,
    origin: "Nuovo pagamento",
    tipo: kind === "membershipPayments" ? "Tesseramento" : "rinnovo corso",
    utente: user,
    corso: course,
    nome: kind === "membershipPayments" ? "Tesseramento" : state.courses.find((c) => c.id === course)?.nome,
    nomeUtente: state.users.find((u) => u.id === user)?.nome,
    registratoDa: p.registratoDa
      ? state.users.find((u) => u.id === p.registratoDa)?.nome || p.registratoDa
      : "—",
  };
}
export function financialReceipts(state) {
  const imported = (state.ledger || []).map((r) => ({ ...r, origin: "Importato" })),
    rows = [...imported],
    issues = [],
    pending = [],
    duplicates = [];
  let tests = 0,
    added = 0;
  const external = new Map();
  for (const row of imported)
    if (row.stripeID && !external.has(row.stripeID)) external.set(row.stripeID, row);
  const seen = new Set();
  for (const kind of paymentKinds)
    for (const p of state[kind] || []) {
      const key = kind + ":" + p.id;
      if (seen.has(key)) {
        issues.push({ id: key, reason: "ID nuovo pagamento duplicato" });
        continue;
      }
      seen.add(key);
      if (p.metodo === "Stripe test") {
        tests++;
        continue;
      }
      const row = paymentReceipt(state, kind, p);
      if (!row || !p.id || !validDate(p.data) || receiptCents(p) === null || receiptCents(p) === 0) {
        issues.push({ id: key, reason: "Nuovo pagamento con riferimenti, data o importo non validi" });
        continue;
      }
      const match = p.stripeID ? external.get(p.stripeID) : null;
      if (match) {
        if (receiptCents(match) === receiptCents(row) && (!match.utente || match.utente === row.utente)) {
          duplicates.push({ key, ledgerId: match.id, reason: "Identificatore di pagamento già presente" });
        } else issues.push({ id: key, reason: "Identificatore pagamento condiviso con dati discordanti" });
        continue;
      }
      const decision = (state.financialDecisions || []).find((d) => d.id === key);
      if (decision?.mode === "linked") {
        const linked = imported.find((r) => r.id === decision.ledgerId);
        if (linked && sameReceipt(linked, row)) {
          duplicates.push({
            key,
            ledgerId: linked.id,
            reason: "Collegamento verificato dall’amministratore",
          });
          continue;
        }
        issues.push({ id: key, reason: "Collegamento al movimento importato non più valido" });
        continue;
      }
      const candidates = imported.filter((r) => sameReceipt(r, row));
      if (candidates.length && decision?.mode !== "additional") {
        pending.push({
          key,
          collection: kind,
          paymentId: p.id,
          row,
          candidates: candidates.map((r) => r.id),
        });
        continue;
      }
      rows.push(row);
      added++;
      if (p.stripeID) external.set(p.stripeID, row);
    }
  return { rows, issues, pending, duplicates, tests, added };
}
function sameReceipt(a, b) {
  return Boolean(
    a.utente &&
      a.utente === b.utente &&
      a.data === b.data &&
      receiptCents(a) === receiptCents(b) &&
      cashMethod(a.metodo) === cashMethod(b.metodo) &&
      (String(a.tipo).toLowerCase() === "tesseramento") ===
        (String(b.tipo).toLowerCase() === "tesseramento") &&
      (!a.corso || !b.corso || a.corso === b.corso),
  );
}
// Metadata coincidences are review hints only: independent receipts remain included.
function importedReceiptWarnings(rows) {
  const groups = new Map(),
    norm = (v) =>
      String(v || "")
        .trim()
        .replace(/\s+/g, " ")
        .toLowerCase();
  for (const row of rows) {
    const method = cashMethod(row.metodo),
      type = norm(row.tipo),
      course = type === "tesseramento" ? "membership" : row.corso || norm(row.nome);
    if (
      row.origin !== "Importato" ||
      row.stripeID ||
      !row.utente ||
      !course ||
      !["cash", "bank"].includes(method)
    )
      continue;
    const key = JSON.stringify([row.utente, row.data, row.amount, method, type, course]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return [...groups.values()]
    .filter((group) => group.length > 1)
    .map((rows) => ({ rows, additionalAmount: rows[0].amount * (rows.length - 1) }));
}
export function importedFinance(state, filter = {}) {
  const unified = financialReceipts(state);
  const unique = (kind) => {
    const seen = new Set();
    return (state[kind] || []).filter((r) => {
      if (seen.has(r.id)) {
        unified.issues.push({ id: r.id, reason: "Uscita duplicata esclusa: " + kind });
        return false;
      }
      seen.add(r.id);
      return true;
    });
  };
  const prepared = {
    ...state,
    ledger: unified.rows,
    expenses: unique("expenses"),
    refunds: unique("refunds"),
    transfers: unique("transfers"),
  };
  const report = snapshotFinance(prepared, filter),
    historical = snapshotFinance({ ...state, payments: [], membershipPayments: [] }, filter);
  const inPeriod = (d) => (!filter.from || d >= filter.from) && (!filter.to || d <= filter.to);
  const monthly = new Map(report.monthly.map((r) => [r.month, { ...r }]));
  let unallocated = 0;
  for (const kind of ["expenses", "refunds", "transfers"])
    for (const r of prepared[kind]) {
      if (kind === "expenses" && r.tipo === "Generale") continue;
      const c = receiptCents(r);
      if (!validDate(r.data) || c === null) {
        unified.issues.push({ id: r.id, reason: "Uscita con data o importo non valido" });
        continue;
      }
      if (!inPeriod(r.data)) continue;
      if (kind === "expenses" && r.tipo !== "Per Corso") {
        unified.issues.push({ id: r.id, reason: "Tipo spesa da classificare" });
        continue;
      }
      const key = r.data.slice(0, 7);
      if (!monthly.has(key)) monthly.set(key, { month: key, incoming: 0, outgoing: 0, net: 0 });
      monthly.get(key).outgoing += c;
      const refs = kind === "expenses" ? r.corsi || (r.corso ? [r.corso] : []) : r.corso ? [r.corso] : [];
      if (!refs.length || refs.some((id) => !(state.courses || []).some((course) => course.id === id)))
        unallocated += c;
    }
  report.monthly = [...monthly.values()]
    .sort((a, b) => b.month.localeCompare(a.month))
    .map((r) => ({ ...r, net: r.incoming - r.outgoing }));
  report.outgoing = report.monthly.reduce((n, r) => n + r.outgoing, 0);
  report.net = report.incoming - report.outgoing;
  report.issues.push(...unified.issues);
  report.pending = unified.pending.filter((p) => inPeriod(p.row.data));
  report.duplicates = unified.duplicates;
  report.testPayments = unified.tests;
  report.newPayments = unified.added;
  report.historicalIncoming = historical.incoming;
  report.newIncoming = report.rows
    .filter((r) => r.origin === "Nuovo pagamento")
    .reduce((n, r) => n + r.amount, 0);
  report.unallocatedOutgoing = unallocated;
  report.importedWarnings = importedReceiptWarnings(report.rows);
  return report;
}
