import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildCleanStartState, previewCleanStart } from "../lib/clean-start.js";

const source = () => ({
  users: [
    { id: "admin-1", email: "admin1@example.test", ruolo: "Amministratore" },
    { id: "admin-2", email: "admin2@example.test", ruolo: "Amministratore + Docente" },
    { id: "student-1", email: "student@example.test", ruolo: "Membro" },
    { id: "teacher-1", email: "teacher@example.test", ruolo: "Docente" },
    { id: "other-admin", email: "other@example.test", ruolo: "Amministratore" },
  ],
  courses: [
    {
      id: "course-1",
      nome: "Improv 1",
      docente: "teacher-1",
      docenteNome: "Teacher One",
      docenteFonte: "Old Teacher",
      readOnly: true,
      postiRimanentiFonte: 4,
      posti: 15,
    },
  ],
  campaigns: [{ id: "campaign-1", nome: "Tesseramento" }],
  lessons: [{ id: "lesson-1", corso: "course-1", data: "2027-01-10" }],
  documentRequirements: [{ id: "req-1", corso: "course-1", tipo: "Certificato" }],
  rendicontoSettings: { rappresentante: "Presidente", saldi: { 2026: { cassa: 100, banca: 200 } } },
  memberships: [{ id: "membership-1" }],
  enrollments: [{ id: "enrollment-1" }],
  attendance: [{ id: "attendance-1" }],
  payments: [{ id: "payment-1" }],
  expenses: [{ id: "expense-1" }],
  refunds: [{ id: "refund-1" }],
  transfers: [{ id: "transfer-1" }],
  membershipPayments: [{ id: "membership-payment-1" }],
  otherMovements: [{ id: "movement-1" }],
  documents: [{ id: "document-1" }],
  drafts: [{ id: "draft-1" }],
  outbox: [{ id: "outbox-1" }],
  webhookEvents: [{ id: "webhook-1" }],
  archives: [{ id: "archive-1" }],
  checkouts: [{ id: "checkout-1" }],
  audit: [{ id: "audit-1" }],
  ledger: [{ id: "legacy-ledger-1" }],
  teacherReports: [{ id: "legacy-report-1" }],
  mirrorDecisions: [{ id: "legacy-mirror-1" }],
  syncRuns: [{ id: "legacy-sync-1" }],
  financialDecisions: [{ id: "legacy-finance-1" }],
  sourceExports: { token: "private" },
  importMetadata: { iscrizioniComplete: false },
  testAccess: { email: "test@example.test" },
});

const allow = ["admin1@example.test", "admin2@example.test"];

test("Clean-start preview counts removals and retained structures without mutating state", () => {
  const state = source();
  const before = structuredClone(state);
  const report = previewCleanStart(state, allow);
  assert.equal(report.usersBefore, 5);
  assert.equal(report.adminsRetained, 2);
  assert.deepEqual(report.adminsRetainedEmails, allow);
  assert.equal(report.contactsRemoved, 3);
  assert.equal(report.coursesRetained, 1);
  assert.equal(report.lessonsRetained, 1);
  assert.equal(report.collections.payments, 1);
  assert.equal(report.totalOperationalRowsRemoved, 18);
  assert.deepEqual(state, before);
});

test("Clean-start keeps only authorized admins and course configuration, clears operational data", () => {
  const state = source();
  const { state: clean, report } = buildCleanStartState(state, { keepAdminEmails: allow });
  assert.deepEqual(clean.users.map((user) => user.id), ["admin-1", "admin-2"]);
  assert.equal(clean.courses.length, 1);
  assert.equal(clean.courses[0].docente, "");
  assert.equal("docenteFonte" in clean.courses[0], false);
  assert.equal("docenteNome" in clean.courses[0], false);
  assert.equal("readOnly" in clean.courses[0], false);
  assert.deepEqual(clean.lessons, state.lessons);
  assert.deepEqual(clean.campaigns, state.campaigns);
  assert.deepEqual(clean.documentRequirements, state.documentRequirements);
  assert.deepEqual(clean.documents, state.documents, "documenti conservati per audit");
  assert.deepEqual(clean.archives, state.archives, "archivi conservati per audit");
  assert.deepEqual(clean.audit, state.audit, "audit storico conservato");
  for (const [collection, count] of Object.entries(report.collections)) {
    if (Array.isArray(state[collection])) assert.deepEqual(clean[collection], [], collection);
    else assert.equal(collection in clean, false, collection);
    assert.ok(count >= 0);
  }
  assert.deepEqual(clean.rendicontoSettings, { rappresentante: "Presidente", saldi: {} });
  for (const key of ["sourceExports", "importMetadata", "testAccess"])
    assert.equal(key in clean, false, key);
  assert.equal(state.users.length, 5, "the input state is not mutated");
  assert.equal(state.payments.length, 1, "the input payments are not mutated");
  assert.equal(clean.documents.length, 1);
  assert.equal(clean.archives.length, 1);
  assert.equal(clean.audit.length, 1);
});

test("Clean-start refuses an empty allowlist or missing authorized administrator", () => {
  assert.throws(() => previewCleanStart(source()), /Allowlist amministratori obbligatoria/);
  assert.throws(() => buildCleanStartState(source()), /Allowlist amministratori obbligatoria/);
  assert.throws(
    () => buildCleanStartState(source(), { keepAdminEmails: ["missing@example.test"] }),
    /Nessun amministratore/,
  );
  assert.throws(
    () => buildCleanStartState(source(), {
      keepAdminEmails: ["admin1@example.test", "missing@example.test"],
    }),
    /Amministratori autorizzati non presenti/,
  );
});


test("backup verification and clean-start always require a private Blob copy", () => {
  const server = readFileSync(new URL("../server.js", import.meta.url), "utf8");
  const vault = readFileSync(new URL("../lib/database-backup-vault.js", import.meta.url), "utf8");
  const routeBlock = (path) => {
    const marker = 'app.post("' + path + '"';
    const start = server.indexOf(marker);
    assert.notEqual(start, -1, path + " route must exist");
    const end = server.indexOf(String.fromCharCode(10) + "app.", start + marker.length);
    return server.slice(start, end < 0 ? server.length : end);
  };
  for (const path of ["/api/database-backup-verify", "/api/clean-start"]) {
    const route = routeBlock(path);
    assert.ok(route.includes("req.body.externalCopyPathname"), path + " must require an external copy path");
    assert.ok(route.includes("await verifyPrivateDatabaseBackup("), path + " must verify the private copy");
    assert.ok(!route.includes("if (process.env.BLOB_READ_WRITE_TOKEN)"), path + " must not bypass Blob verification when the token is absent");
    assert.ok(route.includes("BOOTSTRAP_ADMIN_EMAILS"), path + " must read the configured administrator allowlist");
    assert.ok(route.includes("Allowlist amministratori non configurata"), path + " must fail closed when the allowlist is empty");
    assert.ok(route.includes("new HttpError(503"), path + " must report missing allowlist as service unavailable");
  }
  assert.ok(vault.includes("if (!token) throw new HttpError(503"), "missing Blob credentials must fail closed");
});
