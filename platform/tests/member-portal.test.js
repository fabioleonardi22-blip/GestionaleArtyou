import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { visibleState } from "../lib/access.js";
import { visibleState as demoVisibleState } from "../public/demo-access.js";
import {
  memberCatalog,
  memberEnrollments,
  memberAttendance,
  memberAvailability,
  memberCourseCategory,
  memberPaymentRows,
} from "../public/member-portal.js";
const state = () => ({
  users: [
    { id: "me", nome: "Socio", ruolo: "Membro", email: "me@example.test" },
    { id: "other", nome: "Altro socio", email: "private@example.test" },
    { id: "teacher", nome: "Docente pubblico", email: "secret@example.test", telefono: "private" },
  ],
  courses: [
    {
      id: "current",
      nome: "Primo anno",
      anno: "1",
      stato: "Pubblicato",
      docente: "teacher",
      posti: 10,
      fine: "2027-06-30",
    },
    { id: "old", nome: "Storico", anno: "2", stato: "Chiuso", posti: 10, fine: "2025-06-30" },
    { id: "draft", nome: "Bozza estranea", stato: "Bozza" },
  ],
  enrollments: [
    { id: "own", utente: "me", corso: "current" },
    { id: "history", utente: "me", corso: "old" },
    { id: "foreign", utente: "other", corso: "current" },
  ],
  lessons: [
    { id: "marked", corso: "current", data: "2026-10-01" },
    { id: "unmarked", corso: "current", data: "2026-10-02" },
    { id: "cancelled", corso: "current", data: "2026-10-03", stato: "Annullata" },
  ],
  attendance: [
    { lezione: "marked", iscrizione: "own", presente: true },
    { lezione: "unmarked", iscrizione: "foreign", presente: false },
  ],
  payments: [{ id: "foreign-payment", iscrizione: "foreign", importo: 100 }],
  memberships: [],
  campaigns: [],
  sourceExports: { users: "private" },
  ledger: [{ email: "private" }],
});
test("Socio sees own historic courses and public teacher name without teacher contacts or classmates", () => {
  for (const project of [visibleState, demoVisibleState]) {
    const s = state(),
      view = project(s, s.users[0]);
    assert.deepEqual(
      view.courses.map((c) => c.id),
      ["current", "old"],
    );
    assert.equal(view.courses[0].docenteNome, "Docente pubblico");
    assert.deepEqual(
      view.users.map((u) => u.id),
      ["me"],
    );
    assert.equal(view.payments.length, 0);
    assert.equal(view.ledger, undefined);
    assert.equal(view.sourceExports, undefined);
    assert(!JSON.stringify(view).includes("secret@example.test"));
    assert.equal(memberCatalog(view).length, 1);
    assert.equal(memberCatalog(view, { category: "1", query: "pubblico" }).length, 1);
  }
});
test("Historic enrollment filter retains unknown dates and never includes another owner", () => {
  const s = state();
  s.enrollments.push({ id: "missing", utente: "me", corso: "unknown" });
  assert.deepEqual(
    memberEnrollments(s, "me", { date: "2026-10-07", hideEnded: true }).map((r) => r.enrollment.id),
    ["own", "missing"],
  );
  assert.equal(memberEnrollments(s, "me", { date: "2026-10-07" }).length, 3);
});
test("Availability uses original aggregate for partial imports and never counts only the current member", () => {
  const s = state();
  s.importMetadata = {
    iscrizioniComplete: false,
    presenzeComplete: false,
    ultimoAggiornamento: "2026-10-07T12:00:00Z",
    private: "hidden",
  };
  let view = visibleState(s, s.users[0]);
  assert.equal(memberAvailability(view.courses[0]), null);
  s.courses[0] = { ...s.courses[0], readOnly: true, postiRimanentiFonte: 3 };
  view = visibleState(s, s.users[0]);
  assert.deepEqual(memberAvailability(view.courses[0]), { remaining: 3, source: "Export InfinityMundi" });
  assert.equal(view.sourceCoverage.enrollmentsComplete, false);
  assert(!JSON.stringify(view).includes("hidden"));
  delete s.importMetadata;
  delete s.courses[0].readOnly;
  view = visibleState(s, s.users[0]);
  assert.equal(memberAvailability(view.courses[0]).remaining, 8);
});
test("Own attendance leaves unmarked lessons distinct from absence and cancellation", () => {
  const s = state(),
    rows = memberAttendance(s, s.enrollments[0]);
  assert.equal(rows.find((r) => r.lesson.id === "marked").mark.presente, true);
  assert.equal(rows.find((r) => r.lesson.id === "unmarked").mark, undefined);
  assert.equal(rows.find((r) => r.lesson.id === "cancelled").lesson.stato, "Annullata");
});

test("Catalog categories accept imported textual years without treating workshops as a first year", () => {
  assert.equal(memberCourseCategory({ anno: "1° anno" }), "1");
  assert.equal(memberCourseCategory({ anno: "Oltre il 5° anno" }), "post");
  assert.equal(memberCourseCategory({ anno: "Post Triennio" }), "post");
  assert.equal(memberCourseCategory({ anno: "Workshop" }), "special");
});
test("Personal payment history contains own course and card receipts, never another member", () => {
  const s = state();
  s.payments.push({ id: "own-payment", iscrizione: "own", importo: 75, data: "2026-10-07" });
  s.memberships = [
    { id: "my-card", utente: "me", campagna: "campaign" },
    { id: "foreign-card", utente: "other", campagna: "campaign" },
  ];
  s.campaigns = [{ id: "campaign", nome: "Campagna annuale" }];
  s.membershipPayments = [
    { id: "my-receipt", tessera: "my-card", importo: 30, data: "2026-10-06" },
    { id: "foreign-receipt", tessera: "foreign-card", importo: 30, data: "2026-10-07" },
  ];
  const rows = memberPaymentRows(s, "me");
  assert.deepEqual(
    rows.map((p) => p.id),
    ["own-payment", "my-receipt"],
  );
  assert.equal(rows[0].kind, "Corso");
  assert.equal(rows[1].kind, "Tessera");
  assert.equal(rows[1].title, "Campagna annuale");
});

test("Trial lessons no longer link to the retired InfinityMundi platform", async () => {
  const source = await readFile(new URL("../public/member-portal.js", import.meta.url), "utf8");
  assert.doesNotMatch(source, /infinitymundi\\.it/i);
  assert.match(source, /contatta direttamente l’associazione Artyou/);
});
