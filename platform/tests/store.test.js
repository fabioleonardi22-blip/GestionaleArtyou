import { test } from "node:test";
import assert from "node:assert/strict";
import { importState } from "../lib/store.js";
import { demoSeed } from "../public/demo-engine.js";

test("Invalid imported archives return a 400 error instead of a service failure", () => {
  assert.throws(
    () => importState({ users: [] }),
    (error) => error?.status === 400,
  );
});

test("Imported receipts may reference payments preserved in archived course snapshots", () => {
  const raw = demoSeed();
  const payment = raw.payments[0];
  const enrollment = raw.enrollments.find((row) => row.id === payment.iscrizione);
  raw.payments = [];
  raw.archives.push({ id: "archive-receipts", nome: "Archivio", snapshot: { payments: [payment], membershipPayments: [] } });
  raw.receipts = [{
    id: "receipt-archived-payment",
    number: "ART-2026-00001",
    paymentId: payment.id,
    userId: enrollment.utente,
    amountCents: Math.round(payment.importo * 100),
    emailStatus: "sent",
  }];
  raw.receiptSequence = 1;
  const restored = importState(raw);
  assert.equal(restored.receipts[0].paymentId, payment.id);
  assert.equal(restored.receiptSequence, 1);
});

test("Imported receipts reject orphan payment references and duplicate receipt numbers", () => {
  const raw = demoSeed();
  const payment = raw.payments[0];
  const enrollment = raw.enrollments.find((row) => row.id === payment.iscrizione);
  const receipt = { id: "receipt", number: "ART-2026-00001", paymentId: payment.id, userId: enrollment.utente, amountCents: 5000 };
  raw.receipts = [receipt];
  assert.equal(importState(raw).receipts.length, 1);
  assert.throws(() => importState({ ...raw, receipts: [{ ...receipt, paymentId: "missing" }] }), /Ricevuta pagamento non valida/);
  assert.throws(() => importState({ ...raw, receipts: [receipt, { ...receipt, id: "receipt-2" }] }), /Ricevuta pagamento non valida/);
});
