import test from "node:test";
import assert from "node:assert/strict";
import { demoSeed } from "../public/demo-engine.js";
import { enrollmentDues } from "../public/dues.js";
import { visibleState } from "../lib/access.js";
import { operationalPayments, operationalState, schoolFinance, outgoingsReport } from "../public/money-sources.js";

function scenario() {
  const state = demoSeed();
  state.ledger = [{ id: "historic-only", importo: 999, data: "2026-10-10" }];
  state.payments = [
    { id: "p1", iscrizione: "e2", importo: 75, data: "2026-10-10", metodo: "Contanti" },
    { id: "p2", iscrizione: "e3", importo: 500, data: "2026-10-11", metodo: "Bonifico" },
  ];
  state.membershipPayments = [];
  return state;
}
const sumPayments = (state) =>
  state.payments.reduce((total, payment) => total + Math.round(payment.importo * 100), 0);

test("Il gestionale usa esclusivamente i pagamenti registrati nelle proprie collezioni", () => {
  const state = scenario();
  assert.deepEqual(operationalPayments(state), state.payments);
  const report = schoolFinance(state);
  assert.equal(report.incoming, sumPayments(state));
  assert.equal(report.rows.length, 2);
  assert.ok(report.rows.every((row) => row.origin === "Pagamento Artyou"));
  assert.equal(report.pending.length, 0);
});

test("Totale per corso in amministrazione = pagamenti visti dal docente", () => {
  const state = scenario();
  const report = schoolFinance(state);
  for (const course of state.courses) {
    const teacher = state.users.find((user) => user.id === course.docente);
    if (!teacher) continue;
    const view = visibleState(operationalState(state), teacher);
    const ids = new Set(view.enrollments.filter((enrollment) => enrollment.corso === course.id).map((e) => e.id));
    const teacherTotal = view.payments
      .filter((payment) => ids.has(payment.iscrizione))
      .reduce((total, payment) => total + Math.round(payment.importo * 100), 0);
    assert.equal(report.courses.find((row) => row.id === course.id).incoming, teacherTotal, course.nome);
  }
});

test("Allievi e docenti vedono i pagamenti registrati nel gestionale", () => {
  const state = scenario();
  for (const actor of state.users.filter((user) => user.ruolo !== "Amministratore")) {
    const view = visibleState(operationalState(state), actor);
    assert.ok(view.payments.every((payment) => state.payments.some((row) => row.id === payment.id)), actor.nome);
  }
});

test("Le scadenze dell'allievo usano i pagamenti del gestionale", () => {
  const state = scenario();
  const enrollment = state.enrollments.find((row) => row.id === "e2");
  const withPayments = enrollmentDues(state, enrollment, "2027-12-31");
  const withoutPayments = enrollmentDues({ ...state, payments: [] }, enrollment, "2027-12-31");
  assert.equal(withPayments.totalPaid - withoutPayments.totalPaid, 7500);
});

test("Un nuovo pagamento compare subito nelle finanze, nelle scadenze e nella vista docente", () => {
  const state = scenario();
  const enrollment = state.enrollments.find((row) => row.id === "e1");
  const before = enrollmentDues(state, enrollment, "2027-12-31").totalPaid;
  const adminBefore = schoolFinance(state).courses.find((row) => row.id === enrollment.corso).incoming;
  state.payments.push({
    id: "new-1",
    iscrizione: enrollment.id,
    importo: 40,
    data: "2026-10-12",
    metodo: "Contanti",
    registratoDa: "t1",
  });
  assert.equal(enrollmentDues(state, enrollment, "2027-12-31").totalPaid - before, 4000);
  assert.equal(schoolFinance(state).courses.find((row) => row.id === enrollment.corso).incoming - adminBefore, 4000);
  const teacher = state.users.find((user) => user.id === state.courses.find((course) => course.id === enrollment.corso).docente);
  assert.ok(visibleState(operationalState(state), teacher).payments.some((payment) => payment.id === "new-1"));
});

test("Uscite: annullate e versamenti del docente non entrano nei totali", () => {
  const state = scenario();
  state.expenses = [
    { id: "x1", tipo: "Generale", nome: "Affitto", importo: 300, data: "2026-10-05" },
    { id: "x2", tipo: "Per Corso", corsi: ["c1"], nome: "Materiali", importo: 40, data: "2026-10-06" },
    { id: "x3", tipo: "Generale", nome: "Doppia", importo: 300, data: "2026-10-05", annullata: true, motivoAnnullamento: "doppia" },
  ];
  state.transfers = [
    { id: "t1", docente: "t1", direzione: "Associazione → Docente", importo: 200, data: "2026-10-10" },
    { id: "t2", docente: "t1", direzione: "Docente → Associazione", importo: 110, data: "2026-10-10" },
  ];
  state.refunds = [{ id: "r1", docente: "t1", importo: 15, data: "2026-10-11" }];
  const report = outgoingsReport(state);
  assert.equal(report.total, 55500);
  assert.equal(report.general, 30000);
  assert.equal(report.courses, 4000);
  assert.equal(report.teachers, 21500);
  assert.equal(report.cancelled, 1);
  assert.equal(schoolFinance(state).outgoing, 55500);
  assert.equal(outgoingsReport(state, { from: "2026-10-10" }).total, 21500);
});

test("Uscite: costo sale e materiali hanno totali propri", () => {
  const state = scenario();
  state.expenses = [
    { id: "s1", tipo: "Generale", categoria: "Costo sale", sala: "San Giovanni", importo: 400, data: "2026-10-01" },
    { id: "s2", tipo: "Per Corso", corsi: ["c1"], categoria: "Costo sale", importo: 100, data: "2026-10-02" },
    { id: "m1", tipo: "Per Corso", corsi: ["c1", "c3"], categoria: "Materiali", importo: 60, data: "2026-10-03" },
    { id: "u1", tipo: "Generale", categoria: "Utenze", importo: 80, data: "2026-10-04" },
  ];
  const report = outgoingsReport(state);
  assert.equal(report.rooms, 50000);
  assert.equal(report.materials, 6000);
  assert.equal(report.otherGeneral, 8000);
  assert.equal(report.otherCourses, 0);
  assert.equal(report.total, 64000);
  assert.equal(report.rooms + report.materials + report.show + report.shirts + report.insurance + report.otherGeneral + report.otherCourses + report.teachers, report.total);
  assert.equal(schoolFinance(state).outgoing, 64000);
});

test("Uscite: magliette, assicurazioni e materiali spettacolo hanno totali propri", () => {
  const state = scenario();
  state.expenses = [
    { id: "a", tipo: "Generale", categoria: "Magliette", importo: 150, data: "2026-10-01" },
    { id: "b", tipo: "Generale", categoria: "Assicurazioni", importo: 300, data: "2026-10-01" },
    { id: "c", tipo: "Per Corso", corsi: ["c1"], categoria: "Materiali spettacolo", importo: 90, data: "2026-10-01" },
    { id: "d", tipo: "Generale", categoria: "Altro", importo: 10, data: "2026-10-01" },
  ];
  const report = outgoingsReport(state);
  assert.equal(report.shirts, 15000);
  assert.equal(report.insurance, 30000);
  assert.equal(report.show, 9000);
  assert.equal(report.otherGeneral + report.otherCourses, 1000);
  assert.equal(report.total, 55000);
});

test("Incassi spettacoli aggregati entrano una volta sola e sono deduplicati con i pagamenti Artyou", () => {
  const state = scenario();
  state.payments.push({
    id: "existing-show",
    iscrizione: "e2",
    importo: 20,
    data: "2026-10-14",
    metodo: "stripe",
    stripeID: "already-recorded",
  });
  state.showReceipts = {
    available: true,
    receipts: [
      { id: "show-one", event: "Spettacolo A", date: "2026-10-12", amount: 30, currency: "EUR", method: "Carta (Stripe)", reference: "pi-show-1", status: "verified" },
      { id: "show-one", event: "Duplicato", date: "2026-10-12", amount: 30, currency: "EUR", method: "Carta (Stripe)", reference: "pi-show-1", status: "verified" },
      { id: "show-two", event: "Spettacolo B", date: "2026-10-13", amount: 15, currency: "EUR", method: "Contanti", status: "manual_confirmed" },
      { id: "show-three", event: "Già registrato", date: "2026-10-14", amount: 20, currency: "EUR", reference: "already-recorded", status: "verified" },
    ],
  };
  const report = schoolFinance(state);
  assert.equal(report.showReceiptsCount, 2);
  assert.equal(report.showReceiptsDuplicates, 2);
  assert.equal(report.rows.filter((row) => row.origin === "Sito Artyou · spettacoli").length, 2);
  assert.equal(report.incoming, sumPayments(state) + 4500);
  assert.equal(schoolFinance(state, { from: "2026-10-13" }).showReceiptsCount, 1);
});

test("I pagamenti Stripe test sono esclusi dalle finanze reali", () => {
  const state = scenario();
  state.payments.push({ id: "test-payment", iscrizione: "e1", importo: 75, data: "2026-10-12", metodo: "Stripe test" });
  const report = schoolFinance(state);
  assert.equal(report.rows.some((row) => row.originalId === "test-payment"), false);
  assert.equal(operationalState(state).payments.some((payment) => payment.id === "test-payment"), true);
});
