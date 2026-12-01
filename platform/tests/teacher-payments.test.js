import test from "node:test";
import assert from "node:assert/strict";
import {
  coverageCell,
  enrollmentPaymentStatus,
  enrollmentPaymentSummary,
  monthLabel,
  paymentMethodLabel,
} from "../public/teacher-view.js";
import { enrollmentDues } from "../public/dues.js";

const course = {
  id: "c1",
  inizio: "2026-10-01",
  fine: "2027-06-30",
  mensile: 75,
  treRate: 195,
  annuale: 570,
};
const report = (piano, paid, asOf = "2026-10-12") =>
  enrollmentDues(
    {
      courses: [course],
      payments: paid ? [{ iscrizione: "e1", importo: paid, data: "2026-10-01" }] : [],
    },
    { id: "e1", corso: "c1", piano, inizio: "2026-10-01" },
    asOf,
  );
const covered = (r) =>
  ["2026-10", "2026-11", "2026-12", "2027-01", "2027-02", "2027-03", "2027-04", "2027-05", "2027-06"]
    .map((m) => coverageCell(r, m).tone)
    .filter((t) => t === "paid").length;

test("coverage follows the installment plan like the InfinityMundi grid", () => {
  assert.equal(covered(report("Mensile", 75)), 1);
  assert.equal(covered(report("Annuale (1 rata)", 570)), 9);
  assert.equal(covered(report("Annuale (3 rate)", 195)), 3);
  assert.equal(covered(report("Annuale (3 rate)", 390)), 6);
  assert.equal(coverageCell(report("Mensile", 30), "2026-10").tone, "partial");
  assert.equal(coverageCell({ available: false }, "2026-10").tone, "unknown");
});

test("enrollment status and summary for the payments table", () => {
  const monthly = report("Mensile", 75);
  assert.deepEqual(enrollmentPaymentStatus(monthly), { label: "Pagato", tone: "paid" });
  const summary = enrollmentPaymentSummary(monthly);
  assert.equal(summary.paid, 1);
  assert.equal(summary.late, 0);
  assert.equal(summary.total, 9);
  assert.equal(summary.amount, 7500);
  assert.equal(summary.next.data, "2026-11-01");
  assert.equal(enrollmentPaymentStatus(report("Mensile", 75, "2026-11-20")).label, "In ritardo");
  assert.equal(enrollmentPaymentStatus(report("Annuale (1 rata)", 570)).label, "Pagato");
  assert.equal(enrollmentPaymentStatus({ available: false }).label, "Da verificare");
});

test("a partial payment on an installment due today is not shown as paid", () => {
  const dueToday = {
    available: true,
    rows: [{ data: "2026-12-01", amount: 1000, paid: 500, remaining: 500, late: false, status: "Parziale" }],
    due: 1000,
    totalPaid: 500,
  };
  assert.deepEqual(enrollmentPaymentStatus(dueToday), { label: "Da pagare", tone: "pending" });
  assert.equal(
    enrollmentPaymentStatus({
      ...dueToday,
      rows: [{ ...dueToday.rows[0], paid: 1000, remaining: 0 }],
      totalPaid: 1000,
    }).label,
    "Pagato",
  );
});

test("labels", () => {
  assert.equal(monthLabel("2026-10"), "Ott 2026");
  assert.equal(paymentMethodLabel("Stripe test"), "Stripe");
  assert.equal(paymentMethodLabel("Contanti"), "Contanti");
});

test("teachers see the email of their own students only", async () => {
  const { visibleState } = await import("../lib/access.js");
  const state = {
    users: [
      { id: "t", nome: "Docente", email: "t@x.test", ruolo: "Docente" },
      { id: "s1", nome: "Allieva", email: "s1@x.test", ruolo: "Membro" },
      { id: "s2", nome: "Altro corso", email: "s2@x.test", ruolo: "Membro" },
    ],
    courses: [
      { id: "own", docente: "t" },
      { id: "other", docente: "x" },
    ],
    enrollments: [
      { id: "e1", utente: "s1", corso: "own" },
      { id: "e2", utente: "s2", corso: "other" },
    ],
    lessons: [],
    attendance: [],
    payments: [],
    memberships: [],
    campaigns: [],
  };
  const teacher = visibleState(state, state.users[0]);
  assert.equal(teacher.users.find((u) => u.id === "s1")?.email, "s1@x.test");
  assert.equal(
    teacher.users.find((u) => u.id === "s2"),
    undefined,
  );
  const student = visibleState(state, state.users[1]);
  assert(!student.users.some((u) => u.id !== "s1" && u.email));
});
