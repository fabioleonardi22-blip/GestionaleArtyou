// Generato da scripts/build-preview.mjs: non modificare a mano.
var __getOwnPropNames = Object.getOwnPropertyNames;
var __esm = (fn, res) => function __init() {
  return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
};

// public/demo-access.js
function allowed(actor, roles) {
  if (!roles.includes(actor.ruolo)) fail(403, "Operazione non consentita per questo ruolo");
}
function visibleState(state, actor) {
  if (actor.ruolo === "Amministratore") return state;
  const ownCourses = new Set(state.enrollments.filter((e) => e.utente === actor.id).map((e) => e.corso));
  const courses = state.courses.filter(
    (c) => actor.ruolo === "Docente" ? c.docente === actor.id : c.stato === "Pubblicato" && !c.cestinato || ownCourses.has(c.id)
  ).map((c) => {
    const projected = {
      ...c,
      docenteNome: state.users.find((u) => u.id === c.docente)?.nome || c.docenteFonte || ""
    };
    if (c.readOnly && Number.isInteger(c.postiRimanentiFonte) && c.postiRimanentiFonte >= 0)
      projected.disponibilita = { rimanenti: c.postiRimanentiFonte, fonte: "Export InfinityMundi" };
    else if (!state.importMetadata || state.importMetadata.iscrizioniComplete === true)
      projected.disponibilita = {
        rimanenti: Math.max(
          0,
          Number(c.posti) - state.enrollments.filter((e) => e.corso === c.id && !e.sospesa).length
        ),
        fonte: "Archivio verificato"
      };
    else projected.disponibilita = null;
    return projected;
  });
  const courseIds = new Set(courses.map((c) => c.id));
  const enrollments = state.enrollments.filter(
    (e) => actor.ruolo === "Docente" ? courseIds.has(e.corso) : e.utente === actor.id
  );
  const enrollmentIds = new Set(enrollments.map((e) => e.id));
  const enrolledCourses = new Set(enrollments.map((e) => e.corso));
  const lessons = state.lessons.filter(
    (l) => (actor.ruolo === "Docente" ? courseIds : enrolledCourses).has(l.corso)
  );
  const lessonIds = new Set(lessons.map((l) => l.id));
  const studentIds = new Set(enrollments.map((e) => e.utente));
  studentIds.add(actor.id);
  return {
    sourceCoverage: {
      updatedAt: state.importMetadata?.ultimoAggiornamento || null,
      enrollmentsComplete: !state.importMetadata || state.importMetadata.iscrizioniComplete === true,
      attendanceComplete: state.importMetadata?.presenzeComplete === true
    },
    membershipPayments: (state.membershipPayments || []).filter(
      (p) => state.memberships.some((m) => m.id === p.tessera && m.utente === actor.id)
    ),
    users: state.users.filter((u) => studentIds.has(u.id)).map(
      (u) => u.id === actor.id ? { ...u } : {
        id: u.id,
        nome: u.nome,
        ruolo: u.ruolo,
        anno: u.anno,
        ...actor.ruolo === "Docente" && u.email ? { email: u.email } : {}
      }
    ),
    courses,
    enrollments,
    lessons,
    attendance: state.attendance.filter((a) => lessonIds.has(a.lezione) && enrollmentIds.has(a.iscrizione)),
    payments: state.payments.filter((p) => enrollmentIds.has(p.iscrizione)),
    memberships: state.memberships.filter((m) => m.utente === actor.id),
    campaigns: state.campaigns.filter(
      (c) => c.stato === "Pubblicata" || state.memberships.some((m) => m.utente === actor.id && m.campagna === c.id)
    ),
    documentRequirements: (state.documentRequirements || []).filter((r) => r.attivo !== false),
    documents: (state.documents || []).filter((d) => d.utente === actor.id).map(({ blobPath, ...d }) => d)
  };
}
function checkTeacherCourse(state, actor, courseId) {
  allowed(actor, ["Docente", "Amministratore"]);
  if (actor.ruolo === "Docente" && !state.courses.some((c) => c.id === courseId && c.docente === actor.id))
    fail(403, "Corso non assegnato al docente");
}
var HttpError, fail;
var init_demo_access = __esm({
  "public/demo-access.js"() {
    HttpError = class extends Error {
      constructor(status, message) {
        super(message);
        this.status = status;
      }
    };
    fail = (status, message) => {
      throw new HttpError(status, message);
    };
  }
});

// public/dues.js
function validDate(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value + "T12:00:00Z")) && (/* @__PURE__ */ new Date(value + "T12:00:00Z")).toISOString().slice(0, 10) === value;
}
function euroCents(value) {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null;
  const result = Math.round(value * 100);
  return Number.isSafeInteger(result) && result > 0 && result <= 1e12 ? result : null;
}
function isReferencePayment(p) {
  const tag = String(p?.fonte || "") + " " + String(p?.origin || "");
  return String(p?.id || "").startsWith("im-pay-") || /infinity\s*mundi/i.test(tag);
}
function installmentSchedule(state, enrollment) {
  if (enrollment.sospesa)
    return unavailable("Iscrizione sospesa: verificare le quote prima di calcolare il saldo.");
  if (enrollment.scadenze !== void 0) {
    if (!Array.isArray(enrollment.scadenze) || !enrollment.scadenze.length || enrollment.scadenze.length > 120)
      return unavailable("Piano registrato non valido.");
    const seen2 = /* @__PURE__ */ new Set(), rows2 = [];
    for (const r of enrollment.scadenze) {
      if (!r || !validDate(r.data) || euroCents(r.importo) === null || seen2.has(r.data))
        return unavailable("Piano registrato non valido.");
      seen2.add(r.data);
      rows2.push({ data: r.data, amount: euroCents(r.importo) });
    }
    rows2.sort((a, b) => a.data.localeCompare(b.data));
    return { available: true, source: "Registrato", rows: rows2 };
  }
  const c = state.courses.find((c2) => c2.id === enrollment.corso), plan = {
    Mensile: ["mensile", 1, 120],
    "Annuale (3 rate)": ["treRate", 3, 3],
    "Annuale (1 rata)": ["annuale", 12, 1]
  }[enrollment.piano];
  if (!c || !plan || !validDate(enrollment.inizio) || !validDate(c.inizio) || !validDate(c.fine) || enrollment.inizio < c.inizio || enrollment.inizio > c.fine)
    return unavailable("Date o piano di pagamento da verificare.");
  const amount = euroCents(c[plan[0]]);
  if (amount === null) return unavailable("Prezzo del piano da verificare.");
  const origin = /* @__PURE__ */ new Date(enrollment.inizio + "T12:00:00Z"), rows = [];
  for (let i = 0; i < plan[2]; i++) {
    const d = new Date(Date.UTC(origin.getUTCFullYear(), origin.getUTCMonth() + i * plan[1], 1, 12));
    d.setUTCDate(
      Math.min(
        origin.getUTCDate(),
        new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()
      )
    );
    const data = d.toISOString().slice(0, 10);
    if (data > c.fine) break;
    rows.push({ data, amount });
  }
  return rows.length ? { available: true, source: "Stimato", rows } : unavailable("Nessuna quota calcolabile.");
}
function enrollmentDues(state, enrollment, asOf) {
  if (!validDate(asOf)) return unavailable("Data di riferimento non valida.");
  const schedule = installmentSchedule(state, enrollment);
  if (!schedule.available) return schedule;
  const payments = (state.payments || []).filter(
    (p) => p.iscrizione === enrollment.id && !isReferencePayment(p)
  );
  if (payments.some((p) => !validDate(p.data) || euroCents(p.importo) === null))
    return unavailable("Pagamenti con data o importo da verificare.");
  const totalPaid = payments.filter((p) => p.data <= asOf).reduce((n, p) => n + euroCents(p.importo), 0);
  let budget = totalPaid;
  const rows = schedule.rows.map((r, index) => {
    const paid = Math.min(r.amount, budget);
    budget -= paid;
    const remaining2 = r.amount - paid, late = remaining2 > 0 && r.data < asOf;
    return {
      ...r,
      number: index + 1,
      paid,
      remaining: remaining2,
      late,
      status: remaining2 === 0 ? "Saldata" : late ? paid ? "Parziale · scaduta" : "Scaduta" : paid ? "Parziale" : r.data === asOf ? "In scadenza" : "Da pagare"
    };
  });
  const expected = rows.reduce((n, r) => n + r.amount, 0), remaining = rows.reduce((n, r) => n + r.remaining, 0), overdue = rows.filter((r) => r.late).reduce((n, r) => n + r.remaining, 0), due = rows.filter((r) => r.data <= asOf).reduce((n, r) => n + r.amount, 0);
  return {
    available: true,
    source: schedule.source,
    rows,
    expected,
    totalPaid,
    remaining,
    overdue,
    due,
    credit: budget,
    next: rows.find((r) => r.remaining > 0) || null
  };
}
var unavailable;
var init_dues = __esm({
  "public/dues.js"() {
    unavailable = (reason) => ({ available: false, reason, rows: [] });
  }
});

// public/imported-finance.js
function snapshotFinance(state, filter = {}) {
  const { from = "", to = "" } = filter;
  if (from && !validDate(from) || to && !validDate(to) || from && to && from > to)
    throw Error("Intervallo non valido");
  const rows = [], issues = [], months = /* @__PURE__ */ new Map(), ids = /* @__PURE__ */ new Set(), stripeIds = /* @__PURE__ */ new Set();
  const inPeriod = (d) => (!from || d >= from) && (!to || d <= to), amount = (r) => receiptCents(r);
  const month = (d) => {
    const key2 = d.slice(0, 7);
    if (!months.has(key2)) months.set(key2, { month: key2, incoming: 0, outgoing: 0, net: 0 });
    return months.get(key2);
  };
  for (const r of state.ledger || []) {
    if (!validDate(r.data) || amount(r) === null) {
      issues.push({ id: r.id, reason: "Data o importo non valido" });
      continue;
    }
    if (!inPeriod(r.data)) continue;
    if (ids.has(r.id) || r.stripeID && stripeIds.has(r.stripeID)) {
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
  for (const e of expenses.filter((e2) => e2.tipo === "Generale")) month(e.data).outgoing += amount(e);
  const monthly = [...months.values()].sort((a, b) => b.month.localeCompare(a.month)).map((m) => ({ ...m, net: m.incoming - m.outgoing }));
  const courses = state.courses.map((c) => {
    const receipts = rows.filter((r) => r.linked && r.corso === c.id), incoming2 = receipts.reduce((n, r) => n + r.amount, 0);
    let outgoing2 = 0;
    for (const e of expenses) {
      const refs = e.corsi || (e.corso ? [e.corso] : []);
      if (e.tipo === "Per Corso" && refs.includes(c.id)) {
        const sorted = [...new Set(refs)].sort();
        outgoing2 += Math.floor(amount(e) / sorted.length) + (sorted.indexOf(c.id) < amount(e) % sorted.length ? 1 : 0);
      }
    }
    for (const r of [...state.refunds || [], ...state.transfers || []])
      if (r.corso === c.id && validDate(r.data) && inPeriod(r.data) && amount(r) !== null)
        outgoing2 += amount(r);
    return { id: c.id, incoming: incoming2, outgoing: outgoing2, net: incoming2 - outgoing2, receipts };
  });
  const incoming = monthly.reduce((n, m) => n + m.incoming, 0), outgoing = monthly.reduce((n, m) => n + m.outgoing, 0), unlinked = rows.filter((r) => String(r.tipo).toLowerCase() !== "tesseramento" && !r.linked);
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
    source: state.importMetadata?.origine || "Archivio dei movimenti importati"
  };
}
function importedFinanceCSV(report) {
  const cell = (v) => '"' + String(v ?? "").replace(/^[=+@\-\t\r]/, "'$&").replaceAll('"', '""') + '"';
  return "\uFEFF" + [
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
      "Origine"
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
      r.linked ? "Verificato" : String(r.tipo).toLowerCase() === "tesseramento" ? "Non applicabile" : "Da riconciliare",
      r.origin || "Importato"
    ])
  ].map((r) => r.map(cell).join(";")).join("\r\n");
}
function paymentReceipt(state, kind, p) {
  const card = kind === "membershipPayments" ? (state.memberships || []).find((m) => m.id === p.tessera) : null;
  const enrollment = kind === "payments" ? (state.enrollments || []).find((e) => e.id === p.iscrizione) : null;
  const user = card?.utente || enrollment?.utente, course = enrollment?.corso || "";
  if (!user || !(state.users || []).some((u) => u.id === user) || kind === "payments" && !(state.courses || []).some((c) => c.id === course))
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
    registratoDa: p.registratoDa ? state.users.find((u) => u.id === p.registratoDa)?.nome || p.registratoDa : "—"
  };
}
function financialReceipts(state) {
  const imported = (state.ledger || []).map((r) => ({ ...r, origin: "Importato" })), rows = [...imported], issues = [], pending = [], duplicates = [];
  let tests = 0, added = 0;
  const external = /* @__PURE__ */ new Map();
  for (const row of imported)
    if (row.stripeID && !external.has(row.stripeID)) external.set(row.stripeID, row);
  const seen2 = /* @__PURE__ */ new Set();
  for (const kind of paymentKinds)
    for (const p of state[kind] || []) {
      const key2 = kind + ":" + p.id;
      if (seen2.has(key2)) {
        issues.push({ id: key2, reason: "ID nuovo pagamento duplicato" });
        continue;
      }
      seen2.add(key2);
      if (p.metodo === "Stripe test") {
        tests++;
        continue;
      }
      const row = paymentReceipt(state, kind, p);
      if (!row || !p.id || !validDate(p.data) || receiptCents(p) === null || receiptCents(p) === 0) {
        issues.push({ id: key2, reason: "Nuovo pagamento con riferimenti, data o importo non validi" });
        continue;
      }
      const match = p.stripeID ? external.get(p.stripeID) : null;
      if (match) {
        if (receiptCents(match) === receiptCents(row) && (!match.utente || match.utente === row.utente)) {
          duplicates.push({ key: key2, ledgerId: match.id, reason: "Identificatore di pagamento già presente" });
        } else issues.push({ id: key2, reason: "Identificatore pagamento condiviso con dati discordanti" });
        continue;
      }
      const decision = (state.financialDecisions || []).find((d) => d.id === key2);
      if (decision?.mode === "linked") {
        const linked = imported.find((r) => r.id === decision.ledgerId);
        if (linked && sameReceipt(linked, row)) {
          duplicates.push({
            key: key2,
            ledgerId: linked.id,
            reason: "Collegamento verificato dall’amministratore"
          });
          continue;
        }
        issues.push({ id: key2, reason: "Collegamento al movimento importato non più valido" });
        continue;
      }
      const candidates = imported.filter((r) => sameReceipt(r, row));
      if (candidates.length && decision?.mode !== "additional") {
        pending.push({
          key: key2,
          collection: kind,
          paymentId: p.id,
          row,
          candidates: candidates.map((r) => r.id)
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
    a.utente && a.utente === b.utente && a.data === b.data && receiptCents(a) === receiptCents(b) && cashMethod(a.metodo) === cashMethod(b.metodo) && String(a.tipo).toLowerCase() === "tesseramento" === (String(b.tipo).toLowerCase() === "tesseramento") && (!a.corso || !b.corso || a.corso === b.corso)
  );
}
function importedReceiptWarnings(rows) {
  const groups = /* @__PURE__ */ new Map(), norm = (v) => String(v || "").trim().replace(/\s+/g, " ").toLowerCase();
  for (const row of rows) {
    const method = cashMethod(row.metodo), type = norm(row.tipo), course = type === "tesseramento" ? "membership" : row.corso || norm(row.nome);
    if (row.origin !== "Importato" || row.stripeID || !row.utente || !course || !["cash", "bank"].includes(method))
      continue;
    const key2 = JSON.stringify([row.utente, row.data, row.amount, method, type, course]);
    if (!groups.has(key2)) groups.set(key2, []);
    groups.get(key2).push(row);
  }
  return [...groups.values()].filter((group) => group.length > 1).map((rows2) => ({ rows: rows2, additionalAmount: rows2[0].amount * (rows2.length - 1) }));
}
function importedFinance(state, filter = {}) {
  const unified = financialReceipts(state);
  const unique = (kind) => {
    const seen2 = /* @__PURE__ */ new Set();
    return (state[kind] || []).filter((r) => {
      if (seen2.has(r.id)) {
        unified.issues.push({ id: r.id, reason: "Uscita duplicata esclusa: " + kind });
        return false;
      }
      seen2.add(r.id);
      return true;
    });
  };
  const prepared = {
    ...state,
    ledger: unified.rows,
    expenses: unique("expenses"),
    refunds: unique("refunds"),
    transfers: unique("transfers")
  };
  const report = snapshotFinance(prepared, filter), historical = snapshotFinance({ ...state, payments: [], membershipPayments: [] }, filter);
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
      const key2 = r.data.slice(0, 7);
      if (!monthly.has(key2)) monthly.set(key2, { month: key2, incoming: 0, outgoing: 0, net: 0 });
      monthly.get(key2).outgoing += c;
      const refs = kind === "expenses" ? r.corsi || (r.corso ? [r.corso] : []) : r.corso ? [r.corso] : [];
      if (!refs.length || refs.some((id) => !(state.courses || []).some((course) => course.id === id)))
        unallocated += c;
    }
  report.monthly = [...monthly.values()].sort((a, b) => b.month.localeCompare(a.month)).map((r) => ({ ...r, net: r.incoming - r.outgoing }));
  report.outgoing = report.monthly.reduce((n, r) => n + r.outgoing, 0);
  report.net = report.incoming - report.outgoing;
  report.issues.push(...unified.issues);
  report.pending = unified.pending.filter((p) => inPeriod(p.row.data));
  report.duplicates = unified.duplicates;
  report.testPayments = unified.tests;
  report.newPayments = unified.added;
  report.historicalIncoming = historical.incoming;
  report.newIncoming = report.rows.filter((r) => r.origin === "Nuovo pagamento").reduce((n, r) => n + r.amount, 0);
  report.unallocatedOutgoing = unallocated;
  report.importedWarnings = importedReceiptWarnings(report.rows);
  return report;
}
var paymentKinds, cashMethod, receiptCents;
var init_imported_finance = __esm({
  "public/imported-finance.js"() {
    init_dues();
    paymentKinds = ["payments", "membershipPayments"];
    cashMethod = (value) => ({ cash: "cash", contanti: "cash", bank_transfer: "bank", bonifico: "bank", stripe: "stripe" })[String(value || "").toLowerCase()] || String(value || "").toLowerCase();
    receiptCents = (row) => {
      const value = row?.importo;
      if (!["number", "string"].includes(typeof value) || typeof value === "string" && !value.trim())
        return null;
      const n = Number(value), c = Math.round(n * 100);
      return Number.isFinite(n) && Number.isSafeInteger(c) && Math.abs(n * 100 - c) < 1e-6 && c >= 0 ? c : null;
    };
  }
});

// public/access-roles.js
function rolesFor(user) {
  return user?.ruolo === "Amministratore + Docente" ? ["Amministratore", "Docente"] : [user?.ruolo];
}
var accessRoles;
var init_access_roles = __esm({
  "public/access-roles.js"() {
    accessRoles = [
      "Membro",
      "Docente",
      "Amministratore",
      "Amministratore + Docente"
    ];
  }
});

// public/money-sources.js
function operationalPayments(state) {
  return (state?.payments || []).filter((p) => !isReferencePayment(p));
}
function isActiveOutgoing(kind, r) {
  if (!r || r.annullata === true) return false;
  if (kind === "transfers" && r.direzione && r.direzione !== "Associazione → Docente") return false;
  return true;
}
function activeOutgoings(state) {
  return Object.fromEntries(
    OUTGOING_KINDS.map((k) => [k, (state?.[k] || []).filter((r) => isActiveOutgoing(k, r))])
  );
}
function outgoingsReport(state, { from = "", to = "" } = {}) {
  const inPeriod = (d) => typeof d === "string" && (!from || d >= from) && (!to || d <= to);
  const cents2 = (v) => Math.round(Number(v) * 100);
  const rows = [];
  for (const kind of OUTGOING_KINDS)
    for (const r of state?.[kind] || []) {
      if (kind === "transfers" && r.direzione && r.direzione !== "Associazione → Docente") continue;
      if (!inPeriod(r.data)) continue;
      const amount = cents2(r.importo);
      if (!Number.isFinite(amount) || amount <= 0) continue;
      const tipo = kind === "refunds" ? "Rimborso docente" : kind === "transfers" ? "Compenso docente" : r.tipo === "Per Corso" ? "Spesa di corso" : "Spesa generale";
      rows.push({ ...r, kind, tipo, amount, active: isActiveOutgoing(kind, r) });
    }
  rows.sort((a, b) => String(b.data).localeCompare(String(a.data)));
  const sum = (f) => rows.filter((r) => r.active && f(r)).reduce((n, r) => n + r.amount, 0);
  return {
    rows,
    total: sum(() => true),
    general: sum((r) => r.tipo === "Spesa generale"),
    courses: sum((r) => r.tipo === "Spesa di corso"),
    teachers: sum((r) => r.kind !== "expenses"),
    rooms: sum((r) => r.kind === "expenses" && isRoom(r)),
    materials: sum((r) => r.kind === "expenses" && r.categoria === "Materiali"),
    show: sum((r) => r.kind === "expenses" && r.categoria === "Materiali spettacolo"),
    shirts: sum((r) => r.kind === "expenses" && r.categoria === "Magliette"),
    insurance: sum((r) => r.kind === "expenses" && r.categoria === "Assicurazioni"),
    otherGeneral: sum((r) => r.tipo === "Spesa generale" && !isFixed(r)),
    otherCourses: sum((r) => r.tipo === "Spesa di corso" && !isFixed(r)),
    cancelled: rows.filter((r) => !r.active).length
  };
}
function schoolFinance(state, filter = {}) {
  const report = importedFinance(
    {
      ...state,
      ...activeOutgoings(state),
      ledger: [],
      financialDecisions: [],
      payments: operationalPayments(state)
    },
    filter
  );
  report.source = "Pagamenti registrati nel gestionale";
  return report;
}
function referenceFinance(state, filter = {}) {
  const report = importedFinance({ ...state, payments: [], membershipPayments: [] }, filter);
  report.source = "InfinityMundi · solo confronto";
  return report;
}
function compareWithReference(state, filter = {}) {
  const ours = schoolFinance(state, filter), ref2 = referenceFinance(state, filter);
  const refByCourse = new Map(ref2.courses.map((c) => [c.id, c.incoming]));
  const courses = ours.courses.map((c) => {
    const course = (state.courses || []).find((x) => x.id === c.id);
    const reference = refByCourse.get(c.id) || 0;
    return {
      id: c.id,
      nome: course?.nome || c.id,
      gestionale: c.incoming,
      infinityMundi: reference,
      differenza: c.incoming - reference
    };
  }).filter((r) => r.gestionale || r.infinityMundi);
  return {
    gestionale: ours.incoming,
    infinityMundi: ref2.incoming,
    differenza: ours.incoming - ref2.incoming,
    courses,
    referenceUnlinked: ref2.unlinked.length,
    referenceUnlinkedAmount: ref2.unlinked.reduce((n, r) => n + r.amount, 0)
  };
}
function outgoingProblem(state, kind, input) {
  if (!OUTGOING_KINDS.includes(kind)) return "Tipo di uscita non valido";
  if (!validDate(input?.data)) return "Data dell'uscita non valida";
  const amount = Number(input.importo);
  if (!Number.isFinite(amount) || amount <= 0) return "Importo deve essere positivo";
  if (input.nome !== void 0 && String(input.nome).length > 200) return "Descrizione troppo lunga";
  if (input.metodo !== void 0 && !["Contanti", "Bonifico", "Carta"].includes(input.metodo))
    return "Metodo di pagamento non valido";
  if (input.annullata === true && String(input.motivoAnnullamento || "").trim().length < 4)
    return "Indica il motivo dell'annullamento";
  const courseExists = (id) => (state.courses || []).some((c) => c.id === id);
  if (kind === "expenses") {
    if (!["Generale", "Per Corso"].includes(input.tipo)) return "Tipo spesa non valido";
    if (input.tipo === "Per Corso" && (!Array.isArray(input.corsi) || !input.corsi.length || input.corsi.some((id) => !courseExists(id))))
      return "Corsi della spesa non validi";
    return null;
  }
  if (!(state.users || []).some((u) => u.id === input.docente && rolesFor(u).includes("Docente")))
    return "Docente non valido";
  if (input.corso && !courseExists(input.corso)) return "Corso non valido";
  if (kind === "transfers" && !["Associazione → Docente", "Docente → Associazione"].includes(input.direzione))
    return "Direzione trasferimento non valida";
  return null;
}
var OUTGOING_KINDS, isRoom, FIXED_CATEGORIES, isFixed;
var init_money_sources = __esm({
  "public/money-sources.js"() {
    init_imported_finance();
    init_dues();
    init_access_roles();
    OUTGOING_KINDS = ["expenses", "refunds", "transfers"];
    isRoom = (r) => r.categoria === "Costo sale" || r.categoria === "Affitto sale";
    FIXED_CATEGORIES = ["Materiali", "Materiali spettacolo", "Magliette", "Assicurazioni"];
    isFixed = (r) => isRoom(r) || FIXED_CATEGORIES.includes(r.categoria);
  }
});

// public/rendiconto.js
function switchDate(state) {
  const d = state?.rendicontoSettings?.dataPassaggio;
  return typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : DEFAULT_SWITCH_DATE;
}
function isoDate(value) {
  const s = String(value ?? "").trim().toLowerCase();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return m[1] + "-" + m[2] + "-" + m[3];
  const pad = (n) => String(n).padStart(2, "0");
  const fullYear = (y) => y.length === 2 ? 2e3 + Number(y) : Number(y);
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/);
  if (m && Number(m[2]) >= 1 && Number(m[2]) <= 12) return fullYear(m[3]) + "-" + pad(m[2]) + "-" + pad(m[1]);
  m = s.match(/^(\d{1,2})[-\s]([a-z]{3})[a-z]*[-\s](\d{2}|\d{4})$/);
  if (m && MONTHS[m[2]]) return fullYear(m[3]) + "-" + pad(MONTHS[m[2]]) + "-" + pad(m[1]);
  return "";
}
function accountFor(method) {
  const m = String(method || "").trim().toLowerCase();
  if (m === "contanti" || m === "cash") return "Cassa";
  if (!m) return null;
  return "Banca";
}
function categoryMap(state) {
  return { ...DEFAULT_CATEGORY_MAP, ...state?.rendicontoSettings?.categorie || {} };
}
function expenseVoce(state, expense, map = categoryMap(state)) {
  const cat = expense?.categoria || UNCATEGORIZED;
  return map[cat] || "U.A5.1";
}
function cashMovements(state) {
  const users = new Map((state?.users || []).map((u) => [u.id, u]));
  const courses = new Map((state?.courses || []).map((c) => [c.id, c]));
  const enrollments = new Map((state?.enrollments || []).map((e) => [e.id, e]));
  const memberships = new Map((state?.memberships || []).map((m) => [m.id, m]));
  const name = (id) => users.get(id)?.nome || "";
  const rows = [], warnings = [], excluded2 = [];
  const cutoff = switchDate(state);
  const beforeSwitch = (p, key2, description) => {
    const d = isoDate(p.data);
    if (d && d <= cutoff) {
      excluded2.push({ key: key2, data: d, amount: cents(p.importo), description });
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
        description: row.description
      });
      return;
    }
    if (!row.account) {
      warnings.push({
        key: row.key,
        data: row.data,
        reason: "Metodo di pagamento non indicato: conteggiato in banca",
        description: row.description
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
      registeredBy: name(p.registratoDa) || p.registratoDa || ""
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
      registeredBy: name(p.registratoDa) || p.registratoDa || ""
    });
  }
  const ids = /* @__PURE__ */ new Set(), stripeIds = /* @__PURE__ */ new Set();
  for (const r of state?.ledger || []) {
    const ledgerDate = isoDate(r?.data);
    if (!r || !ledgerDate || ledgerDate > cutoff) continue;
    if (String(r.metodo || "") === "Stripe test") continue;
    if (ids.has(r.id) || r.stripeID && stripeIds.has(r.stripeID)) continue;
    ids.add(r.id);
    if (r.stripeID) stripeIds.add(r.stripeID);
    const type = String(r.tipo || "").toLowerCase();
    const voce = /tesseramento/.test(type) ? FIXED_SOURCES.membershipPayments : /corso/.test(type) ? FIXED_SOURCES.payments : null;
    const course = courses.get(r.corso);
    const description = voce ? (voce === FIXED_SOURCES.payments ? "Quota corso" : "Quota associativa") + (course ? " · " + course.nome : r.nome && voce === FIXED_SOURCES.payments ? " · " + r.nome : "") : (r.tipo || "Movimento") + (r.nome ? " · " + r.nome : "");
    if (!voce) {
      warnings.push({
        key: "ledger:" + r.id,
        data: isoDate(r.data) || r.data,
        reason: "Movimento InfinityMundi di tipo «" + (r.tipo || "?") + "» da classificare: non conteggiato",
        description: description + " · " + r.data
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
      registeredBy: r.registratoDa || ""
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
      description: [r.categoria || (r.tipo === "Per Corso" ? "Spesa di corso" : "Spesa generale"), r.nome].filter(Boolean).join(" · "),
      who: r.fornitore || "",
      registeredBy: name(r.registratoDa) || r.registratoDa || ""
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
        description: (kind === "transfers" ? "Compenso docente" : "Rimborso docente") + (course ? " · " + course.nome : "") + (r.nome ? " · " + r.nome : ""),
        who: name(r.docente),
        registeredBy: name(r.registratoDa) || r.registratoDa || ""
      });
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
      to: move ? r.a : void 0,
      method: move ? "Giroconto" : r.metodo || "",
      description: r.descrizione || (move ? "Giroconto" : VOCE_LABEL[r.voce] || ""),
      who: r.controparte || "",
      registeredBy: name(r.registratoDa) || r.registratoDa || ""
    });
  }
  rows.sort((a, b) => String(a.data).localeCompare(String(b.data)) || a.key.localeCompare(b.key));
  return { rows, warnings, excluded: excluded2, cutoff };
}
function openingBalances(state, targetYear, movements = cashMovements(state).rows) {
  const saldi = state?.rendicontoSettings?.saldi || {};
  const years = Object.keys(saldi).map(Number).filter((y) => Number.isInteger(y) && y <= targetYear).sort((a, b) => b - a);
  const base = years[0];
  const toCents = (v) => Math.round(Number(v || 0) * 100);
  const result = {
    cassa: base ? toCents(saldi[base].cassa) : 0,
    banca: base ? toCents(saldi[base].banca) : 0,
    prestitiSoci: base ? toCents(saldi[base].prestitiSoci) : 0,
    source: base === targetYear ? "inserito" : base ? "calcolato dal " + base : "non impostato"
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
  const field = (account) => account === "Cassa" ? "cassa" : "banca";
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
  const detail2 = Object.fromEntries(Object.keys(VOCE_LABEL).map((k) => [k, []]));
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
    detail2[r.voce].push(r);
  }
  const sum = (list) => list.reduce((n, [k]) => n + voci[k], 0);
  const t = {
    usciteA: sum(VOCI.uscite),
    entrateA: sum(VOCI.entrate),
    usciteC: sum(VOCI.usciteRaccolta),
    entrateC: sum(VOCI.entrateRaccolta),
    uscitePrestiti: sum(VOCI.uscitePrestiti),
    entratePrestiti: sum(VOCI.entratePrestiti)
  };
  t.avanzoA = t.entrateA - t.usciteA;
  t.avanzoC = t.entrateC - t.usciteC;
  t.avanzoEsercizio = t.avanzoA + t.avanzoC;
  t.avanzoPrestiti = t.entratePrestiti - t.uscitePrestiti;
  t.avanzoComplessivo = t.avanzoEsercizio + t.avanzoPrestiti;
  return {
    year: targetYear,
    voci,
    detail: detail2,
    totals: t,
    opening,
    closing: { ...closing, cassaBanca: closing.cassa + closing.banca },
    giroconti: moves,
    count: Object.values(detail2).reduce((n, l) => n + l.length, 0)
  };
}
function rendiconto(state, targetYear) {
  const { rows, warnings, excluded: excluded2, cutoff } = cashMovements(state);
  const y = Number(targetYear);
  const inYears = (d) => [y, y - 1].includes(year(d));
  return {
    current: yearReport(state, y, rows),
    previous: yearReport(state, y - 1, rows),
    warnings: warnings.filter((w) => year(w.data) === null || inYears(w.data)),
    switchDate: cutoff,
    excludedBeforeSwitch: excluded2.filter((e) => inYears(e.data)),
    rappresentante: state?.rendicontoSettings?.rappresentante || "",
    categoryMap: categoryMap(state)
  };
}
function movementYears(state) {
  const years = new Set(cashMovements(state).rows.map((r) => year(r.data)));
  years.add((/* @__PURE__ */ new Date()).getFullYear());
  return [...years].filter(Boolean).sort((a, b) => b - a);
}
function otherMovementProblem(input) {
  if (!MOVEMENT_TYPES.includes(input?.tipo)) return "Tipo di movimento non valido";
  if (typeof input.data !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(input.data))
    return "Data del movimento non valida";
  if (cents(input.importo) === null) return "Importo deve essere positivo";
  if (input.descrizione !== void 0 && String(input.descrizione).length > 300)
    return "Descrizione troppo lunga";
  if (input.controparte !== void 0 && String(input.controparte).length > 200)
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
function settingsProblem(input) {
  if (!input || typeof input !== "object") return "Impostazioni non valide";
  if (input.rappresentante !== void 0 && String(input.rappresentante).length > 120)
    return "Nome del rappresentante troppo lungo";
  if (input.dataPassaggio !== void 0 && !/^\d{4}-\d{2}-\d{2}$/.test(String(input.dataPassaggio)))
    return "Data di passaggio non valida";
  for (const [y, s] of Object.entries(input.saldi || {})) {
    if (!/^\d{4}$/.test(y)) return "Anno dei saldi non valido";
    for (const k of ["cassa", "banca", "prestitiSoci"]) {
      const n = Number(s?.[k] ?? 0);
      if (!Number.isFinite(n) || Math.abs(n) > 1e9) return "Saldo non valido";
      if (k === "prestitiSoci" && n < 0) return "I prestiti dei soci non possono essere negativi";
    }
  }
  for (const [cat, voce] of Object.entries(input.categorie || {})) {
    if (String(cat).length > 80) return "Categoria non valida";
    if (!VOCI_MANUALI.Uscita.includes(voce) || voce.startsWith("U.P")) return "Voce di uscita non valida";
  }
  return null;
}
function applyRendicontoAction(state, actor, input, newId) {
  state.audit ??= [];
  if (input?.action === "movement") {
    const raw = input.record || {};
    const record = Object.fromEntries(FIELDS.filter((k) => raw[k] !== void 0).map((k) => [k, raw[k]]));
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
    const value = existing ? { ...existing, ...record, modificatoDa: actor.id, modificatoIl: (/* @__PURE__ */ new Date()).toISOString() } : { id: newId(), ...record, registratoDa: actor.id, registratoIl: (/* @__PURE__ */ new Date()).toISOString() };
    if (existing) Object.assign(existing, value);
    else state.otherMovements.push(value);
    state.audit.push({
      data: (/* @__PURE__ */ new Date()).toISOString(),
      azione: existing ? record.annullata ? "annullamento" : "modifica" : "creazione",
      tipo: "otherMovements",
      id: value.id,
      attore: actor.id
    });
    return value;
  }
  if (input?.action === "settings") {
    const problem = settingsProblem(input.settings);
    if (problem) throw Error(problem);
    const current = state.rendicontoSettings || {};
    const next = {
      saldi: { ...current.saldi || {} },
      categorie: { ...current.categorie || {} },
      rappresentante: current.rappresentante || ""
    };
    for (const [y, s] of Object.entries(input.settings.saldi || {}))
      next.saldi[y] = {
        cassa: Number(s.cassa || 0),
        banca: Number(s.banca || 0),
        prestitiSoci: Number(s.prestitiSoci || 0)
      };
    for (const y of input.settings.rimuoviSaldi || []) delete next.saldi[y];
    Object.assign(next.categorie, input.settings.categorie || {});
    if (input.settings.rappresentante !== void 0)
      next.rappresentante = String(input.settings.rappresentante).trim();
    if (input.settings.dataPassaggio !== void 0) next.dataPassaggio = input.settings.dataPassaggio;
    else if (current.dataPassaggio) next.dataPassaggio = current.dataPassaggio;
    state.rendicontoSettings = next;
    state.audit.push({
      data: (/* @__PURE__ */ new Date()).toISOString(),
      azione: "modifica",
      tipo: "rendicontoSettings",
      id: "rendiconto",
      attore: actor.id
    });
    return next;
  }
  throw Error("Operazione non valida");
}
function blockRows(block) {
  return [
    { kind: "head", label: block.head },
    ...block.voci.map(([key2, label2]) => ({ kind: "voce", key: key2, label: label2 })),
    { kind: "total", label: "TOTALE", total: block.total },
    ...(block.results || []).map(([label2, total]) => ({ kind: "result", label: label2, total }))
  ];
}
function blockValue(row, yearReport2) {
  if (row.kind === "voce") return yearReport2.voci[row.key];
  if (row.kind === "total" || row.kind === "result") return yearReport2.totals[row.total];
  return null;
}
function sourceSummary(state) {
  const { rows, warnings, excluded: excluded2, cutoff } = cashMovements(state);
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
      reference: (state?.referencePayments || []).length
    },
    membershipPayments: {
      total: (state?.membershipPayments || []).length,
      counted: counted("membershipPayments")
    },
    expenses: { total: (state?.expenses || []).length, counted: counted("expenses") },
    teachers: {
      total: (state?.transfers || []).length + (state?.refunds || []).length,
      counted: counted("transfers") + counted("refunds")
    },
    otherMovements: { total: (state?.otherMovements || []).length, counted: counted("otherMovements") },
    excluded: excluded2.length,
    warnings: warnings.length
  };
}
var VOCI, VOCE_LABEL, VOCI_MANUALI, MOVEMENT_TYPES, ACCOUNTS, MOVEMENT_METHODS, DEFAULT_CATEGORY_MAP, UNCATEGORIZED, FIXED_SOURCES, DEFAULT_SWITCH_DATE, cents, MONTHS, year, FIELDS, SHEET_BLOCKS, SUMMARY_ROWS;
var init_rendiconto = __esm({
  "public/rendiconto.js"() {
    init_money_sources();
    VOCI = {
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
        ["U.A5.2", "A5.2 Beneficenza"]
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
        ["E.A10.1", "A10.1 Altre entrate"]
      ],
      usciteRaccolta: [
        ["U.C1.1", "C1.1 Uscite per raccolte fondi abituali"],
        ["U.C2.1", "C2.1 Uscite per raccolte fondi occasionali"]
      ],
      entrateRaccolta: [
        ["E.C1.1", "C1.1 Entrate da raccolte fondi abituali"],
        ["E.C2.1", "C2.1 Entrate da raccolte fondi occasionali"]
      ],
      uscitePrestiti: [
        ["U.P4.1", "4.1 Rimborso di finanziamenti e di prestiti ad associati"],
        ["U.P4.2", "4.2 Rimborso di finanziamenti e di prestiti a istituti"]
      ],
      entratePrestiti: [
        ["E.P4.1", "4.1 Ricevimento di finanziamenti e di prestiti da associati"],
        ["E.P4.2", "4.2 Ricevimento di finanziamenti e di prestiti da istituti"]
      ]
    };
    VOCE_LABEL = Object.fromEntries(Object.values(VOCI).flat());
    VOCI_MANUALI = {
      Entrata: [...VOCI.entrate, ...VOCI.entrateRaccolta, ...VOCI.entratePrestiti].map(([k]) => k),
      Uscita: [...VOCI.uscite, ...VOCI.usciteRaccolta, ...VOCI.uscitePrestiti].map(([k]) => k)
    };
    MOVEMENT_TYPES = ["Entrata", "Uscita", "Giroconto"];
    ACCOUNTS = ["Cassa", "Banca"];
    MOVEMENT_METHODS = ["Contanti", "Bonifico", "Carta"];
    DEFAULT_CATEGORY_MAP = {
      Materiali: "U.A1.1",
      "Materiali spettacolo": "U.A1.1",
      Magliette: "U.A1.1",
      Utenze: "U.A2.1",
      Promozione: "U.A2.1",
      "Servizi e consulenze": "U.A2.1",
      Assicurazioni: "U.A2.1",
      "Costo sale": "U.A3.1",
      "Affitto sale": "U.A3.1",
      Altro: "U.A5.1"
    };
    UNCATEGORIZED = "Senza categoria";
    FIXED_SOURCES = {
      membershipPayments: "E.A1.1",
      payments: "E.A3.1",
      transfers: "U.A2.2",
      refunds: "U.A4.2"
    };
    DEFAULT_SWITCH_DATE = "2026-10-12";
    cents = (v) => {
      if (v === null || v === void 0 || v === "") return null;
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
    MONTHS = {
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
      dec: 12
    };
    year = (d) => typeof d === "string" && /^\d{4}-\d{2}-\d{2}/.test(d) ? Number(d.slice(0, 4)) : null;
    FIELDS = [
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
      "motivoAnnullamento"
    ];
    SHEET_BLOCKS = [
      {
        left: { head: "A) Uscite da attività di interesse generale", voci: VOCI.uscite, total: "usciteA" },
        right: {
          head: "A) Entrate da attività di interesse generale",
          voci: VOCI.entrate,
          total: "entrateA",
          results: [["Avanzo/disavanzo attività di interesse generale", "avanzoA"]]
        }
      },
      {
        left: { head: "C) Uscite da attività di raccolta fondi", voci: VOCI.usciteRaccolta, total: "usciteC" },
        right: {
          head: "C) Entrate da attività di raccolta fondi",
          voci: VOCI.entrateRaccolta,
          total: "entrateC",
          results: [
            ["Avanzo/disavanzo attività di raccolta fondi", "avanzoC"],
            ["Avanzo/disavanzo d’esercizio", "avanzoEsercizio"]
          ]
        }
      },
      {
        left: {
          head: "Uscite da restituzioni di prestiti di terzi",
          voci: VOCI.uscitePrestiti,
          total: "uscitePrestiti"
        },
        right: {
          head: "Entrate da prestiti di terzi",
          voci: VOCI.entratePrestiti,
          total: "entratePrestiti",
          results: [
            [
              "Avanzo/disavanzo da entrate e uscite per ricevimento e restituzione prestiti da terzi",
              "avanzoPrestiti"
            ]
          ]
        }
      }
    ];
    SUMMARY_ROWS = [
      [
        "Avanzo/disavanzo d’esercizio prima di prestiti e restituzioni",
        (r) => r.totals.avanzoEsercizio,
        "result"
      ],
      [
        "Avanzo/disavanzo da entrate e uscite per prestiti e restituzioni",
        (r) => r.totals.avanzoPrestiti,
        "result"
      ],
      ["Avanzo/disavanzo complessivo", (r) => r.totals.avanzoComplessivo, "result"],
      null,
      ["cassa e banca", (r) => r.closing.cassaBanca, "result"],
      ["cassa", (r) => r.closing.cassa, "plain"],
      ["depositi bancari e postali", (r) => r.closing.banca, "plain"],
      ["prestiti da soci", null, "head"],
      ["prestiti da soci a inizio anno", (r) => r.opening.prestitiSoci, "plain"],
      ["prestiti da soci a fine anno", (r) => r.closing.prestitiSoci, "plain"]
    ];
  }
});

// public/actions.js
function auditAction(state, tipo, id, actor, azione) {
  state.audit ??= [];
  state.audit.push({ data: (/* @__PURE__ */ new Date()).toISOString(), tipo, id, attore: actor.id, azione });
}
function ownCourse(state, actor, id) {
  if (!["Amministratore", "Docente"].includes(actor.ruolo))
    reject(403, "Operazione riservata ai docenti e amministratori");
  const c = state.courses.find((c2) => c2.id === id);
  if (!c || actor.ruolo === "Docente" && c.docente !== actor.id) reject(403, "Corso non assegnato");
  return c;
}
function calendarAction(state, actor, input) {
  if (input.action === "series") {
    const c2 = ownCourse(state, actor, input.corso);
    if (!validDate(input.inizio) || !validDate(input.fine) || input.inizio < c2.inizio || input.fine > c2.fine || input.fine < input.inizio || !Number.isInteger(input.giorno) || input.giorno < 0 || input.giorno > 6)
      reject(400, "Periodo o giorno della settimana non validi");
    let d = /* @__PURE__ */ new Date(input.inizio + "T12:00:00Z");
    d.setUTCDate(d.getUTCDate() + (input.giorno - d.getUTCDay() + 7) % 7);
    const rows = [];
    while (d.toISOString().slice(0, 10) <= input.fine) {
      if (rows.length >= 120) reject(400, "Serie oltre 120 lezioni");
      rows.push({ id: actionID(), corso: c2.id, data: d.toISOString().slice(0, 10) });
      d.setUTCDate(d.getUTCDate() + 7);
    }
    const fresh = rows.filter((r) => !state.lessons.some((l2) => l2.corso === r.corso && l2.data === r.data));
    state.lessons.push(...fresh);
    for (const l2 of fresh) auditAction(state, "lessons", l2.id, actor, "creazione serie");
    return { create: fresh.length, esistenti: rows.length - fresh.length };
  }
  const l = state.lessons.find((l2) => l2.id === input.id);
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
    if (!validDate(input.data) || input.data < c.inizio || input.data > c.fine || state.lessons.some((x) => x.id !== l.id && x.corso === l.corso && x.data === input.data))
      reject(400, "Data non disponibile nel periodo del corso");
    const old = l.data;
    l.data = input.data;
    auditAction(state, "lessons", l.id, actor, "spostamento da " + old + " a " + l.data);
    return l;
  }
  reject(400, "Azione calendario non valida");
}
function communicationRecipients(state, input) {
  const ids = input.corso ? new Set(state.enrollments.filter((e) => e.corso === input.corso && !e.sospesa).map((e) => e.utente)) : new Set(state.users.map((u) => u.id));
  const counts = /* @__PURE__ */ new Map();
  for (const u of state.users) {
    const email = u.email?.trim().toLowerCase();
    if (email) counts.set(email, (counts.get(email) || 0) + 1);
  }
  return state.users.filter((u) => ids.has(u.id)).map((u) => ({
    id: u.id,
    nome: u.nome,
    email: u.email,
    valid: typeof u.email === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(u.email) && counts.get(u.email.trim().toLowerCase()) === 1
  }));
}
function composeCommunication(state, actor, input) {
  if (actor.ruolo !== "Amministratore") reject(403, "Comunicazioni riservate all’amministratore");
  const subject = String(input.oggetto || "").trim(), text2 = String(input.testo || "").trim();
  if (!subject || subject.length > 180 || /[\r\n]/.test(subject) || !text2 || text2.length > 8e3)
    reject(400, "Oggetto o messaggio non validi");
  if (!Array.isArray(input.destinatari) || !input.destinatari.length || input.destinatari.length > 500 || new Set(input.destinatari).size !== input.destinatari.length)
    reject(400, "Seleziona destinatari distinti");
  const candidates = communicationRecipients(state, input), users = input.destinatari.map((id) => candidates.find((u) => u.id === id && u.valid));
  if (users.some((u) => !u)) reject(400, "Destinatario assente, ambiguo o con email non valida");
  const course = state.courses.find((c) => c.id === input.corso), batch = actionID();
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
      testo: text2.replaceAll("{nome}", u.nome || "").replaceAll("{corso}", course?.nome || "Artyou"),
      stato: "Bozza",
      creazione: (/* @__PURE__ */ new Date()).toISOString()
    });
    auditAction(state, "outbox", id, actor, "bozza di gruppo");
  }
  return { bozze: users.length };
}
function documentContext(state, actor, input) {
  const owner = actor.ruolo === "Amministratore" ? input.utente || actor.id : actor.id;
  if (input.utente && input.utente !== owner) reject(403, "Documento non accessibile");
  const requirement = (state.documentRequirements || []).find(
    (r) => r.id === input.requisito && r.attivo !== false
  );
  if (!requirement || !state.users.some((u) => u.id === owner)) reject(400, "Utente o requisito non valido");
  return { owner, requirement };
}
function documentAction(state, actor, input) {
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
    row.note = String(input.note || "").slice(0, 2e3);
    row.verificatoDa = actor.id;
    row.verifica = (/* @__PURE__ */ new Date()).toISOString();
    auditAction(state, "documents", row.id, actor, "verifica " + row.stato);
    return row;
  }
  reject(400, "Azione documenti non valida");
}
function registerPlan(state, actor, input) {
  if (actor.ruolo !== "Amministratore") reject(403, "Piani originali riservati all’amministratore");
  const e = state.enrollments.find((e2) => e2.id === input.iscrizione);
  if (!e) reject(404, "Iscrizione assente");
  const report = installmentSchedule(
    { ...state, importMetadata: void 0 },
    { ...e, sospesa: false, scadenze: input.scadenze }
  );
  if (input.scadenze === void 0 || !report.available)
    reject(400, "Inserisci date e importi validi e distinti");
  e.scadenze = report.rows.map((r) => ({ data: r.data, importo: r.amount / 100 }));
  auditAction(state, "enrollments", e.id, actor, "registrazione piano originale");
  return { iscrizione: e.id, rate: e.scadenze.length };
}
var OperationError, reject, actionID;
var init_actions = __esm({
  "public/actions.js"() {
    init_dues();
    OperationError = class extends Error {
      constructor(status, message) {
        super(message);
        this.status = status;
      }
    };
    reject = (status, message) => {
      throw new OperationError(status, message);
    };
    actionID = () => globalThis.crypto?.randomUUID?.() || "demo-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
  }
});

// public/memberships.js
function checkMembershipEdit(state, input) {
  const old = state.memberships.find((m) => m.id === input.id);
  if (input.quota !== void 0 && old?.quota === void 0)
    membershipFail(409, "La quota viene registrata con la richiesta tessera");
  if (old?.quota !== void 0 && (input.quota !== old.quota || input.utente !== old.utente || input.campagna !== old.campagna || input.stato !== old.stato))
    membershipFail(409, "Usa le azioni dedicate alla tessera; quota e collegamenti sono conservati");
  if (input.numero && state.memberships.some(
    (m) => m.id !== input.id && membershipNumber(m.numero) === membershipNumber(input.numero)
  ))
    membershipFail(409, "Numero tessera già assegnato");
}
function membershipSummary(state, card, date) {
  const campaign = state.campaigns.find((c) => c.id === card.campagna), quota = card.quota === 0 ? 0 : euroCents(card.quota), rows = (state.membershipPayments || []).filter((p) => p.tessera === card.id);
  const validRows = rows.every((p) => euroCents(p.importo) !== null && validDate(p.data)), paid = validRows ? rows.filter((p) => p.data <= date).reduce((n, p) => n + euroCents(p.importo), 0) : 0, available = quota !== null && validRows;
  return {
    available,
    quota,
    paid,
    remaining: available ? Math.max(0, quota - paid) : null,
    credit: available ? Math.max(0, paid - quota) : null,
    settled: available && paid >= quota,
    valid: card.stato === "Attiva" && Boolean(
      campaign && validDate(campaign.inizio) && validDate(campaign.fine) && campaign.inizio <= date && date <= campaign.fine
    ),
    reason: available ? "" : "Quota o pagamento originale da verificare: nessun importo inventato."
  };
}
function membershipAction(state, actor, input, date = (/* @__PURE__ */ new Date()).toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" })) {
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
      registratoDa: actor.id
    });
  } else if (input.action === "activate") {
    if (!report.settled) membershipFail(409, "Prima verifica e registra il pagamento della quota");
    const campaign = state.campaigns.find((c) => c.id === card.campagna);
    if (!campaign || !validDate(campaign.inizio) || !validDate(campaign.fine) || date < campaign.inizio || date > campaign.fine)
      membershipFail(409, "Campagna fuori validità");
    const number = String(input.numero || "").trim();
    if (!number || number.length > 80 || /[\r\n]/.test(number))
      membershipFail(400, "Numero tessera obbligatorio, massimo 80 caratteri");
    if (state.memberships.some((m) => m.id !== card.id && membershipNumber(m.numero) === number.toLowerCase()))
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
    data: (/* @__PURE__ */ new Date()).toISOString()
  });
  return { id: card.id };
}
function verifyMembership(state, actor, value, date = (/* @__PURE__ */ new Date()).toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" })) {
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
    (m) => m.id === query || membershipNumber(m.numero) === query.toLowerCase()
  );
  if (cards.length !== 1) membershipFail(404, "Tessera non accessibile o identificatore ambiguo");
  const card = cards[0];
  const authorized = actor.ruolo === "Amministratore" || actor.id === card.utente || actor.ruolo === "Docente" && state.enrollments.some(
    (e) => e.utente === card.utente && !e.sospesa && state.courses.some((c) => c.id === e.corso && c.docente === actor.id)
  );
  if (!authorized) membershipFail(404, "Tessera non accessibile o identificatore ambiguo");
  const campaign = state.campaigns.find((c) => c.id === card.campagna), summary = membershipSummary(state, card, date);
  return {
    numero: card.numero || "Da assegnare",
    intestatario: state.users.find((u) => u.id === card.utente)?.nome || "Da verificare",
    campagna: campaign?.nome || "Da verificare",
    inizio: campaign?.inizio,
    fine: campaign?.fine,
    stato: card.stato,
    valida: summary.valid,
    verificataIl: date
  };
}
var membershipFail, membershipID, membershipNumber;
var init_memberships = __esm({
  "public/memberships.js"() {
    init_actions();
    init_dues();
    membershipFail = (status, message) => {
      throw new OperationError(status, message);
    };
    membershipID = () => globalThis.crypto?.randomUUID?.() || "card-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
    membershipNumber = (value) => String(value ?? "").trim().toLowerCase();
  }
});

// public/reports.js
function paymentMethodClass(metodo) {
  const m = String(metodo || "").trim();
  if (/^stripe[\s_-]*test$/i.test(m)) return "test";
  if (/^(stripe|paypal)\b/i.test(m)) return "electronic";
  if (/^(cash|contant)/i.test(m)) return "cash";
  return "other";
}
function operationalReport(state, actor, input = {}, todayDate = (/* @__PURE__ */ new Date()).toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" })) {
  if (!["Amministratore", "Docente"].includes(actor.ruolo))
    throw new OperationError(403, "Report riservati a amministratore e docente");
  const start = input.inizio || todayDate.slice(0, 7) + "-01", end = input.fine || todayDate;
  if (!validDate(start) || !validDate(end) || start > end)
    throw new OperationError(400, "Intervallo del report non valido");
  const allowedCourses = state.courses.filter(
    (c) => actor.ruolo === "Amministratore" || c.docente === actor.id
  );
  if (input.corso && !allowedCourses.some((c) => c.id === input.corso))
    throw new OperationError(403, "Corso non accessibile");
  const inPeriod = (date) => validDate(date) && date >= start && date <= end && date <= todayDate;
  const byMethod = (list) => {
    const sums = { electronic: 0, cash: 0, other: 0 };
    for (const p of list) {
      const kind = paymentMethodClass(p.metodo);
      if (kind !== "test") sums[kind] += euroCents(p.importo);
    }
    return {
      electronicReceived: sums.electronic,
      cashReceived: sums.cash,
      otherReceived: sums.other
    };
  };
  const courses = allowedCourses.filter((c) => !input.corso || c.id === input.corso).map((course) => {
    const enrollments = state.enrollments.filter((e) => e.corso === course.id), ids = new Set(enrollments.map((e) => e.id));
    const lessons = state.lessons.filter(
      (l) => l.corso === course.id && l.stato !== "Annullata" && inPeriod(l.data)
    );
    const lessonIds = new Set(lessons.map((l) => l.id));
    let invalidPayments = 0;
    const payments = state.payments.filter((p) => {
      if (!ids.has(p.iscrizione) || isReferencePayment(p)) return false;
      if (!validDate(p.data) || euroCents(p.importo) === null) {
        invalidPayments++;
        return false;
      }
      return inPeriod(p.data);
    });
    const rows = state.attendance.filter((a) => lessonIds.has(a.lezione));
    const seen2 = /* @__PURE__ */ new Set(), marks = /* @__PURE__ */ new Map();
    let invalidAttendance = 0;
    for (const row of rows) {
      const key2 = row.lezione + "|" + row.iscrizione, e = enrollments.find((e2) => e2.id === row.iscrizione), l = lessons.find((l2) => l2.id === row.lezione);
      if (!e || typeof row.presente !== "boolean" || seen2.has(key2) || validDate(e.inizio) && e.inizio > l.data) {
        invalidAttendance++;
        marks.delete(key2);
        seen2.add(key2);
        continue;
      }
      seen2.add(key2);
      marks.set(key2, row.presente);
    }
    const students = enrollments.map((e) => {
      let present = 0, absent = 0, unmarked = 0, unknownDates = 0;
      for (const lesson of lessons) {
        const key2 = lesson.id + "|" + e.id;
        if (marks.has(key2)) {
          if (marks.get(key2)) present++;
          else absent++;
        } else if (!validDate(e.inizio)) {
          unknownDates++;
        } else if (e.inizio <= lesson.data) {
          unmarked++;
        }
      }
      return {
        id: e.id,
        nome: state.users.find((u) => u.id === e.utente)?.nome || "Allievo da verificare",
        sospesa: Boolean(e.sospesa),
        present,
        absent,
        unmarked,
        unknownDates,
        attendancePercent: present + absent ? Math.round(100 * present / (present + absent)) : null,
        received: payments.filter((p) => p.iscrizione === e.id && paymentMethodClass(p.metodo) !== "test").reduce((n, p) => n + euroCents(p.importo), 0),
        ...byMethod(payments.filter((p) => p.iscrizione === e.id)),
        testReceived: payments.filter((p) => p.iscrizione === e.id && paymentMethodClass(p.metodo) === "test").reduce((n, p) => n + euroCents(p.importo), 0)
      };
    });
    return {
      id: course.id,
      nome: course.nome,
      sede: course.sede || "Da verificare",
      docente: state.users.find((u) => u.id === course.docente)?.nome || "Da assegnare",
      currentEnrollments: enrollments.filter((e) => !e.sospesa).length,
      lessons: lessons.length,
      received: students.reduce((n, s) => n + s.received, 0),
      electronicReceived: students.reduce((n, s) => n + s.electronicReceived, 0),
      cashReceived: students.reduce((n, s) => n + s.cashReceived, 0),
      otherReceived: students.reduce((n, s) => n + s.otherReceived, 0),
      testReceived: students.reduce((n, s) => n + s.testReceived, 0),
      present: students.reduce((n, s) => n + s.present, 0),
      absent: students.reduce((n, s) => n + s.absent, 0),
      unmarked: students.reduce((n, s) => n + s.unmarked, 0),
      unknownDates: students.reduce((n, s) => n + s.unknownDates, 0),
      invalidPayments,
      invalidAttendance,
      students
    };
  });
  return {
    inizio: start,
    fine: end,
    asOf: todayDate,
    partial: Boolean(state.importMetadata && state.importMetadata.iscrizioniComplete !== true),
    courses,
    totals: {
      courses: courses.length,
      lessons: courses.reduce((n, c) => n + c.lessons, 0),
      received: courses.reduce((n, c) => n + c.received, 0),
      electronicReceived: courses.reduce((n, c) => n + c.electronicReceived, 0),
      cashReceived: courses.reduce((n, c) => n + c.cashReceived, 0),
      otherReceived: courses.reduce((n, c) => n + c.otherReceived, 0),
      testReceived: courses.reduce((n, c) => n + c.testReceived, 0),
      invalidPayments: courses.reduce((n, c) => n + c.invalidPayments, 0),
      invalidAttendance: courses.reduce((n, c) => n + c.invalidAttendance, 0)
    }
  };
}
function reportCSV(report, kind = "courses") {
  const cell = (value) => '"' + String(value ?? "").replace(/^[\s\u0000-\u001f]*[=+@-]/, "'$&").replaceAll('"', '""') + '"';
  const headers = kind === "students" ? [
    "Dal",
    "Al",
    "Corso",
    "Sede",
    "Allievo",
    "Sospesa oggi",
    "Presenze registrate",
    "Assenze registrate",
    "Non compilate o da verificare",
    "Date iscrizione mancanti",
    "Presenze % su registrate",
    "Incassi corsi EUR",
    "Pagamenti Stripe test EUR"
  ] : [
    "Dal",
    "Al",
    "Corso",
    "Sede",
    "Docente",
    "Iscrizioni attive oggi",
    "Lezioni nel periodo",
    "Presenze registrate",
    "Assenze registrate",
    "Non compilate o da verificare",
    "Incassi corsi EUR",
    "Pagamenti elettronici Stripe+PayPal EUR",
    "Pagamenti contanti EUR",
    "Altri metodi non classificati EUR",
    "Pagamenti Stripe test EUR",
    "Pagamenti da verificare",
    "Presenze da verificare"
  ];
  const rows = kind === "students" ? report.courses.flatMap(
    (c) => c.students.map((s) => [
      report.inizio,
      report.fine,
      c.nome,
      c.sede,
      s.nome,
      s.sospesa ? "Sì" : "No",
      s.present,
      s.absent,
      s.unmarked,
      s.unknownDates,
      s.attendancePercent ?? "Da verificare",
      (s.received / 100).toFixed(2),
      (s.testReceived / 100).toFixed(2)
    ])
  ) : report.courses.map((c) => [
    report.inizio,
    report.fine,
    c.nome,
    c.sede,
    c.docente,
    c.currentEnrollments,
    c.lessons,
    c.present,
    c.absent,
    c.unmarked,
    (c.received / 100).toFixed(2),
    (c.electronicReceived / 100).toFixed(2),
    (c.cashReceived / 100).toFixed(2),
    (c.otherReceived / 100).toFixed(2),
    (c.testReceived / 100).toFixed(2),
    c.invalidPayments,
    c.invalidAttendance
  ]);
  const metadata = ["Dati fino al", "Copertura archivio"];
  const coverage = report.partial ? "Parziale: importazione da riconciliare" : "Dati registrati: completezza presenze da verificare";
  return "\uFEFF" + [[...metadata, ...headers], ...rows.map((row) => [report.asOf, coverage, ...row])].map((row) => row.map(cell).join(";")).join("\r\n") + "\r\n";
}
var init_reports = __esm({
  "public/reports.js"() {
    init_actions();
    init_dues();
  }
});

// public/mirror-comparison.js
function mirrorComparison(state) {
  const exports = state.sourceExports || {}, list = Object.entries(exports).filter(([, rows]) => Array.isArray(rows));
  const latest = (pattern) => list.filter(([name]) => pattern.test(name)).sort(([a], [b]) => b.localeCompare(a))[0];
  const userExport = exports[state.importMetadata?.exportUtenti] ? [state.importMetadata.exportUtenti, exports[state.importMetadata.exportUtenti]] : latest(/^utenti/);
  const courseExport = latest(/^corsi/), cardExport = latest(/^tesserati/);
  const users = state.users || [], courses = state.courses || [], enrollments = state.enrollments || [];
  const row = (label2, source, copied, note) => ({
    label: label2,
    source,
    copied,
    difference: source === null ? null : copied - source,
    note
  });
  const occupancy = courses.filter((c) => Number.isInteger(c.postiOccupatiFonte));
  const comparedIds = new Set(occupancy.map((c) => c.id));
  const comparisons = [
    row(
      "Utenti",
      userExport ? new Set(
        userExport[1].filter((r) => !excluded(r.Email)).map((r) => r.ID || String(r.Email).toLowerCase())
      ).size : null,
      users.length,
      userExport ? "CSV " + userExport[0] + " · account escluso omesso" : "CSV utenti non disponibile"
    ),
    row(
      "Corsi",
      courseExport ? courseExport[1].length : null,
      courses.length,
      courseExport ? "Ultimo CSV archiviato: " + courseExport[0] + "; può precedere importazioni successive" : "CSV corsi non disponibile"
    ),
    row(
      "Tesserati",
      cardExport ? cardExport[1].length : null,
      (state.memberships || []).length,
      cardExport ? "CSV " + cardExport[0] : "CSV tesserati non disponibile"
    ),
    row(
      "Iscrizioni nei corsi confrontabili",
      occupancy.length ? occupancy.reduce((n, c) => n + c.postiOccupatiFonte, 0) : null,
      enrollments.filter((e) => comparedIds.has(e.corso) && !e.sospesa).length,
      "Posti occupati dichiarati dalla fonte; iscrizioni ricostruite da pagamenti non certificano la classe completa"
    ),
    row(
      "Pagamenti collegati alle iscrizioni",
      null,
      (state.payments || []).length,
      "Un pagamento collegato e un movimento finanziario sono entità diverse; serve l’export dello stesso tipo per confrontarli"
    ),
    row(
      "Movimenti economici archiviati",
      null,
      (state.ledger || []).length,
      "Archivio cumulativo importato; non equivale al numero dei pagamenti dei corsi"
    )
  ];
  return {
    comparisons,
    courseCoverage: occupancy.map((c) => ({
      id: c.id,
      nome: c.nome,
      sede: c.sede || "",
      source: c.postiOccupatiFonte,
      copied: enrollments.filter((e) => e.corso === c.id && !e.sospesa).length
    })),
    lastUsersUpdate: state.importMetadata?.ultimoAggiornamentoUtenti || null,
    completeCertified: false
  };
}
var excluded;
var init_mirror_comparison = __esm({
  "public/mirror-comparison.js"() {
    excluded = (email) => String(email || "").trim().toLowerCase() === "giggioz@gmail.com";
  }
});

// public/quality.js
function archiveQuality(state, actor) {
  if (actor.ruolo !== "Amministratore")
    throw new OperationError(403, "Controlli archivio riservati all’amministratore");
  const issues = [], counts = { blocking: 0, review: 0 }, collections = [
    "users",
    "courses",
    "campaigns",
    "memberships",
    "enrollments",
    "lessons",
    "attendance",
    "payments",
    "membershipPayments",
    "documents",
    "documentRequirements",
    "ledger",
    "teacherReports"
  ];
  let total = 0;
  const add = (level, kind, row, code, title, detail2) => {
    counts[level === "Bloccante" ? "blocking" : "review"]++;
    total++;
    const issue = {
      id: code + "-" + kind + "-" + String(row?.id || total),
      severity: level,
      kind,
      recordId: row?.id || "",
      title,
      detail: detail2
    };
    if (issues.length < 1e3) issues.push(issue);
    else if (level === "Bloccante") {
      const replace = issues.findLastIndex((i) => i.severity !== "Bloccante");
      if (replace >= 0) issues[replace] = issue;
    }
  };
  const source = state;
  state = { ...source };
  for (const kind of collections) {
    if (source[kind] !== void 0 && !Array.isArray(source[kind]))
      add(
        "Bloccante",
        kind,
        null,
        "collection",
        "Collezione non valida",
        "Serve una lista di record verificabile."
      );
    state[kind] = Array.isArray(source[kind]) ? source[kind].filter((row) => {
      if (!row || typeof row !== "object" || Array.isArray(row)) {
        add(
          "Bloccante",
          kind,
          null,
          "record",
          "Record non valido",
          "Verificare il formato originale senza ricostruire i campi automaticamente."
        );
        return false;
      }
      return true;
    }) : [];
  }
  const maps = Object.fromEntries(
    collections.map((k) => [
      k,
      new Map((state[k] || []).filter((r) => r && typeof r === "object").map((r) => [r.id, r]))
    ])
  );
  const exists = (kind, id) => Boolean(id && maps[kind]?.has(id));
  const duplicates = (kind, key2, code, title) => {
    const groups = /* @__PURE__ */ new Map();
    for (const row of state[kind] || []) {
      const value = key2(row);
      if (value) {
        if (!groups.has(value)) groups.set(value, []);
        groups.get(value).push(row);
      }
    }
    for (const rows of groups.values())
      if (rows.length > 1)
        add(
          "Bloccante",
          kind,
          rows[0],
          code,
          title,
          rows.length + " record condividono lo stesso identificatore; verificare l’originale."
        );
  };
  for (const kind of collections) {
    for (const row of state[kind] || [])
      if (!row || typeof row.id !== "string" || !row.id.trim())
        add(
          "Bloccante",
          kind,
          row,
          "id",
          "ID assente o non valido",
          "Non correggere automaticamente: verificare la fonte."
        );
    duplicates(kind, (r) => r?.id, "duplicate-id", "ID duplicato");
  }
  if (state.importMetadata) {
    if (state.importMetadata.iscrizioniComplete !== true)
      add(
        "Bloccante",
        "enrollments",
        null,
        "partial-enrollments",
        "Iscrizioni originali da riconciliare",
        "Le nuove iscrizioni e i saldi restano limitati. Questo controllo non certifica l’importazione e non cambia il blocco."
      );
    if (state.importMetadata.presenzeComplete !== true)
      add(
        "Da verificare",
        "attendance",
        null,
        "partial-attendance",
        "Presenze originali non certificate complete",
        "Un registro vuoto o parziale non equivale ad assenze."
      );
  }
  for (const row of state.users || []) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(row.email || "")))
      add(
        "Bloccante",
        "users",
        row,
        "email",
        "Email da verificare",
        "L’accesso richiede un’email valida e univoca."
      );
    if (!accessRoles.includes(row.ruolo))
      add(
        "Bloccante",
        "users",
        row,
        "role",
        "Ruolo non riconosciuto",
        "Verificare l’anagrafica prima di assegnare autorizzazioni."
      );
  }
  duplicates(
    "users",
    (r) => String(r?.email || "").trim().toLowerCase(),
    "duplicate-email",
    "Email condivisa da più utenti"
  );
  const relations = [
    ["courses", "docente", "users", true],
    ["memberships", "utente", "users"],
    ["memberships", "campagna", "campaigns"],
    ["enrollments", "utente", "users"],
    ["enrollments", "corso", "courses"],
    ["lessons", "corso", "courses"],
    ["attendance", "lezione", "lessons"],
    ["attendance", "iscrizione", "enrollments"],
    ["payments", "iscrizione", "enrollments"],
    ["membershipPayments", "tessera", "memberships"],
    ["documents", "utente", "users"],
    ["documents", "requisito", "documentRequirements"]
  ];
  for (const [kind, key2, target, optional] of relations)
    for (const row of state[kind] || [])
      if (row && !(optional && !row[key2]) && !exists(target, row[key2]))
        add(
          "Bloccante",
          kind,
          row,
          "relation-" + key2,
          "Collegamento mancante: " + key2,
          "Il riferimento non è presente in " + target + "."
        );
  for (const row of state.courses || []) {
    if (!Number.isInteger(row.posti) || row.posti < 1)
      add(
        "Bloccante",
        "courses",
        row,
        "capacity",
        "Capienza non valida",
        "Verificare il numero di posti della fonte."
      );
    if (!validDate(row.inizio) || !validDate(row.fine) || row.inizio > row.fine)
      add(
        "Bloccante",
        "courses",
        row,
        "dates",
        "Periodo del corso non valido",
        "Servono date originali valide e ordinate."
      );
    if (!row.docente)
      add(
        "Da verificare",
        "courses",
        row,
        "teacher",
        "Docente non assegnato",
        "Il corso non sarà accessibile a un docente finché non viene assegnato."
      );
    else if (!rolesFor(maps.users.get(row.docente)).includes("Docente"))
      add(
        "Bloccante",
        "courses",
        row,
        "teacher-role",
        "Assegnazione docente da verificare",
        "L’anagrafica assegnata non ha il ruolo Docente."
      );
    const active = (state.enrollments || []).filter((e) => e.corso === row.id && !e.sospesa).length;
    if (active > row.posti)
      add(
        "Bloccante",
        "courses",
        row,
        "overcapacity",
        "Iscrizioni oltre la capienza",
        "Non eliminare iscrizioni: verificare capienza e sospensioni originali."
      );
    if (Number.isInteger(row.postiOccupatiFonte) && active !== row.postiOccupatiFonte)
      add(
        "Da verificare",
        "courses",
        row,
        "mirror-occupancy",
        "Iscritti diversi da InfinityMundi",
        active + " iscritti ricostruiti nel mirror, " + row.postiOccupatiFonte + " dichiarati dalla fonte."
      );
  }
  duplicates(
    "enrollments",
    (r) => r?.utente && r.corso ? r.utente + "|" + r.corso : null,
    "duplicate-enrollment",
    "Iscrizione ripetuta per utente e corso"
  );
  for (const row of state.enrollments || []) {
    if (!validDate(row.inizio))
      add(
        "Da verificare",
        "enrollments",
        row,
        "start",
        "Data d’iscrizione da verificare",
        "La copertura delle presenze non può essere ricostruita senza data originale."
      );
    if (row.scadenze === void 0)
      add(
        "Da verificare",
        "enrollments",
        row,
        "plan",
        "Piano originale non registrato",
        "Non trasformare una stima in debito o richiesta di pagamento."
      );
    else if (!Array.isArray(row.scadenze) || !row.scadenze.length || row.scadenze.some((r) => !r || !validDate(r.data) || euroCents(r.importo) === null) || new Set(row.scadenze.map((r) => r?.data)).size !== row.scadenze.length)
      add(
        "Bloccante",
        "enrollments",
        row,
        "plan-invalid",
        "Scadenze non valide",
        "Verificare date, importi positivi e duplicati nel piano originale."
      );
  }
  duplicates(
    "lessons",
    (r) => r?.corso && r.data ? r.corso + "|" + r.data : null,
    "duplicate-lesson",
    "Lezione duplicata"
  );
  for (const row of state.lessons || []) {
    const c = maps.courses.get(row.corso);
    if (!validDate(row.data) || c && (row.data < c.inizio || row.data > c.fine))
      add(
        "Bloccante",
        "lessons",
        row,
        "lesson-date",
        "Data lezione fuori periodo o non valida",
        "Non spostare lezioni con presenze senza preservare lo storico."
      );
  }
  duplicates(
    "attendance",
    (r) => r?.lezione && r.iscrizione ? r.lezione + "|" + r.iscrizione : null,
    "duplicate-mark",
    "Presenza duplicata"
  );
  for (const row of state.attendance || []) {
    const l = maps.lessons.get(row.lezione), e = maps.enrollments.get(row.iscrizione);
    if (typeof row.presente !== "boolean" || l && e && (l.corso !== e.corso || l.stato === "Annullata" || validDate(e.inizio) && e.inizio > l.data))
      add(
        "Bloccante",
        "attendance",
        row,
        "mark",
        "Registrazione di presenza incoerente",
        "Verificare corso, data, annullamento e valore della registrazione."
      );
  }
  for (const kind of ["payments", "membershipPayments"])
    for (const row of state[kind] || [])
      if (!validDate(row.data) || euroCents(row.importo) === null)
        add(
          "Bloccante",
          kind,
          row,
          "payment",
          "Data o importo del pagamento non valido",
          "Non modificare incassi automaticamente: confrontare il documento originale."
        );
  duplicates(
    "memberships",
    (r) => String(r?.numero || "").trim().toLowerCase(),
    "duplicate-card-number",
    "Numero tessera condiviso"
  );
  for (const row of state.memberships || [])
    if (row.quota === void 0)
      add(
        "Da verificare",
        "memberships",
        row,
        "legacy-quota",
        "Quota tessera originale non registrata",
        "La tessera storica non viene trasformata in incasso presunto."
      );
  const normalize = (value) => String(value || "").trim().toLowerCase();
  for (const row of state.ledger || []) {
    if (/riconciliare|ambigu/i.test(row.collegamentoCorso || ""))
      add(
        "Da verificare",
        "ledger",
        row,
        "ledger-course",
        "Movimento con corso ambiguo",
        "Confrontare sede e identificativo originali; nessun pagamento viene generato da questa segnalazione."
      );
    else if (row.corso && !exists("courses", row.corso)) {
      const matches = (state.courses || []).filter((c) => normalize(c.nome) === normalize(row.corso));
      if (matches.length !== 1)
        add(
          "Da verificare",
          "ledger",
          row,
          "ledger-course",
          "Collegamento corso del movimento da verificare",
          matches.length > 1 ? "Più corsi condividono il nome: serve la sede originale." : "Il corso originale non è identificato in modo univoco."
        );
    }
  }
  return {
    generatedAt: (/* @__PURE__ */ new Date()).toISOString(),
    comparison: mirrorComparison(state),
    counts,
    total,
    truncated: total > issues.length,
    issues: issues.sort(
      (a, b) => (a.severity === "Bloccante" ? 0 : 1) - (b.severity === "Bloccante" ? 0 : 1) || a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id)
    ),
    completeCertified: false
  };
}
function qualityCSV(report) {
  const cell = (v) => '"' + String(v ?? "").replace(/^[\s\u0000-\u001f]*[=+@-]/, "'$&").replaceAll('"', '""') + '"';
  const rows = [
    ["Controllo del", "Copertura risultati", "Priorità", "Area", "ID record", "Problema", "Indicazione"],
    ...report.issues.map((i) => [
      report.generatedAt,
      report.truncated ? "Massimo 1000 risultati; priorità ai problemi tecnici" : "Controlli automatici; completezza non certificata",
      i.severity,
      i.kind,
      i.recordId,
      i.title,
      i.detail
    ])
  ];
  return "\uFEFF" + rows.map((row) => row.map(cell).join(";")).join("\r\n") + "\r\n";
}
var init_quality = __esm({
  "public/quality.js"() {
    init_access_roles();
    init_actions();
    init_dues();
    init_mirror_comparison();
  }
});

// public/offline-finance.js
function financialAmount(value) {
  const amount = Number(value), cents2 = Math.round(amount * 100);
  if (!Number.isFinite(amount) || cents2 <= 0 || !Number.isSafeInteger(cents2) || Math.abs(amount * 100 - cents2) > 1e-6)
    throw Error("Importo positivo con massimo due decimali richiesto");
  return cents2;
}
function offlineFinance(state, actor, filter = {}) {
  allowed(actor, ["Amministratore"]);
  const { from = "", to = "" } = filter;
  if (from && !validDate(from) || to && !validDate(to) || from && to && from > to)
    throw Error("Intervallo non valido");
  const rows = [], pending = [], linked = /* @__PURE__ */ new Set();
  const add = (collection, row, category, direction) => {
    if (!validDate(row.data)) throw Error("Data del movimento da verificare: " + row.id);
    const amount = financialAmount(row.importo);
    if (from && row.data < from || to && row.data > to) return;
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
      signed: direction === "Entrata" ? amount : -amount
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
        "Entrata"
      );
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
      const key2 = decision.collection + ":" + decision.target;
      if (linked.has(key2)) throw Error("Lo stesso pagamento è collegato a più movimenti");
      linked.add(key2);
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
        Number(row.importo) > 0 ? "Entrata" : "Uscita"
      );
  }
  rows.sort((a, b) => b.data.localeCompare(a.data) || a.id.localeCompare(b.id));
  const incoming = rows.filter((r) => r.direction === "Entrata").reduce((n, r) => n + r.amount, 0), outgoing = rows.filter((r) => r.direction === "Uscita").reduce((n, r) => n + r.amount, 0);
  const courses = state.courses.map((c) => {
    let income = 0, expense = 0;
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
function offlineFinanceAction(state, actor, body) {
  allowed(actor, ["Amministratore"]);
  if (body.action === "reconcile") {
    const row2 = state.ledger.find((r) => r.id === body.id);
    if (!row2) throw Error("Movimento storico assente");
    if (!["linked", "excluded", "included"].includes(body.mode)) throw Error("Scelta non valida");
    const decision = { id: row2.id, mode: body.mode };
    if (body.mode === "linked") {
      if (!["payments", "membershipPayments"].includes(body.collection))
        throw Error("Collezione pagamento non valida");
      const target = state[body.collection]?.find((p) => p.id === body.target);
      if (!target || financialAmount(target.importo) !== financialAmount(row2.importo))
        throw Error("Importi differenti: collegamento non consentito");
      if ((state.ledgerDecisions || []).some(
        (d) => d.id !== row2.id && d.mode === "linked" && d.collection === body.collection && d.target === body.target
      ))
        throw Error("Pagamento già collegato a un movimento storico");
      Object.assign(decision, { collection: body.collection, target: body.target });
    }
    if (body.mode === "included") financialAmount(Math.abs(Number(row2.importo)));
    if (body.mode === "included" && !validDate(row2.data)) throw Error("Data storica da verificare");
    state.ledgerDecisions ??= [];
    state.ledgerDecisions = state.ledgerDecisions.filter((d) => d.id !== row2.id);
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
    note: String(body.note).trim().slice(0, 2e3),
    metodo: body.metodo === "Bonifico" ? "Bonifico" : "Contanti",
    corso: body.corso || "",
    ...body.kind === "expenses" ? { tipo: body.corso ? "Per Corso" : "Generale", corsi: body.corso ? [body.corso] : [] } : { docente: body.docente }
  };
  state[body.kind].push(row);
  return row;
}
function offlineFinanceCSV(report) {
  const quote = (value) => '"' + String(value ?? "").replace(/^[=+@\-\t\r]/, "'$&").replaceAll('"', '""') + '"';
  const rows = [
    ["Data", "Categoria", "Tipo", "Importo EUR", "Metodo", "Descrizione", "ID"],
    ...report.rows.map((r) => [
      r.data,
      r.category,
      r.direction,
      (r.amount / 100).toFixed(2),
      r.metodo,
      r.note,
      r.id
    ])
  ];
  return "\uFEFF" + rows.map((r) => r.map(quote).join(";")).join("\r\n");
}
var init_offline_finance = __esm({
  "public/offline-finance.js"() {
    init_dues();
    init_money_sources();
    init_demo_access();
  }
});

// public/portal-origin.js
var PORTAL_ORIGIN;
var init_portal_origin = __esm({
  "public/portal-origin.js"() {
    PORTAL_ORIGIN = "https://gestionaleartyou.vercel.app";
  }
});

// public/consultation.js
function consultationRequestAllowed(method, path) {
  const verb = String(method).toUpperCase();
  if (!path.startsWith("/api/")) return true;
  if (path.startsWith("/api/auth/"))
    return verb === "GET" && path === "/api/auth/get-session" || verb === "POST" && permittedPosts.has(path);
  return ["GET", "HEAD", "OPTIONS"].includes(verb) || verb === "POST" && permittedPosts.has(path);
}
var serverBeta, browserBeta, consultationMessage, permittedPosts;
var init_consultation = __esm({
  "public/consultation.js"() {
    init_portal_origin();
    serverBeta = typeof process !== "undefined" && process?.env?.ARTYOU_ENV === "beta";
    browserBeta = typeof window !== "undefined" && (window.location.origin === PORTAL_ORIGIN || /beta-operativa/.test(window.location.hostname) || /^gestionaleartyou-beta(?:-|\\.)/.test(window.location.hostname));
    consultationMessage = "Modalità consultazione: i dati si aggiornano tramite importazione. Modifiche, pagamenti e invio email sono disattivati.";
    permittedPosts = /* @__PURE__ */ new Set([
      "/api/access-role",
      "/api/auth/sign-in/email",
      "/api/auth/sign-up/email",
      "/api/register",
      "/api/auth/sign-out",
      "/api/import",
      "/api/mirror-import",
      "/api/mirror-reconcile",
      "/api/mirror-roster",
      "/api/student-test-access",
      "/api/activate-access",
      "/api/redeem-activation",
      "/api/backup",
      "/api/restore-preview",
      "/api/card-check",
      "/api/reports",
      "/api/relational-rebuild"
    ]);
  }
});

// public/ui/state.js
var ui;
var init_state = __esm({
  "public/ui/state.js"() {
    ui = {
      snapshot: void 0,
      activeRole: "",
      section: location.hash.slice(1) || "overview",
      signup: false,
      emailDelivery: false,
      betaEnvironment: false,
      teacherCourseId: null,
      // Primo ingresso del docente: con un solo corso si apre subito la sua scheda.
      landed: false,
      teacherAutoOpen: false,
      adminCourseId: null,
      adminCourseFocus: "",
      memberCalendarCourse: "",
      calendarMonth: (/* @__PURE__ */ new Date()).toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" }).slice(0, 7),
      financeFrom: "",
      financeTo: (/* @__PURE__ */ new Date()).toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" }),
      importedFrom: "",
      importedTo: "",
      // Filtri per categoria (per sezione) e per classe nelle pagine Utenti e Corsi.
      listCategory: {},
      usersClass: "",
      outgoingsFrom: "",
      outgoingsTo: "",
      // Pagina Commercialista e Live operazioni.
      accountantYear: Number((/* @__PURE__ */ new Date()).toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" }).slice(0, 4)),
      liveFilter: "all"
    };
  }
});

// public/fields.js
function referenceOptions(state, key2) {
  const kind = relationKinds[key2];
  return (state[kind] || []).filter((r) => key2 !== "docente" || rolesFor(r).includes("Docente")).map((r) => ({
    value: r.id,
    label: kind === "courses" ? `${r.nome} · ${r.sede}` : kind === "enrollments" ? `${state.users.find((u) => u.id === r.utente)?.nome || r.utente} · ${state.courses.find((c) => c.id === r.corso)?.nome || r.corso}` : kind === "lessons" ? `${state.courses.find((c) => c.id === r.corso)?.nome || r.corso} · ${r.data}` : r.nome || r.id
  }));
}
function formatValue(state, key2, value) {
  if (value === null || value === void 0) return "Da verificare";
  if (relationKinds[key2])
    return referenceOptions(state, key2).find((r) => r.value === value)?.label || value || "Da assegnare";
  if (typeof value === "boolean") return value ? "Sì" : "No";
  if (typeof value === "object") return JSON.stringify(value, null, 2);
  return String(value);
}
function calendarFile(lessons, courses) {
  const escape = (s) => String(s || "").replaceAll("\\", "\\\\").replaceAll("\n", "\\n").replaceAll("\r", "").replaceAll(",", "\\,").replaceAll(";", "\\;");
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Artyou//Calendario//IT"
  ];
  for (const l of lessons) {
    const c = courses.find((c2) => c2.id === l.corso);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(l.data) || !c || Number.isNaN(Date.parse(l.data + "T12:00:00Z")) || (/* @__PURE__ */ new Date(l.data + "T12:00:00Z")).toISOString().slice(0, 10) !== l.data)
      continue;
    lines.push(
      "BEGIN:VEVENT",
      "UID:" + escape(l.id) + "@artyou",
      "DTSTAMP:" + (/* @__PURE__ */ new Date()).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, ""),
      "DTSTART;VALUE=DATE:" + l.data.replaceAll("-", ""),
      "SUMMARY:" + escape(c.nome),
      "LOCATION:" + escape(c.sede),
      "DESCRIPTION:" + escape("Orario del corso: " + (c.orario || "da verificare")),
      "END:VEVENT"
    );
  }
  lines.push("END:VCALENDAR");
  return lines.join("\r\n") + "\r\n";
}
var labels, options, relationKinds;
var init_fields = __esm({
  "public/fields.js"() {
    init_access_roles();
    labels = {
      nome: "Nome completo",
      email: "Email",
      ruolo: "Ruolo",
      anno: "Anno di corso",
      telefono: "Telefono",
      taglia: "Taglia maglietta",
      sede: "Sede",
      posti: "Capienza",
      tessera: "Richiede tessera",
      descrizione: "Descrizione",
      inizio: "Data inizio",
      fine: "Data fine",
      orario: "Orario",
      mensile: "Prezzo mensile (€)",
      treRate: "Importo di ciascuna delle 3 rate (€)",
      annuale: "Prezzo annuale (€)",
      giorni: "Giorni",
      stato: "Stato",
      docente: "Docente",
      importo: "Importo (€)",
      valuta: "Valuta",
      utente: "Allievo",
      campagna: "Campagna",
      numero: "Numero tessera",
      corso: "Corso",
      piano: "Piano di pagamento",
      sospesa: "Iscrizione sospesa",
      data: "Data lezione",
      metodo: "Metodo",
      registratoDa: "Registrato da",
      iscrizione: "Iscrizione",
      occupatiFonte: "Iscritti nell’export"
    };
    options = {
      ruolo: accessRoles,
      taglia: ["", "XS", "S", "M", "L", "XL", "XXL"],
      piano: ["Mensile", "Annuale (3 rate)", "Annuale (1 rata)"],
      valuta: ["EUR"]
    };
    relationKinds = {
      utente: "users",
      docente: "users",
      corso: "courses",
      campagna: "campaigns",
      iscrizione: "enrollments",
      registratoDa: "users",
      lezione: "lessons"
    };
  }
});

// public/ui/payment-reminders.js
function renderReminderSection(parent, enrollment) {
  if (!canManageReminders()) return null;
  const section = el("section", void 0, parent);
  section.className = "pay-reminders";
  section.dataset.testid = "payment-reminders";
  el("h4", "Promemoria di pagamento", section);
  const body = el("div", "Caricamento…", section);
  let pendingRequest = requestId();
  const draw = (overview, message) => {
    body.replaceChildren();
    if (message) {
      const m = el("p", message, body);
      m.className = "pay-reminders-message";
      m.setAttribute("role", "status");
    }
    if (overview.system.mode !== "live") {
      const banner2 = el(
        "p",
        overview.system.killSwitchOn ? "Promemoria spenti a livello globale: nessuna email viene inviata, le azioni vengono solo registrate come simulazione." : "Modalità prova: nessuna email viene inviata, le azioni vengono solo registrate come simulazione.",
        body
      );
      banner2.className = "pay-reminders-banner";
    }
    const facts = el("dl", void 0, body);
    facts.className = "pay-detail-facts";
    const fact = (label2, value) => {
      const row = el("div", void 0, facts);
      el("dt", label2, row);
      el("dd", value, row);
    };
    fact("Mese corrente", monthLabel(overview.period));
    fact("Importo dovuto", overview.amountDueCents ? money(overview.amountDueCents) : "Nessuno");
    fact("Stato del pagamento", overview.paymentStatus);
    fact("Destinatario", overview.recipient || "Email non valida");
    fact(
      "Promemoria automatici",
      overview.autoEnabled ? "Attivi" : overview.autoSetting?.explicit ? "Disattivati" : "Disattivati (da attivare)"
    );
    fact(
      "Prossimo promemoria",
      overview.nextReminderDate ? dateLabel(overview.nextReminderDate) : "Nessuno previsto"
    );
    if (overview.reasons.length) {
      const why = el("p", "Non inviabile: " + overview.reasons.map((r) => r.label).join("; "), body);
      why.className = "pay-detail-note";
    }
    const actions = el("div", void 0, body);
    actions.className = "pay-detail-actions";
    const send = el("button", "Invia promemoria ora", actions);
    send.type = "button";
    send.className = "pay-primary-button";
    send.disabled = !overview.eligibleManual;
    send.onclick = async () => {
      const real = overview.system.mode === "live";
      if (!confirm(
        (real ? "Inviare ora un’email di sollecito a " : "Registrare una simulazione di invio per ") + (overview.recipient || "il socio") + " per " + money(overview.amountDueCents) + "?" + (real ? "" : "\nNessuna email verrà spedita.")
      ))
        return;
      send.disabled = true;
      try {
        const out = await api("payment-reminders/send", {
          enrollment: enrollment.id,
          requestId: pendingRequest
        });
        pendingRequest = requestId();
        const r = out.result;
        draw(
          out.overview,
          r.duplicate ? "Richiesta già elaborata." : r.status === "sent" ? "Email accettata dal servizio di invio." : r.status === "dry_run" ? "Simulazione registrata: nessuna email inviata." : r.status === "suppressed" || r.status === "cancelled" ? "Non inviata: " + (r.reason || "non più idonea") : "Invio non riuscito: " + (r.reason || r.status)
        );
      } catch (error) {
        send.disabled = false;
        const m = el("p", error.message, body);
        m.className = "pay-form-error";
        m.setAttribute("role", "alert");
      }
    };
    const toggle = el(
      "button",
      overview.autoEnabled ? "Disattiva promemoria automatici" : "Attiva promemoria automatici",
      actions
    );
    toggle.type = "button";
    toggle.className = "pay-link-button";
    toggle.onclick = async () => {
      toggle.disabled = true;
      try {
        draw(
          await api("payment-reminders/auto", { enrollment: enrollment.id, enabled: !overview.autoEnabled }),
          overview.autoEnabled ? "Promemoria automatici disattivati." : "Promemoria automatici attivati."
        );
      } catch (error) {
        toggle.disabled = false;
        const m = el("p", error.message, body);
        m.className = "pay-form-error";
        m.setAttribute("role", "alert");
      }
    };
    const history2 = el("div", void 0, body);
    history2.className = "pay-reminders-history";
    el("h5", "Storico promemoria", history2);
    if (!overview.history.length)
      el("p", "Nessun promemoria registrato.", history2).className = "pay-detail-note";
    for (const h of overview.history) {
      const item = el("article", void 0, history2);
      item.className = "pay-history-item";
      const text2 = el("div", void 0, item);
      if (h.kind === "event") {
        el("strong", EVENTS[h.event] || h.event, text2);
        if (h.detail) el("span", h.detail, text2);
      } else {
        el(
          "strong",
          h.label + (h.amountCents ? " · " + money(h.amountCents) : "") + (h.trigger === "manual" ? " · manuale" : " · " + (h.slot === "manual" ? "" : "giorno " + Number(h.slot))),
          text2
        );
        if (h.reason) el("span", h.reason, text2);
        el(
          "small",
          (h.mode === "live" ? "Invio reale" : "Simulazione") + " · tentativi: " + h.attempts,
          text2
        );
      }
      el(
        "small",
        stamp(h.at) + " · " + (h.actor === "sistema" ? "sistema" : h.actor) + " (" + (SOURCES[h.source] || h.source) + ")",
        text2
      );
    }
  };
  api("payment-reminders/" + encodeURIComponent(enrollment.id)).then((overview) => draw(overview)).catch((error) => {
    body.textContent = "Promemoria non disponibili: " + error.message;
  });
  return section;
}
var dateLabel, monthLabel, stamp, SOURCES, EVENTS, requestId, canManageReminders;
var init_payment_reminders = __esm({
  "public/ui/payment-reminders.js"() {
    init_state();
    init_core();
    dateLabel = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value || "") ? (/* @__PURE__ */ new Date(value + "T12:00:00Z")).toLocaleDateString("it-IT", {
      day: "2-digit",
      month: "long",
      year: "numeric",
      timeZone: "UTC"
    }) : "—";
    monthLabel = (period) => /^\d{4}-\d{2}$/.test(period || "") ? (/* @__PURE__ */ new Date(period + "-01T12:00:00Z")).toLocaleDateString("it-IT", {
      month: "long",
      year: "numeric",
      timeZone: "UTC"
    }) : "—";
    stamp = (iso) => iso ? new Date(iso).toLocaleString("it-IT", {
      timeZone: "Europe/Rome",
      dateStyle: "short",
      timeStyle: "short"
    }) : "—";
    SOURCES = {
      cron: "automatico",
      admin: "amministratore",
      webhook: "Stripe",
      payment: "pagamento registrato",
      reconcile: "controllo"
    };
    EVENTS = {
      auto_enabled: "Promemoria automatici attivati",
      auto_disabled: "Promemoria automatici disattivati",
      manual_requested: "Invio manuale richiesto",
      cancelled: "Promemoria annullati"
    };
    requestId = () => globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2, 14);
    canManageReminders = () => ui.snapshot?.actor?.ruolo === "Amministratore";
  }
});

// public/class-groups.js
function courseCategory(course) {
  const name = String(course?.nome || "").toLowerCase(), year2 = String(course?.anno || "").trim();
  let key2 = "altri";
  if (name.includes("stand-up") || name.includes("standup") || name.includes("stand up")) key2 = "altri";
  else if (name.includes("amatori") || Number(year2) > 3) key2 = "amatori";
  else if (name.includes("teatro") || name.includes("testo")) key2 = "teatro";
  else if (year2 === "1" || name.includes("1 anno") || name.includes("1°")) key2 = "improv-1";
  else if (year2 === "2" || name.includes("2 anno") || name.includes("2°")) key2 = "improv-2";
  else if (year2 === "3" || name.includes("3 anno") || name.includes("3°")) key2 = "improv-3";
  return { key: key2, label: LONG[key2] };
}
function yearCategory(anno) {
  const v = String(anno || "").trim().toLowerCase();
  if (!v) return null;
  if (/^1\b|^1°|prim/.test(v)) return "improv-1";
  if (/^2\b|^2°|second/.test(v)) return "improv-2";
  if (/^3\b|^3°|terz/.test(v)) return "improv-3";
  if (/post|amator|^[4-9]/.test(v)) return "amatori";
  if (/teatro|testo/.test(v)) return "teatro";
  return "altri";
}
function userGroups(state, user) {
  const courses = (state?.enrollments || []).filter((e) => e.utente === user.id && !e.sospesa).map((e) => (state.courses || []).find((c) => c.id === e.corso && !c.cestinato)).filter(Boolean);
  const categories = new Set(courses.map((c) => courseCategory(c).key));
  if (!categories.size) {
    const fromYear = yearCategory(user.anno);
    if (fromYear) categories.add(fromYear);
  }
  return { courses, categories };
}
var CATEGORIES, LONG;
var init_class_groups = __esm({
  "public/class-groups.js"() {
    CATEGORIES = [
      ["improv-1", "Impro · 1° anno"],
      ["improv-2", "Impro · 2° anno"],
      ["improv-3", "Impro · 3° anno"],
      ["amatori", "Amatori / Post triennio"],
      ["teatro", "Teatro"],
      ["altri", "Altri corsi"]
    ];
    LONG = {
      "improv-1": "Improvvisazione · 1° anno",
      "improv-2": "Improvvisazione · 2° anno",
      "improv-3": "Improvvisazione · 3° anno",
      amatori: "Amatori / Post triennio",
      teatro: "Teatro",
      altri: "Altri corsi"
    };
  }
});

// public/member-portal.js
function memberCourseCategory(course) {
  const text2 = String(course.anno || "").trim().toLocaleLowerCase("it-IT");
  if (/post|oltre|dopo/.test(text2)) return "post";
  const year2 = text2.match(/(?:^|\b)([1-9]\d*)/)?.[1];
  return ["1", "2", "3"].includes(year2) ? year2 : Number(year2) >= 4 ? "post" : "special";
}
function memberCatalog(state, { category = "all", query = "" } = {}) {
  const term = query.trim().toLocaleLowerCase("it-IT");
  return state.courses.filter(
    (c) => c.stato === "Pubblicato" && !c.cestinato && (category === "all" || memberCourseCategory(c) === category) && [c.nome, c.sede, c.docenteNome, c.docenteFonte, c.giorni].join(" ").toLocaleLowerCase("it-IT").includes(term)
  );
}
function memberEnrollments(state, actorId, { hideEnded = false, date } = {}) {
  return state.enrollments.filter((e) => e.utente === actorId).map((enrollment) => ({ enrollment, course: state.courses.find((c) => c.id === enrollment.corso) })).filter(({ course }) => !hideEnded || !validDate(course?.fine) || course.fine >= date);
}
function memberAttendance(state, enrollment) {
  const rows = state.lessons.filter((l) => l.corso === enrollment.corso).map((lesson) => ({
    lesson,
    mark: state.attendance.find((a) => a.lezione === lesson.id && a.iscrizione === enrollment.id)
  })).sort((a, b) => String(b.lesson.data).localeCompare(String(a.lesson.data)));
  return rows;
}
function memberAvailability(course) {
  const value = course.disponibilita;
  return value && Number.isInteger(value.rimanenti) && value.rimanenti >= 0 ? { remaining: value.rimanenti, source: value.fonte } : null;
}
function memberPaymentRows(state, actorId) {
  const enrollments = new Map(state.enrollments.filter((e) => e.utente === actorId).map((e) => [e.id, e]));
  const cards = new Map(state.memberships.filter((m) => m.utente === actorId).map((m) => [m.id, m]));
  const courseRows = state.payments.filter((p) => enrollments.has(p.iscrizione)).map((p) => ({
    ...p,
    kind: "Corso",
    title: state.courses.find((c) => c.id === enrollments.get(p.iscrizione).corso)?.nome || "Corso da verificare"
  }));
  const cardRows = (state.membershipPayments || []).filter((p) => cards.has(p.tessera)).map((p) => ({
    ...p,
    kind: "Tessera",
    title: state.campaigns.find((c) => c.id === cards.get(p.tessera).campagna)?.nome || "Tesseramento"
  }));
  return [...courseRows, ...cardRows].sort(
    (a, b) => String(b.data || "").localeCompare(String(a.data || ""))
  );
}
function renderMemberPage(snapshot, section, ctx) {
  if (snapshot.actor.ruolo !== "Membro") return false;
  const { view, toolbar, el: el2, button: button2, goTo: goTo2, money: money2, api: api2, courseAction, editProfile, loadShowBookings } = ctx, state = snapshot.state, actor = snapshot.actor, date = (/* @__PURE__ */ new Date()).toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" }), me = state.users.find((u) => u.id === actor.id);
  const own = memberEnrollments(state, actor.id, { date }), cardValid = state.memberships.find(
    (m) => m.utente === actor.id && membershipSummary(state, m, date).valid
  );
  const empty = (title, text2, parent = view) => {
    const box = el2("article", void 0, parent);
    box.className = "member-empty";
    el2("h2", title, box);
    el2("p", text2, box);
    return box;
  };
  const badge2 = (text2, parent, tone = "") => {
    const item = el2("span", text2, parent);
    item.className = "member-badge " + tone;
    return item;
  };
  const quick = (kind, label2, parent) => {
    const b = button2(label2, () => goTo2(kind), parent);
    b.className = "member-shortcut";
    b.dataset.topic = kind;
    return b;
  };
  const info = (parent, label2, value) => {
    const box = el2("div", void 0, parent);
    el2("dt", label2, box);
    el2("dd", value == null || value === "" ? "Non disponibile" : String(value), box);
  };
  const courseInfo = (course, parent) => {
    const dl = el2("dl", void 0, parent);
    dl.className = "member-info";
    for (const [label2, value] of [
      ["Sede", course.sede],
      ["Docente", course.docenteNome || course.docenteFonte || "Da assegnare"],
      ["Giorni e orario", [course.giorni, course.orario].filter(Boolean).join(" · ")],
      ["Periodo", [course.inizio, course.fine].filter(Boolean).join(" → ")]
    ])
      info(dl, label2, value);
  };
  const attendance = (enrollment, parent) => {
    const rows = memberAttendance(state, enrollment), details = el2("details", void 0, parent);
    details.className = "member-attendance";
    el2("summary", "Lezioni e presenze (" + rows.length + ")", details);
    if (!rows.length)
      el2("p", "Nessuna lezione importata per questo corso. Le presenze mancanti non sono assenze.", details);
    for (const { lesson, mark } of rows) {
      const row = el2("div", void 0, details);
      row.className = "member-attendance-row";
      el2("span", lesson.data || "Data da verificare", row);
      badge2(
        lesson.stato === "Annullata" ? "Annullata" : mark?.presente === true ? "Presente" : mark?.presente === false ? "Assente" : "Non compilata",
        row,
        mark?.presente === true ? "green" : ""
      );
    }
  };
  if (!["overview", "courses", "enrollments", "profile", "trials", "payments"].includes(section))
    return false;
  if (section === "payments" && !snapshot.capabilities?.consultation) return false;
  view.classList.add("member-page");
  if (snapshot.capabilities?.consultation) {
    const coverage = state.sourceCoverage;
    const note = el2(
      "p",
      coverage?.updatedAt ? "Dati dell’ultimo import: " + new Date(coverage.updatedAt).toLocaleString("it-IT", { timeZone: "Europe/Rome" }) + "." : "Copia consultabile dei dati importati.",
      view
    );
    note.className = "muted";
    if (coverage?.enrollmentsComplete === false)
      note.textContent += " Iscrizioni e presenze possono essere incomplete: nessun saldo viene ricostruito senza verifica.";
  }
  if (section === "overview") {
    const hero = el2("article", void 0, view);
    hero.className = "member-hero";
    hero.dataset.topic = "overview";
    badge2("Area socio", hero);
    el2("h2", "Benvenuto, " + (me?.nome || actor.nome), hero);
    el2("p", "Accedi ai tuoi corsi, consulta la tessera e segui le attività di Artyou Roma.", hero);
    const stats = el2("div", void 0, hero);
    stats.className = "member-summary";
    for (const [label2, value] of [
      ["Le mie iscrizioni", own.length],
      ["Tessera", cardValid ? "Attiva" : "Nessuna tessera attiva"],
      ["Lezioni in programma", state.lessons.filter((l) => l.data >= date && l.stato !== "Annullata").length]
    ]) {
      const box = el2("div", void 0, stats);
      el2("strong", String(value), box);
      el2("span", label2, box);
    }
    const actions = el2("div", void 0, view);
    actions.className = "member-shortcuts";
    for (const [kind, label2] of [
      ["courses", "Elenco Corsi"],
      ["enrollments", "Le mie iscrizioni"],
      ["lessons", "Il mio calendario"],
      ["memberships", "Tesseramento"],
      ["payments", "I miei pagamenti"],
      ["profile", "Il mio profilo"]
    ])
      quick(kind, label2, actions);
    const next = el2("article", void 0, view);
    next.className = "member-panel";
    next.dataset.topic = "lessons";
    el2("h2", "Prossime lezioni", next);
    const upcoming = state.lessons.filter((l) => l.data >= date && l.stato !== "Annullata").sort((a, b) => a.data.localeCompare(b.data)).slice(0, 5);
    if (!upcoming.length)
      el2(
        "p",
        own.length ? "Nessuna lezione futura importata." : "Non sei ancora iscritto a un corso nella copia del gestionale.",
        next
      );
    for (const l of upcoming)
      el2(
        "p",
        l.data + " · " + (state.courses.find((c) => c.id === l.corso)?.nome || "Corso da verificare"),
        next
      );
    quick("lessons", "Apri il mio calendario", next);
    renderShowBookings(el2("article", void 0, view), el2, loadShowBookings);
    el2("h2", "I nostri servizi", view);
    const services = el2("div", void 0, view);
    services.className = "member-services";
    for (const [title, text2, kind] of [
      ["Gestione Corsi", "Consulta il catalogo e i tuoi percorsi.", "courses"],
      ["Membri", "Controlla tessera e campagne associative.", "memberships"],
      ["Pagamenti", "Leggi lo storico e le scadenze verificate.", "payments"],
      ["Calendario", "Trova le lezioni dei tuoi corsi.", "lessons"],
      ["Documenti", "Consulta i tuoi documenti e il loro stato.", "documents"],
      ["Formazione", "Scopri lezioni di prova e guida alla piattaforma.", "trials"]
    ]) {
      const box = el2("article", void 0, services);
      box.dataset.topic = kind;
      el2("h3", title, box);
      el2("p", text2, box);
      quick(kind, "Apri " + title, box);
    }
    return true;
  }
  if (section === "courses") {
    if (!cardValid) {
      const note = el2("div", void 0, view);
      note.className = "member-card-notice";
      el2("p", "Alcuni corsi richiedono una tessera associativa attiva.", note);
      quick("memberships", "Consulta il tesseramento", note);
    }
    const filters = el2("div", void 0, view);
    filters.className = "member-course-filters";
    filters.setAttribute("role", "group");
    filters.setAttribute("aria-label", "Anno di corso");
    const search = el2("input", void 0, toolbar);
    search.type = "search";
    search.placeholder = "Cerca corso, docente o sede";
    search.value = memberSearch;
    search.setAttribute("aria-label", "Cerca corsi");
    const count = el2("p", void 0, view);
    count.setAttribute("role", "status");
    const grid = el2("div", void 0, view);
    grid.className = "member-course-grid";
    const draw = () => {
      grid.replaceChildren();
      for (const b of filters.querySelectorAll("button"))
        b.setAttribute("aria-pressed", String(b.dataset.category === memberCategory));
      const courses = memberCatalog(state, { category: memberCategory, query: memberSearch });
      count.textContent = courses.length + " corsi nel catalogo";
      if (!courses.length)
        empty("Nessun corso nel filtro", "Scegli un altro anno o modifica la ricerca.", grid);
      for (const c of courses) {
        const box = el2("article", void 0, grid);
        box.className = "member-course";
        badge2(memberCategories.find(([key2]) => key2 === memberCourseCategory(c))?.[1] || "Corso", box);
        el2("h2", c.nome, box);
        const available = memberAvailability(c);
        badge2(
          available ? available.remaining + " posti disponibili · " + (available.source === "Export InfinityMundi" ? "ultimo export" : "archivio verificato") : "Disponibilità da verificare",
          box,
          available?.remaining > 0 ? "green" : ""
        );
        courseInfo(c, box);
        if (c.descrizione) el2("p", c.descrizione, box);
        const prices = el2("ul", void 0, box);
        prices.className = "member-prices";
        let priced = false;
        for (const [label2, value] of [
          ["al mese", c.mensile],
          ["ciascuna delle 3 rate annuali", c.treRate],
          ["annuale in 1 rata", c.annuale]
        ])
          if (typeof value === "number" && Number.isFinite(value) && value > 0) {
            el2("li", money2(Math.round(value * 100)) + " " + label2, prices);
            priced = true;
          }
        if (!priced) el2("p", "Quote originali da verificare.", box);
        courseAction(c, box);
      }
    };
    for (const [key2, label2] of memberCategories) {
      const b = button2(
        label2,
        () => {
          memberCategory = key2;
          draw();
        },
        filters
      );
      b.dataset.category = key2;
    }
    search.oninput = () => {
      memberSearch = search.value;
      draw();
    };
    draw();
    return true;
  }
  if (section === "enrollments") {
    const label2 = el2("label", void 0, toolbar);
    label2.className = "member-check";
    const check = el2("input", void 0, label2);
    check.type = "checkbox";
    check.checked = memberHideEnded;
    el2("span", "Nascondi corsi terminati", label2);
    const grid = el2("div", void 0, view);
    grid.className = "member-enrollment-grid";
    const draw = () => {
      grid.replaceChildren();
      const rows = memberEnrollments(state, actor.id, { date, hideEnded: memberHideEnded });
      if (!rows.length) {
        const box = empty(
          own.length ? "Nessuna iscrizione nel filtro" : "Non hai ancora iscrizioni ai corsi",
          own.length ? "Disattiva il filtro per consultare lo storico." : "Le iscrizioni compaiono quando sono importate e associate al tuo account.",
          grid
        );
        quick("courses", "Vai ai Corsi", box);
        return;
      }
      for (const { enrollment: e, course: c } of rows) {
        const box = el2("article", void 0, grid);
        box.className = "member-enrollment";
        el2("h2", c?.nome || "Corso originale da verificare", box);
        badge2(
          e.sospesa ? "Sospesa" : validDate(c?.fine) && c.fine < date ? "Terminato" : "Iscrizione registrata",
          box,
          e.sospesa ? "" : "green"
        );
        if (c) courseInfo(c, box);
        el2(
          "p",
          "Piano: " + (e.piano || "Da verificare") + " · Iscrizione: " + (e.inizio || "Data da verificare"),
          box
        );
        const due = snapshot.dues?.find((d) => d.id === e.id);
        if (due?.available) {
          el2("p", "Versato " + money2(due.totalPaid) + " · Residuo " + money2(due.remaining), box);
          if (due.next) el2("p", "Prossima rata: " + due.next.data + " · " + money2(due.next.remaining), box);
          if (due.source !== "Registrato")
            el2("p", "Scadenze stimate: da confrontare con il piano originale.", box);
        } else el2("p", due?.reason || "Saldo originale da verificare.", box);
        attendance(e, box);
        const actions = el2("div", void 0, box);
        actions.className = "actions";
        quick("payments", "Storico pagamenti", actions);
        quick("lessons", "Mio calendario", actions);
      }
    };
    check.onchange = () => {
      memberHideEnded = check.checked;
      draw();
    };
    draw();
    return true;
  }
  if (section === "profile") {
    const grid = el2("div", void 0, view);
    grid.className = "member-profile-grid";
    const personal = el2("article", void 0, grid);
    personal.className = "member-panel";
    el2("h2", "Informazioni personali", personal);
    const dl = el2("dl", void 0, personal);
    dl.className = "member-info";
    for (const [label2, value] of [
      ["Nome completo", me?.nome],
      ["Email", me?.email],
      ["Telefono", me?.telefono],
      ["Telefono secondario", me?.telefonoSecondario],
      ["Taglia maglietta", me?.taglia],
      ["Anno di corso", me?.anno || "Da assegnare"],
      ["Ruolo", actor.ruolo]
    ])
      info(dl, label2, value);
    if (me) {
      const records = el2("dl", void 0, personal);
      records.className = "member-info";
      for (const [label2, key2] of [
        ["Privacy firmata", "privacyFirmata"],
        ["Statuto firmato", "statutoFirmato"],
        ["Liberatoria foto", "liberatoriaFoto"]
      ])
        info(records, label2, typeof me[key2] === "boolean" ? me[key2] ? "Sì" : "No" : "Non importata");
    }
    if (!snapshot.capabilities?.consultation && me) editProfile(me, personal);
    const aside = el2("article", void 0, grid);
    aside.className = "member-panel";
    el2("h2", "Tesseramento", aside);
    el2(
      "p",
      cardValid ? "Tessera attiva · " + (cardValid.numero || "Numero da verificare") : "Nessun tesseramento attivo.",
      aside
    );
    quick("memberships", "Le mie tessere", aside);
    el2("h2", "Azioni rapide", aside);
    for (const [kind, label2] of [
      ["courses", "Elenco Corsi"],
      ["enrollments", "Le mie iscrizioni"],
      ["lessons", "Mio calendario"],
      ["documents", "I miei documenti"]
    ])
      quick(kind, label2, aside);
    return true;
  }
  if (section === "payments") {
    el2(
      "p",
      "Storico dei pagamenti personali presenti nella copia. I movimenti non ancora associati alla tua iscrizione non compaiono qui.",
      view
    ).className = "notice";
    const rows = memberPaymentRows(state, actor.id), history2 = el2("div", void 0, view);
    history2.className = "member-payment-grid";
    if (!rows.length)
      empty(
        "Nessun pagamento personale importato",
        "Il dato può essere incompleto: verifica lo storico originale prima di considerare una quota non pagata.",
        history2
      );
    for (const p of rows) {
      const box = el2("article", void 0, history2);
      box.className = "member-panel";
      badge2(p.kind, box);
      el2("h2", p.title, box);
      const dl = el2("dl", void 0, box);
      dl.className = "member-info";
      info(dl, "Data", p.data);
      info(
        dl,
        "Importo",
        typeof p.importo === "number" && Number.isFinite(p.importo) ? money2(Math.round(p.importo * 100)) : "Da verificare"
      );
      info(dl, "Metodo", p.metodo);
      if (/test|demo/i.test(p.metodo || "")) badge2("Pagamento di prova", box);
      if (p.data > date) badge2("Data futura", box);
    }
    el2("h2", "Rate e saldi dei miei corsi", view);
    if (!own.length) el2("p", "Nessuna iscrizione personale importata.", view);
    for (const { enrollment: e, course: c } of own) {
      const box = el2("article", void 0, view);
      box.className = "member-panel";
      el2("h3", c?.nome || "Corso da verificare", box);
      const due = snapshot.dues?.find((d) => d.id === e.id);
      if (!due?.available) {
        el2("p", due?.reason || "Piano originale da verificare.", box);
        continue;
      }
      el2("p", "Versato " + money2(due.totalPaid) + " · Residuo " + money2(due.remaining), box);
      if (due.source !== "Registrato")
        el2("p", "Scadenze stimate, da confrontare con il piano originale.", box);
      for (const rate of due.rows || []) {
        const rateLine = el2(
          "p",
          rate.data + " · " + money2(rate.amount ?? Math.round(Number(rate.importo || 0) * 100)) + " · Residuo " + money2(rate.remaining ?? 0),
          box
        );
        if (due.source === "Registrato" && rate.remaining > 0 && rate.data === due.next.data && !e.sospesa && !snapshot.demo) {
          const pay = button2(
            "Paga online · " + money2(rate.remaining),
            async () => {
              if (typeof api2 !== "function") throw Error("Pagamento online temporaneamente non disponibile.");
              const result = await api2("checkout", {
                iscrizione: e.id,
                revision: snapshot.revision
              });
              const url = result?.result?.url;
              if (!url || !/^https:\/\/checkout\.stripe\.com\//.test(url))
                throw Error("Stripe non ha restituito un collegamento di pagamento valido.");
              location.assign(url);
            },
            box
          );
          pay.className = "member-pay-online";
        }
      }
    }
    return true;
  }
  if (section === "trials") {
    empty(
      "Lezioni di Prova",
      "Le lezioni di prova gratuite non richiedono tessera associativa. Il calendario delle prove non è incluso negli export importati: consulta le disponibilità sulla piattaforma originale."
    );
    const link = el2("a", "Consulta le lezioni di prova su InfinityMundi", view);
    link.href = "https://artyou.infinitymundi.it/trial-lessons";
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.className = "member-original-link";
    return true;
  }
  return false;
}
function showBookingWhen(booking) {
  const date = booking.startsAt ? new Date(booking.startsAt) : null;
  if (date && !Number.isNaN(date.getTime()))
    return new Intl.DateTimeFormat("it-IT", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "Europe/Rome"
    }).format(date);
  return booking.dateLabel || "Data da definire";
}
function renderShowBookings(panel, el2, load2) {
  panel.className = "member-panel";
  panel.dataset.topic = "shows";
  el2("h2", "Spettacoli prenotati", panel);
  const body = el2("div", void 0, panel);
  const message = (text2) => {
    body.replaceChildren();
    el2("p", text2, body);
  };
  if (typeof load2 !== "function") return message("Prenotazioni del sito non disponibili.");
  message("Caricamento delle prenotazioni…");
  Promise.resolve().then(load2).then((result) => {
    if (!result?.available) return message(result?.reason || "Prenotazioni del sito non disponibili.");
    if (!result.bookings.length) return message("Nessuna prenotazione sul sito con la tua email.");
    body.replaceChildren();
    for (const b of result.bookings) {
      const item = el2("div", void 0, body);
      item.className = "member-show";
      el2("strong", b.event || "Evento", item);
      el2("p", [showBookingWhen(b), b.venue].filter(Boolean).join(" · "), item);
      el2(
        "p",
        [b.statusLabel, b.seats + (b.seats === 1 ? " posto" : " posti"), b.checkedIn ? "ingresso registrato" : ""].filter(Boolean).join(" · "),
        item
      );
      if (b.checkinCode) el2("p", "Codice ingresso: " + b.checkinCode, item);
    }
  }).catch(() => message("Prenotazioni del sito non disponibili in questo momento."));
}
var memberCategories, memberCategory, memberSearch, memberHideEnded;
var init_member_portal = __esm({
  "public/member-portal.js"() {
    init_dues();
    init_memberships();
    memberCategories = [
      ["all", "Tutti i corsi"],
      ["special", "Workshop e Festival"],
      ["1", "1° Anno"],
      ["2", "2° Anno"],
      ["3", "3° Anno"],
      ["post", "Post Triennio"]
    ];
    memberCategory = "all";
    memberSearch = "";
    memberHideEnded = false;
  }
});

// public/ui/attendance-toggle.js
function nextAttendance(value) {
  return value === null ? true : value === true ? false : null;
}
function attendanceToggle(cell, { lesson, enrollment, mark, name, dateLabel: dateLabel2 }) {
  const value = mark?.presente === true ? true : mark?.presente === false ? false : null;
  const label2 = value === true ? "Presente" : value === false ? "Assente" : "Non compilata";
  const control = button(
    value === true ? "✓" : value === false ? "×" : "",
    async () => {
      const wrap = control.closest("[data-attendance-scroll]");
      const key2 = wrap?.dataset.attendanceScroll;
      const left = wrap?.scrollLeft || 0, top = window.scrollY;
      await write("attendance", {
        lezione: lesson.id,
        iscrizione: enrollment.id,
        presente: nextAttendance(value)
      });
      const again = key2 && document.querySelector('[data-attendance-scroll="' + CSS.escape(key2) + '"]');
      if (again) again.scrollLeft = left;
      window.scrollTo({ top });
    },
    cell
  );
  control.className = "attendance-mark " + (value === true ? "mark-present" : value === false ? "mark-absent" : "mark-empty");
  control.title = label2 + " · " + name + " · " + dateLabel2;
  control.setAttribute("aria-label", control.title + ". Clic per cambiare");
  control.setAttribute("aria-pressed", value === null ? "false" : "true");
  return control;
}
function attendanceLegend(parent, el2) {
  const legend = el2("div", void 0, parent);
  legend.className = "attendance-legend";
  for (const [cls, symbol, text2] of [
    ["mark-present", "✓", "Presente"],
    ["mark-absent", "×", "Assente"],
    ["mark-empty", "", "Non compilata"]
  ]) {
    const item = el2("span", void 0, legend);
    el2("i", symbol, item).className = "attendance-mark " + cls;
    item.append(text2);
  }
  return legend;
}
var init_attendance_toggle = __esm({
  "public/ui/attendance-toggle.js"() {
    init_core();
  }
});

// public/teacher-view.js
function teacherSummary(state) {
  const courses = state.courses || [], ids = new Set(courses.map((c) => c.id)), enrollments = (state.enrollments || []).filter((e) => ids.has(e.corso) && !e.sospesa);
  return {
    courses: courses.length,
    students: new Set(enrollments.map((e) => e.utente)).size,
    enrollments: enrollments.length
  };
}
function paymentMonths(course) {
  if (!validDate(course?.inizio) || !validDate(course?.fine) || course.fine < course.inizio) return [];
  const months = [];
  for (let d = /* @__PURE__ */ new Date(course.inizio.slice(0, 7) + "-01T12:00:00Z"), end = /* @__PURE__ */ new Date(course.fine + "T12:00:00Z"); d <= end && months.length < 120; d.setUTCMonth(d.getUTCMonth() + 1))
    months.push(d.toISOString().slice(0, 7));
  return months;
}
function monthLabel2(month) {
  const text2 = (/* @__PURE__ */ new Date(month + "-01T12:00:00Z")).toLocaleDateString("it-IT", { month: "short", year: "numeric", timeZone: "UTC" }).replace(".", "");
  return text2.charAt(0).toUpperCase() + text2.slice(1);
}
function coverageCell(report, month) {
  if (!report?.available) return { tone: "unknown", label: "Da verificare" };
  const installment = [...report.rows].sort((a, b) => a.data.localeCompare(b.data)).filter((r) => r.data.slice(0, 7) <= month).at(-1);
  if (!installment) return { tone: "empty", label: "Non previsto" };
  if (installment.remaining === 0) return { tone: "paid", label: "Pagato", installment };
  if (installment.paid > 0) return { tone: "partial", label: "Parziale", installment };
  return { tone: "empty", label: installment.late ? "In ritardo" : "Da pagare", installment };
}
function enrollmentPaymentStatus(report) {
  if (!report?.available) return { label: "Da verificare", tone: "unknown" };
  if (report.rows.some((r) => r.late)) return { label: "In ritardo", tone: "late" };
  if (report.remaining === 0) return { label: "Pagato", tone: "paid" };
  if (report.rows.some((r) => r.remaining > 0 && r.status === "In scadenza") || Number.isFinite(report.due) && report.totalPaid < report.due)
    return { label: "Da pagare", tone: "pending" };
  return { label: "Pagato", tone: "paid" };
}
function enrollmentPaymentSummary(report) {
  if (!report?.available) return { available: false, paid: 0, late: 0, total: 0, amount: null, next: null };
  const rows = report.rows;
  return {
    available: true,
    paid: rows.filter((r) => r.remaining === 0).length,
    late: rows.filter((r) => r.late).length,
    total: rows.length,
    amount: (report.next || rows.at(-1))?.amount ?? null,
    next: report.next || null
  };
}
function paymentMethodLabel(method) {
  const value = String(method || "").trim();
  if (/^stripe/i.test(value)) return "Stripe";
  if (/^(cash|contant)/i.test(value)) return "Contanti";
  if (/^(bonific|bank|wire)/i.test(value)) return "Bonifico";
  if (/^(carta|card|pos)\b/i.test(value)) return "Carta";
  if (/^paypal/i.test(value)) return "PayPal";
  return value ? value.charAt(0).toUpperCase() + value.slice(1) : "Da verificare";
}
function manualCashRows(state, teacherId) {
  const courses = new Map((state?.courses || []).map((course) => [course.id, course]));
  const enrollmentCourse = new Map(
    (state?.enrollments || []).filter((enrollment) => courses.has(enrollment.corso)).map((enrollment) => [enrollment.id, enrollment.corso])
  );
  const seen2 = /* @__PURE__ */ new Set();
  const rows = [];
  for (const payment of state?.payments || []) {
    if (!teacherId || payment.registratoDa !== teacherId || !/^contanti$/i.test(String(payment.metodo || "").trim()) || isReferencePayment(payment) || payment.testOnly === true || payment.annullata === true || /\b(test|collaudo|sandbox)\b/i.test([payment.fonte, payment.origin, payment.note].join(" ")) || !validDate(payment.data) || payment.id && seen2.has(payment.id))
      continue;
    const courseId = enrollmentCourse.get(payment.iscrizione);
    const amount = Math.round(Number(payment.importo) * 100);
    if (!courseId || !Number.isSafeInteger(amount) || amount <= 0) continue;
    if (payment.id) seen2.add(payment.id);
    rows.push({ month: payment.data.slice(0, 7), courseId, course: courses.get(courseId).nome || courseId, amount });
  }
  return rows;
}
function monthlyCash(rows) {
  const byMonth = /* @__PURE__ */ new Map();
  for (const { month, courseId, amount } of rows) {
    const row = byMonth.get(month) || { month, amount: 0, count: 0, courses: /* @__PURE__ */ new Set() };
    row.amount += amount;
    row.count += 1;
    row.courses.add(courseId);
    byMonth.set(month, row);
  }
  const months = [...byMonth.values()].sort((a, b) => a.month.localeCompare(b.month)).map(({ courses, ...row }) => ({ ...row, courses: courses.size }));
  return {
    total: months.reduce((sum, row) => sum + row.amount, 0),
    count: months.reduce((sum, row) => sum + row.count, 0),
    months
  };
}
function teacherManualCashReport(state, teacherId) {
  return monthlyCash(manualCashRows(state, teacherId));
}
function teacherManualCashByCourse(state, teacherId) {
  const byCourse = /* @__PURE__ */ new Map();
  for (const { courseId, course, amount } of manualCashRows(state, teacherId)) {
    const row = byCourse.get(courseId) || { id: courseId, course, amount: 0, count: 0 };
    row.amount += amount;
    row.count += 1;
    byCourse.set(courseId, row);
  }
  return [...byCourse.values()].sort((a, b) => b.amount - a.amount);
}
function teacherManualCashDemo() {
  const rows = [
    ["2026-10", "demo-a", "Corso DEMO A", 7500],
    ["2026-10", "demo-a", "Corso DEMO A", 7500],
    ["2026-10", "demo-b", "Corso DEMO B", 6e3],
    ["2026-11", "demo-a", "Corso DEMO A", 7500],
    ["2026-11", "demo-b", "Corso DEMO B", 6e3],
    ["2026-11", "demo-c", "Corso DEMO C", 5e3],
    ["2026-11", "demo-c", "Corso DEMO C", 5e3]
  ].map(([month, courseId, course, amount]) => ({ month, courseId, course, amount }));
  const byCourse = /* @__PURE__ */ new Map();
  for (const r of rows) {
    const c = byCourse.get(r.courseId) || { id: r.courseId, course: r.course, amount: 0, count: 0 };
    c.amount += r.amount;
    c.count += 1;
    byCourse.set(r.courseId, c);
  }
  return { ...monthlyCash(rows), byCourse: [...byCourse.values()].sort((a, b) => b.amount - a.amount) };
}
function courseTeacherLabel(course, users = []) {
  const linked = course?.docente ? users.find((u) => u.id === course.docente)?.nome : "";
  if (linked) return { text: "Insegnante: " + linked, assigned: true };
  const name = String(course?.docenteNome || "").trim();
  if (name) return { text: "Insegnante: " + name, assigned: true };
  const source = String(course?.docenteFonte || "").trim();
  if (source) return { text: "Insegnante: " + source + " (da collegare)", assigned: false };
  return { text: "Insegnante: non assegnato", assigned: false };
}
function paymentCourses(state, actor) {
  const courses = state?.courses || [];
  if (actor?.ruolo === "Amministratore") return courses.filter((c) => !c.cestinato);
  if (actor?.ruolo === "Docente") return courses.filter((c) => c.docente === actor.id);
  return courses;
}
var init_teacher_view = __esm({
  "public/teacher-view.js"() {
    init_dues();
  }
});

// public/ui/dues.js
function renderDues() {
  $("view").classList.add("dues-page");
  const search = el("input", void 0, $("toolbar"));
  search.type = "search";
  search.placeholder = "Cerca allievo o corso";
  search.setAttribute("aria-label", "Cerca nello scadenziario");
  const filter = el("select", void 0, $("toolbar"));
  filter.setAttribute("aria-label", "Filtra saldi");
  for (const text2 of ["Tutte", "Con scaduti", "Con residuo", "Da verificare"]) el("option", text2, filter);
  const reports = () => ui.snapshot.state.enrollments.map((e) => ({
    e,
    r: ui.snapshot.dues?.find((r) => r.id === e.id) || {
      available: false,
      reason: "Saldo non disponibile"
    }
  })).filter(
    ({ e, r }) => [ref("users", e.utente), formatValue(ui.snapshot.state, "corso", e.corso)].join(" ").toLowerCase().includes(search.value.toLowerCase()) && (filter.value === "Tutte" || filter.value === "Con scaduti" && r.overdue > 0 || filter.value === "Con residuo" && r.remaining > 0 || filter.value === "Da verificare" && !r.available)
  );
  const draw = () => {
    $("view").replaceChildren();
    el(
      "p",
      "I versamenti coprono le rate più vecchie. Un piano “Stimato” va verificato con le quote originali; le iscrizioni sospese o incomplete non generano saldi.",
      $("view")
    );
    const rows = reports(), known = rows.filter((x) => x.r.available), stats = el("div", void 0, $("view"));
    stats.className = "stats dues-stats";
    for (const [label2, key2] of [
      ["Previsto nel piano", "expected"],
      ["Pagato alla data odierna", "totalPaid"],
      ["Residuo complessivo", "remaining"],
      ["Residuo scaduto", "overdue"]
    ]) {
      const card = el("article", void 0, stats);
      el("span", label2, card);
      el("strong", known.length ? money(known.reduce((n, x) => n + x.r[key2], 0)) : "Non disponibile", card);
    }
    if (rows.some((x) => !x.r.available))
      el(
        "p",
        "I totali escludono " + rows.filter((x) => !x.r.available).length + " iscrizioni da verificare.",
        $("view")
      );
    const wrap = el("div", void 0, $("view"));
    wrap.className = "table";
    const t = el("table", void 0, wrap), thead = el("thead", void 0, t), head = el("tr", void 0, thead);
    for (const text2 of ["Allievo e corso", "Piano", "Previsto", "Pagato", "Residuo", "Scaduto", "Azioni"])
      el("th", text2, head);
    const body = el("tbody", void 0, t);
    for (const { e, r } of rows) {
      const tr = el("tr", void 0, body);
      const person = el("td", void 0, tr);
      el("strong", ref("users", e.utente), person);
      el("small", formatValue(ui.snapshot.state, "corso", e.corso), person);
      el("td", e.piano + " · " + (r.source || "Da verificare"), tr);
      for (const key2 of ["expected", "totalPaid", "remaining", "overdue"])
        el("td", r.available ? money(r[key2]) : "Da verificare", tr);
      const actions = el("td", void 0, tr);
      button("Rate e dettagli", () => showDues(e, r), actions);
    }
    if (!rows.length) el("p", "Nessuna iscrizione corrisponde al filtro.", $("view"));
  };
  search.oninput = draw;
  filter.onchange = draw;
  button(
    "Scarica CSV dei saldi",
    () => {
      const quote = (value) => '"' + String(value ?? "").replace(/^[=+\-@\t\r]/, "'$&").replaceAll('"', '""') + '"';
      const rows = [
        [
          "Allievo",
          "Corso",
          "Piano",
          "Origine",
          "Previsto EUR",
          "Pagato EUR",
          "Residuo EUR",
          "Scaduto EUR",
          "Credito EUR"
        ],
        ...reports().map(({ e, r }) => [
          ref("users", e.utente),
          formatValue(ui.snapshot.state, "corso", e.corso),
          e.piano,
          r.source || r.reason,
          ...["expected", "totalPaid", "remaining", "overdue", "credit"].map(
            (k) => r.available ? (r[k] / 100).toFixed(2) : "Da verificare"
          )
        ])
      ];
      downloadText(
        "\uFEFF" + rows.map((row) => row.map(quote).join(";")).join("\r\n"),
        "artyou-saldi.csv",
        "text/csv;charset=utf-8"
      );
    },
    $("toolbar")
  );
  draw();
}
function showDues(e, r) {
  $("detail-title").textContent = "Rate · " + ref("users", e.utente);
  $("detail-body").replaceChildren();
  const root = $("detail-body");
  el("p", formatValue(ui.snapshot.state, "corso", e.corso) + " · " + e.piano, root);
  if (!r.available) el("p", r.reason, root).className = "dues-unavailable";
  else {
    el("p", "Piano " + r.source.toLowerCase() + " · Credito eccedente: " + money(r.credit), root);
    const wrap = el("div", void 0, root);
    wrap.className = "table";
    const t = el("table", void 0, wrap), h = el("tr", void 0, t);
    for (const text2 of ["Rata", "Scadenza", "Previsto", "Pagato", "Residuo", "Stato"]) el("th", text2, h);
    for (const row of r.rows) {
      const tr = el("tr", void 0, t);
      for (const value of [
        row.number,
        row.data,
        money(row.amount),
        money(row.paid),
        money(row.remaining),
        row.status
      ])
        el("td", String(value), tr);
    }
  }
  button(
    ui.snapshot.actor.ruolo === "Membro" ? "Vai ai pagamenti" : "Registra pagamento",
    () => {
      $("detail").close();
      ui.section = "payments";
      render();
    },
    root
  );
  if (ui.snapshot.actor.ruolo === "Amministratore")
    button("Inserisci o correggi piano originale", () => planEditor(e, r), root);
  $("detail").showModal();
}
function planEditor(e, r) {
  $("detail-title").textContent = "Piano originale · " + ref("users", e.utente);
  $("detail-body").replaceChildren();
  const form = el("form", void 0, $("detail-body"));
  el(
    "p",
    "Trascrivi le quote originali verificate. Il piano registrato sostituisce le stime; i pagamenti esistenti restano associati e vengono ricalcolati sulle rate. La riconciliazione complessiva dei dati importati resta necessaria.",
    form
  );
  const rows = el("div", void 0, form);
  let fields = [];
  const add = (value) => {
    if (fields.length >= 120) return;
    const line = el("div", void 0, rows);
    line.className = "dates";
    const date = formInput(line, "Data rata", "date", value?.data), amount = formInput(line, "Importo rata (€)", "number", value?.importo);
    amount.min = "0.01";
    amount.step = "0.01";
    const record = { line, date, amount };
    fields.push(record);
    button(
      "Rimuovi rata",
      () => {
        line.remove();
        fields = fields.filter((f) => f !== record);
      },
      line
    );
  };
  const originals = e.scadenze || (r.available ? r.rows.map((x) => ({ data: x.data, importo: x.amount / 100 })) : []);
  for (const row of originals) add(row);
  if (!fields.length) add();
  button("Aggiungi rata", () => add(), form);
  const error = el("p", void 0, form);
  error.setAttribute("role", "alert");
  el("button", "Registra piano verificato", form).type = "submit";
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    try {
      await write("plan", {
        iscrizione: e.id,
        scadenze: fields.map((f) => ({ data: f.date.value, importo: Number(f.amount.value) }))
      });
      $("detail").close();
    } catch (e2) {
      error.textContent = e2.message;
    }
  };
}
var init_dues2 = __esm({
  "public/ui/dues.js"() {
    init_fields();
    init_state();
    init_core();
    init_render();
  }
});

// public/ui/course-payments.js
function icon(name, parent) {
  const svg2 = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  for (const [k, v] of Object.entries({
    viewBox: "0 0 24 24",
    "aria-hidden": "true",
    focusable: "false"
  }))
    svg2.setAttribute(k, v);
  svg2.classList.add("pay-action-icon", "pay-action-icon-" + name);
  const path = document.createElementNS(svg2.namespaceURI, "path");
  path.setAttribute("d", icons[name]);
  svg2.append(path);
  parent.replaceChildren(svg2);
}
function badge(text2, tone, parent) {
  const b = el("span", text2, parent);
  b.className = "pay-badge pay-badge-" + tone;
  return b;
}
function reportFor(enrollment) {
  return ui.snapshot.dues?.find((r) => r.id === enrollment.id) || { available: false, reason: "Da verificare" };
}
function registeredBy(payment, enrollment) {
  if (payment.registratoDa) {
    const name = ref("users", payment.registratoDa);
    return name === payment.registratoDa ? "Segreteria" : name;
  }
  if (/^stripe/i.test(payment.metodo || "")) return ref("users", enrollment.utente);
  return "Archivio importato";
}
function openDialog(title, kind) {
  const dialog = $("detail");
  $("detail-title").textContent = title;
  $("detail-body").replaceChildren();
  dialog.classList.add("pay-dialog", "pay-dialog-" + kind);
  dialog.addEventListener("close", () => dialog.classList.remove("pay-dialog", "pay-dialog-" + kind), {
    once: true
  });
  return $("detail-body");
}
function showEnrollmentDetail(enrollment, payments) {
  const report = reportFor(enrollment), summary = enrollmentPaymentSummary(report), status = enrollmentPaymentStatus(report), student = ui.snapshot.state.users?.find((u) => u.id === enrollment.utente);
  const root = openDialog("Dettaglio Iscrizione", "detail");
  const who = el("div", void 0, root);
  who.className = "pay-detail-who";
  el("h3", ref("users", enrollment.utente), who);
  if (student?.email) el("p", student.email, who);
  const recap = el("section", void 0, root);
  recap.className = "pay-detail-recap";
  el("h4", "Riepilogo Stato Pagamenti", recap);
  if (report.available) {
    const chips = el("div", void 0, recap);
    badge("Pagate: " + summary.paid, "paid", chips);
    badge("In ritardo: " + summary.late, summary.late ? "late" : "late-zero", chips);
  } else el("p", report.reason || "Piano da verificare.", recap).className = "pay-detail-note";
  const facts = el("dl", void 0, root);
  facts.className = "pay-detail-facts";
  const fact = (label2, value) => {
    const row = el("div", void 0, facts);
    el("dt", label2, row);
    const dd = el("dd", void 0, row);
    if (value instanceof Node) dd.append(value);
    else dd.textContent = value;
    return dd;
  };
  fact("Metodo Pagamento", enrollment.piano || "Da verificare");
  const statusBadge = document.createElement("span");
  statusBadge.textContent = status.label;
  statusBadge.className = "pay-badge pay-badge-" + status.tone;
  fact("Stato Pagamento", statusBadge);
  fact("Importo", summary.amount === null ? "—" : money(summary.amount)).className = "pay-detail-amount";
  fact("Iscritto a partire da", monthYear(enrollment.inizio));
  fact("Prossima Scadenza Pagamento", summary.next ? longDate(summary.next.data) : "Nessuna");
  fact("Rate", summary.available ? summary.paid + "/" + summary.total : "—");
  const history2 = el("section", void 0, root);
  history2.className = "pay-detail-history";
  el("h4", "Storico Pagamenti:", history2);
  const own = payments.filter((p) => p.iscrizione === enrollment.id).sort((a, b) => String(b.data).localeCompare(String(a.data)));
  if (!own.length) el("p", "Nessun pagamento registrato.", history2).className = "pay-detail-note";
  for (const p of own) {
    const item = el("article", void 0, history2);
    item.className = "pay-history-item";
    const text2 = el("div", void 0, item);
    el("strong", "Pagamento - " + euro(p.importo), text2);
    el("span", "Registrato da: " + registeredBy(p, enrollment), text2);
    el("small", "Registrato il: " + longDate(p.data), text2);
    if (p.note) el("em", p.note, text2);
    badge(paymentMethodLabel(p.metodo), "method", item);
  }
  renderReminderSection(root, enrollment);
  const actions = el("div", void 0, root);
  actions.className = "pay-detail-actions";
  button("Piano rate completo", () => showDues(enrollment, report), actions).className = "pay-link-button";
  button("Registra pagamento", () => showPaymentForm(enrollment), actions).className = "pay-primary-button";
  if (!$("detail").open) $("detail").showModal();
}
function showPaymentForm(enrollment) {
  const report = reportFor(enrollment), name = ref("users", enrollment.utente);
  const root = openDialog("Registra pagamento", "form");
  el("p", name + " · " + (enrollment.piano || "Piano da verificare"), root).className = "pay-form-intro";
  const form = el("form", void 0, root);
  form.className = "pay-form";
  const amountLabel = el("label", "Importo (€)", form);
  const amount = el("input", void 0, amountLabel);
  amount.type = "number";
  amount.min = "0.01";
  amount.step = "0.01";
  amount.required = true;
  amount.inputMode = "decimal";
  if (report.available && report.next?.remaining) amount.value = (report.next.remaining / 100).toFixed(2);
  const cashNotice = el("p", "Registrazione manuale del docente: solo pagamenti ricevuti in contanti. Carta e PayPal vengono registrati automaticamente dopo la conferma del pagamento.", form);
  cashNotice.className = "pay-form-note";
  const method = "Contanti";
  const requestId2 = crypto.randomUUID();
  const noteLabel = el("label", "Note", form);
  const note = el("textarea", void 0, noteLabel);
  note.maxLength = 2e3;
  note.rows = 3;
  note.placeholder = "Es. rata di novembre consegnata a lezione";
  const error = el("p", void 0, form);
  error.className = "pay-form-error";
  error.setAttribute("role", "alert");
  const actions = el("div", void 0, form);
  actions.className = "pay-detail-actions";
  const back = el("button", "Annulla", actions);
  back.type = "button";
  back.className = "pay-link-button";
  back.onclick = () => $("detail").close();
  const save = el("button", "Registra pagamento", actions);
  save.type = "submit";
  save.className = "pay-primary-button";
  if (ui.snapshot?.capabilities?.consultation) save.disabled = true;
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const value = Number(amount.value);
    if (!Number.isFinite(value) || value <= 0) {
      error.textContent = "Inserisci un importo maggiore di zero.";
      return;
    }
    save.disabled = true;
    error.textContent = "";
    try {
      await write("payment", {
        iscrizione: enrollment.id,
        importo: value,
        metodo: method,
        note: note.value.trim(),
        requestId: requestId2
      });
      $("detail").close();
    } catch (err) {
      error.textContent = err.message;
      save.disabled = false;
    }
  };
  if (!$("detail").open) $("detail").showModal();
  amount.focus();
}
function renderCoursePayments(view, course, enrollments, payments) {
  const months = paymentMonths(course);
  const visual = el("article", void 0, view);
  visual.className = "course-payments-panel pay-panel";
  el("h3", "Visuale Pagamenti", visual);
  if (!enrollments.length) el("p", "Nessun iscritto a questo corso.", visual);
  else if (!months.length) el("p", "Date del corso da verificare.", visual);
  else {
    const wrap2 = el("div", void 0, visual);
    wrap2.className = "pay-coverage-wrap";
    wrap2.tabIndex = 0;
    wrap2.setAttribute("role", "region");
    wrap2.setAttribute("aria-label", "Visuale pagamenti " + course.nome + " (scorrevole)");
    const table3 = el("table", void 0, wrap2);
    table3.className = "pay-coverage";
    const head2 = el("tr", void 0, el("thead", void 0, table3));
    el("th", "Iscritto", head2).scope = "col";
    for (const month of months) el("th", monthLabel2(month), head2).scope = "col";
    const body2 = el("tbody", void 0, table3);
    for (const e of enrollments) {
      const row = el("tr", void 0, body2), name = ref("users", e.utente), report = reportFor(e);
      el("th", name, row).scope = "row";
      for (const month of months) {
        const cell = coverageCell(report, month), td = el("td", void 0, row);
        td.className = "cov-" + cell.tone;
        const dot = el("span", void 0, td);
        dot.className = "cov-dot";
        td.title = name + " · " + monthLabel2(month) + " · " + cell.label + (cell.installment ? " · rata del " + longDate(cell.installment.data) : "");
        dot.setAttribute("aria-label", td.title);
        dot.setAttribute("role", "img");
      }
    }
    const legend = el("p", void 0, visual);
    legend.className = "pay-coverage-legend";
    for (const [tone, text2] of [
      ["paid", "Mese coperto"],
      ["partial", "Rata versata in parte"],
      ["unknown", "Piano da verificare"]
    ]) {
      const item = el("span", void 0, legend);
      el("i", void 0, item).className = "cov-swatch cov-" + tone;
      item.append(text2);
    }
  }
  const manage = el("article", void 0, view);
  manage.className = "course-payments-panel pay-panel";
  el("h3", "Gestione Pagamenti", manage);
  if (!enrollments.length) {
    el("p", "Nessun iscritto a questo corso.", manage);
    return;
  }
  const wrap = el("div", void 0, manage);
  wrap.className = "pay-manage-wrap";
  const table2 = el("table", void 0, wrap);
  table2.className = "pay-manage";
  const head = el("tr", void 0, el("thead", void 0, table2));
  for (const label2 of ["Iscritto", "Pagamento", "Importo", "Stato", "Azioni"])
    el("th", label2, head).scope = "col";
  const body = el("tbody", void 0, table2);
  for (const e of enrollments) {
    const report = reportFor(e), summary = enrollmentPaymentSummary(report), status = enrollmentPaymentStatus(report), name = ref("users", e.utente);
    const row = el("tr", void 0, body);
    el("th", name, row).scope = "row";
    el("td", e.piano || "Da verificare", row).dataset.label = "Pagamento";
    el("td", summary.amount === null ? "—" : money(summary.amount), row).dataset.label = "Importo";
    const statusCell = el("td", void 0, row);
    statusCell.dataset.label = "Stato";
    badge(status.label, status.tone, statusCell);
    const actions = el("td", void 0, row);
    actions.className = "pay-actions";
    const eye = button("Dettaglio iscrizione", () => showEnrollmentDetail(e, payments), actions);
    eye.className = "pay-action pay-action-view";
    icon("eye", eye);
    eye.setAttribute("aria-label", "Dettaglio iscrizione di " + name);
    eye.dataset.tip = "Dettaglio iscrizione";
    const add = button("Registra pagamento", () => showPaymentForm(e), actions);
    const settled = report.available && report.remaining === 0;
    add.className = "pay-action pay-action-add" + (settled ? " is-settled" : "");
    icon("euro", add);
    add.setAttribute("aria-label", "Registra pagamento per " + name);
    add.dataset.tip = "Registra pagamento";
  }
}
var icons, euro, longDate, monthYear;
var init_course_payments = __esm({
  "public/ui/course-payments.js"() {
    init_teacher_view();
    init_state();
    init_core();
    init_dues2();
    init_payment_reminders();
    icons = {
      eye: "M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Zm10 3.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4Z",
      euro: "M17.5 6.2A7 7 0 0 0 7.8 9.5M17.5 17.8a7 7 0 0 1-9.7-3.3M4 10.5h10M4 13.5h10"
    };
    euro = (value) => Number(value || 0).toLocaleString("it-IT", { style: "currency", currency: "EUR" });
    longDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value || "") ? (/* @__PURE__ */ new Date(value + "T12:00:00Z")).toLocaleDateString("it-IT", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      timeZone: "UTC"
    }) : "—";
    monthYear = (value) => /^\d{4}-\d{2}/.test(value || "") ? (/* @__PURE__ */ new Date(value.slice(0, 7) + "-01T12:00:00Z")).toLocaleDateString("it-IT", {
      month: "long",
      year: "numeric",
      timeZone: "UTC"
    }) : "—";
  }
});

// public/ui/calendar.js
function renderCalendar() {
  if (ui.snapshot.actor.ruolo === "Membro" && !ui.snapshot.state.enrollments.length) {
    el(
      "p",
      "Non sei iscritto a nessun corso nella copia. Consulta il catalogo per vedere i percorsi disponibili.",
      $("view")
    );
    button("Vai ai Corsi", () => goTo("courses"), $("view"));
    return;
  }
  let calendarLessons = ui.snapshot.state.lessons;
  if (ui.snapshot.actor.ruolo === "Membro") {
    const ownIds = new Set(
      ui.snapshot.state.enrollments.filter((e) => e.utente === ui.snapshot.actor.id).map((e) => e.corso)
    );
    if (ui.memberCalendarCourse && !ownIds.has(ui.memberCalendarCourse)) ui.memberCalendarCourse = "";
    const filter = el("select", void 0, $("toolbar"));
    filter.setAttribute("aria-label", "Filtra calendario per corso");
    el("option", "Tutti i miei corsi", filter).value = "";
    for (const c of ui.snapshot.state.courses.filter((c2) => ownIds.has(c2.id)))
      el("option", c.nome + " · " + (c.sede || ""), filter).value = c.id;
    filter.value = ui.memberCalendarCourse;
    filter.onchange = () => {
      ui.memberCalendarCourse = filter.value;
      render();
    };
    calendarLessons = calendarLessons.filter(
      (l) => ownIds.has(l.corso) && (!ui.memberCalendarCourse || l.corso === ui.memberCalendarCourse)
    );
    button(
      "Oggi",
      () => {
        ui.calendarMonth = (/* @__PURE__ */ new Date()).toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" }).slice(0, 7);
        render();
      },
      $("toolbar")
    );
    if (ui.snapshot.state.sourceCoverage?.attendanceComplete === false)
      el(
        "p",
        "Le presenze importate possono essere incomplete. “Non compilata” non significa assenza.",
        $("view")
      ).className = "notice";
  }
  const [year2, month] = ui.calendarMonth.split("-").map(Number), date = new Date(Date.UTC(year2, month - 1, 1, 12)), staff = ui.snapshot.actor.ruolo !== "Membro";
  const change = (step) => {
    const d = new Date(Date.UTC(year2, month - 1 + step, 1, 12));
    ui.calendarMonth = d.toISOString().slice(0, 7);
    render();
  };
  const navigation = el("div", void 0, $("toolbar"));
  navigation.className = "calendar-navigation";
  const tools = el("div", void 0, $("toolbar"));
  tools.className = "calendar-tools";
  button("← Mese precedente", () => change(-1), navigation);
  el(
    "strong",
    date.toLocaleDateString("it-IT", { month: "long", year: "numeric", timeZone: "UTC" }),
    navigation
  );
  button("Mese successivo →", () => change(1), navigation);
  if (staff) button("Oggi", () => {
    ui.calendarMonth = (/* @__PURE__ */ new Date()).toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" }).slice(0, 7);
    render();
  }, navigation);
  button(
    "↓ Scarica calendario",
    () => downloadText(
      calendarFile(
        calendarLessons.filter((l) => l.stato !== "Annullata"),
        ui.snapshot.state.courses
      ),
      "artyou-calendario.ics",
      "text/calendar"
    ),
    tools
  );
  if (staff) {
    button("+ Aggiungi lezione", () => editor("lessons", {}), tools);
    button("Crea serie settimanale", () => seriesEditor(), tools);
  }
  el(
    "p",
    staff ? "Le lezioni annullate restano visibili nello storico. Le presenze registrate impediscono spostamenti o annullamenti accidentali." : "Lezioni dei tuoi corsi. Apri una data per consultare sede, orario e presenza registrata.",
    $("view")
  ).className = "calendar-help";
  const summary = el("div", void 0, $("view"));
  summary.className = "calendar-month-summary";
  const monthCount = calendarLessons.filter((l) => l.data.startsWith(ui.calendarMonth) && l.stato !== "Annullata").length;
  el("strong", monthCount + (monthCount === 1 ? " lezione in programma" : " lezioni in programma"), summary);
  el("span", "Seleziona una lezione per aprire il dettaglio", summary);
  const grid = el("div", void 0, $("view"));
  grid.className = "calendar-grid";
  for (const day of ["Lun", "Mar", "Mer", "Gio", "Ven", "Sab", "Dom"]) {
    const d = el("div", day, grid);
    d.className = "calendar-weekday";
  }
  for (let i = 0; i < (date.getUTCDay() + 6) % 7; i++) el("div", "", grid);
  const count = new Date(Date.UTC(year2, month, 0)).getUTCDate();
  for (let i = 1; i <= count; i++) {
    const key2 = ui.calendarMonth + "-" + String(i).padStart(2, "0"), cell = el("div", void 0, grid);
    cell.className = "calendar-day";
    const today5 = (/* @__PURE__ */ new Date()).toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
    cell.classList.toggle("is-today", key2 === today5);
    cell.classList.toggle("is-weekend", (/* @__PURE__ */ new Date(key2 + "T12:00:00Z")).getUTCDay() % 6 === 0);
    if (key2 === today5) cell.setAttribute("aria-label", "Oggi, " + i);
    el("strong", String(i), cell);
    for (const l of calendarLessons.filter((l2) => l2.data === key2)) {
      const b = button(
        ref("courses", l.corso) + (l.stato === "Annullata" ? " · Annullata" : ""),
        () => lessonDetail(l),
        cell
      );
      b.className = l.stato === "Annullata" ? "calendar-event cancelled" : "calendar-event";
      const course = ui.snapshot.state.courses.find((c) => c.id === l.corso);
      if (course?.orario) el("small", course.orario, b).className = "calendar-event-time";
    }
  }
  const agenda = el("div", void 0, $("view"));
  agenda.className = "calendar-agenda";
  const monthLessons = calendarLessons.filter((l) => l.data.startsWith(ui.calendarMonth)).sort(
    (x, y) => x.data.localeCompare(y.data) || ref("courses", x.corso).localeCompare(ref("courses", y.corso))
  );
  if (!monthLessons.length) el("p", "Nessuna lezione in questo mese.", agenda);
  for (const l of monthLessons) {
    const item = button("", () => lessonDetail(l), agenda);
    item.className = "calendar-agenda-item" + (l.stato === "Annullata" ? " cancelled" : "");
    el(
      "strong",
      (/* @__PURE__ */ new Date(l.data + "T12:00:00Z")).toLocaleDateString("it-IT", {
        weekday: "short",
        day: "numeric",
        month: "short",
        timeZone: "UTC"
      }),
      item
    );
    el("span", ref("courses", l.corso), item);
    if (l.stato === "Annullata") el("small", "Annullata", item);
  }
}
function renderTeacherCourses() {
  const view = $("view"), courses = ui.snapshot.state.courses || [];
  if (ui.teacherCourseId && !courses.some((c2) => c2.id === ui.teacherCourseId)) ui.teacherCourseId = null;
  if (ui.teacherAutoOpen) {
    ui.teacherAutoOpen = false;
    if (!ui.teacherCourseId && courses.length === 1) ui.teacherCourseId = courses[0].id;
  }
  if (!ui.teacherCourseId) {
    const totals = teacherSummary(ui.snapshot.state), stats = el("div", void 0, view);
    stats.className = "stats";
    for (const [label2, value] of [
      ["Corsi gestiti", totals.courses],
      ["Studenti totali", totals.students],
      ["Iscrizioni attive", totals.enrollments]
    ]) {
      const card = el("article", void 0, stats);
      el("strong", String(value), card);
      el("span", label2, card);
    }
    const cash = teacherManualCashReport(ui.snapshot.state, ui.snapshot.actor.id);
    const cashPanel = el("article", void 0, view);
    cashPanel.className = "course-payments-panel pay-panel teacher-cash-summary";
    const cashHeading = el("div", void 0, cashPanel);
    cashHeading.className = "course-section-heading";
    el("h3", "Incassi manuali in contanti", cashHeading);
    el("p", "Totale dei contanti registrati direttamente da te su tutti i corsi assegnati", cashPanel);
    const cashStats = el("div", void 0, cashPanel);
    cashStats.className = "course-kpi-grid";
    for (const [label2, value] of [
      ["Totale registrato", (cash.total / 100).toLocaleString("it-IT", { style: "currency", currency: "EUR" })],
      ["Registrazioni", cash.count],
      ["Corsi gestiti", totals.courses]
    ]) {
      const item = el("article", void 0, cashStats);
      item.className = "course-kpi orange";
      el("span", label2, item);
      el("strong", String(value), item);
    }
    if (cash.months.length) {
      const cashWrap = el("div", void 0, cashPanel);
      cashWrap.className = "pay-manage-wrap";
      const cashTable = el("table", void 0, cashWrap);
      cashTable.className = "pay-manage";
      const cashHead = el("tr", void 0, el("thead", void 0, cashTable));
      for (const label2 of ["Mese", "Registrazioni", "Corsi", "Contanti inseriti"])
        el("th", label2, cashHead).scope = "col";
      const cashBody = el("tbody", void 0, cashTable);
      for (const month of cash.months) {
        const row = el("tr", void 0, cashBody);
        el("th", monthLabel2(month.month), row).scope = "row";
        el("td", String(month.count), row);
        el("td", String(month.courses), row);
        el("td", (month.amount / 100).toLocaleString("it-IT", { style: "currency", currency: "EUR" }), row);
      }
    } else {
      el("p", "Non risultano ancora registrazioni manuali in contanti sui tuoi corsi.", cashPanel);
    }
    button("Calendario corsi", () => goTo("lessons"), view);
    el(
      "p",
      "Apri un corso per gestire in un’unica schermata informazioni, registro presenze, pagamenti e andamento. ",
      view
    ).className = "course-hub-intro";
    const grid = el("div", void 0, view);
    grid.className = "teacher-course-grid";
    for (const c2 of courses) {
      const card = el("article", void 0, grid);
      card.className = "teacher-course-summary";
      const top = el("div", void 0, card);
      top.className = "teacher-course-summary-head";
      const title = el("div", void 0, top);
      el("h2", c2.nome, title);
      el("p", [c2.sede, c2.giorni, c2.orario].filter(Boolean).join(" · "), title);
      const badge2 = el("span", c2.stato || "Corso", top);
      badge2.className = "course-badge";
      const enrollments2 = ui.snapshot.state.enrollments.filter((e) => e.corso === c2.id && !e.sospesa);
      const lessons2 = ui.snapshot.state.lessons.filter((l) => l.corso === c2.id && l.stato !== "Annullata");
      const stats2 = el("div", void 0, card);
      stats2.className = "teacher-course-mini-stats";
      for (const [label2, value] of [
        ["Iscritti", enrollments2.length + "/" + (c2.posti || "—")],
        ["Lezioni", lessons2.length],
        ["Anno", c2.anno || "—"]
      ]) {
        const item = el("div", void 0, stats2);
        el("strong", String(value), item);
        el("span", label2, item);
      }
      button(
        "Apri gestione corso",
        () => {
          ui.teacherCourseId = c2.id;
          render();
        },
        card
      ).className = "course-open-button";
    }
    if (!courses.length) el("p", "Nessun corso assegnato.", view);
    return;
  }
  const c = courses.find((x) => x.id === ui.teacherCourseId);
  const enrollments = ui.snapshot.state.enrollments.filter((e) => e.corso === c.id && !e.sospesa);
  const lessons = ui.snapshot.state.lessons.filter((l) => l.corso === c.id && l.stato !== "Annullata").sort((a, b) => a.data.localeCompare(b.data));
  const payments = ui.snapshot.state.payments.filter((p) => enrollments.some((e) => e.id === p.iscrizione));
  const attendance = ui.snapshot.state.attendance.filter(
    (a) => lessons.some((l) => l.id === a.lezione) && enrollments.some((e) => e.id === a.iscrizione)
  );
  const topbar = el("div", void 0, view);
  topbar.className = "course-detail-topbar";
  button(
    "← Tutti i corsi",
    () => {
      ui.teacherCourseId = null;
      render();
    },
    topbar
  ).className = "secondary-course-button";
  const heading = el("div", void 0, topbar);
  el("h2", c.nome, heading);
  el("p", [c.sede, c.giorni, c.orario].filter(Boolean).join(" · "), heading);
  const info = el("article", void 0, view);
  info.className = "course-info-panel";
  const infoHead = el("div", void 0, info);
  infoHead.className = "course-section-heading";
  el("h3", "Info corso", infoHead);
  el("span", c.stato || "Corso", infoHead).className = "course-badge";
  const infoGrid = el("div", void 0, info);
  infoGrid.className = "course-info-grid";
  for (const [label2, value] of [
    ["Sede", c.sede || "—"],
    ["Anno di corso", c.anno || "—"],
    ["Posti", enrollments.length + "/" + (c.posti || "—")],
    ["Data inizio", c.inizio || "—"],
    ["Data fine", c.fine || "—"],
    ["Giorno e ora", [c.giorni, c.orario].filter(Boolean).join(" · ") || "—"]
  ]) {
    const item = el("div", void 0, infoGrid);
    el("span", label2, item);
    el("strong", String(value), item);
  }
  const overview = el("div", void 0, view);
  overview.className = "course-kpi-grid";
  const paid = payments.reduce((n, p) => n + Number(p.importo || 0), 0);
  const marked = attendance.filter((a) => a.presente === true || a.presente === false).length;
  const possible = Math.max(1, enrollments.length * lessons.length);
  for (const [label2, value, tone] of [
    ["Iscritti attivi", enrollments.length, "blue"],
    ["Lezioni", lessons.length, "purple"],
    ["Presenze compilate", Math.round(marked / possible * 100) + "%", "green"],
    ["Incassi registrati", paid.toLocaleString("it-IT", { style: "currency", currency: "EUR" }), "orange"]
  ]) {
    const k = el("article", void 0, overview);
    k.className = "course-kpi " + tone;
    el("span", label2, k);
    el("strong", String(value), k);
  }
  const register = el("article", void 0, view);
  register.className = "course-register-panel";
  const regHead = el("div", void 0, register);
  regHead.className = "course-section-heading";
  const regTitle = el("div", void 0, regHead);
  el("h3", "Registro presenze", regTitle);
  el("p", "Clic sulla casella: verde presente, giallo ocra assente, vuota da compilare.", regTitle);
  button("+ Aggiungi data", () => editor("lessons", { corso: c.id }), regHead).className = "compact-action";
  if (!lessons.length || !enrollments.length)
    el(
      "p",
      !lessons.length ? "Aggiungi una lezione per iniziare il registro." : "Nessun iscritto attivo in questo corso.",
      register
    );
  else {
    const wrap = el("div", void 0, register);
    wrap.className = "attendance-matrix-wrap";
    wrap.dataset.attendanceScroll = "corso-" + c.id;
    const table2 = el("table", void 0, wrap);
    table2.className = "attendance-matrix";
    const thead = el("thead", void 0, table2), hr = el("tr", void 0, thead);
    el("th", "Iscritto", hr);
    for (const l of lessons) {
      const th = el("th", void 0, hr);
      const d = /* @__PURE__ */ new Date(l.data + "T12:00:00Z");
      el("strong", d.toLocaleDateString("it-IT", { day: "2-digit", month: "2-digit", timeZone: "UTC" }), th);
      el("small", d.getUTCFullYear(), th);
    }
    const tbody = el("tbody", void 0, table2);
    for (const e of enrollments) {
      const tr = el("tr", void 0, tbody);
      el("th", ref("users", e.utente), tr);
      for (const l of lessons) {
        const td = el("td", void 0, tr), mark = attendance.find((a) => a.lezione === l.id && a.iscrizione === e.id);
        attendanceToggle(td, {
          lesson: l,
          enrollment: e,
          mark,
          name: ref("users", e.utente),
          dateLabel: l.data
        });
      }
    }
    attendanceLegend(register, el);
  }
  renderCoursePayments(view, c, enrollments, payments);
}
function seriesEditor() {
  $("detail-title").textContent = "Serie di lezioni settimanali";
  $("detail-body").replaceChildren();
  const form = el("form", void 0, $("detail-body")), label2 = el("label", "Corso", form), course = el("select", void 0, label2);
  for (const c of ui.snapshot.state.courses) {
    const o = el("option", c.nome + " · " + c.sede, course);
    o.value = c.id;
  }
  const start = formInput(form, "Dal", "date"), end = formInput(form, "Al", "date"), dayLabel = el("label", "Giorno della settimana", form), day = el("select", void 0, dayLabel);
  for (const [value, text2] of [
    [1, "Lunedì"],
    [2, "Martedì"],
    [3, "Mercoledì"],
    [4, "Giovedì"],
    [5, "Venerdì"],
    [6, "Sabato"],
    [0, "Domenica"]
  ]) {
    const o = el("option", text2, day);
    o.value = value;
  }
  const set = () => {
    const c = ui.snapshot.state.courses.find((c2) => c2.id === course.value);
    if (c) {
      start.value = c.inizio;
      end.value = c.fine;
    }
  };
  course.onchange = set;
  set();
  const error = el("p", void 0, form);
  error.setAttribute("role", "alert");
  el("p", "Le date già presenti, anche annullate, non vengono duplicate.", form);
  el("button", "Crea lezioni", form).type = "submit";
  form.onsubmit = async (e) => {
    e.preventDefault();
    try {
      await write("calendar", {
        action: "series",
        corso: course.value,
        inizio: start.value,
        fine: end.value,
        giorno: Number(day.value)
      });
      $("detail").close();
    } catch (e2) {
      error.textContent = e2.message;
    }
  };
  $("detail").showModal();
}
function lessonDetail(l) {
  $("detail-title").textContent = "Lezione · " + l.data;
  $("detail-body").replaceChildren();
  const root = $("detail-body");
  el("p", formatValue(ui.snapshot.state, "corso", l.corso), root);
  el("p", l.stato || "Programmata", root);
  if (ui.snapshot.actor.ruolo !== "Membro" && l.stato !== "Annullata") {
    const form = el("form", void 0, root), date = formInput(form, "Nuova data", "date", l.data), error = el("p", void 0, form);
    error.setAttribute("role", "alert");
    el("button", "Sposta lezione", form).type = "submit";
    form.onsubmit = async (e) => {
      e.preventDefault();
      try {
        await write("calendar", { action: "move", id: l.id, data: date.value });
        $("detail").close();
      } catch (e2) {
        error.textContent = e2.message;
      }
    };
    button(
      "Annulla lezione",
      async () => {
        await write("calendar", { action: "cancel", id: l.id });
        $("detail").close();
      },
      root
    );
  } else if (ui.snapshot.actor.ruolo === "Membro") {
    const c = ui.snapshot.state.courses.find((c2) => c2.id === l.corso);
    el("p", [c?.sede, c?.orario].filter(Boolean).join(" · "), root);
    for (const e of ui.snapshot.state.enrollments.filter(
      (e2) => e2.corso === l.corso && e2.utente === ui.snapshot.actor.id
    )) {
      const mark = ui.snapshot.state.attendance.find((a) => a.lezione === l.id && a.iscrizione === e.id);
      el(
        "p",
        "Presenza: " + (mark?.presente === true ? "Presente" : mark?.presente === false ? "Assente" : "Non compilata"),
        root
      );
    }
  } else el("p", "Consulta la guida per la gestione delle lezioni e delle presenze.", root);
  $("detail").showModal();
}
var init_calendar = __esm({
  "public/ui/calendar.js"() {
    init_teacher_view();
    init_fields();
    init_state();
    init_core();
    init_attendance_toggle();
    init_course_payments();
    init_editor();
    init_nav();
    init_render();
  }
});

// public/vendor/qrcode.mjs
var qrcode, QRMode, QRErrorCorrectionLevel, QRMaskPattern, QRUtil, QRMath, qrPolynomial, QRRSBlock, qrBitBuffer, qrNumber, qrAlphaNum, qr8BitByte, qrKanji, byteArrayOutputStream, base64EncodeOutputStream, base64DecodeInputStream, gifImage, createDataURL, qrcode_default, stringToBytes;
var init_qrcode = __esm({
  "public/vendor/qrcode.mjs"() {
    qrcode = function(typeNumber, errorCorrectionLevel) {
      const PAD0 = 236;
      const PAD1 = 17;
      let _typeNumber = typeNumber;
      const _errorCorrectionLevel = QRErrorCorrectionLevel[errorCorrectionLevel];
      let _modules = null;
      let _moduleCount = 0;
      let _dataCache = null;
      const _dataList = [];
      const _this = {};
      const makeImpl = function(test, maskPattern) {
        _moduleCount = _typeNumber * 4 + 17;
        _modules = (function(moduleCount) {
          const modules = new Array(moduleCount);
          for (let row = 0; row < moduleCount; row += 1) {
            modules[row] = new Array(moduleCount);
            for (let col = 0; col < moduleCount; col += 1) {
              modules[row][col] = null;
            }
          }
          return modules;
        })(_moduleCount);
        setupPositionProbePattern(0, 0);
        setupPositionProbePattern(_moduleCount - 7, 0);
        setupPositionProbePattern(0, _moduleCount - 7);
        setupPositionAdjustPattern();
        setupTimingPattern();
        setupTypeInfo(test, maskPattern);
        if (_typeNumber >= 7) {
          setupTypeNumber(test);
        }
        if (_dataCache == null) {
          _dataCache = createData(_typeNumber, _errorCorrectionLevel, _dataList);
        }
        mapData(_dataCache, maskPattern);
      };
      const setupPositionProbePattern = function(row, col) {
        for (let r = -1; r <= 7; r += 1) {
          if (row + r <= -1 || _moduleCount <= row + r) continue;
          for (let c = -1; c <= 7; c += 1) {
            if (col + c <= -1 || _moduleCount <= col + c) continue;
            if (0 <= r && r <= 6 && (c == 0 || c == 6) || 0 <= c && c <= 6 && (r == 0 || r == 6) || 2 <= r && r <= 4 && 2 <= c && c <= 4) {
              _modules[row + r][col + c] = true;
            } else {
              _modules[row + r][col + c] = false;
            }
          }
        }
      };
      const getBestMaskPattern = function() {
        let minLostPoint = 0;
        let pattern = 0;
        for (let i = 0; i < 8; i += 1) {
          makeImpl(true, i);
          const lostPoint = QRUtil.getLostPoint(_this);
          if (i == 0 || minLostPoint > lostPoint) {
            minLostPoint = lostPoint;
            pattern = i;
          }
        }
        return pattern;
      };
      const setupTimingPattern = function() {
        for (let r = 8; r < _moduleCount - 8; r += 1) {
          if (_modules[r][6] != null) {
            continue;
          }
          _modules[r][6] = r % 2 == 0;
        }
        for (let c = 8; c < _moduleCount - 8; c += 1) {
          if (_modules[6][c] != null) {
            continue;
          }
          _modules[6][c] = c % 2 == 0;
        }
      };
      const setupPositionAdjustPattern = function() {
        const pos = QRUtil.getPatternPosition(_typeNumber);
        for (let i = 0; i < pos.length; i += 1) {
          for (let j = 0; j < pos.length; j += 1) {
            const row = pos[i];
            const col = pos[j];
            if (_modules[row][col] != null) {
              continue;
            }
            for (let r = -2; r <= 2; r += 1) {
              for (let c = -2; c <= 2; c += 1) {
                if (r == -2 || r == 2 || c == -2 || c == 2 || r == 0 && c == 0) {
                  _modules[row + r][col + c] = true;
                } else {
                  _modules[row + r][col + c] = false;
                }
              }
            }
          }
        }
      };
      const setupTypeNumber = function(test) {
        const bits = QRUtil.getBCHTypeNumber(_typeNumber);
        for (let i = 0; i < 18; i += 1) {
          const mod = !test && (bits >> i & 1) == 1;
          _modules[Math.floor(i / 3)][i % 3 + _moduleCount - 8 - 3] = mod;
        }
        for (let i = 0; i < 18; i += 1) {
          const mod = !test && (bits >> i & 1) == 1;
          _modules[i % 3 + _moduleCount - 8 - 3][Math.floor(i / 3)] = mod;
        }
      };
      const setupTypeInfo = function(test, maskPattern) {
        const data = _errorCorrectionLevel << 3 | maskPattern;
        const bits = QRUtil.getBCHTypeInfo(data);
        for (let i = 0; i < 15; i += 1) {
          const mod = !test && (bits >> i & 1) == 1;
          if (i < 6) {
            _modules[i][8] = mod;
          } else if (i < 8) {
            _modules[i + 1][8] = mod;
          } else {
            _modules[_moduleCount - 15 + i][8] = mod;
          }
        }
        for (let i = 0; i < 15; i += 1) {
          const mod = !test && (bits >> i & 1) == 1;
          if (i < 8) {
            _modules[8][_moduleCount - i - 1] = mod;
          } else if (i < 9) {
            _modules[8][15 - i - 1 + 1] = mod;
          } else {
            _modules[8][15 - i - 1] = mod;
          }
        }
        _modules[_moduleCount - 8][8] = !test;
      };
      const mapData = function(data, maskPattern) {
        let inc = -1;
        let row = _moduleCount - 1;
        let bitIndex = 7;
        let byteIndex = 0;
        const maskFunc = QRUtil.getMaskFunction(maskPattern);
        for (let col = _moduleCount - 1; col > 0; col -= 2) {
          if (col == 6) col -= 1;
          while (true) {
            for (let c = 0; c < 2; c += 1) {
              if (_modules[row][col - c] == null) {
                let dark = false;
                if (byteIndex < data.length) {
                  dark = (data[byteIndex] >>> bitIndex & 1) == 1;
                }
                const mask = maskFunc(row, col - c);
                if (mask) {
                  dark = !dark;
                }
                _modules[row][col - c] = dark;
                bitIndex -= 1;
                if (bitIndex == -1) {
                  byteIndex += 1;
                  bitIndex = 7;
                }
              }
            }
            row += inc;
            if (row < 0 || _moduleCount <= row) {
              row -= inc;
              inc = -inc;
              break;
            }
          }
        }
      };
      const createBytes = function(buffer, rsBlocks) {
        let offset = 0;
        let maxDcCount = 0;
        let maxEcCount = 0;
        const dcdata = new Array(rsBlocks.length);
        const ecdata = new Array(rsBlocks.length);
        for (let r = 0; r < rsBlocks.length; r += 1) {
          const dcCount = rsBlocks[r].dataCount;
          const ecCount = rsBlocks[r].totalCount - dcCount;
          maxDcCount = Math.max(maxDcCount, dcCount);
          maxEcCount = Math.max(maxEcCount, ecCount);
          dcdata[r] = new Array(dcCount);
          for (let i = 0; i < dcdata[r].length; i += 1) {
            dcdata[r][i] = 255 & buffer.getBuffer()[i + offset];
          }
          offset += dcCount;
          const rsPoly = QRUtil.getErrorCorrectPolynomial(ecCount);
          const rawPoly = qrPolynomial(dcdata[r], rsPoly.getLength() - 1);
          const modPoly = rawPoly.mod(rsPoly);
          ecdata[r] = new Array(rsPoly.getLength() - 1);
          for (let i = 0; i < ecdata[r].length; i += 1) {
            const modIndex = i + modPoly.getLength() - ecdata[r].length;
            ecdata[r][i] = modIndex >= 0 ? modPoly.getAt(modIndex) : 0;
          }
        }
        let totalCodeCount = 0;
        for (let i = 0; i < rsBlocks.length; i += 1) {
          totalCodeCount += rsBlocks[i].totalCount;
        }
        const data = new Array(totalCodeCount);
        let index = 0;
        for (let i = 0; i < maxDcCount; i += 1) {
          for (let r = 0; r < rsBlocks.length; r += 1) {
            if (i < dcdata[r].length) {
              data[index] = dcdata[r][i];
              index += 1;
            }
          }
        }
        for (let i = 0; i < maxEcCount; i += 1) {
          for (let r = 0; r < rsBlocks.length; r += 1) {
            if (i < ecdata[r].length) {
              data[index] = ecdata[r][i];
              index += 1;
            }
          }
        }
        return data;
      };
      const createData = function(typeNumber2, errorCorrectionLevel2, dataList) {
        const rsBlocks = QRRSBlock.getRSBlocks(typeNumber2, errorCorrectionLevel2);
        const buffer = qrBitBuffer();
        for (let i = 0; i < dataList.length; i += 1) {
          const data = dataList[i];
          buffer.put(data.getMode(), 4);
          buffer.put(data.getLength(), QRUtil.getLengthInBits(data.getMode(), typeNumber2));
          data.write(buffer);
        }
        let totalDataCount = 0;
        for (let i = 0; i < rsBlocks.length; i += 1) {
          totalDataCount += rsBlocks[i].dataCount;
        }
        if (buffer.getLengthInBits() > totalDataCount * 8) {
          throw "code length overflow. (" + buffer.getLengthInBits() + ">" + totalDataCount * 8 + ")";
        }
        if (buffer.getLengthInBits() + 4 <= totalDataCount * 8) {
          buffer.put(0, 4);
        }
        while (buffer.getLengthInBits() % 8 != 0) {
          buffer.putBit(false);
        }
        while (true) {
          if (buffer.getLengthInBits() >= totalDataCount * 8) {
            break;
          }
          buffer.put(PAD0, 8);
          if (buffer.getLengthInBits() >= totalDataCount * 8) {
            break;
          }
          buffer.put(PAD1, 8);
        }
        return createBytes(buffer, rsBlocks);
      };
      _this.addData = function(data, mode) {
        mode = mode || "Byte";
        let newData = null;
        switch (mode) {
          case "Numeric":
            newData = qrNumber(data);
            break;
          case "Alphanumeric":
            newData = qrAlphaNum(data);
            break;
          case "Byte":
            newData = qr8BitByte(data);
            break;
          case "Kanji":
            newData = qrKanji(data);
            break;
          default:
            throw "mode:" + mode;
        }
        _dataList.push(newData);
        _dataCache = null;
      };
      _this.isDark = function(row, col) {
        if (row < 0 || _moduleCount <= row || col < 0 || _moduleCount <= col) {
          throw row + "," + col;
        }
        return _modules[row][col];
      };
      _this.getModuleCount = function() {
        return _moduleCount;
      };
      _this.make = function() {
        if (_typeNumber < 1) {
          let typeNumber2 = 1;
          for (; typeNumber2 < 40; typeNumber2++) {
            const rsBlocks = QRRSBlock.getRSBlocks(typeNumber2, _errorCorrectionLevel);
            const buffer = qrBitBuffer();
            for (let i = 0; i < _dataList.length; i++) {
              const data = _dataList[i];
              buffer.put(data.getMode(), 4);
              buffer.put(data.getLength(), QRUtil.getLengthInBits(data.getMode(), typeNumber2));
              data.write(buffer);
            }
            let totalDataCount = 0;
            for (let i = 0; i < rsBlocks.length; i++) {
              totalDataCount += rsBlocks[i].dataCount;
            }
            if (buffer.getLengthInBits() <= totalDataCount * 8) {
              break;
            }
          }
          _typeNumber = typeNumber2;
        }
        makeImpl(false, getBestMaskPattern());
      };
      _this.createTableTag = function(cellSize, margin) {
        cellSize = cellSize || 2;
        margin = typeof margin == "undefined" ? cellSize * 4 : margin;
        let qrHtml = "";
        qrHtml += '<table style="';
        qrHtml += " border-width: 0px; border-style: none;";
        qrHtml += " border-collapse: collapse;";
        qrHtml += " padding: 0px; margin: " + margin + "px;";
        qrHtml += '">';
        qrHtml += "<tbody>";
        for (let r = 0; r < _this.getModuleCount(); r += 1) {
          qrHtml += "<tr>";
          for (let c = 0; c < _this.getModuleCount(); c += 1) {
            qrHtml += '<td style="';
            qrHtml += " border-width: 0px; border-style: none;";
            qrHtml += " border-collapse: collapse;";
            qrHtml += " padding: 0px; margin: 0px;";
            qrHtml += " width: " + cellSize + "px;";
            qrHtml += " height: " + cellSize + "px;";
            qrHtml += " background-color: ";
            qrHtml += _this.isDark(r, c) ? "#000000" : "#ffffff";
            qrHtml += ";";
            qrHtml += '"/>';
          }
          qrHtml += "</tr>";
        }
        qrHtml += "</tbody>";
        qrHtml += "</table>";
        return qrHtml;
      };
      _this.createSvgTag = function(cellSize, margin, alt, title) {
        let opts = {};
        if (typeof arguments[0] == "object") {
          opts = arguments[0];
          cellSize = opts.cellSize;
          margin = opts.margin;
          alt = opts.alt;
          title = opts.title;
        }
        cellSize = cellSize || 2;
        margin = typeof margin == "undefined" ? cellSize * 4 : margin;
        alt = typeof alt === "string" ? { text: alt } : alt || {};
        alt.text = alt.text || null;
        alt.id = alt.text ? alt.id || "qrcode-description" : null;
        title = typeof title === "string" ? { text: title } : title || {};
        title.text = title.text || null;
        title.id = title.text ? title.id || "qrcode-title" : null;
        const size = _this.getModuleCount() * cellSize + margin * 2;
        let c, mc, r, mr, qrSvg = "", rect;
        rect = "l" + cellSize + ",0 0," + cellSize + " -" + cellSize + ",0 0,-" + cellSize + "z ";
        qrSvg += '<svg version="1.1" xmlns="http://www.w3.org/2000/svg"';
        qrSvg += !opts.scalable ? ' width="' + size + 'px" height="' + size + 'px"' : "";
        qrSvg += ' viewBox="0 0 ' + size + " " + size + '" ';
        qrSvg += ' preserveAspectRatio="xMinYMin meet"';
        qrSvg += title.text || alt.text ? ' role="img" aria-labelledby="' + escapeXml([title.id, alt.id].join(" ").trim()) + '"' : "";
        qrSvg += ">";
        qrSvg += title.text ? '<title id="' + escapeXml(title.id) + '">' + escapeXml(title.text) + "</title>" : "";
        qrSvg += alt.text ? '<description id="' + escapeXml(alt.id) + '">' + escapeXml(alt.text) + "</description>" : "";
        qrSvg += '<rect width="100%" height="100%" fill="white" cx="0" cy="0"/>';
        qrSvg += '<path d="';
        for (r = 0; r < _this.getModuleCount(); r += 1) {
          mr = r * cellSize + margin;
          for (c = 0; c < _this.getModuleCount(); c += 1) {
            if (_this.isDark(r, c)) {
              mc = c * cellSize + margin;
              qrSvg += "M" + mc + "," + mr + rect;
            }
          }
        }
        qrSvg += '" stroke="transparent" fill="black"/>';
        qrSvg += "</svg>";
        return qrSvg;
      };
      _this.createDataURL = function(cellSize, margin) {
        cellSize = cellSize || 2;
        margin = typeof margin == "undefined" ? cellSize * 4 : margin;
        const size = _this.getModuleCount() * cellSize + margin * 2;
        const min = margin;
        const max = size - margin;
        return createDataURL(size, size, function(x, y) {
          if (min <= x && x < max && min <= y && y < max) {
            const c = Math.floor((x - min) / cellSize);
            const r = Math.floor((y - min) / cellSize);
            return _this.isDark(r, c) ? 0 : 1;
          } else {
            return 1;
          }
        });
      };
      _this.createImgTag = function(cellSize, margin, alt) {
        cellSize = cellSize || 2;
        margin = typeof margin == "undefined" ? cellSize * 4 : margin;
        const size = _this.getModuleCount() * cellSize + margin * 2;
        let img = "";
        img += "<img";
        img += ' src="';
        img += _this.createDataURL(cellSize, margin);
        img += '"';
        img += ' width="';
        img += size;
        img += '"';
        img += ' height="';
        img += size;
        img += '"';
        if (alt) {
          img += ' alt="';
          img += escapeXml(alt);
          img += '"';
        }
        img += "/>";
        return img;
      };
      const escapeXml = function(s) {
        let escaped = "";
        for (let i = 0; i < s.length; i += 1) {
          const c = s.charAt(i);
          switch (c) {
            case "<":
              escaped += "&lt;";
              break;
            case ">":
              escaped += "&gt;";
              break;
            case "&":
              escaped += "&amp;";
              break;
            case '"':
              escaped += "&quot;";
              break;
            default:
              escaped += c;
              break;
          }
        }
        return escaped;
      };
      const _createHalfASCII = function(margin) {
        const cellSize = 1;
        margin = typeof margin == "undefined" ? cellSize * 2 : margin;
        const size = _this.getModuleCount() * cellSize + margin * 2;
        const min = margin;
        const max = size - margin;
        let y, x, r1, r2, p;
        const blocks = {
          "██": "█",
          "█ ": "▀",
          " █": "▄",
          "  ": " "
        };
        const blocksLastLineNoMargin = {
          "██": "▀",
          "█ ": "▀",
          " █": " ",
          "  ": " "
        };
        let ascii = "";
        for (y = 0; y < size; y += 2) {
          r1 = Math.floor((y - min) / cellSize);
          r2 = Math.floor((y + 1 - min) / cellSize);
          for (x = 0; x < size; x += 1) {
            p = "█";
            if (min <= x && x < max && min <= y && y < max && _this.isDark(r1, Math.floor((x - min) / cellSize))) {
              p = " ";
            }
            if (min <= x && x < max && min <= y + 1 && y + 1 < max && _this.isDark(r2, Math.floor((x - min) / cellSize))) {
              p += " ";
            } else {
              p += "█";
            }
            ascii += margin < 1 && y + 1 >= max ? blocksLastLineNoMargin[p] : blocks[p];
          }
          ascii += "\n";
        }
        if (size % 2 && margin > 0) {
          return ascii.substring(0, ascii.length - size - 1) + Array(size + 1).join("▀");
        }
        return ascii.substring(0, ascii.length - 1);
      };
      _this.createASCII = function(cellSize, margin) {
        cellSize = cellSize || 1;
        if (cellSize < 2) {
          return _createHalfASCII(margin);
        }
        cellSize -= 1;
        margin = typeof margin == "undefined" ? cellSize * 2 : margin;
        const size = _this.getModuleCount() * cellSize + margin * 2;
        const min = margin;
        const max = size - margin;
        let y, x, r, p;
        const white = Array(cellSize + 1).join("██");
        const black = Array(cellSize + 1).join("  ");
        let ascii = "";
        let line = "";
        for (y = 0; y < size; y += 1) {
          r = Math.floor((y - min) / cellSize);
          line = "";
          for (x = 0; x < size; x += 1) {
            p = 1;
            if (min <= x && x < max && min <= y && y < max && _this.isDark(r, Math.floor((x - min) / cellSize))) {
              p = 0;
            }
            line += p ? white : black;
          }
          for (r = 0; r < cellSize; r += 1) {
            ascii += line + "\n";
          }
        }
        return ascii.substring(0, ascii.length - 1);
      };
      _this.renderTo2dContext = function(context, cellSize) {
        cellSize = cellSize || 2;
        const length = _this.getModuleCount();
        for (let row = 0; row < length; row++) {
          for (let col = 0; col < length; col++) {
            context.fillStyle = _this.isDark(row, col) ? "black" : "white";
            context.fillRect(col * cellSize, row * cellSize, cellSize, cellSize);
          }
        }
      };
      return _this;
    };
    qrcode.stringToBytes = function(s) {
      const bytes = [];
      for (let i = 0; i < s.length; i += 1) {
        const c = s.charCodeAt(i);
        bytes.push(c & 255);
      }
      return bytes;
    };
    qrcode.createStringToBytes = function(unicodeData, numChars) {
      const unicodeMap = (function() {
        const bin = base64DecodeInputStream(unicodeData);
        const read = function() {
          const b = bin.read();
          if (b == -1) throw "eof";
          return b;
        };
        let count = 0;
        const unicodeMap2 = {};
        while (true) {
          const b0 = bin.read();
          if (b0 == -1) break;
          const b1 = read();
          const b2 = read();
          const b3 = read();
          const k = String.fromCharCode(b0 << 8 | b1);
          const v = b2 << 8 | b3;
          unicodeMap2[k] = v;
          count += 1;
        }
        if (count != numChars) {
          throw count + " != " + numChars;
        }
        return unicodeMap2;
      })();
      const unknownChar = "?".charCodeAt(0);
      return function(s) {
        const bytes = [];
        for (let i = 0; i < s.length; i += 1) {
          const c = s.charCodeAt(i);
          if (c < 128) {
            bytes.push(c);
          } else {
            const b = unicodeMap[s.charAt(i)];
            if (typeof b == "number") {
              if ((b & 255) == b) {
                bytes.push(b);
              } else {
                bytes.push(b >>> 8);
                bytes.push(b & 255);
              }
            } else {
              bytes.push(unknownChar);
            }
          }
        }
        return bytes;
      };
    };
    QRMode = {
      MODE_NUMBER: 1 << 0,
      MODE_ALPHA_NUM: 1 << 1,
      MODE_8BIT_BYTE: 1 << 2,
      MODE_KANJI: 1 << 3
    };
    QRErrorCorrectionLevel = {
      L: 1,
      M: 0,
      Q: 3,
      H: 2
    };
    QRMaskPattern = {
      PATTERN000: 0,
      PATTERN001: 1,
      PATTERN010: 2,
      PATTERN011: 3,
      PATTERN100: 4,
      PATTERN101: 5,
      PATTERN110: 6,
      PATTERN111: 7
    };
    QRUtil = (function() {
      const PATTERN_POSITION_TABLE = [
        [],
        [6, 18],
        [6, 22],
        [6, 26],
        [6, 30],
        [6, 34],
        [6, 22, 38],
        [6, 24, 42],
        [6, 26, 46],
        [6, 28, 50],
        [6, 30, 54],
        [6, 32, 58],
        [6, 34, 62],
        [6, 26, 46, 66],
        [6, 26, 48, 70],
        [6, 26, 50, 74],
        [6, 30, 54, 78],
        [6, 30, 56, 82],
        [6, 30, 58, 86],
        [6, 34, 62, 90],
        [6, 28, 50, 72, 94],
        [6, 26, 50, 74, 98],
        [6, 30, 54, 78, 102],
        [6, 28, 54, 80, 106],
        [6, 32, 58, 84, 110],
        [6, 30, 58, 86, 114],
        [6, 34, 62, 90, 118],
        [6, 26, 50, 74, 98, 122],
        [6, 30, 54, 78, 102, 126],
        [6, 26, 52, 78, 104, 130],
        [6, 30, 56, 82, 108, 134],
        [6, 34, 60, 86, 112, 138],
        [6, 30, 58, 86, 114, 142],
        [6, 34, 62, 90, 118, 146],
        [6, 30, 54, 78, 102, 126, 150],
        [6, 24, 50, 76, 102, 128, 154],
        [6, 28, 54, 80, 106, 132, 158],
        [6, 32, 58, 84, 110, 136, 162],
        [6, 26, 54, 82, 110, 138, 166],
        [6, 30, 58, 86, 114, 142, 170]
      ];
      const G15 = 1 << 10 | 1 << 8 | 1 << 5 | 1 << 4 | 1 << 2 | 1 << 1 | 1 << 0;
      const G18 = 1 << 12 | 1 << 11 | 1 << 10 | 1 << 9 | 1 << 8 | 1 << 5 | 1 << 2 | 1 << 0;
      const G15_MASK = 1 << 14 | 1 << 12 | 1 << 10 | 1 << 4 | 1 << 1;
      const _this = {};
      const getBCHDigit = function(data) {
        let digit = 0;
        while (data != 0) {
          digit += 1;
          data >>>= 1;
        }
        return digit;
      };
      _this.getBCHTypeInfo = function(data) {
        let d = data << 10;
        while (getBCHDigit(d) - getBCHDigit(G15) >= 0) {
          d ^= G15 << getBCHDigit(d) - getBCHDigit(G15);
        }
        return (data << 10 | d) ^ G15_MASK;
      };
      _this.getBCHTypeNumber = function(data) {
        let d = data << 12;
        while (getBCHDigit(d) - getBCHDigit(G18) >= 0) {
          d ^= G18 << getBCHDigit(d) - getBCHDigit(G18);
        }
        return data << 12 | d;
      };
      _this.getPatternPosition = function(typeNumber) {
        return PATTERN_POSITION_TABLE[typeNumber - 1];
      };
      _this.getMaskFunction = function(maskPattern) {
        switch (maskPattern) {
          case QRMaskPattern.PATTERN000:
            return function(i, j) {
              return (i + j) % 2 == 0;
            };
          case QRMaskPattern.PATTERN001:
            return function(i, j) {
              return i % 2 == 0;
            };
          case QRMaskPattern.PATTERN010:
            return function(i, j) {
              return j % 3 == 0;
            };
          case QRMaskPattern.PATTERN011:
            return function(i, j) {
              return (i + j) % 3 == 0;
            };
          case QRMaskPattern.PATTERN100:
            return function(i, j) {
              return (Math.floor(i / 2) + Math.floor(j / 3)) % 2 == 0;
            };
          case QRMaskPattern.PATTERN101:
            return function(i, j) {
              return i * j % 2 + i * j % 3 == 0;
            };
          case QRMaskPattern.PATTERN110:
            return function(i, j) {
              return (i * j % 2 + i * j % 3) % 2 == 0;
            };
          case QRMaskPattern.PATTERN111:
            return function(i, j) {
              return (i * j % 3 + (i + j) % 2) % 2 == 0;
            };
          default:
            throw "bad maskPattern:" + maskPattern;
        }
      };
      _this.getErrorCorrectPolynomial = function(errorCorrectLength) {
        let a = qrPolynomial([1], 0);
        for (let i = 0; i < errorCorrectLength; i += 1) {
          a = a.multiply(qrPolynomial([1, QRMath.gexp(i)], 0));
        }
        return a;
      };
      _this.getLengthInBits = function(mode, type) {
        if (1 <= type && type < 10) {
          switch (mode) {
            case QRMode.MODE_NUMBER:
              return 10;
            case QRMode.MODE_ALPHA_NUM:
              return 9;
            case QRMode.MODE_8BIT_BYTE:
              return 8;
            case QRMode.MODE_KANJI:
              return 8;
            default:
              throw "mode:" + mode;
          }
        } else if (type < 27) {
          switch (mode) {
            case QRMode.MODE_NUMBER:
              return 12;
            case QRMode.MODE_ALPHA_NUM:
              return 11;
            case QRMode.MODE_8BIT_BYTE:
              return 16;
            case QRMode.MODE_KANJI:
              return 10;
            default:
              throw "mode:" + mode;
          }
        } else if (type < 41) {
          switch (mode) {
            case QRMode.MODE_NUMBER:
              return 14;
            case QRMode.MODE_ALPHA_NUM:
              return 13;
            case QRMode.MODE_8BIT_BYTE:
              return 16;
            case QRMode.MODE_KANJI:
              return 12;
            default:
              throw "mode:" + mode;
          }
        } else {
          throw "type:" + type;
        }
      };
      _this.getLostPoint = function(qrcode2) {
        const moduleCount = qrcode2.getModuleCount();
        let lostPoint = 0;
        for (let row = 0; row < moduleCount; row += 1) {
          for (let col = 0; col < moduleCount; col += 1) {
            let sameCount = 0;
            const dark = qrcode2.isDark(row, col);
            for (let r = -1; r <= 1; r += 1) {
              if (row + r < 0 || moduleCount <= row + r) {
                continue;
              }
              for (let c = -1; c <= 1; c += 1) {
                if (col + c < 0 || moduleCount <= col + c) {
                  continue;
                }
                if (r == 0 && c == 0) {
                  continue;
                }
                if (dark == qrcode2.isDark(row + r, col + c)) {
                  sameCount += 1;
                }
              }
            }
            if (sameCount > 5) {
              lostPoint += 3 + sameCount - 5;
            }
          }
        }
        ;
        for (let row = 0; row < moduleCount - 1; row += 1) {
          for (let col = 0; col < moduleCount - 1; col += 1) {
            let count = 0;
            if (qrcode2.isDark(row, col)) count += 1;
            if (qrcode2.isDark(row + 1, col)) count += 1;
            if (qrcode2.isDark(row, col + 1)) count += 1;
            if (qrcode2.isDark(row + 1, col + 1)) count += 1;
            if (count == 0 || count == 4) {
              lostPoint += 3;
            }
          }
        }
        for (let row = 0; row < moduleCount; row += 1) {
          for (let col = 0; col < moduleCount - 6; col += 1) {
            if (qrcode2.isDark(row, col) && !qrcode2.isDark(row, col + 1) && qrcode2.isDark(row, col + 2) && qrcode2.isDark(row, col + 3) && qrcode2.isDark(row, col + 4) && !qrcode2.isDark(row, col + 5) && qrcode2.isDark(row, col + 6)) {
              lostPoint += 40;
            }
          }
        }
        for (let col = 0; col < moduleCount; col += 1) {
          for (let row = 0; row < moduleCount - 6; row += 1) {
            if (qrcode2.isDark(row, col) && !qrcode2.isDark(row + 1, col) && qrcode2.isDark(row + 2, col) && qrcode2.isDark(row + 3, col) && qrcode2.isDark(row + 4, col) && !qrcode2.isDark(row + 5, col) && qrcode2.isDark(row + 6, col)) {
              lostPoint += 40;
            }
          }
        }
        let darkCount = 0;
        for (let col = 0; col < moduleCount; col += 1) {
          for (let row = 0; row < moduleCount; row += 1) {
            if (qrcode2.isDark(row, col)) {
              darkCount += 1;
            }
          }
        }
        const ratio = Math.abs(100 * darkCount / moduleCount / moduleCount - 50) / 5;
        lostPoint += ratio * 10;
        return lostPoint;
      };
      return _this;
    })();
    QRMath = (function() {
      const EXP_TABLE = new Array(256);
      const LOG_TABLE = new Array(256);
      for (let i = 0; i < 8; i += 1) {
        EXP_TABLE[i] = 1 << i;
      }
      for (let i = 8; i < 256; i += 1) {
        EXP_TABLE[i] = EXP_TABLE[i - 4] ^ EXP_TABLE[i - 5] ^ EXP_TABLE[i - 6] ^ EXP_TABLE[i - 8];
      }
      for (let i = 0; i < 255; i += 1) {
        LOG_TABLE[EXP_TABLE[i]] = i;
      }
      const _this = {};
      _this.glog = function(n) {
        if (n < 1) {
          throw "glog(" + n + ")";
        }
        return LOG_TABLE[n];
      };
      _this.gexp = function(n) {
        while (n < 0) {
          n += 255;
        }
        while (n >= 256) {
          n -= 255;
        }
        return EXP_TABLE[n];
      };
      return _this;
    })();
    qrPolynomial = function(num, shift) {
      if (typeof num.length == "undefined") {
        throw num.length + "/" + shift;
      }
      const _num = (function() {
        let offset = 0;
        while (offset < num.length && num[offset] == 0) {
          offset += 1;
        }
        const _num2 = new Array(num.length - offset + shift);
        for (let i = 0; i < num.length - offset; i += 1) {
          _num2[i] = num[i + offset];
        }
        return _num2;
      })();
      const _this = {};
      _this.getAt = function(index) {
        return _num[index];
      };
      _this.getLength = function() {
        return _num.length;
      };
      _this.multiply = function(e) {
        const num2 = new Array(_this.getLength() + e.getLength() - 1);
        for (let i = 0; i < _this.getLength(); i += 1) {
          for (let j = 0; j < e.getLength(); j += 1) {
            num2[i + j] ^= QRMath.gexp(QRMath.glog(_this.getAt(i)) + QRMath.glog(e.getAt(j)));
          }
        }
        return qrPolynomial(num2, 0);
      };
      _this.mod = function(e) {
        if (_this.getLength() - e.getLength() < 0) {
          return _this;
        }
        const ratio = QRMath.glog(_this.getAt(0)) - QRMath.glog(e.getAt(0));
        const num2 = new Array(_this.getLength());
        for (let i = 0; i < _this.getLength(); i += 1) {
          num2[i] = _this.getAt(i);
        }
        for (let i = 0; i < e.getLength(); i += 1) {
          num2[i] ^= QRMath.gexp(QRMath.glog(e.getAt(i)) + ratio);
        }
        return qrPolynomial(num2, 0).mod(e);
      };
      return _this;
    };
    QRRSBlock = (function() {
      const RS_BLOCK_TABLE = [
        // L
        // M
        // Q
        // H
        // 1
        [1, 26, 19],
        [1, 26, 16],
        [1, 26, 13],
        [1, 26, 9],
        // 2
        [1, 44, 34],
        [1, 44, 28],
        [1, 44, 22],
        [1, 44, 16],
        // 3
        [1, 70, 55],
        [1, 70, 44],
        [2, 35, 17],
        [2, 35, 13],
        // 4
        [1, 100, 80],
        [2, 50, 32],
        [2, 50, 24],
        [4, 25, 9],
        // 5
        [1, 134, 108],
        [2, 67, 43],
        [2, 33, 15, 2, 34, 16],
        [2, 33, 11, 2, 34, 12],
        // 6
        [2, 86, 68],
        [4, 43, 27],
        [4, 43, 19],
        [4, 43, 15],
        // 7
        [2, 98, 78],
        [4, 49, 31],
        [2, 32, 14, 4, 33, 15],
        [4, 39, 13, 1, 40, 14],
        // 8
        [2, 121, 97],
        [2, 60, 38, 2, 61, 39],
        [4, 40, 18, 2, 41, 19],
        [4, 40, 14, 2, 41, 15],
        // 9
        [2, 146, 116],
        [3, 58, 36, 2, 59, 37],
        [4, 36, 16, 4, 37, 17],
        [4, 36, 12, 4, 37, 13],
        // 10
        [2, 86, 68, 2, 87, 69],
        [4, 69, 43, 1, 70, 44],
        [6, 43, 19, 2, 44, 20],
        [6, 43, 15, 2, 44, 16],
        // 11
        [4, 101, 81],
        [1, 80, 50, 4, 81, 51],
        [4, 50, 22, 4, 51, 23],
        [3, 36, 12, 8, 37, 13],
        // 12
        [2, 116, 92, 2, 117, 93],
        [6, 58, 36, 2, 59, 37],
        [4, 46, 20, 6, 47, 21],
        [7, 42, 14, 4, 43, 15],
        // 13
        [4, 133, 107],
        [8, 59, 37, 1, 60, 38],
        [8, 44, 20, 4, 45, 21],
        [12, 33, 11, 4, 34, 12],
        // 14
        [3, 145, 115, 1, 146, 116],
        [4, 64, 40, 5, 65, 41],
        [11, 36, 16, 5, 37, 17],
        [11, 36, 12, 5, 37, 13],
        // 15
        [5, 109, 87, 1, 110, 88],
        [5, 65, 41, 5, 66, 42],
        [5, 54, 24, 7, 55, 25],
        [11, 36, 12, 7, 37, 13],
        // 16
        [5, 122, 98, 1, 123, 99],
        [7, 73, 45, 3, 74, 46],
        [15, 43, 19, 2, 44, 20],
        [3, 45, 15, 13, 46, 16],
        // 17
        [1, 135, 107, 5, 136, 108],
        [10, 74, 46, 1, 75, 47],
        [1, 50, 22, 15, 51, 23],
        [2, 42, 14, 17, 43, 15],
        // 18
        [5, 150, 120, 1, 151, 121],
        [9, 69, 43, 4, 70, 44],
        [17, 50, 22, 1, 51, 23],
        [2, 42, 14, 19, 43, 15],
        // 19
        [3, 141, 113, 4, 142, 114],
        [3, 70, 44, 11, 71, 45],
        [17, 47, 21, 4, 48, 22],
        [9, 39, 13, 16, 40, 14],
        // 20
        [3, 135, 107, 5, 136, 108],
        [3, 67, 41, 13, 68, 42],
        [15, 54, 24, 5, 55, 25],
        [15, 43, 15, 10, 44, 16],
        // 21
        [4, 144, 116, 4, 145, 117],
        [17, 68, 42],
        [17, 50, 22, 6, 51, 23],
        [19, 46, 16, 6, 47, 17],
        // 22
        [2, 139, 111, 7, 140, 112],
        [17, 74, 46],
        [7, 54, 24, 16, 55, 25],
        [34, 37, 13],
        // 23
        [4, 151, 121, 5, 152, 122],
        [4, 75, 47, 14, 76, 48],
        [11, 54, 24, 14, 55, 25],
        [16, 45, 15, 14, 46, 16],
        // 24
        [6, 147, 117, 4, 148, 118],
        [6, 73, 45, 14, 74, 46],
        [11, 54, 24, 16, 55, 25],
        [30, 46, 16, 2, 47, 17],
        // 25
        [8, 132, 106, 4, 133, 107],
        [8, 75, 47, 13, 76, 48],
        [7, 54, 24, 22, 55, 25],
        [22, 45, 15, 13, 46, 16],
        // 26
        [10, 142, 114, 2, 143, 115],
        [19, 74, 46, 4, 75, 47],
        [28, 50, 22, 6, 51, 23],
        [33, 46, 16, 4, 47, 17],
        // 27
        [8, 152, 122, 4, 153, 123],
        [22, 73, 45, 3, 74, 46],
        [8, 53, 23, 26, 54, 24],
        [12, 45, 15, 28, 46, 16],
        // 28
        [3, 147, 117, 10, 148, 118],
        [3, 73, 45, 23, 74, 46],
        [4, 54, 24, 31, 55, 25],
        [11, 45, 15, 31, 46, 16],
        // 29
        [7, 146, 116, 7, 147, 117],
        [21, 73, 45, 7, 74, 46],
        [1, 53, 23, 37, 54, 24],
        [19, 45, 15, 26, 46, 16],
        // 30
        [5, 145, 115, 10, 146, 116],
        [19, 75, 47, 10, 76, 48],
        [15, 54, 24, 25, 55, 25],
        [23, 45, 15, 25, 46, 16],
        // 31
        [13, 145, 115, 3, 146, 116],
        [2, 74, 46, 29, 75, 47],
        [42, 54, 24, 1, 55, 25],
        [23, 45, 15, 28, 46, 16],
        // 32
        [17, 145, 115],
        [10, 74, 46, 23, 75, 47],
        [10, 54, 24, 35, 55, 25],
        [19, 45, 15, 35, 46, 16],
        // 33
        [17, 145, 115, 1, 146, 116],
        [14, 74, 46, 21, 75, 47],
        [29, 54, 24, 19, 55, 25],
        [11, 45, 15, 46, 46, 16],
        // 34
        [13, 145, 115, 6, 146, 116],
        [14, 74, 46, 23, 75, 47],
        [44, 54, 24, 7, 55, 25],
        [59, 46, 16, 1, 47, 17],
        // 35
        [12, 151, 121, 7, 152, 122],
        [12, 75, 47, 26, 76, 48],
        [39, 54, 24, 14, 55, 25],
        [22, 45, 15, 41, 46, 16],
        // 36
        [6, 151, 121, 14, 152, 122],
        [6, 75, 47, 34, 76, 48],
        [46, 54, 24, 10, 55, 25],
        [2, 45, 15, 64, 46, 16],
        // 37
        [17, 152, 122, 4, 153, 123],
        [29, 74, 46, 14, 75, 47],
        [49, 54, 24, 10, 55, 25],
        [24, 45, 15, 46, 46, 16],
        // 38
        [4, 152, 122, 18, 153, 123],
        [13, 74, 46, 32, 75, 47],
        [48, 54, 24, 14, 55, 25],
        [42, 45, 15, 32, 46, 16],
        // 39
        [20, 147, 117, 4, 148, 118],
        [40, 75, 47, 7, 76, 48],
        [43, 54, 24, 22, 55, 25],
        [10, 45, 15, 67, 46, 16],
        // 40
        [19, 148, 118, 6, 149, 119],
        [18, 75, 47, 31, 76, 48],
        [34, 54, 24, 34, 55, 25],
        [20, 45, 15, 61, 46, 16]
      ];
      const qrRSBlock = function(totalCount, dataCount) {
        const _this2 = {};
        _this2.totalCount = totalCount;
        _this2.dataCount = dataCount;
        return _this2;
      };
      const _this = {};
      const getRsBlockTable = function(typeNumber, errorCorrectionLevel) {
        switch (errorCorrectionLevel) {
          case QRErrorCorrectionLevel.L:
            return RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 0];
          case QRErrorCorrectionLevel.M:
            return RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 1];
          case QRErrorCorrectionLevel.Q:
            return RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 2];
          case QRErrorCorrectionLevel.H:
            return RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 3];
          default:
            return void 0;
        }
      };
      _this.getRSBlocks = function(typeNumber, errorCorrectionLevel) {
        const rsBlock = getRsBlockTable(typeNumber, errorCorrectionLevel);
        if (typeof rsBlock == "undefined") {
          throw "bad rs block @ typeNumber:" + typeNumber + "/errorCorrectionLevel:" + errorCorrectionLevel;
        }
        const length = rsBlock.length / 3;
        const list = [];
        for (let i = 0; i < length; i += 1) {
          const count = rsBlock[i * 3 + 0];
          const totalCount = rsBlock[i * 3 + 1];
          const dataCount = rsBlock[i * 3 + 2];
          for (let j = 0; j < count; j += 1) {
            list.push(qrRSBlock(totalCount, dataCount));
          }
        }
        return list;
      };
      return _this;
    })();
    qrBitBuffer = function() {
      const _buffer = [];
      let _length = 0;
      const _this = {};
      _this.getBuffer = function() {
        return _buffer;
      };
      _this.getAt = function(index) {
        const bufIndex = Math.floor(index / 8);
        return (_buffer[bufIndex] >>> 7 - index % 8 & 1) == 1;
      };
      _this.put = function(num, length) {
        for (let i = 0; i < length; i += 1) {
          _this.putBit((num >>> length - i - 1 & 1) == 1);
        }
      };
      _this.getLengthInBits = function() {
        return _length;
      };
      _this.putBit = function(bit) {
        const bufIndex = Math.floor(_length / 8);
        if (_buffer.length <= bufIndex) {
          _buffer.push(0);
        }
        if (bit) {
          _buffer[bufIndex] |= 128 >>> _length % 8;
        }
        _length += 1;
      };
      return _this;
    };
    qrNumber = function(data) {
      const _mode = QRMode.MODE_NUMBER;
      const _data = data;
      const _this = {};
      _this.getMode = function() {
        return _mode;
      };
      _this.getLength = function(buffer) {
        return _data.length;
      };
      _this.write = function(buffer) {
        const data2 = _data;
        let i = 0;
        while (i + 2 < data2.length) {
          buffer.put(strToNum(data2.substring(i, i + 3)), 10);
          i += 3;
        }
        if (i < data2.length) {
          if (data2.length - i == 1) {
            buffer.put(strToNum(data2.substring(i, i + 1)), 4);
          } else if (data2.length - i == 2) {
            buffer.put(strToNum(data2.substring(i, i + 2)), 7);
          }
        }
      };
      const strToNum = function(s) {
        let num = 0;
        for (let i = 0; i < s.length; i += 1) {
          num = num * 10 + chatToNum(s.charAt(i));
        }
        return num;
      };
      const chatToNum = function(c) {
        if ("0" <= c && c <= "9") {
          return c.charCodeAt(0) - "0".charCodeAt(0);
        }
        throw "illegal char :" + c;
      };
      return _this;
    };
    qrAlphaNum = function(data) {
      const _mode = QRMode.MODE_ALPHA_NUM;
      const _data = data;
      const _this = {};
      _this.getMode = function() {
        return _mode;
      };
      _this.getLength = function(buffer) {
        return _data.length;
      };
      _this.write = function(buffer) {
        const s = _data;
        let i = 0;
        while (i + 1 < s.length) {
          buffer.put(
            getCode(s.charAt(i)) * 45 + getCode(s.charAt(i + 1)),
            11
          );
          i += 2;
        }
        if (i < s.length) {
          buffer.put(getCode(s.charAt(i)), 6);
        }
      };
      const getCode = function(c) {
        if ("0" <= c && c <= "9") {
          return c.charCodeAt(0) - "0".charCodeAt(0);
        } else if ("A" <= c && c <= "Z") {
          return c.charCodeAt(0) - "A".charCodeAt(0) + 10;
        } else {
          switch (c) {
            case " ":
              return 36;
            case "$":
              return 37;
            case "%":
              return 38;
            case "*":
              return 39;
            case "+":
              return 40;
            case "-":
              return 41;
            case ".":
              return 42;
            case "/":
              return 43;
            case ":":
              return 44;
            default:
              throw "illegal char :" + c;
          }
        }
      };
      return _this;
    };
    qr8BitByte = function(data) {
      const _mode = QRMode.MODE_8BIT_BYTE;
      const _data = data;
      const _bytes = qrcode.stringToBytes(data);
      const _this = {};
      _this.getMode = function() {
        return _mode;
      };
      _this.getLength = function(buffer) {
        return _bytes.length;
      };
      _this.write = function(buffer) {
        for (let i = 0; i < _bytes.length; i += 1) {
          buffer.put(_bytes[i], 8);
        }
      };
      return _this;
    };
    qrKanji = function(data) {
      const _mode = QRMode.MODE_KANJI;
      const _data = data;
      const stringToBytes2 = qrcode.stringToBytes;
      !(function(c, code) {
        const test = stringToBytes2(c);
        if (test.length != 2 || (test[0] << 8 | test[1]) != code) {
          throw "sjis not supported.";
        }
      })("友", 38726);
      const _bytes = stringToBytes2(data);
      const _this = {};
      _this.getMode = function() {
        return _mode;
      };
      _this.getLength = function(buffer) {
        return ~~(_bytes.length / 2);
      };
      _this.write = function(buffer) {
        const data2 = _bytes;
        let i = 0;
        while (i + 1 < data2.length) {
          let c = (255 & data2[i]) << 8 | 255 & data2[i + 1];
          if (33088 <= c && c <= 40956) {
            c -= 33088;
          } else if (57408 <= c && c <= 60351) {
            c -= 49472;
          } else {
            throw "illegal char at " + (i + 1) + "/" + c;
          }
          c = (c >>> 8 & 255) * 192 + (c & 255);
          buffer.put(c, 13);
          i += 2;
        }
        if (i < data2.length) {
          throw "illegal char at " + (i + 1);
        }
      };
      return _this;
    };
    byteArrayOutputStream = function() {
      const _bytes = [];
      const _this = {};
      _this.writeByte = function(b) {
        _bytes.push(b & 255);
      };
      _this.writeShort = function(i) {
        _this.writeByte(i);
        _this.writeByte(i >>> 8);
      };
      _this.writeBytes = function(b, off, len) {
        off = off || 0;
        len = len || b.length;
        for (let i = 0; i < len; i += 1) {
          _this.writeByte(b[i + off]);
        }
      };
      _this.writeString = function(s) {
        for (let i = 0; i < s.length; i += 1) {
          _this.writeByte(s.charCodeAt(i));
        }
      };
      _this.toByteArray = function() {
        return _bytes;
      };
      _this.toString = function() {
        let s = "";
        s += "[";
        for (let i = 0; i < _bytes.length; i += 1) {
          if (i > 0) {
            s += ",";
          }
          s += _bytes[i];
        }
        s += "]";
        return s;
      };
      return _this;
    };
    base64EncodeOutputStream = function() {
      let _buffer = 0;
      let _buflen = 0;
      let _length = 0;
      let _base64 = "";
      const _this = {};
      const writeEncoded = function(b) {
        _base64 += String.fromCharCode(encode(b & 63));
      };
      const encode = function(n) {
        if (n < 0) {
          throw "n:" + n;
        } else if (n < 26) {
          return 65 + n;
        } else if (n < 52) {
          return 97 + (n - 26);
        } else if (n < 62) {
          return 48 + (n - 52);
        } else if (n == 62) {
          return 43;
        } else if (n == 63) {
          return 47;
        } else {
          throw "n:" + n;
        }
      };
      _this.writeByte = function(n) {
        _buffer = _buffer << 8 | n & 255;
        _buflen += 8;
        _length += 1;
        while (_buflen >= 6) {
          writeEncoded(_buffer >>> _buflen - 6);
          _buflen -= 6;
        }
      };
      _this.flush = function() {
        if (_buflen > 0) {
          writeEncoded(_buffer << 6 - _buflen);
          _buffer = 0;
          _buflen = 0;
        }
        if (_length % 3 != 0) {
          const padlen = 3 - _length % 3;
          for (let i = 0; i < padlen; i += 1) {
            _base64 += "=";
          }
        }
      };
      _this.toString = function() {
        return _base64;
      };
      return _this;
    };
    base64DecodeInputStream = function(str) {
      const _str = str;
      let _pos = 0;
      let _buffer = 0;
      let _buflen = 0;
      const _this = {};
      _this.read = function() {
        while (_buflen < 8) {
          if (_pos >= _str.length) {
            if (_buflen == 0) {
              return -1;
            }
            throw "unexpected end of file./" + _buflen;
          }
          const c = _str.charAt(_pos);
          _pos += 1;
          if (c == "=") {
            _buflen = 0;
            return -1;
          } else if (c.match(/^\s$/)) {
            continue;
          }
          _buffer = _buffer << 6 | decode(c.charCodeAt(0));
          _buflen += 6;
        }
        const n = _buffer >>> _buflen - 8 & 255;
        _buflen -= 8;
        return n;
      };
      const decode = function(c) {
        if (65 <= c && c <= 90) {
          return c - 65;
        } else if (97 <= c && c <= 122) {
          return c - 97 + 26;
        } else if (48 <= c && c <= 57) {
          return c - 48 + 52;
        } else if (c == 43) {
          return 62;
        } else if (c == 47) {
          return 63;
        } else {
          throw "c:" + c;
        }
      };
      return _this;
    };
    gifImage = function(width, height) {
      const _width = width;
      const _height = height;
      const _data = new Array(width * height);
      const _this = {};
      _this.setPixel = function(x, y, pixel) {
        _data[y * _width + x] = pixel;
      };
      _this.write = function(out) {
        out.writeString("GIF87a");
        out.writeShort(_width);
        out.writeShort(_height);
        out.writeByte(128);
        out.writeByte(0);
        out.writeByte(0);
        out.writeByte(0);
        out.writeByte(0);
        out.writeByte(0);
        out.writeByte(255);
        out.writeByte(255);
        out.writeByte(255);
        out.writeString(",");
        out.writeShort(0);
        out.writeShort(0);
        out.writeShort(_width);
        out.writeShort(_height);
        out.writeByte(0);
        const lzwMinCodeSize = 2;
        const raster = getLZWRaster(lzwMinCodeSize);
        out.writeByte(lzwMinCodeSize);
        let offset = 0;
        while (raster.length - offset > 255) {
          out.writeByte(255);
          out.writeBytes(raster, offset, 255);
          offset += 255;
        }
        out.writeByte(raster.length - offset);
        out.writeBytes(raster, offset, raster.length - offset);
        out.writeByte(0);
        out.writeString(";");
      };
      const bitOutputStream = function(out) {
        const _out = out;
        let _bitLength = 0;
        let _bitBuffer = 0;
        const _this2 = {};
        _this2.write = function(data, length) {
          if (data >>> length != 0) {
            throw "length over";
          }
          while (_bitLength + length >= 8) {
            _out.writeByte(255 & (data << _bitLength | _bitBuffer));
            length -= 8 - _bitLength;
            data >>>= 8 - _bitLength;
            _bitBuffer = 0;
            _bitLength = 0;
          }
          _bitBuffer = data << _bitLength | _bitBuffer;
          _bitLength = _bitLength + length;
        };
        _this2.flush = function() {
          if (_bitLength > 0) {
            _out.writeByte(_bitBuffer);
          }
        };
        return _this2;
      };
      const getLZWRaster = function(lzwMinCodeSize) {
        const clearCode = 1 << lzwMinCodeSize;
        const endCode = (1 << lzwMinCodeSize) + 1;
        let bitLength = lzwMinCodeSize + 1;
        const table2 = lzwTable();
        for (let i = 0; i < clearCode; i += 1) {
          table2.add(String.fromCharCode(i));
        }
        table2.add(String.fromCharCode(clearCode));
        table2.add(String.fromCharCode(endCode));
        const byteOut = byteArrayOutputStream();
        const bitOut = bitOutputStream(byteOut);
        bitOut.write(clearCode, bitLength);
        let dataIndex = 0;
        let s = String.fromCharCode(_data[dataIndex]);
        dataIndex += 1;
        while (dataIndex < _data.length) {
          const c = String.fromCharCode(_data[dataIndex]);
          dataIndex += 1;
          if (table2.contains(s + c)) {
            s = s + c;
          } else {
            bitOut.write(table2.indexOf(s), bitLength);
            if (table2.size() < 4095) {
              if (table2.size() == 1 << bitLength) {
                bitLength += 1;
              }
              table2.add(s + c);
            }
            s = c;
          }
        }
        bitOut.write(table2.indexOf(s), bitLength);
        bitOut.write(endCode, bitLength);
        bitOut.flush();
        return byteOut.toByteArray();
      };
      const lzwTable = function() {
        const _map = {};
        let _size = 0;
        const _this2 = {};
        _this2.add = function(key2) {
          if (_this2.contains(key2)) {
            throw "dup key:" + key2;
          }
          _map[key2] = _size;
          _size += 1;
        };
        _this2.size = function() {
          return _size;
        };
        _this2.indexOf = function(key2) {
          return _map[key2];
        };
        _this2.contains = function(key2) {
          return typeof _map[key2] != "undefined";
        };
        return _this2;
      };
      return _this;
    };
    createDataURL = function(width, height, getPixel) {
      const gif = gifImage(width, height);
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          gif.setPixel(x, y, getPixel(x, y));
        }
      }
      const b = byteArrayOutputStream();
      gif.write(b);
      const base64 = base64EncodeOutputStream();
      const bytes = b.toByteArray();
      for (let i = 0; i < bytes.length; i += 1) {
        base64.writeByte(bytes[i]);
      }
      base64.flush();
      return "data:image/gif;base64," + base64;
    };
    qrcode_default = qrcode;
    stringToBytes = qrcode.stringToBytes;
  }
});

// public/ui/communications.js
function renderComposer() {
  const box = el("article", void 0, $("view"));
  box.className = "comm-panel";
  const head = el("div", void 0, box);
  head.className = "comm-head";
  el("h2", "Nuova comunicazione", head);
  el("p", "Scrivi il messaggio, scegli i destinatari e controlla l’anteprima: vengono create solo bozze, nessuna email parte subito.", head);
  const form = el("form", void 0, box);
  form.className = "comm-form";
  const grid = el("div", void 0, form);
  grid.className = "comm-grid";
  const label2 = el("label", "Destinatari del corso", grid), course = el("select", void 0, label2);
  el("option", "Tutti gli utenti", course).value = "";
  for (const c of ui.snapshot.state.courses) {
    const o = el("option", c.nome + " · " + c.sede, course);
    o.value = c.id;
  }
  const tplLabel = el("label", "Modello", grid), tpl = el("select", void 0, tplLabel);
  for (const text2 of ["Messaggio libero", "Avviso lezione", "Promemoria documenti"]) el("option", text2, tpl);
  const subject = formInput(form, "Oggetto", "text"), message = formInput(form, "Messaggio", "textarea");
  subject.parentElement.className = "comm-field";
  message.parentElement.className = "comm-field";
  subject.maxLength = 180;
  message.maxLength = 8e3;
  message.rows = 7;
  subject.placeholder = "Es. Artyou · Avviso sul corso";
  message.placeholder = "Ciao {nome}, …";
  const hint = el("p", void 0, form);
  hint.className = "comm-hint";
  hint.append("Personalizzazione: ");
  el("code", "{nome}", hint);
  hint.append(" e ");
  el("code", "{corso}", hint);
  hint.append(" vengono sostituiti per ogni destinatario.");
  tpl.onchange = () => {
    subject.value = tpl.value === "Avviso lezione" ? "Artyou · Avviso sul corso" : tpl.value === "Promemoria documenti" ? "Artyou · Documenti da verificare" : "";
    message.value = tpl.value === "Avviso lezione" ? "Ciao {nome}, ti scriviamo per il corso {corso}. [Inserisci l’avviso]" : tpl.value === "Promemoria documenti" ? "Ciao {nome}, consulta la sezione Documenti della tua area riservata." : "";
  };
  const section = el("div", void 0, form);
  section.className = "comm-recipients";
  const bar = el("div", void 0, section);
  bar.className = "comm-rec-bar";
  const titleWrap = el("div", void 0, bar);
  el("strong", "Destinatari", titleWrap);
  const count = el("span", void 0, titleWrap);
  count.className = "comm-rec-count";
  count.setAttribute("aria-live", "polite");
  const search = el("input", void 0, bar);
  search.type = "search";
  search.placeholder = "Cerca nome o email";
  search.setAttribute("aria-label", "Cerca destinatario");
  search.className = "comm-rec-search";
  const tools = el("div", void 0, bar);
  tools.className = "comm-rec-tools";
  const recipients = el("div", void 0, section);
  recipients.className = "recipient-list";
  let checks = [];
  const updateCount = () => {
    const valid = checks.filter((x) => !x.input.disabled).length, selected = checks.filter((x) => x.input.checked).length;
    count.textContent = selected + " selezionati su " + valid + " validi";
  };
  const filter = () => {
    const q = search.value.trim().toLowerCase();
    for (const { u, row } of checks)
      row.hidden = !!q && !((u.nome || "") + " " + (u.email || "")).toLowerCase().includes(q);
  };
  const draw = () => {
    recipients.replaceChildren();
    checks = [];
    for (const u of communicationRecipients(ui.snapshot.state, { corso: course.value })) {
      const row = el("label", void 0, recipients);
      row.className = "comm-rec" + (u.valid ? "" : " is-excluded");
      const input = el("input", void 0, row);
      input.type = "checkbox";
      input.disabled = !u.valid;
      input.onchange = updateCount;
      el("span", u.nome, row).className = "comm-rec-name";
      el("span", u.email || "Email mancante", row).className = "comm-rec-email";
      if (!u.valid) {
        const tag = el("span", "Escluso: email mancante o ambigua", row);
        tag.className = "comm-rec-tag";
      }
      checks.push({ u, input, row });
    }
    if (!checks.length) el("p", "Nessun destinatario per questo corso.", recipients).className = "comm-empty";
    filter();
    updateCount();
  };
  course.onchange = draw;
  search.oninput = filter;
  const selectAll = button(
    "Seleziona tutti i destinatari validi",
    () => {
      checks.forEach(({ input }) => {
        if (!input.disabled) input.checked = true;
      });
      updateCount();
    },
    tools
  );
  selectAll.type = "button";
  selectAll.className = "comm-btn-ghost";
  const clear = button(
    "Deseleziona",
    () => {
      checks.forEach(({ input }) => input.checked = false);
      updateCount();
    },
    tools
  );
  clear.type = "button";
  clear.className = "comm-btn-ghost";
  draw();
  const actions = el("div", void 0, form);
  actions.className = "comm-actions";
  const preview = el("pre", void 0, form);
  preview.className = "comm-preview";
  const showPreview = button(
    "Mostra anteprima",
    () => {
      const selected = checks.filter((x) => x.input.checked);
      preview.textContent = selected.length ? selected.map(
        ({ u }) => "A: " + u.email + "\nOggetto: " + subject.value + "\n" + message.value.replaceAll("{nome}", u.nome).replaceAll("{corso}", ref("courses", course.value) || "Artyou")
      ).join("\n\n") : "Seleziona almeno un destinatario per vedere l’anteprima.";
    },
    actions
  );
  showPreview.type = "button";
  showPreview.className = "comm-btn-secondary";
  const submit = el("button", "Crea bozze per i selezionati", actions);
  submit.type = "submit";
  submit.className = "comm-btn-primary";
  const error = el("p", void 0, form);
  error.className = "comm-error";
  error.setAttribute("role", "alert");
  form.onsubmit = async (e) => {
    e.preventDefault();
    try {
      await write("compose", {
        corso: course.value,
        destinatari: checks.filter((x) => x.input.checked).map((x) => x.u.id),
        oggetto: subject.value,
        testo: message.value
      });
    } catch (e2) {
      error.textContent = e2.message;
    }
  };
}
function renderDocuments() {
  const admin = ui.snapshot.actor.ruolo === "Amministratore", requirements = ui.snapshot.state.documentRequirements || [], docs = ui.snapshot.state.documents || [];
  el(
    "p",
    "Carica PDF, JPEG o PNG fino a 5 MB. I file sono privati; soltanto l’amministratore può verificarli. I requisiti sono configurati dalla scuola.",
    $("view")
  );
  if (admin) {
    const form = el("form", void 0, $("view")), name = formInput(form, "Nuovo documento richiesto", "text"), label2 = el("label", "Obbligatorio", form), required = el("input", void 0, label2);
    required.type = "checkbox";
    el("button", "Aggiungi requisito", form).type = "submit";
    form.onsubmit = (e) => {
      e.preventDefault();
      write("documents", { action: "requirement", nome: name.value, obbligatorio: required.checked }).catch(
        (e2) => $("status").textContent = e2.message
      );
    };
  }
  for (const req of requirements) {
    const card = el("article", void 0, $("view"));
    el("h2", req.nome + (req.obbligatorio ? " · Obbligatorio" : ""), card);
    const rows = docs.filter((d) => d.requisito === req.id);
    if (!rows.length) el("p", "Nessun documento caricato.", card);
    for (const d of rows) {
      el("p", ref("users", d.utente) + " · " + d.nome + " · " + d.stato, card);
      if (d.note) el("p", d.note, card);
      if (!ui.snapshot.demo) {
        const link = el("a", "Scarica file privato", card);
        link.href = "/api/documents/" + encodeURIComponent(d.id) + "/content";
      }
      if (admin) {
        button("Approva", () => write("documents", { action: "review", id: d.id, stato: "Approvato" }), card);
        const note = el("input", void 0, card);
        note.placeholder = "Motivo della correzione";
        note.setAttribute("aria-label", "Motivo correzione per " + d.nome);
        button(
          "Richiedi correzione",
          () => write("documents", { action: "review", id: d.id, stato: "Da correggere", note: note.value }),
          card
        );
      }
    }
    const form = el("form", void 0, card);
    let owner;
    if (admin) {
      const label2 = el("label", "Utente", form);
      owner = el("select", void 0, label2);
      for (const u of ui.snapshot.state.users) {
        const o = el("option", u.nome, owner);
        o.value = u.id;
      }
    }
    if (ui.snapshot.demo) {
      button(
        "Simula caricamento documento fittizio",
        () => write("documents/upload", { requisito: req.id, utente: owner?.value || ui.snapshot.actor.id }),
        form
      );
    } else {
      const label2 = el("label", "File PDF, JPEG o PNG", form), file = el("input", void 0, label2);
      file.type = "file";
      file.accept = ".pdf,.jpg,.jpeg,.png";
      file.required = true;
      const error = el("p", void 0, form);
      error.setAttribute("role", "alert");
      const submit = el("button", "Carica documento privato", form);
      submit.type = "submit";
      form.onsubmit = async (e) => {
        e.preventDefault();
        submit.disabled = true;
        try {
          const f = file.files[0];
          if (!f || f.size > 5 * 1024 * 1024) throw Error("File assente o oltre 5 MB");
          const data = new Uint8Array(await f.arrayBuffer());
          let binary = "";
          for (let i = 0; i < data.length; i += 8192)
            binary += String.fromCharCode(...data.subarray(i, i + 8192));
          await write("documents/upload", {
            requisito: req.id,
            utente: owner?.value || ui.snapshot.actor.id,
            nome: f.name,
            mime: f.type,
            base64: btoa(binary)
          });
        } catch (e2) {
          error.textContent = e2.message;
        } finally {
          submit.disabled = false;
        }
      };
    }
  }
  if (!requirements.length) el("p", "La scuola non ha ancora configurato documenti richiesti.", $("view"));
}
function printCard(card) {
  const user = ui.snapshot.state.users.find((u) => u.id === card.utente), campaign = ui.snapshot.state.campaigns.find((c) => c.id === card.campagna);
  if (card.stato !== "Attiva" || !user || !campaign) throw Error("Tessera non stampabile");
  let root = $("print-area");
  if (root) root.remove();
  root = el("section");
  root.id = "print-area";
  el("h1", ui.snapshot.demo ? "ARTYOU · TESSERA DEMO" : "ARTYOU · TESSERA ASSOCIATIVA", root);
  el("h2", user.nome, root);
  el("p", "Numero tessera: " + (card.numero || "Da assegnare"), root);
  el("p", campaign.nome + " · " + campaign.inizio + " – " + campaign.fine, root);
  const qr = qrcode_default(0, "M");
  qr.addData(JSON.stringify({ tipo: "ARTYOU", tessera: card.id }));
  qr.make();
  const image = document.createElement("div");
  image.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 16, scalable: true });
  image.className = "card-qr";
  root.append(image);
  el(
    "p",
    "QR identificativo. Verificare lo stato della tessera nella piattaforma; il codice non concede accesso.",
    root
  );
  el("p", "Usa “Salva come PDF” nella finestra di stampa del browser.", root);
  document.body.append(root);
  window.print();
}
var init_communications = __esm({
  "public/ui/communications.js"() {
    init_actions();
    init_qrcode();
    init_state();
    init_core();
  }
});

// public/ui/finance.js
async function renderOfflineFinance() {
  const view = $("view");
  el(
    "p",
    "Contabilità della demo locale. Quote corsi e tessere sono conteggiate dai pagamenti registrati; la semplice attivazione di una tessera non genera un incasso. Lo storico richiede una scelta esplicita per evitare duplicati.",
    view
  );
  const filters = el("div", void 0, view);
  filters.className = "dates";
  const from = formInput(filters, "Dal", "date", ui.financeFrom), to = formInput(filters, "Al", "date", ui.financeTo);
  button(
    "Applica periodo",
    () => {
      ui.financeFrom = from.value;
      ui.financeTo = to.value;
      render();
    },
    filters
  );
  for (const [kind, label2] of [
    ["expenses", "Registra spesa"],
    ["refunds", "Registra rimborso docente"],
    ["transfers", "Registra compenso docente"]
  ])
    button(label2, () => offlineExpenseEditor(kind), $("toolbar"));
  const report = await api("offline-finance", { from: ui.financeFrom, to: ui.financeTo });
  if (ui.section !== "finance") return;
  const stats = el("div", void 0, view);
  stats.className = "stats dues-stats";
  for (const [label2, key2] of [
    ["Entrate registrate", "incoming"],
    ["Uscite registrate", "outgoing"],
    ["Saldo del periodo", "net"]
  ]) {
    const card = el("article", void 0, stats);
    el("span", label2, card);
    el("strong", money(report[key2]), card);
  }
  button(
    "Esporta movimenti CSV",
    () => downloadText(offlineFinanceCSV(report), "artyou-contabilita-demo.csv", "text/csv;charset=utf-8"),
    view
  );
  el("h2", "Movimenti del periodo", view);
  const wrap = el("div", void 0, view);
  wrap.className = "table";
  const t = el("table", void 0, wrap), h = el("tr", void 0, t);
  for (const label2 of ["Data", "Categoria", "Corso / docente", "Metodo", "Entrata", "Uscita", "Descrizione"])
    el("th", label2, h);
  for (const r of report.rows) {
    const tr = el("tr", void 0, t);
    for (const value of [
      r.data,
      r.category,
      r.corso ? ref("courses", r.corso) : r.docente ? ref("users", r.docente) : "Generale",
      r.metodo,
      r.direction === "Entrata" ? money(r.amount) : "—",
      r.direction === "Uscita" ? money(r.amount) : "—",
      r.note
    ])
      el("td", value, tr);
  }
  if (!report.rows.length) el("p", "Nessun movimento nel periodo selezionato.", view);
  el("h2", "Risultato per corso", view);
  for (const c of report.courses) {
    const card = el("article", void 0, view);
    el("h3", c.nome, card);
    el(
      "p",
      "Entrate " + money(c.incoming) + " · Uscite attribuite " + money(c.outgoing) + " · Saldo " + money(c.net),
      card
    );
  }
  el(
    "p",
    "Le spese generali restano nel saldo complessivo. Rimborsi e compensi incidono sul corso solo quando lo scegli esplicitamente.",
    view
  );
  el("h2", "Riconciliazione dello storico", view);
  el(
    "p",
    report.pending.length + " movimenti ancora da verificare, esclusi dai totali. Collegare un movimento al pagamento corrispondente evita di contarlo due volte.",
    view
  );
  for (const row of ui.snapshot.state.ledger || []) {
    const card = el("article", void 0, view), decision = (ui.snapshot.state.ledgerDecisions || []).find((d) => d.id === row.id);
    el("h3", row.data + " · " + money(Math.round(Number(row.importo) * 100)), card);
    el(
      "p",
      "Stato: " + (decision?.mode === "linked" ? "Collegato a pagamento" : decision?.mode === "included" ? "Incluso nello storico" : decision?.mode === "excluded" ? "Escluso" : "Da verificare"),
      card
    );
    const mode = el("select", void 0, card);
    mode.setAttribute("aria-label", "Trattamento movimento " + row.id);
    for (const [value, label2] of [
      ["linked", "Collega a pagamento già registrato"],
      ["excluded", "Escludi dal riepilogo"],
      ["included", "Includi come movimento aggiuntivo"]
    ]) {
      const o = el("option", label2, mode);
      o.value = value;
    }
    mode.value = decision?.mode || "linked";
    const target = el("select", void 0, card);
    target.setAttribute("aria-label", "Pagamento corrispondente " + row.id);
    for (const collection of ["payments", "membershipPayments"])
      for (const p of ui.snapshot.state[collection] || []) {
        const o = el(
          "option",
          p.data + " · " + money(Math.round(p.importo * 100)) + " · " + p.metodo + " · " + p.id,
          target
        );
        o.value = collection + ":" + p.id;
      }
    if (decision?.target) target.value = decision.collection + ":" + decision.target;
    const update = () => {
      target.hidden = mode.value !== "linked";
    };
    mode.onchange = update;
    update();
    button(
      "Salva riconciliazione",
      () => {
        const [collection, ...id] = target.value.split(":");
        return write("offline-finance-action", {
          action: "reconcile",
          id: row.id,
          mode: mode.value,
          collection,
          target: id.join(":")
        });
      },
      card
    );
  }
}
function offlineExpenseEditor(kind) {
  $("detail-title").textContent = kind === "expenses" ? "Spesa" : kind === "refunds" ? "Rimborso docente" : "Compenso docente";
  $("detail-body").replaceChildren();
  const form = el("form", void 0, $("detail-body"));
  const date = formInput(
    form,
    "Data movimento",
    "date",
    (/* @__PURE__ */ new Date()).toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" })
  ), amount = formInput(form, "Importo (€)", "number", ""), note = formInput(form, "Descrizione", "text", "");
  amount.min = "0.01";
  amount.step = "0.01";
  for (const input of [date, amount, note]) input.required = true;
  const label2 = el("label", "Attribuzione al corso", form), course = el("select", void 0, label2);
  el("option", "Generale / non attribuito", course).value = "";
  for (const c of ui.snapshot.state.courses) el("option", c.nome + " · " + c.sede, course).value = c.id;
  let teacher;
  if (kind !== "expenses") {
    teacher = el("select", void 0, el("label", "Docente", form));
    for (const u of ui.snapshot.state.users.filter((u2) => rolesFor(u2).includes("Docente")))
      el("option", u.nome, teacher).value = u.id;
    teacher.required = true;
  }
  const method = el("select", void 0, el("label", "Metodo", form));
  for (const name of ["Contanti", "Bonifico"]) el("option", name, method);
  const error = el("p", void 0, form);
  error.setAttribute("role", "alert");
  el("button", "Salva movimento offline", form).type = "submit";
  form.onsubmit = async (e) => {
    e.preventDefault();
    try {
      await write("offline-finance-action", {
        action: "add",
        kind,
        data: date.value,
        importo: Number(amount.value),
        note: note.value,
        corso: course.value,
        docente: teacher?.value,
        metodo: method.value
      });
      $("detail").close();
    } catch (err) {
      error.textContent = err.message;
    }
  };
  $("detail").showModal();
}
function renderOfflineStorage() {
  const view = $("view");
  el("h2", "Salvataggio e ripristino offline", view);
  el(
    "p",
    "Le modifiche restano in questo browser quando lo spazio locale è disponibile. Scarica un backup per trasferire la demo su un altro computer o riprenderla dopo la chiusura. Il file contiene tutti i dati di prova ed è leggibile, senza password o servizi esterni.",
    view
  );
  button(
    "Scarica backup offline completo",
    async () => {
      const r = await api("offline-backup");
      download(r.backup);
    },
    view
  );
  const file = el("input", void 0, el("label", "Backup offline da aprire", view));
  file.type = "file";
  file.accept = ".json";
  const report = el("pre", void 0, view);
  let backup;
  const restore = button(
    "Ripristina demo dal file",
    async () => {
      if (!backup || !confirm(
        "Sostituire i dati di prova con il backup verificato? Verrà prima scaricata una copia completa dello stato attuale."
      ))
        return;
      const current = await api("offline-backup");
      download(current.backup);
      await write("offline-restore", { backup });
    },
    view
  );
  restore.disabled = true;
  file.onchange = async () => {
    backup = void 0;
    restore.disabled = true;
    try {
      const f = file.files[0];
      if (!f) return;
      if (f.size > 10 * 1024 * 1024) throw Error("Backup oltre 10 MB");
      const candidate = JSON.parse(await f.text()), preview = await api("offline-restore-preview", { backup: candidate });
      report.textContent = Object.entries(preview.counts).map(([k, v]) => (names[k] || k) + ": " + v).join("\n");
      backup = candidate;
      restore.disabled = false;
    } catch (err) {
      report.textContent = err.message;
    }
  };
  el("h2", "Storico delle operazioni", view);
  for (const row of (ui.snapshot.state.audit || []).slice(-20).reverse())
    el("p", row.data + " · " + row.azione, view);
  el(
    "p",
    "I documenti sono esempi simulati. Tessere PDF, QR, calendario ICS e CSV vengono generati localmente. Le email non vengono mai spedite.",
    view
  );
}
function renderOfflinePayments() {
  const view = $("view");
  el(
    "p",
    "Ogni pulsante mostra il residuo della prossima rata registrata. La simulazione aggiorna scadenziario, storico e contabilità, senza addebiti.",
    view
  );
  for (const enrollment of ui.snapshot.state.enrollments) {
    const dues = ui.snapshot.dues.find((r) => r.id === enrollment.id), card = el("article", void 0, view);
    el("h2", ref("courses", enrollment.corso), card);
    el("p", enrollment.piano, card);
    if (!dues?.available) {
      el("p", dues?.reason || "Piano da verificare", card);
      continue;
    }
    el(
      "p",
      "Già versato: " + money(dues.totalPaid) + " · Residuo complessivo: " + money(dues.remaining),
      card
    );
    if (dues.next && dues.source === "Registrato") {
      el("p", "Prossima rata: " + dues.next.data + " · Da saldare " + money(dues.next.remaining), card);
      button(
        "Simula pagamento di " + money(dues.next.remaining),
        () => write("offline-payment", { iscrizione: enrollment.id }),
        card
      );
    } else
      el(
        "p",
        dues.remaining === 0 ? "Piano completamente saldato." : "Inserire un piano registrato prima di simulare il pagamento.",
        card
      );
  }
  el("h2", "Storico dei tuoi pagamenti", view);
  table(ui.snapshot.state.payments);
  button("Consulta tutte le rate", () => goTo("dues"), view);
}
function financeIcon(kind, parent) {
  const paths = {
    income: "M12 3v12m-4-4 4 4 4-4M4 17v4h16v-4",
    expense: "M12 15V3m-4 4 4-4 4 4M4 17v4h16v-4",
    balance: "M4 7h16v14H4zM8 7V3h8v4M8 12h8m-8 4h5",
    course: "m3 7 9-4 9 4-9 4-9-4Zm4 3v6c3 3 7 3 10 0v-6M21 7v9",
    search: "M21 21l-5-5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0",
    download: "M12 3v12m-4-4 4 4 4-4M4 17v4h16v-4",
    user: "M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0M4 21v-2a8 8 0 0 1 16 0v2",
    calendar: "M4 5h16v16H4zM8 3v4m8-4v4M4 11h16",
    card: "M3 5h18v14H3zM3 9h18M7 15h4"
  };
  const svg2 = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg2.setAttribute("viewBox", "0 0 24 24");
  svg2.setAttribute("fill", "none");
  svg2.setAttribute("stroke", "currentColor");
  svg2.setAttribute("stroke-width", "1.8");
  svg2.setAttribute("stroke-linecap", "round");
  svg2.setAttribute("stroke-linejoin", "round");
  svg2.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(svg2.namespaceURI, "path");
  path.setAttribute("d", paths[kind] || paths.balance);
  svg2.append(path);
  parent.append(svg2);
  return svg2;
}
function financeStat(parent, label2, value, tone, icon2) {
  const box = el("div", void 0, parent);
  box.className = "finance-stat " + tone;
  financeIcon(icon2, box);
  const text2 = el("div", void 0, box);
  el("span", label2, text2);
  el("strong", value, text2);
}
function renderImportedFinance(ledgerOnly = false) {
  const root = el("div", void 0, $("view"));
  root.className = "finance-page";
  const top = el("div", void 0, root);
  top.className = "finance-heading";
  financeIcon("balance", top);
  const title = el("div", void 0, top);
  el("h2", ledgerOnly ? "Movimenti InfinityMundi" : "Finanze della scuola", title);
  el(
    "p",
    ledgerOnly ? "Solo confronto: questi movimenti non entrano nelle entrate del gestionale." : "Incassi registrati nel gestionale, bilanci e confronto con InfinityMundi.",
    title
  );
  const filters = el("div", void 0, root);
  filters.className = "finance-toolbar";
  const from = formInput(filters, "Dal", "date", ui.importedFrom), to = formInput(filters, "Al", "date", ui.importedTo);
  button(
    "Applica periodo",
    () => {
      ui.importedFrom = from.value;
      ui.importedTo = to.value;
      render();
    },
    filters
  );
  button(
    "Azzera periodo",
    () => {
      ui.importedFrom = "";
      ui.importedTo = "";
      render();
    },
    filters
  ).className = "finance-reset";
  if (!ledgerOnly) button("Registra un'uscita", () => goTo("outgoings"), filters).className = "finance-out-link";
  let report;
  try {
    const period = { from: ui.importedFrom, to: ui.importedTo };
    report = ledgerOnly ? referenceFinance(ui.snapshot.state, period) : schoolFinance(ui.snapshot.state, period);
  } catch (error) {
    el("p", error.message, root).setAttribute("role", "alert");
    return;
  }
  const stats = el("div", void 0, root);
  stats.className = "finance-stats";
  financeStat(stats, "Ingressi", money(report.incoming), "green", "income");
  financeStat(stats, "Uscite registrate", money(report.outgoing), "red", "expense");
  financeStat(stats, "Bilancio complessivo", money(report.net), "blue", "balance");
  financeStat(stats, "Movimenti nel periodo", String(report.rows.length), "purple", "card");
  const source = el(
    "p",
    ledgerOnly ? "Fonte: copia dei movimenti InfinityMundi. Serve solo a verificare che il gestionale funzioni: nessun importo viene sommato alle entrate della scuola." : "Fonte: pagamenti registrati nel gestionale (quote corsi e tessere). I movimenti InfinityMundi non sono sommati: li trovi nel confronto in fondo alla pagina.",
    root
  );
  source.className = "finance-source";
  if (report.testPayments)
    el("p", report.testPayments + " pagamenti Stripe test esclusi dalla contabilità reale.", root).className = "finance-caption";
  if (report.pending.length)
    el(
      "p",
      report.pending.length + " nuovi pagamenti potrebbero essere già nello storico: esclusi dai totali fino alla verifica.",
      root
    ).className = "finance-warning";
  if (report.unallocatedOutgoing)
    el(
      "p",
      money(report.unallocatedOutgoing) + " di uscite sono nel bilancio generale ma non attribuibili con certezza a un corso.",
      root
    ).className = "finance-warning";
  const section = (name, icon2, tone) => {
    const box = el("section", void 0, root);
    box.className = "finance-panel " + tone;
    const header = el("div", void 0, box);
    header.className = "finance-panel-heading";
    financeIcon(icon2, header);
    el("h3", name, header);
    return box;
  };
  if (!ledgerOnly) {
    const monthly = section("Bilancio mensile", "calendar", "blue");
    el(
      "p",
      "Entrate da corsi, rinnovi e tesseramenti. Uscite da spese generali, spese corsi, rimborsi e compensi registrati.",
      monthly
    ).className = "finance-caption";
    const wrap = el("div", void 0, monthly);
    wrap.className = "table finance-months";
    const tableEl = el("table", void 0, wrap), head = el("tr", void 0, tableEl);
    for (const label2 of ["Mese", "Ingressi", "Uscite", "Bilancio", "Dettagli"]) el("th", label2, head);
    for (const row of report.monthly) {
      const tr = el("tr", void 0, tableEl);
      const date = /* @__PURE__ */ new Date(row.month + "-01T12:00:00Z");
      const name = new Intl.DateTimeFormat("it-IT", {
        month: "long",
        year: "numeric",
        timeZone: "UTC"
      }).format(date);
      for (const [i, value] of [name, money(row.incoming), money(row.outgoing), money(row.net)].entries()) {
        const td = el("td", value, tr);
        td.className = i ? "finance-money " + (i === 1 ? "green-text" : i === 2 ? "red-text" : "") : "finance-month-name";
      }
      button(
        "Vedi movimenti",
        () => {
          const start = row.month + "-01", date2 = /* @__PURE__ */ new Date(start + "T12:00:00Z");
          date2.setUTCMonth(date2.getUTCMonth() + 1);
          date2.setUTCDate(0);
          ui.importedFrom = start;
          ui.importedTo = date2.toISOString().slice(0, 10);
          render();
        },
        el("td", void 0, tr)
      ).className = "finance-detail-button";
    }
    const total = el("tr", void 0, tableEl);
    total.className = "finance-total";
    for (const value of ["Totale", money(report.incoming), money(report.outgoing), money(report.net), ""])
      el("td", value, total);
    const courses = section("Bilancio per corso", "course", "purple");
    if (report.unlinked.length)
      el(
        "p",
        report.unlinked.length + " incassi senza corso: inclusi nel totale generale, esclusi dai singoli corsi.",
        courses
      ).className = "finance-warning";
    const select3 = el("select", void 0, courses);
    select3.setAttribute("aria-label", "Corso del bilancio");
    el("option", "Seleziona un corso", select3).value = "";
    for (const c of ui.snapshot.state.courses) el("option", c.nome + " · " + c.sede, select3).value = c.id;
    const result = el("div", void 0, courses);
    select3.onchange = () => {
      result.replaceChildren();
      const c = report.courses.find((c2) => c2.id === select3.value);
      if (!c) return;
      const cards = el("div", void 0, result);
      cards.className = "finance-stats course-finance-stats";
      financeStat(cards, "Ingressi attribuiti", money(c.incoming), "green", "income");
      financeStat(cards, "Uscite attribuite", money(c.outgoing), "red", "expense");
      financeStat(cards, "Bilancio parziale", money(c.net), "blue", "balance");
      el("p", c.receipts.length + " incassi associati con riferimento al corso.", result).className = "finance-caption";
    };
  }
  if (report.issues.length)
    el(
      "p",
      report.issues.length + " movimenti esclusi per dati invalidi, duplicati o tipo da classificare.",
      root
    ).className = "notice";
  if (report.importedWarnings.length) {
    const warnings = section("Incassi importati da verificare", "search", "orange");
    el(
      "p",
      report.importedWarnings.length + " gruppi con dati coincidenti · " + money(report.importedWarnings.reduce((sum, g) => sum + g.additionalAmount, 0)) + " nelle righe aggiuntive. Tutte le righe restano incluse nei totali: verificare le ricevute originali prima di considerarle duplicazioni.",
      warnings
    ).className = "finance-warning";
    for (const group of report.importedWarnings) {
      const first = group.rows[0], box = el("div", void 0, warnings);
      box.className = "finance-reconcile-row";
      el(
        "span",
        first.data + " · " + (first.nomeUtente || ref("users", first.utente)) + " · " + first.nome + " · " + money(first.amount) + " · " + group.rows.length + " righe coincidenti",
        box
      );
      for (const row of group.rows)
        button(
          "Dettaglio " + row.id,
          () => detail((ui.snapshot.state.ledger || []).find((r) => r.id === row.id) || row),
          box
        ).className = "finance-detail-button";
    }
  }
  const movements = section(ledgerOnly ? "Movimenti InfinityMundi" : "Incassi registrati", "card", "green");
  const toolbar = el("div", void 0, movements);
  toolbar.className = "finance-movement-toolbar";
  const searchBox = el("div", void 0, toolbar);
  searchBox.className = "finance-search";
  financeIcon("search", searchBox);
  const search = el("input", void 0, searchBox);
  search.type = "search";
  search.placeholder = "Cerca allievo, corso o metodo";
  search.setAttribute("aria-label", "Cerca movimenti finanziari");
  const list = el("div", void 0, movements), count = el("p", void 0, toolbar);
  count.className = "finance-count";
  const choices = el("div", void 0, movements);
  choices.className = "finance-filter-row";
  movements.insertBefore(choices, list);
  const makeChoice = (label2, entries) => {
    const field = el("label", label2, choices), input = el("select", void 0, field);
    input.setAttribute("aria-label", label2);
    for (const [value, name] of entries) el("option", name, input).value = value;
    return input;
  };
  const typeFilter = makeChoice("Tipo movimento", [
    ["", "Tutti i tipi"],
    ...Array.from(new Set(report.rows.map((r) => r.tipo))).sort().map((x) => [x, x])
  ]);
  const methodFilter = makeChoice("Metodo pagamento", [
    ["", "Tutti i metodi"],
    ...Array.from(new Set(report.rows.map((r) => r.metodo))).sort().map((x) => [x, x])
  ]);
  const linkFilter = makeChoice("Collegamento corso", [
    ["", "Tutti i movimenti"],
    ["linked", "Corso associato"],
    ["unlinked", "Corso da riconciliare"],
    ["membership", "Tesseramenti"]
  ]);
  const order = makeChoice("Ordina per", [
    ["recent", "Data più recente"],
    ["old", "Data meno recente"],
    ["high", "Importo più alto"],
    ["low", "Importo più basso"]
  ]);
  const filtered = () => report.rows.filter(
    (r) => [r.nome, r.nomeUtente, r.metodo, r.tipo, r.linked ? ref("courses", r.corso) : ""].join(" ").toLowerCase().includes(search.value.toLowerCase()) && (!typeFilter.value || r.tipo === typeFilter.value) && (!methodFilter.value || r.metodo === methodFilter.value) && (!linkFilter.value || (linkFilter.value === "linked" ? r.linked : linkFilter.value === "membership" ? String(r.tipo).toLowerCase() === "tesseramento" : !r.linked && String(r.tipo).toLowerCase() !== "tesseramento"))
  ).sort(
    (a, b) => order.value === "high" ? b.amount - a.amount : order.value === "low" ? a.amount - b.amount : order.value === "old" ? a.data.localeCompare(b.data) : b.data.localeCompare(a.data)
  );
  const exportBtn = button(
    "Esporta CSV",
    () => downloadText(
      importedFinanceCSV({ ...report, rows: filtered() }),
      ledgerOnly ? "infinitymundi-movimenti-confronto.csv" : "artyou-incassi.csv",
      "text/csv;charset=utf-8"
    ),
    toolbar
  );
  exportBtn.className = "finance-export";
  financeIcon("download", exportBtn);
  const person = (td, name, avatar) => {
    const box = el("div", void 0, td);
    box.className = "finance-person";
    if (avatar) {
      const badge2 = el(
        "span",
        String(name || "").trim().split(/\s+/).slice(0, 2).map((x) => x[0] || "").join("").toUpperCase() || "—",
        box
      );
      badge2.className = "finance-avatar";
      badge2.setAttribute("aria-hidden", "true");
    }
    el("span", name || "—", box);
  };
  const draw = () => {
    list.replaceChildren();
    const rows = filtered();
    count.textContent = rows.length + " movimenti · " + money(rows.reduce((total, row) => total + row.amount, 0));
    const wrap = el("div", void 0, list);
    wrap.className = "table finance-ledger-wrap";
    const t = el("table", void 0, wrap);
    t.className = "finance-ledger";
    const h = el("tr", void 0, t);
    const titles = [
      "Tipo",
      "Nome",
      "Data",
      "Metodo",
      "Importo",
      "Utente",
      "Registrato da",
      "Corso",
      "Dettagli"
    ];
    for (const title2 of titles) el("th", title2, h);
    for (const r of rows) {
      const tr = el("tr", void 0, t);
      const cells = titles.map((title2) => {
        const td = el("td", void 0, tr);
        td.dataset.label = title2;
        return td;
      });
      const membership = String(r.tipo).toLowerCase() === "tesseramento";
      const type = el("span", r.tipo, cells[0]);
      type.className = "finance-badge " + (membership ? "membership" : "course");
      financeIcon(membership ? "user" : "course", type);
      el("span", r.nome || "—", cells[1]);
      cells[1].className = "finance-ledger-name";
      cells[2].textContent = r.data;
      const method = el("span", r.metodo || "—", cells[3]);
      method.className = "finance-badge method";
      financeIcon("card", method);
      cells[4].textContent = money(r.amount);
      cells[4].className = "finance-money green-text";
      person(cells[5], r.nomeUtente || ref("users", r.utente), true);
      person(cells[6], r.registratoDa, false);
      cells[7].textContent = r.linked ? ref("courses", r.corso) : membership ? "—" : "Da riconciliare";
      if (!r.linked && !membership) cells[7].className = "finance-unlinked";
      button(
        "Dettaglio",
        () => detail(
          (ui.snapshot.state[r.collection || "ledger"] || []).find(
            (row) => row.id === (r.originalId || r.id)
          ) || r
        ),
        cells[8]
      ).className = "finance-detail-button";
    }
    if (!rows.length) el("p", "Nessun movimento nel filtro.", list).className = "finance-empty";
  };
  search.oninput = draw;
  for (const field of [typeFilter, methodFilter, linkFilter, order]) field.onchange = draw;
  button(
    "Azzera filtri",
    () => {
      search.value = "";
      typeFilter.value = "";
      methodFilter.value = "";
      linkFilter.value = "";
      order.value = "recent";
      draw();
    },
    choices
  ).className = "finance-reset";
  draw();
  if (!ledgerOnly) {
    renderReferenceComparison(root, section);
    return;
  }
  const reconcile = section("Associazione dei movimenti InfinityMundi ai corsi", "course", "purple");
  el(
    "p",
    "Serve solo a rendere confrontabili i totali per corso. I collegamenti si salvano con una nota di verifica e non modificano incassi, iscrizioni o rate del gestionale.",
    reconcile
  ).className = "finance-caption";
  if (!report.unlinked.length && !report.pending.length)
    el("p", "Nessun movimento da riconciliare nel periodo.", reconcile);
  for (const row of report.unlinked) {
    const box = el("div", void 0, reconcile);
    box.className = "finance-reconcile-row";
    el(
      "span",
      row.data + " · " + row.nome + " · " + (row.nomeUtente || ref("users", row.utente)) + " · " + money(row.amount),
      box
    );
    button("Associa corso", () => financeReconciliationDialog("course", row), box).className = "finance-detail-button";
  }
  for (const pending of report.pending) {
    const box = el("div", void 0, reconcile);
    box.className = "finance-reconcile-row";
    el(
      "span",
      pending.row.data + " · " + pending.row.nomeUtente + " · " + money(Math.round(pending.row.importo * 100)) + " · Possibile duplicato",
      box
    );
    button("Verifica pagamento", () => financeReconciliationDialog("payment", pending), box).className = "finance-detail-button";
  }
}
function renderReferenceComparison(root, section) {
  let cmp;
  try {
    cmp = compareWithReference(ui.snapshot.state, { from: ui.importedFrom, to: ui.importedTo });
  } catch {
    return;
  }
  const box = section("Confronto con InfinityMundi", "search", "orange");
  el(
    "p",
    "Solo verifica: i due sistemi lavorano in parallelo e InfinityMundi non viene mai modificato. Una differenza indica un pagamento da controllare, non un errore da correggere in automatico.",
    box
  ).className = "finance-caption";
  const stats = el("div", void 0, box);
  stats.className = "finance-stats";
  financeStat(stats, "Gestionale", money(cmp.gestionale), "green", "income");
  financeStat(stats, "InfinityMundi", money(cmp.infinityMundi), "purple", "income");
  financeStat(stats, "Differenza", money(cmp.differenza), cmp.differenza ? "red" : "blue", "balance");
  if (cmp.referenceUnlinked)
    el(
      "p",
      cmp.referenceUnlinked + " movimenti InfinityMundi (" + money(cmp.referenceUnlinkedAmount) + ") non sono associati a un corso: compaiono solo nel totale InfinityMundi.",
      box
    ).className = "finance-warning";
  const rows = cmp.courses.filter((r) => r.differenza);
  if (!rows.length) {
    el("p", "Nessuna differenza per corso nel periodo.", box).className = "finance-caption";
    return;
  }
  const wrap = el("div", void 0, box);
  wrap.className = "table finance-months";
  const t = el("table", void 0, wrap), head = el("tr", void 0, t);
  for (const label2 of ["Corso", "Gestionale", "InfinityMundi", "Differenza"]) el("th", label2, head);
  for (const r of rows) {
    const tr = el("tr", void 0, t);
    el("td", r.nome, tr);
    for (const v of [r.gestionale, r.infinityMundi, r.differenza])
      el("td", money(v), tr).className = "finance-money";
  }
}
function financeReconciliationDialog(kind, row) {
  $("detail-title").textContent = kind === "course" ? "Verifica il corso del movimento" : "Verifica il collegamento del pagamento";
  const body = $("detail-body");
  body.replaceChildren();
  const form = el("form", void 0, body);
  el(
    "p",
    "Salva soltanto dopo aver verificato la registrazione originale. La nota verrà conservata nel registro modifiche.",
    form
  ).className = "finance-warning";
  const selector = el(
    "select",
    void 0,
    el("label", kind === "course" ? "Corso verificato" : "Trattamento pagamento", form)
  );
  selector.required = true;
  el("option", "Seleziona…", selector).value = "";
  if (kind === "course")
    for (const c of ui.snapshot.state.courses) el("option", c.nome + " · " + c.sede, selector).value = c.id;
  else {
    for (const id of row.candidates) {
      const receipt = ui.snapshot.state.ledger.find((r) => r.id === id);
      el(
        "option",
        "Già nello storico · " + receipt.data + " · " + receipt.nome + " · " + id,
        selector
      ).value = id;
    }
    el("option", "Incasso aggiuntivo verificato, distinto dallo storico", selector).value = "additional";
  }
  const note = el("textarea", void 0, el("label", "Nota e fonte della verifica", form));
  note.required = true;
  note.minLength = 8;
  note.maxLength = 1e3;
  note.placeholder = "Es. verificato sul registro del corso, data e riferimento…";
  const error = el("p", void 0, form);
  error.setAttribute("role", "alert");
  const save = el("button", "Salva riconciliazione", form);
  save.type = "submit";
  form.onsubmit = async (event) => {
    event.preventDefault();
    save.disabled = true;
    try {
      await write(
        "finance-action",
        kind === "course" ? { action: "course", id: row.id, courseId: selector.value, note: note.value } : {
          action: "payment",
          id: row.key,
          mode: selector.value === "additional" ? "additional" : "linked",
          ledgerId: selector.value === "additional" ? void 0 : selector.value,
          note: note.value
        }
      );
      $("detail").close();
    } catch (e) {
      error.textContent = e.message;
    } finally {
      save.disabled = false;
    }
  };
  $("detail").showModal();
}
var init_finance = __esm({
  "public/ui/finance.js"() {
    init_access_roles();
    init_imported_finance();
    init_money_sources();
    init_offline_finance();
    init_state();
    init_core();
    init_nav();
    init_render();
  }
});

// public/guide.js
var guideSections;
var init_guide = __esm({
  "public/guide.js"() {
    guideSections = [
      {
        title: "Accessi e profilo",
        text: "Usa la tua email presente nell’anagrafica e la password creata per questa piattaforma. Con gli invii email sospesi, i nuovi account devono essere attivati manualmente e il recupero password via email non è disponibile. L’amministratore assegna i ruoli; ogni area mostra i dati previsti per quel ruolo. Telefono e taglia sono modificabili dal profilo."
      },
      {
        title: "Campagne, tessere e iscrizioni",
        text: "Richiedi la tessera durante la campagna pubblicata e valida. Le nuove richieste conservano la quota. Puoi pagarla online nell’ambiente Stripe test; l’amministratore registra anche Contanti o Bonifico ricevuti. Dopo il pagamento assegna un numero e attiva la tessera. Le tessere importate mantengono i dati originali senza incassi presunti. Per i corsi che la richiedono serve una tessera attiva alla data d’iscrizione; capienza e duplicati vengono controllati."
      },
      {
        title: "Scadenziario e pagamenti",
        text: "I versamenti coprono prima le rate più vecchie. Il residuo della rata rimane visibile dopo un pagamento parziale; un’eccedenza è indicata come credito. L’amministratore può inserire le scadenze originali dal dettaglio dell’iscrizione. I piani stimati vanno verificati; iscrizioni sospese o dati incompleti non producono saldi attendibili."
      },
      {
        title: "Calendario e presenze",
        text: "Il docente opera sui corsi assegnati. Può creare lezioni settimanali senza duplicati, spostare o annullare quelle senza presenze registrate. Le lezioni annullate restano nello storico. Il calendario si può scaricare; l’allievo vede le lezioni dei propri corsi. Report operativi filtra corso e date: distingue presenze, assenze esplicite e registrazioni non compilate. La percentuale considera solo registrazioni compilate. Sono disponibili CSV corsi e allievi; gli incassi Stripe test sono separati."
      },
      {
        title: "Comunicazioni",
        text: "L’amministratore seleziona il corso, verifica i destinatari e controlla oggetto e testo prima di creare bozze individuali. Nome e corso possono essere personalizzati. La preparazione delle bozze non invia email: ogni invio richiede il proprio comando."
      },
      {
        title: "Documenti e tessere PDF/QR",
        text: "La scuola configura i documenti richiesti. Ogni utente carica i propri PDF o immagini; l’amministratore li approva o richiede una correzione. Le tessere attive sono stampabili e salvabili come PDF dal browser. Verifica tessera controlla numero, ID o testo del QR nell’archivio riservato: amministratore, proprietario o docente dei corsi dell’allievo. Il QR non concede accesso. La fotocamera non è ancora integrata."
      },
      {
        title: "Tutorial originale e ambiente di prova",
        text: "Il tutorial descrive funzioni configurabili, email di conferma e promemoria, allegati e comandi di staging. I comandi rapidi e le carte di prova non sono accessi operativi. Nella preview tutti i dati sono fittizi e gli invii sono simulati."
      }
    ];
  }
});

// public/ui/guide.js
function renderGuide() {
  const view = $("view");
  view.classList.add("tutorial-view");
  if (ui.snapshot.demo) {
    const local = el("article", void 0, view);
    local.className = "tutorial-welcome";
    el("h2", "Versione offline · percorso completo", local);
    el(
      "p",
      "Allievo: scegli un corso, richiedi la tessera e usa i pagamenti simulati. Amministratore: registra gli incassi manuali, attiva le tessere e controlla Finanza. Docente: gestisci lezioni e presenze dei corsi assegnati. Da Importazione e backup scarica e riapri un backup completo anche su un altro computer. Nessuna carta, email o collegamento al database viene utilizzato.",
      local
    );
  }
  const welcome = el("article", void 0, view);
  welcome.className = "tutorial-welcome";
  const heading = el("div", void 0, welcome);
  heading.className = "tutorial-heading";
  el("span", "i", heading).className = "tutorial-icon";
  el("h2", "Esplorazione della Piattaforma", heading);
  el("p", "Benvenuto su Artyou", welcome);
  const tips = el("ul", void 0, welcome);
  for (const text2 of [
    ui.snapshot.demo ? "Questa preview contiene solo dati di esempio." : "Questa area riservata consulta i dati della scuola salvati nel database.",
    ui.snapshot.demo ? "Puoi provare le funzioni senza email o addebiti reali." : "Le funzioni disponibili dipendono dal tuo ruolo.",
    ui.snapshot.demo ? "Usa “Esplora come” per passare tra allievo, docente e amministratore." : "Usa il menu per aprire corsi, tessere, calendario e documenti."
  ])
    el("li", text2, tips);
  const features = el("details", void 0, view);
  features.className = "tutorial-section";
  features.open = true;
  const summary = el("summary", void 0, features);
  el("span", "⚙", summary).className = "tutorial-icon";
  el("span", "Funzionalità", summary);
  const grid = el("div", void 0, features);
  grid.className = "tutorial-grid";
  const icons2 = ["●", "▣", "€", "▦", "✉", "▤", "i"];
  for (const [i, g] of (ui.snapshot.demo ? guideSections.map((g2, i2) => ({
    ...g2,
    text: i2 === 0 ? "Scegli Allievo, Docente o Amministratore dal selettore Esplora come. Non servono password o login. I dati sono fittizi, salvati nel browser. Scarica un backup completo prima di cambiare computer." : i2 === 1 ? g2.text.replace(
      "Puoi pagarla online nell’ambiente Stripe test;",
      "Puoi simularne il pagamento offline senza addebiti;"
    ) : i2 === 5 ? g2.text.replace(
      "Ogni utente carica i propri PDF o immagini;",
      "I documenti sono esempi fittizi, con caricamento simulato;"
    ) : g2.text
  })) : guideSections).entries()) {
    const card = el("article", void 0, grid);
    card.className = "tutorial-card";
    const top = el("div", void 0, card);
    top.className = "tutorial-heading";
    el("span", icons2[i], top).className = "tutorial-icon";
    el("h3", g.title, top);
    const parts = g.text.match(/[^.!?]+[.!?]+|[^.!?]+$/g) || [g.text];
    el("p", parts[0].trim(), card);
    const list = el("ul", void 0, card);
    for (const text2 of parts.slice(1, 4)) el("li", text2.trim(), list);
    button(
      "Leggi tutte le regole",
      () => {
        $("detail-title").textContent = "Tutorial · " + g.title;
        $("detail-body").replaceChildren();
        el("p", g.text, $("detail-body"));
        if (!ui.snapshot.demo && (i === 0 || i === 4))
          el(
            "p",
            "Gli invii email sono attualmente sospesi. La creazione di nuovi account e il recupero password sono sospesi finché gli invii email restano disattivati.",
            $("detail-body")
          ).className = "notice";
        $("detail").showModal();
      },
      card
    ).className = "tutorial-read";
  }
  const usage = el("details", void 0, view);
  usage.className = "tutorial-section";
  usage.open = true;
  const usageSummary = el("summary", void 0, usage);
  el("span", "●", usageSummary).className = "tutorial-icon";
  el("span", "Usa la Piattaforma", usageSummary);
  const notice = el("div", void 0, usage);
  notice.className = "tutorial-payment-note";
  el("strong", "Accessi, email e pagamenti", notice);
  el(
    "p",
    ui.snapshot.demo ? "Usa il selettore dei ruoli senza password. Tutte le operazioni restano locali, i pagamenti sono simulati e nessuna email viene inviata. Scarica un backup completo dalla sezione Importazione e backup." : "Accedi con la password creata per questa piattaforma. Le password di InfinityMundi non sono state importate. Gli invii email sono sospesi; la creazione di nuovi accessi e il recupero password sono temporaneamente disabilitati. I pagamenti online richiedono un servizio configurato: la preview li simula e non effettua addebiti.",
    notice
  );
  const roleGrid = el("div", void 0, usage);
  roleGrid.className = "tutorial-grid tutorial-roles";
  const roles = [
    {
      title: "Allievo",
      subtitle: "Profilo, tessera e iscrizioni",
      steps: [
        [
          "Accesso e profilo",
          "Accedi con la tua email e consulta i dati personali; aggiorna telefono e taglia."
        ],
        [
          "Tesseramento",
          "Consulta la tessera e le campagne disponibili. Richiedi il tesseramento quando la campagna è attiva."
        ],
        [
          "Corsi e calendario",
          "Consulta corsi, iscrizioni, lezioni e pagamenti. Le nuove iscrizioni possono essere sospese se i dati importati sono incompleti."
        ]
      ]
    },
    {
      title: "Docente",
      subtitle: "Corsi e allievi assegnati",
      steps: [
        [
          "Accesso",
          "Accedi con il tuo account docente; puoi vedere soltanto i dati previsti per il tuo ruolo."
        ],
        [
          "Calendario e presenze",
          "Apri i corsi assegnati, crea le lezioni e registra le presenze degli iscritti."
        ],
        [
          "Report e pagamenti",
          "Consulta i report dei tuoi corsi e registra i pagamenti consentiti. Le assenze esplicite sono distinte dalle presenze non compilate."
        ]
      ]
    },
    {
      title: "Amministratore",
      subtitle: "Gestione della scuola",
      steps: [
        ["Pannelli di gestione", "Apri Utenti, Tesserati, Campagne di Tesseramento, Corsi e Pagamenti."],
        [
          "Archivio e controlli",
          "Usa Altre funzioni per consultare iscrizioni, documenti, movimenti, controlli archivio e backup."
        ],
        [
          "Comunicazioni",
          "Seleziona i destinatari e prepara le bozze. Finché le email sono sospese, nessun invio reale viene eseguito."
        ]
      ]
    }
  ];
  for (const role2 of roles) {
    const card = el("article", void 0, roleGrid);
    card.className = "tutorial-card tutorial-role";
    const top = el("div", void 0, card);
    top.className = "tutorial-heading";
    el("span", role2.title.slice(0, 1), top).className = "tutorial-avatar";
    const title = el("div", void 0, top);
    el("h3", role2.title, title);
    el("small", role2.subtitle, title);
    const steps = el("ol", void 0, card);
    for (const [title2, text2] of role2.steps) {
      const step = el("li", void 0, steps);
      el("h4", title2, step);
      el("p", text2, step);
    }
  }
}
var init_guide2 = __esm({
  "public/ui/guide.js"() {
    init_guide();
    init_state();
    init_core();
  }
});

// public/ui/memberships.js
function renderMemberships() {
  const date = (/* @__PURE__ */ new Date()).toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" }), admin = ui.snapshot.actor.ruolo === "Amministratore";
  button(
    "Verifica numero o QR",
    () => {
      ui.section = "cardCheck";
      render();
    },
    $("toolbar")
  );
  if (admin) button("Aggiungi tessera storica", () => editor("memberships", {}), $("toolbar"));
  el(
    "p",
    "Le nuove richieste conservano la quota della campagna. Il pagamento non attiva automaticamente la tessera: serve la verifica amministrativa. Le tessere importate non producono incassi presunti.",
    $("view")
  );
  const search = el("input", void 0, $("toolbar"));
  search.type = "search";
  search.placeholder = "Nome, cognome, email o numero tessera";
  search.setAttribute("aria-label", "Cerca tesserati");
  const membershipGrid = el("div", void 0, $("view"));
  membershipGrid.className = "membership-grid";
  const searchCount = el("p", void 0, $("view"));
  searchCount.setAttribute("role", "status");
  const normalizeSearch = (value) => String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("it").trim();
  const applySearch = () => {
    const words = normalizeSearch(search.value).split(/\s+/).filter(Boolean);
    let count = 0;
    for (const card of membershipGrid.children) {
      const match = words.every(
        (word) => normalizeSearch(card.dataset.searchText || card.textContent).includes(word)
      );
      card.hidden = !match;
      if (match) count++;
    }
    searchCount.textContent = count ? count + " schede trovate" : "Nessun risultato. Prova un altro nome o numero tessera.";
  };
  button("Cerca", applySearch, $("toolbar"));
  button(
    "Azzera ricerca",
    () => {
      search.value = "";
      applySearch();
      search.focus();
    },
    $("toolbar")
  );
  search.oninput = applySearch;
  search.onkeydown = (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      applySearch();
    }
  };
  for (const card of ui.snapshot.state.memberships) {
    const report = membershipSummary(ui.snapshot.state, card, date), campaign = ui.snapshot.state.campaigns.find((c) => c.id === card.campagna), root = el("article", void 0, membershipGrid);
    root.className = "membership-card";
    root.dataset.cardStatus = card.stato;
    const user = ui.snapshot.state.users.find((u) => u.id === card.utente);
    root.dataset.searchText = [user?.nome, user?.email, card.numero, campaign?.nome, card.stato].filter(Boolean).join(" ");
    el("h2", ref("users", card.utente) + " · " + (card.numero || "Numero da assegnare"), root);
    el("p", (campaign?.nome || "Campagna da verificare") + " · " + card.stato, root);
    el("p", "Validità: " + (campaign?.inizio || "—") + " – " + (campaign?.fine || "—"), root);
    el(
      "p",
      report.available ? "Quota " + money(report.quota) + " · Pagato " + money(report.paid) + " · Residuo " + money(report.remaining) + (report.credit ? " · Eccedenza " + money(report.credit) : "") : report.reason,
      root
    );
    for (const payment of (ui.snapshot.state.membershipPayments || []).filter((p) => p.tessera === card.id))
      el("p", payment.data + " · " + payment.metodo + " · " + money(Math.round(payment.importo * 100)), root);
    if (card.stato === "Attiva")
      button("Stampa tessera " + card.numero + " / salva PDF", () => printCard(card), root);
    if (admin && card.quota === void 0)
      button("Verifica/modifica tessera storica", () => editor("memberships", card), root);
    if (!admin && card.stato === "In attesa" && report.available && report.remaining > 0)
      button(
        ui.snapshot.demo ? "Simula saldo tessera · nessun addebito" : "Paga quota tessera · Stripe test",
        async () => {
          if (ui.snapshot.demo) {
            await write("offline-payment", { tessera: card.id });
            return;
          }
          const r = await api("membership-checkout", { tessera: card.id, revision: ui.snapshot.revision });
          location.assign(r.result.url);
        },
        root
      );
    if (admin && card.quota !== void 0) {
      if (report.available && report.remaining > 0) {
        const form = el("form", void 0, root), label2 = el("label", "Pagamento manuale · " + money(report.remaining), form), method = el("select", void 0, label2);
        ["Contanti", "Bonifico"].forEach((v) => el("option", v, method));
        el("button", "Registra quota ricevuta", form).type = "submit";
        form.onsubmit = (event) => {
          event.preventDefault();
          write("card-action", {
            action: "payment",
            id: card.id,
            importo: report.remaining / 100,
            metodo: method.value
          }).catch((e) => $("status").textContent = e.message);
        };
      }
      if (card.stato !== "Attiva") {
        const form = el("form", void 0, root), label2 = el("label", "Numero tessera da assegnare", form), number = el("input", void 0, label2);
        number.required = true;
        number.maxLength = 80;
        number.value = card.numero || "";
        const activate = el("button", "Verifica e attiva tessera", form);
        activate.type = "submit";
        activate.disabled = !report.settled;
        form.onsubmit = (event) => {
          event.preventDefault();
          write("card-action", { action: "activate", id: card.id, numero: number.value }).catch(
            (e) => $("status").textContent = e.message
          );
        };
      }
    }
    if (admin && card.stato === "Attiva")
      button(
        "Sospendi tessera",
        () => {
          if (confirm("Sospendere questa tessera conservando pagamenti e storico?"))
            return write("card-action", { action: "suspend", id: card.id });
        },
        root
      ).classList.add("membership-suspend");
  }
  if (!admin)
    for (const c of ui.snapshot.state.campaigns.filter((c2) => c2.stato === "Pubblicata")) {
      const root = el("article", void 0, membershipGrid);
      root.className = "membership-card membership-campaign-card";
      el("h2", c.nome, root);
      el("p", c.inizio + " – " + c.fine + " · " + c.importo + " €", root);
      const request = button("Richiedi tessera", () => write("membership", { campagna: c.id }), root);
      request.disabled = ui.snapshot.state.memberships.some(
        (m) => m.utente === ui.snapshot.actor.id && m.campagna === c.id
      ) || date < c.inizio || date > c.fine || c.importo == null;
    }
  applySearch();
}
var init_memberships2 = __esm({
  "public/ui/memberships.js"() {
    init_memberships();
    init_state();
    init_communications();
    init_core();
    init_editor();
    init_render();
  }
});

// public/ui/operations.js
async function renderBetaLab() {
  const view = $("view");
  view.classList.add("beta-lab");
  const hero = el("section", void 0, view);
  hero.className = "beta-hero";
  el("span", "AMBIENTE ISOLATO", hero).className = "beta-kicker";
  el("h2", "Collaudo operativo Beta", hero);
  el(
    "p",
    "Questa branch usa tabelle dedicate e può eseguire test di scrittura senza modificare lo stato gestionale di produzione.",
    hero
  );
  const ready = ui.snapshot.capabilities?.beta === true && !ui.snapshot.capabilities?.consultation;
  const status = el("div", void 0, view);
  status.className = "beta-status-grid";
  for (const [label2, ok, note] of [
    ["Ambiente Beta", ui.snapshot.capabilities?.beta === true, "Namespace database dedicato"],
    ["Scritture abilitate", !ui.snapshot.capabilities?.consultation, "Solo su beta-operativa"],
    ["Dati produzione protetti", ui.snapshot.capabilities?.beta === true, "Test su copia/namespace separato"],
    ["Stripe reale", true, "Non utilizzato dal collaudo automatico"]
  ]) {
    const card = el("article", void 0, status);
    card.className = ok ? "ok" : "review";
    el("strong", ok ? "✓" : "!", card);
    const txt = el("div", void 0, card);
    el("b", label2, txt);
    el("span", note, txt);
  }
  const panel = el("section", void 0, view);
  panel.className = "beta-test-panel";
  el("h3", "Test end-to-end rapido", panel);
  el(
    "p",
    "Verifica creazione campagna, tessera, corso, iscrizione, lezione, presenza e pagamento manuale su uno scenario temporaneo.",
    panel
  );
  const out = el("div", void 0, panel);
  out.className = "beta-test-results";
  const run = button(
    "Esegui collaudo rapido",
    async () => {
      run.disabled = true;
      out.replaceChildren();
      try {
        const r = await api("beta-self-test", { revision: ui.snapshot.revision });
        ui.snapshot.revision = r.revision;
        for (const c of r.checks) {
          const row = el("div", void 0, out);
          row.className = c.ok ? "ok" : "fail";
          el("span", c.ok ? "✓" : "✕", row);
          el("strong", c.name, row);
        }
        const total = el(
          "p",
          r.passed ? "Tutti i test superati." : "Uno o più test non sono stati superati.",
          out
        );
        total.className = r.passed ? "beta-pass" : "beta-fail";
        $("status").textContent = r.passed ? "Collaudo Beta completato con successo." : "Collaudo Beta completato con anomalie.";
      } catch (e) {
        el("p", e.message, out).className = "beta-fail";
      } finally {
        run.disabled = false;
      }
    },
    panel
  );
  run.disabled = !ready;
  if (!ready) {
    const n = el(
      "p",
      "La Beta non è ancora armata: le scritture restano bloccate finché l’ambiente non viene riconosciuto come beta isolata.",
      panel
    );
    n.className = "notice";
  }
  const next = el("section", void 0, view);
  next.className = "beta-next";
  el("h3", "Checklist per passare a Beta pubblica", next);
  for (const text2 of [
    "Collaudo automatico end-to-end senza errori",
    "Login amministratore, docente e studente verificati",
    "Stripe esclusivamente in test mode",
    "Email reali disattivate o intercettate",
    "Backup/ripristino verificato",
    "Nessuna lettura o scrittura sulle tabelle di produzione"
  ]) {
    const p = el("p", "□ " + text2, next);
    p.className = "beta-check-item";
  }
}
async function renderOperations() {
  if (ui.snapshot.demo) {
    renderOfflineStorage();
    return;
  }
  const view = $("view");
  view.classList.add("operations-page");
  const intro = el("section", void 0, view);
  intro.className = "operations-intro-card";
  el("h2", "Servizi e ripristino", intro);
  el(
    "p",
    "Controlla lo stato dei servizi principali, gestisci gli accessi di test e conserva copie protette dell’archivio. Nessun segreto viene mostrato.",
    intro
  );
  const result = await api("operations");
  if (ui.section !== "operations") return;
  const services = el("section", void 0, view);
  services.className = "operations-services";
  el("h3", "Stato servizi", services);
  const grid = el("div", void 0, services);
  grid.className = "operations-service-grid";
  for (const service of result.services) {
    const card = el("article", void 0, grid);
    card.className = "operations-service-card " + (service.configurato ? "ok" : "warn");
    const top = el("div", void 0, card);
    top.className = "operations-service-head";
    const left = el("div", void 0, top);
    el("h4", service.nome, left);
    const badge2 = el("span", service.configurato ? "Configurazione presente" : "Da configurare", top);
    badge2.className = "operations-status " + (service.configurato ? "ok" : "warn");
    el("p", service.nota, card);
  }
  const testSection = el("section", void 0, view);
  testSection.className = "operations-section operations-test";
  const testHead = el("div", void 0, testSection);
  testHead.className = "operations-section-head";
  const testText = el("div", void 0, testHead);
  el("h3", "Collaudo accesso studente", testText);
  el(
    "p",
    "Crea un account Membro verificato e isolato. Al login vedrà automaticamente uno scenario completo di test con corso, iscrizione, tessera, pagamento e calendario, senza modificare i dati reali.",
    testText
  );
  const testCard = el("article", void 0, testSection);
  testCard.className = "student-test-card";
  const creds = el("div", void 0, testCard);
  creds.className = "student-test-creds";
  const existing = ui.snapshot.state.testAccess;
  if (existing) {
    el("strong", "Accesso test già presente", creds);
    el("span", existing.email, creds);
  } else {
    el("strong", "Nessun accesso test attivo", creds);
    el("span", "Genera credenziali temporanee per il collaudo lato studente.", creds);
  }
  const testActions = el("div", void 0, testCard);
  testActions.className = "operations-actions";
  const create = button(
    existing ? "Rigenera accesso studente test" : "Crea accesso studente test",
    async () => {
      create.disabled = true;
      try {
        const r = await api("student-test-access", { action: "create", revision: ui.snapshot.revision });
        creds.replaceChildren();
        el("strong", "Credenziali temporanee", creds);
        el("code", r.email, creds);
        el("code", r.password, creds);
        el("small", "Copiale ora: la password non viene mostrata di nuovo.", creds);
        $("status").textContent = "Accesso studente test creato. Fai logout e accedi con queste credenziali.";
        ui.snapshot.revision = r.revision;
        ui.snapshot.state.testAccess = { email: r.email };
        remove.hidden = false;
        stripeRun.disabled = ui.snapshot.capabilities?.beta !== true || ui.snapshot.capabilities?.consultation === true;
      } catch (e) {
        $("status").textContent = e.message;
      } finally {
        create.disabled = false;
      }
    },
    testActions
  );
  create.className = "btn-primary";
  const remove = button(
    "Elimina accesso test",
    async () => {
      remove.disabled = true;
      try {
        const r = await api("student-test-access", { action: "delete", revision: ui.snapshot.revision });
        ui.snapshot.revision = r.revision;
        delete ui.snapshot.state.testAccess;
        creds.replaceChildren();
        el("strong", "Nessun accesso test attivo", creds);
        el("span", "Puoi generarne uno nuovo quando vuoi.", creds);
        remove.hidden = true;
        stripeRun.disabled = true;
        $("status").textContent = "Accesso studente test eliminato.";
      } catch (e) {
        $("status").textContent = e.message;
        remove.disabled = false;
      }
    },
    testActions
  );
  remove.className = "btn-danger";
  remove.hidden = !existing;
  const stripeTest = el("section", void 0, view);
  stripeTest.className = "operations-section operations-test";
  el("h3", "Collaudo pagamento Stripe Sandbox", stripeTest);
  el(
    "p",
    "Genera un checkout reale di prova da 1,00 € usando esclusivamente la chiave sk_test. Il pagamento verrà associato all'iscrizione temporanea e marcato come test.",
    stripeTest
  );
  const stripeActions = el("div", void 0, stripeTest);
  stripeActions.className = "operations-actions";
  const stripeRun = button(
    "Crea checkout Stripe Sandbox · 1 €",
    async () => {
      stripeRun.disabled = true;
      try {
        const r = await api("beta-stripe-test-checkout", { revision: ui.snapshot.revision });
        $("status").textContent = "Checkout di test creato. Si apre Stripe Sandbox per completare il pagamento.";
        location.assign(r.url);
      } catch (e) {
        $("status").textContent = "Checkout non creato: " + e.message;
        stripeRun.disabled = false;
      }
    },
    stripeActions
  );
  stripeRun.className = "btn-primary";
  stripeRun.disabled = !existing || ui.snapshot.capabilities?.beta !== true || ui.snapshot.capabilities?.consultation === true;
  if (!existing) {
    const hint = el("small", "Crea prima l'accesso studente test qui sopra.", stripeTest);
    hint.className = "operations-notice";
  }
  const pendingSection = el("section", void 0, view);
  pendingSection.className = "operations-section operations-pending";
  const pendingHead = el("div", void 0, pendingSection);
  pendingHead.className = "operations-section-head";
  const pendingText = el("div", void 0, pendingHead);
  el("h3", "Account in attesa di attivazione", pendingText);
  el(
    "p",
    "Attiva soltanto account la cui identità è stata verificata direttamente. Ruolo, password e corsi non vengono modificati.",
    pendingText
  );
  try {
    const pending = await api("pending-access");
    if (ui.section !== "operations") return;
    if (!pending.rows.length) {
      const empty = el("div", void 0, pendingSection);
      empty.className = "operations-empty";
      el("span", "✓", empty);
      el("p", "Nessun account in attesa di attivazione.", empty);
    }
    for (const account of pending.rows) {
      const card = el("article", void 0, pendingSection);
      card.className = "pending-account-card";
      const ident = el("div", void 0, card);
      ident.className = "pending-account-identity";
      el("strong", account.name, ident);
      el("span", account.role + " · " + account.email, ident);
      const label3 = el("label", void 0, card);
      el("span", "Nota della verifica identità", label3);
      const note = el("textarea", void 0, label3);
      note.minLength = 15;
      note.maxLength = 500;
      note.setAttribute("aria-label", "Nota attivazione " + account.email);
      note.placeholder = "Descrivi brevemente come è stata verificata l’identità…";
      const actions = el("div", void 0, card);
      actions.className = "operations-actions";
      const feedback = el("p", void 0, card);
      feedback.className = "pending-account-feedback";
      feedback.setAttribute("role", "status");
      const say = (text2, isError) => {
        feedback.textContent = text2;
        feedback.classList.toggle("is-error", Boolean(isError));
      };
      const activate = button(
        "Genera codice di attivazione",
        async () => {
          if (note.value.trim().length < 15) {
            say("Scrivi una nota di verifica di almeno 15 caratteri prima di generare il codice.", true);
            note.focus();
            return;
          }
          if (!confirm(
            "Attivare " + account.email + " con ruolo " + account.role + " dopo verifica diretta dell’identità?"
          ))
            return;
          say("Generazione del codice in corso…");
          let issued;
          try {
            issued = await api("activate-access", {
              accountId: account.accountId,
              userId: account.userId,
              note: note.value,
              revision: ui.snapshot.revision
            });
          } catch (e) {
            say("Codice non generato: " + e.message, true);
            return;
          }
          issued = issued?.result ?? issued;
          if (typeof issued?.code !== "string" || !issued.code || !Number.isFinite(new Date(issued.expiresAt).getTime())) {
            say("Il server non ha restituito un codice valido. Ricarica la pagina e genera un nuovo codice.", true);
            return;
          }
          try {
            await load();
          } catch {
          }
          const status = $("status");
          status.textContent = "Codice di attivazione per " + account.email + ": " + issued.code + " (valido fino al " + new Date(issued.expiresAt).toLocaleDateString("it-IT") + "). Consegnalo di persona al titolare: lo inserirà nella schermata di accesso scegliendo lì la sua password (quella usata alla registrazione non vale più). Il codice non verrà più mostrato.";
          status.scrollIntoView({ behavior: "smooth", block: "center" });
        },
        actions
      );
      activate.className = "btn-success";
    }
  } catch (e) {
    const warning = el(
      "p",
      "Attivazioni account non disponibili in questo momento: " + e.message,
      pendingSection
    );
    warning.className = "notice";
  }
  const backupSection = el("section", void 0, view);
  backupSection.className = "operations-section operations-backup";
  const backupHead = el("div", void 0, backupSection);
  backupHead.className = "operations-section-head";
  const backupText = el("div", void 0, backupHead);
  el("h3", "Backup e ripristino protetto", backupText);
  el(
    "p",
    "Scarica una copia cifrata dell’archivio gestionale. Password e contenuto degli allegati non vengono inclusi.",
    backupText
  );
  const backupActions = el("div", void 0, backupSection);
  backupActions.className = "operations-actions";
  const backup = button(
    ui.snapshot.demo ? "Scarica backup di prova" : "Scarica backup cifrato",
    async () => {
      const r = await api("backup", { revision: ui.snapshot.revision });
      download(r.backup);
    },
    backupActions
  );
  backup.className = "btn-primary";
  const fullDb = el("div", void 0, backupSection);
  fullDb.className = "operations-full-db-backup";
  el("h4", "Backup completo MySQL", fullDb);
  el(
    "p",
    "Questa copia cifrata include tutte le tabelle MySQL, gli account di accesso e i metadati. Non include i file allegati conservati su storage esterno, che resteranno intatti. La passphrase non viene salvata: conservala separatamente dal file.",
    fullDb
  );
  const passphrase = el("input", void 0, fullDb);
  passphrase.type = "password";
  passphrase.autocomplete = "new-password";
  passphrase.minLength = 16;
  passphrase.placeholder = "Passphrase di almeno 16 caratteri";
  passphrase.className = "operations-backup-passphrase";
  const dbReport = el("pre", void 0, fullDb);
  dbReport.className = "operations-backup-report";
  const downloadDb = button(
    "Scarica backup completo cifrato",
    async () => {
      const secret = passphrase.value;
      if (secret.length < 16) throw Error("Scegli una passphrase di almeno 16 caratteri");
      downloadDb.disabled = true;
      try {
        const saved2 = await api("database-backup", {
          revision: ui.snapshot.revision,
          passphrase: secret
        });
        externalCopyPathname = saved2.externalCopy?.stored ? saved2.externalCopy.pathname : null;
        download(saved2.backup, "artyou-mysql-backup.json");
        dbReport.textContent = "Backup MySQL completo scaricato. " + (externalCopyPathname ? "Copia privata esterna verificata: " + externalCopyPathname + " (" + saved2.externalCopy.bytes + " byte). " : "Nessuna copia privata esterna configurata: conserva il file in un archivio indipendente. ") + "Conserva la passphrase separatamente.";
      } finally {
        downloadDb.disabled = false;
      }
    },
    fullDb
  );
  downloadDb.className = "btn-primary";
  const verifyLabel = el("label", void 0, fullDb);
  el("span", "Seleziona il backup scaricato per verificarlo", verifyLabel);
  const verifyFile = el("input", void 0, verifyLabel);
  verifyFile.type = "file";
  verifyFile.accept = ".json,application/json";
  let verifiedEnvelope;
  let externalCopyPathname = null;
  let verified = false;
  const canReset = !ui.snapshot.capabilities?.consultation;
  const resetConfirmation = el("input", void 0, fullDb);
  resetConfirmation.type = "text";
  resetConfirmation.autocomplete = "off";
  resetConfirmation.placeholder = "Scrivi AZZERA per confermare";
  resetConfirmation.className = "operations-backup-confirmation";
  const cleanButton = button(
    "Azzera contatti e transazioni",
    async () => {
      if (!verified || !verifiedEnvelope || resetConfirmation.value !== "AZZERA")
        throw Error("Verifica il backup e scrivi AZZERA");
      if (!confirm(
        "Confermi l’azzeramento? Verranno rimossi i contatti non amministrativi e i dati operativi e finanziari. Corsi, lezioni, documenti, archivi e audit saranno conservati."
      ))
        return;
      cleanButton.disabled = true;
      try {
        const result2 = await api("clean-start", {
          revision: ui.snapshot.revision,
          backup: verifiedEnvelope,
          passphrase: passphrase.value,
          externalCopyPathname,
          confirmation: "AZZERA"
        });
        dbReport.textContent = "Reset completato. Amministratori conservati: " + result2.result.adminsRetained + ". Corsi conservati: " + result2.result.coursesRetained + ". Righe operative azzerate: " + result2.result.totalOperationalRowsRemoved + ". Gli accessi amministrativi richiedono un nuovo login.";
        setTimeout(() => window.location.reload(), 1800);
      } catch (error) {
        cleanButton.disabled = false;
        throw error;
      }
    },
    fullDb
  );
  cleanButton.className = "btn-danger";
  cleanButton.disabled = true;
  const verifyDb = button(
    "Verifica che il backup sia completo e aggiornato",
    async () => {
      verified = false;
      verifiedEnvelope = void 0;
      cleanButton.disabled = true;
      const selected = verifyFile.files?.[0];
      if (!selected) throw Error("Seleziona il file del backup");
      if (selected.size > 140 * 1024 * 1024) throw Error("Backup oltre 140 MB");
      if (passphrase.value.length < 16)
        throw Error("Inserisci la passphrase usata per cifrare il backup");
      const envelope2 = JSON.parse(await selected.text());
      const result2 = await api("database-backup-verify", {
        revision: ui.snapshot.revision,
        backup: envelope2,
        passphrase: passphrase.value,
        externalCopyPathname
      });
      verifiedEnvelope = envelope2;
      verified = true;
      dbReport.textContent = "Backup verificato ✓\nDatabase: " + result2.databaseName + "\nRevisione: " + result2.revision + "\nTabelle: " + result2.tableCount + "\nRighe: " + result2.totalRows + "\nContatti da rimuovere: " + result2.resetPreview.contactsRemoved + "\nAmministratori da conservare: " + result2.resetPreview.adminsRetained + "\nAccount conservati: " + result2.resetPreview.adminsRetainedEmails.join(", ") + "\nCorsi da conservare: " + result2.resetPreview.coursesRetained + "\nDocumenti conservati: " + result2.resetPreview.documentsRetained + "\nArchivi conservati: " + result2.resetPreview.archivesRetained + "\nRighe operative da azzerare: " + result2.resetPreview.totalOperationalRowsRemoved + "\n\nOra puoi scrivere AZZERA e avviare il reset.";
      cleanButton.disabled = !canReset || resetConfirmation.value !== "AZZERA";
    },
    fullDb
  );
  verifyDb.className = "btn-secondary";
  passphrase.oninput = () => {
    verified = false;
    verifiedEnvelope = void 0;
    externalCopyPathname = null;
    cleanButton.disabled = true;
  };
  verifyFile.onchange = () => {
    verified = false;
    verifiedEnvelope = void 0;
    cleanButton.disabled = true;
    dbReport.textContent = "";
  };
  resetConfirmation.oninput = () => {
    cleanButton.disabled = !canReset || !verified || resetConfirmation.value !== "AZZERA";
  };
  if (!ui.snapshot.demo || ui.snapshot.state.recoveryBackup) {
    const recovery = button(
      "Scarica copia prima dell’ultimo ripristino",
      async () => {
        const r = await api("recovery-backup");
        download(r.backup);
      },
      backupActions
    );
    recovery.className = "btn-secondary";
  }
  if (ui.snapshot.capabilities?.consultation) {
    const note = el(
      "p",
      "Ripristino disattivato durante la consultazione. Per aggiornare la copia usa Importazione e backup.",
      backupSection
    );
    note.className = "operations-notice";
    return;
  }
  const restoreArea = el("div", void 0, backupSection);
  restoreArea.className = "operations-restore";
  const label2 = el("label", void 0, restoreArea);
  el("span", "Backup da verificare", label2);
  const file = el("input", void 0, label2);
  file.type = "file";
  file.accept = ".json";
  const report = el("pre", void 0, restoreArea);
  let envelope, plan;
  const restore = button(
    "Ripristina il backup verificato",
    async () => {
      if (!plan || !envelope || !confirm("Ripristinare l’archivio verificato? Una copia dell’archivio attuale verrà conservata."))
        return;
      restore.disabled = true;
      try {
        const before = await api("backup", { revision: ui.snapshot.revision });
        download(before.backup);
        await write("restore", { backup: envelope, token: plan.token });
      } finally {
        restore.disabled = false;
      }
    },
    restoreArea
  );
  restore.className = "btn-danger";
  restore.disabled = true;
  file.onchange = async () => {
    plan = void 0;
    envelope = void 0;
    restore.disabled = true;
    try {
      const f = file.files[0];
      if (!f) return;
      if (f.size > 23 * 1024 * 1024) throw Error("Backup oltre 23 MB");
      envelope = JSON.parse(await f.text());
      plan = await api("restore-preview", { backup: envelope });
      report.textContent = "Creato: " + plan.createdAt + "\n" + Object.entries(plan.counts).map(([k, v]) => (names[k] || k) + ": " + v).join("\n");
      restore.disabled = false;
    } catch (e) {
      report.textContent = e.message;
    }
  };
}
var init_operations = __esm({
  "public/ui/operations.js"() {
    init_state();
    init_core();
    init_finance();
    init_nav();
    init_session();
  }
});

// public/ui/reports.js
async function renderQuality() {
  const view = $("view");
  el(
    "p",
    "Controlli automatici in sola lettura: nessuna correzione, riconciliazione o riapertura delle iscrizioni. “Bloccante” indica un problema tecnico da verificare, non un nuovo blocco applicato da questo pannello.",
    view
  );
  const result = await api("quality");
  if (ui.section !== "quality" || ui.snapshot.actor.ruolo !== "Amministratore") return;
  if (result.comparison) {
    const card = el("article", void 0, view);
    card.className = "mirror-comparison";
    el("h2", "Confronto fonte e copia", card);
    el(
      "p",
      "Confrontiamo gli export archiviati, non i dati live di InfinityMundi. “Non disponibile” indica una fonte assente o non confrontabile.",
      card
    );
    const wrap = el("div", void 0, card);
    wrap.className = "table";
    const table2 = el("table", void 0, wrap), head = el("tr", void 0, el("thead", void 0, table2));
    for (const label2 of ["Dato", "Fonte", "Copia", "Differenza", "Come leggerlo"]) el("th", label2, head);
    const body = el("tbody", void 0, table2);
    for (const row of result.comparison.comparisons) {
      const tr = el("tr", void 0, body);
      for (const value of [
        row.label,
        row.source ?? "Non disponibile",
        row.copied,
        row.difference === null ? "—" : row.difference > 0 ? "+" + row.difference : row.difference,
        row.note
      ])
        el("td", String(value), tr);
      tr.className = row.difference === null ? "comparison-unknown" : row.difference === 0 ? "comparison-match" : "comparison-review";
    }
    const coverage = el("details", void 0, card);
    el("summary", "Confronto degli iscritti per sede e corso", coverage);
    for (const row of result.comparison.courseCoverage) {
      const line = el(
        "p",
        row.nome + " · " + row.sede + " — Fonte: " + row.source + " · Copia: " + row.copied,
        coverage
      );
      line.className = row.source === row.copied ? "comparison-match" : "comparison-review";
    }
    if (!result.comparison.courseCoverage.length)
      el("p", "Il numero di iscritti dichiarato dalla fonte non è disponibile.", coverage);
  }
  const stats = el("div", void 0, view);
  stats.className = "stats";
  for (const [name, value] of [
    ["Segnalazioni", result.total],
    ["Problemi tecnici", result.counts.blocking],
    ["Da verificare", result.counts.review]
  ]) {
    const card = el("article", void 0, stats);
    el("span", name, card);
    el("strong", String(value), card);
  }
  el(
    "p",
    "Controllo del " + result.generatedAt + ". La completezza dei dati originali non è certificata.",
    view
  );
  if (result.truncated)
    el(
      "p",
      "Visualizzazione e CSV limitati a 1000 segnalazioni con priorità ai problemi tecnici; i conteggi includono tutte quelle rilevate.",
      view
    ).className = "notice";
  button(
    "Scarica segnalazioni CSV",
    () => downloadText(qualityCSV(result), "artyou-controlli-archivio.csv", "text/csv;charset=utf-8"),
    $("toolbar")
  );
  const filters = el("div", void 0, view);
  filters.className = "report-filters";
  const searchLabel = el("label", "Cerca problema o ID", filters), search = el("input", void 0, searchLabel);
  search.type = "search";
  const priorityLabel = el("label", "Priorità", filters), priority = el("select", void 0, priorityLabel);
  ["Tutte", "Bloccante", "Da verificare"].forEach((v) => el("option", v, priority));
  const areaLabel = el("label", "Area", filters), area = el("select", void 0, areaLabel);
  el("option", "Tutte", area).value = "";
  for (const kind of [...new Set(result.issues.map((i) => i.kind))].sort()) {
    const o = el("option", names[kind] || kind, area);
    o.value = kind;
  }
  const content = el("div", void 0, view);
  content.setAttribute("aria-live", "polite");
  let page = 0;
  const draw = () => {
    content.replaceChildren();
    const rows = result.issues.filter(
      (i) => (priority.value === "Tutte" || i.severity === priority.value) && (!area.value || i.kind === area.value) && [i.title, i.detail, i.recordId, names[i.kind] || i.kind].join(" ").toLowerCase().includes(search.value.toLowerCase())
    );
    page = Math.min(page, Math.max(0, Math.ceil(rows.length / 50) - 1));
    el(
      "p",
      rows.length + " segnalazioni nei risultati disponibili · Pagina " + (page + 1) + " di " + Math.max(1, Math.ceil(rows.length / 50)),
      content
    );
    for (const i of rows.slice(page * 50, page * 50 + 50)) {
      const card = el("article", void 0, content);
      el("h2", i.title, card);
      el(
        "p",
        i.severity + " · " + (names[i.kind] || i.kind) + (i.recordId ? " · ID: " + i.recordId : ""),
        card
      );
      el("p", i.detail, card);
      if (names[i.kind])
        button(
          "Consulta " + names[i.kind],
          () => {
            ui.section = i.kind;
            render();
            $("status").textContent = i.recordId ? "Record da verificare: " + i.recordId : "Consulta i dati originali di quest’area.";
          },
          card
        );
    }
    if (!rows.length)
      el(
        "p",
        result.total ? "Nessuna segnalazione per questi filtri." : "Nessuna anomalia rilevata dai controlli disponibili; questo non certifica la completezza.",
        content
      );
    const actions = el("div", void 0, content);
    actions.className = "actions";
    const back = button(
      "Pagina precedente",
      () => {
        page--;
        draw();
      },
      actions
    ), next = button(
      "Pagina successiva",
      () => {
        page++;
        draw();
      },
      actions
    );
    back.disabled = page === 0;
    next.disabled = (page + 1) * 50 >= rows.length;
  };
  for (const input of [search, priority, area])
    input.oninput = () => {
      page = 0;
      draw();
    };
  draw();
}
function renderReports() {
  const role2 = ui.snapshot.actor.ruolo, todayDate = (/* @__PURE__ */ new Date()).toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" }), view = el("div", void 0, $("view"));
  view.className = "report-dashboard";
  let request = 0, report;
  const intro = el("div", void 0, view);
  intro.className = "report-intro";
  el("h2", "Report dei corsi", intro);
  el("p", "Scegli il periodo e il corso. Consulta attività, presenze e incassi registrati.", intro);
  const note = el("details", void 0, intro);
  el("summary", "Come leggere questi dati", note);
  el(
    "p",
    "Iscrizioni attive: situazione di oggi. Lezioni, presenze e incassi: periodo selezionato. Movimenti storici importati e quote tessere sono separati; i pagamenti Stripe test sono esclusi dagli incassi. La percentuale di presenza considera solo le registrazioni compilate.",
    note
  );
  const form = el("form", void 0, view);
  form.className = "report-filters";
  const startLabel = el("label", "Dal", form), start = el("input", void 0, startLabel);
  start.type = "date";
  start.required = true;
  start.value = todayDate.slice(0, 7) + "-01";
  const endLabel = el("label", "Al", form), end = el("input", void 0, endLabel);
  end.type = "date";
  end.required = true;
  end.value = todayDate;
  const courseLabel = el("label", "Corso", form), course = el("select", void 0, courseLabel);
  const all = el("option", "Tutti i corsi accessibili", course);
  all.value = "";
  for (const c of ui.snapshot.state.courses) {
    const o = el("option", c.nome + " · " + c.sede, course);
    o.value = c.id;
  }
  el("button", "Aggiorna report", form).type = "submit";
  const exports = el("div", void 0, view);
  exports.className = "report-exports";
  const coursesCSV = button(
    "CSV corsi",
    () => downloadText(reportCSV(report), "artyou-report-corsi.csv", "text/csv;charset=utf-8"),
    exports
  ), studentsCSV = button(
    "CSV allievi",
    () => downloadText(reportCSV(report, "students"), "artyou-report-allievi.csv", "text/csv;charset=utf-8"),
    exports
  );
  coursesCSV.disabled = studentsCSV.disabled = true;
  const content = el("div", void 0, view);
  content.setAttribute("aria-live", "polite");
  const refresh2 = async () => {
    const token = ++request;
    coursesCSV.disabled = studentsCSV.disabled = true;
    content.replaceChildren();
    el("p", "Aggiornamento del report…", content);
    try {
      const result = await api("reports", { inizio: start.value, fine: end.value, corso: course.value });
      if (token !== request || ui.section !== "reports" || ui.snapshot.actor.ruolo !== role2) return;
      report = result;
      content.replaceChildren();
      coursesCSV.disabled = studentsCSV.disabled = false;
      if (report.partial) {
        const warning = el("div", void 0, content);
        warning.className = "report-warning";
        el("strong", "Dati parziali", warning);
        el(
          "p",
          "Iscrizioni e presenze originali non sono ancora complete. Gli zeri indicano i dati presenti nella copia, non certificano assenza di attività o pagamenti su InfinityMundi.",
          warning
        );
      }
      el("p", "Dati fino al " + report.asOf + " · Lezioni future e annullate escluse.", content).className = "report-period";
      const stats = el("div", void 0, content);
      stats.className = "report-summary";
      for (const [name, value, color] of [
        ["Corsi nel filtro", report.totals.courses, "blue"],
        ["Lezioni registrate", report.totals.lessons, "purple"],
        ["Incassi corsi registrati", money(report.totals.received), "green"]
      ]) {
        const card = el("article", void 0, stats);
        card.className = "report-summary-card " + color;
        el("span", name, card);
        el("strong", String(value), card);
      }
      if (report.totals.testReceived)
        el("p", "Pagamenti di collaudo esclusi: " + money(report.totals.testReceived), content).className = "report-period";
      if (!report.courses.length) el("p", "Nessun corso accessibile per questo filtro.", content);
      const legend = el("div", void 0, content);
      legend.className = "report-legend";
      for (const [text2, color] of [
        ["Presenze", "green"],
        ["Assenze", "red"],
        ["Da verificare", "amber"],
        ["Incassi", "blue"]
      ])
        el("span", text2, legend).className = color;
      const grid = el("div", void 0, content);
      grid.className = "report-course-grid";
      for (const c of report.courses) {
        const original = ui.snapshot.state.courses.find((row) => row.id === c.id) || c, category = courseVisualCategory(original), card = el("article", void 0, grid);
        card.className = "report-course " + category.key;
        const header = el("div", void 0, card);
        header.className = "report-course-header";
        el("span", category.label, header).className = "course-type-badge " + category.key;
        el("h3", c.nome, header);
        el("p", c.sede || "Sede non indicata", header).className = "report-course-location";
        el("p", "Docente: " + (c.docente || "Da assegnare"), header).className = "report-teacher";
        const activity = el("div", void 0, card);
        activity.className = "report-activity";
        el("span", "Iscrizioni attive oggi: " + c.currentEnrollments, activity);
        el("span", "Lezioni nel periodo: " + c.lessons, activity);
        const metrics = el("div", void 0, card);
        metrics.className = "report-metrics";
        for (const [label2, value, color] of [
          ["Presenze", c.present, "green"],
          ["Assenze", c.absent, "red"],
          ["Non compilate", c.unmarked, "amber"],
          ["Incassi corsi", money(c.received), "blue"]
        ]) {
          const metric = el("div", void 0, metrics);
          metric.className = color;
          el("span", label2, metric);
          el("strong", String(value), metric);
        }
        const split = el("div", void 0, card);
        split.className = "report-metrics report-payment-split";
        split.dataset.testid = "report-payment-split";
        for (const [label2, value, color] of [
          ["Pagamenti elettronici (Stripe + PayPal)", c.electronicReceived, "blue"],
          ["Pagamenti contanti", c.cashReceived, "green"]
        ]) {
          const metric = el("div", void 0, split);
          metric.className = color;
          el("span", label2, metric);
          el("strong", money(value), metric);
        }
        if (c.otherReceived)
          el(
            "p",
            "Altri metodi (bonifico, carta o non classificati): " + money(c.otherReceived) + ". Non inclusi nei due box: elettronici + contanti non coincidono con gli Incassi corsi.",
            card
          ).className = "report-period report-other-methods";
        if (c.invalidPayments || c.invalidAttendance || c.unknownDates)
          el(
            "p",
            "Da verificare: " + c.invalidPayments + " pagamenti con data/importo invalidi, " + c.invalidAttendance + " presenze nel periodo, " + c.unknownDates + " combinazioni lezione/iscrizione senza data d’iscrizione.",
            card
          ).className = "report-warning";
        if (!c.students.length) {
          el("p", "Nessuna iscrizione registrata nella copia per questo corso.", card).className = "report-empty";
          continue;
        }
        const details = el("details", void 0, card);
        details.className = "report-students";
        el("summary", "Dettaglio allievi (" + c.students.length + ")", details);
        const wrap = el("div", void 0, details);
        wrap.className = "table";
        const table2 = el("table", void 0, wrap);
        el("caption", "Allievi · " + report.inizio + " – " + report.fine, table2);
        const head = el("tr", void 0, el("thead", void 0, table2));
        for (const label2 of [
          "Allievo",
          "Stato attuale",
          "Presenze",
          "Assenze",
          "Non compilate",
          "Presenze %",
          "Incassi corsi"
        ])
          el("th", label2, head).scope = "col";
        const body = el("tbody", void 0, table2);
        for (const s of c.students) {
          const row = el("tr", void 0, body);
          for (const value of [
            s.nome,
            s.sospesa ? "Sospesa" : "Attiva",
            s.present,
            s.absent,
            s.unmarked,
            s.attendancePercent === null ? "Da verificare" : s.attendancePercent + "%",
            money(s.received)
          ])
            el("td", String(value), row);
        }
      }
    } catch (e) {
      if (token !== request || ui.section !== "reports") return;
      content.replaceChildren();
      el("p", e.message, content);
    }
  };
  form.onsubmit = (event) => {
    event.preventDefault();
    refresh2();
  };
  refresh2();
}
function renderCardCheck() {
  $("view").classList.add("card-check-page");
  el(
    "p",
    "Inserisci il numero tessera, l’ID o il testo letto dal QR. Il codice identifica la tessera: la validità viene controllata nell’archivio riservato. La lettura con fotocamera non è ancora integrata.",
    $("view")
  );
  const form = el("form", void 0, $("view")), label2 = el("label", "Numero, ID o contenuto QR", form), input = el("textarea", void 0, label2);
  input.required = true;
  input.maxLength = 500;
  input.rows = 2;
  input.placeholder = "Numero tessera, ID o codice QR";
  input.id = "card-check-query";
  label2.htmlFor = input.id;
  el("button", "Verifica tessera", form).type = "submit";
  const report = el("article", void 0, $("view"));
  report.className = "card-check-result";
  report.hidden = true;
  report.setAttribute("aria-live", "polite");
  form.onsubmit = async (event) => {
    event.preventDefault();
    report.hidden = false;
    report.replaceChildren();
    try {
      const r = await api("card-check", { query: input.value });
      el("h2", r.valida ? "Tessera valida" : "Tessera non valida alla data odierna", report);
      el("p", r.intestatario + " · " + r.numero, report);
      el("p", r.campagna + " · " + r.inizio + " – " + r.fine, report);
      el("p", "Stato: " + r.stato + " · Verifica del " + r.verificataIl, report);
    } catch (e) {
      el("p", e.message, report);
    }
  };
}
var init_reports2 = __esm({
  "public/ui/reports.js"() {
    init_reports();
    init_quality();
    init_state();
    init_core();
    init_courses();
    init_nav();
    init_render();
  }
});

// public/ui/sync.js
function parseMirrorCsv(text2) {
  const rows = [];
  let row = [], cell = "", quoted = false;
  for (let i = 0; i < text2.length; i++) {
    const ch = text2[i];
    if (ch === '"') {
      if (quoted && text2[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = !quoted;
    } else if (ch === "," && !quoted) {
      row.push(cell);
      cell = "";
    } else if ((ch === "\n" || ch === "\r") && !quoted) {
      if (ch === "\r" && text2[i + 1] === "\n") i++;
      row.push(cell);
      cell = "";
      if (row.some((v) => v !== "")) rows.push(row);
      row = [];
    } else cell += ch;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    if (row.some((v) => v !== "")) rows.push(row);
  }
  if (!rows.length) return [];
  const headers = rows.shift().map((v, i) => i === 0 ? v.replace(/^\uFEFF/, "").trim() : v.trim());
  return rows.map((cols) => Object.fromEntries(headers.map((h, i) => [h, String(cols[i] ?? "").trim()])));
}
function openRosterReconciliation(course) {
  const dialog = $("detail");
  dialog.replaceChildren();
  el("h2", "Completa iscritti · " + course.nome, dialog);
  el(
    "p",
    [
      course.docente ? ref("users", course.docente) : course.docenteFonte || "Docente da verificare",
      course.sede,
      course.giorni,
      course.orario
    ].filter(Boolean).join(" · "),
    dialog
  );
  const current = (ui.snapshot.state.enrollments || []).filter(
    (e) => e.corso === course.id && !e.sospesa
  ).length, expected = Number.isInteger(course.postiOccupatiFonte) ? course.postiOccupatiFonte : null;
  if (expected !== null)
    el(
      "p",
      "Attualmente " + current + " iscritti ricostruiti su " + expected + " dichiarati da InfinityMundi.",
      dialog
    ).className = "notice";
  const label2 = el("label", void 0, dialog);
  el("strong", "Nominativi mancanti", label2);
  el(
    "span",
    "Inserisci una persona per riga. Se il nome esiste già, verrà collegato senza duplicarlo.",
    label2
  );
  const area = el("textarea", void 0, label2);
  area.rows = 9;
  area.placeholder = "Mario Rossi\nGiulia Bianchi\n...";
  area.className = "roster-textarea";
  const hint = el(
    "small",
    "I nuovi nominativi restano dati mirror in sola lettura. Email e piano economico restano da verificare finché non arrivano dalla fonte.",
    dialog
  );
  const actions = el("div", void 0, dialog);
  actions.className = "dialog-actions";
  button("Annulla", () => dialog.close(), actions);
  const save = button(
    "Aggiungi al corso",
    async () => {
      const names2 = area.value.split(/\r?\n/).map((v) => v.trim()).filter(Boolean);
      if (!names2.length) {
        hint.textContent = "Inserisci almeno un nominativo.";
        return;
      }
      const r = await api("mirror-roster", { courseId: course.id, names: names2, revision: ui.snapshot.revision });
      dialog.close();
      $("status").textContent = "Aggiunti " + r.result.linked + " iscritti al mirror" + (r.result.duplicates.length ? " · " + r.result.duplicates.length + " già presenti" : "") + ".";
      await load();
      ui.section = "reconcile";
      location.hash = "reconcile";
      render();
    },
    actions
  );
  save.className = "primary";
  dialog.showModal();
}
function renderMirrorReconciliation() {
  const view = $("view"), normText = (v) => String(v || "").trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
  const intro = el("div", void 0, view);
  intro.className = "reconcile-intro";
  el("strong", "Riconciliazione mirror InfinityMundi", intro);
  el(
    "span",
    "Qui compaiono solo i dati che non possono essere assegnati automaticamente. Le scelte modificano esclusivamente il mirror in sola lettura.",
    intro
  );
  const ambiguous = (ui.snapshot.state.ledger || []).filter((r) => r.origin === "InfinityMundi" && !/tesseramento/i.test(String(r.tipo || "")) && !r.corso).map((r) => ({
    row: r,
    candidates: (ui.snapshot.state.courses || []).filter((c) => normText(c.nome) === normText(r.nome))
  })).filter((x) => x.candidates.length > 1);
  const stats = el("div", void 0, view);
  stats.className = "reconcile-stats";
  const incomplete = (ui.snapshot.state.courses || []).map((c) => ({
    course: c,
    actual: (ui.snapshot.state.enrollments || []).filter((e) => e.corso === c.id && !e.sospesa).length,
    expected: Number.isInteger(c.postiOccupatiFonte) ? c.postiOccupatiFonte : null
  })).filter((x) => x.expected !== null && x.actual !== x.expected);
  for (const [label2, value] of [
    ["Movimenti ambigui", ambiguous.length],
    ["Classi non allineate", incomplete.length],
    ["Decisioni registrate", (ui.snapshot.state.mirrorDecisions || []).length]
  ]) {
    const box = el("div", void 0, stats);
    el("strong", String(value), box);
    el("span", label2, box);
  }
  const h = el("h2", "Movimenti da associare", view);
  h.className = "reconcile-heading";
  if (!ambiguous.length)
    el("p", "Nessun movimento economico ambiguo da associare.", view).className = "notice success";
  for (const item of ambiguous) {
    const card = el("article", void 0, view);
    card.className = "reconcile-card";
    const top = el("div", void 0, card);
    top.className = "reconcile-card-top";
    const who = el("div", void 0, top);
    el("strong", item.row.nomeUtente || item.row.emailUtente || "Utente", who);
    el(
      "span",
      [
        item.row.emailUtente,
        item.row.data,
        item.row.importo != null ? money(Math.round(Number(item.row.importo) * 100)) : ""
      ].filter(Boolean).join(" · "),
      who
    );
    const cause = el("span", item.row.nome || "Corso non identificato", top);
    cause.className = "reconcile-cause";
    const choices = el("div", void 0, card);
    choices.className = "reconcile-options";
    let selected = item.candidates[0]?.id || "";
    for (const c of item.candidates) {
      const label2 = el("label", void 0, choices);
      label2.className = "reconcile-option";
      const radio = el("input", void 0, label2);
      radio.type = "radio";
      radio.name = "reconcile-" + item.row.id;
      radio.value = c.id;
      radio.checked = c.id === selected;
      radio.onchange = () => selected = radio.value;
      const body = el("span", void 0, label2);
      el("strong", c.nome, body);
      el(
        "span",
        [
          c.docente ? ref("users", c.docente) : c.docenteFonte || "Docente da verificare",
          c.sede,
          c.giorni,
          c.orario
        ].filter(Boolean).join(" · "),
        body
      );
      if (Number.isInteger(c.postiOccupatiFonte)) {
        const actual = (ui.snapshot.state.enrollments || []).filter(
          (e) => e.corso === c.id && !e.sospesa
        ).length;
        el("small", actual + " / " + c.postiOccupatiFonte + " iscritti ricostruiti", body);
      }
    }
    const assign = button(
      "Assegna classe",
      async () => {
        await api("mirror-reconcile", {
          ledgerId: item.row.id,
          courseId: selected,
          revision: ui.snapshot.revision
        });
        $("status").textContent = "Associazione salvata nel mirror.";
        await load();
        ui.section = "reconcile";
        location.hash = "reconcile";
        render();
      },
      card
    );
    assign.className = "reconcile-assign";
  }
  el("h2", "Classi da completare", view).className = "reconcile-heading";
  if (!incomplete.length)
    el(
      "p",
      "Tutte le classi importate coincidono con i posti occupati dichiarati da InfinityMundi.",
      view
    ).className = "notice success";
  const grid = el("div", void 0, view);
  grid.className = "reconcile-course-grid";
  for (const x of incomplete) {
    const card = el("article", void 0, grid);
    card.className = "reconcile-course-card";
    const title = el("div", void 0, card);
    el("strong", x.course.nome, title);
    el(
      "span",
      [
        x.course.docente ? ref("users", x.course.docente) : x.course.docenteFonte || "Docente da verificare",
        x.course.sede
      ].filter(Boolean).join(" · "),
      title
    );
    const count = el("strong", x.actual + " / " + x.expected, card);
    count.className = x.actual < x.expected ? "reconcile-count missing" : "reconcile-count excess";
    el(
      "small",
      x.actual < x.expected ? "Mancano " + (x.expected - x.actual) + " iscritti" : "Ci sono " + (x.actual - x.expected) + " iscritti in più",
      card
    );
    const actions = el("div", void 0, card);
    actions.className = "reconcile-course-actions";
    const fill = button("Completa iscritti", () => openRosterReconciliation(x.course), actions);
    fill.className = "reconcile-fill";
    const open = button("Apri corso", () => openAdminCourse(x.course), actions);
    open.className = "reconcile-open";
  }
}
function openSyncCourseDetail(course) {
  const dialog = $("detail");
  dialog.replaceChildren();
  const state = ui.snapshot.state, enrollments = (state.enrollments || []).filter((e) => e.corso === course.id && !e.sospesa), users = new Map((state.users || []).map((u) => [u.id, u]));
  const expected = Number.isInteger(course.postiOccupatiFonte) ? course.postiOccupatiFonte : null;
  el("h2", course.nome, dialog);
  el(
    "p",
    [
      course.docente ? ref("users", course.docente) : course.docenteFonte || "Docente da verificare",
      course.sede,
      course.giorni,
      course.orario
    ].filter(Boolean).join(" · "),
    dialog
  );
  const summary = el("div", void 0, dialog);
  summary.className = "sync-detail-summary";
  for (const [label2, value] of [
    ["InfinityMundi", expected === null ? "—" : expected],
    ["Artyou", enrollments.length],
    ["Differenza", expected === null ? "—" : enrollments.length - expected]
  ]) {
    const box = el("div", void 0, summary);
    el("span", label2, box);
    el("strong", String(value), box);
  }
  el("h3", "Iscritti già ricostruiti", dialog);
  const list = el("div", void 0, dialog);
  list.className = "sync-roster-list";
  for (const e of enrollments.sort(
    (a, b) => (users.get(a.utente)?.nome || "").localeCompare(users.get(b.utente)?.nome || "")
  )) {
    const u = users.get(e.utente), row = el("div", void 0, list);
    el("strong", u?.nome || e.utente, row);
    el(
      "span",
      [u?.email || "Email da verificare", e.piano || "Piano da verificare", e.fonte || ""].filter(Boolean).join(" · "),
      row
    );
  }
  if (!enrollments.length) el("p", "Nessun iscritto ricostruito.", list);
  const compatible = (state.ledger || []).filter(
    (r) => r.origin === "InfinityMundi" && !/tesseramento/i.test(String(r.tipo || "")) && !r.corso && String(r.nome || "").trim().toLowerCase() === String(course.nome || "").trim().toLowerCase()
  );
  el("h3", "Movimenti non assegnati compatibili", dialog);
  const moves = el("div", void 0, dialog);
  moves.className = "sync-compatible-list";
  if (!compatible.length) el("p", "Nessun movimento non assegnato con lo stesso nome corso.", moves);
  for (const m of compatible) {
    const row = el("div", void 0, moves);
    const info = el("div", void 0, row);
    el("strong", m.nomeUtente || m.emailUtente || "Utente", info);
    el(
      "span",
      [
        m.emailUtente,
        m.data,
        m.importo != null ? Number(m.importo).toLocaleString("it-IT", { style: "currency", currency: "EUR" }) : ""
      ].filter(Boolean).join(" · "),
      info
    );
    button(
      "Assegna a questa classe",
      async () => {
        await api("mirror-reconcile", {
          ledgerId: m.id,
          courseId: course.id,
          revision: ui.snapshot.revision
        });
        dialog.close();
        $("status").textContent = "Movimento assegnato alla classe.";
        await load();
        ui.section = "sync";
        location.hash = "sync";
        render();
      },
      row
    );
  }
  const actions = el("div", void 0, dialog);
  actions.className = "dialog-actions";
  if (expected !== null && enrollments.length < expected)
    button(
      "Completa classe",
      () => {
        dialog.close();
        openRosterReconciliation(course);
      },
      actions
    );
  button(
    "Apri corso",
    () => {
      dialog.close();
      openAdminCourse(course);
    },
    actions
  );
  button("Chiudi", () => dialog.close(), actions);
  dialog.showModal();
}
function renderSyncDashboard() {
  const view = $("view"), state = ui.snapshot.state, runs = Array.isArray(state.syncRuns) ? state.syncRuns : [], meta = state.importMetadata || {};
  const courses = (state.courses || []).filter(
    (c) => String(c.fonte || "").includes("InfinityMundi") || c.sourceId
  );
  const activeEnrollments = state.enrollments || [];
  const rows = courses.map((c) => {
    const actual = activeEnrollments.filter((e) => e.corso === c.id && !e.sospesa).length, expected = Number.isInteger(c.postiOccupatiFonte) ? c.postiOccupatiFonte : null, diff = expected === null ? null : actual - expected;
    return { c, actual, expected, diff, aligned: expected !== null && diff === 0 };
  });
  const ambiguousRows = (state.ledger || []).filter(
    (r) => r.origin === "InfinityMundi" && !/tesseramento/i.test(String(r.tipo || "")) && !r.corso
  ), ambiguous = ambiguousRows.length;
  const head = el("section", void 0, view);
  head.className = "sync-hero";
  const title = el("div", void 0, head);
  el("span", "Mirror controllato", title).className = "sync-kicker";
  el("h2", "InfinityMundi ↔ Artyou", title);
  el(
    "p",
    "Il gestionale Artyou e InfinityMundi lavorano in parallelo. InfinityMundi non viene mai modificato: la copia importata serve solo a verificare che il gestionale funzioni correttamente.",
    title
  );
  const badge2 = el(
    "span",
    rows.length && rows.every((r) => r.aligned) && ambiguous === 0 ? "Allineato" : "Da verificare",
    head
  );
  badge2.className = "sync-overall " + (rows.length && rows.every((r) => r.aligned) && ambiguous === 0 ? "ok" : "review");
  const coverage = el("div", void 0, view);
  coverage.className = "sync-coverage-grid";
  for (const [label2, status, note, tone] of [
    ["Amministratore", "Verificabile", "Corsi, utenti, finanze, riconciliazione e sincronizzazione", "ok"],
    ["Docente", "Verificabile", "Corsi assegnati, iscritti, calendario e presenze", "ok"],
    [
      "Studente",
      "Scenario completo",
      "Corso, iscrizione, tessera, pagamento e calendario disponibili in test isolato",
      "ok"
    ],
    [
      "InfinityMundi studente attivo",
      "Da verificare",
      "Serve ancora un account reale con iscrizione e tessera attive per il confronto 1:1",
      "review"
    ]
  ]) {
    const card = el("article", void 0, coverage);
    card.className = "sync-coverage-card " + tone;
    const top = el("div", void 0, card);
    el("strong", label2, top);
    el("span", status, top);
    el("p", note, card);
  }
  const stripeLedger = (state.ledger || []).filter(
    (r) => r.origin === "InfinityMundi" || String(r.fonte || "").includes("InfinityMundi") || String(r.id || "").startsWith("export-finanze-")
  );
  const stripeLinked = stripeLedger.filter((r) => r.stripeId).length;
  const stripeMethod = stripeLedger.filter((r) => String(r.metodo || "").toLowerCase() === "stripe").length;
  const stripeMissingId = stripeLedger.filter(
    (r) => String(r.metodo || "").toLowerCase() === "stripe" && !r.stripeId
  );
  const stripeIdOtherMethod = stripeLedger.filter(
    (r) => r.stripeId && String(r.metodo || "").toLowerCase() !== "stripe"
  );
  const stripeCoverage = el("section", void 0, view);
  stripeCoverage.className = "stripe-crossing-summary";
  const stripeTitle = el("div", void 0, stripeCoverage);
  el("span", "Cross-check pagamenti", stripeTitle).className = "sync-kicker";
  el("h3", "InfinityMundi ↔ Stripe", stripeTitle);
  el(
    "p",
    "Gli ID Payment Intent importati permettono una verifica diretta dell’incasso senza creare o modificare pagamenti.",
    stripeTitle
  );
  const stripeStats = el("div", void 0, stripeCoverage);
  stripeStats.className = "stripe-crossing-stats";
  for (const [label2, value, tone, note] of [
    [
      "Movimenti InfinityMundi",
      stripeLedger.length,
      "neutral",
      "Righe economiche disponibili per il confronto"
    ],
    ["Con ID Stripe", stripeLinked, "green", "Associabili direttamente a un Payment Intent"],
    [
      "Metodo Stripe senza ID",
      stripeMissingId.length,
      "orange",
      "Richiedono confronto per email, data e importo"
    ],
    [
      "ID Stripe / metodo diverso",
      stripeIdOtherMethod.length,
      "red",
      "Possibile discordanza del metodo da verificare"
    ]
  ]) {
    const card = el("article", void 0, stripeStats);
    card.className = "stripe-crossing-stat " + tone;
    el("strong", String(value), card);
    el("span", label2, card);
    el("small", note, card);
  }
  const stripeNote = el(
    "p",
    "La presenza dell’ID Stripe indica un collegamento forte ma non equivale da sola alla conferma dell’incasso. La conferma live verifica stato, importo e valuta sul Payment Intent originale.",
    stripeCoverage
  );
  stripeNote.className = "stripe-crossing-note";
  const stats = el("div", void 0, view);
  stats.className = "sync-stats";
  const aligned = rows.filter((r) => r.aligned).length;
  for (const [label2, value, tone] of [
    ["Corsi mirror", courses.length, "blue"],
    ["Classi allineate", aligned, "green"],
    ["Classi da verificare", rows.filter((r) => !r.aligned).length, "orange"],
    ["Movimenti ambigui", ambiguous, "red"],
    ["Decisioni memorizzate", (state.mirrorDecisions || []).length, "purple"]
  ]) {
    const card = el("article", void 0, stats);
    card.className = "sync-stat " + tone;
    el("strong", String(value), card);
    el("span", label2, card);
  }
  const summary = el("article", void 0, view);
  summary.className = "sync-summary";
  const summaryHead = el("div", void 0, summary);
  el("h3", "Stato della copia", summaryHead);
  el(
    "span",
    meta.ultimoAggiornamento ? "Ultimo aggiornamento " + new Date(meta.ultimoAggiornamento).toLocaleString("it-IT") : "Nessuna sincronizzazione registrata",
    summaryHead
  );
  const bar = el("div", void 0, summary);
  bar.className = "sync-progress";
  const fill = el("span", void 0, bar);
  fill.style.width = (rows.length ? Math.round(aligned / rows.length * 100) : 0) + "%";
  el(
    "p",
    (rows.length ? Math.round(aligned / rows.length * 100) : 0) + "% delle classi coincide con i posti occupati dichiarati dalla fonte.",
    summary
  );
  const actions = el("div", void 0, summary);
  actions.className = "sync-actions";
  button("Importa nuovi export", () => goTo("data"), actions);
  button("Risolvi anomalie", () => goTo("reconcile"), actions);
  button("Controlli archivio", () => goTo("quality"), actions);
  el("h2", "Allineamento per corso", view).className = "sync-section-title";
  const controls = el("div", void 0, view);
  controls.className = "sync-controls";
  const onlyLabel = el("label", void 0, controls);
  const only = el("input", void 0, onlyLabel);
  only.type = "checkbox";
  only.checked = true;
  el("span", "Solo discrepanti", onlyLabel);
  const sortLabel = el("label", void 0, controls);
  el("span", "Ordina", sortLabel);
  const sort = el("select", void 0, sortLabel);
  for (const [v, l] of [
    ["gap", "Differenza maggiore"],
    ["name", "Nome corso"],
    ["teacher", "Docente"]
  ]) {
    const o = el("option", l, sort);
    o.value = v;
  }
  const search = el("input", void 0, controls);
  search.type = "search";
  search.placeholder = "Cerca corso, docente o sede";
  search.setAttribute("aria-label", "Cerca nella sincronizzazione");
  const resultCount = el("span", void 0, controls);
  resultCount.className = "sync-result-count";
  const wrap = el("div", void 0, view);
  wrap.className = "table sync-course-table";
  const t = el("table", void 0, wrap), thead = el("thead", void 0, t), hr = el("tr", void 0, thead);
  for (const h of [
    "Corso",
    "Fonte ID",
    "Docente / sede",
    "InfinityMundi",
    "Artyou",
    "Scarto",
    "Stato",
    "Azioni"
  ])
    el("th", h, hr);
  const body = el("tbody", void 0, t);
  const draw = () => {
    body.replaceChildren();
    let data = rows.filter((r) => !only.checked || !r.aligned).filter(
      (r) => [r.c.nome, r.c.sede, r.c.docente ? ref("users", r.c.docente) : r.c.docenteFonte].join(" ").toLowerCase().includes(search.value.toLowerCase())
    );
    if (sort.value === "gap")
      data.sort(
        (a, b) => Math.abs(b.diff ?? -999) - Math.abs(a.diff ?? -999) || a.c.nome.localeCompare(b.c.nome)
      );
    else if (sort.value === "teacher")
      data.sort(
        (a, b) => (a.c.docente ? ref("users", a.c.docente) : a.c.docenteFonte || "").localeCompare(
          b.c.docente ? ref("users", b.c.docente) : b.c.docenteFonte || ""
        )
      );
    else data.sort((a, b) => a.c.nome.localeCompare(b.c.nome));
    resultCount.textContent = data.length + " corsi";
    for (const r of data) {
      const tr = el("tr", void 0, body);
      tr.className = r.aligned ? "sync-row-ok" : "sync-row-review";
      const name = el("td", void 0, tr);
      el("strong", r.c.nome, name);
      if (!r.aligned && r.expected !== null) {
        const small = el(
          "small",
          r.diff < 0 ? "Mancano " + Math.abs(r.diff) + " iscritti" : "Ci sono " + r.diff + " iscritti in più",
          name
        );
        small.className = "sync-gap-note";
      }
      el("td", r.c.sourceId || "—", tr);
      el(
        "td",
        [r.c.docente ? ref("users", r.c.docente) : r.c.docenteFonte || "Docente da verificare", r.c.sede].filter(Boolean).join(" · "),
        tr
      );
      el("td", r.expected === null ? "—" : String(r.expected), tr);
      el("td", String(r.actual), tr);
      const gap = el("td", r.diff === null ? "—" : (r.diff > 0 ? "+" : "") + r.diff, tr);
      gap.className = r.diff === 0 ? "sync-gap-zero" : "sync-gap-value";
      const status = el("td", void 0, tr);
      const pill = el(
        "span",
        r.expected === null ? "Fonte incompleta" : r.aligned ? "Allineato" : r.diff < 0 ? "Mancano " + Math.abs(r.diff) : "+" + r.diff + " in più",
        status
      );
      pill.className = "sync-pill " + (r.aligned ? "ok" : "review");
      const act = el("td", void 0, tr);
      act.className = "sync-table-actions";
      button("Dettagli", () => openSyncCourseDetail(r.c), act);
      if (!r.aligned && r.expected !== null && r.diff < 0)
        button("Completa classe", () => openRosterReconciliation(r.c), act);
    }
    if (!data.length) {
      const tr = el("tr", void 0, body), td = el("td", only.checked ? "Nessuna discrepanza con questi filtri." : "Nessun corso trovato.", tr);
      td.colSpan = 8;
      td.className = "sync-empty";
    }
  };
  for (const input of [only, sort, search]) input.oninput = draw;
  draw();
  if (ambiguousRows.length) {
    el("h2", "Movimenti economici ancora senza classe", view).className = "sync-section-title";
    const amb = el("div", void 0, view);
    amb.className = "sync-ambiguous-grid";
    for (const m of ambiguousRows.slice(0, 20)) {
      const card = el("article", void 0, amb);
      const txt = el("div", void 0, card);
      el("strong", m.nomeUtente || m.emailUtente || "Utente", txt);
      el(
        "span",
        [
          m.nome,
          m.data,
          m.importo != null ? Number(m.importo).toLocaleString("it-IT", { style: "currency", currency: "EUR" }) : ""
        ].filter(Boolean).join(" · "),
        txt
      );
      button("Riconcilia", () => goTo("reconcile"), card);
    }
    if (ambiguousRows.length > 20)
      el(
        "p",
        "Altri " + (ambiguousRows.length - 20) + " movimenti disponibili nella schermata Da riconciliare.",
        view
      ).className = "notice";
  }
  el("h2", "Storico sincronizzazioni", view).className = "sync-section-title";
  if (!runs.length) el("p", "Lo storico inizierà dal prossimo import applicato.", view).className = "notice";
  const history2 = el("div", void 0, view);
  history2.className = "sync-history";
  for (const run of runs.slice(0, 12)) {
    const card = el("article", void 0, history2);
    card.className = "sync-run";
    const top = el("div", void 0, card);
    el("strong", new Date(run.createdAt).toLocaleString("it-IT"), top);
    el("span", run.issues ? run.issues + " anomalie" : "Nessuna anomalia", top);
    const deltas = el("div", void 0, card);
    deltas.className = "sync-run-deltas";
    for (const [label2, key2] of [
      ["Corsi", "courses"],
      ["Iscrizioni", "enrollments"],
      ["Pagamenti", "payments"],
      ["Movimenti", "ledger"],
      ["Ambigui", "ambiguous"]
    ]) {
      const d = Number(run.delta?.[key2] || 0), item = el("span", (d > 0 ? "+" : "") + d + " " + label2, deltas);
      item.className = d === 0 ? "neutral" : d > 0 ? "up" : "down";
    }
    if (run.reconciliationsReused)
      el(
        "small",
        "Riusate automaticamente " + run.reconciliationsReused + " riconciliazioni già approvate.",
        card
      );
  }
}
function renderMirrorImport() {
  const view = $("view");
  if (ui.snapshot.capabilities?.legacyMirrorEnabled !== true) {
    const notice = el("section", void 0, view);
    notice.className = "operations-empty";
    el("h2", "Importazione InfinityMundi disattivata", notice);
    el(
      "p",
      "Il Gestionale Artyou non dipende più da InfinityMundi. L'importazione storica è stata chiusa; per il lavoro quotidiano usa anagrafiche, corsi e movimenti nativi di Artyou.",
      notice
    );
    return;
  }
  const card = el("article", void 0, view);
  card.className = "mirror-import-card";
  el("h2", "Specchio InfinityMundi", card);
  el(
    "p",
    "Importa utenti, corsi e movimenti economici come dati di sola lettura. Controlla l’anteprima prima di salvare. Le autorizzazioni esistenti vengono conservate.",
    card
  );
  const grid = el("div", void 0, card);
  grid.className = "mirror-import-grid";
  const usersBox = el("label", void 0, grid);
  el("strong", "CSV Utenti", usersBox);
  el("span", "Aggiorna anagrafiche e aggiunge utenti senza duplicare i collegamenti.", usersBox);
  const usersInput = el("input", void 0, usersBox);
  usersInput.type = "file";
  usersInput.accept = ".csv,text/csv";
  usersInput.setAttribute("aria-label", "CSV Utenti");
  if (ui.snapshot.capabilities?.registryEdit !== true) {
    usersInput.disabled = true;
    el("span", "Riservato agli amministratori autorizzati a modificare le anagrafiche.", usersBox);
  }
  const courseBox = el("label", void 0, grid);
  el("strong", "CSV Corsi", courseBox);
  el("span", "Esporta l’elenco corsi da InfinityMundi.", courseBox);
  const coursesInput = el("input", void 0, courseBox);
  coursesInput.type = "file";
  coursesInput.accept = ".csv,text/csv";
  const financeBox = el("label", void 0, grid);
  el("strong", "CSV Finanze", financeBox);
  el("span", "Esporta movimenti, pagamenti e tesseramenti.", financeBox);
  const financeInput = el("input", void 0, financeBox);
  financeInput.type = "file";
  financeInput.accept = ".csv,text/csv";
  const result = el("div", void 0, card);
  result.className = "mirror-import-result";
  let prepared = null;
  const readFiles = async () => {
    for (const input of [usersInput, coursesInput, financeInput])
      if (input.files[0]?.size > 10 * 1024 * 1024) throw Error("CSV oltre 10 MB");
    const users = usersInput.files[0] ? parseMirrorCsv(await usersInput.files[0].text()) : [], courses = coursesInput.files[0] ? parseMirrorCsv(await coursesInput.files[0].text()) : [], finance = financeInput.files[0] ? parseMirrorCsv(await financeInput.files[0].text()) : [];
    return { users, usersFilename: usersInput.files[0]?.name, courses, finance, financeFilename: financeInput.files[0]?.name };
  };
  const preview = el("button", "Analizza importazione", card);
  preview.type = "button";
  preview.onclick = async () => {
    preview.disabled = true;
    try {
      prepared = await readFiles();
      const r = await api("mirror-import", { ...prepared, preview: true });
      result.replaceChildren();
      const stats = el("div", void 0, result);
      stats.className = "mirror-import-stats";
      for (const [label2, value] of [
        ["Corsi nuovi", r.stats.coursesCreated],
        ["Corsi aggiornati", r.stats.coursesUpdated],
        ["Nuovi utenti", r.stats.usersCreated],
        ["Utenti aggiornati", r.stats.usersUpdated || 0],
        ["Utenti invariati", r.stats.usersUnchanged || 0],
        ["Utenti esclusi", r.stats.usersExcluded || 0],
        ["Iscrizioni ricostruite", r.stats.enrollmentsCreated],
        ["Pagamenti collegati", r.stats.paymentsImported],
        ["Movimenti importati", r.stats.ledgerImported],
        ["Pagamenti ambigui", r.stats.ambiguousCoursePayments]
      ]) {
        const box = el("div", void 0, stats);
        el("strong", String(value), box);
        el("span", label2, box);
      }
      const delta = el("div", void 0, result);
      delta.className = "mirror-import-delta";
      for (const [label2, key2] of [
        ["Corsi", "courses"],
        ["Iscrizioni", "enrollments"],
        ["Pagamenti", "payments"],
        ["Movimenti", "ledger"],
        ["Ambigui", "ambiguous"]
      ]) {
        const d = Number(r.delta?.[key2] || 0), box = el("span", (d > 0 ? "+" : "") + d + " " + label2, delta);
        box.className = d === 0 ? "neutral" : d > 0 ? "up" : "down";
      }
      if (r.stats.reconciliationsReused)
        el(
          "p",
          "Saranno riutilizzate automaticamente " + r.stats.reconciliationsReused + " riconciliazioni già approvate.",
          result
        ).className = "notice success";
      if (r.issueCount) {
        el("h3", "Da riconciliare: " + r.issueCount, result);
        const list = el("ul", void 0, result);
        r.issues.slice(0, 20).forEach((x) => el("li", x, list));
      }
      apply.hidden = false;
      apply.disabled = false;
    } catch (e) {
      result.textContent = e.message;
      prepared = null;
    } finally {
      preview.disabled = false;
    }
  };
  const apply = el("button", "Importa specchio InfinityMundi", card);
  apply.type = "button";
  apply.hidden = true;
  apply.disabled = true;
  apply.onclick = async () => {
    if (!prepared) return;
    apply.disabled = true;
    try {
      const r = await api("mirror-import", { ...prepared, preview: false, revision: ui.snapshot.revision });
      $("status").textContent = "Specchio aggiornato: " + (r.stats.usersUpdated || 0) + " utenti aggiornati, " + r.stats.usersCreated + " nuovi utenti, " + r.stats.enrollmentsCreated + " iscrizioni ricostruite, " + r.issueCount + " elementi da riconciliare.";
      await load();
    } catch (e) {
      $("status").textContent = e.message;
      apply.disabled = false;
    }
  };
  for (const input of [usersInput, coursesInput, financeInput])
    input.onchange = () => {
      prepared = null;
      apply.hidden = true;
      apply.disabled = true;
      result.replaceChildren();
    };
}
var init_sync = __esm({
  "public/ui/sync.js"() {
    init_state();
    init_core();
    init_courses();
    init_nav();
    init_render();
    init_session();
  }
});

// public/ui/outgoings.js
function typeOf(row) {
  if (row.kind === "refunds") return byId("refund");
  if (row.kind === "transfers") return byId("transfer");
  if (row.categoria === "Costo sale" || row.categoria === "Affitto sale") return byId("rooms");
  const fixed = TYPES.find((t) => t.categoria && t.categoria === row.categoria);
  if (fixed) return fixed;
  return row.tipo === "Per Corso" ? byId("course") : byId("general");
}
function renderOutgoings() {
  const root = el("div", void 0, $("view"));
  root.className = "finance-page outgoings-page";
  const top = el("div", void 0, root);
  top.className = "finance-heading";
  financeIcon("expense", top);
  const title = el("div", void 0, top);
  el("h2", "Uscite", title);
  el("p", "Registra spese, compensi e rimborsi. Entrano subito nel bilancio di Finanze.", title);
  const consultation = Boolean(ui.snapshot.capabilities?.consultation);
  const actions = el("div", void 0, root);
  actions.className = "outgoing-actions";
  for (const type of TYPES) {
    const card = button("", () => outgoingEditor(type), actions);
    card.className = "outgoing-action outgoing-" + type.id;
    card.disabled = consultation;
    financeIcon(type.icon, card);
    const text2 = el("span", void 0, card);
    el("strong", type.title, text2);
    el("small", type.hint, text2);
  }
  if (consultation)
    el("p", "Modalità consultazione: la registrazione delle uscite è disattivata.", root).className = "finance-warning";
  const filters = el("div", void 0, root);
  filters.className = "finance-toolbar";
  const from = formInput(filters, "Dal", "date", ui.outgoingsFrom), to = formInput(filters, "Al", "date", ui.outgoingsTo);
  from.required = to.required = false;
  button(
    "Applica periodo",
    () => {
      ui.outgoingsFrom = from.value;
      ui.outgoingsTo = to.value;
      render();
    },
    filters
  );
  button(
    "Azzera periodo",
    () => {
      ui.outgoingsFrom = "";
      ui.outgoingsTo = "";
      render();
    },
    filters
  ).className = "finance-reset outgoing-secondary";
  const report = outgoingsReport(ui.snapshot.state, { from: ui.outgoingsFrom, to: ui.outgoingsTo });
  const stats = el("div", void 0, root);
  stats.className = "finance-stats outgoings-stats";
  financeStat(stats, "Totale uscite", money(report.total), "red", "expense");
  financeStat(stats, "Costo sale", money(report.rooms), "blue", "calendar");
  financeStat(stats, "Materiali", money(report.materials), "purple", "card");
  financeStat(stats, "Materiali spettacolo", money(report.show), "purple", "course");
  financeStat(stats, "Magliette", money(report.shirts), "blue", "user");
  financeStat(stats, "Assicurazioni", money(report.insurance), "blue", "balance");
  financeStat(stats, "Altre spese", money(report.otherGeneral + report.otherCourses), "blue", "balance");
  financeStat(stats, "Compensi e rimborsi", money(report.teachers), "green", "user");
  const panel = el("section", void 0, root);
  panel.className = "finance-panel green";
  const head = el("div", void 0, panel);
  head.className = "finance-panel-heading";
  financeIcon("card", head);
  el("h3", "Uscite registrate", head);
  if (report.cancelled)
    el(
      "p",
      report.cancelled + " uscite annullate restano visibili ma non entrano nei totali.",
      panel
    ).className = "finance-caption";
  if (!report.rows.length) {
    el("p", "Nessuna uscita nel periodo. Usa i pulsanti qui sopra per registrarne una.", panel).className = "finance-caption";
    return;
  }
  const wrap = el("div", void 0, panel);
  wrap.className = "table finance-ledger-wrap";
  const t = el("table", void 0, wrap);
  t.className = "finance-ledger outgoings-table";
  const titles = ["Data", "Tipo", "Descrizione", "Corso / docente", "Metodo", "Importo", "Azioni"];
  const h = el("tr", void 0, t);
  for (const x of titles) el("th", x, h);
  for (const r of report.rows) {
    const tr = el("tr", void 0, t);
    if (!r.active) tr.className = "outgoing-cancelled";
    const cells = titles.map((x) => {
      const td = el("td", void 0, tr);
      td.dataset.label = x;
      return td;
    });
    cells[0].textContent = r.data;
    const badge2 = el("span", typeOf(r).categoria ? typeOf(r).title : r.tipo, cells[1]);
    badge2.className = "finance-badge course";
    if (!r.active) el("span", "Annullata", cells[1]).className = "finance-badge outgoing-void";
    el("span", r.nome || r.note || "—", cells[2]);
    if (r.sala) el("small", "Sala: " + r.sala, cells[2]).className = "outgoing-sub";
    if (r.categoria && typeOf(r).categoria !== r.categoria)
      el("small", r.categoria, cells[2]).className = "outgoing-sub";
    if (!r.active && r.motivoAnnullamento)
      el("small", "Motivo: " + r.motivoAnnullamento, cells[2]).className = "outgoing-sub";
    const who = [];
    if (r.kind !== "expenses" && r.docente) who.push(ref("users", r.docente));
    for (const id of r.corsi || (r.corso ? [r.corso] : [])) who.push(ref("courses", id));
    cells[3].textContent = who.join(" · ") || "Generale";
    cells[4].textContent = r.metodo || "—";
    cells[5].textContent = money(r.amount);
    cells[5].className = "finance-money red-text";
    if (r.active && !consultation) {
      button("Modifica", () => outgoingEditor(typeOf(r), r), cells[6]).className = "finance-detail-button";
      button("Annulla", () => cancelOutgoing(r), cells[6]).className = "finance-detail-button outgoing-void-button";
    }
  }
}
function openOutgoingDialog() {
  const dialog = $("detail");
  dialog.classList.add("outgoing-dialog");
  dialog.addEventListener("close", () => dialog.classList.remove("outgoing-dialog"), { once: true });
  if (!dialog.open) dialog.showModal();
}
function formActions(form, cancelLabel, submitLabel) {
  const row = el("div", void 0, form);
  row.className = "outgoing-form-actions wide";
  const cancel = el("button", cancelLabel, row);
  cancel.type = "button";
  cancel.className = "outgoing-cancel";
  cancel.onclick = () => $("detail").close();
  const submit = el("button", submitLabel, row);
  submit.type = "submit";
  submit.className = "outgoing-submit";
  return submit;
}
function outgoingEditor(type, existing) {
  $("detail-title").textContent = (existing ? "Modifica · " : "Registra · ") + type.title;
  $("detail-body").replaceChildren();
  el("p", type.hint, $("detail-body")).className = "finance-caption";
  const form = el("form", void 0, $("detail-body"));
  form.className = "outgoing-form";
  const date = formInput(form, "Data", "date", existing?.data || today2()), amount = formInput(form, "Importo (€)", "number", existing?.importo ?? ""), name = formInput(form, "Descrizione", "text", existing?.nome || "");
  amount.min = "0.01";
  amount.step = "0.01";
  wide(name);
  name.maxLength = 200;
  name.placeholder = type.id === "rooms" ? "Es. sala prove – 4 lezioni di ottobre" : type.id === "materials" ? "Es. costumi per lo spettacolo di fine anno" : type.kind === "expenses" ? "Es. bolletta luce ottobre" : "Es. lezioni di ottobre";
  let category, courseBoxes, teacher, course, room;
  if (type.id === "rooms") {
    room = formInput(form, "Sala o sede", "text", existing?.sala || "");
    room.required = false;
    room.maxLength = 120;
    wide(room);
    room.placeholder = "Es. San Giovanni, Via La Spezia 83";
  }
  if (type.kind === "expenses" && !type.categoria) {
    category = el("select", void 0, el("label", "Categoria", form));
    for (const c of CATEGORIES2) el("option", c, category);
    if (existing?.categoria) category.value = existing.categoria;
  }
  const courses = ui.snapshot.state.courses.filter((c) => !c.cestinato);
  if (type.id === "course" || type.optionalCourses) {
    const box = el("fieldset", void 0, form);
    box.className = "outgoing-courses wide";
    el("legend", type.optionalCourses || "Corsi a cui attribuire la spesa", box);
    if (type.optionalCourses)
      el("p", "Se ne scegli più di uno, l'importo viene diviso in parti uguali.", box).className = "finance-caption";
    const chosen = new Set(existing?.corsi || []);
    courseBoxes = courses.map((c) => {
      const label2 = el("label", void 0, box), input = el("input", void 0, label2);
      input.type = "checkbox";
      input.value = c.id;
      input.checked = chosen.has(c.id);
      label2.append(c.nome + (c.sede ? " · " + c.sede : ""));
      return input;
    });
  }
  if (type.kind !== "expenses") {
    teacher = el("select", void 0, el("label", "Docente", form));
    teacher.required = true;
    el("option", "Scegli il docente", teacher).value = "";
    for (const u of ui.snapshot.state.users.filter((u2) => rolesFor(u2).includes("Docente")))
      el("option", u.nome, teacher).value = u.id;
    if (existing?.docente) teacher.value = existing.docente;
    course = el("select", void 0, el("label", "Corso (facoltativo)", form));
    el("option", "Nessun corso specifico", course).value = "";
    for (const c of courses.filter((c2) => !teacher.value || c2.docente === teacher.value))
      el("option", c.nome + (c.sede ? " · " + c.sede : ""), course).value = c.id;
    if (existing?.corso) course.value = existing.corso;
    teacher.onchange = () => {
      course.replaceChildren();
      el("option", "Nessun corso specifico", course).value = "";
      for (const c of courses.filter((c2) => c2.docente === teacher.value))
        el("option", c.nome + (c.sede ? " · " + c.sede : ""), course).value = c.id;
    };
  }
  const method = el("select", void 0, el("label", "Metodo di pagamento", form));
  for (const m of METHODS) el("option", m, method);
  if (existing?.metodo) method.value = existing.metodo;
  const note = el("textarea", void 0, el("label", "Note (facoltative)", form));
  note.value = existing?.note || "";
  note.maxLength = 1e3;
  note.rows = 2;
  wide(note);
  const error = el("p", void 0, form);
  error.setAttribute("role", "alert");
  error.className = "outgoing-error wide";
  const save = formActions(form, "Annulla", existing ? "Salva modifiche" : "Registra uscita");
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const value = Number(amount.value);
    if (!Number.isFinite(value) || value <= 0)
      return error.textContent = "Inserisci un importo maggiore di zero.";
    if (!name.value.trim()) return error.textContent = "Scrivi una breve descrizione.";
    const record = {
      ...existing ? stripView(existing) : {},
      data: date.value,
      importo: value,
      nome: name.value.trim(),
      metodo: method.value,
      note: note.value.trim(),
      registratoDa: existing?.registratoDa || ui.snapshot.actor.id
    };
    if (type.kind === "expenses") {
      record.categoria = type.categoria || category.value;
      const chosen = courseBoxes ? courseBoxes.filter((b) => b.checked).map((b) => b.value) : [];
      if (type.id === "course" && !chosen.length) return error.textContent = "Scegli almeno un corso.";
      record.tipo = chosen.length ? "Per Corso" : "Generale";
      if (chosen.length) record.corsi = chosen;
      else delete record.corsi;
      if (room) record.sala = room.value.trim();
    } else {
      if (!teacher.value) return error.textContent = "Scegli il docente.";
      record.docente = teacher.value;
      record.corso = course.value || "";
      if (type.kind === "transfers") record.direzione = "Associazione → Docente";
    }
    save.disabled = true;
    error.textContent = "";
    try {
      await write("records/" + type.kind, { record });
      $("detail").close();
    } catch (err) {
      error.textContent = err.message;
      save.disabled = false;
    }
  };
  openOutgoingDialog();
  amount.focus();
}
function stripView(r) {
  const { kind, tipo, amount, active, ...rest } = r;
  if (kind === "expenses") rest.tipo = tipo === "Spesa di corso" ? "Per Corso" : "Generale";
  return rest;
}
function cancelOutgoing(row) {
  $("detail-title").textContent = "Annulla uscita";
  $("detail-body").replaceChildren();
  el(
    "p",
    row.data + " · " + row.tipo + " · " + (row.nome || "") + " · " + money(row.amount),
    $("detail-body")
  ).className = "finance-caption";
  el(
    "p",
    "L'uscita resta nel registro come annullata e non entra più nei totali. Usalo per registrazioni sbagliate o doppie.",
    $("detail-body")
  );
  const form = el("form", void 0, $("detail-body"));
  form.className = "outgoing-form";
  const reason = el("textarea", void 0, el("label", "Motivo dell'annullamento", form));
  reason.rows = 2;
  wide(reason);
  reason.required = true;
  reason.minLength = 4;
  reason.maxLength = 500;
  const error = el("p", void 0, form);
  error.setAttribute("role", "alert");
  error.className = "outgoing-error wide";
  const confirm2 = formActions(form, "Indietro", "Annulla uscita");
  confirm2.classList.add("danger");
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    confirm2.disabled = true;
    try {
      await write("records/" + row.kind, {
        record: {
          ...stripView(row),
          annullata: true,
          motivoAnnullamento: reason.value.trim(),
          dataAnnullamento: today2(),
          annullataDa: ui.snapshot.actor.id
        }
      });
      $("detail").close();
    } catch (err) {
      error.textContent = err.message;
      confirm2.disabled = false;
    }
  };
  openOutgoingDialog();
}
var today2, TYPES, CATEGORIES2, byId, METHODS, wide;
var init_outgoings = __esm({
  "public/ui/outgoings.js"() {
    init_access_roles();
    init_money_sources();
    init_state();
    init_core();
    init_finance();
    init_render();
    today2 = () => (/* @__PURE__ */ new Date()).toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
    TYPES = [
      {
        id: "rooms",
        kind: "expenses",
        title: "Costo sale",
        hint: "Affitto delle sale per lezioni, prove e spettacoli. Puoi collegarlo ai corsi che usano la sala.",
        icon: "calendar",
        categoria: "Costo sale",
        optionalCourses: "Corsi che usano la sala (facoltativo)"
      },
      {
        id: "materials",
        kind: "expenses",
        title: "Spese materiali",
        hint: "Oggetti di scena, costumi, stampe, cancelleria. Puoi collegarle ai corsi che le usano.",
        icon: "card",
        categoria: "Materiali",
        optionalCourses: "Corsi per cui servono i materiali (facoltativo)"
      },
      {
        id: "show",
        kind: "expenses",
        title: "Materiali spettacolo",
        hint: "Scenografie, costumi, luci e attrezzatura per gli spettacoli. Puoi collegarli ai corsi coinvolti.",
        icon: "course",
        categoria: "Materiali spettacolo",
        optionalCourses: "Corsi coinvolti nello spettacolo (facoltativo)"
      },
      {
        id: "shirts",
        kind: "expenses",
        title: "Magliette",
        hint: "Acquisto e stampa delle magliette della scuola o dei corsi.",
        icon: "user",
        categoria: "Magliette",
        optionalCourses: "Corsi a cui sono destinate (facoltativo)"
      },
      {
        id: "insurance",
        kind: "expenses",
        title: "Assicurazioni",
        hint: "Polizze dell'associazione, degli allievi e degli eventi.",
        icon: "balance",
        categoria: "Assicurazioni"
      },
      {
        id: "general",
        kind: "expenses",
        title: "Spesa generale",
        hint: "Utenze, promozione, servizi e altri costi della scuola non legati a un corso.",
        icon: "balance"
      },
      {
        id: "course",
        kind: "expenses",
        title: "Spesa di corso",
        hint: "Costo di uno o più corsi; se scegli più corsi viene diviso in parti uguali.",
        icon: "course"
      },
      {
        id: "transfer",
        kind: "transfers",
        title: "Compenso docente",
        hint: "Quanto l'associazione paga al docente per le lezioni.",
        icon: "user"
      },
      {
        id: "refund",
        kind: "refunds",
        title: "Rimborso docente",
        hint: "Spese anticipate dal docente e restituite dall'associazione.",
        icon: "card"
      }
    ];
    CATEGORIES2 = [
      "Utenze",
      "Promozione",
      "Servizi e consulenze",
      "Costo sale",
      "Materiali",
      "Materiali spettacolo",
      "Magliette",
      "Assicurazioni",
      "Altro"
    ];
    byId = (id) => TYPES.find((t) => t.id === id);
    METHODS = ["Contanti", "Bonifico", "Carta"];
    wide = (input) => input.closest("label")?.classList.add("wide");
  }
});

// public/xlsx-writer.js
function crc32(bytes) {
  let c = 4294967295;
  for (const b of bytes) c = crcTable[(c ^ b) & 255] ^ c >>> 8;
  return (c ^ 4294967295) >>> 0;
}
function zip(files) {
  const enc = new TextEncoder();
  const parts = [], central = [];
  let offset = 0;
  const u16 = (v) => [v & 255, v >>> 8 & 255];
  const u32 = (v) => [v & 255, v >>> 8 & 255, v >>> 16 & 255, v >>> 24 & 255];
  for (const [name, text2] of files) {
    const nameBytes = enc.encode(name), data = enc.encode(text2), crc = crc32(data);
    const common = [...u16(20), ...u16(2048), ...u16(0), ...u16(0), ...u16(33)];
    const sizes = [...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(nameBytes.length)];
    const local = new Uint8Array([...u32(67324752), ...common, ...sizes, ...u16(0), ...nameBytes]);
    parts.push(local, data);
    central.push(
      new Uint8Array([
        ...u32(33639248),
        ...u16(20),
        ...common,
        ...sizes,
        ...u16(0),
        ...u16(0),
        ...u16(0),
        ...u16(0),
        ...u32(0),
        ...u32(offset),
        ...nameBytes
      ])
    );
    offset += local.length + data.length;
  }
  const centralSize = central.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array([
    ...u32(101010256),
    ...u16(0),
    ...u16(0),
    ...u16(files.length),
    ...u16(files.length),
    ...u32(centralSize),
    ...u32(offset),
    ...u16(0)
  ]);
  return new Blob([...parts, ...central, end], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  });
}
function sheetXml({ rows, cols = [], merges = [] }) {
  const body = rows.map((row, r) => {
    const cells = (row || []).map((cell, c) => {
      if (cell === null || cell === void 0 || cell === "") return "";
      const value = typeof cell === "object" ? cell.v : cell, style = typeof cell === "object" ? cell.s || 0 : 0, ref2 = colName(c) + (r + 1);
      if (value === null || value === void 0 || value === "") return `<c r="${ref2}" s="${style}"/>`;
      if (typeof value === "number") return `<c r="${ref2}" s="${style}"><v>${value}</v></c>`;
      return `<c r="${ref2}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${esc(value)}</t></is></c>`;
    }).join("");
    return `<row r="${r + 1}">${cells}</row>`;
  }).join("");
  const colXml = cols.length ? "<cols>" + cols.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("") + "</cols>" : "";
  const mergeXml = merges.length ? `<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join("")}</mergeCells>` : "";
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' + colXml + `<sheetData>${body}</sheetData>${mergeXml}<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/><pageSetup orientation="portrait" paperSize="9" fitToWidth="1" fitToHeight="0"/></worksheet>`;
}
function workbook(sheets) {
  const names2 = sheets.map((s, i) => esc(String(s.name || "Foglio " + (i + 1)).slice(0, 31)));
  return zip([
    [
      "[Content_Types].xml",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' + sheets.map(
        (_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
      ).join("") + "</Types>"
    ],
    [
      "_rels/.rels",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'
    ],
    [
      "xl/workbook.xml",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' + names2.map((n, i) => `<sheet name="${n}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("") + "</sheets></workbook>"
    ],
    [
      "xl/_rels/workbook.xml.rels",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + sheets.map(
        (_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`
      ).join("") + `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`
    ],
    ["xl/styles.xml", STYLES_XML],
    ...sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s)])
  ]);
}
var STYLES, crcTable, esc, colName, STYLES_XML;
var init_xlsx_writer = __esm({
  "public/xlsx-writer.js"() {
    STYLES = { text: 0, bold: 1, euro: 2, euroBold: 3, header: 4, section: 5, result: 6, title: 7 };
    crcTable = (() => {
      const t = new Uint32Array(256);
      for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 3988292384 ^ c >>> 1 : c >>> 1;
        t[n] = c >>> 0;
      }
      return t;
    })();
    esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
    colName = (i) => {
      let s = "";
      for (i++; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + (i - 1) % 26) + s;
      return s;
    };
    STYLES_XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="&quot;€&quot; #,##0.00;[Red]-&quot;€&quot; #,##0.00;&quot;€&quot; -"/></numFmts><fonts count="5"><font><sz val="10"/><name val="Arial"/></font><font><b/><sz val="10"/><name val="Arial"/></font><font><b/><i/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Arial"/></font><font><b/><i/><sz val="10"/><name val="Arial"/></font><font><b/><sz val="13"/><name val="Arial"/></font></fonts><fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF4BACC6"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEEF6F9"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="thin"><color rgb="FFBFBFBF"/></bottom><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="8"><xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1"><alignment wrapText="1" vertical="center"/></xf><xf numFmtId="0" fontId="1" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1"><alignment wrapText="1" vertical="center"/></xf><xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/><xf numFmtId="164" fontId="1" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1"/><xf numFmtId="0" fontId="2" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"><alignment horizontal="center"/></xf><xf numFmtId="0" fontId="1" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/><xf numFmtId="164" fontId="3" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1"/><xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
  }
});

// public/ui/accountant.js
function selectedYear() {
  const years = movementYears(ui.snapshot.state);
  if (!years.includes(ui.accountantYear)) ui.accountantYear = Number(today3().slice(0, 4));
  return { year: ui.accountantYear, years };
}
function renderAccountant() {
  const state = ui.snapshot.state;
  const { year: year2, years } = selectedYear();
  const report = rendiconto(state, year2);
  const consultation = Boolean(ui.snapshot.capabilities?.consultation);
  const root = el("div", void 0, $("view"));
  root.className = "finance-page accountant-page";
  const top = el("div", void 0, root);
  top.className = "finance-heading";
  financeIcon("balance", top);
  const title = el("div", void 0, top);
  el("h2", "Commercialista", title);
  el(
    "p",
    "Rendiconto per cassa che si compila da solo con pagamenti, tessere e uscite registrati nel gestionale. A fine anno scarichi il PDF o l’Excel da consegnare.",
    title
  );
  const bar = el("div", void 0, root);
  bar.className = "finance-toolbar accountant-toolbar";
  const yearLabel = el("label", "Anno", bar);
  const yearSelect = el("select", void 0, yearLabel);
  for (const y of years) el("option", String(y), yearSelect).value = String(y);
  yearSelect.value = String(year2);
  yearSelect.onchange = () => {
    ui.accountantYear = Number(yearSelect.value);
    render();
  };
  button("Scarica PDF", () => printRendiconto(report), bar).className = "accountant-primary";
  button("Scarica Excel", () => downloadExcel(report, state), bar).className = "accountant-secondary";
  const add = button("Registra altro movimento", () => movementEditor(), bar);
  add.className = "accountant-secondary";
  add.disabled = consultation;
  const c = report.current;
  const stats = el("div", void 0, root);
  stats.className = "finance-stats";
  financeStat(stats, "Entrate " + year2, money(c.totals.entrateA + c.totals.entrateC), "green", "income");
  financeStat(stats, "Uscite " + year2, money(c.totals.usciteA + c.totals.usciteC), "red", "expense");
  financeStat(stats, "Avanzo/disavanzo d’esercizio", money(c.totals.avanzoEsercizio), "blue", "balance");
  financeStat(stats, "Cassa e banca a fine " + year2, money(c.closing.cassaBanca), "purple", "card");
  const checks = [];
  if (c.opening.source === "non impostato")
    checks.push([
      "Saldi di inizio " + year2 + " non impostati: cassa e banca partono da zero.",
      "Imposta saldi",
      () => balancesEditor(year2)
    ]);
  if (report.warnings.length)
    checks.push([
      report.warnings.length + (report.warnings.length === 1 ? " movimento senza" : " movimenti senza") + " metodo di pagamento: conteggiati in banca.",
      "Vedi elenco",
      () => warningsDialog(report.warnings)
    ]);
  if (!report.rappresentante)
    checks.push([
      "Manca il nome del rappresentante legale per la firma.",
      "Inserisci",
      () => settingsEditor()
    ]);
  if (checks.length) {
    const box = el("div", void 0, root);
    box.className = "accountant-checks";
    for (const [text2, label2, fn] of checks) {
      const row = el("div", void 0, box);
      el("span", text2, row);
      const b = button(label2, fn, row);
      b.className = "finance-detail-button";
      b.disabled = consultation && label2 !== "Vedi elenco";
    }
  }
  const source = el("p", void 0, root);
  source.className = "accountant-source";
  source.append(
    "Fino al " + itDate(report.switchDate) + " fanno fede i movimenti importati da InfinityMundi; dal " + dayAfter(report.switchDate) + " quelli registrati nel gestionale. Le uscite vengono sempre dal gestionale."
  );
  if (report.excludedBeforeSwitch.length) {
    const n = report.excludedBeforeSwitch.length;
    source.append(
      " " + n + (n === 1 ? " pagamento del gestionale datato" : " pagamenti del gestionale datati") + " entro il passaggio non " + (n === 1 ? "è contato" : "sono contati") + " perché già nello storico."
    );
  }
  renderSources(root, state, c);
  renderSheet(root, report);
  const movementsPanel = el("section", void 0, root);
  movementsPanel.className = "finance-panel purple";
  const mh = el("div", void 0, movementsPanel);
  mh.className = "finance-panel-heading";
  financeIcon("card", mh);
  el("h3", "Altri movimenti " + year2, mh);
  el(
    "p",
    "Entrate e uscite che non passano da Pagamenti o Uscite: erogazioni liberali, 5 per mille, contributi, raccolte fondi, prestiti dei soci, versamenti dei contanti in banca.",
    movementsPanel
  ).className = "finance-caption";
  renderOtherMovements(movementsPanel, year2, consultation);
  const settings = el("section", void 0, root);
  settings.className = "finance-panel";
  const sh = el("div", void 0, settings);
  sh.className = "finance-panel-heading";
  financeIcon("search", sh);
  el("h3", "Impostazioni del rendiconto", sh);
  const list = el("dl", void 0, settings);
  list.className = "accountant-settings";
  const o = c.opening;
  el("dt", "Saldi a inizio " + year2, list);
  el(
    "dd",
    "Cassa " + money(o.cassa) + " · Banca " + money(o.banca) + " · Prestiti soci " + money(o.prestitiSoci) + " (" + o.source + ")",
    list
  );
  el("dt", "Data di passaggio", list);
  el("dd", "InfinityMundi fino al " + itDate(report.switchDate) + ", poi gestionale", list);
  el("dt", "Rappresentante legale", list);
  el("dd", report.rappresentante || "Non indicato", list);
  el("dt", "Voci delle categorie di spesa", list);
  el(
    "dd",
    Object.entries(report.categoryMap).filter(([cat]) => cat !== "Affitto sale").map(([cat, voce]) => cat + " → " + voce.slice(2)).join(" · "),
    list
  );
  const actions = el("div", void 0, settings);
  actions.className = "accountant-settings-actions";
  for (const [label2, fn] of [
    ["Saldi di inizio anno", () => balancesEditor(year2)],
    ["Voci, passaggio e rappresentante", () => settingsEditor()]
  ]) {
    const b = button(label2, fn, actions);
    b.className = "accountant-secondary";
    b.disabled = consultation;
  }
}
function renderSources(root, state, current) {
  const sum = sourceSummary(state);
  const box = el("details", void 0, root);
  box.className = "accountant-sources";
  box.open = current.count === 0;
  el("summary", "Da dove arrivano i dati (" + current.count + " movimenti nel " + current.year + ")", box);
  const t = el("table", void 0, box);
  const h = el("tr", void 0, t);
  for (const x of ["Fonte", "In archivio", "Nel rendiconto", "Note"]) el("th", x, h);
  const years = Object.entries(sum.ledger.years).sort().map(([y, n]) => y + ": " + n).join(" · ");
  const rows = [
    [
      "Storico InfinityMundi (quote e tessere)",
      sum.ledger.total,
      sum.ledger.counted,
      (years ? "Per anno " + years + ". " : "") + "Conta fino al " + itDate(sum.cutoff) + (sum.ledger.badDate ? ". " + sum.ledger.badDate + " con data non leggibile" : "")
    ],
    [
      "Pagamenti corsi registrati nel gestionale",
      sum.payments.total,
      sum.payments.counted,
      "Contano dal " + dayAfter(sum.cutoff) + (sum.payments.reference ? "; " + sum.payments.reference + " copie InfinityMundi escluse (già nello storico)" : "")
    ],
    [
      "Quote tessere registrate nel gestionale",
      sum.membershipPayments.total,
      sum.membershipPayments.counted,
      "Contano dal " + dayAfter(sum.cutoff)
    ],
    ["Spese (pagina Uscite)", sum.expenses.total, sum.expenses.counted, "Escluse le annullate"],
    [
      "Compensi e rimborsi docenti",
      sum.teachers.total,
      sum.teachers.counted,
      "Esclusi i versamenti del docente"
    ],
    ["Altri movimenti", sum.otherMovements.total, sum.otherMovements.counted, "Esclusi gli annullati"]
  ];
  for (const [label2, total, counted, note] of rows) {
    const tr = el("tr", void 0, t);
    el("td", label2, tr);
    el("td", String(total), tr).className = "rc-money";
    el("td", String(counted), tr).className = "rc-money";
    el("td", note, tr);
  }
  if (!sum.ledger.total && !sum.payments.total && !sum.membershipPayments.total)
    el(
      "p",
      "In questo archivio non c'è nessun incasso: né storico InfinityMundi né pagamenti registrati. Quando registrate un pagamento in Pagamenti Corsi o una tessera, compare qui da solo.",
      box
    ).className = "finance-warning";
}
function renderSheet(root, report) {
  const { current: c, previous: p } = report;
  const sheet = el("section", void 0, root);
  sheet.className = "rc-sheet";
  for (const side of ["left", "right"]) {
    const col = el("div", void 0, sheet);
    col.className = "rc-col rc-" + side;
    const table3 = el("table", void 0, col);
    const head2 = el("tr", void 0, el("thead", void 0, table3));
    el("th", side === "left" ? "Uscite" : "Entrate", head2);
    el("th", String(c.year), head2).className = "rc-year";
    el("th", String(p.year), head2).className = "rc-year";
    const body2 = el("tbody", void 0, table3);
    for (const block of SHEET_BLOCKS)
      for (const row of blockRows(block[side])) {
        const tr = el("tr", void 0, body2);
        tr.className = "rc-" + row.kind;
        if (row.kind === "head") {
          const th = el("th", row.label, tr);
          th.colSpan = 3;
          continue;
        }
        const label2 = el("td", void 0, tr);
        const cur = blockValue(row, c), prev = blockValue(row, p);
        if (row.kind === "voce") {
          const b = el("a", row.label, label2);
          b.href = "#accountant";
          b.setAttribute("role", "button");
          b.className = "rc-voce";
          b.title = "Vedi i movimenti di questa voce";
          b.onclick = (event) => {
            event.preventDefault();
            voceDialog(report, row.key);
          };
          const n = c.detail[row.key].length;
          if (n) el("small", n + (n === 1 ? " movimento" : " movimenti"), label2);
        } else label2.textContent = row.label;
        const cc = el("td", euro2(cur), tr), pc = el("td", euro2(prev), tr);
        cc.className = "rc-money" + (cur < 0 ? " negative" : "");
        pc.className = "rc-money" + (prev < 0 ? " negative" : "");
      }
  }
  const summary = el("div", void 0, sheet);
  summary.className = "rc-summary";
  const table2 = el("table", void 0, summary);
  const head = el("tr", void 0, el("thead", void 0, table2));
  el("th", "Riepilogo", head);
  el("th", String(c.year), head).className = "rc-year";
  el("th", String(p.year), head).className = "rc-year";
  const body = el("tbody", void 0, table2);
  for (const r of SUMMARY_ROWS) {
    if (!r) continue;
    const [label2, f, style] = r;
    const tr = el("tr", void 0, body);
    tr.className = "rc-" + style;
    if (!f) {
      el("th", label2, tr).colSpan = 3;
      continue;
    }
    el("td", label2, tr);
    for (const y of [c, p]) {
      const v = f(y);
      el("td", euro2(v), tr).className = "rc-money" + (v < 0 ? " negative" : "");
    }
  }
}
function voceDialog(report, key2) {
  const rows = report.current.detail[key2];
  $("detail-title").textContent = VOCE_LABEL[key2] + " · " + report.current.year;
  const body = $("detail-body");
  body.replaceChildren();
  el("p", "Totale " + money(report.current.voci[key2]) + " · " + rows.length + " movimenti", body).className = "finance-caption";
  if (!rows.length) {
    el(
      "p",
      key2.startsWith("E.A3") || key2 === "E.A1.1" || key2.startsWith("U.A") ? "Nessun movimento in questa voce per l’anno scelto." : "Questa voce si compila con «Registra altro movimento».",
      body
    );
  } else {
    const wrap = el("div", void 0, body);
    wrap.className = "table";
    const t = el("table", void 0, wrap);
    t.className = "rc-detail";
    const h = el("tr", void 0, t);
    for (const x of ["Data", "Descrizione", "Persona", "Conto", "Origine", "Importo"]) el("th", x, h);
    for (const r of rows) {
      const tr = el("tr", void 0, t);
      el("td", r.data, tr);
      el("td", r.description, tr);
      el("td", r.who || "—", tr);
      el("td", r.account + (r.method ? " · " + r.method : ""), tr);
      el("td", SOURCE_LABEL[r.source] || r.source, tr);
      el("td", money(r.amount), tr).className = "rc-money";
    }
  }
  if (key2.startsWith("U.A") && !["U.A2.2", "U.A4.2"].includes(key2))
    el(
      "p",
      "Le spese arrivano dalla pagina Uscite: la voce dipende dalla categoria (modificabile in «Voci e rappresentante»).",
      body
    ).className = "finance-caption";
  $("detail").showModal();
}
function warningsDialog(warnings) {
  $("detail-title").textContent = "Movimenti da completare";
  const body = $("detail-body");
  body.replaceChildren();
  el(
    "p",
    "Senza metodo di pagamento il gestionale non sa se il movimento è passato dalla cassa o dalla banca. Correggilo nella pagina in cui è stato registrato.",
    body
  ).className = "finance-caption";
  const ul = el("ul", void 0, body);
  for (const w of warnings) el("li", (w.description || w.key) + " — " + w.reason, ul);
  $("detail").showModal();
}
function renderOtherMovements(panel, year2, consultation) {
  const rows = (ui.snapshot.state.otherMovements || []).filter((r) => String(r.data).startsWith(String(year2))).sort((a, b) => String(b.data).localeCompare(String(a.data)));
  if (!rows.length) {
    el("p", "Nessun altro movimento nel " + year2 + ".", panel).className = "finance-caption";
    return;
  }
  const wrap = el("div", void 0, panel);
  wrap.className = "table finance-ledger-wrap";
  const t = el("table", void 0, wrap);
  t.className = "finance-ledger";
  const titles = ["Data", "Tipo", "Voce", "Descrizione", "Conto", "Importo", "Azioni"];
  const h = el("tr", void 0, t);
  for (const x of titles) el("th", x, h);
  for (const r of rows) {
    const tr = el("tr", void 0, t);
    if (r.annullata) tr.className = "outgoing-cancelled";
    const cells = titles.map((x) => {
      const td = el("td", void 0, tr);
      td.dataset.label = x;
      return td;
    });
    cells[0].textContent = r.data;
    el("span", r.tipo, cells[1]).className = "finance-badge " + (r.tipo === "Entrata" ? "income" : r.tipo === "Uscita" ? "course" : "membership");
    if (r.annullata) el("span", "Annullato", cells[1]).className = "finance-badge outgoing-void";
    cells[2].textContent = r.tipo === "Giroconto" ? "—" : VOCE_LABEL[r.voce] || r.voce;
    el("span", r.descrizione || "—", cells[3]);
    if (r.controparte) el("small", r.controparte, cells[3]).className = "outgoing-sub";
    if (r.annullata && r.motivoAnnullamento)
      el("small", "Motivo: " + r.motivoAnnullamento, cells[3]).className = "outgoing-sub";
    cells[4].textContent = r.tipo === "Giroconto" ? r.da + " → " + r.a : r.metodo;
    cells[5].textContent = money(Math.round(Number(r.importo) * 100));
    cells[5].className = "finance-money " + (r.tipo === "Uscita" ? "red-text" : "green-text");
    if (!r.annullata && !consultation) {
      button("Modifica", () => movementEditor(r), cells[6]).className = "finance-detail-button";
      button("Annulla", () => cancelMovement(r), cells[6]).className = "finance-detail-button outgoing-void-button";
    }
  }
}
function dialogForm(titleText, hint) {
  $("detail-title").textContent = titleText;
  $("detail-body").replaceChildren();
  if (hint) el("p", hint, $("detail-body")).className = "finance-caption";
  const form = el("form", void 0, $("detail-body"));
  form.className = "outgoing-form";
  const dialog = $("detail");
  dialog.classList.add("outgoing-dialog");
  dialog.addEventListener("close", () => dialog.classList.remove("outgoing-dialog"), { once: true });
  return form;
}
function formFooter(form, submitLabel) {
  const error = el("p", void 0, form);
  error.className = "wide finance-warning";
  error.setAttribute("role", "alert");
  error.hidden = true;
  const row = el("div", void 0, form);
  row.className = "outgoing-form-actions wide";
  const cancel = el("button", "Annulla", row);
  cancel.type = "button";
  cancel.className = "outgoing-cancel";
  cancel.onclick = () => $("detail").close();
  const submit = el("button", submitLabel, row);
  submit.type = "submit";
  submit.className = "outgoing-submit";
  return { error, submit };
}
function submitWith(form, footer, run) {
  form.onsubmit = async (event) => {
    event.preventDefault();
    footer.submit.disabled = true;
    footer.error.hidden = true;
    try {
      await run();
      $("detail").close();
    } catch (e) {
      footer.error.textContent = e.message;
      footer.error.hidden = false;
    } finally {
      footer.submit.disabled = false;
    }
  };
}
function movementEditor(existing) {
  const form = dialogForm(
    existing ? "Modifica movimento" : "Registra altro movimento",
    "Entra subito nella voce scelta del rendiconto. I movimenti non si cancellano: si annullano con un motivo."
  );
  const type = select(
    form,
    "Tipo",
    [
      ["Entrata", "Entrata"],
      ["Uscita", "Uscita"],
      ["Giroconto", "Giroconto tra cassa e banca"]
    ],
    existing?.tipo || "Entrata"
  );
  const date = formInput(form, "Data", "date", existing?.data || today3());
  const amount = formInput(form, "Importo (€)", "number", existing?.importo ?? "");
  amount.min = "0.01";
  amount.step = "0.01";
  const voce = select(form, "Voce del rendiconto", []);
  voce.closest("label").classList.add("wide");
  const method = select(
    form,
    "Metodo",
    MOVEMENT_METHODS.map((m) => [m, m]),
    existing?.metodo || "Bonifico"
  );
  const from = select(
    form,
    "Dal conto",
    ACCOUNTS.map((a) => [a, a]),
    existing?.da || "Cassa"
  );
  const to = select(
    form,
    "Al conto",
    ACCOUNTS.map((a) => [a, a]),
    existing?.a || "Banca"
  );
  const description = formInput(form, "Descrizione", "text", existing?.descrizione || "");
  description.required = false;
  description.maxLength = 300;
  description.placeholder = "Es. erogazione liberale per il festival";
  description.closest("label").classList.add("wide");
  const who = formInput(form, "Da / a chi (facoltativo)", "text", existing?.controparte || "");
  who.required = false;
  who.maxLength = 200;
  who.closest("label").classList.add("wide");
  const sync = () => {
    const move = type.value === "Giroconto";
    for (const s of [voce, method]) s.closest("label").hidden = move;
    for (const s of [from, to]) s.closest("label").hidden = !move;
    if (!move) {
      const keep = voce.value || existing?.voce;
      voce.replaceChildren();
      for (const k of VOCI_MANUALI[type.value]) el("option", VOCE_LABEL[k], voce).value = k;
      voce.value = VOCI_MANUALI[type.value].includes(keep) ? keep : type.value === "Entrata" ? "E.A4.1" : "U.A5.1";
    }
  };
  type.onchange = sync;
  sync();
  const footer = formFooter(form, existing ? "Salva modifiche" : "Registra");
  submitWith(
    form,
    footer,
    () => write("rendiconto", {
      action: "movement",
      record: {
        ...existing ? { id: existing.id } : {},
        tipo: type.value,
        data: date.value,
        importo: Number(amount.value),
        ...type.value === "Giroconto" ? { da: from.value, a: to.value } : { voce: voce.value, metodo: method.value },
        descrizione: description.value.trim(),
        controparte: who.value.trim()
      }
    })
  );
  $("detail").showModal();
}
function cancelMovement(row) {
  const form = dialogForm("Annulla movimento", "Il movimento resta nell’elenco ma esce dal rendiconto.");
  const reason = formInput(form, "Motivo dell’annullamento", "text", "");
  reason.minLength = 4;
  reason.closest("label").classList.add("wide");
  const footer = formFooter(form, "Annulla movimento");
  submitWith(
    form,
    footer,
    () => write("rendiconto", {
      action: "movement",
      record: { ...row, annullata: true, motivoAnnullamento: reason.value.trim() }
    })
  );
  $("detail").showModal();
}
function balancesEditor(year2) {
  const saldi = ui.snapshot.state.rendicontoSettings?.saldi || {};
  const current = saldi[year2];
  const computed = rendiconto(ui.snapshot.state, year2).current.opening;
  const form = dialogForm(
    "Saldi al 1° gennaio " + year2,
    "Quanto c’era in cassa, in banca e quanto l’associazione doveva ai soci a inizio anno. Gli anni successivi si calcolano da soli."
  );
  const value = (k) => current ? current[k] : computed[k] / 100;
  const cash = formInput(form, "Cassa (€)", "number", value("cassa"));
  const bank = formInput(form, "Banca e depositi postali (€)", "number", value("banca"));
  const loans = formInput(form, "Prestiti da soci (€)", "number", value("prestitiSoci"));
  for (const i of [cash, bank, loans]) i.step = "0.01";
  loans.min = "0";
  const footer = formFooter(form, "Salva saldi");
  submitWith(
    form,
    footer,
    () => write("rendiconto", {
      action: "settings",
      settings: {
        saldi: {
          [year2]: { cassa: Number(cash.value), banca: Number(bank.value), prestitiSoci: Number(loans.value) }
        }
      }
    })
  );
  $("detail").showModal();
}
function settingsEditor() {
  const state = ui.snapshot.state;
  const map = rendiconto(state, ui.accountantYear).categoryMap;
  const form = dialogForm(
    "Voci e rappresentante",
    "Ogni categoria della pagina Uscite finisce in una voce del rendiconto. Le quote corsi vanno in A3.1, le tessere in A1.1, i compensi docenti in A2.2 e i rimborsi docenti in A4.2."
  );
  const rep = formInput(
    form,
    "Rappresentante legale (nome e cognome)",
    "text",
    state.rendicontoSettings?.rappresentante || ""
  );
  rep.required = false;
  rep.maxLength = 120;
  rep.closest("label").classList.add("wide");
  const cutoff = formInput(
    form,
    "Data di passaggio (InfinityMundi fino a questa data inclusa)",
    "date",
    rendiconto(state, ui.accountantYear).switchDate
  );
  cutoff.closest("label").classList.add("wide");
  const used = new Set((state.expenses || []).map((e) => e.categoria || UNCATEGORIZED));
  const categories = [.../* @__PURE__ */ new Set([...Object.keys(DEFAULT_CATEGORY_MAP), ...used])].filter(
    (c) => c !== "Affitto sale"
  );
  const options2 = VOCI.uscite.map(([k, label2]) => [k, label2]).concat(VOCI.usciteRaccolta);
  const selects = categories.map((cat) => [cat, select(form, cat, options2, map[cat] || "U.A5.1")]);
  const footer = formFooter(form, "Salva");
  submitWith(form, footer, () => {
    const categorie = Object.fromEntries(selects.map(([cat, s]) => [cat, s.value]));
    if (categorie["Costo sale"]) categorie["Affitto sale"] = categorie["Costo sale"];
    return write("rendiconto", {
      action: "settings",
      settings: { rappresentante: rep.value, dataPassaggio: cutoff.value, categorie }
    });
  });
  $("detail").showModal();
}
function printRendiconto(report) {
  const { current: c, previous: p } = report;
  let root = $("print-area");
  if (root) root.remove();
  root = el("section");
  root.id = "print-area";
  root.className = "rc-print";
  el("h1", "Artyou · Rendiconto per cassa " + c.year, root);
  el("p", "Confronto con il " + p.year + " · generato dal gestionale il " + today3(), root).className = "rc-print-meta";
  const grid = el("div", void 0, root);
  grid.className = "rc-print-grid";
  const yearHead = (tr, label2) => {
    el("th", label2, tr).className = label2 === "Entrate" ? "rc-p-split" : "";
    el("th", String(c.year), tr);
    el("th", String(p.year), tr);
  };
  const t = el("table", void 0, grid);
  const gridHead = el("tr", void 0, el("thead", void 0, t));
  yearHead(gridHead, "Uscite");
  yearHead(gridHead, "Entrate");
  const body = el("tbody", void 0, t);
  for (const block of SHEET_BLOCKS) {
    const left = blockRows(block.left), right = blockRows(block.right), n = Math.max(left.length, right.length);
    for (let i = 0; i < n; i++) {
      const tr = el("tr", void 0, body);
      for (const [side, row] of [left[i], right[i]].entries()) {
        const split = side === 1 ? " rc-p-split" : "";
        if (!row) {
          const empty = el("td", "", tr);
          empty.colSpan = 3;
          empty.className = "rc-p-empty" + split;
          continue;
        }
        const label2 = el(row.kind === "head" ? "th" : "td", row.label, tr);
        label2.className = "rc-p-" + row.kind + split;
        if (row.kind === "head") {
          label2.colSpan = 3;
          continue;
        }
        for (const y of [c, p]) {
          const v = blockValue(row, y);
          el("td", euro2(v), tr).className = "rc-p-money rc-p-" + row.kind;
        }
      }
    }
  }
  const s = el("table", void 0, root);
  s.className = "rc-print-summary";
  yearHead(el("tr", void 0, el("thead", void 0, s)), "Riepilogo");
  const sb = el("tbody", void 0, s);
  for (const r of SUMMARY_ROWS) {
    if (!r) continue;
    const [label2, f, style] = r;
    const tr = el("tr", void 0, sb);
    if (!f) {
      el("th", label2, tr).colSpan = 3;
      continue;
    }
    el("td", label2, tr).className = "rc-p-" + style;
    for (const y of [c, p]) el("td", euro2(f(y)), tr).className = "rc-p-money rc-p-" + style;
  }
  const sign = el("div", void 0, root);
  sign.className = "rc-print-sign";
  el("strong", "Il Rappresentante Legale", sign);
  el("span", report.rappresentante || "(nome cognome)", sign);
  el("span", "", sign).className = "rc-print-line";
  el("p", "Usa «Salva come PDF» nella finestra di stampa del browser.", root);
  document.body.append(root);
  window.print();
}
function downloadExcel(report, state) {
  const { current: c, previous: p } = report;
  const S = STYLES;
  const cell = (v, s) => ({ v, s });
  const money2 = (cents2, s = S.euro) => cell(Math.round(cents2) / 100, s);
  const rows = [
    [cell("Artyou · Rendiconto per cassa " + c.year, S.title)],
    [cell("Confronto con il " + p.year + " · generato dal gestionale il " + today3(), S.text)],
    [],
    [
      cell("", S.header),
      cell(c.year, S.header),
      cell(p.year, S.header),
      null,
      cell("", S.header),
      cell(c.year, S.header),
      cell(p.year, S.header)
    ]
  ];
  const styleFor = (kind) => kind === "head" ? [S.section, S.section] : kind === "voce" ? [S.text, S.euro] : kind === "total" ? [S.bold, S.euroBold] : [S.bold, S.result];
  for (const block of SHEET_BLOCKS) {
    const left = blockRows(block.left), right = blockRows(block.right), n = Math.max(left.length, right.length);
    for (let i = 0; i < n; i++) {
      const line = [];
      for (const [k, row] of [left[i], right[i]].entries()) {
        if (k === 1) line.push(null);
        if (!row) {
          line.push(null, null, null);
          continue;
        }
        const [ls, ms] = styleFor(row.kind);
        if (row.kind === "head") {
          line.push(cell(row.label, ls), cell("", ls), cell("", ls));
          continue;
        }
        line.push(cell(row.label, ls), money2(blockValue(row, c), ms), money2(blockValue(row, p), ms));
      }
      rows.push(line);
    }
    rows.push([]);
  }
  rows.push([cell("Riepilogo", S.header), cell(c.year, S.header), cell(p.year, S.header)]);
  for (const r of SUMMARY_ROWS) {
    if (!r) {
      rows.push([]);
      continue;
    }
    const [label2, f, style] = r;
    if (!f) rows.push([cell(label2, S.section), cell("", S.section), cell("", S.section)]);
    else {
      const ms = style === "result" ? S.result : S.euro;
      rows.push([cell(label2, style === "result" ? S.bold : S.text), money2(f(c), ms), money2(f(p), ms)]);
    }
  }
  rows.push([], [], [null, null, null, null, cell("Il Rappresentante Legale", S.bold)]);
  rows.push([null, null, null, null, cell(report.rappresentante || "(nome cognome)", S.text)]);
  const detail2 = [
    [cell("Movimenti " + c.year, S.title)],
    [],
    ["Data", "Voce", "Descrizione", "Persona", "Conto", "Metodo", "Origine", "Entrata", "Uscita"].map(
      (h) => cell(h, S.header)
    )
  ];
  for (const r of cashMovements(state).rows.filter((r2) => String(r2.data).startsWith(String(c.year))))
    detail2.push([
      r.data,
      r.voce ? VOCE_LABEL[r.voce] : "Giroconto " + r.account + " → " + r.to,
      r.description,
      r.who || "",
      r.account,
      r.method || "",
      SOURCE_LABEL[r.source] || r.source,
      r.direction === "in" ? money2(r.amount) : null,
      r.direction === "out" ? money2(r.amount) : null
    ]);
  const blob = workbook([
    { name: "Rendiconto " + c.year, rows, cols: [52, 14, 14, 3, 56, 14, 14] },
    { name: "Movimenti " + c.year, rows: detail2, cols: [12, 44, 40, 24, 9, 12, 18, 12, 12] }
  ]);
  const url = URL.createObjectURL(blob);
  const a = el("a");
  a.href = url;
  a.download = "rendiconto-artyou-" + c.year + ".xlsx";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1e3);
}
var today3, euro2, SOURCE_LABEL, itDate, dayAfter, select;
var init_accountant = __esm({
  "public/ui/accountant.js"() {
    init_rendiconto();
    init_xlsx_writer();
    init_state();
    init_core();
    init_finance();
    init_render();
    today3 = () => (/* @__PURE__ */ new Date()).toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
    euro2 = (c) => c ? money(c) : "€ -";
    SOURCE_LABEL = {
      payments: "Pagamenti corsi",
      membershipPayments: "Tesseramento",
      expenses: "Uscite",
      transfers: "Uscite · compensi",
      refunds: "Uscite · rimborsi",
      otherMovements: "Altri movimenti",
      ledger: "Storico InfinityMundi"
    };
    itDate = (d) => (/* @__PURE__ */ new Date(d + "T12:00:00")).toLocaleDateString("it-IT");
    dayAfter = (d) => {
      const x = /* @__PURE__ */ new Date(d + "T12:00:00");
      x.setDate(x.getDate() + 1);
      return x.toLocaleDateString("it-IT");
    };
    select = (form, label2, options2, value) => {
      const s = el("select", void 0, el("label", label2, form));
      for (const [v, text2] of options2) el("option", text2, s).value = v;
      if (value !== void 0) s.value = value;
      return s;
    };
  }
});

// public/ui/live.js
function registrationTimes(state) {
  const times = /* @__PURE__ */ new Map();
  for (const a of state.audit || []) {
    if (a?.azione !== "creazione" || !a.tipo || !a.id || !a.data) continue;
    const key2 = a.tipo + ":" + a.id;
    if (!times.has(key2)) times.set(key2, a.data);
  }
  return times;
}
function liveFeed(state) {
  const times = registrationTimes(state);
  const records = /* @__PURE__ */ new Map();
  for (const kind of ["payments", "membershipPayments", "expenses", "transfers", "refunds", "otherMovements"])
    for (const r of state[kind] || []) records.set(kind + ":" + r.id, r);
  return cashMovements(state).rows.map((r) => {
    const rec = records.get(r.key) || {};
    const at = times.get(r.key) || rec.registratoIl || rec.creazione || rec.createdAt || null;
    return { ...r, at, sortKey: at || r.data + "T00:00:00" };
  }).sort((a, b) => b.sortKey.localeCompare(a.sortKey));
}
function ensureTimer() {
  if (timer) return;
  timer = setInterval(() => {
    if (ui.section !== "live") {
      clearInterval(timer);
      timer = null;
      return;
    }
    if (document.visibilityState !== "visible") return;
    refresh().then(() => {
      const stamp2 = $("live-stamp");
      if (stamp2) stamp2.textContent = "Ultimo controllo " + (/* @__PURE__ */ new Date()).toLocaleTimeString("it-IT");
    }).catch(() => {
    });
  }, LIVE_INTERVAL);
}
function renderLive() {
  ensureTimer();
  const state = ui.snapshot.state;
  const feed = liveFeed(state);
  const root = el("div", void 0, $("view"));
  root.className = "finance-page live-page";
  const top = el("div", void 0, root);
  top.className = "finance-heading";
  financeIcon("balance", top);
  const title = el("div", void 0, top);
  const h = el("h2", void 0, title);
  el("span", "", h).className = "live-dot";
  h.append("Live operazioni");
  el(
    "p",
    "Ogni incasso e ogni spesa appena registrati, da chiunque. Si aggiorna da solo mentre la pagina è aperta.",
    title
  );
  const stamp2 = el("p", "Ultimo controllo " + (/* @__PURE__ */ new Date()).toLocaleTimeString("it-IT"), title);
  stamp2.id = "live-stamp";
  stamp2.className = "live-stamp";
  const day = today4();
  const ofDay = feed.filter((r) => r.data === day);
  const year2 = Number(day.slice(0, 4));
  const now = rendiconto(state, year2).current.closing;
  const stats = el("div", void 0, root);
  stats.className = "finance-stats";
  const sum = (rows, dir) => rows.filter((r) => r.direction === dir).reduce((n, r) => n + r.amount, 0);
  financeStat(stats, "Entrate di oggi", money(sum(ofDay, "in")), "green", "income");
  financeStat(stats, "Uscite di oggi", money(sum(ofDay, "out")), "red", "expense");
  financeStat(stats, "Cassa", money(now.cassa), "blue", "card");
  financeStat(stats, "Banca", money(now.banca), "purple", "balance");
  const chips = el("div", void 0, root);
  chips.className = "live-filters";
  chips.setAttribute("role", "group");
  chips.setAttribute("aria-label", "Filtra operazioni");
  const filter = ui.liveFilter || "all";
  for (const [key2, label2] of FILTERS) {
    const b = el("button", label2, chips);
    b.type = "button";
    b.className = "live-chip" + (filter === key2 ? " active" : "");
    b.setAttribute("aria-pressed", String(filter === key2));
    b.onclick = () => {
      ui.liveFilter = key2;
      render();
    };
  }
  const shown = feed.filter((r) => filter === "all" || r.direction === filter).slice(0, 150);
  const list = el("ol", void 0, root);
  list.className = "live-feed";
  list.setAttribute("aria-live", "polite");
  if (!shown.length) el("li", "Nessuna operazione registrata.", list).className = "live-empty";
  let lastDay = "";
  for (const r of shown) {
    const d = r.at ? dayOf(r.at) : r.data;
    if (d !== lastDay) {
      lastDay = d;
      const yesterday = new Date(Date.now() - 864e5).toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
      el(
        "li",
        d === day ? "Oggi" : d === yesterday ? "Ieri" : (/* @__PURE__ */ new Date(d + "T12:00:00")).toLocaleDateString("it-IT", {
          weekday: "long",
          day: "numeric",
          month: "long",
          year: "numeric"
        }),
        list
      ).className = "live-day";
    }
    const li = el("li", void 0, list);
    li.className = "live-item " + r.direction + (!firstPaint && !seen.has(r.key) ? " fresh" : "");
    seen.add(r.key);
    el("span", r.at ? timeOf(r.at) : "—", li).className = "live-time";
    const icon2 = el("span", void 0, li);
    icon2.className = "live-icon";
    financeIcon(r.direction === "in" ? "income" : r.direction === "out" ? "expense" : "card", icon2);
    const text2 = el("div", void 0, li);
    text2.className = "live-text";
    el("strong", r.description || SOURCE_LABEL2[r.source], text2);
    const meta = [
      SOURCE_LABEL2[r.source],
      r.who,
      r.direction === "move" ? r.account + " → " + r.to : r.account + (r.method ? " · " + r.method : ""),
      r.at && r.data !== dayOf(r.at) ? "data movimento " + r.data : "",
      r.registeredBy ? "registrato da " + r.registeredBy : ""
    ].filter(Boolean);
    el("small", meta.join(" · "), text2);
    if (r.voce) el("span", VOCE_LABEL[r.voce], text2).className = "live-voce";
    el(
      "span",
      (r.direction === "out" ? "− " : r.direction === "in" ? "+ " : "") + money(r.amount),
      li
    ).className = "live-amount";
  }
  for (const r of feed) seen.add(r.key);
  if (feed.length > shown.length && filter === "all")
    el("p", "Mostrate le ultime 150 operazioni.", root).className = "finance-caption";
  firstPaint = false;
}
var LIVE_INTERVAL, FILTERS, SOURCE_LABEL2, dayOf, timeOf, today4, timer, seen, firstPaint;
var init_live = __esm({
  "public/ui/live.js"() {
    init_rendiconto();
    init_state();
    init_core();
    init_finance();
    init_render();
    init_session();
    LIVE_INTERVAL = 15e3;
    FILTERS = [
      ["all", "Tutte"],
      ["in", "Entrate"],
      ["out", "Uscite"],
      ["move", "Giroconti"]
    ];
    SOURCE_LABEL2 = {
      payments: "Quota corso",
      membershipPayments: "Tessera",
      expenses: "Spesa",
      transfers: "Compenso",
      refunds: "Rimborso",
      otherMovements: "Altro movimento",
      ledger: "InfinityMundi"
    };
    dayOf = (iso) => new Date(iso).toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
    timeOf = (iso) => new Date(iso).toLocaleTimeString("it-IT", { timeZone: "Europe/Rome", hour: "2-digit", minute: "2-digit" });
    today4 = () => (/* @__PURE__ */ new Date()).toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
    timer = null;
    seen = /* @__PURE__ */ new Set();
    firstPaint = true;
  }
});

// public/ui/teacher-cash-report.js
function svg(tag, attrs, parent) {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  parent?.append(node);
  return node;
}
function donut(parent, slices, total) {
  const chart = svg("svg", { viewBox: "0 0 120 120", role: "img", class: "tcr-donut" }, parent);
  chart.setAttribute("aria-label", "Incassi per corso: " + slices.map((s) => s.course + " " + euro3(s.amount)).join(", "));
  const r = 44, c = 2 * Math.PI * r;
  svg("circle", { cx: 60, cy: 60, r, fill: "none", stroke: "#edf1f4", "stroke-width": 18 }, chart);
  let offset = 0;
  slices.forEach((s, i) => {
    const len = s.amount / total * c;
    svg(
      "circle",
      {
        cx: 60,
        cy: 60,
        r,
        fill: "none",
        stroke: COLORS[i % COLORS.length],
        "stroke-width": 18,
        "stroke-dasharray": len + " " + (c - len),
        "stroke-dashoffset": -offset,
        transform: "rotate(-90 60 60)"
      },
      chart
    );
    offset += len;
  });
  const label2 = svg("text", { x: 60, y: 64, "text-anchor": "middle", class: "tcr-donut-total" }, chart);
  label2.textContent = euro3(total);
}
function renderTeacherCashReport(parent = $("view")) {
  const { state, actor } = ui.snapshot;
  let report = { ...teacherManualCashReport(state, actor.id), byCourse: teacherManualCashByCourse(state, actor.id) };
  report.demo = report.count === 0;
  if (report.demo) report = { ...teacherManualCashDemo(), demo: true };
  report.months = [...report.months].reverse();
  const box = el("section", void 0, parent);
  box.className = "tcr-box";
  box.setAttribute("aria-labelledby", "tcr-title");
  const head = el("div", void 0, box);
  head.className = "tcr-head";
  const titles = el("div", void 0, head);
  const h = el("h2", "Incassi manuali in contanti", titles);
  h.id = "tcr-title";
  el(
    "p",
    "Solo i pagamenti in contanti che hai registrato tu nei tuoi corsi. Stripe, PayPal, bonifici e altri docenti sono esclusi.",
    titles
  );
  if (report.demo) {
    const demo = el("span", "DEMO · valori ipotetici", head);
    demo.className = "tcr-demo-badge";
    const note = el(
      "p",
      "Non hai ancora registrato incassi in contanti: questi valori sono un esempio e non vengono salvati.",
      box
    );
    note.className = "tcr-demo-note";
    note.setAttribute("role", "note");
  }
  const stats = el("div", void 0, box);
  stats.className = "tcr-stats";
  const courseCount = report.byCourse.length;
  for (const [label2, value, tone] of [
    ["Totale incassato", euro3(report.total), "blue"],
    ["Registrazioni", String(report.count), "green"],
    ["Corsi coinvolti", String(courseCount), "sand"]
  ]) {
    const card = el("article", void 0, stats);
    card.className = "tcr-stat " + tone;
    el("span", label2, card);
    el("strong", value, card);
  }
  const body = el("div", void 0, box);
  body.className = "tcr-body";
  const details = el("div", void 0, body);
  details.className = "tcr-details";
  el("h3", "Dettagli mensili", details);
  const wrap = el("div", void 0, details);
  wrap.className = "table tcr-table-wrap";
  wrap.tabIndex = 0;
  wrap.setAttribute("role", "region");
  wrap.setAttribute("aria-label", "Dettagli mensili incassi in contanti (scorrevole)");
  const table2 = el("table", void 0, wrap);
  table2.className = "tcr-table";
  const tr = el("tr", void 0, el("thead", void 0, table2));
  for (const t of ["Mese", "Registrazioni", "Corsi", "Importo"]) el("th", t, tr).scope = "col";
  const tbody = el("tbody", void 0, table2);
  for (const m of report.months) {
    const row = el("tr", void 0, tbody);
    for (const [i, v] of [monthLabel2(m.month), String(m.count), String(m.courses), euro3(m.amount)].entries()) {
      const td = el("td", v, row);
      td.dataset.label = ["Mese", "Registrazioni", "Corsi", "Importo"][i];
      if (i === 3) td.className = "tcr-amount";
    }
  }
  const side = el("div", void 0, body);
  side.className = "tcr-side";
  el("h3", "Incassi per corso", side);
  donut(side, report.byCourse, report.total);
  const legend = el("ul", void 0, side);
  legend.className = "tcr-legend";
  report.byCourse.forEach((c, i) => {
    const li = el("li", void 0, legend);
    const dot = el("i", void 0, li);
    dot.style.background = COLORS[i % COLORS.length];
    dot.setAttribute("aria-hidden", "true");
    el("span", c.course, li);
    el("strong", euro3(c.amount) + " · " + Math.round(c.amount / report.total * 100) + "%", li);
  });
  return box;
}
var euro3, COLORS, SVG;
var init_teacher_cash_report = __esm({
  "public/ui/teacher-cash-report.js"() {
    init_state();
    init_core();
    init_teacher_view();
    euro3 = (cents2) => (cents2 / 100).toLocaleString("it-IT", { style: "currency", currency: "EUR" });
    COLORS = ["#0a62c2", "#0faf62", "#f09000", "#9b1237", "#6b7f95", "#8a5cc2"];
    SVG = "http://www.w3.org/2000/svg";
  }
});

// public/ui/payments.js
function paymentIcon(name, parent) {
  const svg2 = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  for (const [key2, value] of Object.entries({ viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true", focusable: "false" })) svg2.setAttribute(key2, value);
  svg2.classList.add("payment-icon");
  const path = document.createElementNS(svg2.namespaceURI, "path");
  path.setAttribute("d", paymentIcons[name]);
  svg2.append(path);
  parent.prepend(svg2);
}
function paymentOverview() {
  const state = ui.snapshot.state;
  const admin = ui.snapshot.actor?.ruolo === "Amministratore";
  for (const course of paymentCourses(state, ui.snapshot.actor)) {
    const enrollments = state.enrollments.filter((e) => e.corso === course.id && !e.sospesa);
    if (!enrollments.length && !admin) continue;
    const months = paymentMonths(course);
    const panel = el("article", void 0, $("view"));
    panel.className = "payment-visual-panel";
    panel.dataset.courseId = course.id;
    const courseHead = el("div", void 0, panel);
    courseHead.className = "payment-course-head";
    el("h2", course.nome, courseHead);
    const teacher = courseTeacherLabel(course, state.users);
    const teacherTag = el("span", teacher.text, courseHead);
    teacherTag.className = "payment-course-teacher" + (teacher.assigned ? "" : " unassigned");
    el("h3", "Visuale Pagamenti", panel);
    if (!enrollments.length) {
      el("p", "Nessun iscritto attivo in questo corso.", panel);
      continue;
    }
    if (!months.length) {
      el("p", "Date del corso da verificare.", panel);
      continue;
    }
    const wrap = el("div", void 0, panel);
    wrap.className = "table payment-coverage-wrap";
    wrap.tabIndex = 0;
    wrap.setAttribute("role", "region");
    wrap.setAttribute("aria-label", "Pagamenti mensili " + course.nome + " (scorrevole)");
    const table2 = el("table", void 0, wrap);
    table2.className = "payment-coverage-table";
    const head = el("tr", void 0, el("thead", void 0, table2));
    el("th", "Iscritto", head).scope = "col";
    for (const month of months)
      el("th", monthLabel2(month), head).scope = "col";
    const tbody = el("tbody", void 0, table2);
    for (const enrollment of enrollments) {
      const row = el("tr", void 0, tbody);
      const name = ref("users", enrollment.utente);
      el("th", name, row).scope = "row";
      const report = ui.snapshot.dues?.find((d) => d.id === enrollment.id);
      for (const month of months) {
        const cell = el("td", void 0, row);
        const coverage = coverageCell(report, month), installment = coverage.installment;
        const covered = coverage.tone === "paid", partial = coverage.tone === "partial";
        const label2 = coverage.label;
        cell.className = covered ? "coverage-paid" : partial ? "coverage-partial" : !report?.available ? "coverage-unknown" : "coverage-empty";
        const marker = el("span", covered ? "●" : partial ? "◐" : !report?.available ? "?" : "", cell);
        marker.setAttribute("aria-label", name + " · " + month + " · " + label2);
        cell.title = name + " · " + month + " · " + label2 + (installment ? " · Rata del " + installment.data : "");
      }
    }
    el("p", "● Periodo saldato   ◐ Pagamento parziale   ? Dati da verificare. La copertura segue il piano rateale registrato.", panel).className = "payment-coverage-legend";
  }
}
function paymentsTable(rows) {
  paymentOverview();
  const view = $("view");
  const page = el("div", void 0, view);
  page.className = "payment-history-page";
  const summary = el("div", void 0, page);
  summary.className = "payment-history-summary";
  const tools = el("div", void 0, page);
  tools.className = "payment-search-toolbar";
  const search = el("input", void 0, tools);
  search.type = "search";
  search.placeholder = "Cerca allievo, corso o metodo";
  search.setAttribute("aria-label", "Cerca nello storico pagamenti");
  const count = el("p", void 0, tools);
  count.setAttribute("role", "status");
  const list = el("div", void 0, page);
  const info = (row) => {
    const enrollment = ui.snapshot.state.enrollments.find((e) => e.id === row.iscrizione), user = row.utente || enrollment?.utente, course = row.corso || enrollment?.corso;
    return {
      name: user ? ref("users", user) : row.nomeUtente || "Da verificare",
      course: course ? ref("courses", course) : row.note || row.nome || "Da verificare"
    };
  };
  const draw = () => {
    list.replaceChildren();
    const query = search.value.trim().toLocaleLowerCase("it");
    const filtered = rows.filter((row) => {
      const x = info(row);
      return [x.name, x.course, row.metodo, paymentMethodLabel(row.metodo), row.data, row.fonte].join(" ").toLocaleLowerCase("it").includes(query);
    });
    count.textContent = filtered.length + " / " + rows.length + " pagamenti";
    summary.replaceChildren();
    const total = filtered.reduce((sum, row) => sum + (Number.isFinite(Number(row.importo)) ? Number(row.importo) : 0), 0);
    const methods = new Set(filtered.map((row) => String(row.metodo || "").trim().toLowerCase()).filter(Boolean));
    for (const [label2, value, icon2, tone] of [
      ["Pagamenti visualizzati", String(filtered.length), "origin", "blue"],
      ["Totale visualizzato", new Intl.NumberFormat("it-IT", { style: "currency", currency: "EUR" }).format(total), "money", "green"],
      ["Metodi di pagamento", String(methods.size), "card", "sand"]
    ]) {
      const card = el("article", void 0, summary);
      card.className = "payment-summary-card " + tone;
      const symbol = el("span", void 0, card);
      symbol.className = "payment-summary-symbol";
      paymentIcon(icon2, symbol);
      const text2 = el("div", void 0, card);
      el("span", label2, text2);
      el("strong", value, text2);
    }
    const wrap = el("div", void 0, list);
    wrap.className = "table payment-history-wrap";
    wrap.tabIndex = 0;
    wrap.setAttribute("role", "region");
    wrap.setAttribute("aria-label", "Storico pagamenti (scorrevole)");
    const t = el("table", void 0, wrap);
    t.className = "payment-history-table";
    const head = el("tr", void 0, el("thead", void 0, t));
    const titles = ["Data pagamento", "Allievo", "Corso / causale", "Metodo", "Importo", "Origine", "Azioni"];
    for (const [i, title] of titles.entries()) {
      const th = el("th", void 0, head);
      th.scope = "col";
      th.className = "ph-" + ["date", "student", "course", "method", "amount", "origin", "actions"][i];
      const label2 = el("span", title, th);
      label2.className = "payment-column-label";
      paymentIcon(["calendar", "user", "course", "card", "money", "origin", "eye"][i], label2);
    }
    const body = el("tbody", void 0, t);
    for (const row of filtered) {
      const x = info(row), tr = el("tr", void 0, body);
      const rawDate = String(row.data || "");
      const date = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate.split("-").reverse().join("/") : rawDate || "—";
      const amount = Number(row.importo);
      const values = [
        date,
        x.name,
        x.course,
        paymentMethodLabel(row.metodo),
        Number.isFinite(amount) ? new Intl.NumberFormat("it-IT", { style: "currency", currency: "EUR" }).format(amount) : "Da verificare",
        row.fonte || row.origin || "Gestionale"
      ];
      const columns = ["date", "student", "course", "method", "amount", "origin"];
      for (const [i, value] of values.entries()) {
        const td = el("td", value, tr);
        td.dataset.label = titles[i];
        td.className = "ph-" + columns[i];
        if (i === 4) td.classList.add("payment-history-amount");
        if (i === 3) {
          td.classList.add("payment-history-method");
          td.replaceChildren();
          const badge2 = el("span", value, td);
          badge2.className = "payment-method-badge";
          const method = String(row.metodo || "").toLowerCase();
          badge2.dataset.tone = /stripe|carta|card|pos/.test(method) ? "blue" : /contant|cash/.test(method) ? "green" : /bonific|bank/.test(method) ? "sand" : /paypal/.test(method) ? "sky" : "neutral";
          paymentIcon("card", badge2);
        }
        if (i === 5) {
          td.replaceChildren();
          const badge2 = el("span", value, td);
          badge2.className = "payment-origin-badge";
          paymentIcon("origin", badge2);
        }
      }
      const actions = el("td", void 0, tr);
      actions.dataset.label = "Azioni";
      actions.className = "ph-actions";
      const open = button("Vedi dettaglio", () => detail(row), actions);
      open.className = "payment-detail-button";
      open.setAttribute("aria-label", "Vedi dettaglio pagamento di " + x.name + " del " + date);
      paymentIcon("eye", open);
    }
    if (!filtered.length) el("p", "Nessun pagamento trovato.", list);
  };
  const find = button("Cerca", draw, tools);
  find.className = "payment-search-button";
  paymentIcon("search", find);
  const reset2 = button(
    "Azzera",
    () => {
      search.value = "";
      draw();
    },
    tools
  );
  reset2.className = "payment-reset-button";
  paymentIcon("reset", reset2);
  search.oninput = draw;
  search.onkeydown = (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      draw();
    }
  };
  draw();
}
var paymentIcons;
var init_payments = __esm({
  "public/ui/payments.js"() {
    init_state();
    init_core();
    init_teacher_view();
    paymentIcons = {
      calendar: "M8 2v4m8-4v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14H3V6a2 2 0 0 1 2-2Z",
      user: "M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21v-2a8 8 0 0 1 16 0v2",
      course: "M3 4h7l2 2 2-2h7v16h-7l-2 2-2-2H3ZM12 6v16",
      card: "M3 5h18v14H3ZM3 10h18M7 15h3",
      money: "M18 5a7 7 0 1 0 0 14M3 10h12M3 14h12",
      origin: "M5 3h14v18H5ZM8 7h8M8 11h8M8 15h5",
      eye: "M2 12s3-7 10-7 10 7 10 7-3 7-10 7S2 12 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z",
      search: "M16 10a6 6 0 1 1-12 0 6 6 0 0 1 12 0Zm-2 4 7 7",
      reset: "M3 10a9 9 0 1 1 2 9M3 3v7h7"
    };
  }
});

// public/ui/class-filters.js
function applyClassFilters(view, section, rows, redraw) {
  const active = ui.listCategory[section] || "";
  const groupsOf = section === "users" ? (r) => userGroups(ui.snapshot.state, r).categories : (r) => /* @__PURE__ */ new Set([courseCategory(r).key]);
  const counts = new Map(CATEGORIES.map(([k]) => [k, 0]));
  for (const r of rows) for (const k of groupsOf(r)) counts.set(k, (counts.get(k) || 0) + 1);
  const bar = el("div", void 0, view);
  bar.className = "course-legend class-filter-bar";
  bar.setAttribute("role", "group");
  bar.setAttribute("aria-label", "Filtra per categoria");
  const chip = (key2, label2, count) => {
    const b = el("button", void 0, bar);
    b.type = "button";
    b.className = "course-legend-item class-chip " + (key2 || "all") + (active === key2 ? " active" : "");
    b.setAttribute("aria-pressed", String(active === key2));
    el("i", "", b);
    el("span", label2, b);
    el("b", String(count), b).className = "class-chip-count";
    b.onclick = () => {
      ui.listCategory[section] = active === key2 ? "" : key2;
      if (section === "users") ui.usersClass = "";
      redraw();
    };
  };
  chip("", section === "users" ? "Tutti" : "Tutti i corsi", rows.length);
  for (const [key2, label2] of CATEGORIES) chip(key2, label2, counts.get(key2) || 0);
  let filtered = active ? rows.filter((r) => groupsOf(r).has(active)) : rows;
  if (section === "users") {
    const classes = visibleCourses().filter((c) => !active || courseCategory(c).key === active).sort((a, b) => String(a.nome).localeCompare(String(b.nome), "it"));
    const label2 = el("label", "Classe", bar);
    label2.className = "class-select";
    const select3 = el("select", void 0, label2);
    el("option", "Tutte le classi", select3).value = "";
    for (const c of classes)
      el(
        "option",
        c.nome + (c.sede ? " · " + c.sede : "") + (c.giorni ? " · " + c.giorni : ""),
        select3
      ).value = c.id;
    if (!classes.some((c) => c.id === ui.usersClass)) ui.usersClass = "";
    select3.value = ui.usersClass;
    select3.onchange = () => {
      ui.usersClass = select3.value;
      redraw();
    };
    if (ui.usersClass)
      filtered = filtered.filter(
        (u) => userGroups(ui.snapshot.state, u).courses.some((c) => c.id === ui.usersClass)
      );
  }
  if (active || section === "users" && ui.usersClass) {
    const note = el("p", void 0, view);
    note.className = "class-filter-note";
    const course = visibleCourses().find((c) => c.id === ui.usersClass);
    note.textContent = filtered.length + (section === "users" ? " utenti" : " corsi") + " · " + (course ? course.nome : CATEGORIES.find(([k]) => k === active)?.[1] || "");
  }
  return filtered;
}
var visibleCourses;
var init_class_filters = __esm({
  "public/ui/class-filters.js"() {
    init_class_groups();
    init_state();
    init_core();
    visibleCourses = () => (ui.snapshot.state.courses || []).filter((c) => !c.cestinato);
  }
});

// public/ui/content.js
function renderContent() {
  $("view").classList.remove(
    "tutorial-view",
    "ifm-course-page",
    "member-page",
    "card-check-page",
    "admin-profile-page",
    "dues-page",
    "operations-page"
  );
  $("view").classList.add("portal-view");
  $("view").dataset.section = ui.section;
  $("toolbar").dataset.section = ui.section;
  document.body.dataset.role = ui.snapshot.actor.ruolo;
  $("title").hidden = false;
  renderAdminShell();
  $("title").textContent = ui.section === "guide" ? "Tutorial della piattaforma" : ui.snapshot.actor.ruolo === "Amministratore" ? "Gestione " + names[ui.section] : names[ui.section];
  $("view").replaceChildren();
  $("toolbar").replaceChildren();
  for (const a of $("nav").querySelectorAll("a"))
    a.setAttribute("aria-current", a.hash === "#" + ui.section ? "page" : "false");
  if (ui.snapshot.actor.ruolo === "Membro") {
    document.body.classList.add("member-screen");
    document.body.dataset.memberTopic = ui.section;
    const titles = {
      overview: "Area socio",
      courses: "Elenco Corsi",
      enrollments: "Le Mie Iscrizioni",
      profile: "Profilo Utente",
      lessons: "Il Mio Calendario",
      memberships: "Tesseramento",
      payments: "I miei pagamenti"
    };
    $("title").textContent = titles[ui.section] || names[ui.section];
    if (renderMemberPage(ui.snapshot, ui.section, {
      view: $("view"),
      toolbar: $("toolbar"),
      el,
      button,
      goTo,
      money,
      api,
      courseAction: memberCourseAction,
      editProfile: (me, parent) => detailProfile(me, parent),
      loadShowBookings: () => api("my-show-bookings")
    }))
      return;
  } else document.body.classList.remove("member-screen");
  if (ui.section === "beta") {
    renderBetaLab();
    return;
  }
  if (ui.section === "sync") {
    renderSyncDashboard();
    return;
  }
  if (ui.section === "quality") {
    renderQuality().catch((e) => $("status").textContent = e.message);
    return;
  }
  if (ui.section === "reconcile") {
    renderMirrorReconciliation();
    return;
  }
  if (ui.section === "reports") {
    renderReports();
    return;
  }
  if (ui.section === "cardCheck") {
    renderCardCheck();
    return;
  }
  if (ui.section === "memberships") {
    renderMemberships();
    return;
  }
  if (ui.section === "operations") {
    renderOperations().catch((e) => $("status").textContent = e.message);
    return;
  }
  if (ui.section === "overview") {
    betaEmptyImportCta($("view"));
    const introductions = {
      Amministratore: "Gestisci anagrafiche, corsi, campagne e comunicazioni della scuola.",
      Docente: "Consulta i tuoi corsi, registra le presenze e aggiorna i pagamenti degli allievi.",
      Membro: "Consulta le tue iscrizioni, la tessera, il calendario e i pagamenti."
    };
    el("p", introductions[ui.snapshot.actor.ruolo], $("view")).className = "overview-intro";
    const stats = el("div", void 0, $("view"));
    stats.className = "stats overview-stats";
    for (const [label2, value] of [
      ["Corsi visibili", ui.snapshot.state.courses.length],
      ["Iscrizioni", ui.snapshot.state.enrollments.length],
      [
        ui.snapshot.actor.ruolo === "Docente" ? "Incassi importati dei tuoi corsi" : "Pagamenti registrati",
        ui.snapshot.state.payments.reduce((n, p) => n + Number(p.importo), 0).toLocaleString("it-IT", { style: "currency", currency: "EUR" })
      ]
    ]) {
      const card = el("article", void 0, stats);
      const icon2 = el("span", ["▦", "♙", "€"][stats.children.length - 1], card);
      icon2.className = "overview-stat-icon";
      icon2.setAttribute("aria-hidden", "true");
      el("span", label2, card).className = "overview-stat-label";
      el("strong", String(value), card);
    }
    const actions = el("div", void 0, $("view"));
    actions.className = "actions overview-actions";
    for (const kind of ui.snapshot.actor.ruolo === "Amministratore" ? ["courses", "users", "communications"] : ui.snapshot.actor.ruolo === "Docente" ? ["attendance", "lessons", "payments"] : ["enrollments", "memberships", "payments"])
      button(
        names[kind],
        () => {
          ui.section = kind;
          render();
        },
        actions
      );
    const lessonHeading = el("div", void 0, $("view"));
    lessonHeading.className = "overview-lessons-heading";
    el("h2", "Prossime lezioni", lessonHeading);
    button("Apri calendario →", () => goTo("lessons"), lessonHeading);
    const lessonList = el("div", void 0, $("view"));
    lessonList.className = "overview-lesson-list";
    const upcoming = ui.snapshot.state.lessons.filter((l) => l.data >= (/* @__PURE__ */ new Date()).toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" })).sort((a, b) => a.data.localeCompare(b.data)).slice(0, 5);
    if (!upcoming.length) el("p", "Nessuna lezione futura inserita.", $("view"));
    for (const lesson of upcoming) {
      const row = el("article", void 0, lessonList);
      row.className = "overview-lesson-row";
      const date = /* @__PURE__ */ new Date(lesson.data + "T12:00:00Z");
      const stamp2 = el("div", void 0, row);
      stamp2.className = "overview-date";
      el("strong", date.toLocaleDateString("it-IT", { day: "2-digit", timeZone: "UTC" }), stamp2);
      el("span", date.toLocaleDateString("it-IT", { month: "short", timeZone: "UTC" }).replace(".", ""), stamp2);
      const details = el("div", void 0, row);
      el("strong", formatValue(ui.snapshot.state, "corso", lesson.corso), details);
      const course = ui.snapshot.state.courses.find((c) => c.id === lesson.corso);
      el("p", [date.toLocaleDateString("it-IT", { weekday: "long", timeZone: "UTC" }), course?.orario, course?.sede].filter(Boolean).join(" · "), details);
      if (lesson.stato === "Annullata") el("span", "Annullata", row).className = "overview-lesson-status";
    }
    if (ui.snapshot.demo)
      el(
        "p",
        "Prova: registra una presenza come docente, poi passa al ruolo allievo. Puoi ripristinare i dati fittizi in qualsiasi momento.",
        $("view")
      );
    return;
  }
  if (ui.section === "data") {
    if (ui.snapshot.demo) {
      renderOfflineStorage();
      return;
    }
    renderMirrorImport();
    el("hr", void 0, $("view")).className = "mirror-import-separator";
    el(
      "p",
      "Backup completo JSON: prima dell’importazione vedrai le quantità e potrai salvare una copia dell’archivio attuale.",
      $("view")
    );
    const file = el("input", void 0, $("view"));
    file.type = "file";
    file.accept = ".json";
    file.setAttribute("aria-label", "Backup JSON da importare");
    const report = el("pre", void 0, $("view"));
    let pending, backedUp = false;
    const backup = button(
      "Scarica backup attuale",
      () => {
        download(ui.snapshot.state);
        backedUp = true;
        apply.disabled = !pending;
      },
      $("view")
    );
    const apply = button(
      "Importa dati verificati",
      async () => {
        if (!pending) return;
        if (ui.snapshot.capabilities?.beta === true && !backedUp) {
          download(ui.snapshot.state);
          backedUp = true;
        }
        if (!backedUp) return;
        await write("import", { state: pending });
      },
      $("view")
    );
    apply.disabled = true;
    file.onchange = async () => {
      pending = void 0;
      apply.disabled = true;
      try {
        const f = file.files[0];
        if (!f) return;
        if (f.size > 10 * 1024 * 1024) throw Error("File oltre 10 MB");
        const json = JSON.parse(await f.text());
        const required = [
          "users",
          "courses",
          "campaigns",
          "memberships",
          "enrollments",
          "lessons",
          "attendance",
          "payments"
        ];
        if (required.some((k) => !Array.isArray(json[k]))) throw Error("Formato backup non valido");
        pending = json;
        report.textContent = required.map((k) => `${names[k]}: ${json[k].length}`).join("\n");
        apply.disabled = ui.snapshot.capabilities?.beta === true ? false : !backedUp;
      } catch (e) {
        report.textContent = e.message;
      }
    };
    return;
  }
  if (ui.section === "profile") {
    const me = ui.snapshot.state.users.find((u) => u.id === ui.snapshot.actor.id);
    if (!me) return;
    detailProfile(me);
    return;
  }
  if (ui.section === "dues") {
    renderDues();
    return;
  }
  if (ui.section === "documents") {
    renderDocuments();
    return;
  }
  if (ui.section === "lessons") {
    renderCalendar();
    return;
  }
  if (ui.section === "guide") {
    renderGuide();
    return;
  }
  if (ui.section === "ledger" && ui.snapshot.actor.ruolo === "Amministratore" && !ui.snapshot.demo) {
    renderImportedFinance(true);
    return;
  }
  if (ui.section === "outgoings" && ui.snapshot.actor.ruolo === "Amministratore") {
    renderOutgoings();
    return;
  }
  if (ui.section === "accountant" && ui.snapshot.actor.ruolo === "Amministratore") {
    renderAccountant();
    return;
  }
  if (ui.section === "live" && ui.snapshot.actor.ruolo === "Amministratore") {
    renderLive();
    return;
  }
  if (ui.section === "finance") {
    if (ui.snapshot.demo) {
      renderOfflineFinance().catch((e) => $("status").textContent = e.message);
      return;
    }
    renderImportedFinance();
    return;
  }
  if (ui.section === "communications") {
    renderComposer();
    const outbox = el("article", void 0, $("view"));
    outbox.className = "comm-panel comm-outbox";
    const head = el("div", void 0, outbox);
    head.className = "comm-head comm-head-row";
    const headText = el("div", void 0, head);
    el("h2", "Bozze e promemoria", headText);
    el(
      "p",
      "Le rate stimate non generano promemoria. Nessuna email viene inviata durante la preparazione delle bozze. Gli invii con esito incerto richiedono una verifica nel servizio email.",
      headText
    );
    button("Prepara promemoria dei piani registrati", () => write("reminders", {}), head).className = "comm-btn-secondary";
    const rows = ui.snapshot.state.outbox || [];
    if (!rows.length) el("p", "Nessuna bozza in coda.", outbox).className = "comm-empty";
    const list = el("div", void 0, outbox);
    list.className = "comm-drafts";
    for (const row of rows) {
      const card = el("article", void 0, list);
      card.className = "comm-draft";
      const top = el("div", void 0, card);
      top.className = "comm-draft-top";
      el("h3", row.oggetto || row.tipo, top);
      const tone = row.stato === "Bozza" ? "draft" : /error|incert/i.test(row.stato || "") ? "warn" : /inviat/i.test(row.stato || "") ? "sent" : "neutral";
      const stato = el("span", row.stato, top);
      stato.className = "comm-status comm-status-" + tone;
      el("p", "Destinatario: " + row.email, card).className = "comm-draft-to";
      el("p", row.testo, card).className = "comm-draft-text";
      for (const attempt of row.tentativi || [])
        el("p", attempt.data + " · " + attempt.stato + " · " + (attempt.nota || ""), card).className = "comm-draft-attempt";
      if (["Bozza", "Errore configurazione"].includes(row.stato))
        button(
          ui.snapshot.demo ? "Simula invio · nessuna email" : row.stato === "Bozza" ? "Invia questa bozza" : "Riprova dopo la configurazione",
          async () => {
            await write("send-draft", { id: row.id });
            const latest = ui.snapshot.state.outbox.find((r) => r.id === row.id);
            $("status").textContent = latest?.stato || "Stato aggiornato";
          },
          card
        ).className = "comm-btn-primary comm-btn-small";
    }
    return;
  }
  if (ui.section === "courses" && ui.snapshot.actor.ruolo === "Amministratore" && ui.adminCourseId) {
    const course = ui.snapshot.state.courses.find((c) => c.id === ui.adminCourseId);
    if (course) {
      renderAdminCoursePage(course);
      return;
    }
    ui.adminCourseId = null;
  }
  if (ui.section === "courses" && ui.snapshot.actor.ruolo === "Docente") {
    renderTeacherCourses();
    return;
  }
  if (ui.section === "courses" && ui.snapshot.actor.ruolo === "Membro") {
    if (!ui.snapshot.capabilities.newEnrollments)
      el(
        "p",
        "Nuove iscrizioni sospese fino alla riconciliazione delle iscrizioni importate.",
        $("view")
      ).className = "notice";
    const today5 = (/* @__PURE__ */ new Date()).toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
    for (const c of ui.snapshot.state.courses) {
      const card = el("article", void 0, $("view"));
      card.className = "student-course-card";
      el("h3", c.nome, card);
      el("p", [c.sede, c.giorni, c.orario].filter(Boolean).join(" · "), card);
      const existing = ui.snapshot.state.enrollments.some((e) => e.corso === c.id);
      const start = today5 < c.inizio ? c.inizio : today5;
      const hasCard = !c.tessera || ui.snapshot.state.memberships.some(
        (m) => m.stato === "Attiva" && ui.snapshot.state.campaigns.some(
          (cp) => cp.id === m.campagna && cp.inizio <= start && cp.fine >= start
        )
      );
      const select3 = el("select", void 0, card);
      for (const [label2, amount] of [
        ["Mensile", c.mensile],
        ["Annuale (3 rate)", c.treRate],
        ["Annuale (1 rata)", c.annuale]
      ])
        if (Number(amount) > 0) {
          const o = el(
            "option",
            label2 + " · " + Number(amount).toLocaleString("it-IT", { style: "currency", currency: "EUR" }),
            select3
          );
          o.value = label2;
        }
      select3.setAttribute("aria-label", "Piano per " + c.nome);
      if (existing) {
        select3.disabled = true;
        el("p", "Sei già iscritto a questo corso.", card).className = "course-status";
      } else if (c.tessera && !hasCard) {
        select3.disabled = true;
        el("p", "Per questo corso serve una tessera attiva alla data di iscrizione.", card).className = "course-status";
      } else if (!select3.options.length) {
        el("p", "Quote da verificare: iscrizione online non disponibile.", card).className = "course-status";
      }
      const join = button(
        existing ? "Già iscritto" : c.tessera && !hasCard ? "Tessera richiesta" : "Iscriviti",
        () => write("enroll", { corso: c.id, piano: select3.value }),
        card
      );
      join.disabled = existing || !ui.snapshot.capabilities.newEnrollments || !select3.options.length || !hasCard;
    }
    return;
  }
  if (ui.section === "payments" && ui.snapshot.demo && ui.snapshot.actor.ruolo === "Membro") {
    renderOfflinePayments();
    return;
  }
  if (ui.section === "payments") {
    if (ui.snapshot.actor.ruolo === "Amministratore" && ui.snapshot.capabilities?.beta === true) {
      const testPanel = el("section", void 0, $("view"));
      testPanel.className = "beta-test-panel";
      el("h3", "Collaudo Stripe Sandbox", testPanel);
      el("p", "Pagamento isolato da 1,00 €: il webhook registrerà il movimento come test, senza usare carte o fondi reali.", testPanel);
      if (ui.snapshot.state.testAccess) {
        button(
          "Avvia checkout Stripe Sandbox · 1 €",
          async () => {
            try {
              const r = await api("beta-stripe-test-checkout", { revision: ui.snapshot.revision });
              location.assign(r.url);
            } catch (e) {
              $("status").textContent = "Checkout non creato: " + e.message;
            }
          },
          testPanel
        ).className = "btn-primary";
      } else {
        button("Crea prima l'accesso studente test", () => goTo("operations"), testPanel).className = "btn-secondary";
      }
    }
    if (ui.snapshot.actor.ruolo === "Docente") renderTeacherCashReport();
    if (ui.snapshot.state.payments.length) {
      el("h2", "Storico pagamenti", $("view"));
      table(ui.snapshot.state.payments);
    } else {
      el("p", "Nessun pagamento registrato.", $("view"));
      if (["Amministratore", "Docente"].includes(ui.snapshot.actor.ruolo)) paymentOverview();
    }
    if (ui.snapshot.actor.ruolo === "Membro") {
      el("h2", "Rate da pagare", $("view"));
      for (const e of ui.snapshot.state.enrollments) {
        const due = ui.snapshot.dues.find((r) => r.id === e.id), card = el("article", void 0, $("view"));
        card.className = "payment-card";
        el("h3", ref("courses", e.corso), card);
        if (!due?.available) {
          el("p", due?.reason || "Piano da verificare.", card);
          continue;
        }
        el("p", "Versato " + money(due.totalPaid) + " · Residuo " + money(due.remaining), card);
        if (due.next && due.source === "Registrato" && due.next.remaining > 0) {
          el("p", "Prossima rata " + due.next.data + " · " + money(due.next.remaining), card);
          button(
            "Paga " + money(due.next.remaining),
            async () => {
              const r = await api("checkout", { iscrizione: e.id, revision: ui.snapshot.revision });
              location.assign(r.result.url);
            },
            card
          );
        } else
          el(
            "p",
            due.remaining === 0 ? "Piano completamente saldato." : "Il piano deve essere verificato prima del pagamento online.",
            card
          );
      }
      return;
    }
    if (!ui.snapshot.state.enrollments.length) {
      el("p", "Nessuna iscrizione disponibile per registrare un pagamento.", $("view"));
      return;
    }
    const form = el("form", void 0, $("view"));
    form.className = "payment-entry-form";
    const en = el("select", void 0, form);
    en.setAttribute("aria-label", "Iscrizione da saldare");
    for (const e of ui.snapshot.state.enrollments) {
      const o = el("option", ref("users", e.utente) + " · " + ref("courses", e.corso), en);
      o.value = e.id;
    }
    const amount = el("input", void 0, form);
    amount.type = "number";
    amount.step = "0.01";
    amount.min = "0.01";
    amount.required = true;
    amount.setAttribute("aria-label", "Importo pagamento");
    amount.placeholder = "Importo €";
    const method = el("select", void 0, form);
    method.setAttribute("aria-label", "Metodo di pagamento");
    ["Contanti", "Bonifico"].forEach((m) => el("option", m, method));
    el("button", "Registra pagamento", form).type = "submit";
    let requestId2 = crypto.randomUUID();
    form.onsubmit = (e) => {
      e.preventDefault();
      write("payment", { iscrizione: en.value, importo: Number(amount.value), metodo: method.value, requestId: requestId2 }).then(() => requestId2 = crypto.randomUUID()).catch((e2) => $("status").textContent = e2.message);
    };
    return;
  }
  if (ui.section === "attendance") {
    el("p", "Clicca una casella: vuota → Presente (verde) → Assente (giallo ocra) → di nuovo vuota. Le presenze non compilate non contano come assenze.", $("view")).className = "notice";
    const state = ui.snapshot.state;
    const dates = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value || "") ? value.split("-").reverse().join("/") : value || "Da verificare";
    const courseIds = [...new Set(state.lessons.filter((l) => l.stato !== "Annullata").map((l) => l.corso))];
    for (const courseId of courseIds) {
      const course = state.courses.find((c) => c.id === courseId) || {};
      const lessons = state.lessons.filter((l) => l.corso === courseId && l.stato !== "Annullata").sort((a, b) => String(a.data).localeCompare(String(b.data)));
      const enrollments = state.enrollments.filter((e) => e.corso === courseId && !e.sospesa);
      const card = el("article", void 0, $("view"));
      card.className = "attendance-register-card";
      const info = el("div", void 0, card);
      info.className = "attendance-course-info";
      el("h2", course.nome || courseId, info);
      const summary = el("div", void 0, info);
      summary.className = "attendance-course-summary";
      el("span", "📍 Sede: " + (course.sede || "Da verificare"), summary);
      el("span", "🎓 Anno: " + (course.anno || "Da verificare"), summary);
      el("span", "👥 Iscritti: " + enrollments.length + (course.posti ? " / " + course.posti : ""), summary);
      el("span", "📅 Inizio: " + dates(course.inizio), summary);
      el("span", "📅 Fine: " + dates(course.fine), summary);
      el("span", "🕒 " + [course.giorni, course.orario].filter(Boolean).join(" · "), summary);
      const register = el("div", void 0, card);
      register.className = "attendance-register-body";
      el("h3", "Registro Presenze", register);
      const wrap = el("div", void 0, register);
      wrap.className = "table attendance-matrix";
      wrap.tabIndex = 0;
      wrap.setAttribute("role", "region");
      wrap.setAttribute("aria-label", "Registro presenze " + (course.nome || courseId) + " (scorrevole)");
      wrap.dataset.attendanceScroll = "presenze-" + courseId;
      const t = el("table", void 0, wrap);
      const header = el("tr", void 0, el("thead", void 0, t));
      const studentHead = el("th", "Iscritto", header);
      studentHead.scope = "col";
      for (const lesson of lessons) {
        const th = el("th", void 0, header);
        th.scope = "col";
        const pieces = dates(lesson.data).split("/");
        el("strong", pieces.slice(0, 2).join("/"), th);
        el("small", pieces[2] || "", th);
      }
      const tbody = el("tbody", void 0, t);
      for (const enrollment of enrollments) {
        const row = el("tr", void 0, tbody);
        const name = ref("users", enrollment.utente);
        const nameCell = el("th", name, row);
        nameCell.scope = "row";
        for (const lesson of lessons) {
          const cell = el("td", void 0, row);
          const mark = state.attendance.find((a) => a.lezione === lesson.id && a.iscrizione === enrollment.id);
          attendanceToggle(cell, { lesson, enrollment, mark, name, dateLabel: dates(lesson.data) });
        }
      }
      if (!enrollments.length) el("p", "Nessun allievo iscritto al corso.", register);
      const foot = el("div", void 0, register);
      foot.className = "attendance-register-footer";
      attendanceLegend(foot, el);
      if (ui.snapshot.actor.ruolo === "Amministratore" || ui.snapshot.actor.ruolo === "Docente")
        button("+ Aggiungi data", () => editor("lessons", { corso: courseId }), foot);
    }
    if (!courseIds.length) el("p", "Nessuna lezione disponibile.", $("view"));
    return;
  }
  if (editable[ui.section] && (ui.snapshot.actor.ruolo === "Amministratore" || ui.section === "lessons" && ui.snapshot.actor.ruolo === "Docente") && (ui.section !== "users" || ui.snapshot.capabilities?.registryEdit === true))
    button("Aggiungi", () => editor(ui.section, {}), $("toolbar"));
  if (ui.section === "courses" && ui.snapshot.actor.ruolo === "Amministratore")
    ui.snapshot.state.courses = ui.snapshot.state.courses.filter((c) => !c.cestinato);
  const search = el("input", void 0, $("toolbar"));
  search.type = "search";
  search.placeholder = "Cerca in tutti i campi";
  search.setAttribute("aria-label", "Cerca");
  const draw = () => {
    $("view").replaceChildren();
    let rows = (ui.snapshot.state[ui.section] || []).filter(
      (r) => Object.entries(r).map(([k, v]) => formatValue(ui.snapshot.state, k, v)).join(" ").toLowerCase().includes(search.value.toLowerCase())
    );
    if (ui.snapshot.actor.ruolo === "Amministratore" && ["users", "courses"].includes(ui.section))
      rows = applyClassFilters($("view"), ui.section, rows, draw);
    table(rows);
  };
  search.oninput = draw;
  if (ui.snapshot.actor.ruolo === "Amministratore" && ui.section === "users")
    button(
      "↓ Esporta CSV",
      () => {
        const rows = ui.snapshot.state.users.filter(
          (r) => Object.entries(r).map(([k, v]) => formatValue(ui.snapshot.state, k, v)).join(" ").toLowerCase().includes(search.value.toLowerCase())
        );
        const keys = ["nome", "email", "ruolo", "anno", "telefono", "taglia"];
        const cell = (v) => '"' + String(v ?? "").replace(/^[=+@-]/, "'$&").replaceAll('"', '""') + '"';
        downloadText(
          "\uFEFF" + [
            keys.map((k) => labels[k] || k).map(cell).join(";"),
            ...rows.map((r) => keys.map((k) => cell(r[k])).join(";"))
          ].join("\r\n"),
          "artyou-utenti.csv",
          "text/csv;charset=utf-8"
        );
      },
      $("toolbar")
    );
  draw();
}
var init_content = __esm({
  "public/ui/content.js"() {
    init_member_portal();
    init_fields();
    init_state();
    init_attendance_toggle();
    init_calendar();
    init_communications();
    init_core();
    init_courses();
    init_dues2();
    init_editor();
    init_finance();
    init_guide2();
    init_memberships2();
    init_nav();
    init_operations();
    init_render();
    init_reports2();
    init_sync();
    init_outgoings();
    init_accountant();
    init_live();
    init_teacher_cash_report();
    init_payments();
    init_class_filters();
  }
});

// public/ui/render.js
function applyConsultationControls() {
  if (!ui.snapshot?.capabilities?.consultation) return;
  for (const root of [$("view"), $("toolbar"), $("detail-body")]) {
    for (const form of root.querySelectorAll("form")) {
      if (root === $("view") && ["data", "reports", "cardCheck"].includes(ui.section)) continue;
      for (const input of form.querySelectorAll("input,select,textarea,button")) {
        input.disabled = true;
        input.title = consultationMessage;
      }
    }
    for (const select3 of root.querySelectorAll("select"))
      if (/write\(/.test(String(select3.onchange))) {
        select3.disabled = true;
        select3.title = consultationMessage;
      }
  }
}
function render() {
  try {
    renderContent();
  } finally {
    $("consultation-notice").hidden = ui.snapshot?.capabilities?.consultation !== true;
    const teacher = ui.snapshot?.actor?.ruolo === "Docente";
    document.body.classList.toggle("teacher-screen", teacher);
    document.body.dataset.teacherTopic = teacher ? ui.section : "";
    if (teacher) {
      const topics = {
        Presenze: "attendance",
        Calendario: "lessons",
        "Calendario corsi": "lessons",
        Pagamenti: "payments",
        "Apri corso": "courses"
      };
      for (const b of $("view").querySelectorAll("button")) {
        const topic = topics[b.textContent.trim()];
        if (topic) b.dataset.topic = topic;
      }
      for (const [i, card] of [...$("view").querySelectorAll(":scope > .stats > article")].entries())
        card.dataset.topic = (ui.section === "overview" ? ["courses", "enrollments", "payments"] : ["courses", "enrollments", "attendance"])[i % 3];
    }
    applyConsultationControls();
  }
}
var init_render = __esm({
  "public/ui/render.js"() {
    init_consultation();
    init_state();
    init_content();
    init_core();
  }
});

// public/ui/session.js
async function load() {
  ui.snapshot = await api("state");
  lastLoad = Date.now();
  if (ui.activeRole && ui.snapshot.actor.ruolo !== ui.activeRole) {
    ui.snapshot = void 0;
    throw Error("Questa area non è consentita per il tuo account. Scegli l’area corretta.");
  }
  $("consultation-notice").hidden = Boolean(ui.snapshot.demo) || ui.snapshot.capabilities?.consultation === false;
  $("login").hidden = true;
  $("workspace").hidden = false;
  $("logout").hidden = false;
  $("identity").textContent = ui.snapshot.actor.nome + " · " + ui.snapshot.actor.ruolo;
  renderNav();
  const role2 = ui.snapshot.actor.ruolo;
  if (!ui.landed && (role2 === "Amministratore" || role2 === "Docente") && ui.section === "overview") {
    ui.section = "courses";
    if (role2 === "Docente") ui.teacherAutoOpen = true;
    history.replaceState(null, "", location.pathname + location.search + "#courses");
  }
  if (role2 === "Amministratore" && ui.section === "overview") ui.section = "users";
  ui.landed = true;
  render();
}
async function refresh({ force = false } = {}) {
  if (!ui.snapshot) return;
  const active = document.activeElement;
  const busy = $("detail")?.open || active && active !== document.body && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName);
  if (busy && !force) return;
  if (!force && Date.now() - lastLoad < 5e3) return;
  lastLoad = Date.now();
  const before = ui.snapshot.revision;
  ui.snapshot = await api("state");
  if (force || ui.snapshot.revision !== before) render();
}
function startAutoRefresh() {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") refresh().catch(() => {
    });
  });
  setInterval(() => {
    if (document.visibilityState === "visible") refresh().catch(() => {
    });
  }, 6e4);
}
var lastLoad;
var init_session = __esm({
  "public/ui/session.js"() {
    init_state();
    init_core();
    init_nav();
    init_render();
    lastLoad = 0;
  }
});

// public/ui/nav.js
function renderNav() {
  $("nav").replaceChildren();
  const role2 = ui.snapshot.actor.ruolo, allowed2 = role2 === "Amministratore" ? Object.keys(names) : role2 === "Docente" ? [
    "overview",
    "courses",
    "enrollments",
    "lessons",
    "attendance",
    "payments",
    "reports",
    "dues",
    "documents",
    "cardCheck",
    "profile",
    "guide"
  ] : [
    "overview",
    "courses",
    "memberships",
    "enrollments",
    "lessons",
    "payments",
    "dues",
    "documents",
    "cardCheck",
    "profile",
    "trials",
    "guide"
  ];
  if (role2 === "Amministratore" && ui.snapshot.capabilities?.legacyMirrorEnabled !== true) {
    for (const kind of ["sync", "reconcile"]) {
      const index = allowed2.indexOf(kind);
      if (index >= 0) allowed2.splice(index, 1);
    }
  }
  if (!allowed2.includes(ui.section)) ui.section = "overview";
  const primary = role2 === "Docente" ? ["overview", "courses", "lessons", "attendance", "payments", "profile"] : role2 === "Membro" ? ["overview", "courses", "enrollments", "lessons", "memberships", "profile"] : allowed2;
  for (const kind of allowed2) {
    const memberNames = {
      overview: "Area socio",
      courses: "Elenco Corsi",
      enrollments: "Le mie iscrizioni",
      lessons: "Il mio calendario",
      memberships: "Tesseramento",
      payments: "I miei pagamenti"
    };
    const link = el("a", role2 === "Membro" ? memberNames[kind] || names[kind] : names[kind], $("nav"));
    link.href = "#" + kind;
    link.dataset.kind = kind;
    link.classList.toggle("role-primary-tab", role2 !== "Amministratore" && primary.includes(kind));
    link.classList.toggle("role-secondary-tab", role2 !== "Amministratore" && !primary.includes(kind));
    link.onclick = () => {
      ui.section = kind;
      location.hash = kind;
      render();
    };
  }
  if (role2 !== "Amministratore") {
    const more = el("select", void 0, $("nav"));
    more.id = "role-more";
    more.setAttribute("aria-label", "Altre funzioni");
    const first = el("option", "Altre funzioni…", more);
    first.value = "";
    for (const kind of allowed2.filter((k) => !primary.includes(k)).sort((a, b) => names[a].localeCompare(names[b], "it", { sensitivity: "base" }))) {
      const option = el("option", names[kind], more);
      option.value = kind;
    }
    more.value = primary.includes(ui.section) ? "" : ui.section;
    more.onchange = () => {
      if (more.value) {
        ui.section = more.value;
        location.hash = ui.section;
        render();
      }
    };
  }
}
function adminIcon(kind, parent) {
  const svg2 = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg2.setAttribute("viewBox", "0 0 24 24");
  svg2.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(svg2.namespaceURI, "path");
  path.setAttribute("d", adminIcons[kind] || adminIcons.operations);
  svg2.append(path);
  parent.append(svg2);
}
function goTo(kind) {
  ui.section = kind;
  location.hash = kind;
  render();
}
function betaEmptyImportCta(parent) {
  if (ui.snapshot?.capabilities?.beta !== true || ui.snapshot.state.users.length || ui.snapshot.state.courses.length)
    return;
  const card = el("section", void 0, parent);
  card.className = "beta-empty-import";
  el("strong", "Beta pronta, archivio ancora vuoto", card);
  el(
    "span",
    "Carica il backup verificato per iniziare i test con utenti, corsi, lezioni e movimenti reali copiati nell’ambiente isolato.",
    card
  );
  const go = button("Carica dati Beta", () => goTo("data"), card);
  go.className = "btn-primary";
}
function renderAdminShell() {
  const admin = ui.snapshot.actor.ruolo === "Amministratore";
  document.body.classList.toggle("admin-screen", admin);
  if (!admin) $("admin-more")?.remove();
  let dashboard = $("admin-dashboard");
  if (!dashboard) {
    dashboard = el("div");
    dashboard.id = "admin-dashboard";
    $("workspace").before(dashboard);
  }
  dashboard.hidden = !admin || !["users", "overview"].includes(ui.section);
  dashboard.replaceChildren();
  let links = $("header-links");
  if (!links) {
    links = el("div", void 0, document.querySelector("header"));
    links.id = "header-links";
  }
  links.replaceChildren();
  if (!ui.snapshot.demo && ui.snapshot.actor.ruoli?.length > 1) {
    const select3 = el("select", void 0, links);
    select3.setAttribute("aria-label", "Vista di accesso");
    for (const role2 of ui.snapshot.actor.ruoli) el("option", "Vista " + role2, select3).value = role2;
    select3.value = ui.snapshot.actor.ruolo;
    select3.onchange = async () => {
      const previous = ui.activeRole;
      select3.disabled = true;
      ui.activeRole = select3.value;
      ui.section = "overview";
      ui.landed = false;
      try {
        await load();
      } catch (error) {
        ui.activeRole = previous;
        select3.value = ui.snapshot.actor.ruolo;
        $("status").textContent = error.message;
      } finally {
        select3.disabled = false;
      }
    };
  }
  if (ui.snapshot.actor.ruolo === "Membro") {
    button("Tutorial", () => goTo("guide"), links);
    button("Calendario", () => goTo("lessons"), links);
    const menu = el("details", void 0, links);
    menu.className = "member-header-menu";
    el("summary", "Corsi", menu);
    const menuItems = el("div", void 0, menu);
    menuItems.className = "school-menu-items";
    for (const [kind, label2] of [
      ["trials", "Lezioni di Prova"],
      ["courses", "Elenco Corsi"],
      ["enrollments", "Miei Corsi"]
    ])
      button(label2, () => goTo(kind), menuItems);
    const profile = button(
      ui.snapshot.actor.nome.split(" ").map((v) => v[0]).slice(0, 2).join("").toUpperCase(),
      () => goTo("profile"),
      links
    );
    profile.className = "profile-avatar";
    profile.setAttribute("aria-label", "Il mio profilo");
  }
  if (ui.snapshot.actor.ruolo === "Docente") {
    for (const [kind, label2] of [
      ["guide", "Tutorial"],
      ["lessons", "Calendario"],
      ["courses", "Corsi"]
    ]) {
      const shortcut = button(label2, () => goTo(kind), links);
      shortcut.dataset.topic = kind;
    }
    const profile = button(
      ui.snapshot.actor.nome.split(" ").map((v) => v[0]).slice(0, 2).join("").toUpperCase(),
      () => goTo("profile"),
      links
    );
    profile.className = "profile-avatar";
    profile.dataset.topic = "profile";
    profile.setAttribute("aria-label", "Il mio profilo");
  }
  if (admin) {
    button("Tutorial", () => goTo("guide"), links);
    button("Amministrazione", () => goTo("users"), links);
    const profile = button(
      ui.snapshot.actor.nome.split(" ").map((v) => v[0]).slice(0, 2).join("").toUpperCase(),
      () => goTo("profile"),
      links
    );
    profile.className = "profile-avatar";
    profile.setAttribute("aria-label", "Il mio profilo");
    el("h1", "Pannello Amministrazione", dashboard);
    const grid = el("div", void 0, dashboard);
    grid.className = "admin-tiles";
    const state = ui.snapshot.state;
    for (const [kind, label2, value, tone] of [
      ["users", "Utenti", state.users.length, "forest"],
      ["memberships", "Tesserati", state.memberships.length, "olive"],
      ["courses", "Corsi", state.courses.length, "red"],
      ["payments", "Pagamenti", state.payments.length, "orange"],
      ["finance", "Gestione Finanziaria", null, "forest"],
      ["communications", "Comunicazioni", null, "red"],
      ["reports", "Reportistica", null, "olive"],
      ["sync", "Sincronizzazione", null, "forest"],
      ["operations", "Avanzate", null, "orange"],
      ["outgoings", "Uscite", null, "red"],
      ["accountant", "Commercialista", null, "olive"],
      ["live", "Live operazioni", null, "orange"]
    ]) {
      const tile = button("", () => goTo(kind), grid);
      tile.className = "admin-tile " + tone + (value === null ? " feature-tile" : "");
      tile.setAttribute("aria-label", label2 + (value === null ? "" : ": " + value));
      adminIcon(kind, tile);
      const content = el("span", void 0, tile);
      if (value !== null) el("strong", String(value), content);
      el("span", label2, content);
    }
    const primary = [
      "users",
      "memberships",
      "campaigns",
      "courses",
      "payments",
      "outgoings",
      "accountant",
      "live",
      "profile"
    ];
    for (const a of $("nav").querySelectorAll("a")) {
      const kind = a.hash.slice(1);
      a.style.order = String(primary.includes(kind) ? primary.indexOf(kind) : 10);
      a.classList.toggle("secondary-tab", !primary.includes(kind));
      a.classList.toggle("primary-admin-tab", primary.includes(kind));
      let label2 = names[kind] || a.textContent;
      if (kind === "campaigns") label2 = "Campagne di Tesseramento";
      if (kind === "payments") label2 = "Pagamenti Corsi";
      if (primary.includes(kind)) {
        a.replaceChildren();
        adminIcon(kind, a);
        const span = el("span", label2.replace("Tesseramento", "Tessera­mento"), a);
        span.className = "admin-nav-label";
        a.setAttribute("aria-label", label2);
        if (kind === "live") {
          a.classList.add("live-tab");
          el("span", "", a).className = "live-dot";
        }
      } else a.textContent = label2;
    }
    let more = $("admin-more");
    if (more) more.remove();
    more = el("select", void 0, $("nav"));
    more.id = "admin-more";
    more.setAttribute("aria-label", "Altre funzioni amministrative");
    el("option", "Altre funzioni…", more).value = "";
    for (const kind of Object.keys(names).filter((k) => !primary.includes(k)).sort((a, b) => names[a].localeCompare(names[b], "it", { sensitivity: "base" }))) {
      const o = el("option", names[kind], more);
      o.value = kind;
    }
    more.value = primary.includes(ui.section) ? "" : ui.section;
    more.onchange = () => {
      if (more.value) goTo(more.value);
    };
  }
}
function adminUsersTable(rows) {
  const wrap = el("div", void 0, $("view"));
  wrap.className = "table admin-user-table";
  const t = el("table", void 0, wrap);
  const head = el("thead", void 0, t), h = el("tr", void 0, head);
  for (const title of ["Nome", "Ruolo", "Anno di Corso", "Classi", "Foto", "Azioni"]) el("th", title, h);
  const body = el("tbody", void 0, t);
  for (const row of rows) {
    const tr = el("tr", void 0, body), name = el("td", void 0, tr);
    el("span", row.nome || "Nome non disponibile", name);
    el("small", row.email || "Email non disponibile", name);
    const role2 = el("span", row.ruolo, el("td", void 0, tr));
    role2.className = "role-badge " + (row.ruolo === "Amministratore" ? "admin" : row.ruolo === "Docente" ? "teacher" : "member");
    const year2 = el("span", row.anno || "N/A", el("td", void 0, tr));
    year2.className = "year-badge";
    const classes = el("td", void 0, tr);
    classes.className = "user-classes";
    const groups = userGroups(ui.snapshot.state, row);
    for (const c of groups.courses) {
      const badge2 = el("span", c.nome, classes);
      badge2.className = "course-type-badge " + courseCategory(c).key;
      badge2.title = [c.sede, c.giorni].filter(Boolean).join(" · ");
    }
    if (!groups.courses.length) el("span", "—", classes).className = "user-classes-empty";
    el("td", row.foto ? "Sì" : "—", tr);
    const actions = el("td", void 0, tr);
    actions.className = "user-actions";
    const view = button("◉", () => detail(row), actions);
    view.setAttribute("aria-label", "Dettaglio di " + row.nome);
    view.title = "Dettaglio";
    if (ui.snapshot.capabilities?.registryEdit === true) {
      const edit = button("✎", () => editor("users", row), actions);
      edit.setAttribute("aria-label", "Modifica " + row.nome);
      edit.title = "Modifica";
    }
    const docs = button("⌕", () => goTo("documents"), actions);
    docs.setAttribute("aria-label", "Apri gestione documenti");
    docs.title = "Documenti";
  }
  if (!rows.length) el("p", "Nessun utente trovato.", wrap);
}
var names, adminIcons;
var init_nav = __esm({
  "public/ui/nav.js"() {
    init_access_roles();
    init_session();
    init_state();
    init_core();
    init_editor();
    init_render();
    init_class_groups();
    names = {
      overview: "Panoramica",
      users: "Utenti",
      courses: "Corsi",
      memberships: "Tesserati",
      campaigns: "Campagne",
      enrollments: "Iscrizioni",
      lessons: "Calendario",
      attendance: "Presenze",
      payments: "Pagamenti",
      dues: "Scadenziario e saldi",
      documents: "Documenti",
      ledger: "Movimenti",
      reports: "Report operativi",
      teacherReports: "Report docenti importati",
      finance: "Finanza",
      outgoings: "Uscite",
      accountant: "Commercialista",
      live: "Live",
      communications: "Comunicazioni",
      operations: "Avanzate",
      beta: "Collaudo Beta",
      sync: "Confronto InfinityMundi",
      quality: "Controlli archivio",
      reconcile: "Da riconciliare",
      data: "Importazione e backup",
      cardCheck: "Verifica tessera",
      guide: "Tutorial",
      profile: "Il mio profilo",
      trials: "Lezioni di Prova"
    };
    adminIcons = {
      users: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M16 3a4 4 0 0 1 0 8M22 21v-2a4 4 0 0 0-3-3.87M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0",
      memberships: "M9 6V2h6v4M3 6h18v16H3zM7 11h3M7 16h3M14 11h4M14 16h4",
      campaigns: "M6 2h9l3 3v17H6zM14 2v4h4M9 11h6M9 15h6",
      courses: "m2 9 10-6 10 6-10 6zM5 11v7l7 4 7-4v-7M22 9v9",
      payments: "M3 4h18v16H3zM3 9h18",
      profile: "M20 21a8 8 0 0 0-16 0M12 13a4 4 0 1 0 0-8 4 4 0 0 0 0 8",
      finance: "m2 7 10-5 10 5zM5 10v9M10 10v9M15 10v9M20 10v9M2 22h20",
      communications: "M3 3h18v15H8l-5 4zM7 7h10M7 11h10",
      reports: "M3 3h18v18H3zM7 16v-5M12 16V7M17 16v-3",
      operations: "M3 6h18M3 12h18M3 18h18M8 3v6M16 9v6M10 15v6",
      outgoings: "M3 7h15v13H3zM18 10h3v7h-3M7 3h11v4M15 13.5h.01M12 2l-3 3 3 3",
      accountant: "M6 2h9l3 3v17H6zM14 2v4h4M9 10h6M9 14h6M9 18h3",
      live: "M2 12h4l3-8 4 16 3-8h6"
    };
  }
});

// public/ui/editor.js
function editor(kind, row = {}) {
  $("detail-body").replaceChildren();
  $("detail-title").textContent = (row.id ? "Modifica" : "Aggiungi") + " · " + names[kind];
  const form = el("form", void 0, $("detail-body"));
  const values = {};
  const controlTypes = {};
  const error = el("p");
  error.setAttribute("role", "alert");
  for (const key2 of editable[kind]) {
    const label2 = el("label", labels[key2] || key2, form);
    let opts = options[key2];
    if (key2 === "stato")
      opts = kind === "courses" ? ["Bozza", "Pubblicato", "Chiuso"] : kind === "campaigns" ? ["Bozza", "Pubblicata", "Chiusa"] : ["In attesa", "Attiva", "Sospesa"];
    const related = relationKinds[key2] ? referenceOptions(ui.snapshot.state, key2) : null;
    const tag = opts || related ? "select" : key2 === "descrizione" ? "textarea" : "input";
    const input = el(tag, void 0, label2);
    let controlType = tag === "input" ? "text" : tag;
    if (opts || related) {
      const entries = related || opts.map((value) => ({ value, label: value || "Non specificato" }));
      if (related) {
        const empty = el("option", key2 === "docente" ? "Da assegnare" : "Seleziona…", input);
        empty.value = "";
      }
      for (const entry of entries) {
        const o = el("option", entry.label, input);
        o.value = entry.value;
      }
    } else if (tag === "input") {
      controlType = ["tessera", "sospesa"].includes(key2) ? "checkbox" : ["posti", "mensile", "treRate", "annuale", "importo"].includes(key2) ? "number" : ["inizio", "fine", "data"].includes(key2) ? "date" : key2 === "orario" ? "time" : key2 === "email" ? "email" : key2 === "telefono" ? "tel" : "text";
      input.type = controlType;
      if (controlType === "number") {
        input.min = "0";
        input.step = key2 === "posti" ? "1" : "0.01";
      }
    }
    input.value = row[key2] ?? (key2 === "ruolo" ? "Membro" : key2 === "valuta" ? "EUR" : "");
    if (controlType === "checkbox") input.checked = Boolean(row[key2]);
    input.required = ![
      "docente",
      "anno",
      "telefono",
      "taglia",
      "descrizione",
      "tessera",
      "sospesa",
      "mensile",
      "treRate",
      "annuale",
      "orario",
      "giorni"
    ].includes(key2);
    values[key2] = input;
    controlTypes[key2] = controlType;
  }
  form.append(error);
  const save = el("button", "Salva", form);
  save.type = "submit";
  form.onsubmit = async (e) => {
    e.preventDefault();
    save.disabled = true;
    const record = { ...row };
    for (const [key2, input] of Object.entries(values))
      record[key2] = controlTypes[key2] === "checkbox" ? input.checked : controlTypes[key2] === "number" ? input.value === "" ? null : Number(input.value) : input.value;
    try {
      await write("records/" + kind, { record });
      $("detail").close();
    } catch (e2) {
      error.textContent = e2.message;
    } finally {
      save.disabled = false;
    }
  };
  $("detail").showModal();
}
function detailProfile(me, parent = $("view")) {
  const admin = ui.snapshot?.actor?.ruolo === "Amministratore" && parent === $("view");
  const teacher = ui.snapshot?.actor?.ruolo === "Docente" && parent === $("view");
  if (admin || teacher) {
    parent.classList.add("admin-profile-page");
    const shell = el("section", void 0, parent);
    shell.className = "admin-profile-shell";
    const hero = el("div", void 0, shell);
    hero.className = "admin-profile-hero";
    const avatar = el(
      "div",
      (me.nome || "A").split(" ").map((v) => v[0]).filter(Boolean).slice(0, 2).join("").toUpperCase(),
      hero
    );
    avatar.className = "admin-profile-avatar";
    const identity = el("div", void 0, hero);
    identity.className = "admin-profile-identity";
    el("span", teacher ? "Profilo docente" : "Profilo amministratore", identity).className = "admin-profile-eyebrow";
    el("h2", me.nome || "Amministratore", identity);
    el("p", me.email || "Email non disponibile", identity);
    const badge2 = el("span", me.ruolo || "Amministratore", hero);
    badge2.className = "admin-profile-role";
    const card = el("article", void 0, shell);
    card.className = "admin-profile-card";
    const head = el("div", void 0, card);
    head.className = "admin-profile-card-head";
    el("h3", "Dati personali", head);
    el(
      "p",
      ui.snapshot.capabilities?.consultation ? "Dati importati dalla scuola · modifiche sospese in modalità consultazione." : "Aggiorna le informazioni di contatto e la taglia associata al profilo.",
      head
    );
    const form2 = el("form", void 0, card);
    form2.className = "admin-profile-form";
    const phoneLabel2 = el("label", void 0, form2);
    el("span", "Telefono", phoneLabel2);
    const phone2 = el("input", void 0, phoneLabel2);
    phone2.type = "tel";
    phone2.value = me.telefono || "";
    phone2.placeholder = "Numero di telefono";
    const sizeLabel2 = el("label", void 0, form2);
    el("span", "Taglia maglietta", sizeLabel2);
    const size2 = el("select", void 0, sizeLabel2);
    for (const v of options.taglia) {
      const o = el("option", v || "Non specificata", size2);
      o.value = v;
    }
    size2.value = me.taglia || "";
    const meta = el("div", void 0, form2);
    meta.className = "admin-profile-meta";
    el("span", "Ruolo", meta);
    el("strong", me.ruolo || "Amministratore", meta);
    const actions = el("div", void 0, form2);
    actions.className = "admin-profile-actions";
    const save = el("button", "Salva modifiche", actions);
    save.type = "submit";
    save.className = "admin-profile-save";
    form2.onsubmit = (e) => {
      e.preventDefault();
      write("profile", { telefono: phone2.value, taglia: size2.value }).catch(
        (e2) => $("status").textContent = e2.message
      );
    };
    return;
  }
  el("p", me.nome + " · " + me.email, parent);
  const form = el("form", void 0, parent);
  const phoneLabel = el("label", "Telefono", form), phone = el("input", void 0, phoneLabel);
  phone.type = "tel";
  phone.value = me.telefono || "";
  const sizeLabel = el("label", "Taglia maglietta", form), size = el("select", void 0, sizeLabel);
  for (const v of options.taglia) {
    const o = el("option", v || "Non specificata", size);
    o.value = v;
  }
  size.value = me.taglia || "";
  el("button", "Salva profilo", form).type = "submit";
  form.onsubmit = (e) => {
    e.preventDefault();
    write("profile", { telefono: phone.value, taglia: size.value }).catch(
      (e2) => $("status").textContent = e2.message
    );
  };
}
var editable;
var init_editor = __esm({
  "public/ui/editor.js"() {
    init_fields();
    init_state();
    init_core();
    init_nav();
    editable = {
      users: ["nome", "email", "ruolo", "anno", "telefono", "taglia"],
      courses: [
        "nome",
        "sede",
        "anno",
        "posti",
        "tessera",
        "descrizione",
        "inizio",
        "fine",
        "orario",
        "mensile",
        "treRate",
        "annuale",
        "giorni",
        "stato",
        "docente"
      ],
      campaigns: ["nome", "descrizione", "importo", "valuta", "inizio", "fine", "stato"],
      memberships: ["utente", "campagna", "numero", "stato"],
      enrollments: ["utente", "corso", "piano", "inizio", "sospesa"],
      lessons: ["corso", "data"]
    };
  }
});

// public/ui/courses.js
function openAdminCourse(course, focus = "") {
  ui.adminCourseId = course.id;
  ui.adminCourseFocus = focus;
  render();
  requestAnimationFrame(() => {
    if (focus) {
      const target = document.querySelector('[data-course-section="' + focus + '"]');
      if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  });
}
function courseDuplicate(course) {
  const name = "COPIA - " + course.nome;
  if (!confirm(
    'Duplicare il corso "' + course.nome + '"? Verrà creato "' + name + '" senza iscritti e in stato Bozza.'
  ))
    return;
  return write("course-action", { action: "duplicate", id: course.id });
}
function courseTrash(course) {
  if (!confirm(
    'Cestinare "' + course.nome + '"? Il corso verrà chiuso e nascosto dall’elenco operativo, mantenendo lo storico.'
  ))
    return;
  return write("course-action", { action: "trash", id: course.id });
}
function addCourseParticipant(course) {
  $("detail-title").textContent = "Aggiungi Partecipante al Corso";
  $("detail-body").replaceChildren();
  const root = $("detail-body");
  const info = el("div", void 0, root);
  info.className = "participant-course-info";
  el("h3", "Informazioni Corso", info);
  for (const [label2, value] of [
    ["Nome", course.nome],
    ["Sede", course.sede || "—"],
    ["Docente", course.docente ? ref("users", course.docente) : "Da assegnare"],
    ["Data inizio", course.inizio || "—"],
    ["Data fine", course.fine || "—"],
    [
      "Posti disponibili",
      Math.max(
        0,
        Number(course.posti || 0) - ui.snapshot.state.enrollments.filter((e) => e.corso === course.id && !e.sospesa).length
      )
    ],
    ["Tessera associativa", course.tessera ? "Richiesta" : "Non richiesta"]
  ]) {
    const p = el("p", void 0, info);
    el("strong", label2 + ": ", p);
    p.append(document.createTextNode(String(value)));
  }
  const form = el("form", void 0, root);
  form.className = "participant-course-form";
  const userLabel = el("label", "Seleziona Utente", form), user = el("select", void 0, userLabel);
  const enrolledIds = new Set(
    ui.snapshot.state.enrollments.filter((e) => e.corso === course.id).map((e) => e.utente)
  );
  const candidates = ui.snapshot.state.users.filter((u) => u.ruolo === "Membro" && !enrolledIds.has(u.id));
  el("option", "Seleziona Utente", user).value = "";
  for (const u of candidates) {
    const o = el("option", u.nome + " · " + u.email, user);
    o.value = u.id;
  }
  user.required = true;
  const planLabel = el("label", "Seleziona Piano di Pagamento", form), plan = el("select", void 0, planLabel);
  for (const [label2, amount] of [
    ["Mensile", course.mensile],
    ["Annuale (3 rate)", course.treRate],
    ["Annuale (1 rata)", course.annuale]
  ])
    if (Number(amount) > 0) {
      const o = el("option", label2 + " · €" + Number(amount), plan);
      o.value = label2;
    }
  const startLabel = el("label", "Iscrizione valida a partire da", form), start = el("input", void 0, startLabel);
  start.type = "date";
  start.min = course.inizio || "";
  start.max = course.fine || "";
  start.value = course.inizio || "";
  start.required = true;
  const actions = el("div", void 0, form);
  actions.className = "participant-course-actions";
  button("Annulla", () => $("detail").close(), actions).className = "participant-cancel";
  const save = el("button", "Iscrivi", actions);
  save.type = "submit";
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    save.disabled = true;
    try {
      await write("records/enrollments", {
        record: {
          utente: user.value,
          corso: course.id,
          piano: plan.value,
          inizio: start.value,
          sospesa: false
        }
      });
      $("detail").close();
    } catch (err) {
      $("status").textContent = err.message;
    } finally {
      save.disabled = false;
    }
  };
  $("detail").showModal();
}
function showCourseEnrollmentDetail(course, e, due) {
  $("detail-title").textContent = "Dettaglio Iscrizione";
  $("detail-body").replaceChildren();
  const root = $("detail-body"), user = ui.snapshot.state.users.find((u) => u.id === e.utente), payments = ui.snapshot.state.payments.filter((p) => p.iscrizione === e.id).sort((a, b) => String(b.data || "").localeCompare(String(a.data || "")));
  const intro = el("div", void 0, root);
  intro.className = "course-enrollment-person";
  el("strong", user?.nome || ref("users", e.utente), intro);
  if (user?.email) el("span", user.email, intro);
  const summary = el("div", void 0, root);
  summary.className = "course-payment-summary";
  el("strong", "Riepilogo Stato Pagamenti", summary);
  const badges = el("div", void 0, summary);
  badges.className = "course-payment-summary-badges";
  const paidCount = due?.available ? due.rows.filter((r) => r.remaining === 0).length : payments.length;
  const lateCount = due?.available ? due.rows.filter(
    (r) => r.status === "Scaduta" || r.status === "In ritardo" || r.remaining > 0 && r.data < (/* @__PURE__ */ new Date()).toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" })
  ).length : 0;
  el("span", "Pagate: " + paidCount, badges).className = "ifm-pay-status ok";
  el("span", "In ritardo: " + lateCount, badges).className = "ifm-pay-status " + (lateCount ? "late" : "ok");
  const table2 = el("div", void 0, root);
  table2.className = "course-enrollment-detail-grid";
  const next = due?.available ? due.rows.find((r) => r.remaining > 0) : null;
  for (const [label2, value] of [
    ["Metodo Pagamento", e.piano || "—"],
    [
      "Stato Pagamento",
      due?.available && due.remaining === 0 ? "Pagato" : due?.available ? "Da pagare" : "Da verificare"
    ],
    ["Importo", due?.available ? money(due.expected) : "—"],
    ["Iscritto a partire da", e.inizio || "—"],
    ["Prossima Scadenza Pagamento", next?.data || "Completato"],
    ["Rate", due?.available ? paidCount + "/" + due.rows.length : "—"]
  ]) {
    const row = el("div", void 0, table2);
    el("span", label2, row);
    el("strong", String(value), row);
  }
  el("h4", "Storico Pagamenti:", root);
  const history2 = el("div", void 0, root);
  history2.className = "course-payment-history";
  if (!payments.length) el("p", "Nessun pagamento registrato.", history2);
  for (const p of payments) {
    const item = el("div", void 0, history2);
    const text2 = el("div", void 0, item);
    el(
      "strong",
      "Iscrizione - " + Number(p.importo || 0).toLocaleString("it-IT", { style: "currency", currency: "EUR" }),
      text2
    );
    el("small", "Registrato il: " + (p.data || "—"), text2);
    if (p.note) el("small", p.note, text2);
    el("span", p.metodo || "—", item).className = "payment-method-badge";
  }
  renderReminderSection(root, e);
  $("detail").showModal();
}
function registerCoursePayment(course, e, due) {
  $("detail-title").textContent = "€  Registra Pagamento";
  $("detail-body").replaceChildren();
  const root = $("detail-body"), name = ref("users", e.utente), next = due?.available ? due.rows.find((r) => r.remaining > 0) : null;
  const fallback = e.piano === "Mensile" ? Number(course.mensile || 0) : e.piano === "Annuale (3 rate)" ? Number(course.treRate || 0) : Number(course.annuale || 0);
  const defaultAmount = next ? next.remaining / 100 : fallback;
  const top = el("div", void 0, root);
  top.className = "manual-payment-intro";
  const p1 = el("p", void 0, top);
  el("strong", "Membro: ", p1);
  p1.append(document.createTextNode(name));
  const p2 = el("p", void 0, top);
  el("strong", "Importo da pagare: ", p2);
  p2.append(
    document.createTextNode(defaultAmount.toLocaleString("it-IT", { style: "currency", currency: "EUR" }))
  );
  const form = el("form", void 0, root);
  form.className = "manual-course-payment-form";
  const methodLabel = el("label", "Tipo di Pagamento", form), method = el("select", void 0, methodLabel);
  for (const v of ["Contanti", "Bonifico"]) el("option", v, method);
  const customLine = el("label", void 0, form);
  customLine.className = "manual-payment-toggle";
  const custom = el("input", void 0, customLine);
  custom.type = "checkbox";
  customLine.append(document.createTextNode(" Usa importo personalizzato"));
  const amountLabel = el("label", "Importo personalizzato (€)", form), amount = el("input", void 0, amountLabel);
  amount.type = "number";
  amount.min = "0.01";
  amount.step = "0.01";
  amount.value = defaultAmount ? String(defaultAmount) : "";
  amount.disabled = true;
  custom.onchange = () => {
    amount.disabled = !custom.checked;
    if (!custom.checked) amount.value = defaultAmount ? String(defaultAmount) : "";
  };
  const noteLabel = el("label", "Note (opzionale)", form), note = el("textarea", void 0, noteLabel);
  note.maxLength = 500;
  note.rows = 4;
  const counter = el("small", "0/500 caratteri", noteLabel);
  note.oninput = () => counter.textContent = note.value.length + "/500 caratteri";
  const actions = el("div", void 0, form);
  actions.className = "manual-payment-actions";
  button("Annulla", () => $("detail").close(), actions).className = "participant-cancel";
  const save = el("button", "€  Registra Pagamento", actions);
  save.type = "submit";
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    save.disabled = true;
    try {
      await write("payment", {
        iscrizione: e.id,
        importo: Number(custom.checked ? amount.value : defaultAmount),
        metodo: method.value,
        note: note.value
      });
      $("detail").close();
    } catch (err) {
      $("status").textContent = err.message;
    } finally {
      save.disabled = false;
    }
  };
  $("detail").showModal();
}
function renderAdminCoursePage(course) {
  $("title").hidden = true;
  const view = $("view");
  view.classList.add("ifm-course-page");
  const enrollments = ui.snapshot.state.enrollments.filter((e) => e.corso === course.id && !e.sospesa), lessons = ui.snapshot.state.lessons.filter((l) => l.corso === course.id && l.stato !== "Annullata").sort((a, b) => a.data.localeCompare(b.data)), attendance = ui.snapshot.state.attendance.filter(
    (a) => enrollments.some((e) => e.id === a.iscrizione) && lessons.some((l) => l.id === a.lezione)
  ), payments = ui.snapshot.state.payments.filter((p) => enrollments.some((e) => e.id === p.iscrizione));
  const head = el("div", void 0, view);
  head.className = "ifm-course-head";
  button(
    "← Corsi",
    () => {
      ui.adminCourseId = null;
      ui.adminCourseFocus = "";
      render();
    },
    head
  ).className = "ifm-back";
  const title = el("div", void 0, head);
  el("h2", course.nome, title);
  el("small", course.docente ? ref("users", course.docente) : "Da assegnare", head).className = "ifm-teacher-name";
  const mirror = el("span", "InfinityMundi · sola lettura", head);
  mirror.className = "mirror-readonly-badge";
  const info = el("article", void 0, view);
  info.className = "ifm-panel info";
  info.dataset.courseSection = "info";
  const ih = el("div", void 0, info);
  ih.className = "ifm-panel-title";
  el("strong", "ⓘ  Info Corso", ih);
  const badge2 = el("span", course.stato || "—", ih);
  badge2.className = "course-state " + String(course.stato || "").toLowerCase();
  const ig = el("div", void 0, info);
  ig.className = "ifm-info-grid";
  for (const [icon2, label2, value] of [
    ["⌖", "Sede", course.sede || "—"],
    ["⌂", "Anno di corso", course.anno || "—"],
    ["♟", "Posti", enrollments.length + "/" + (course.posti || "—")],
    ["▣", "Data inizio", course.inizio || "—"],
    ["▣", "Data fine", course.fine || "—"],
    ["▣", "Giorni", [course.giorni, course.orario].filter(Boolean).join(" · ") || "—"]
  ]) {
    const item = el("div", void 0, ig);
    el("span", icon2, item).className = "ifm-info-icon";
    const txt = el("div", void 0, item);
    el("small", label2, txt);
    el("strong", String(value), txt);
  }
  const reg = el("article", void 0, view);
  reg.className = "ifm-panel";
  reg.dataset.courseSection = "calendar";
  const rh = el("div", void 0, reg);
  rh.className = "ifm-panel-title";
  el("strong", "Registro Presenze", rh);
  if (enrollments.length && lessons.length) {
    const wrap2 = el("div", void 0, reg);
    wrap2.className = "ifm-scroll-table";
    const t2 = el("table", void 0, wrap2);
    t2.className = "ifm-attendance";
    const hr2 = el("tr", void 0, el("thead", void 0, t2));
    el("th", "Iscritto", hr2);
    for (const l of lessons) {
      const th = el("th", void 0, hr2);
      const d = /* @__PURE__ */ new Date(l.data + "T12:00:00Z");
      el("small", "🗑", th);
      el("strong", d.toLocaleDateString("it-IT", { day: "2-digit", month: "2-digit", timeZone: "UTC" }), th);
      el("small", String(d.getUTCFullYear()), th);
    }
    const body2 = el("tbody", void 0, t2);
    for (const e of enrollments) {
      const tr = el("tr", void 0, body2);
      el("th", ref("users", e.utente), tr);
      for (const l of lessons) {
        const td = el("td", void 0, tr), cb = el("input", void 0, td);
        cb.type = "checkbox";
        const mark = attendance.find((a) => a.lezione === l.id && a.iscrizione === e.id);
        cb.checked = mark?.presente === true;
        cb.onchange = () => write("attendance", { lezione: l.id, iscrizione: e.id, presente: cb.checked }).catch(
          (err) => $("status").textContent = err.message
        );
      }
    }
  } else {
    const empty = el("div", void 0, reg);
    empty.className = "ifm-empty-state";
    el(
      "strong",
      !enrollments.length ? "Nessun iscritto importato per questo corso" : "Nessuna data lezione inserita",
      empty
    );
    el(
      "span",
      !enrollments.length ? "Per visualizzare registro, pagamenti e presenze vanno collegate le iscrizioni reali della classe." : "Aggiungi le date del corso per iniziare il registro presenze.",
      empty
    );
  }
  button("+  Aggiungi Data", () => editor("lessons", { corso: course.id }), reg).className = "ifm-add-date";
  const visual = el("article", void 0, view);
  visual.className = "ifm-panel";
  visual.dataset.courseSection = "payments";
  const visualTitle = el("div", void 0, visual);
  visualTitle.className = "ifm-panel-title";
  el("strong", "Visuale Pagamenti", visualTitle);
  el("span", "Dati importati · non modificabili", visualTitle).className = "mirror-data-note";
  if (enrollments.length) {
    const wrap2 = el("div", void 0, visual);
    wrap2.className = "ifm-scroll-table";
    const t2 = el("table", void 0, wrap2);
    t2.className = "ifm-payment-visual";
    const months = [];
    for (let d = /* @__PURE__ */ new Date((course.inizio || "2026-10-01") + "T12:00:00Z"), end = /* @__PURE__ */ new Date((course.fine || course.inizio) + "T12:00:00Z"); d <= end && months.length < 12; d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1, 12)))
      months.push(d);
    const hr2 = el("tr", void 0, el("thead", void 0, t2));
    el("th", "Iscritto", hr2);
    months.forEach(
      (m) => el("th", m.toLocaleDateString("it-IT", { month: "short", year: "2-digit", timeZone: "UTC" }), hr2)
    );
    const body2 = el("tbody", void 0, t2);
    for (const e of enrollments) {
      const tr = el("tr", void 0, body2);
      el("th", ref("users", e.utente), tr);
      const due = ui.snapshot.dues?.find((r) => r.id === e.id);
      for (const m of months) {
        const td = el("td", void 0, tr);
        const rows = due?.available ? due.rows.filter((r) => {
          const d = /* @__PURE__ */ new Date(r.data + "T12:00:00Z");
          return d.getUTCFullYear() === m.getUTCFullYear() && d.getUTCMonth() === m.getUTCMonth();
        }) : [];
        if (rows.length) {
          const paid = rows.every((r) => r.remaining === 0);
          td.textContent = "●";
          td.className = paid ? "paid-month" : "due-month";
        }
      }
    }
  }
  const management = el("article", void 0, view);
  management.className = "ifm-panel";
  const managementTitle = el("div", void 0, management);
  managementTitle.className = "ifm-panel-title";
  el("strong", "Gestione Pagamenti", managementTitle);
  if (ui.snapshot.capabilities?.consultation)
    el("span", "Modalità consultazione · pagamenti disattivati", managementTitle).className = "mirror-data-note";
  const wrap = el("div", void 0, management);
  wrap.className = "ifm-scroll-table";
  const t = el("table", void 0, wrap);
  t.className = "ifm-payment-management";
  const hr = el("tr", void 0, el("thead", void 0, t));
  ["Iscritto", "Pagamento", "Importo", "Stato", "Azioni"].forEach((x) => el("th", x, hr));
  const body = el("tbody", void 0, t);
  for (const e of enrollments) {
    const due = ui.snapshot.dues?.find((r) => r.id === e.id), tr = el("tr", void 0, body);
    el("td", ref("users", e.utente), tr);
    el("td", e.piano || "—", tr);
    const next = due?.available ? due.rows.find((r) => r.remaining > 0) : null;
    const amount = next ? next.remaining / 100 : e.piano === "Mensile" ? course.mensile : e.piano === "Annuale (3 rate)" ? course.treRate : course.annuale;
    el(
      "td",
      amount ? Number(amount).toLocaleString("it-IT", { style: "currency", currency: "EUR" }) : "—",
      tr
    );
    const st = el("td", void 0, tr);
    const paid = due?.available && due.remaining === 0;
    const sb = el("span", paid ? "Pagato" : "Da Pagare", st);
    sb.className = "ifm-pay-status " + (paid ? "ok" : "due");
    const act = el("td", void 0, tr);
    act.className = "ifm-payment-actions";
    const eye = button("◉", () => showCourseEnrollmentDetail(course, e, due || {}), act);
    eye.title = "Dettaglio iscrizione";
    eye.setAttribute("aria-label", "Dettaglio iscrizione");
    const consultation = Boolean(ui.snapshot.capabilities?.consultation);
    if (!paid && !consultation) {
      const euro4 = button("€", () => registerCoursePayment(course, e, due || {}), act);
      euro4.title = "Registra pagamento";
      euro4.setAttribute("aria-label", "Registra pagamento di " + ref("users", e.utente));
      euro4.className = "ifm-euro-action";
    } else {
      const euro4 = el("span", "€", act);
      euro4.className = "ifm-euro-action disabled";
      euro4.title = paid ? "Quote saldate" : "Modalità consultazione: pagamenti disattivati";
    }
  }
}
function courseActionButton(kind, label2, fn, parent) {
  const action = button(label2, fn, parent);
  action.replaceChildren();
  action.className = "course-action course-action-" + kind;
  action.setAttribute("aria-label", label2);
  action.title = label2 + (action.disabled ? " · " + consultationMessage : "");
  const svg2 = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  for (const [name, value] of Object.entries({
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "2",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "aria-hidden": "true",
    focusable: "false"
  }))
    svg2.setAttribute(name, value);
  const path = document.createElementNS(svg2.namespaceURI, "path");
  path.setAttribute("d", courseActionPaths[kind]);
  svg2.append(path);
  action.append(svg2);
  return action;
}
function adminCoursesTable(rows) {
  const view = $("view");
  const wrap = el("div", void 0, view);
  wrap.className = "table admin-course-table";
  const t = el("table", void 0, wrap), thead = el("thead", void 0, t), h = el("tr", void 0, thead);
  for (const title of [
    "Categoria",
    "Corso",
    "Docente",
    "Sede",
    "Fine",
    "Capienza",
    "Stato",
    "Giorni",
    "Azioni"
  ])
    el("th", title, h);
  const body = el("tbody", void 0, t);
  for (const row of rows) {
    const cat = courseVisualCategory(row), tr = el("tr", void 0, body);
    tr.className = "course-row " + cat.key;
    const typeCell = el("td", void 0, tr);
    const badge2 = el("span", cat.label, typeCell);
    badge2.className = "course-type-badge " + cat.key;
    const name = el("td", void 0, tr);
    const courseLink = button(row.nome || "Corso senza nome", () => openAdminCourse(row), name);
    courseLink.className = "course-name-link";
    courseLink.setAttribute("aria-label", "Apri scheda corso " + (row.nome || ""));
    if (row.fonte) el("small", row.fonte, name);
    const teacher = el("td", void 0, tr);
    const teacherName = row.docente ? ref("users", row.docente) : "Da assegnare";
    const teacherBadge = el("span", teacherName, teacher);
    teacherBadge.className = "course-teacher-badge" + (row.docente ? "" : " unassigned");
    el("td", row.sede || "—", tr);
    el("td", row.fine || "—", tr);
    el("td", String(row.posti ?? "—"), tr);
    const state = el("td", void 0, tr);
    const stateBadge = el("span", row.stato || "—", state);
    stateBadge.className = "course-state " + String(row.stato || "").toLowerCase().replace(/\s+/g, "-");
    el("td", row.giorni || "—", tr);
    const actions = el("td", void 0, tr);
    actions.className = "course-actions";
    courseActionButton("edit", "Modifica corso", () => editor("courses", row), actions);
    courseActionButton("duplicate", "Duplica corso", () => courseDuplicate(row), actions);
    courseActionButton("calendar", "Calendario corso", () => openAdminCourse(row, "calendar"), actions);
    courseActionButton(
      "participant",
      "Aggiungi partecipante al corso",
      () => addCourseParticipant(row),
      actions
    );
    courseActionButton("trash", "Cestina corso", () => courseTrash(row), actions);
  }
  if (!rows.length) el("p", "Nessun corso disponibile.", wrap);
}
function memberCourseAction(course, parent) {
  if (ui.snapshot.capabilities?.consultation) {
    const note = el(
      "p",
      ui.snapshot.state.enrollments.some((e) => e.corso === course.id && e.utente === ui.snapshot.actor.id) ? "Già iscritto · consulta le tue iscrizioni" : "Iscrizioni gestite su InfinityMundi · copia in sola consultazione",
      parent
    );
    note.className = "course-status";
    return;
  }
  const today5 = (/* @__PURE__ */ new Date()).toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" }), existing = ui.snapshot.state.enrollments.some(
    (e) => e.corso === course.id && e.utente === ui.snapshot.actor.id
  ), start = today5 < course.inizio ? course.inizio : today5, hasCard = !course.tessera || ui.snapshot.state.memberships.some(
    (m) => m.stato === "Attiva" && ui.snapshot.state.campaigns.some(
      (cp) => cp.id === m.campagna && cp.inizio <= start && cp.fine >= start
    )
  );
  const select3 = el("select", void 0, parent);
  select3.setAttribute("aria-label", "Piano per " + course.nome);
  for (const [label2, value] of [
    ["Mensile", course.mensile],
    ["Annuale (3 rate)", course.treRate],
    ["Annuale (1 rata)", course.annuale]
  ])
    if (Number(value) > 0) el("option", label2 + " · " + money(Math.round(value * 100)), select3).value = label2;
  const full = course.disponibilita?.rimanenti === 0, closed = course.fine < today5;
  const join = button(
    existing ? "Già iscritto" : !hasCard ? "Tessera richiesta" : full ? "Corso completo" : closed ? "Corso terminato" : "Iscriviti",
    () => write("enroll", { corso: course.id, piano: select3.value }),
    parent
  );
  select3.disabled = join.disabled = existing || !hasCard || full || closed || !select3.options.length || !ui.snapshot.capabilities.newEnrollments;
}
var courseVisualCategory, courseActionPaths;
var init_courses = __esm({
  "public/ui/courses.js"() {
    init_payment_reminders();
    init_consultation();
    init_class_groups();
    init_state();
    init_core();
    init_editor();
    init_render();
    courseVisualCategory = courseCategory;
    courseActionPaths = {
      edit: "M16 3l5 5M3 21l5-1L21 7a2.12 2.12 0 0 0-3-3L5 17l-2 4Z",
      duplicate: "M9 9h12v12H9zM5 15H3V3h12v2",
      calendar: "M4 5h16v16H4zM8 3v4M16 3v4M4 10h16M8 14h2M14 14h2M8 18h2",
      participant: "M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0M2 21v-2a7 7 0 0 1 14 0v2M19 8v6M16 11h6",
      trash: "M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7"
    };
  }
});

// public/ui/core.js
function el(tag, text2, parent) {
  const e = document.createElement(tag);
  if (text2 !== void 0) e.textContent = text2;
  if (parent) parent.append(e);
  return e;
}
function button(label2, fn, parent) {
  const b = el("button", label2, parent);
  const consultationSafe = [
    "Attiva accesso verificato",
    "Genera codice di attivazione",
    "Importa dati verificati",
    "Crea accesso studente test",
    "Rigenera accesso studente test",
    "Elimina accesso test"
  ];
  if (ui.snapshot?.capabilities?.consultation && !consultationSafe.includes(label2) && (/write\(|editor\(|financeReconciliationDialog\(/.test(String(fn)) || /^(Nuovo|Nuova|Aggiungi|Crea |Iscriviti|Richiedi tessera|Paga |Registra |Salva |Sospendi|Invia |Riprova dopo|Ripristina |Simula )/.test(
    label2
  ))) {
    b.disabled = true;
    b.title = consultationMessage;
  }
  b.type = "button";
  b.onclick = async () => {
    const disabled = b.disabled;
    b.disabled = true;
    try {
      await fn();
    } catch (e) {
      $("status").textContent = e.message;
    } finally {
      if (b.isConnected) b.disabled = disabled;
    }
  };
  return b;
}
async function api(path, body) {
  if (body && ui.snapshot?.capabilities?.consultation && !consultationRequestAllowed("POST", "/api/" + path))
    throw Error(consultationMessage);
  let r;
  try {
    r = await fetch("/api/" + path, {
      method: body ? "POST" : "GET",
      headers: { ...body ? { "Content-Type": "application/json" } : {}, ...ui.activeRole ? { "X-Artyou-Role": ui.activeRole } : {} },
      body: body ? JSON.stringify(body) : void 0
    });
  } catch {
    throw Error("Connessione al gestionale non disponibile. Riprova tra poco.");
  }
  const raw = await r.text();
  let data;
  try {
    data = raw ? JSON.parse(raw) : {};
  } catch {
    data = {};
  }
  if (!r.ok)
    throw Error(
      data.error?.message || data.error || data.message || (r.status >= 500 ? "Servizio temporaneamente non disponibile. Riprova tra poco." : "Operazione non riuscita")
    );
  return data;
}
function detail(row) {
  $("detail-title").textContent = "Dettaglio · " + names[ui.section];
  $("detail-body").replaceChildren();
  const dl = el("dl", void 0, $("detail-body"));
  dl.className = "record-details";
  for (const [k, v] of Object.entries(row)) {
    el("dt", labels[k] || k, dl);
    el("dd", formatValue(ui.snapshot.state, k, v), dl);
  }
  $("detail").showModal();
}
function ref(k, id) {
  return ui.snapshot.state[k]?.find((r) => r.id === id)?.nome || id;
}
function enrollmentsTable(rows) {
  const groups = /* @__PURE__ */ new Map();
  for (const row of rows) {
    const courseId = row.corso || "";
    if (!groups.has(courseId)) groups.set(courseId, []);
    groups.get(courseId).push(row);
  }
  for (const [courseId, entries] of groups) {
    const card = el("article", void 0, $("view"));
    card.className = "enrollment-course-card";
    const head = el("div", void 0, card);
    head.className = "enrollment-course-heading";
    const course = ui.snapshot.state.courses.find((c) => c.id === courseId);
    const title = el("div", void 0, head);
    el("h2", course?.nome || courseId || "Corso da assegnare", title);
    if (course?.sede) el("p", "📍 " + course.sede, title);
    const count = el("span", entries.length + (entries.length === 1 ? " allievo" : " allievi"), head);
    count.className = "enrollment-count";
    const wrap = el("div", void 0, card);
    wrap.className = "table enrollment-table";
    const t = el("table", void 0, wrap);
    const header = el("tr", void 0, el("thead", void 0, t));
    for (const label2 of ["Allievo", "Pagamento", "Data inizio", "Stato", "Azioni"]) {
      const th = el("th", label2, header);
      th.scope = "col";
    }
    const body = el("tbody", void 0, t);
    for (const row of entries) {
      const tr = el("tr", void 0, body);
      const student = el("td", void 0, tr);
      el("strong", formatValue(ui.snapshot.state, "utente", row.utente), student);
      const planCell = el("td", void 0, tr);
      const plan = el("span", row.piano || "Da verificare", planCell);
      plan.className = "enrollment-badge " + (row.piano === "Mensile" ? "plan-monthly" : "plan-annual");
      const date = typeof row.inizio === "string" && /^\d{4}-\d{2}-\d{2}$/.test(row.inizio) ? row.inizio.split("-").reverse().join("/") : row.inizio || "Da verificare";
      el("td", date, tr);
      const statusCell = el("td", void 0, tr);
      const status = el("span", row.sospesa === true ? "Sospesa" : row.sospesa === false ? "Attiva" : "Da verificare", statusCell);
      status.className = "enrollment-badge " + (row.sospesa === true ? "is-suspended" : row.sospesa === false ? "is-active" : "is-unknown");
      const actions = el("td", void 0, tr);
      const details = button("Dettagli", () => detail(row), actions);
      details.setAttribute("aria-label", "Dettagli iscrizione " + formatValue(ui.snapshot.state, "utente", row.utente));
      if (ui.snapshot.actor.ruolo === "Amministratore" && editable.enrollments)
        button("Modifica", () => editor("enrollments", row), actions);
    }
  }
  if (!rows.length) el("p", "Nessuna iscrizione disponibile.", $("view"));
}
function table(rows) {
  if (ui.section === "enrollments") {
    enrollmentsTable(rows);
    return;
  }
  if (ui.section === "payments") {
    paymentsTable(rows);
    return;
  }
  if (ui.section === "users" && ui.snapshot.actor.ruolo === "Amministratore") {
    adminUsersTable(rows);
    return;
  }
  if (ui.section === "courses" && ui.snapshot.actor.ruolo === "Amministratore") {
    adminCoursesTable(rows);
    return;
  }
  const wrap = el("div", void 0, $("view"));
  wrap.className = "table";
  const t = el("table", void 0, wrap);
  const keys = [...new Set(rows.flatMap((r) => Object.keys(r)))].filter((k) => !["id", "sourceExports", "snapshot"].includes(k)).slice(0, 8);
  const h = el("tr", void 0, t);
  keys.forEach((k) => el("th", labels[k] || k, h));
  el("th", "Azioni", h);
  for (const r of rows) {
    const tr = el("tr", void 0, t);
    for (const k of keys) el("td", formatValue(ui.snapshot.state, k, r[k]), tr);
    const actions = el("td", void 0, tr);
    button("Dettaglio", () => detail(r), actions);
    if (editable[ui.section] && (ui.snapshot.actor.ruolo === "Amministratore" || ui.section === "lessons" && ui.snapshot.actor.ruolo === "Docente") && (ui.section !== "users" || ui.snapshot.capabilities?.registryEdit === true))
      button("Modifica", () => editor(ui.section, r), actions);
  }
  if (!rows.length) el("p", "Nessun dato disponibile.", wrap);
}
async function write(path, body) {
  await api(path, { ...body, revision: ui.snapshot.revision });
  await load();
  $("status").textContent = ui.snapshot.demo ? "Simulazione salvata solo in questa preview. Nessun invio o addebito reale." : "Salvato nel database.";
}
function formInput(form, label2, type, value) {
  const l = el("label", label2, form), input = el(type === "textarea" ? "textarea" : "input", void 0, l);
  if (type !== "textarea") input.type = type;
  input.value = value || "";
  input.required = true;
  return input;
}
function downloadText(content, name, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = el("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1e3);
}
function download(data, name = "artyou-backup.json") {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  const a = el("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1e3);
}
function labelScrollRegions(root) {
  for (const wrap of (root || document).querySelectorAll(".table,.ifm-scroll-table")) {
    if (wrap.hasAttribute("tabindex")) continue;
    wrap.tabIndex = 0;
    wrap.setAttribute("role", "region");
    const heading = wrap.closest("section,article,#view")?.querySelector("h1,h2,h3");
    wrap.setAttribute("aria-label", (heading?.textContent?.trim() || "Tabella") + " (scorrevole)");
  }
}
var $, resetToken, money;
var init_core = __esm({
  "public/ui/core.js"() {
    init_consultation();
    init_fields();
    init_state();
    init_courses();
    init_editor();
    init_nav();
    init_payments();
    init_session();
    $ = (id) => document.getElementById(id);
    resetToken = new URLSearchParams(location.search).get("token");
    money = (cents2) => (cents2 / 100).toLocaleString("it-IT", { style: "currency", currency: "EUR" });
  }
});

// public/app.js
var app_exports = {};
function syncPasswordConfirmation() {
  document.querySelectorAll("#registration-fields input, #registration-fields select").forEach((field) => {
    field.disabled = !ui.signup;
    field.required = ui.signup && field.dataset.required === "true";
  });
  $("registration-fields").hidden = !ui.signup;
  const emailLabel = $("auth-form").elements.email.closest("label");
  const passwordLabel = $("auth-form").elements.password.closest("label");
  if (ui.signup) {
    const grid = document.querySelector(".registration-grid");
    grid.children[1].after(emailLabel);
    grid.after(passwordLabel);
    passwordLabel.after(passwordConfirmLabel);
  } else {
    $("registration-fields").after(emailLabel);
    emailLabel.after(passwordLabel);
    passwordLabel.after(passwordConfirmLabel);
  }
  const photoField = $("auth-form").elements.photo;
  photoField.disabled = !ui.signup || !photoReleaseReady;
  if (!photoReleaseReady) photoField.checked = false;
  $("auth-form").querySelector('button[type="submit"]').disabled = ui.signup && !registrationReady;
  $("auth-form").elements.email.disabled = false;
  $("auth-form").elements.email.required = !resetToken;
  $("auth-form").elements.password.disabled = false;
  $("auth-form").elements.password.required = true;
  $("name-label").hidden = true;
  $("name-label").querySelector("input").disabled = true;
  $("login").querySelector("h1").textContent = resetToken ? "Imposta una nuova password" : ui.signup ? "Registrazione" : "Accedi ad Artyou";
  const enabled = Boolean(resetToken || ui.signup);
  passwordConfirmLabel.hidden = !enabled;
  passwordConfirmInput.disabled = !enabled;
  passwordConfirmInput.required = enabled;
  if (!enabled) passwordConfirmInput.value = "";
  $("auth-form").elements.password.autocomplete = enabled ? "new-password" : "current-password";
}
function authFeedback(message, kind = "info") {
  const status = $("auth-status");
  status.textContent = message;
  status.setAttribute("role", kind === "error" ? "alert" : "status");
  status.style.cssText = "padding:14px 16px;border:1px solid;border-radius:12px;font-weight:600;";
  status.style.background = kind === "error" ? "#fff1f0" : kind === "success" ? "#eaf7ee" : "#edf5ff";
  status.style.color = kind === "error" ? "#a12622" : kind === "success" ? "#17643a" : "#174f85";
  status.scrollIntoView({ block: "nearest" });
}
function showAuthNextStep(label2) {
  let link = $("auth-next-step");
  if (!link) {
    link = document.createElement("a");
    link.id = "auth-next-step";
    link.href = location.pathname;
    link.style.cssText = "display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:12px 22px;margin:12px 0;border-radius:12px;background:#17643a;color:#fff;text-decoration:none;font-weight:700;";
    $("auth-status").after(link);
  }
  link.textContent = label2;
}
var requestedArea, areaRoles, passwordConfirmLabel, passwordConfirmInput, registrationReady, photoReleaseReady, activationBox, consultationNotice, consultationObserver;
var init_app = __esm({
  "public/app.js"() {
    init_consultation();
    init_state();
    init_core();
    init_nav();
    init_render();
    init_session();
    requestedArea = new URLSearchParams(location.search).get("area");
    areaRoles = { amministratore: "Amministratore", docenti: "Docente", allievi: "Membro" };
    if (areaRoles[requestedArea]) ui.activeRole = areaRoles[requestedArea];
    $("access-area").value = requestedArea in areaRoles ? requestedArea : "";
    $("access-area").onchange = () => {
      const area = $("access-area").value;
      if (area === "piano-operativo") {
        location.href = "https://artyoubeta2691001.vercel.app/calendario-docenti/?accedi";
        return;
      }
      ui.activeRole = areaRoles[area] || "";
      const url = new URL(location.href);
      if (area) url.searchParams.set("area", area);
      else url.searchParams.delete("area");
      history.replaceState(null, "", url.pathname + url.search + url.hash);
    };
    passwordConfirmLabel = document.createElement("label");
    passwordConfirmLabel.id = "password-confirm-label";
    passwordConfirmLabel.append("Conferma password");
    passwordConfirmInput = document.createElement("input");
    passwordConfirmInput.name = "passwordConfirm";
    passwordConfirmInput.type = "password";
    passwordConfirmInput.autocomplete = "new-password";
    passwordConfirmInput.minLength = 12;
    passwordConfirmLabel.append(passwordConfirmInput);
    $("auth-form").elements.password.closest("label").after(passwordConfirmLabel);
    registrationReady = false;
    photoReleaseReady = false;
    syncPasswordConfirmation();
    activationBox = $("activation-box");
    if (activationBox) {
      activationBox.style.cssText = "margin:16px 0;padding:14px 16px;border:1px solid #9dc7e8;border-radius:12px;background:#edf6ff;color:#174f85;";
      const summary = activationBox.querySelector("summary");
      summary.style.cssText = "font-weight:700;font-size:17px;cursor:pointer;min-height:28px;";
      summary.textContent = "Ho ricevuto un codice di attivazione";
    }
    if ($("activation-form"))
      $("activation-form").onsubmit = async (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const f = new FormData(form);
        const st = $("activation-status");
        st.textContent = "Verifica in corso…";
        try {
          if (f.get("newPassword") !== f.get("confirmPassword"))
            throw new Error("Le due password non coincidono");
          await api("redeem-activation", {
            email: f.get("email"),
            code: f.get("code"),
            newPassword: f.get("newPassword"),
            confirmPassword: f.get("confirmPassword")
          });
          st.textContent = "Account attivato: accedi con la password che hai appena scelto.";
          form.reset();
        } catch (err) {
          st.textContent = err.message || "Codice non valido o scaduto";
        }
      };
    $("auth-form").onsubmit = async (e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      if (!ui.signup && !resetToken && !ui.activeRole) {
        authFeedback("Scegli l'area di accesso.", "error");
        $("access-area").focus();
        return;
      }
      if ((resetToken || ui.signup) && f.get("password") !== f.get("passwordConfirm")) {
        authFeedback("Le password non coincidono. Riscrivile uguali per confermare.", "error");
        passwordConfirmInput.focus();
        return;
      }
      const submit = e.currentTarget.querySelector('button[type="submit"]');
      const submitText = submit.textContent;
      submit.disabled = true;
      if (resetToken) {
        submit.textContent = "Salvataggio in corso…";
        authFeedback("Salvataggio della nuova password in corso…");
      }
      try {
        if (resetToken) {
          await api("auth/reset-password", { token: resetToken, newPassword: f.get("password") });
          authFeedback("✓ Password aggiornata con successo. Ora puoi accedere con la nuova password.", "success");
          $("auth-form").hidden = true;
          showAuthNextStep("Torna al login");
          history.replaceState(null, "", location.pathname);
          return;
        }
        await api(ui.signup ? "register" : "auth/sign-in/email", {
          email: f.get("email"),
          password: f.get("password"),
          ...ui.signup ? {
            firstName: f.get("firstName"),
            lastName: f.get("lastName"),
            phone: f.get("phone"),
            secondaryPhone: f.get("secondaryPhone"),
            size: f.get("size"),
            year: f.get("year"),
            passwordConfirm: f.get("passwordConfirm"),
            regulations: f.has("regulations"),
            privacy: f.has("privacy"),
            photo: f.has("photo")
          } : {},
          callbackURL: location.origin
        });
        if (ui.signup) {
          if (ui.betaEnvironment && !ui.emailDelivery) {
            ui.signup = false;
            syncPasswordConfirmation();
            $("name-label").hidden = true;
            $("auth-form").querySelector("button").textContent = "Accedi";
            $("register").textContent = "Registrati";
            await load();
            return;
          }
          $("auth-status").textContent = ui.emailDelivery ? "Ti abbiamo inviato un’email: apri il link per attivare l’account, poi accedi." : "Account creato. Accesso in attesa di verifica: gli invii email sono sospesi. Contatta l’amministratore per completare l’attivazione.";
          ui.signup = false;
          syncPasswordConfirmation();
          $("name-label").hidden = true;
          $("auth-form").querySelector("button").textContent = "Accedi";
          $("register").textContent = "Registrati";
          $("auth-form").elements.password.value = "";
        } else await load();
      } catch (err) {
        authFeedback(
          err.message === "Invalid email or password" ? "Email o password non valide. Usa le credenziali create per questa piattaforma." : err.message === "Invalid token" ? "Password non aggiornata: il link di recupero non è valido o è scaduto. Richiedi un nuovo link e apri l’email più recente." : err.message || "Salvataggio non riuscito. Riprova.",
          "error"
        );
        if (resetToken && err.message === "Invalid token") showAuthNextStep("Torna al login e richiedi un nuovo link");
      } finally {
        submit.disabled = false;
        submit.textContent = submitText;
      }
    };
    $("register").onclick = () => {
      ui.signup = !ui.signup;
      syncPasswordConfirmation();
      $("name-label").hidden = true;
      $("auth-form").querySelector("button").textContent = ui.signup ? "Registrati" : "Accedi";
      $("register").textContent = ui.signup ? "Torna al login" : "Registrati";
    };
    if (!resetToken && new URLSearchParams(location.search).has("registrazione") && !ui.signup) $("register").click();
    $("reset").onclick = async () => {
      if (!ui.emailDelivery) {
        $("auth-status").textContent = "Recupero password sospeso: gli invii email sono disattivati.";
        return;
      }
      try {
        const email = $("auth-form").elements.email.value;
        await api("auth/request-password-reset", { email, redirectTo: location.origin + "/" });
        $("auth-status").textContent = "Se l’account esiste, riceverai le istruzioni.";
      } catch (e) {
        $("auth-status").textContent = e.message;
      }
    };
    api("access-settings").then((settings) => {
      registrationReady = Boolean(settings.regulationsURL && settings.photoReleaseURL);
      photoReleaseReady = Boolean(settings.photoReleaseURL);
      for (const [id, url] of [["regulations-link", settings.regulationsURL], ["photo-release-link", settings.photoReleaseURL]]) {
        if (url) {
          $(id).href = url;
          $(id).removeAttribute("aria-disabled");
        }
      }
      $("registration-readiness").hidden = registrationReady;
      $("registration-readiness").textContent = !settings.regulationsURL ? "Scheda in preparazione: il regolamento deve essere collegato dall’amministrazione prima di inviare la registrazione." : "Scheda in preparazione: la liberatoria foto obbligatoria deve essere collegata dall’amministrazione prima di inviare la registrazione.";
      syncPasswordConfirmation();
      ui.emailDelivery = settings.emailEnabled === true;
      ui.betaEnvironment = settings.beta === true;
      $("consultation-notice").hidden = settings.consultation !== true;
      $("reset").disabled = !ui.emailDelivery;
      $("register").disabled = false;
      if (ui.betaEnvironment && ui.emailDelivery) {
        $("auth-notice").textContent = "Crea il tuo account: riceverai un’email con il link per attivarlo. Pagamenti reali disattivati.";
        $("register").title = "Crea account";
      } else if (ui.betaEnvironment) {
        $("auth-notice").textContent = "Beta operativa: crea il tuo account, poi attivalo con il codice che ti consegna l’amministrazione. Email e pagamenti reali sono disattivati.";
        $("register").title = "Crea account Beta";
      } else if (!ui.emailDelivery) {
        $("auth-notice").textContent = "Puoi creare il tuo account. Gli invii email sono sospesi: l’accesso resterà in attesa di verifica e il recupero password non è disponibile.";
        $("register").title = "Crea un account in attesa di verifica";
      }
    }).catch(() => {
    });
    $("logout").onclick = async () => {
      await api("auth/sign-out", {});
      location.reload();
    };
    $("close").onclick = () => $("detail").close();
    window.addEventListener("hashchange", () => {
      const next = location.hash.slice(1) || "overview";
      if (ui.snapshot && names[next] && next !== ui.section) {
        ui.section = next;
        render();
        refresh().catch(() => {
        });
      }
    });
    window.addEventListener("artyou-demo-role", (event) => {
      if (!ui.snapshot?.demo) return;
      ui.section = event.detail?.section || "overview";
      if ($("detail").open) $("detail").close();
      $("status").textContent = "";
      load().then(() => {
        history.replaceState(null, "", "#" + ui.section);
      }).catch((e) => $("status").textContent = e.message);
    });
    window.addEventListener("hashchange", () => {
      if (!ui.snapshot) return;
      const target = location.hash.slice(1);
      if (!target || target === ui.section) return;
      ui.section = target;
      renderNav();
      render();
      refresh().catch(() => {
      });
    });
    if (resetToken) {
      $("login").querySelector("h1").textContent = "Imposta una nuova password";
      const email = $("auth-form").elements.email;
      email.required = false;
      email.closest("label").hidden = true;
      $("auth-form").elements.password.autocomplete = "new-password";
      $("auth-form").querySelector("button").textContent = "Salva nuova password";
      $("register").hidden = true;
      $("reset").hidden = true;
    } else load().catch((e) => $("auth-status").textContent = e.message);
    startAutoRefresh();
    consultationNotice = el("aside", consultationMessage);
    consultationNotice.id = "consultation-notice";
    consultationNotice.hidden = true;
    consultationNotice.className = "consultation-notice";
    consultationNotice.setAttribute("role", "note");
    $("workspace").before(consultationNotice);
    consultationObserver = new MutationObserver(applyConsultationControls);
    for (const root of [$("view"), $("toolbar"), $("detail-body")])
      consultationObserver.observe(root, { childList: true, subtree: true });
    new MutationObserver(() => labelScrollRegions()).observe(document.body, { childList: true, subtree: true });
    labelScrollRegions();
  }
});

// public/demo-model.js
var ReplicaModel = /* @__PURE__ */ (() => {
  const seed = () => ({});
  const cents2 = (n) => Math.round(Number(n) * 100);
  const uid = () => globalThis.crypto?.randomUUID?.() || "demo-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
  function validate(kind, r, s) {
    if (kind === "courses") {
      if (!Number.isInteger(Number(r.posti)) || Number(r.posti) < 1) throw Error("Capienza non valida");
      if (r.fine < r.inizio) throw Error("Fine antecedente all’inizio");
    }
    if (["payments", "expenses", "refunds", "transfers"].includes(kind) && (!Number.isFinite(Number(r.importo)) || Number(r.importo) <= 0))
      throw Error("Importo deve essere positivo");
    if (kind === "campaigns" && Number(r.importo) < 0) throw Error("Importo negativo");
    if (kind === "memberships") {
      if (!s.users.some((u) => u.id === r.utente) || !s.campaigns.some((c) => c.id === r.campagna))
        throw Error("Utente o campagna non validi");
      if (s.memberships.some((x) => x.id !== r.id && x.utente === r.utente && x.campagna === r.campagna))
        throw Error("Tessera già assegnata");
    }
    if (kind === "enrollments") {
      const c = s.courses.find((x) => x.id === r.corso);
      if (c && c.mensile == null && c.treRate == null && c.annuale == null)
        throw Error("Prezzi da verificare prima dell’iscrizione");
      if (!c || !s.users.some((u) => u.id === r.utente)) throw Error("Corso o utente non valido");
      if (s.enrollments.some((e) => e.id !== r.id && e.utente === r.utente && e.corso === r.corso))
        throw Error("Iscrizione già presente");
      if (s.enrollments.filter((e) => e.id !== r.id && e.corso === r.corso && !e.sospesa).length >= Number(c.posti) && !r.sospesa)
        throw Error("Corso completo");
      if (c.tessera && !s.memberships.some(
        (m) => m.utente === r.utente && m.stato === "Attiva" && s.campaigns.some((a) => a.id === m.campagna && a.inizio <= r.inizio && a.fine >= r.inizio)
      ))
        throw Error("Serve tessera attiva alla data di iscrizione");
    }
    if (kind === "lessons") {
      const c = s.courses.find((c2) => c2.id === r.corso);
      if (!c || r.data < c.inizio || r.data > c.fine) throw Error("Data fuori dal periodo del corso");
      if (s.lessons.some((l) => l.id !== r.id && l.corso === r.corso && l.data === r.data))
        throw Error("Lezione già presente");
    }
    if (kind === "payments" && !s.enrollments.some((e) => e.id === r.iscrizione))
      throw Error("Iscrizione non valida");
  }
  function save(s, kind, r) {
    validate(kind, r, s);
    const i = s[kind].findIndex((x) => x.id === r.id);
    const value = { ...r, id: r.id || uid() };
    if (i < 0) s[kind].push(value);
    else s[kind][i] = value;
    s.audit.push({
      data: (/* @__PURE__ */ new Date()).toISOString(),
      azione: i < 0 ? "creazione" : "modifica",
      tipo: kind,
      id: value.id
    });
    return value;
  }
  function balance(s) {
    const incoming = s.payments.reduce((a, p) => a + cents2(p.importo), 0) + s.memberships.reduce(
      (a, m) => a + cents2(s.campaigns.find((c) => c.id === m.campagna)?.importo || 0),
      0
    );
    const outgoing = s.expenses.filter((e) => e.tipo === "Generale").reduce((a, e) => a + cents2(e.importo), 0);
    return { incoming, outgoing, net: incoming - outgoing };
  }
  function courseBalance(s, id) {
    const incoming = s.payments.filter((p) => s.enrollments.some((e) => e.id === p.iscrizione && e.corso === id)).reduce((a, p) => a + cents2(p.importo), 0);
    const expenses = s.expenses.filter((e) => e.tipo === "Per Corso" && (e.corsi || []).includes(id)).reduce((a, e) => a + cents2(e.importo) / (e.corsi.length || 1), 0);
    const c = s.courses.find((c2) => c2.id === id);
    const teacherRefunds = s.refunds.filter((r) => r.docente === c?.docente).reduce(
      (a, r) => a + cents2(r.importo) / Math.max(1, s.courses.filter((x) => x.docente === c.docente && x.stato === "Pubblicato").length),
      0
    );
    return {
      incoming,
      outgoing: Math.round(expenses + teacherRefunds),
      net: incoming - Math.round(expenses + teacherRefunds)
    };
  }
  function schedule(s, e) {
    const c = s.courses.find((c2) => c2.id === e.corso);
    if (!c) return [];
    const price = e.piano === "Annuale (3 rate)" ? c.treRate : e.piano === "Annuale (1 rata)" ? c.annuale : c.mensile;
    if (price == null || price === "") return [];
    let d = /* @__PURE__ */ new Date(e.inizio + "T12:00:00Z");
    const end = /* @__PURE__ */ new Date(c.fine + "T12:00:00Z");
    const out = [];
    const day = d.getUTCDate();
    const step = e.piano === "Annuale (3 rate)" ? 3 : e.piano === "Annuale (1 rata)" ? 12 : 1;
    const amount = e.piano === "Annuale (3 rate)" ? c.treRate : e.piano === "Annuale (1 rata)" ? c.annuale : c.mensile;
    while (d <= end && out.length < 120) {
      out.push({ data: d.toISOString().slice(0, 10), importo: amount });
      const month = d.getUTCMonth() + step;
      d = new Date(Date.UTC(d.getUTCFullYear(), month, 1, 12));
      d.setUTCDate(
        Math.min(day, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate())
      );
      if (e.piano === "Annuale (1 rata)" || e.piano === "Annuale (3 rate)" && out.length === 3) break;
    }
    return out;
  }
  function paymentReport(s, e, today5) {
    let budget = s.payments.filter((p) => p.iscrizione === e.id).reduce((a, p) => a + cents2(p.importo), 0);
    const rows = schedule(s, e).map((r) => {
      const due = cents2(r.importo);
      const paid = budget >= due;
      budget = Math.max(0, budget - due);
      return { ...r, paid };
    });
    return {
      paid: rows.filter((r) => r.paid).length,
      total: rows.length,
      late: rows.filter((r) => !r.paid && r.data < today5).length,
      next: rows.find((r) => !r.paid)?.data || "Completato"
    };
  }
  function archive(s, label2, cutoff) {
    const before = JSON.parse(JSON.stringify(s));
    before.archives = [];
    const rec = { id: uid(), nome: label2, data: cutoff, snapshot: before };
    s.archives.push(rec);
    const closed = s.courses.filter((c) => c.fine <= cutoff).map((c) => c.id);
    s.courses = s.courses.filter((c) => !closed.includes(c.id));
    const en = s.enrollments.filter((e) => closed.includes(e.corso)).map((e) => e.id);
    s.enrollments = s.enrollments.filter((e) => !en.includes(e.id));
    s.payments = s.payments.filter((p) => p.data > cutoff && !en.includes(p.iscrizione));
    s.lessons = s.lessons.filter((l) => !closed.includes(l.corso));
    s.attendance = s.attendance.filter((a) => s.lessons.some((l) => l.id === a.lezione));
    s.expenses = s.expenses.filter((e) => e.data > cutoff);
    s.refunds = s.refunds.filter((e) => e.data > cutoff);
    s.transfers = s.transfers.filter((e) => e.data > cutoff);
    s.memberships = s.memberships.filter((m) => s.campaigns.find((c) => c.id === m.campagna)?.fine > cutoff);
    return rec;
  }
  function prepareImport(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw Error("Backup JSON non valido");
    const collections = [
      "users",
      "courses",
      "campaigns",
      "memberships",
      "enrollments",
      "lessons",
      "attendance",
      "payments",
      "expenses",
      "refunds",
      "transfers",
      "drafts",
      "archives",
      "audit"
    ];
    const next = {};
    for (const k of collections) {
      if (!Array.isArray(raw[k])) throw Error("Collezione mancante: " + k);
      next[k] = JSON.parse(JSON.stringify(raw[k]));
    }
    for (const k of collections.filter((k2) => k2 !== "audit")) {
      const ids = /* @__PURE__ */ new Set();
      for (const r of next[k]) {
        if (!r || typeof r !== "object" || typeof r.id !== "string" || !r.id.trim())
          throw Error("ID non valido in " + k);
        if (ids.has(r.id)) throw Error("ID duplicato in " + k);
        ids.add(r.id);
      }
    }
    const exists = (k, id) => next[k].some((x) => x.id === id);
    const relation = (rows, field, kind, optional = false) => {
      for (const r of next[rows])
        if (!(optional && !r[field]) && !exists(kind, r[field]))
          throw Error("Collegamento mancante: " + rows + "." + field);
    };
    relation("courses", "docente", "users", true);
    relation("memberships", "utente", "users");
    relation("memberships", "campagna", "campaigns");
    relation("enrollments", "utente", "users");
    relation("enrollments", "corso", "courses");
    relation("lessons", "corso", "courses");
    relation("attendance", "lezione", "lessons");
    relation("attendance", "iscrizione", "enrollments");
    relation("payments", "iscrizione", "enrollments");
    relation("refunds", "docente", "users");
    relation("transfers", "docente", "users");
    for (const k of ["payments", "expenses", "refunds", "transfers"])
      for (const r of next[k])
        if (typeof r.importo !== "number" || !Number.isFinite(r.importo) || r.importo <= 0)
          throw Error("Importo non valido in " + k);
    for (const r of next.expenses)
      if (r.tipo === "Per Corso" && (!Array.isArray(r.corsi) || !r.corsi.length || r.corsi.some((id) => !exists("courses", id))))
        throw Error("Corsi spesa non validi");
    for (const r of next.courses)
      if (!Number.isInteger(r.posti) || r.posti < 1) throw Error("Capienza non valida");
    for (const k of ["ledger", "teacherReports"]) {
      if (raw[k] !== void 0 && !Array.isArray(raw[k])) throw Error("Collezione non valida: " + k);
      next[k] = JSON.parse(JSON.stringify(raw[k] || []));
    }
    for (const k of ["sourceExports", "importMetadata"])
      if (raw[k]) next[k] = JSON.parse(JSON.stringify(raw[k]));
    return next;
  }
  return { prepareImport, seed, cents: cents2, uid, save, balance, courseBalance, schedule, paymentReport, archive };
})();
var demo_model_default = ReplicaModel;

// public/demo-engine.js
init_demo_access();
init_dues();
init_money_sources();
init_rendiconto();
init_actions();
init_memberships();
init_reports();
init_quality();
init_offline_finance();

// public/offline-backup.js
init_offline_finance();
init_dues();
function offlineBackup(state) {
  return {
    format: "artyou-offline-demo",
    version: 1,
    createdAt: (/* @__PURE__ */ new Date()).toISOString(),
    state: structuredClone(state)
  };
}
function readOfflineBackup(backup) {
  if (backup?.format !== "artyou-offline-demo" || backup.version !== 1)
    throw Error("Seleziona un backup della versione offline");
  const s = backup.state;
  if (!s || !["a", "t1", "m1"].every((id) => s.users?.some((u) => u.id === id)) || s.users.some(
    (u) => !u.email?.endsWith("@example.test") || !["Membro", "Docente", "Amministratore"].includes(u.ruolo)
  ))
    throw Error("Il backup deve contenere solo account dimostrativi example.test");
  for (const [id, role2] of [
    ["a", "Amministratore"],
    ["t1", "Docente"],
    ["m1", "Membro"]
  ])
    if (s.users.find((u) => u.id === id).ruolo !== role2) throw Error("Ruoli della demo non validi");
  const parsed = demo_model_default.prepareImport(s);
  for (const name of ["payments", "expenses", "refunds", "transfers", "membershipPayments"])
    for (const row of s[name] || []) {
      financialAmount(row.importo);
      if (!validDate(row.data)) throw Error("Data finanziaria non valida");
    }
  for (const name of [
    "membershipPayments",
    "outbox",
    "documents",
    "documentRequirements",
    "ledgerDecisions"
  ]) {
    if (!Array.isArray(s[name] || [])) throw Error("Collezione non valida");
    parsed[name] = structuredClone(s[name] || []);
  }
  for (const p of parsed.membershipPayments)
    if (!parsed.memberships.some((m) => m.id === p.tessera))
      throw Error("Pagamento tessera senza riferimento");
  for (const d of parsed.documents)
    if (d.blobPath || d.url || d.demo !== true)
      throw Error("Allegati esterni non ammessi nel backup offline");
  offlineFinance(parsed, { ruolo: "Amministratore" });
  return parsed;
}

// public/demo-engine.js
init_memberships();
var demoReminderLog = /* @__PURE__ */ new Map();
var demoReminderAuto = /* @__PURE__ */ new Map();
function nextDemoSlot(date) {
  const day = ["05", "12", "20"].find((d) => d >= date.slice(8));
  if (day) return date.slice(0, 8) + day;
  const next = new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)), 5));
  return next.toISOString().slice(0, 10);
}
function demoReminders(state, actor, path, body) {
  allowed(actor, ["Amministratore"]);
  const target = body?.enrollment || decodeURIComponent(path.slice("payment-reminders/".length));
  const current = state.enrollments.find((e) => e.id === target);
  if (!current) throw Error("Iscrizione non trovata");
  const date = (/* @__PURE__ */ new Date()).toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
  if (path === "payment-reminders/auto") demoReminderAuto.set(target, body.enabled);
  const dues = enrollmentDues(state, current, date);
  const rows = dues.available ? dues.rows.filter((r) => r.data.slice(0, 7) === date.slice(0, 7)) : [];
  const due = rows.reduce((n, r) => n + r.remaining, 0);
  const user = state.users.find((u) => u.id === current.utente);
  const log = demoReminderLog.get(target) || [];
  let result;
  if (path === "payment-reminders/send") {
    if (!due) throw Error("Promemoria non inviabile: quota del mese già saldata");
    result = { status: "dry_run", mode: "dry-run" };
    log.unshift({
      kind: "reminder",
      at: (/* @__PURE__ */ new Date()).toISOString(),
      status: "dry_run",
      label: "Simulato (nessuna email)",
      reason: "Simulazione: nessuna email inviata",
      period: date.slice(0, 7),
      slot: "manual",
      trigger: "manual",
      mode: "dry-run",
      amountCents: due,
      attempts: 1,
      actor: actor.id,
      source: "admin"
    });
    demoReminderLog.set(target, log);
  }
  const auto = demoReminderAuto.get(target) ?? false;
  const overview = {
    today: date,
    period: date.slice(0, 7),
    amountDueCents: due,
    totalCents: due,
    dueDate: rows.find((r) => r.remaining > 0)?.data || null,
    paymentStatus: !rows.length ? "Nessuna quota questo mese" : due === 0 ? "Pagata" : "Non pagata",
    eligibleAuto: due > 0 && auto,
    eligibleManual: due > 0 && Boolean(user?.email),
    reasons: due > 0 ? [] : [{ code: "already_paid", label: "Quota del mese già saldata" }],
    autoEnabled: auto,
    autoSetting: { explicit: false },
    nextReminderDate: auto && due > 0 ? nextDemoSlot(date) : null,
    recipient: user?.email ? user.email.slice(0, 2) + "***@" + user.email.split("@")[1] : null,
    system: { killSwitchOn: true, mode: "dry-run", note: "Preview: nessuna email" },
    history: log
  };
  return path === "payment-reminders/send" ? { result, overview } : overview;
}
var demoRoles = { Amministratore: "a", Docente: "t1", Membro: "m1" };
var today = () => (/* @__PURE__ */ new Date()).toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
function demoSeed() {
  const date = today(), year2 = Number(date.slice(0, 4)) - (Number(date.slice(5, 7)) < 9 ? 1 : 0), start = year2 + "-09-01", end = year2 + 1 + "-08-31";
  const user = (id, nome, ruolo) => ({
    id,
    nome,
    email: id + "@example.test",
    ruolo,
    telefono: "",
    taglia: "M",
    anno: ruolo === "Membro" ? "1" : ""
  });
  const course = (id, nome, sede, docente, orario, monthly) => ({
    id,
    nome,
    sede,
    docente,
    orario,
    mensile: monthly,
    treRate: monthly * 2.6,
    annuale: monthly * 7.6,
    posti: 15,
    tessera: true,
    anno: "1",
    descrizione: "Corso dimostrativo. Dati interamente fittizi.",
    inizio: start,
    fine: end,
    giorni: "Mar",
    stato: "Pubblicato"
  });
  const sample = {
    users: [
      user("a", "Amministratore Demo", "Amministratore"),
      user("t1", "Elena Demo", "Docente"),
      user("t2", "Luca Demo", "Docente"),
      user("m1", "Anna Demo", "Membro"),
      user("m2", "Marco Demo", "Membro"),
      user("m3", "Sara Demo", "Membro")
    ],
    courses: [
      course("c1", "Improvvisazione · Primo anno", "Sede San Giovanni", "t1", "21:00", 75),
      course("c2", "Teatro di testo · Open", "Sede Boccea", "t1", "19:00", 75),
      course("c3", "Stand-up · Laboratorio", "Sede Ionio", "t2", "20:00", 90)
    ],
    campaigns: [
      {
        id: "ca1",
        nome: "Tesseramento Demo " + year2 + "/" + (year2 + 1),
        descrizione: "Campagna dimostrativa attuale",
        importo: 30,
        valuta: "EUR",
        inizio: start,
        fine: end,
        stato: "Pubblicata"
      },
      {
        id: "ca2",
        nome: "Prossima stagione · Demo",
        descrizione: "Esempio di campagna futura",
        importo: 30,
        valuta: "EUR",
        inizio: year2 + 1 + "-09-01",
        fine: year2 + 2 + "-08-31",
        stato: "Pubblicata"
      }
    ],
    memberships: ["m1", "m2", "m3"].map((utente, i) => ({
      id: "card" + i,
      utente,
      campagna: "ca1",
      numero: "DEMO-" + (100 + i),
      stato: "Attiva"
    })),
    enrollments: [
      { id: "e1", utente: "m1", corso: "c1", piano: "Mensile", inizio: start, sospesa: false },
      { id: "e2", utente: "m2", corso: "c1", piano: "Mensile", inizio: start, sospesa: false },
      { id: "e3", utente: "m3", corso: "c3", piano: "Mensile", inizio: start, sospesa: false }
    ],
    lessons: [
      { id: "l1", corso: "c1", data: date },
      { id: "l2", corso: "c2", data: date },
      { id: "l3", corso: "c3", data: date }
    ],
    attendance: [{ id: "att1", lezione: "l1", iscrizione: "e2", presente: true }],
    payments: [
      {
        id: "p1",
        iscrizione: "e1",
        importo: 35,
        data: date,
        metodo: "Contanti",
        registratoDa: "t1",
        note: "Pagamento parziale dimostrativo"
      },
      {
        id: "p2",
        iscrizione: "e2",
        importo: 75,
        data: date,
        metodo: "Bonifico",
        registratoDa: "a",
        note: ""
      },
      {
        id: "p3",
        iscrizione: "e3",
        importo: 90,
        data: date,
        metodo: "Contanti",
        registratoDa: "t2",
        note: ""
      }
    ],
    ledger: [
      {
        id: "mov1",
        data: date,
        utente: "m1",
        corso: "c1",
        importo: 35,
        metodo: "Contanti",
        tipo: "Quota corso · Demo"
      },
      {
        id: "mov2",
        data: date,
        utente: "m2",
        corso: "c1",
        importo: 75,
        metodo: "Bonifico",
        tipo: "Quota corso · Demo"
      },
      {
        id: "mov3",
        data: date,
        utente: "m3",
        corso: "c3",
        importo: 90,
        metodo: "Contanti",
        tipo: "Quota corso · Demo"
      }
    ],
    teacherReports: [
      { id: "report1", docente: "t1", corso: "c1", iscritti: 2, incassi: 110 },
      { id: "report2", docente: "t2", corso: "c3", iscritti: 1, incassi: 90 }
    ],
    outbox: [
      {
        id: "mail1",
        utente: "m1",
        email: "m1@example.test",
        tipo: "promemoria",
        testo: "Esempio di promemoria: consulta le tue quote nell’area riservata.",
        stato: "Bozza"
      }
    ],
    documentRequirements: [
      { id: "req1", nome: "Modulo iscrizione · Demo", obbligatorio: true, attivo: true }
    ],
    documents: [
      {
        id: "doc1",
        utente: "m1",
        requisito: "req1",
        nome: "modulo-demo.pdf",
        mime: "application/pdf",
        dimensione: 1200,
        stato: "In verifica",
        creazione: (/* @__PURE__ */ new Date()).toISOString(),
        demo: true
      }
    ],
    expenses: [],
    refunds: [],
    transfers: [],
    otherMovements: [],
    drafts: [],
    archives: [],
    audit: []
  };
  sample.campaigns.push({
    id: "ca3",
    nome: "Campagna di prova · nuova richiesta",
    descrizione: "Esempio fittizio per provare pagamento e attivazione",
    importo: 30,
    valuta: "EUR",
    inizio: start,
    fine: end,
    stato: "Pubblicata"
  });
  sample.memberships.push({
    id: "card-pending",
    utente: "m1",
    campagna: "ca3",
    numero: "",
    stato: "In attesa",
    quota: 30
  });
  sample.membershipPayments = [];
  sample.ledgerDecisions = sample.ledger.map((row, i) => ({
    id: row.id,
    mode: "linked",
    collection: "payments",
    target: sample.payments[i].id
  }));
  for (const e of sample.enrollments)
    e.scadenze = installmentSchedule(sample, e).rows.map((r) => ({ data: r.data, importo: r.amount / 100 }));
  return sample;
}
function createDemoEngine(initial = demoSeed(), initialRevision = 1) {
  let state = structuredClone(initial), revision = initialRevision;
  const backups = /* @__PURE__ */ new Map();
  const exportState = () => ({ state: structuredClone(state), revision });
  function perform(path, body, role2) {
    const actor = state.users.find((u) => u.id === demoRoles[role2]);
    if (!actor) throw Error("Account dimostrativo assente. Ripristina la preview.");
    if (path === "state") {
      const visible = visibleState(state, actor);
      return {
        demo: true,
        actor: { id: actor.id, nome: actor.nome, ruolo: actor.ruolo },
        revision,
        capabilities: { newEnrollments: true, registryEdit: true },
        dues: visible.enrollments.map((e) => ({ id: e.id, ...enrollmentDues(state, e, today()) })),
        state: structuredClone(visible)
      };
    }
    if (path === "access-settings") return { emailEnabled: false };
    if (path.startsWith("payment-reminders")) return demoReminders(state, actor, path, body);
    if (path === "offline-finance") return offlineFinance(state, actor, body);
    if (path === "offline-backup") {
      allowed(actor, ["Amministratore"]);
      return { backup: offlineBackup(state) };
    }
    if (path === "offline-restore-preview") {
      allowed(actor, ["Amministratore"]);
      const parsed = readOfflineBackup(body.backup);
      return {
        counts: Object.fromEntries(
          ["users", "courses", "enrollments", "payments", "expenses", "refunds", "transfers"].map((k) => [
            k,
            parsed[k].length
          ])
        )
      };
    }
    if (path === "auth/sign-out") return { ok: true };
    if (path === "card-check") return verifyMembership(state, actor, body.query, today());
    if (path === "reports") return operationalReport(state, actor, body, today());
    if (path === "quality") return archiveQuality(state, actor);
    if (path === "operations") {
      allowed(actor, ["Amministratore"]);
      return {
        services: [
          "Database",
          "Accesso",
          "Email",
          "Documenti privati",
          "Pagamenti di prova",
          "Backup cifrati"
        ].map((nome) => ({
          nome,
          configurato: false,
          nota: "Preview locale: servizio simulato, nessuna connessione reale."
        }))
      };
    }
    if (path === "recovery-backup") {
      allowed(actor, ["Amministratore"]);
      if (!state.recoveryBackup) throw Error("Nessuna copia di recupero disponibile");
      return { backup: structuredClone(state.recoveryBackup) };
    }
    if (path === "backup") {
      allowed(actor, ["Amministratore"]);
      if (body?.revision !== revision) throw Error("Aggiorna prima del backup");
      const id = demo_model_default.uid();
      const saved2 = structuredClone(state);
      delete saved2.recoveryBackup;
      backups.set(id, saved2);
      return { backup: { format: "artyou-demo-session", id, createdAt: (/* @__PURE__ */ new Date()).toISOString() } };
    }
    if (path === "restore-preview") {
      allowed(actor, ["Amministratore"]);
      const saved2 = body.backup?.format === "artyou-demo-session" && backups.get(body.backup.id);
      if (!saved2) throw Error("Backup di prova assente: usa un file creato nella sessione corrente");
      return {
        token: body.backup.id,
        createdAt: body.backup.createdAt,
        counts: Object.fromEntries(
          ["users", "courses", "enrollments", "lessons", "attendance", "payments"].map((k) => [
            k,
            saved2[k].length
          ])
        )
      };
    }
    if (path.startsWith("auth/"))
      throw Error("Questa preview non gestisce password o accessi reali. Usa il selettore dei ruoli.");
    if (body?.revision !== revision) throw Error("Dati modificati. Ricarica prima di salvare.");
    const next = structuredClone(state);
    let result;
    const queue = (type, text2) => {
      next.outbox.push({
        id: demo_model_default.uid(),
        utente: actor.id,
        email: actor.email,
        tipo: type,
        testo: text2,
        stato: "Bozza"
      });
    };
    if (path === "import")
      throw Error(
        "La preview non importa dati riservati. L’importazione è disponibile nella piattaforma privata."
      );
    if (path === "offline-finance-action") result = offlineFinanceAction(next, actor, body);
    else if (path === "offline-restore") {
      allowed(actor, ["Amministratore"]);
      const parsed = readOfflineBackup(body.backup);
      for (const k of Object.keys(next)) delete next[k];
      Object.assign(next, parsed);
      result = { ok: true };
    } else if (path === "offline-payment") {
      if (actor.ruolo !== "Membro") throw Error("Simulazione riservata al proprio account allievo");
      if (body.tessera) {
        const card = next.memberships.find(
          (m) => m.id === body.tessera && m.utente === actor.id && m.stato === "In attesa"
        );
        if (!card) throw Error("Richiesta tessera non accessibile");
        const r = membershipSummary(next, card, today());
        if (!r.available || r.remaining <= 0) throw Error("Quota già saldata o da verificare");
        result = {
          id: demo_model_default.uid(),
          tessera: card.id,
          importo: r.remaining / 100,
          data: today(),
          metodo: "Offline demo"
        };
        next.membershipPayments ??= [];
        next.membershipPayments.push(result);
      } else {
        const e = next.enrollments.find(
          (e2) => e2.id === body.iscrizione && e2.utente === actor.id && !e2.sospesa
        );
        if (!e) throw Error("Iscrizione non accessibile");
        const r = enrollmentDues(next, e, today());
        if (!r.available || r.source !== "Registrato" || !r.next)
          throw Error("Piano da verificare o già saldato");
        result = demo_model_default.save(next, "payments", {
          iscrizione: e.id,
          importo: r.next.remaining / 100,
          data: today(),
          metodo: "Offline demo",
          registratoDa: actor.id,
          note: "Pagamento simulato senza addebito"
        });
      }
    } else if (path === "card-action") result = membershipAction(next, actor, body, today());
    else if (path === "restore") {
      allowed(actor, ["Amministratore"]);
      const saved2 = body.backup?.format === "artyou-demo-session" && backups.get(body.backup.id);
      if (!saved2 || body.token !== body.backup.id) throw Error("Verifica il backup di prova");
      for (const k of ["payments", "membershipPayments", "expenses", "refunds", "transfers", "ledger"])
        if (JSON.stringify(state[k] || []) !== JSON.stringify(saved2[k] || []))
          throw Error("Movimenti cambiati: ripristino bloccato");
      const checkpoint = demo_model_default.uid(), prior = structuredClone(state);
      delete prior.recoveryBackup;
      backups.set(checkpoint, prior);
      Object.assign(next, structuredClone(saved2), {
        outbox: structuredClone(state.outbox),
        documents: structuredClone(state.documents),
        documentRequirements: structuredClone(state.documentRequirements),
        audit: structuredClone(state.audit),
        recoveryBackup: {
          format: "artyou-demo-session",
          id: checkpoint,
          createdAt: (/* @__PURE__ */ new Date()).toISOString()
        }
      });
      result = { ok: true };
    } else if (path === "plan") result = registerPlan(next, actor, body);
    else if (path === "rendiconto") {
      allowed(actor, ["Amministratore"]);
      result = applyRendicontoAction(next, actor, body, () => crypto.randomUUID());
    } else if (path === "calendar") result = calendarAction(next, actor, body);
    else if (path === "compose") result = composeCommunication(next, actor, body);
    else if (path === "documents") result = documentAction(next, actor, body);
    else if (path === "documents/upload") {
      const { owner, requirement } = documentContext(next, actor, body);
      next.documents ??= [];
      result = {
        id: demo_model_default.uid(),
        utente: owner,
        requisito: requirement.id,
        nome: "documento-fittizio.pdf",
        mime: "application/pdf",
        dimensione: 1200,
        stato: "In verifica",
        creazione: (/* @__PURE__ */ new Date()).toISOString(),
        demo: true
      };
      next.documents.push(result);
    } else if (path.startsWith("records/")) {
      const kind = path.slice(8), row = body.record;
      if (![
        "users",
        "courses",
        "campaigns",
        "memberships",
        "enrollments",
        "lessons",
        "expenses",
        "refunds",
        "transfers"
      ].includes(kind))
        throw Error("Sezione non modificabile");
      if (["expenses", "refunds", "transfers"].includes(kind)) {
        const problem = outgoingProblem(next, kind, row);
        if (problem) throw Error(problem);
      }
      if (kind === "lessons") {
        checkTeacherCourse(next, actor, row.corso);
        const old = next.lessons.find((l) => l.id === row.id);
        if (old) {
          checkTeacherCourse(next, actor, old.corso);
          if (next.attendance.some((a) => a.lezione === old.id) && (old.data !== row.data || old.corso !== row.corso || old.stato !== row.stato))
            throw Error("Lezione con presenze registrate: preservare lo storico");
        }
      } else allowed(actor, ["Amministratore"]);
      if (kind === "memberships") checkMembershipEdit(next, row);
      result = demo_model_default.save(next, kind, row);
      if (kind === "enrollments" && !result.scadenze) {
        const plan = installmentSchedule(next, result);
        if (!plan.available) throw Error(plan.reason);
        result.scadenze = plan.rows.map((r) => ({ data: r.data, importo: r.amount / 100 }));
      }
    } else if (path === "profile") {
      const telefono = String(body.telefono || "").trim(), taglia = String(body.taglia || "");
      if (telefono.length > 40 || !["", "XS", "S", "M", "L", "XL", "XXL"].includes(taglia))
        throw Error("Telefono o taglia non validi");
      Object.assign(
        next.users.find((u) => u.id === actor.id),
        { telefono, taglia }
      );
      result = { ok: true };
    } else if (path === "enroll") {
      const c = next.courses.find((c2) => c2.id === body.corso && c2.stato === "Pubblicato");
      if (!c) throw Error("Corso non disponibile");
      if (!["Mensile", "Annuale (3 rate)", "Annuale (1 rata)"].includes(body.piano))
        throw Error("Piano non valido");
      const proposed = {
        utente: actor.id,
        corso: c.id,
        piano: body.piano,
        inizio: today() < c.inizio ? c.inizio : today(),
        sospesa: false
      }, schedule = installmentSchedule(next, proposed);
      if (!schedule.available) throw Error(schedule.reason);
      proposed.scadenze = schedule.rows.map((r) => ({ data: r.data, importo: r.amount / 100 }));
      result = demo_model_default.save(next, "enrollments", proposed);
      queue("iscrizione", "Conferma dimostrativa di iscrizione a " + c.nome);
    } else if (path === "membership") {
      const c = next.campaigns.find((c2) => c2.id === body.campagna && c2.stato === "Pubblicata");
      if (!c || today() < c.inizio || today() > c.fine || c.importo == null)
        throw Error("Campagna non disponibile");
      result = demo_model_default.save(next, "memberships", {
        utente: actor.id,
        campagna: c.id,
        numero: "",
        stato: "In attesa",
        quota: Number(c.importo)
      });
      queue("tesseramento", "Richiesta tessera dimostrativa registrata.");
    } else if (path === "attendance") {
      const l = next.lessons.find((l2) => l2.id === body.lezione);
      if (!l || l.stato === "Annullata") throw Error("Lezione assente o annullata");
      checkTeacherCourse(next, actor, l.corso);
      const e = next.enrollments.find((e2) => e2.id === body.iscrizione && e2.corso === l.corso && !e2.sospesa);
      if (!e) throw Error("Iscrizione non valida");
      const old = next.attendance.find((a) => a.lezione === l.id && a.iscrizione === e.id);
      result = {
        id: old?.id || demo_model_default.uid(),
        lezione: l.id,
        iscrizione: e.id,
        presente: body.presente === true
      };
      if (old) Object.assign(old, result);
      else next.attendance.push(result);
    } else if (path === "payment") {
      const e = next.enrollments.find((e2) => e2.id === body.iscrizione);
      if (!e) throw Error("Iscrizione assente");
      checkTeacherCourse(next, actor, e.corso);
      if (!["Contanti", "Carta", "Bonifico"].includes(body.metodo)) throw Error("Metodo non consentito");
      result = demo_model_default.save(next, "payments", {
        iscrizione: e.id,
        importo: Number(body.importo),
        data: today(),
        metodo: body.metodo,
        registratoDa: actor.id,
        note: String(body.note || "").slice(0, 2e3) || "Simulazione locale"
      });
    } else if (path === "checkout" || path === "membership-checkout")
      throw Error(
        "Pagamento online non eseguito: questa preview non raccoglie carte e non effettua addebiti. Prova la registrazione manuale dal ruolo docente."
      );
    else if (path === "reminders") {
      allowed(actor, ["Amministratore"]);
      let count = 0;
      for (const e of next.enrollments.filter((e2) => !e2.sospesa)) {
        const report = enrollmentDues(next, e, today()), key2 = e.id + ":" + today();
        if (report.available && report.source === "Registrato" && report.overdue > 0 && !next.outbox.some((r) => r.key === key2)) {
          const u = next.users.find((u2) => u2.id === e.utente);
          next.outbox.push({
            id: demo_model_default.uid(),
            key: key2,
            utente: u.id,
            email: u.email,
            tipo: "promemoria",
            testo: "Promemoria dimostrativo: residuo scaduto " + (report.overdue / 100).toFixed(2) + " EUR.",
            stato: "Bozza"
          });
          count++;
        }
      }
      result = { bozze: count };
    } else if (path === "send-draft") {
      allowed(actor, ["Amministratore"]);
      const row = next.outbox.find((r) => r.id === body.id && r.stato === "Bozza");
      if (!row) throw Error("Bozza assente");
      row.stato = "Simulata · nessuna email inviata";
      row.tentativi ??= [];
      row.tentativi.push({ data: (/* @__PURE__ */ new Date()).toISOString(), stato: row.stato, nota: "Simulazione locale" });
      result = { ok: true };
    } else throw Error("Funzione non disponibile nella preview");
    next.audit ??= [];
    next.audit.push({ data: (/* @__PURE__ */ new Date()).toISOString(), azione: path, utente: actor.id });
    state = next;
    revision++;
    return { result, revision };
  }
  return { perform, exportState };
}

// public/demo.js
var key = "artyou-preview-offline-v4";
var saved;
try {
  saved = JSON.parse(localStorage.getItem(key) || "null");
} catch {
}
var engine = createDemoEngine(saved?.state, saved?.revision);
var role = "Amministratore";
try {
  role = sessionStorage.getItem(key + "-role") || role;
} catch {
}
if (!demoRoles[role]) role = "Amministratore";
var banner = document.createElement("aside");
banner.className = "demo-banner";
banner.setAttribute("aria-label", "Controlli preview");
var text = document.createElement("p");
text.textContent = "OFFLINE · Dati fittizi · Nessuna email o pagamento reale";
banner.append(text);
var label = document.createElement("label");
label.textContent = "Esplora come ";
var select2 = document.createElement("select");
select2.setAttribute("aria-label", "Ruolo della preview");
for (const value of Object.keys(demoRoles)) {
  const o = document.createElement("option");
  o.value = value;
  o.textContent = value === "Membro" ? "Allievo" : value;
  select2.append(o);
}
select2.value = role;
label.append(select2);
banner.append(label);
select2.onchange = () => {
  role = select2.value;
  try {
    sessionStorage.setItem(key + "-role", role);
  } catch {
  }
  window.dispatchEvent(new Event("artyou-demo-role"));
};
var reset = document.createElement("button");
reset.type = "button";
reset.textContent = "Ripristina dati demo";
reset.onclick = () => {
  if (!confirm("Ripristinare soltanto i dati fittizi di questa preview?")) return;
  engine = createDemoEngine();
  try {
    localStorage.removeItem(key);
  } catch {
  }
  window.dispatchEvent(new Event("artyou-demo-role"));
};
banner.append(reset);
var routes = document.createElement("div");
routes.className = "demo-routes";
routes.setAttribute("aria-label", "Percorsi rapidi");
for (const [title, targetRole, targetSection] of [
  ["Gestisci la scuola", "Amministratore", "users"],
  ["Prova lezioni e presenze", "Docente", "attendance"],
  ["Prova iscrizioni e quote", "Membro", "courses"]
]) {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = title;
  b.onclick = () => {
    role = targetRole;
    select2.value = role;
    try {
      sessionStorage.setItem(key + "-role", role);
    } catch {
    }
    window.dispatchEvent(new CustomEvent("artyou-demo-role", { detail: { section: targetSection } }));
  };
  routes.append(b);
}
banner.append(routes);
document.querySelector("header").after(banner);
var storageWarning = () => {
  text.textContent = "OFFLINE · Dati fittizi · Salvataggio nel browser non disponibile: scarica il backup prima di chiudere.";
};
try {
  localStorage.setItem(key + "-test", "1");
  localStorage.removeItem(key + "-test");
} catch {
  storageWarning();
}
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === "string" ? input : input.url, location.href);
  if (!url.pathname.startsWith("/api/")) throw Error("Versione offline: connessioni esterne disattivate");
  try {
    const body = init.body ? JSON.parse(init.body) : void 0;
    const result = engine.perform(url.pathname.slice(5), body, role);
    if (body && url.pathname !== "/api/auth/sign-out") {
      try {
        localStorage.setItem(key, JSON.stringify(engine.exportState()));
      } catch {
        storageWarning();
      }
    }
    return new Response(JSON.stringify(result), {
      status: 200,
      headers: { "Content-Type": "application/json" }
    });
  } catch (error) {
    return new Response(JSON.stringify({ error: error.message }), {
      status: 400,
      headers: { "Content-Type": "application/json" }
    });
  }
};
await Promise.resolve().then(() => (init_app(), app_exports));
