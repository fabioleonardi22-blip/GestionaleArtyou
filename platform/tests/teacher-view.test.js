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
