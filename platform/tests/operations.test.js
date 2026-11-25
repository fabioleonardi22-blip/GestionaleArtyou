import { test } from "node:test";
import assert from "node:assert/strict";
import {
  encryptBackup,
  decryptBackup,
  prepareRestore,
  readiness,
  claimDraft,
  settleDraft,
} from "../lib/operations.js";
import { createDemoEngine, demoSeed } from "../public/demo-engine.js";
import Model from "../lib/model.cjs";
process.env.BACKUP_ENCRYPTION_KEY = "42".repeat(32);
const session = { user: { email: "a@example.test", emailVerified: true } };
test("Encrypted archives hide personal data, authenticate ciphertext and reject wrong keys", () => {
  const s = demoSeed(),
    encrypted = encryptBackup(s, 9);
  assert(!JSON.stringify(encrypted).includes("m1@example.test"));
  assert.equal(decryptBackup(encrypted).revision, 9);
  assert.deepEqual(decryptBackup(encrypted).state, s);
  const altered = { ...encrypted, data: Buffer.from("altered").toString("base64") };
  assert.throws(() => decryptBackup(altered), /non valido/);
  process.env.BACKUP_ENCRYPTION_KEY = "43".repeat(32);
  assert.throws(() => decryptBackup(encrypted), /non valido/);
  process.env.BACKUP_ENCRYPTION_KEY = "42".repeat(32);
});
test("Restore retains external effects and current documents, rejects changed finances and lost admin", () => {
  const s = demoSeed(),
    backup = encryptBackup(s, 1),
    current = structuredClone(s);
  current.outbox[0].stato = "Inviata";
  current.documents[0].stato = "Approvato";
  current.lessons[1].stato = "Annullata";
  const plan = prepareRestore(current, backup, session);
  assert.equal(plan.state.outbox[0].stato, "Inviata");
  assert.equal(plan.state.documents[0].stato, "Approvato");
  assert.equal(plan.state.lessons[1].stato, undefined);
  current.payments[0].importo = 50;
  assert.throws(() => prepareRestore(current, backup, session), /finanziario/);
  const withReceipt = structuredClone(s);
  const currentWithReceipt = structuredClone(s);
  currentWithReceipt.receipts = [{
    id: "receipt-new",
    number: "ART-2026-00001",
    paymentId: currentWithReceipt.payments[0].id,
    userId: currentWithReceipt.users[0].id,
    amountCents: 5000,
    emailStatus: "sent",
  }];
  assert.throws(
    () => prepareRestore(currentWithReceipt, encryptBackup(withReceipt, 1), session),
    /finanziario/,
    "a restore must not silently delete a receipt issued after the backup",
  );
  assert.throws(
    () => prepareRestore(s, backup, { user: { email: "m1@example.test", emailVerified: true } }),
    /consentita/,
  );
  const old = structuredClone(s);
  old.users[0].ruolo = "Membro";
  assert.throws(() => prepareRestore(s, encryptBackup(old, 1), session), /consentita/);
});
test("Claims prevent duplicate delivery, uncertain outcomes cannot retry, configuration errors can", () => {
  const s = demoSeed(),
    a = s.users[0];
  claimDraft(s, a, "mail1");
  assert.throws(() => claimDraft(s, a, "mail1"), /già avviato/);
  settleDraft(s, "mail1", { status: "Esito da verificare", note: "Verificare provider" });
  assert.throws(() => claimDraft(s, a, "mail1"));
  const next = demoSeed();
  claimDraft(next, next.users[0], "mail1");
  settleDraft(next, "mail1", { status: "Errore configurazione" });
  claimDraft(next, next.users[0], "mail1");
  settleDraft(next, "mail1", { status: "Inviata", providerId: "fake-id" });
  assert.equal(next.outbox[0].tentativi.length, 2);
  assert.throws(() => claimDraft(next, next.users[0], "mail1"));
});
test("Readiness never returns credentials and distinguishes test payment configuration", () => {
  const env = {
    DATABASE_URL: "mysql://private",
    BETTER_AUTH_SECRET: "private-secret",
    APP_ORIGIN: "https://private",
    STRIPE_SECRET_KEY: "sk_live_private",
    STRIPE_WEBHOOK_SECRET: "secret",
    BACKUP_ENCRYPTION_KEY: "invalid",
  };
  const r = readiness(env);
  assert(!JSON.stringify(r).includes("private"));
  assert.equal(r.find((s) => s.nome === "Pagamenti di prova").configurato, false);
  assert.equal(r.find((s) => s.nome === "Backup cifrati").configurato, false);
});
test("Preview backup restores lessons while retaining sent drafts and is admin-only", () => {
  const e = createDemoEngine(),
    b = e.perform("backup", { revision: 1 }, "Amministratore").backup,
    p = e.perform("restore-preview", { backup: b }, "Amministratore");
  assert.throws(() => e.perform("operations", undefined, "Membro"));
  e.perform("calendar", { revision: 1, action: "cancel", id: "l2" }, "Docente");
  e.perform("send-draft", { revision: 2, id: "mail1" }, "Amministratore");
  e.perform("restore", { revision: 3, backup: b, token: p.token }, "Amministratore");
  const s = e.exportState().state;
  assert.equal(s.lessons[1].stato, undefined);
  assert.match(s.outbox[0].stato, /Simulata/);
  assert(s.recoveryBackup);
});
test("Readiness explicitly labels missing document and sandbox services, and distinguishes JSON from SQL backups", () => {
  const missing = readiness({});
  assert.match(missing.find((s) => s.nome === "Documenti privati").nota, /non configurata/);
  assert.match(
    missing.find((s) => s.nome === "Pagamenti di prova").nota,
    /non configurati|disattivati in modalità consultazione/,
  );
  const ready = readiness({ BACKUP_ENCRYPTION_KEY: "42".repeat(32) });
  assert.match(ready.find((s) => s.nome === "Backup cifrati").nota, /Non sostituisce un backup SQL completo/);
});


test("Backup import rejects financial amounts with fractions below one cent", () => {
  for (const kind of ["payments", "expenses", "refunds", "transfers"]) {
    const s = demoSeed();
    const row = s[kind][0];
    if (!row) continue;
    row.importo = 12.341;
    assert.throws(() => Model.prepareImport(s), new RegExp("Importo non valido in " + kind));
  }
});
