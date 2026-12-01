import { test } from "node:test";
import assert from "node:assert/strict";
import { financialReceipts, importedFinance, importedFinanceCSV } from "../public/imported-finance.js";

const seed = () => ({
  users: [{ id: "u", nome: "Allievo" }, { id: "teacher", nome: "Docente", ruolo: "Docente" }],
  courses: [{ id: "c1", nome: "Primo" }, { id: "c2", nome: "Secondo" }],
  enrollments: [{ id: "e", utente: "u", corso: "c1" }],
  memberships: [{ id: "m", utente: "u", numero: "12" }],
  payments: [{ id: "p1", iscrizione: "e", data: "2026-10-01", importo: 75, metodo: "Contanti" }],
  membershipPayments: [{ id: "mp1", tessera: "m", data: "2026-10-02", importo: 30, metodo: "Bonifico" }],
  expenses: [
    { id: "x1", tipo: "Generale", data: "2026-09-15", importo: 10 },
    { id: "x2", tipo: "Per Corso", data: "2026-09-15", importo: 1.01, corsi: ["c1", "c2"] },
  ],
  refunds: [],
  transfers: [],
  ledger: [{ id: "legacy", tipo: "Rinnovo corso", data: "2026-10-01", importo: 999 }],
});

test("Il riepilogo include solo pagamenti Artyou e quote tessere, mai il vecchio ledger", () => {
  const state = seed();
  const report = importedFinance(state);
  assert.equal(report.incoming, 10500);
  assert.equal(report.outgoing, 1101);
  assert.equal(report.net, 9399);
  assert.equal(report.rows.length, 2);
  assert.equal(report.unlinked.length, 0);
  assert.equal(report.rows.every((row) => row.origin === "Pagamento Artyou"), true);
  assert.equal(report.historicalIncoming, 0);
  assert.equal(report.newIncoming, 10500);
});

test("I pagamenti duplicati, con riferimenti mancanti, data non valida o importo zero sono segnalati", () => {
  const state = seed();
  state.payments.push(
    { ...state.payments[0] },
    { id: "bad-date", iscrizione: "e", data: "2026-02-31", importo: 10, metodo: "Contanti" },
    { id: "zero", iscrizione: "e", data: "2026-10-03", importo: 0, metodo: "Contanti" },
    { id: "missing-enrollment", iscrizione: "absent", data: "2026-10-03", importo: 10, metodo: "Contanti" },
  );
  const report = importedFinance(state);
  assert.equal(report.rows.length, 2);
  assert.equal(report.issues.length, 4);
});

test("Stripe test non entra nelle finanze reali", () => {
  const state = seed();
  state.payments.push({ id: "test", iscrizione: "e", data: "2026-10-03", importo: 10, metodo: "Stripe test" });
  const result = financialReceipts(state);
  assert.equal(result.tests, 1);
  assert.equal(result.rows.some((row) => row.originalId === "test"), false);
});

test("I duplicati di ID nelle uscite vengono esclusi e il CSV neutralizza le formule", () => {
  const state = seed();
  state.expenses.push({ ...state.expenses[0] });
  state.payments[0].nome = "=IMPORTXML()";
  const report = importedFinance(state);
  assert.ok(report.issues.some((issue) => /duplicato/.test(issue.reason)));
  assert.match(importedFinanceCSV(report), /'=IMPORTXML/);
  assert.throws(() => importedFinance(state, { from: "2026-10-01", to: "2026-09-01" }), /Intervallo non valido/);
});

test("Le uscite per corso sono ripartite in centesimi e quelle senza riferimento restano nel totale generale", () => {
  const state = seed();
  state.expenses = [
    { id: "general", tipo: "Generale", data: "2026-10-01", importo: 10 },
    { id: "course", tipo: "Per Corso", data: "2026-10-01", importo: 1.01, corsi: ["c1", "c2"] },
    { id: "unallocated", tipo: "Per Corso", data: "2026-10-02", importo: 5, corsi: ["missing"] },
  ];
  state.refunds = [{ id: "refund", data: "2026-10-02", importo: 3, docente: "teacher" }];
  const report = importedFinance(state);
  assert.equal(report.outgoing, 1901 + 500 + 300);
  assert.equal(report.unallocatedOutgoing, 800);
  assert.equal(report.courses.find((row) => row.id === "c1").outgoing, 551);
  assert.equal(report.courses.find((row) => row.id === "c2").outgoing, 50);
});

test("Un nuovo pagamento è incluso una volta e la membership resta distinta dai corsi", () => {
  const state = seed();
  state.payments.push({ id: "p2", iscrizione: "e", data: "2026-10-03", importo: 50, metodo: "Bonifico" });
  const report = importedFinance(state);
  assert.equal(report.incoming, 15500);
  assert.equal(report.courses.find((row) => row.id === "c1").incoming, 12500);
  assert.equal(report.rows.filter((row) => row.collection === "membershipPayments").length, 1);
});
