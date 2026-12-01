import { test } from "node:test";
import assert from "node:assert/strict";
import { mirrorImport } from "../lib/mirror-import.js";

const course = {
  ID: "source-course-1",
  "Nome Corso": "Improvvisazione 1 anno lun",
  Sede: "Roma",
  "Giorni Settimana": "Lun",
  "Posti Disponibili": "20",
  "Posti Occupati": "0",
  "Posti Rimanenti": "20",
  "Data Inizio": "01-ott-26",
  "Data Fine": "30-giu-27",
  Orario: "19:00",
  Stato: "Pubblicato",
  Docente: "Da assegnare",
  "Anno Minimo": "1° anno",
  "Tessera Richiesta": "No",
  "Prezzo Mensile (€)": "75",
  "Prezzo Annuale 1 Pagamento (€)": "570",
  "Prezzo Annuale 3 Pagamenti (€)": "195",
};
const movement = () => ({
  Data: "06-ott-26",
  Nome: "Improvvisazione 1 anno lun",
  Tipo: "nuovo corso",
  Metodo: "contanti",
  Importo: "€75",
  "Nome Utente": "Mario",
  "Cognome Utente": "Rossi",
  "Email Utente": "mario@example.test",
  "Registrato Da (Nome Cognome Ruolo)": "Admin",
});
const seed = () => ({
  users: [{ id: "user-1", nome: "Mario Rossi", email: "mario@example.test", ruolo: "Membro" }],
  courses: [],
  enrollments: [],
  payments: [],
  ledger: [],
  mirrorDecisions: [],
  syncRuns: [],
});

test("two identical source rows remain two distinct ledger movements and payments; reimport is idempotent", () => {
  const rows = [movement(), movement()];
  const first = mirrorImport(seed(), [course], rows);
  assert.equal(first.state.ledger.length, 2);
  assert.equal(new Set(first.state.ledger.map((r) => r.id)).size, 2);
  assert.equal(first.state.payments.length, 2);
  assert.equal(new Set(first.state.payments.map((p) => p.id)).size, 2);
  assert.equal(first.state.enrollments.length, 1);
  const second = mirrorImport(first.state, [course], rows);
  assert.equal(second.stats.ledgerImported, 0);
  assert.equal(second.stats.paymentsImported, 0);
  assert.equal(second.state.ledger.length, 2);
  assert.equal(second.state.payments.length, 2);
  assert.deepEqual(
    second.state.ledger.map((r) => r.id).sort(),
    first.state.ledger.map((r) => r.id).sort(),
  );
});

test("first legacy movement and payment IDs are preserved while an identical second transaction gets its own IDs", () => {
  const row = movement();
  const base = seed();
  const imported = mirrorImport(base, [course], [row]);
  const legacyLedgerId = imported.state.ledger[0].id;
  const legacyPaymentId = imported.state.payments[0].id;
  delete imported.state.ledger[0].sourceBatchId;
  delete imported.state.ledger[0].sourceRowIndex;
  delete imported.state.payments[0].sourceBatchId;
  delete imported.state.payments[0].sourceRowIndex;
  const both = mirrorImport(imported.state, [course], [row, row]);
  assert(both.state.ledger.some((r) => r.id === legacyLedgerId));
  assert(both.state.payments.some((p) => p.id === legacyPaymentId));
  assert.equal(both.state.ledger.length, 2);
  assert.equal(both.state.payments.length, 2);
  const repeated = mirrorImport(both.state, [course], [row, row]);
  assert.equal(repeated.stats.ledgerImported, 0);
  assert.equal(repeated.stats.paymentsImported, 0);
  assert.equal(repeated.state.ledger.length, 2);
  assert.equal(repeated.state.payments.length, 2);
});

test("same movement in a distinct export batch is preserved for review, while each batch remains idempotent", () => {
  const row = movement();
  const first = mirrorImport(seed(), [course], [row], { sourceFilename: "finanze-06-ott-26.csv" });
  const second = mirrorImport(first.state, [course], [row], { sourceFilename: "finanze-07-ott-26.csv" });
  assert.equal(second.state.ledger.length, 2);
  assert.equal(new Set(second.state.ledger.map((r) => r.id)).size, 2);
  assert.equal(second.state.payments.length, 2);
  assert.equal(new Set(second.state.payments.map((p) => p.id)).size, 2);
  assert.notEqual(first.state.ledger[0].sourceBatchId, second.state.ledger[1].sourceBatchId);
  const repeated = mirrorImport(second.state, [course], [row], { sourceFilename: "finanze-07-ott-26.csv" });
  assert.equal(repeated.stats.ledgerImported, 0);
  assert.equal(repeated.stats.paymentsImported, 0);
  assert.equal(repeated.state.ledger.length, 2);
  assert.equal(repeated.state.payments.length, 2);
});
