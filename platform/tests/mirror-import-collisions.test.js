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

test("same movement in a distinct export batch is preserved for review, while each batch remains idempotent", () => {
  const row = movement();
  const first = mirrorImport(seed(), [course], [row], { sourceFilename: "finanze-06-ott-26.csv" });
  const second = mirrorImport(first.state, [course], [row], { sourceFilename: "finanze-07-ott-26.csv" });
  assert.equal(second.state.ledger.length, 2);
  assert.equal(new Set(second.state.ledger.map((r) => r.id)).size, 2);
  assert.equal(second.state.payments.length, 2);
  assert.equal(new Set(second.state.payments.map((p) => p.id)).size, 2);
  assert.notEqual(first.state.ledger[0].sourceBatchId, second.state.ledger[1].sourceBatchId);
  assert.ok(second.issues.some((issue) => issue.includes("Possibile movimento già presente in un altro export")));
  const repeated = mirrorImport(second.state, [course], [row], { sourceFilename: "finanze-07-ott-26.csv" });
  assert.equal(repeated.stats.ledgerImported, 0);
  assert.equal(repeated.stats.paymentsImported, 0);
  assert.equal(repeated.state.ledger.length, 2);
  assert.equal(repeated.state.payments.length, 2);
});

test("updated and reordered CSV with the same filename keeps existing row IDs and imports only new rows", () => {
  const firstRow = movement();
  const addedRow = { ...movement(), Data: "07-ott-26", Importo: "€80" };
  const first = mirrorImport(seed(), [course], [firstRow], { sourceFilename: "finanze.csv" });
  const firstLedgerId = first.state.ledger[0].id;
  const firstPaymentId = first.state.payments[0].id;
  const updated = mirrorImport(first.state, [course], [addedRow, firstRow], { sourceFilename: "finanze.csv" });
  assert.equal(updated.state.ledger.length, 2);
  assert.equal(updated.state.payments.length, 2);
  assert.equal(updated.state.ledger.find((r) => r.importo === 75).id, firstLedgerId);
  assert.equal(updated.state.payments.find((p) => p.importo === 75).id, firstPaymentId);
  assert.equal(updated.stats.ledgerImported, 1);
  assert.equal(updated.stats.paymentsImported, 1);
  const reordered = mirrorImport(updated.state, [course], [firstRow, addedRow], { sourceFilename: "finanze.csv" });
  assert.equal(reordered.stats.ledgerImported, 0);
  assert.equal(reordered.stats.paymentsImported, 0);
  assert.equal(reordered.state.ledger.length, 2);
  assert.equal(reordered.state.payments.length, 2);
});

test("reused external movement IDs with conflicting row data are preserved separately", () => {
  const firstRow = { ...movement(), "Stripe ID": "pi_same_source_id" };
  const conflictingRow = { ...movement(), Data: "07-ott-26", Importo: "€80", "Stripe ID": "pi_same_source_id" };
  const first = mirrorImport(seed(), [course], [firstRow], { sourceFilename: "finanze.csv" });
  const second = mirrorImport(first.state, [course], [conflictingRow], { sourceFilename: "finanze.csv" });
  assert.equal(second.state.ledger.length, 2);
  assert.equal(new Set(second.state.ledger.map((r) => r.id)).size, 2);
  assert.equal(second.state.payments.length, 2);
  assert.equal(new Set(second.state.payments.map((p) => p.id)).size, 2);
  assert.ok(second.issues.some((issue) => issue.includes("Identificativo sorgente ripetuto con dati diversi")));
});

test("first reimport preserves historical export-finanze ledger and payment IDs", () => {
  const row = { ...movement(), "Stripe ID": "pi_legacy_123" };
  const imported = mirrorImport(seed(), [course], [row], { sourceFilename: "finanze_06-ott-26.csv" });
  const state = imported.state;
  const ledger = state.ledger[0];
  const payment = state.payments[0];
  ledger.id = "export-finanze-0";
  delete ledger.sourceBatchId;
  delete ledger.sourceRowIndex;
  delete ledger.sourceRowSignature;
  delete ledger.sourceRowOccurrence;
  payment.id = "beta-payment-export-finanze-0";
  payment.sourceMovementId = "export-finanze-0";
  delete payment.sourceBatchId;
  delete payment.sourceRowIndex;
  delete payment.sourceRowSignature;
  delete payment.sourceRowOccurrence;
  const repeated = mirrorImport(state, [course], [row], { sourceFilename: "finanze_06-ott-26.csv" });
  assert.equal(repeated.state.ledger.length, 1);
  assert.equal(repeated.state.payments.length, 1);
  assert.equal(repeated.state.ledger[0].id, "export-finanze-0");
  assert.equal(repeated.state.payments[0].id, "beta-payment-export-finanze-0");
  assert.equal(repeated.stats.ledgerImported, 0);
  assert.equal(repeated.stats.paymentsImported, 0);
});

test("first reimport preserves multiple legacy identical cash rows without merging them", () => {
  const rows = [movement(), movement()];
  const imported = mirrorImport(seed(), [course], rows, { sourceFilename: "finanze_06-ott-26.csv" });
  const state = imported.state;
  const legacyLedgerIds = ["export-finanze-20", "export-finanze-21"];
  const legacyPaymentIds = ["beta-payment-export-finanze-20", "beta-payment-export-finanze-21"];
  state.ledger.forEach((row, index) => {
    row.id = legacyLedgerIds[index];
    delete row.sourceBatchId;
    delete row.sourceRowIndex;
    delete row.sourceRowSignature;
    delete row.sourceRowOccurrence;
  });
  state.payments.forEach((row, index) => {
    row.id = legacyPaymentIds[index];
    delete row.sourceBatchId;
    delete row.sourceRowIndex;
    delete row.sourceRowSignature;
    delete row.sourceRowOccurrence;
  });
  const repeated = mirrorImport(state, [course], rows, { sourceFilename: "finanze_06-ott-26.csv" });
  assert.equal(repeated.state.ledger.length, 2);
  assert.equal(repeated.state.payments.length, 2);
  assert.deepEqual(repeated.state.ledger.map((r) => r.id).sort(), legacyLedgerIds.sort());
  assert.deepEqual(repeated.state.payments.map((r) => r.id).sort(), legacyPaymentIds.sort());
  assert.equal(repeated.stats.ledgerImported, 0);
  assert.equal(repeated.stats.paymentsImported, 0);
});

test("zero-value movements are preserved but explicitly flagged for review", () => {
  const zero = { ...movement(), Tipo: "Tesseramento", Nome: "Tesseramento", Importo: "€0" };
  const result = mirrorImport(seed(), [], [zero], { sourceFilename: "finanze.csv" });
  assert.equal(result.state.ledger.length, 1);
  assert.equal(result.state.ledger[0].importo, 0);
  assert.ok(result.issues.some((issue) => issue.includes("importo zero")));
});


test("legacy payment identity is retained after the first reimport and remains idempotent", () => {
  const state = seed();
  const legacyCourse = {
    id: "course-legacy",
    sourceId: "source-course-1",
    nome: course["Nome Corso"],
    sede: "Roma",
    giorni: "Lun",
    fonte: "InfinityMundi",
    postiOccupatiFonte: 0,
    annuale: 570,
    treRate: 195,
    inizio: "2026-10-01",
  };
  state.courses = [legacyCourse];
  state.enrollments = [{
    id: "enrollment-legacy",
    utente: "user-1",
    corso: "course-legacy",
    sospesa: false,
  }];
  state.payments = [{
    id: "beta-payment-export-finanze-0",
    iscrizione: "enrollment-legacy",
    importo: 75,
    metodo: "contanti",
    data: "2026-10-06",
    stripeID: "pi_legacy_123",
  }];
  const row = { ...movement(), "Stripe ID": "pi_legacy_123" };
  const first = mirrorImport(state, [course], [row], { sourceFilename: "finanze_06-ott-26.csv" });
  assert.equal(first.state.payments.length, 1);
  assert.equal(first.state.payments[0].id, "beta-payment-export-finanze-0");
  const second = mirrorImport(first.state, [course], [row], { sourceFilename: "finanze_06-ott-26.csv" });
  assert.equal(second.state.payments.length, 1);
  assert.equal(second.state.payments[0].id, "beta-payment-export-finanze-0");
  assert.equal(second.stats.paymentsImported, 0);
});

// Regression: a legacy external-ID match must remain stable on every reimport.
test("same external movement ID with conflicting metadata is linked and flagged, not duplicated", () => {
  const state = seed();
  state.ledger = [{
    id: "export-finanze-153",
    tipo: "Tesseramento",
    nome: "Tesseramento",
    data: "2026-09-24",
    metodo: "bank_transfer",
    importo: 30,
    utente: "user-1",
    emailUtente: "mario@example.test",
    stripeID: "pi_method_mismatch",
    origin: "InfinityMundi",
    readOnly: true,
  }];
  const row = {
    ...movement(),
    Tipo: "Tesseramento",
    Nome: "Tesseramento",
    Data: "24-set-26",
    Metodo: "stripe",
    Importo: "€30",
    "Stripe ID": "pi_method_mismatch",
  };
  const first = mirrorImport(state, [], [row], { sourceFilename: "finanze_06-ott-26.csv" });
  assert.equal(first.state.ledger.length, 1);
  assert.equal(first.state.ledger[0].id, "export-finanze-153");
  assert.deepEqual(first.state.ledger[0].sourceDiscrepancy.fields, ["metodo"]);
  assert.ok(first.issues.some((issue) => issue.includes("nessun duplicato creato")));
  const second = mirrorImport(first.state, [], [row], { sourceFilename: "finanze_06-ott-26.csv" });
  assert.equal(second.state.ledger.length, 1);
  assert.equal(second.state.ledger[0].id, "export-finanze-153");
  assert.deepEqual(second.state.ledger[0].sourceDiscrepancy.fields, ["metodo"]);
});

test("zero-value course movement stays in the ledger and never creates a payment", () => {
  const zero = { ...movement(), Importo: "€0" };
  const result = mirrorImport(seed(), [course], [zero], { sourceFilename: "zero.csv" });
  assert.equal(result.state.ledger.length, 1);
  assert.equal(result.state.ledger[0].importo, 0);
  assert.equal(result.state.payments.length, 0);
  assert.ok(result.issues.some((issue) => issue.includes("importo zero")));
});
