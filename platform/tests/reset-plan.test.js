import test from "node:test";
import assert from "node:assert/strict";
import { planOperationalReset, deleteNonAdminAuthAccounts } from "../lib/reset-plan.js";

test("operational reset keeps administrators and course setup but clears contacts and all transaction collections", () => {
  const state = {
    users: [
      { id: "admin-1", email: "admin@example.com", ruolo: "Amministratore" },
      { id: "student-1", email: "student@example.com", ruolo: "Membro" },
      { id: "teacher-1", email: "teacher@example.com", ruolo: "Docente" },
    ],
    courses: [{ id: "course-1", docente: "teacher-1", docenteFonte: "Docente importato", sourceId: "legacy-1", fonte: "InfinityMundi", postiOccupatiFonte: 12 }],
    campaigns: [{ id: "campaign-1" }],
    lessons: [{ id: "lesson-1" }],
    audit: [{ id: "audit-1" }],
    documentRequirements: [{ id: "requirement-1" }],
    memberships: [{ id: "membership-1" }],
    enrollments: [{ id: "enrollment-1" }],
    attendance: [{ id: "attendance-1" }],
    payments: [{ id: "payment-1" }],
    expenses: [{ id: "expense-1" }],
    refunds: [{ id: "refund-1" }],
    transfers: [{ id: "transfer-1" }],
    drafts: [{ id: "draft-1" }],
    archives: [{ id: "archive-1" }],
    ledger: [{ id: "ledger-1" }],
    teacherReports: [{ id: "report-1" }],
    outbox: [{ id: "outbox-1" }],
    webhookEvents: [{ id: "event-1" }],
    membershipPayments: [{ id: "member-payment-1" }],
    financialDecisions: [{ id: "decision-1" }],
    mirrorDecisions: [{ id: "mirror-1" }],
    syncRuns: [{ id: "sync-1" }],
    otherMovements: [{ id: "other-1" }],
    checkouts: [{ id: "checkout-1" }],
    documents: [],
    testAccess: { email: "test@example.com" },
  };
  const plan = planOperationalReset(state, {});
  assert.deepEqual(plan.blockers, []);
  assert.deepEqual(plan.state.users.map((u) => u.id), ["admin-1"]);
  assert.deepEqual(plan.removedUserIds, ["student-1", "teacher-1"]);
  for (const key of [
    "memberships", "enrollments", "attendance", "payments", "expenses", "refunds",
    "transfers", "drafts", "archives", "ledger", "teacherReports", "outbox",
    "webhookEvents", "membershipPayments", "financialDecisions", "mirrorDecisions",
    "syncRuns", "otherMovements", "checkouts",
  ]) assert.deepEqual(plan.state[key], [], key);
  assert.deepEqual(plan.state.courses, [{ id: "course-1", docente: null }]);
  assert.deepEqual(plan.state.campaigns, state.campaigns);
  assert.deepEqual(plan.state.lessons, state.lessons);
  assert.deepEqual(plan.state.audit, state.audit);
  assert.deepEqual(plan.state.documentRequirements, state.documentRequirements);
  assert.equal("testAccess" in plan.state, false);
  assert.equal(state.payments.length, 1, "planning must not mutate the source state");
});

test("operational reset preserves bootstrap admins and blocks while private documents exist", () => {
  const state = {
    users: [
      { id: "admin", email: "fabio@example.com", ruolo: "Membro" },
      { id: "student", email: "student@example.com", ruolo: "Membro" },
    ],
    documents: [{ id: "doc-1", utente: "student" }],
    courses: [],
  };
  const plan = planOperationalReset(state, { BOOTSTRAP_ADMIN_EMAILS: "fabio@example.com;giulia@example.com" });
  assert.deepEqual(plan.state.users.map((u) => u.id), ["admin"]);
  assert.equal(plan.state.users[0].ruolo, "Amministratore");
  assert.ok(plan.adminEmails.includes("admin@example.com"));
  assert.equal(plan.blockers.length, 1);
  assert.match(plan.blockers[0], /documenti privati/);
  assert.equal(plan.state.documents.length, 1, "documents are not silently discarded");
});

test("auth cleanup deletes sessions, accounts, users and verification records only for non-admin emails", async () => {
  const calls = [];
  const connection = {
    async execute(sql, params = []) {
      calls.push({ sql, params });
      if (sql.startsWith("SELECT id,email")) return [[
        { id: "admin-1", email: "admin@example.com" },
        { id: "student-1", email: "student@example.com" },
      ]];
      return [{ affectedRows: params.length }];
    },
  };
  const result = await deleteNonAdminAuthAccounts(connection, ["ADMIN@example.com"]);
  assert.deepEqual(result, { deletedAccounts: 1, deletedEmails: 1 });
  assert.equal(calls.length, 5);
  assert.match(calls[1].sql, /ag_auth_session/);
  assert.match(calls[2].sql, /ag_auth_account/);
  assert.match(calls[3].sql, /ag_auth_user/);
  assert.match(calls[4].sql, /ag_auth_verification/);
  assert.deepEqual(calls.slice(1).map((call) => call.params), [
    ["student-1"], ["student-1"], ["student-1"], ["student@example.com"],
  ]);
});
