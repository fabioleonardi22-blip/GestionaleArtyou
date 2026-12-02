// Flusso completo dei contanti registrati dal Docente: stessa catena del server
// (cashPayment -> archivio -> visibleState -> report), senza database né rete.
import test from "node:test";
import assert from "node:assert/strict";
import { cashPayment } from "../lib/workflows.js";
import { visibleState } from "../lib/access.js";
import { operationalState } from "../public/money-sources.js";
import { operationalReport } from "../public/reports.js";
import { enrollmentDues } from "../public/dues.js";
import { teacherManualCashByCourse, teacherManualCashReport } from "../public/teacher-view.js";

const TODAY = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
const t1 = { id: "t1", ruolo: "Docente" };
const t2 = { id: "t2", ruolo: "Docente" };
const admin = { id: "admin", ruolo: "Amministratore" };
const fresh = () => ({
  users: [
    { id: "t1", nome: "Docente Test", ruolo: "Docente" },
    { id: "t2", nome: "Altro Docente", ruolo: "Docente" },
    { id: "s1", nome: "TEST Allievo", ruolo: "Membro" },
    { id: "s2", nome: "Allievo Altro", ruolo: "Membro" },
    { id: "admin", nome: "Admin", ruolo: "Amministratore" },
  ],
  courses: [
    {
      id: "c1",
      nome: "TEST · Corso A",
      docente: "t1",
      stato: "Pubblicato",
      inizio: TODAY.slice(0, 7) + "-01",
      fine: "2099-06-30",
      posti: 5,
      mensile: 10,
    },
    {
      id: "c2",
      nome: "Corso Altro",
      docente: "t2",
      stato: "Pubblicato",
      inizio: TODAY.slice(0, 7) + "-01",
      fine: "2099-06-30",
      posti: 5,
      mensile: 10,
    },
  ],
  enrollments: [
    {
      id: "e1",
      utente: "s1",
      corso: "c1",
      piano: "Mensile",
      inizio: TODAY.slice(0, 7) + "-01",
      scadenze: [{ data: TODAY.slice(0, 7) + "-01", importo: 10 }],
    },
    {
      id: "e2",
      utente: "s2",
      corso: "c2",
      piano: "Mensile",
      inizio: TODAY.slice(0, 7) + "-01",
      scadenze: [{ data: TODAY.slice(0, 7) + "-01", importo: 10 }],
    },
  ],
  lessons: [],
  attendance: [],
  memberships: [],
  campaigns: [],
  membershipPayments: [],
  audit: [],
  payments: [
    {
      id: "stripe-1",
      iscrizione: "e1",
      importo: 5,
      data: TODAY,
      metodo: "Stripe",
      registratoDa: "stripe-webhook",
    },
    {
      id: "paypal-1",
      iscrizione: "e1",
      importo: 4,
      data: TODAY,
      metodo: "PayPal",
      registratoDa: "paypal-webhook",
    },
    { id: "cash-other", iscrizione: "e2", importo: 7, data: TODAY, metodo: "Contanti", registratoDa: "t2" },
  ],
});
const view = (state, actor) => visibleState(operationalState(state), actor);
const sum = (rows) => rows.reduce((n, p) => n + Number(p.importo), 0);

test("10,00 EUR in contanti: registratoDa, iscrizione e corso collegati, solo KPI contanti e totale incassi", () => {
  const state = fresh();
  const before = view(state, t1);
  assert.equal(teacherManualCashReport(before, "t1").total, 0);
  assert.equal(sum(before.payments), 9); // Stripe + PayPal, già presenti

  const saved = cashPayment(state, t1, {
    iscrizione: "e1",
    importo: 10,
    metodo: "Contanti",
    note: "Incasso prova docente",
  });
  assert.equal(saved.registratoDa, "t1");
  assert.equal(saved.iscrizione, "e1");
  assert.equal(saved.metodo, "Contanti");
  assert.equal(saved.data, TODAY);
  assert.equal(state.enrollments.find((e) => e.id === saved.iscrizione).corso, "c1");

  const after = view(state, t1);
  assert.deepEqual(teacherManualCashReport(after, "t1"), {
    total: 1000,
    count: 1,
    months: [{ month: TODAY.slice(0, 7), amount: 1000, count: 1, courses: 1 }],
  });
  assert.deepEqual(teacherManualCashByCourse(after, "t1"), [
    { id: "c1", course: "TEST · Corso A", amount: 1000, count: 1 },
  ]);
  // totale incassi: +10 euro; Stripe e PayPal restano com'erano
  assert.equal(sum(after.payments), 19);
  const byMethod = (m) => sum(after.payments.filter((p) => p.metodo === m));
  assert.equal(byMethod("Stripe"), 5);
  assert.equal(byMethod("PayPal"), 4);
  assert.equal(byMethod("Contanti"), 10);
  // report corsi: il corso c1 incassa 19 euro, la sezione contanti non gonfia altri corsi
  const report = operationalReport(state, t1, { inizio: TODAY.slice(0, 7) + "-01", fine: TODAY }, TODAY);
  assert.equal(report.courses.find((c) => c.id === "c1").received, 1900);
  assert.equal(report.courses.length, 1);
  // la rata è saldata una volta sola: nessun doppio conteggio
  assert.equal(enrollmentDues(state, state.enrollments[0], TODAY).totalPaid, 1900);
});

test("un pagamento del docente viene attribuito al mese selezionato e non alla rata precedente", () => {
  const state = fresh();
  state.payments = [];
  const current = new Date(TODAY + "T12:00:00Z");
  const previous = new Date(Date.UTC(current.getUTCFullYear(), current.getUTCMonth() - 1, 1, 12))
    .toISOString().slice(0, 10);
  state.enrollments[0].inizio = previous;
  state.enrollments[0].scadenze = [
    { data: previous, importo: 10 },
    { data: TODAY, importo: 10 },
  ];
  const saved = cashPayment(state, t1, {
    iscrizione: "e1",
    importo: 10,
    metodo: "Contanti",
    scadenza: TODAY,
  });
  assert.equal(saved.scadenza, TODAY);
  const due = enrollmentDues(state, state.enrollments[0], TODAY);
  assert.equal(due.rows[0].remaining, 1000);
  assert.equal(due.rows[1].remaining, 0);
});

test("ripetere lo stesso invio o ricaricare la pagina non duplica il movimento", () => {
  const state = fresh();
  const input = { iscrizione: "e1", importo: 10, metodo: "Contanti", requestId: "req-0001-abcd" };
  const first = cashPayment(state, t1, input);
  const again = cashPayment(state, t1, { ...input });
  assert.equal(again.id, first.id);
  assert.equal(state.payments.filter((p) => p.registratoDa === "t1").length, 1);
  // ricarica: lo stato letto dall'archivio (copia JSON) dà gli stessi valori
  const reloaded = JSON.parse(JSON.stringify(state));
  assert.equal(teacherManualCashReport(view(reloaded, t1), "t1").count, 1);
  assert.equal(teacherManualCashReport(view(reloaded, t1), "t1").total, 1000);
  // lo stesso identificativo non si può riusare su un'altra iscrizione
  assert.throws(() => cashPayment(state, t1, { ...input, iscrizione: "e1x" }), /assente/);
  // un secondo pagamento voluto (nuovo identificativo) viene registrato
  cashPayment(state, t1, { ...input, requestId: "req-0002-abcd" });
  assert.equal(state.payments.filter((p) => p.registratoDa === "t1").length, 2);
});

test("importi non validi sono rifiutati dal server", () => {
  const state = fresh();
  for (const importo of [0, -1, 10.005, 5000.01, 1e9, "abc", "", null, true, NaN, Infinity])
    assert.throws(
      () => cashPayment(state, t1, { iscrizione: "e1", importo, metodo: "Contanti" }),
      /Importo non valido|Importo deve/,
      String(importo),
    );
  assert.equal(
    cashPayment(state, t1, { iscrizione: "e1", importo: "10,00".replace(",", "."), metodo: "Contanti" })
      .importo,
    10,
  );
  assert.equal(cashPayment(state, t1, { iscrizione: "e1", importo: 0.01, metodo: "Contanti" }).importo, 0.01);
  assert.equal(cashPayment(state, t1, { iscrizione: "e1", importo: 5000, metodo: "Contanti" }).importo, 5000);
  assert.throws(
    () => cashPayment(state, t1, { iscrizione: "e1", importo: 10, metodo: "Contanti", requestId: "x y" }),
    /Identificativo/,
  );
});

test("il docente non può usare altri metodi né altri corsi", () => {
  const state = fresh();
  for (const metodo of ["Bonifico", "Stripe", "PayPal", "Carta"])
    assert.throws(() => cashPayment(state, t1, { iscrizione: "e1", importo: 10, metodo }));
  assert.throws(
    () => cashPayment(state, t1, { iscrizione: "e2", importo: 10, metodo: "Contanti" }),
    /non assegnato/,
  );
});

test("un altro docente non vede il movimento; l'Amministratore vede il totale globale", () => {
  const state = fresh();
  cashPayment(state, t1, { iscrizione: "e1", importo: 10, metodo: "Contanti" });
  const other = view(state, t2);
  assert.ok(!other.payments.some((p) => p.registratoDa === "t1"));
  assert.ok(!other.enrollments.some((e) => e.id === "e1"));
  assert.deepEqual(teacherManualCashReport(other, "t1"), { total: 0, count: 0, months: [] });
  assert.equal(teacherManualCashReport(other, "t2").total, 700); // solo i contanti di t2
  const global = view(state, admin);
  assert.equal(sum(global.payments), 5 + 4 + 7 + 10);
  assert.equal(teacherManualCashReport(global, "t1").total, 1000);
  assert.equal(teacherManualCashReport(global, "t2").total, 700);
});
