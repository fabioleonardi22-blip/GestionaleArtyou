import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeMirrorUsers } from "../lib/mirror-users.js";
import { mirrorComparison } from "../public/mirror-comparison.js";
import { visibleState, actorFor } from "../lib/access.js";
const row = (id, email, role = "Membro") => ({
  ID: id,
  Nome: "Nome",
  Cognome: "Utente",
  Email: email,
  Ruoli: role,
  "Statuto Firmato": "Si",
  "Privacy Firmata": "Si",
});
const seed = () => ({
  users: [
    { id: "admin", nome: "Admin", email: "a@example.test", ruolo: "Amministratore" },
    { id: "teacher", nome: "Docente", email: "t@example.test", ruolo: "Docente" },
    { id: "student", nome: "Allievo", email: "s@example.test", ruolo: "Membro" },
  ],
  courses: [{ id: "course", docente: "teacher", stato: "Pubblicato", postiOccupatiFonte: 2 }],
  enrollments: [{ id: "enrollment", utente: "student", corso: "course" }],
  payments: [{ id: "payment", iscrizione: "enrollment", importo: 75 }],
  memberships: [],
  campaigns: [],
  lessons: [],
  attendance: [],
  ledger: [{ id: "movement" }],
  importMetadata: { iscrizioniComplete: false },
  sourceExports: {},
});
test("CSV users preserve IDs, references, login emails and operational collections", () => {
  const original = seed();
  const p = mergeMirrorUsers(
    original,
    [row("original-source-id", "S@EXAMPLE.TEST"), row("new", "new@example.test")],
    "utenti_2026-10-07.csv",
  );
  assert.equal(p.state.users[2].id, "student");
  assert.equal(p.state.users[2].email, "s@example.test");
  assert.equal(p.state.users[2].sourceId, "original-source-id");
  assert.equal(p.stats.usersCreated, 1);
  for (const key of ["payments", "courses", "enrollments", "ledger"])
    assert.deepEqual(p.state[key], original[key]);
  assert.equal(original.users.length, 3);
  assert.equal(actorFor(p.state, { user: { email: "a@example.test", emailVerified: true } }).id, "admin");
});
test("Imports never promote accounts or introduce excluded user, and repeated CSV is idempotent", () => {
  const r = [
    row("student", "s@example.test", "Amministratore"),
    row("new", "new@example.test", "Docente"),
    row("excluded", "giggioz@gmail.com"),
  ];
  const p = mergeMirrorUsers(seed(), r);
  assert.equal(p.state.users[2].ruolo, "Membro");
  assert.equal(p.state.users[3].ruolo, "Membro");
  assert.equal(p.stats.usersExcluded, 1);
  assert.equal(p.issues.length, 2);
  assert.equal(p.state.sourceExports["utenti-importati.csv"].length, 2);
  const again = mergeMirrorUsers(p.state, r);
  assert.equal(again.stats.usersCreated, 0);
  assert.equal(again.stats.usersUpdated, 0);
  assert.equal(again.stats.usersUnchanged, 2);
});
test("Duplicate identities and conflicting login email abort import without mutating input", () => {
  const s = seed();
  for (const rows of [
    [row("x", "x@example.test"), row("y", "X@example.test")],
    [row("student", "new@example.test")],
    [row("teacher", "s@example.test")],
    [row("x", "invalid")],
  ])
    assert.throws(() => mergeMirrorUsers(s, rows));
  assert.equal(s.users.length, 3);
  assert.equal(s.users[2].nome, "Allievo");
});
test("Comparison distinguishes archived source, excluded users, occupancy gaps and incomparable finance counters", () => {
  const s = seed();
  s.sourceExports = {
    "utenti_2026-10-07.csv": [
      row("admin", "a@example.test"),
      row("teacher", "t@example.test"),
      row("student", "s@example.test"),
      row("excluded", "giggioz@gmail.com"),
    ],
  };
  const r = mirrorComparison(s);
  assert.equal(r.comparisons[0].source, 3);
  assert.equal(r.comparisons[0].difference, 0);
  assert.equal(r.comparisons[3].difference, -1);
  assert.equal(r.comparisons[4].source, null);
  assert.equal(r.completeCertified, false);
});
test("Role scopes keep import metadata, finance and private CSV exports exclusively with administrator", () => {
  const s = mergeMirrorUsers(seed(), [row("student", "s@example.test")]).state;
  for (const actor of s.users.filter((u) => u.ruolo !== "Amministratore")) {
    const visible = visibleState(s, actor);
    assert.equal(visible.sourceExports, undefined);
    assert.equal(visible.importMetadata, undefined);
    assert.equal(visible.ledger, undefined);
    // Gli allievi non vedono l'email di nessun altro; il docente solo quella degli allievi dei suoi corsi.
    const taught = new Set(s.courses.filter((c) => c.docente === actor.id).map((c) => c.id));
    const ownStudents = new Set(s.enrollments.filter((e) => taught.has(e.corso)).map((e) => e.utente));
    assert(
      !visible.users.some(
        (u) => u.id !== actor.id && u.email && !(actor.ruolo === "Docente" && ownStudents.has(u.id)),
      ),
    );
  }
  assert.equal(visibleState(s, s.users[0]).sourceExports, s.sourceExports);
});
