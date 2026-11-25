import { test } from "node:test";
import assert from "node:assert/strict";
import { operationalReport, reportCSV } from "../public/reports.js";
import { demoSeed, createDemoEngine, today } from "../public/demo-engine.js";
const data = () => {
  const s = demoSeed();
  s.lessons = [
    { id: "l1", corso: "c1", data: "2026-10-01" },
    { id: "l2", corso: "c1", data: "2026-10-02" },
    { id: "cancelled", corso: "c1", data: "2026-10-03", stato: "Annullata" },
    { id: "future", corso: "c1", data: "2099-10-01" },
  ];
  s.enrollments.forEach((e) => (e.inizio = "2026-09-01"));
  s.attendance = [
    { id: "a1", lezione: "l1", iscrizione: "e1", presente: true },
    { id: "a2", lezione: "l2", iscrizione: "e1", presente: false },
    { id: "a3", lezione: "cancelled", iscrizione: "e2", presente: true },
  ];
  s.payments = [
    { id: "p1", iscrizione: "e1", data: "2026-10-01", importo: 35, metodo: "Contanti" },
    { id: "p2", iscrizione: "e1", data: "2026-10-02", importo: 40, metodo: "Stripe test" },
    { id: "future-p", iscrizione: "e1", data: "2099-10-01", importo: 90, metodo: "Contanti" },
  ];
  return s;
};
const range = { inizio: "2026-10-01", fine: "2099-10-31" };
test("Operational report scopes teachers on the server and rejects members or foreign course", () => {
  const s = data(),
    t = s.users.find((u) => u.id === "t1");
  const r = operationalReport(s, t, range, "2026-10-06");
  assert.equal(r.courses.length, 2);
  assert(!JSON.stringify(r).includes("Sara Demo"));
  assert(!JSON.stringify(r).includes("@example.test"));
  assert.throws(() => operationalReport(s, t, { ...range, corso: "c3" }));
  assert.throws(() =>
    operationalReport(
      s,
      s.users.find((u) => u.id === "m1"),
      range,
    ),
  );
});
test("Absences are explicit, unmarked lessons stay distinct, future and cancelled lessons excluded", () => {
  const s = data(),
    r = operationalReport(s, s.users[0], range, "2026-10-06"),
    c = r.courses.find((c) => c.id === "c1");
  assert.equal(c.lessons, 2);
  assert.equal(c.present, 1);
  assert.equal(c.absent, 1);
  assert.equal(c.unmarked, 2);
  assert.equal(c.students.find((e) => e.id === "e1").attendancePercent, 50);
  assert.equal(c.students.find((e) => e.id === "e2").attendancePercent, null);
});
test("Receipt dates and boundaries are respected, test payments and imported ledger never inflate revenue", () => {
  const s = data(),
    r = operationalReport(s, s.users[0], range, "2026-10-06");
  assert.equal(r.totals.received, 3500);
  assert.equal(r.totals.testReceived, 4000);
  assert.equal(
    operationalReport(s, s.users[0], { inizio: "2026-10-02", fine: "2026-10-02" }, "2026-10-06").totals
      .received,
    0,
  );
  assert.equal(
    operationalReport(s, s.users[0], { inizio: "2026-10-01", fine: "2026-10-01" }, "2026-10-06").totals
      .received,
    3500,
  );
});
test("Missing enrollment dates and invalid or duplicate records are reported without inventing marks", () => {
  const s = data();
  delete s.enrollments[1].inizio;
  s.attendance.push({ ...s.attendance[0], id: "duplicate", presente: false });
  s.payments.push({ id: "bad", iscrizione: "e1", data: "not-a-date", importo: 15 });
  const r = operationalReport(s, s.users[0], range, "2026-10-06"),
    c = r.courses[0];
  assert.equal(c.present, 0);
  assert.equal(c.invalidAttendance, 1);
  assert.equal(c.unknownDates, 2);
  assert.equal(c.invalidPayments, 1);
  assert.equal(c.received, 3500);
});
test("Enrollment start excludes earlier unmarked lessons; current suspension does not erase historic marks", () => {
  const s = data();
  s.enrollments[0].sospesa = true;
  s.enrollments[1].inizio = "2026-10-02";
  const c = operationalReport(s, s.users[0], range, "2026-10-06").courses[0];
  assert.equal(c.currentEnrollments, 1);
  assert.equal(c.present, 1);
  assert.equal(c.unmarked, 1);
});
test("Partial imported state stays marked partial and invalid filter dates are refused", () => {
  const s = data();
  s.importMetadata = { iscrizioniComplete: false };
  assert.equal(operationalReport(s, s.users[0], range, "2026-10-06").partial, true);
  assert.throws(() => operationalReport(s, s.users[0], { inizio: "2026-02-30", fine: "2026-10-06" }));
  assert.throws(() => operationalReport(s, s.users[0], { inizio: "2026-10-06", fine: "2026-10-01" }));
});
test("CSV includes explicit columns, quotes multiline names and neutralizes formula injection", () => {
  const s = data();
  s.courses[0].nome = '=HYPERLINK("bad")';
  s.users.find((u) => u.id === "m1").nome = "\t+formula\nline";
  const r = operationalReport(s, s.users[0], range, "2026-10-06"),
    courses = reportCSV(r),
    students = reportCSV(r, "students");
  assert(courses.startsWith("\uFEFF"));
  assert(courses.includes("Pagamenti Stripe test EUR"));
  assert(courses.includes("'=HYPERLINK"));
  assert(students.includes("'\t+formula"));
  assert(!students.includes("@example.test"));
});
test("Preview reports reflect new payments without mutating revisions", () => {
  const e = createDemoEngine(),
    date = today(),
    input = { inizio: date, fine: date };
  const initial = e.perform("reports", input, "Docente");
  assert.equal(initial.totals.received, 11000);
  assert.equal(e.exportState().revision, 1);
  e.perform("payment", { revision: 1, iscrizione: "e1", metodo: "Contanti", importo: 40 }, "Docente");
  assert.equal(e.perform("reports", input, "Docente").totals.received, 15000);
  assert.throws(() => e.perform("reports", input, "Membro"));
});
