import { test } from "node:test";
import assert from "node:assert/strict";
import {
  calendarAction,
  composeCommunication,
  communicationRecipients,
  documentAction,
  documentContext,
  canReadDocument,
  registerPlan,
} from "../public/actions.js";
import { demoSeed, createDemoEngine } from "../public/demo-engine.js";
import { decodeDocument } from "../lib/documents.js";
test("Recurring lessons skip duplicates and enforce teacher course ownership", () => {
  const s = demoSeed(),
    teacher = s.users.find((u) => u.id === "t1"),
    c = s.courses[0];
  const payload = { action: "series", corso: c.id, inizio: c.inizio, fine: c.fine, giorno: 2 };
  const first = calendarAction(s, teacher, payload);
  assert(first.create > 0);
  assert.equal(calendarAction(s, teacher, payload).create, 0);
  assert.throws(() => calendarAction(s, teacher, { ...payload, corso: "c3" }));
  assert.throws(() =>
    calendarAction(
      s,
      s.users.find((u) => u.id === "m1"),
      payload,
    ),
  );
});
test("Attendance history blocks moving and cancellation; cancelled lessons persist", () => {
  const s = demoSeed(),
    teacher = s.users.find((u) => u.id === "t1");
  assert.throws(() => calendarAction(s, teacher, { action: "cancel", id: "l1" }), /presenze/);
  calendarAction(s, teacher, { action: "cancel", id: "l2" });
  assert.equal(s.lessons.find((l) => l.id === "l2").stato, "Annullata");
  const engine = createDemoEngine(s);
  assert.throws(
    () =>
      engine.perform(
        "attendance",
        { revision: 1, lezione: "l2", iscrizione: "e1", presente: true },
        "Docente",
      ),
    /annullata/,
  );
});
test("Group drafts use verified scope, unique emails and server-resolved recipients", () => {
  const s = demoSeed(),
    admin = s.users[0];
  composeCommunication(s, admin, {
    corso: "c1",
    destinatari: ["m1", "m2"],
    oggetto: "Avviso",
    testo: "Ciao {nome}, corso {corso}",
  });
  assert.equal(s.outbox.length, 3);
  assert.match(s.outbox[1].testo, /Anna Demo/);
  assert.throws(() =>
    composeCommunication(s, admin, { corso: "c1", destinatari: ["m3"], oggetto: "Avviso", testo: "test" }),
  );
  s.users.find((u) => u.id === "m2").email = "m1@example.test";
  assert.equal(communicationRecipients(s, { corso: "c1" }).filter((u) => u.valid).length, 0);
  assert.throws(() =>
    composeCommunication(s, s.users[1], { destinatari: ["m1"], oggetto: "Avviso", testo: "test" }),
  );
});
test("Document ownership cannot be forged and reviews are admin-only", () => {
  const s = demoSeed(),
    member = s.users.find((u) => u.id === "m1");
  assert.throws(() => documentContext(s, member, { utente: "m2", requisito: "req1" }));
  assert.throws(() => documentAction(s, member, { action: "review", id: "doc1", stato: "Approvato" }));
  documentAction(s, s.users[0], {
    action: "review",
    id: "doc1",
    stato: "Da correggere",
    note: "Firma mancante",
  });
  assert.equal(s.documents[0].note, "Firma mancante");
  assert.equal(canReadDocument(s.users[1], s.documents[0]), false);
  assert.equal(canReadDocument(member, s.documents[0]), true);
});
test("Uploads validate signatures, MIME mismatch and size before storage calls", () => {
  const pdf = Buffer.from("%PDF-1.7\nDemo");
  assert.equal(decodeDocument({ base64: pdf.toString("base64"), mime: "application/pdf" }).extension, "pdf");
  assert.throws(() => decodeDocument({ base64: pdf.toString("base64"), mime: "image/png" }));
  assert.throws(() =>
    decodeDocument({ base64: Buffer.from("<script>x</script>").toString("base64"), mime: "application/pdf" }),
  );
  assert.throws(() => decodeDocument({ base64: "?", mime: "application/pdf" }));
});
test("Preview dues and document status are restricted to the selected actor", () => {
  const e = createDemoEngine();
  const m = e.perform("state", undefined, "Membro");
  assert.equal(m.dues.length, 1);
  assert.equal(m.dues[0].source, "Registrato");
  assert.equal(m.state.documents.length, 1);
  assert.equal(e.perform("state", undefined, "Docente").state.documents.length, 0);
});
test("Original plans can only be recorded by admins; InfinityMundi import state does not block balances", () => {
  const s = demoSeed();
  assert.throws(() =>
    registerPlan(s, s.users[1], { iscrizione: "e1", scadenze: [{ data: "2026-10-01", importo: 75 }] }),
  );
  assert.throws(() =>
    registerPlan(s, s.users[0], { iscrizione: "e1", scadenze: [{ data: "2026-02-30", importo: 75 }] }),
  );
  s.importMetadata = { iscrizioniComplete: false };
  registerPlan(s, s.users[0], { iscrizione: "e1", scadenze: [{ data: "2026-10-01", importo: 75 }] });
  assert.equal(s.enrollments[0].scadenze.length, 1);
  // Il gestionale è separato da InfinityMundi: un'importazione incompleta non nasconde i saldi.
  assert.equal(createDemoEngine(s).perform("state", undefined, "Membro").dues[0].available, true);
});
