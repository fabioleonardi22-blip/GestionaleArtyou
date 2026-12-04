import test from "node:test";
import assert from "node:assert/strict";
import { demoSeed } from "../public/demo-engine.js";
import { enrollmentDues } from "../public/dues.js";
import { visibleState } from "../lib/access.js";
import {
  isReferencePayment,
  operationalState,
  schoolFinance,
} from "../public/money-sources.js";

// Scenario: il gestionale registra i propri pagamenti; le copie conservate nell'archivio storico
// non devono mai alterare i saldi operativi.
function scenario() {
  const s = demoSeed();
  s.ledger = [
    {
      id: "archive-ledger-a",
      tipo: "rinnovo corso",
      nome: "X",
      data: "2026-10-10",
      metodo: "Contanti",
      importo: 75,
      utente: "m2",
      corso: "c1",
      origin: "archivio storico",
    },
    {
      id: "archive-ledger-b",
      tipo: "nuovo corso",
      nome: "Y",
      data: "2026-10-11",
      metodo: "Bonifico",
      importo: 500,
      utente: "m3",
      corso: "c3",
      origin: "archivio storico",
    },
  ];
  s.payments.push(
    {
      id: "archive-pay-1",
      iscrizione: "e2",
      importo: 75,
      data: "2026-10-10",
      metodo: "Contanti",
      fonte: "Archivio storico · copia",
      readOnly: true,
    },
    {
      id: "archive-pay-2",
      iscrizione: "e3",
      importo: 500,
      data: "2026-10-11",
      metodo: "Bonifico",
      fonte: "Archivio storico · verifica manuale",
    },
  );
  return s;
}
const sum = (s) =>
  s.payments.filter((p) => !isReferencePayment(p)).reduce((n, p) => n + Math.round(p.importo * 100), 0);

test("Copie archivio storico riconosciute, pagamenti del gestionale no", () => {
  assert.equal(isReferencePayment({ id: "archive-pay-x" }), false);
  assert.equal(isReferencePayment({ id: "abc", fonte: "Archivio storico · copia" }), true);
  assert.equal(isReferencePayment({ id: "abc", registratoDa: "t1", metodo: "Contanti" }), false);
});

test("Pagamenti già salvati con i vecchi marcatori restano esclusi dai saldi", () => {
  // Record scritti nel database prima della rimozione dell'importazione legacy:
  // id "im-pay-…" e/o fonte con la vecchia dicitura, senza i nuovi flag.
  assert.equal(isReferencePayment({ id: "im-pay-ch_123", importo: 75 }), true);
  assert.equal(isReferencePayment({ id: "x1", fonte: "InfinityMundi · mirror" }), true);
  assert.equal(isReferencePayment({ id: "x2", fonte: "Infinity Mundi · ricostruito da finanze" }), true);
  assert.equal(isReferencePayment({ id: "x3", origin: "InfinityMundi" }), true);
  // Un pagamento del gestionale con un id simile ma non uguale non viene escluso per errore.
  assert.equal(isReferencePayment({ id: "pay-im-pay-1", metodo: "Contanti" }), false);

  const s = scenario();
  const beforeCount = operationalState(s).payments.length;
  const before = schoolFinance(operationalState(s)).incoming;
  s.payments.push(
    { id: "im-pay-ch_999", iscrizione: "e2", importo: 120, data: "2026-10-05", metodo: "Stripe", fonte: "InfinityMundi · mirror" },
    { id: "im-pay-abc", iscrizione: "e3", importo: 60, data: "2026-10-06", metodo: "Contanti" },
  );
  assert.equal(operationalState(s).payments.length, beforeCount, "i vecchi record non diventano operativi");
  assert.equal(schoolFinance(operationalState(s)).incoming, before, "i vecchi record non alterano le entrate");
  assert.equal(schoolFinance(s).incoming, sum(s), "anche leggendo lo stato completo contano solo i pagamenti del gestionale");
});

test("Le entrate della scuola sommano solo i pagamenti del gestionale", () => {
  const s = scenario();
  const report = schoolFinance(s);
  assert.equal(report.incoming, sum(s));
  assert.equal(
    report.pending.length,
    0,
    "nessun pagamento resta in attesa per somiglianza con archivio storico",
  );
  assert.ok(report.rows.every((r) => r.origin === "Nuovo pagamento"));
});

test("Totale per corso in amministrazione = pagamenti visti dal docente", () => {
  const s = scenario();
  const report = schoolFinance(s);
  for (const course of s.courses) {
    const teacher = s.users.find((u) => u.id === course.docente);
    if (!teacher) continue;
    const view = visibleState(operationalState(s), teacher);
    const ids = new Set(view.enrollments.filter((e) => e.corso === course.id).map((e) => e.id));
    const teacherTotal = view.payments
      .filter((p) => ids.has(p.iscrizione))
      .reduce((n, p) => n + Math.round(p.importo * 100), 0);
    assert.equal(report.courses.find((c) => c.id === course.id).incoming, teacherTotal, course.nome);
  }
});

test("Allievo e docente non vedono le copie archivio storico", () => {
  const s = scenario();
  for (const actor of s.users.filter((u) => u.ruolo !== "Amministratore")) {
    const view = visibleState(operationalState(s), actor);
    assert.ok(
      view.payments.every((p) => !isReferencePayment(p)),
      actor.nome,
    );
  }
});

test("Le scadenze dell'allievo ignorano le copie archivio storico", () => {
  const s = scenario();
  const e = s.enrollments.find((e) => e.id === "e2");
  const withCopies = enrollmentDues(s, e, "2027-12-31");
  const without = enrollmentDues(
    { ...s, payments: s.payments.filter((p) => !isReferencePayment(p)) },
    e,
    "2027-12-31",
  );
  assert.equal(withCopies.totalPaid, without.totalPaid);
});

test("Un nuovo pagamento compare subito in tutte e tre le viste con lo stesso importo", () => {
  const s = scenario();
  const e = s.enrollments.find((e) => e.id === "e1");
  const before = enrollmentDues(s, e, "2027-12-31").totalPaid;
  const adminBefore = schoolFinance(s).courses.find((c) => c.id === e.corso).incoming;
  s.payments.push({
    id: "new-1",
    iscrizione: e.id,
    importo: 40,
    data: "2026-10-12",
    metodo: "Contanti",
    registratoDa: "t1",
  });
  assert.equal(enrollmentDues(s, e, "2027-12-31").totalPaid - before, 4000, "scheda allievo");
  assert.equal(
    schoolFinance(s).courses.find((c) => c.id === e.corso).incoming - adminBefore,
    4000,
    "amministrazione",
  );
  const teacher = s.users.find((u) => u.id === s.courses.find((c) => c.id === e.corso).docente);
  assert.ok(
    visibleState(operationalState(s), teacher).payments.some((p) => p.id === "new-1"),
    "vista docente",
  );
});

test("Uscite: annullate e versamenti del docente non entrano nei totali", async () => {
  const { outgoingsReport } = await import("../public/money-sources.js");
  const s = scenario();
  s.expenses = [
    { id: "x1", tipo: "Generale", nome: "Affitto", importo: 300, data: "2026-10-05" },
    { id: "x2", tipo: "Per Corso", corsi: ["c1"], nome: "Materiali", importo: 40, data: "2026-10-06" },
    {
      id: "x3",
      tipo: "Generale",
      nome: "Doppia",
      importo: 300,
      data: "2026-10-05",
      annullata: true,
      motivoAnnullamento: "doppia",
    },
  ];
  s.transfers = [
    { id: "t1", docente: "t1", direzione: "Associazione → Docente", importo: 200, data: "2026-10-10" },
    { id: "t2", docente: "t1", direzione: "Docente → Associazione", importo: 110, data: "2026-10-10" },
  ];
  s.refunds = [{ id: "r1", docente: "t1", importo: 15, data: "2026-10-11" }];
  const r = outgoingsReport(s);
  assert.equal(r.total, 55500);
  assert.equal(r.general, 30000);
  assert.equal(r.courses, 4000);
  assert.equal(r.teachers, 21500);
  assert.equal(r.cancelled, 1);
  assert.equal(schoolFinance(s).outgoing, 55500, "Finanze usa gli stessi totali della pagina Uscite");
  assert.equal(outgoingsReport(s, { from: "2026-10-10" }).total, 21500, "filtro periodo");
});

test("Uscite: costo sale e materiali hanno totali propri, generali o per corso", async () => {
  const { outgoingsReport } = await import("../public/money-sources.js");
  const s = scenario();
  s.expenses = [
    {
      id: "s1",
      tipo: "Generale",
      categoria: "Costo sale",
      sala: "San Giovanni",
      importo: 400,
      data: "2026-10-01",
    },
    { id: "s2", tipo: "Per Corso", corsi: ["c1"], categoria: "Costo sale", importo: 100, data: "2026-10-02" },
    {
      id: "m1",
      tipo: "Per Corso",
      corsi: ["c1", "c3"],
      categoria: "Materiali",
      importo: 60,
      data: "2026-10-03",
    },
    { id: "u1", tipo: "Generale", categoria: "Utenze", importo: 80, data: "2026-10-04" },
  ];
  const r = outgoingsReport(s);
  assert.equal(r.rooms, 50000);
  assert.equal(r.materials, 6000);
  assert.equal(r.otherGeneral, 8000);
  assert.equal(r.otherCourses, 0);
  assert.equal(r.total, 64000);
  assert.equal(
    r.rooms + r.materials + r.show + r.shirts + r.insurance + r.otherGeneral + r.otherCourses + r.teachers,
    r.total,
  );
  assert.equal(schoolFinance(s).outgoing, 64000);
});

test("Uscite: magliette, assicurazioni e materiali spettacolo hanno totali propri", async () => {
  const { outgoingsReport } = await import("../public/money-sources.js");
  const s = scenario();
  s.expenses = [
    { id: "a", tipo: "Generale", categoria: "Magliette", importo: 150, data: "2026-10-01" },
    { id: "b", tipo: "Generale", categoria: "Assicurazioni", importo: 300, data: "2026-10-01" },
    {
      id: "c",
      tipo: "Per Corso",
      corsi: ["c1"],
      categoria: "Materiali spettacolo",
      importo: 90,
      data: "2026-10-01",
    },
    { id: "d", tipo: "Generale", categoria: "Altro", importo: 10, data: "2026-10-01" },
  ];
  const r = outgoingsReport(s);
  assert.equal(r.shirts, 15000);
  assert.equal(r.insurance, 30000);
  assert.equal(r.show, 9000);
  assert.equal(r.otherGeneral + r.otherCourses, 1000);
  assert.equal(r.total, 55000);
});


test("Stripe test payments are excluded consistently from school finance and teacher state", () => {
  const s = scenario();
  s.payments.push({ id: "stripe-test-course", iscrizione: "e1", importo: 75, data: "2026-10-12", metodo: "Stripe test" });
  const report = schoolFinance(s);
  assert.equal(report.rows.some((r) => r.originalId === "stripe-test-course"), false);
  assert.equal(operationalState(s).payments.some((p) => p.id === "stripe-test-course"), true);
  assert.equal(enrollmentDues(s, s.enrollments.find((e) => e.id === "e1"), "2027-12-31").totalPaid,
    enrollmentDues({ ...s, payments: s.payments.filter((p) => p.id !== "stripe-test-course") }, s.enrollments.find((e) => e.id === "e1"), "2027-12-31").totalPaid + 7500);
});


test("Incassi spettacoli aggregati entrano una volta sola e restano separati dai pagamenti del gestionale", () => {
  const s = scenario();
  s.showReceipts = {
    available: true,
    receipts: [
      { id: "show-booking:one", event: "Spettacolo A", date: "2026-10-12", amount: 30, currency: "EUR", method: "Carta (Stripe)", provider: "stripe", reference: "pi-show-1", status: "verified" },
      { id: "show-booking:one", event: "Duplicato", date: "2026-10-12", amount: 30, currency: "EUR", method: "Carta (Stripe)", provider: "stripe", reference: "pi-show-1", status: "verified" },
      { id: "show-booking:two", event: "Spettacolo B", date: "2026-10-13", amount: 15, currency: "EUR", method: "Contanti", provider: "cash", status: "manual_confirmed" },
      { id: "show-booking:three", event: "Già nello storico", date: "2026-10-14", amount: 20, currency: "EUR", method: "Carta", provider: "stripe", reference: "already-in-ledger", status: "verified" }
    ]
  };
  s.ledger.push({ id: "old-show", tipo: "altro", nome: "Vecchio spettacolo", data: "2026-10-14", importo: 20, stripeID: "already-in-ledger" });
  const report = schoolFinance(s);
  assert.equal(report.showReceiptsCount, 2);
  assert.equal(report.showReceiptsDuplicates, 2);
  assert.equal(report.rows.filter((r) => r.origin === "Sito Artyou · spettacoli").length, 2);
  assert.equal(report.incoming, importedFinanceExpected(s) + 4500);
  assert.equal(schoolFinance(s, { from: "2026-10-13" }).showReceiptsCount, 1);
});
function importedFinanceExpected(state) {
  return schoolFinance({ ...state, showReceipts: { available: false, receipts: [] } }).incoming;
}
