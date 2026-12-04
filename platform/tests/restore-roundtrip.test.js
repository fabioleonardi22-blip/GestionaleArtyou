// Round-trip backup/restore con dati interamente sintetici, in memoria (nessun database, nessuno storage).
// Verifica che ogni chiave top-level canonica sopravviva al ripristino e che l'integrità crittografica regga.
import { test } from "node:test";
import assert from "node:assert/strict";
import { encryptBackup, decryptBackup, prepareRestore } from "../lib/operations.js";
import { demoSeed } from "../public/demo-engine.js";
import { COLLECTION_NAMES, importState } from "../lib/store.js";

process.env.BACKUP_ENCRYPTION_KEY = "42".repeat(32);
const session = { user: { email: "a@example.test", emailVerified: true } };

// Stato sintetico con tutte le chiavi top-level che il server scrive.
function fullState() {
  const s = demoSeed();
  s.dataFixes = [{ id: "fix-sintetico-1", data: "2026-01-01T00:00:00.000Z", changed: ["Utente Uno"] }];
  s.activationCodes = [
    {
      id: "code-1",
      accountId: "acc-1",
      userId: s.users[0].id,
      email: "a@example.test",
      hash: "0".repeat(64),
      expiresAt: 4102444800000,
      attempts: 2,
      issuedBy: s.users[0].id,
      issuedAt: "2026-01-01T00:00:00.000Z",
    },
  ];
  s.registrationRequests = [
    { id: "req-1", accountId: "acc-9", userId: s.users[0].id, email: "a@example.test" },
  ];
  s.rendicontoSettings = { rappresentante: "Rossi Sintetico", saldi: {}, categorie: {} };
  s.otherMovements = [];
  return s;
}
const strip = (s) => {
  const { recoveryBackup, ...rest } = s;
  return rest;
};

test("Restore keeps every canonical top-level key and nested content", () => {
  const s = fullState(),
    plan = prepareRestore(structuredClone(s), encryptBackup(s, 7), session);
  const missing = Object.keys(strip(s)).filter((k) => !(k in plan.state) && !["ledgerDecisions"].includes(k));
  assert.deepEqual(missing, []);
  for (const k of ["dataFixes", "activationCodes", "registrationRequests", "rendicontoSettings"])
    assert.deepEqual(plan.state[k], s[k], k);
  for (const k of COLLECTION_NAMES.filter((k) => !["outbox", "webhookEvents", "checkouts"].includes(k)))
    assert.deepEqual(plan.state[k], s[k] ?? [], k);
});

test("Restore is semantically stable: a second round-trip changes nothing", () => {
  const s = fullState(),
    first = prepareRestore(structuredClone(s), encryptBackup(s, 1), session).state,
    second = prepareRestore(structuredClone(first), encryptBackup(first, 2), session).state;
  assert.deepEqual(second, first);
});

test("Migration markers are never lost or un-applied, even from an older archive", () => {
  const old = fullState();
  old.dataFixes = [];
  const current = fullState();
  current.dataFixes.push({ id: "fix-sintetico-2", data: "2026-02-01T00:00:00.000Z", changed: [] });
  const plan = prepareRestore(current, encryptBackup(old, 1), session);
  assert.deepEqual(plan.state.dataFixes.map((f) => f.id).sort(), ["fix-sintetico-1", "fix-sintetico-2"]);
});

test("Activation codes never roll back (attempt counters) and are dropped for users that no longer exist", () => {
  const old = fullState();
  old.activationCodes[0].attempts = 0;
  const current = fullState();
  current.activationCodes[0].attempts = 4;
  const plan = prepareRestore(current, encryptBackup(old, 1), session);
  assert.equal(plan.state.activationCodes[0].attempts, 4);
  current.activationCodes.push({ ...current.activationCodes[0], id: "code-orfano", userId: "inesistente" });
  assert.deepEqual(
    prepareRestore(current, encryptBackup(old, 1), session).state.activationCodes.map((c) => c.id),
    ["code-1"],
  );
});

test("Non-canonical keys (rendiconto, accountingYears) are not part of the state schema", () => {
  const s = fullState();
  s.rendiconto = { x: 1 };
  s.accountingYears = [{ anno: 2026 }];
  const plan = prepareRestore(structuredClone(s), encryptBackup(s, 1), session);
  assert.equal("rendiconto" in plan.state, false);
  assert.equal("accountingYears" in plan.state, false);
  assert.deepEqual(plan.state.rendicontoSettings, s.rendicontoSettings);
});

test("Malformed server-owned keys in an archive are rejected, not silently dropped", () => {
  const s = fullState();
  s.registrationRequests = [{ id: "dup" }, { id: "dup" }];
  assert.throws(() => prepareRestore(fullState(), encryptBackup(s, 1), session), /richieste/);
  s.registrationRequests = "no";
  assert.throws(() => prepareRestore(fullState(), encryptBackup(s, 1), session), /non valido/);
  assert.throws(() => importState({}), /Collezione mancante/);
});

test("Cryptographic integrity: tampered ciphertext, tag, iv, wrong key and wrong format are rejected", () => {
  const s = fullState(),
    env = encryptBackup(s, 3);
  assert.deepEqual(strip(decryptBackup(env).state), strip(s));
  const flip = (b64) => {
    const b = Buffer.from(b64, "base64");
    b[0] ^= 1;
    return b.toString("base64");
  };
  for (const bad of [
    { ...env, data: flip(env.data) },
    { ...env, tag: flip(env.tag) },
    { ...env, iv: flip(env.iv) },
    { ...env, format: "artyou-encrypted-v0" },
  ])
    assert.throws(() => decryptBackup(bad), /non valido/);
  assert.throws(() => prepareRestore(s, { ...env, data: flip(env.data) }, session), /non valido/);
  process.env.BACKUP_ENCRYPTION_KEY = "43".repeat(32);
  assert.throws(() => decryptBackup(env), /non valido/);
  process.env.BACKUP_ENCRYPTION_KEY = "42".repeat(32);
  assert(!JSON.stringify(env).includes("a@example.test"));
});
