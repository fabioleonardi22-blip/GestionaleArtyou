import { test } from "node:test";
import assert from "node:assert/strict";
import { anonymizeState, leakedValues } from "../lib/anonymize.js";
const real = {
  users: [
    {
      id: "u1",
      nome: "Giulia Bianchi",
      email: "giulia.bianchi@gmail.com",
      telefono: "+39 333 1234567",
      ruolo: "Membro",
      taglia: "M",
      anno: "2026",
      consensi: { foto: true },
    },
    { id: "t1", nome: "Marco Verdi", email: "marco@artyou.test", ruolo: "Docente" },
  ],
  courses: [{ id: "c1", nome: "Improvvisazione 1", docente: "t1", docenteFonte: "Marco Verdi", posti: 15 }],
  enrollments: [{ id: "e1", utente: "u1", corso: "c1", note: "paga la nonna, chiamare Giulia Bianchi" }],
  payments: [{ id: "p1", iscrizione: "e1", importo: 90, metodo: "Contanti", pagatore: "Giulia Bianchi" }],
  documents: [{ id: "d1", utente: "u1", blobPath: "artyou/documents/x.pdf" }],
  audit: [{ id: "a", note: "Giulia Bianchi" }],
  ledger: [{ id: "l1", importo: -20, descrizione: "Rimborso a Marco Verdi" }],
};
test("Personal data is replaced while relations and amounts stay usable", () => {
  const a = anonymizeState(real);
  assert.deepEqual(
    a.users.map((u) => [u.id, u.ruolo, u.nome, u.email]),
    [
      ["u1", "Membro", "Socio 0001", "socio-0001@beta.invalid"],
      ["t1", "Docente", "Docente 0002", "docente-0002@beta.invalid"],
    ],
  );
  assert.equal(a.users[0].telefono, undefined);
  assert.equal(a.users[0].taglia, undefined);
  assert.equal(a.courses[0].nome, "Improvvisazione 1");
  assert.equal(a.courses[0].docenteFonte, "Docente 0002");
  assert.deepEqual(a.enrollments[0], { id: "e1", utente: "u1", corso: "c1" });
  assert.equal(a.payments[0].importo, 90);
  assert.equal(a.payments[0].pagatore, undefined);
  assert.deepEqual(a.documents, []);
  assert.deepEqual(a.audit, []);
  assert.equal(a.ledger[0].descrizione, undefined);
  assert.deepEqual(leakedValues(real, a), []);
});
test("The leak check catches a name left in an unexpected field", () => {
  const a = anonymizeState(real);
  a.courses[0].sottotitolo = "con Marco Verdi";
  assert.equal(leakedValues(real, a).length, 1);
});
