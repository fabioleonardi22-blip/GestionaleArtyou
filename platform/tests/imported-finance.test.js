import { test } from "node:test";
import assert from "node:assert/strict";
import { importedFinance, importedFinanceCSV } from "../public/imported-finance.js";
const seed = () => ({
  courses: [{ id: "c1" }, { id: "c2" }],
  ledger: [
    { id: "a", tipo: "nuovo corso", data: "2026-09-15", importo: 75, corso: "c1", stripeID: "pi1" },
    { id: "b", tipo: "Tesseramento", data: "2026-10-01", importo: 30 },
    { id: "c", tipo: "rinnovo corso", data: "2026-10-02", importo: 75, corso: "" },
  ],
  expenses: [
    { id: "x", tipo: "Generale", data: "2026-09-15", importo: 10 },
    { id: "y", tipo: "Per Corso", data: "2026-09-15", importo: 1.01, corsi: ["c1", "c2"] },
  ],
});
test("Monthly snapshot includes memberships and ambiguous receipts once; course balances exclude unlinked receipts and general expenses", () => {
  const r = importedFinance(seed());
  assert.equal(r.incoming, 18000);
  assert.equal(r.outgoing, 1101);
  assert.equal(r.unlinked.length, 1);
  assert.equal(r.courses[0].incoming, 7500);
  assert.equal(r.courses[0].outgoing, 51);
  assert.equal(r.courses[1].outgoing, 50);
  assert.equal(importedFinance(seed(), { from: "2026-10-01" }).incoming, 10500);
});
test("Duplicate external payment IDs and invalid dates are excluded; CSV neutralizes formulas", () => {
  const s = seed();
  s.ledger.push(
    { ...s.ledger[0], id: "duplicate" },
    { id: "bad", tipo: "nuovo corso", data: "2026-02-31", importo: 10 },
  );
  s.ledger[0].nome = "=IMPORTXML()";
  const r = importedFinance(s);
  assert.equal(r.issues.length, 2);
  assert.equal(r.incoming, 18000);
  assert.match(importedFinanceCSV(r), /'=IMPORTXML/);
  assert.throws(() => importedFinance(s, { from: "2026-10-01", to: "2026-09-01" }));
});

import { financialReceipts } from "../public/imported-finance.js";
import { financeAction, validateFinancialDecisions } from "../lib/finance.js";
const account = () => ({
  users: [{ id: "u", nome: "Allievo" }],
  courses: [
    { id: "c1", nome: "Primo" },
    { id: "c2", nome: "Secondo" },
  ],
  enrollments: [{ id: "e", utente: "u", corso: "c1" }],
  memberships: [{ id: "m", utente: "u" }],
  ledger: [
    {
      id: "l",
      tipo: "nuovo corso",
      data: "2026-10-01",
      importo: 75,
      utente: "u",
      corso: "c1",
      metodo: "cash",
    },
  ],
  payments: [],
  membershipPayments: [],
  expenses: [],
  refunds: [],
  transfers: [],
});
const admin = { id: "admin", ruolo: "Amministratore" };
test("Unified finance counts new receipts and memberships, excludes Stripe tests, and deduplicates matching external IDs", () => {
  const s = account();
  s.ledger[0].stripeID = "pi_1";
  s.payments = [
    { id: "duplicate", iscrizione: "e", data: "2026-10-01", importo: 75, metodo: "stripe", stripeID: "pi_1" },
    { id: "new", iscrizione: "e", data: "2026-10-02", importo: 50, metodo: "Contanti" },
    { id: "test", iscrizione: "e", data: "2026-10-02", importo: 10, metodo: "Stripe test" },
  ];
  s.membershipPayments = [{ id: "card", tessera: "m", data: "2026-10-03", importo: 30, metodo: "Bonifico" }];
  const r = importedFinance(s);
  assert.equal(r.incoming, 15500);
  assert.equal(r.historicalIncoming, 7500);
  assert.equal(r.newIncoming, 8000);
  assert.equal(r.duplicates.length, 1);
  assert.equal(r.testPayments, 1);
  assert.equal(r.courses[0].incoming, 12500);
  assert.equal(r.pending.length, 0);
});
test("Possible cash duplicates stay pending; verified links count once and independent receipts require an audited decision", () => {
  const s = account();
  s.payments = [{ id: "cash", iscrizione: "e", data: "2026-10-01", importo: 75, metodo: "Contanti" }];
  assert.equal(importedFinance(s).pending.length, 1);
  assert.equal(importedFinance(s).incoming, 7500);
  assert.throws(
    () =>
      financeAction(
        s,
        { id: "student", ruolo: "Membro" },
        { action: "payment", id: "payments:cash", mode: "additional", note: "Verificato nella fonte" },
      ),
    /Operazione non consentita/,
  );
  assert.throws(
    () =>
      financeAction(s, admin, {
        action: "payment",
        id: "payments:cash",
        mode: "linked",
        ledgerId: "wrong",
        note: "Verificato nella fonte",
      }),
    /non corrisponde/,
  );
  financeAction(s, admin, {
    action: "payment",
    id: "payments:cash",
    mode: "linked",
    ledgerId: "l",
    note: "Verificato nella fonte",
  });
  assert.equal(importedFinance(s).incoming, 7500);
  assert.equal(s.audit.length, 1);
  assert.equal(importedFinance(s).pending.length, 0);
  const separate = account();
  separate.payments = s.payments;
  financeAction(separate, admin, {
    action: "payment",
    id: "payments:cash",
    mode: "additional",
    note: "Due incassi distinti sul registro",
  });
  assert.equal(importedFinance(separate).incoming, 15000);
  assert.throws(
    () =>
      financeAction(separate, admin, {
        action: "payment",
        id: "payments:cash",
        mode: "additional",
        note: "Due incassi distinti sul registro",
      }),
    /già verificato/,
  );
});
test("Course reconciliation preserves amount and user, logs previous values, and rejects conflicting reassignment", () => {
  const s = account();
  s.ledger[0].corso = "";
  assert.equal(importedFinance(s).unlinked.length, 1);
  assert.throws(
    () => financeAction(s, admin, { action: "course", id: "l", courseId: "c1", note: "corta" }),
    /nota/,
  );
  financeAction(s, admin, {
    action: "course",
    id: "l",
    courseId: "c1",
    note: "Registro del corso verificato",
  });
  assert.equal(s.ledger[0].importo, 75);
  assert.equal(s.ledger[0].utente, "u");
  assert.equal(s.audit[0].previous.corso, "");
  assert.equal(importedFinance(s).unlinked.length, 0);
  assert.equal(importedFinance(s).incoming, 7500);
  assert.throws(
    () =>
      financeAction(s, admin, {
        action: "course",
        id: "l",
        courseId: "c2",
        note: "Registro del corso verificato",
      }),
    /altro corso/,
  );
});
test("All registered outgoing movements count once; ambiguous teacher costs stay only in general balance", () => {
  const s = account();
  s.expenses = [
    { id: "general", data: "2026-10-01", tipo: "Generale", importo: 10 },
    { id: "course", data: "2026-10-01", tipo: "Per Corso", importo: 1.01, corsi: ["c1", "c2"] },
  ];
  s.refunds = [{ id: "refund", data: "2026-10-02", importo: 3, docente: "t" }];
  s.transfers = [
    { id: "pay", data: "2026-10-03", importo: 5, corso: "c1" },
    { id: "pay", data: "2026-10-03", importo: 5, corso: "c1" },
  ];
  const r = importedFinance(s);
  assert.equal(r.outgoing, 1901);
  assert.equal(r.net, 5599);
  assert.equal(r.unallocatedOutgoing, 300);
  assert.equal(r.courses[0].outgoing, 551);
  assert.equal(r.courses[1].outgoing, 50);
  assert.equal(r.issues.length, 1);
});
test("Conflicting external IDs never add a second receipt and backup decisions require valid unique references", () => {
  const s = account();
  s.ledger[0].stripeID = "pi";
  s.payments = [
    { id: "p", data: "2026-10-01", importo: 100, iscrizione: "e", stripeID: "pi", metodo: "stripe" },
  ];
  const r = importedFinance(s);
  assert.equal(r.incoming, 7500);
  assert.equal(r.issues.length, 1);
  assert.throws(
    () =>
      validateFinancialDecisions(
        [{ id: "payments:absent", mode: "additional", note: "Verifica registro" }],
        s,
      ),
    /non presente/,
  );
  assert.deepEqual(validateFinancialDecisions(undefined, s), []);
  assert.throws(
    () =>
      validateFinancialDecisions(
        [{ id: "payments:p", mode: "linked", ledgerId: "absent", note: "Verifica registro" }],
        s,
      ),
    /non valido/,
  );
});

test("Imported cash coincidences warn without changing totals and respect period filters", () => {
  const s = account();
  s.ledger.push({ ...s.ledger[0], id: "other-import", metodo: "Contanti" });
  const report = importedFinance(s);
  assert.equal(report.incoming, 15000);
  assert.equal(report.importedWarnings.length, 1);
  assert.equal(report.importedWarnings[0].additionalAmount, 7500);
  assert.deepEqual(
    report.importedWarnings[0].rows.map((r) => r.id),
    ["l", "other-import"],
  );
  assert.equal(importedFinance(s, { from: "2026-10-02" }).importedWarnings.length, 0);
});
test("Distinct Stripe receipts, courses, users and unidentified receipts do not produce import warnings", () => {
  const s = account();
  const r = s.ledger[0];
  s.ledger.push(
    { ...r, id: "stripe-a", metodo: "stripe", stripeID: "pi_a" },
    { ...r, id: "stripe-b", metodo: "stripe", stripeID: "pi_b" },
    { ...r, id: "course", corso: "c2" },
    { ...r, id: "user", utente: "other" },
    { ...r, id: "unknown", utente: "" },
  );
  assert.equal(importedFinance(s).importedWarnings.length, 0);
});
test("Zero and bank receipts are reviewable while same-ID exclusions are not flagged twice", () => {
  const s = account();
  s.ledger = [
    { id: "a", tipo: "Tesseramento", data: "2026-10-01", importo: 0, utente: "u", metodo: "Bonifico" },
    { id: "b", tipo: "tesseramento", data: "2026-10-01", importo: 0, utente: "u", metodo: "bank_transfer" },
  ];
  s.ledger.push({ ...s.ledger[0] });
  const r = importedFinance(s);
  assert.equal(r.importedWarnings.length, 1);
  assert.equal(r.importedWarnings[0].rows.length, 2);
  assert.equal(r.incoming, 0);
});
