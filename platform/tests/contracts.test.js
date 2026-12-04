import { test } from "node:test";
import assert from "node:assert/strict";
import { contractAmounts, annualLimitWarning } from "../public/contracts.js";
import { saveContract, cancelContract, contractPdf } from "../lib/contracts.js";
import { visibleState } from "../lib/access.js";

const admin = { id: "a1", ruolo: "Amministratore" };
const teacher = (id, nome) => ({ id, nome, ruolo: "Docente", email: id + "@example.com" });
const baseState = () => ({
  users: [
    admin,
    teacher("d1", "Mario Rossi"),
    teacher("d2", "Anna Bianchi"),
    { id: "s1", nome: "Allievo", ruolo: "Membro" },
  ].map((u, i) => (i === 0 ? { ...u, nome: "Admin" } : u)),
  courses: [],
  enrollments: [],
  lessons: [],
  attendance: [],
  payments: [],
  memberships: [],
  campaigns: [],
  audit: [],
  contracts: [],
});
const input = (docente, extra = {}) => ({
  docente,
  attivita: "conduzione del corso di improvvisazione",
  periodoDal: "2026-10-01",
  periodoAl: "2026-12-20",
  compensoLordo: 800,
  dataContratto: "2026-09-30",
  altriRapporti: "no",
  ...extra,
});

test("Ritenuta del 20% e netto sul compenso lordo (esempio del modello: 800 → 160 → 640)", () => {
  assert.deepEqual(contractAmounts(800), { gross: 80000, withholding: 16000, net: 64000 });
  assert.deepEqual(contractAmounts(333.33), { gross: 33333, withholding: 6667, net: 26666 });
});

test("Ogni contratto genera in automatico la propria ricevuta con lo stesso importo", () => {
  const state = baseState();
  const a = saveContract(state, admin, input("d1"));
  const b = saveContract(state, admin, input("d2", { compensoLordo: 450.5 }));
  assert.equal(a.ricevuta.lordoCent, 80000);
  assert.equal(a.ricevuta.ritenutaCent, 16000);
  assert.equal(a.ricevuta.nettoCent, 64000);
  assert.equal(b.ricevuta.lordoCent, 45050);
  assert.equal(a.ricevuta.lordoCent - a.ricevuta.ritenutaCent, a.ricevuta.nettoCent);
  assert.notEqual(a.ricevuta.numero, b.ricevuta.numero);
  assert.match(a.ricevuta.numero, /^RIT-2026-001$/);
  assert.match(b.ricevuta.numero, /^RIT-2026-002$/);
});

test("Modificando il compenso la ricevuta segue il contratto e mantiene il numero", () => {
  const state = baseState();
  const a = saveContract(state, admin, input("d1"));
  const edited = saveContract(state, admin, { ...input("d1", { compensoLordo: 1000 }), id: a.id });
  assert.equal(edited.ricevuta.numero, a.ricevuta.numero);
  assert.equal(edited.ricevuta.ritenutaCent, 20000);
  assert.equal(state.contracts.length, 1);
});

test("Annullando un contratto il numero ricevuta non viene riutilizzato", () => {
  const state = baseState();
  const a = saveContract(state, admin, input("d1"));
  cancelContract(state, admin, { id: a.id, motivo: "inserito per errore" });
  assert.equal(state.contracts[0].stato, "Annullato");
  assert.throws(() => saveContract(state, admin, { ...input("d1"), id: a.id }), /annullato/);
  const b = saveContract(state, admin, input("d1"));
  assert.equal(b.ricevuta.numero, "RIT-2026-002");
});

test("Solo l'amministratore registra contratti; dati non validi sono rifiutati", () => {
  const state = baseState();
  assert.throws(() => saveContract(state, { id: "d1", ruolo: "Docente" }, input("d1")), /non consentita/);
  assert.throws(() => saveContract(state, admin, input("s1")), /docente valido/);
  assert.throws(() => saveContract(state, admin, input("d1", { compensoLordo: 0 })), /maggiore di zero/);
  assert.throws(() => saveContract(state, admin, input("d1", { compensoLordo: 10.005 })), /maggiore di zero/);
  assert.throws(() => saveContract(state, admin, input("d1", { periodoAl: "2026-09-01" })), /antecedente/);
  assert.throws(() => saveContract(state, admin, input("d1", { codiceFiscale: "ABC" })), /16 caratteri/);
  assert.equal(state.contracts.length, 0);
});

test("Ogni docente vede soltanto il proprio contratto e la propria ricevuta", () => {
  const state = baseState();
  saveContract(state, admin, input("d1"));
  saveContract(state, admin, input("d2", { compensoLordo: 300 }));
  const forD1 = visibleState(state, { id: "d1", ruolo: "Docente" });
  assert.equal(forD1.contracts.length, 1);
  assert.equal(forD1.contracts[0].docente, "d1");
  assert.equal(forD1.contracts[0].ricevuta.lordoCent, 80000);
  const forStudent = visibleState(state, { id: "s1", ruolo: "Membro" });
  assert.deepEqual(forStudent.contracts, []);
  assert.equal(visibleState(state, admin).contracts.length, 2);
});

test("Avviso oltre i 5.000 € annui (non blocca)", () => {
  const state = baseState();
  saveContract(state, admin, input("d1", { compensoLordo: 4500 }));
  const warning = annualLimitWarning(state, {
    docente: "d1",
    periodoDal: "2026-11-01",
    compensoLordo: 800,
    altriRapporti: "no",
  });
  assert.match(warning, /5\.000/);
  assert.equal(
    annualLimitWarning(state, {
      docente: "d2",
      periodoDal: "2026-11-01",
      compensoLordo: 800,
      altriRapporti: "no",
    }),
    "",
  );
});

test("Il PDF ha due pagine: contratto e ricevuta con le stesse cifre", () => {
  const state = baseState();
  const c = saveContract(
    state,
    admin,
    input("d1", { progetto: "Festival", luogoNascita: "Roma (RM)", codiceFiscale: "rssmra80a01h501u" }),
  );
  const pdf = contractPdf(c, state.users[1], {
    ARTYOU_LEGAL_NAME: "Associazione ARTYOU",
    ARTYOU_ADDRESS: "Via Roma 1, Roma",
  });
  const text = pdf.toString("latin1");
  assert.equal(text.slice(0, 5), "%PDF-");
  assert.equal((text.match(/\/Type \/Page /g) || []).length, 2);
  assert.match(text, /\/Count 2/);
  for (const needle of [
    "800,00",
    "160,00",
    "640,00",
    "RIT-2026-001",
    "COLLABORAZIONE SALTUARIA ED OCCASIONALE",
    "Mario Rossi",
    "RSSMRA80A01H501U",
  ])
    assert.ok(text.includes(needle), "manca " + needle);
});
