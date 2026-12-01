import { test } from "node:test";
import assert from "node:assert/strict";
import { operationalReport, reportCSV, paymentMethodClass } from "../public/reports.js";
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
const mixed = () => {
  const s = data();
  s.payments = [
    { id: "m1", iscrizione: "e1", data: "2026-10-01", importo: 35, metodo: "Contanti" },
    { id: "m2", iscrizione: "e1", data: "2026-10-01", importo: 20, metodo: "Stripe" },
    { id: "m3", iscrizione: "e1", data: "2026-10-02", importo: 10.5, metodo: "PayPal" },
    { id: "m4", iscrizione: "e1", data: "2026-10-02", importo: 50, metodo: "Bonifico" },
    { id: "m5", iscrizione: "e1", data: "2026-10-02", importo: 5, metodo: "Carta" },
    { id: "m6", iscrizione: "e1", data: "2026-10-02", importo: 7, metodo: "Importato" },
    { id: "m7", iscrizione: "e1", data: "2026-10-02", importo: 40, metodo: "Stripe test" },
    {
      id: "m8",
      iscrizione: "e1",
      data: "2026-10-02",
      importo: 99,
      metodo: "Contanti",
      fonte: "InfinityMundi · mirror",
    },
    { id: "m9", iscrizione: "e1", data: "2099-10-02", importo: 99, metodo: "PayPal" },
    {
      id: "m10",
      iscrizione: "e1",
      data: "2026-10-02",
      importo: 99,
      metodo: "PayPal",
      importoNonValido: true,
    },
  ];
  s.payments[9].importo = "abc";
  return s;
};
test("Payment split: Stripe+PayPal vs cash vs other methods, exact partition without double counting", () => {
  const s = mixed(),
    r = operationalReport(s, s.users[0], range, "2026-10-06"),
    c = r.courses.find((c) => c.id === "c1");
  assert.equal(c.electronicReceived, 3050);
  assert.equal(c.cashReceived, 3500);
  assert.equal(c.otherReceived, 6200);
  assert.equal(c.received, c.electronicReceived + c.cashReceived + c.otherReceived);
  assert.equal(c.received, 12750);
  assert.equal(c.testReceived, 4000);
  assert.equal(c.invalidPayments, 1);
  assert.equal(
    r.totals.received,
    r.totals.electronicReceived + r.totals.cashReceived + r.totals.otherReceived,
  );
  const st = c.students.find((e) => e.id === "e1");
  assert.equal(st.electronicReceived + st.cashReceived + st.otherReceived, st.received);
});
test("Stripe test labels are classified case-insensitively and excluded from real revenue", () => {
  const s = data();
  s.payments = [
    { id: "test1", iscrizione: "e1", data: "2026-10-01", importo: 10, metodo: "Stripe test" },
    { id: "test2", iscrizione: "e1", data: "2026-10-01", importo: 20, metodo: "stripe test" },
    { id: "test3", iscrizione: "e1", data: "2026-10-01", importo: 30, metodo: "STRIPE_TEST" },
    { id: "live", iscrizione: "e1", data: "2026-10-01", importo: 40, metodo: "Stripe" },
  ];
  const c = operationalReport(s, s.users[0], range, "2026-10-06").courses.find((x) => x.id === "c1");
  assert.equal(c.received, 4000);
  assert.equal(c.testReceived, 6000);
  assert.equal(c.electronicReceived, 4000);
  assert.equal(c.received, c.electronicReceived + c.cashReceived + c.otherReceived);
});
test("Payment split follows the same date and course filters as the card", () => {
  const s = mixed(),
    day = operationalReport(s, s.users[0], { inizio: "2026-10-02", fine: "2026-10-02" }, "2026-10-06");
  assert.equal(day.totals.cashReceived, 0);
  assert.equal(day.totals.electronicReceived, 1050);
  const other = operationalReport(s, s.users[0], { ...range, corso: "c2" }, "2026-10-06");
  assert.equal(other.totals.received, 0);
  assert.equal(other.totals.electronicReceived + other.totals.cashReceived + other.totals.otherReceived, 0);
});
test("Payment split respects teacher scope and classification of method labels", () => {
  const s = mixed(),
    t = s.users.find((u) => u.id === "t1"),
    teacher = operationalReport(s, t, range, "2026-10-06");
  assert(!teacher.courses.some((c) => !s.courses.find((x) => x.id === c.id && x.docente === "t1")));
  assert.equal(
    teacher.totals.cashReceived,
    teacher.courses.reduce((n, c) => n + c.cashReceived, 0),
  );
  assert.equal(paymentMethodClass("paypal"), "electronic");
  assert.equal(paymentMethodClass("Stripe"), "electronic");
  assert.equal(paymentMethodClass("Stripe test"), "test");
  assert.equal(paymentMethodClass("Contanti"), "cash");
  assert.equal(paymentMethodClass("Bonifico"), "other");
  assert.equal(paymentMethodClass(""), "other");
});
test("CSV exposes the payment split columns", () => {
  const s = mixed(),
    csv = reportCSV(operationalReport(s, s.users[0], range, "2026-10-06"));
  assert(csv.includes("Pagamenti elettronici Stripe+PayPal EUR"));
  assert(csv.includes('"30.50";"35.00";"62.00"'));
});
test("Preview engine: cash payments land in the cash box, card payments in other methods, never in electronic", () => {
  const e = createDemoEngine(),
    date = today(),
    input = { inizio: date, fine: date },
    before = e.perform("reports", input, "Docente").totals;
  e.perform("payment", { revision: 1, iscrizione: "e1", metodo: "Contanti", importo: 40 }, "Docente");
  e.perform("payment", { revision: 2, iscrizione: "e1", metodo: "Carta", importo: 10 }, "Docente");
  const after = e.perform("reports", input, "Docente").totals;
  assert.equal(after.cashReceived - before.cashReceived, 4000);
  assert.equal(after.otherReceived - before.otherReceived, 1000);
  assert.equal(after.electronicReceived, before.electronicReceived);
  assert.equal(after.received, after.cashReceived + after.electronicReceived + after.otherReceived);
});
