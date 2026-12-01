import { validDate } from "./dues.js";
// Uses already scoped state and the same installment report as administration.
export function teacherSummary(state) {
  const courses = state.courses || [],
    ids = new Set(courses.map((c) => c.id)),
    enrollments = (state.enrollments || []).filter((e) => ids.has(e.corso) && !e.sospesa);
  return {
    courses: courses.length,
    students: new Set(enrollments.map((e) => e.utente)).size,
    enrollments: enrollments.length,
  };
}
export function paymentMonths(course) {
  if (!validDate(course?.inizio) || !validDate(course?.fine) || course.fine < course.inizio) return [];
  const months = [];
  for (
    let d = new Date(course.inizio.slice(0, 7) + "-01T12:00:00Z"), end = new Date(course.fine + "T12:00:00Z");
    d <= end && months.length < 120;
    d.setUTCMonth(d.getUTCMonth() + 1)
  )
    months.push(d.toISOString().slice(0, 7));
  return months;
}
// Etichetta mese per le intestazioni: "Ott 2026".
export function monthLabel(month) {
  const text = new Date(month + "-01T12:00:00Z")
    .toLocaleDateString("it-IT", { month: "short", year: "numeric", timeZone: "UTC" })
    .replace(".", "");
  return text.charAt(0).toUpperCase() + text.slice(1);
}
// Copertura mensile: una rata copre i mesi dalla sua scadenza fino alla rata successiva.
// Mensile → un mese per rata; Annuale (1 rata) → tutto il corso; Annuale (3 rate) → tre blocchi.
export function coverageCell(report, month) {
  if (!report?.available) return { tone: "unknown", label: "Da verificare" };
  const installment = [...report.rows]
    .sort((a, b) => a.data.localeCompare(b.data))
    .filter((r) => r.data.slice(0, 7) <= month)
    .at(-1);
  if (!installment) return { tone: "empty", label: "Non previsto" };
  if (installment.remaining === 0) return { tone: "paid", label: "Pagato", installment };
  if (installment.paid > 0) return { tone: "partial", label: "Parziale", installment };
  return { tone: "empty", label: installment.late ? "In ritardo" : "Da pagare", installment };
}
// Stato sintetico dell'iscrizione per la tabella "Gestione Pagamenti".
export function enrollmentPaymentStatus(report) {
  if (!report?.available) return { label: "Da verificare", tone: "unknown" };
  if (report.rows.some((r) => r.late)) return { label: "In ritardo", tone: "late" };
  if (report.remaining === 0) return { label: "Pagato", tone: "paid" };
  if (report.rows.some((r) => r.remaining > 0 && r.status === "In scadenza"))
    return { label: "Da pagare", tone: "pending" };
  return { label: "Pagato", tone: "paid" };
}
// Riepilogo per il "Dettaglio Iscrizione": rate pagate, in ritardo, importo della rata.
export function enrollmentPaymentSummary(report) {
  if (!report?.available) return { available: false, paid: 0, late: 0, total: 0, amount: null, next: null };
  const rows = report.rows;
  return {
    available: true,
    paid: rows.filter((r) => r.remaining === 0).length,
    late: rows.filter((r) => r.late).length,
    total: rows.length,
    amount: (report.next || rows.at(-1))?.amount ?? null,
    next: report.next || null,
  };
}
export function paymentMethodLabel(method) {
  const value = String(method || "").trim();
  if (/^stripe/i.test(value)) return "Stripe";
  if (/^(cash|contant)/i.test(value)) return "Contanti";
  if (/^(bonific|bank|wire)/i.test(value)) return "Bonifico";
  if (/^(carta|card|pos)\b/i.test(value)) return "Carta";
  if (/^paypal/i.test(value)) return "PayPal";
  return value ? value.charAt(0).toUpperCase() + value.slice(1) : "Da verificare";
}
export function paymentCell(report, month) {
  if (!report?.available) return { label: "Da verificare", tone: "unknown" };
  const rows = report.rows.filter((r) => r.data.startsWith(month));
  if (!rows.length) return { label: "—", tone: "empty" };
  const paid = rows.reduce((n, r) => n + r.paid, 0),
    remaining = rows.reduce((n, r) => n + r.remaining, 0);
  return {
    label:
      remaining === 0 ? "Pagato" : paid ? "Parziale" : rows.some((r) => r.late) ? "In ritardo" : "Da pagare",
    tone: remaining === 0 ? "paid" : rows.some((r) => r.late) ? "late" : "pending",
    amount: rows.reduce((n, r) => n + r.amount, 0),
    paid,
    remaining,
  };
}


// Riepilogo dei soli contanti registrati manualmente dal docente, aggregati su tutti i suoi corsi.
export function teacherManualCashReport(state, teacherId) {
  const courseIds = new Set((state?.courses || []).map((course) => course.id));
  const enrollmentCourse = new Map(
    (state?.enrollments || [])
      .filter((enrollment) => courseIds.has(enrollment.corso))
      .map((enrollment) => [enrollment.id, enrollment.corso]),
  );
  const byMonth = new Map();
  for (const payment of state?.payments || []) {
    if (
      payment.registratoDa !== teacherId ||
      !/^contanti$/i.test(String(payment.metodo || "").trim()) ||
      payment.testOnly === true ||
      !/^\\d{4}-\\d{2}-\\d{2}$/.test(payment.data || "")
    ) continue;
    const courseId = enrollmentCourse.get(payment.iscrizione);
    const amount = Math.round(Number(payment.importo) * 100);
    if (!courseId || !Number.isSafeInteger(amount) || amount <= 0) continue;
    const month = payment.data.slice(0, 7);
    const row = byMonth.get(month) || { month, amount: 0, count: 0, courses: new Set() };
    row.amount += amount;
    row.count += 1;
    row.courses.add(courseId);
    byMonth.set(month, row);
  }
  const months = [...byMonth.values()]
    .sort((a, b) => a.month.localeCompare(b.month))
    .map(({ courses, ...row }) => ({ ...row, courses: courses.size }));
  return {
    total: months.reduce((sum, row) => sum + row.amount, 0),
    count: months.reduce((sum, row) => sum + row.count, 0),
    months,
  };
}
