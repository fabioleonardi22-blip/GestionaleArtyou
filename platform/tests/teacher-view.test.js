import test from "node:test";
import assert from "node:assert/strict";
import { teacherSummary, paymentMonths, paymentCell } from "../public/teacher-view.js";
test("teacher dashboard counts students once across courses and excludes suspended enrollments", () => {
  assert.deepEqual(
    teacherSummary({
      courses: [{ id: "a" }, { id: "b" }],
      enrollments: [
        { corso: "a", utente: "u" },
        { corso: "b", utente: "u" },
        { corso: "a", utente: "other", sospesa: true },
        { corso: "outside", utente: "x" },
      ],
    }),
    { courses: 2, students: 1, enrollments: 2 },
  );
});
test("payment matrix preserves cross-year months and installment status", () => {
  assert.deepEqual(paymentMonths({ inizio: "2026-10-01", fine: "2027-06-30" }), [
    "2026-10",
    "2026-11",
    "2026-12",
    "2027-01",
    "2027-02",
    "2027-03",
    "2027-04",
    "2027-05",
    "2027-06",
  ]);
  assert.equal(paymentCell(null, "2026-10").label, "Da verificare");
  const r = {
    available: true,
    rows: [
      { data: "2026-10-01", amount: 19500, paid: 19500, remaining: 0, late: false },
      { data: "2027-01-01", amount: 19500, paid: 7500, remaining: 12000, late: true },
    ],
  };
  assert.equal(paymentCell(r, "2026-10").label, "Pagato");
  assert.equal(paymentCell(r, "2026-11").label, "—");
  assert.equal(paymentCell(r, "2027-01").label, "Parziale");
  assert.equal(paymentCell(r, "2027-01").tone, "late");
  assert.deepEqual(paymentMonths({ inizio: "2026-02-30", fine: "2027-01-01" }), []);
});

test("manual cash report aggregates all assigned courses by payment month and excludes other sources", async () => {
  const { teacherManualCashReport } = await import("../public/teacher-view.js");
  const report = teacherManualCashReport(
    {
      courses: [{ id: "course-a" }, { id: "course-b" }],
      enrollments: [
        { id: "ea", corso: "course-a" },
        { id: "eb", corso: "course-b" },
        { id: "outside-enrollment", corso: "other-course" },
      ],
      payments: [
        { id: "1", iscrizione: "ea", importo: 50, data: "2026-10-04", metodo: "Contanti", registratoDa: "teacher-1" },
        { id: "2", iscrizione: "eb", importo: 25.5, data: "2026-10-28", metodo: "Contanti", registratoDa: "teacher-1" },
        { id: "3", iscrizione: "eb", importo: 40, data: "2026-11-02", metodo: "Contanti", registratoDa: "teacher-1" },
        { id: "4", iscrizione: "ea", importo: 99, data: "2026-10-05", metodo: "Stripe", registratoDa: "teacher-1" },
        { id: "5", iscrizione: "ea", importo: 10, data: "2026-10-06", metodo: "Bonifico", registratoDa: "teacher-1" },
        { id: "6", iscrizione: "ea", importo: 80, data: "2026-10-07", metodo: "Contanti", registratoDa: "another-teacher" },
        { id: "7", iscrizione: "outside-enrollment", importo: 90, data: "2026-10-08", metodo: "Contanti", registratoDa: "teacher-1" },
        { id: "8", iscrizione: "ea", importo: 5, data: "2026-10-09", metodo: "Contanti", registratoDa: "teacher-1", testOnly: true },
      ],
    },
    "teacher-1",
  );
  assert.deepEqual(report, {
    total: 11550,
    count: 3,
    months: [
      { month: "2026-10", amount: 7550, count: 2, courses: 2 },
      { month: "2026-11", amount: 4000, count: 1, courses: 1 },
    ],
  });
});

test("manual cash report skips archived, cancelled, duplicate and test records and feeds the per-course chart", async () => {
  const { teacherManualCashReport, teacherManualCashByCourse } = await import("../public/teacher-view.js");
  const pay = (o) => ({ iscrizione: "ea", importo: 10, data: "2026-10-04", metodo: "Contanti", registratoDa: "t", ...o });
  const state = {
    courses: [
      { id: "a", nome: "Teatro" },
      { id: "b", nome: "Danza" },
    ],
    enrollments: [
      { id: "ea", corso: "a" },
      { id: "eb", corso: "b" },
    ],
    payments: [
      pay({ id: "1", importo: 30 }),
      pay({ id: "2", iscrizione: "eb", importo: 70 }),
      pay({ id: "dup", importo: 5 }),
      pay({ id: "dup", importo: 5 }),
      pay({ id: "im-pay-9" }),
      pay({ id: "hist", fonte: "InfinityMundi · mirror" }),
      pay({ id: "x", annullata: true }),
      pay({ id: "y", note: "Collaudo beta" }),
      pay({ id: "z", metodo: "PayPal" }),
      pay({ id: "w", data: "04/10/2026" }),
    ],
  };
  const before = JSON.stringify(state);
  assert.deepEqual(teacherManualCashReport(state, "t"), {
    total: 10500,
    count: 3,
    months: [{ month: "2026-10", amount: 10500, count: 3, courses: 2 }],
  });
  assert.deepEqual(
    teacherManualCashByCourse(state, "t").map((c) => [c.course, c.amount]),
    [["Danza", 7000], ["Teatro", 3500]],
  );
  assert.equal(JSON.stringify(state), before, "la funzione non modifica i dati");
  assert.deepEqual(teacherManualCashReport(state, "nobody"), { total: 0, count: 0, months: [] });
  assert.deepEqual(teacherManualCashByCourse(state, "nobody"), []);
});

