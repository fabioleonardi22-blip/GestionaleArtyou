import { test } from "node:test";
import assert from "node:assert/strict";
import { createDemoEngine, demoSeed } from "../public/demo-engine.js";
test("All sample emails are fictitious and role scopes match server projections", () => {
  const engine = createDemoEngine();
  assert(demoSeed().users.every((u) => u.email.endsWith("@example.test")));
  const admin = engine.perform("state", undefined, "Amministratore"),
    teacher = engine.perform("state", undefined, "Docente"),
    member = engine.perform("state", undefined, "Membro");
  assert.equal(admin.state.users.length, 6);
  assert.equal(teacher.state.courses.length, 2);
  assert.equal(teacher.state.enrollments.length, 2);
  assert.equal(member.state.enrollments.length, 1);
  assert.equal(member.state.lessons.length, 1);
  assert.equal(member.state.ledger, undefined);
  assert(!teacher.state.users.some((u) => u.id === "m3"));
});
test("Preview attendance and partial payment persist through role changes", () => {
  const e = createDemoEngine();
  e.perform("attendance", { revision: 1, lezione: "l1", iscrizione: "e1", presente: true }, "Docente");
  e.perform("payment", { revision: 2, iscrizione: "e1", metodo: "Contanti", importo: 40 }, "Docente");
  const member = e.perform("state", undefined, "Membro");
  assert(member.state.attendance[0].presente);
  assert.equal(
    member.state.payments.reduce((a, p) => a + p.importo, 0),
    75,
  );
  assert.throws(() =>
    e.perform("payment", { revision: 3, iscrizione: "e3", metodo: "Contanti", importo: 40 }, "Docente"),
  );
  assert.equal(e.exportState().revision, 3);
});
test("Enrollment simulation enforces active card and duplicate enrollment", () => {
  const e = createDemoEngine();
  e.perform("enroll", { revision: 1, corso: "c2", piano: "Mensile" }, "Membro");
  assert.equal(e.perform("state", undefined, "Membro").state.enrollments.length, 2);
  assert.throws(() => e.perform("enroll", { revision: 2, corso: "c2", piano: "Mensile" }, "Membro"));
  const seed = demoSeed();
  seed.memberships = [];
  assert.throws(() =>
    createDemoEngine(seed).perform("enroll", { revision: 1, corso: "c2", piano: "Mensile" }, "Membro"),
  );
});
test("Preview blocks external actions and imports; sending drafts is only simulated", () => {
  const e = createDemoEngine();
  assert.throws(() => e.perform("checkout", { revision: 1, iscrizione: "e1" }, "Membro"), /non eseguito/);
  assert.throws(() => e.perform("import", { revision: 1, state: demoSeed() }, "Amministratore"), /riservati/);
  e.perform("send-draft", { revision: 1, id: "mail1" }, "Amministratore");
  assert.match(e.exportState().state.outbox[0].stato, /nessuna email inviata/);
});
test("Preview rejects stale revisions and profile role escalation", () => {
  const e = createDemoEngine();
  assert.throws(() => e.perform("profile", { revision: 99, telefono: "123", taglia: "M" }, "Membro"));
  e.perform("profile", { revision: 1, telefono: "123", taglia: "S", ruolo: "Amministratore" }, "Membro");
  assert.equal(e.perform("state", undefined, "Membro").actor.ruolo, "Membro");
});
