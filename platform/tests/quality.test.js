import { test } from "node:test";
import assert from "node:assert/strict";
import { archiveQuality, qualityCSV } from "../public/quality.js";
import { demoSeed, createDemoEngine } from "../public/demo-engine.js";
test("Quality checks are admin-only and never mutate the archive or certify completeness", () => {
  const s = demoSeed(),
    before = JSON.stringify(s);
  const report = archiveQuality(s, s.users[0]);
  assert.equal(JSON.stringify(s), before);
  assert.equal(report.completeCertified, false);
  assert.throws(() => archiveQuality(s, s.users[1]));
  assert.throws(() =>
    archiveQuality(
      s,
      s.users.find((u) => u.id === "m1"),
    ),
  );
});
test("Duplicate emails and IDs, missing course references and invalid roles are detected", () => {
  const s = demoSeed();
  s.users[2].email = s.users[1].email.toUpperCase();
  s.users[2].ruolo = "Unexpected";
  s.courses[0].docente = "missing";
  s.payments.push({ ...s.payments[0] });
  const r = archiveQuality(s, s.users[0]);
  for (const title of [
    "Email condivisa da più utenti",
    "Ruolo non riconosciuto",
    "Collegamento mancante: docente",
    "ID duplicato",
  ])
    assert(r.issues.some((i) => i.title === title));
});
test("Invalid plans and inconsistent or duplicated attendance are reported", () => {
  const s = demoSeed();
  s.enrollments[0].scadenze = [null];
  s.attendance.push(
    { id: "wrong", iscrizione: "e3", lezione: "l1", presente: true },
    { ...s.attendance[0], id: "dup" },
  );
  const r = archiveQuality(s, s.users[0]);
  assert(r.issues.some((i) => i.title === "Scadenze non valide"));
  assert(r.issues.some((i) => i.title === "Registrazione di presenza incoerente"));
  assert(r.issues.some((i) => i.title === "Presenza duplicata"));
});
test("Imported incomplete records and ambiguous ledger courses stay unresolved", () => {
  const s = demoSeed();
  s.importMetadata = { iscrizioniComplete: false, presenzeComplete: false };
  s.ledger.push({ id: "ambiguous", collegamentoCorso: "Da riconciliare: nome condiviso da più corsi" });
  const r = archiveQuality(s, s.users[0]);
  assert(r.issues.some((i) => i.title === "Iscrizioni originali da riconciliare"));
  assert(r.issues.some((i) => i.title === "Presenze originali non certificate complete"));
  assert(r.issues.some((i) => i.title === "Movimento con corso ambiguo"));
  assert.equal(s.importMetadata.iscrizioniComplete, false);
  assert.equal(s.payments.length, 3);
});
test("Malformed rows and collections are diagnosed without crashing or repairing them", () => {
  const s = demoSeed();
  s.documents = "invalid";
  s.users.push(null);
  s.payments.push({ id: "bad", iscrizione: "e1", importo: 0, data: "2026-02-30" });
  const r = archiveQuality(s, s.users[0]);
  assert(r.issues.some((i) => i.title === "Record non valido"));
  assert(r.issues.some((i) => i.title === "Collezione non valida"));
  assert(r.issues.some((i) => i.title === "Data o importo del pagamento non valido"));
  assert.equal(s.documents, "invalid");
});
test("Diagnostic CSV neutralizes formulas and does not include account or attachment secrets", () => {
  const s = demoSeed();
  s.payments.push({ id: '=BAD("value")', iscrizione: "missing", importo: 1, data: "bad" });
  s.documents[0].blobPath = "PRIVATE-SECRET";
  s.sourceExports = { token: "PRIVATE-SECRET" };
  const r = archiveQuality(s, s.users[0]),
    csv = qualityCSV(r);
  assert(csv.startsWith("\uFEFF"));
  assert(csv.includes("'=BAD"));
  assert(!JSON.stringify(r).includes("PRIVATE-SECRET"));
  assert(!csv.includes("@example.test"));
});
test("Large result sets preserve counts and prioritize technical blockers in bounded output", () => {
  const s = demoSeed();
  s.memberships = Array.from({ length: 1100 }, (_, i) => ({
    id: "legacy-" + i,
    utente: "m1",
    campagna: "ca1",
    numero: "",
    stato: "Attiva",
  }));
  s.ledger.push({ id: "a", corso: "missing" });
  s.documents = "invalid";
  const r = archiveQuality(s, s.users[0]);
  assert(r.total > 1000);
  assert.equal(r.issues.length, 1000);
  assert(r.truncated);
  assert(r.issues.some((i) => i.severity === "Bloccante"));
  assert.equal(r.total, r.counts.blocking + r.counts.review);
});
test("Preview diagnostics are read-only and denied to member and teacher roles", () => {
  const e = createDemoEngine();
  const r = e.perform("quality", undefined, "Amministratore");
  assert.equal(r.completeCertified, false);
  assert.equal(e.exportState().revision, 1);
  assert.throws(() => e.perform("quality", undefined, "Docente"));
  assert.throws(() => e.perform("quality", undefined, "Membro"));
});
