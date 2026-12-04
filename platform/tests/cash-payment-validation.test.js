import { test } from "node:test";
import assert from "node:assert/strict";
import { cashPayment } from "../lib/workflows.js";
import { createPaymentReceipt } from "../lib/payment-receipts.js";

const state = () => ({
  users: [
    { id: "a", email: "a@test.test", ruolo: "Amministratore" },
    { id: "t", email: "t@test.test", ruolo: "Docente" },
    { id: "m", email: "m@test.test", ruolo: "Membro" },
  ],
  courses: [{ id: "c", docente: "t", nome: "Corso", stato: "Pubblicato", mensile: 75, inizio: "2026-01-01", fine: "2027-12-31" }],
  enrollments: [
    { id: "e", utente: "m", corso: "c", sospesa: false },
    { id: "e2", utente: "m", corso: "c", sospesa: false },
  ],
  lessons: [],
  attendance: [],
  payments: [],
  audit: [],
});
const pay = (s, who, extra) =>
  cashPayment(s, s.users.find((u) => u.id === who), { iscrizione: "e", metodo: "Contanti", importo: 50, ...extra });

test("Importo: rifiuta booleani, stringa vuota e valori oltre il tetto di 5.000 euro", () => {
  const s = state();
  for (const importo of [true, false, "", null, undefined, 5000.01, 1e9])
    assert.throws(() => pay(s, "t", { importo }), /Importo non valido/, String(importo));
  assert.equal(s.payments.length, 0);
});

test("Importo: accetta 0,01 e il tetto esatto di 5.000 euro", () => {
  const s = state();
  assert.equal(pay(s, "a", { importo: 0.01 }).importo, 0.01);
  assert.equal(pay(s, "a", { importo: 5000 }).importo, 5000);
  assert.equal(s.payments.length, 2);
});

test("Idempotenza: lo stesso requestId non crea un secondo pagamento", () => {
  const s = state();
  const a = pay(s, "t", { requestId: "req-12345678" });
  const b = pay(s, "t", { requestId: "req-12345678" });
  assert.equal(s.payments.length, 1);
  assert.equal(b.id, a.id);
  assert.equal(a.richiestaId, "req-12345678");
});

test("Idempotenza: stesso requestId con dati diversi viene rifiutato con 409", () => {
  const s = state();
  pay(s, "t", { requestId: "req-12345678" });
  for (const diff of [{ importo: 60 }, { iscrizione: "e2" }])
    assert.throws(() => pay(s, "t", { requestId: "req-12345678", ...diff }), (e) => e.status === 409);
  // Anche l'amministratore: stesso identificativo, metodo diverso.
  pay(s, "a", { requestId: "adm-12345678", metodo: "Contanti" });
  assert.throws(
    () => pay(s, "a", { requestId: "adm-12345678", metodo: "Bonifico" }),
    (e) => e.status === 409,
  );
  assert.equal(s.payments.length, 2);
});

test("requestId malformato è rifiutato; senza requestId ogni invio resta un pagamento", () => {
  const s = state();
  for (const requestId of ["corto", "con spazi non validi!", "x".repeat(65)])
    assert.throws(() => pay(s, "t", { requestId }), /Identificativo richiesta/);
  pay(s, "t", {});
  pay(s, "t", {});
  assert.equal(s.payments.length, 2);
});

test("Permessi invariati: l'allievo non registra, il docente solo contanti", () => {
  const s = state();
  assert.throws(() => pay(s, "m", {}));
  assert.throws(() => pay(s, "t", { metodo: "Bonifico" }));
  assert.equal(s.payments.length, 0);
});

test("Idempotenza e ricevute: un invio ripetuto non duplica la ricevuta né il numero progressivo", () => {
  const s = state();
  const user = s.users.find((u) => u.id === "m");
  const course = s.courses[0];
  // Stesso percorso della route /api/payment: pagamento, poi ricevuta.
  const first = pay(s, "t", { requestId: "req-12345678" });
  const r1 = createPaymentReceipt(s, first, user, course);
  const again = pay(s, "t", { requestId: "req-12345678" });
  const r2 = createPaymentReceipt(s, again, user, course);
  assert.equal(r2.id, r1.id);
  assert.equal(s.receipts.length, 1);
  assert.equal(s.receiptSequence, 1);
});
