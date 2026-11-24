import { test } from "node:test";
import assert from "node:assert/strict";
import { enrollmentDues, installmentSchedule } from "../public/dues.js";
const fixture = () => ({
  courses: [{ id: "c", inizio: "2026-01-01", fine: "2026-04-30", mensile: 75, treRate: 195, annuale: 570 }],
  payments: [],
});
const enrollment = { id: "e", corso: "c", inizio: "2026-01-31", piano: "Mensile", sospesa: false };
test("Monthly schedule clamps month ends without drifting the original day", () => {
  assert.deepEqual(
    installmentSchedule(fixture(), enrollment).rows.map((r) => r.data),
    ["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30"],
  );
});
test("Partial payments allocate oldest first, preserving the exact residual", () => {
  const s = fixture();
  s.payments = [{ iscrizione: "e", importo: 100, data: "2026-02-01" }];
  const r = enrollmentDues(s, enrollment, "2026-03-01");
  assert.equal(r.rows[0].remaining, 0);
  assert.equal(r.rows[1].paid, 2500);
  assert.equal(r.rows[1].remaining, 5000);
  assert.equal(r.overdue, 5000);
  assert.equal(r.remaining, 20000);
  assert.equal(r.expected, 30000);
});
test("Advance payments do not disappear and excess payments become credit", () => {
  const s = fixture();
  s.payments = [{ iscrizione: "e", importo: 350, data: "2026-01-01" }];
  const r = enrollmentDues(s, enrollment, "2026-01-31");
  assert.equal(r.remaining, 0);
  assert.equal(r.overdue, 0);
  assert.equal(r.credit, 5000);
  assert.equal(r.next, null);
});
test("Future payments and unrelated enrollments are not applied", () => {
  const s = fixture();
  s.payments = [
    { iscrizione: "e", importo: 75, data: "2026-04-01" },
    { iscrizione: "other", importo: 500, data: "2026-01-01" },
  ];
  assert.equal(enrollmentDues(s, enrollment, "2026-03-01").totalPaid, 0);
});
test("Registered installment amounts survive course price changes", () => {
  const s = fixture();
  s.courses[0].mensile = 200;
  const e = {
    ...enrollment,
    scadenze: [
      { data: "2026-02-01", importo: 19.99 },
      { data: "2026-03-01", importo: 19.99 },
    ],
  };
  const r = enrollmentDues(s, e, "2026-02-01");
  assert.equal(r.expected, 3998);
  assert.equal(r.overdue, 0);
  assert.equal(r.source, "Registrato");
});
test("Missing, ambiguous and suspended data do not yield invented balances", () => {
  const s = fixture();
  s.importMetadata = { iscrizioniComplete: false };
  assert.equal(enrollmentDues(s, enrollment, "2026-02-01").available, true);
  delete s.importMetadata;
  assert.equal(enrollmentDues(s, { ...enrollment, sospesa: true }, "2026-02-01").available, false);
  s.courses[0].mensile = null;
  assert.equal(enrollmentDues(s, enrollment, "2026-02-01").available, false);
});
test("Invalid dates, plans, prices and registered schedules are rejected", () => {
  for (const e of [
    { ...enrollment, inizio: "2026-02-30" },
    { ...enrollment, piano: "Invalid" },
    { ...enrollment, scadenze: [{ data: "2026-02-30", importo: 50 }] },
    {
      ...enrollment,
      scadenze: [
        { data: "2026-02-01", importo: 50 },
        { data: "2026-02-01", importo: 50 },
      ],
    },
  ])
    assert.equal(installmentSchedule(fixture(), e).available, false);
  const s = fixture();
  s.payments = [{ iscrizione: "e", importo: -1, data: "2026-01-01" }];
  assert.equal(enrollmentDues(s, enrollment, "2026-02-01").available, false);
});
test("Three-part and annual plans preserve their different installment amounts", () => {
  const s = fixture();
  s.courses[0].fine = "2026-12-31";
  assert.equal(installmentSchedule(s, { ...enrollment, piano: "Annuale (3 rate)" }).rows.length, 3);
  assert.equal(installmentSchedule(s, { ...enrollment, piano: "Annuale (1 rata)" }).rows[0].amount, 57000);
});


test("Stripe test payments never reduce operational course dues", () => {
  const s = fixture();
  s.payments = [{ iscrizione: "e", importo: 300, data: "2026-01-01", metodo: "Stripe test" }];
  const r = enrollmentDues(s, enrollment, "2026-01-31");
  assert.equal(r.totalPaid, 0);
  assert.equal(r.remaining, 30000);
});
