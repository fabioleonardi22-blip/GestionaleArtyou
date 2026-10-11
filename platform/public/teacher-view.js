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
