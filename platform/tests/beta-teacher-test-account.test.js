import { test } from "node:test";
import assert from "node:assert/strict";
import { guard, applyTeacherFixture, TEACHER_TEST_EMAIL, TEACHER_TEST_USER_ID } from "../lib/beta-teacher-test-account.js";
import { visibleState, actorFor } from "../lib/access.js";

const okEnv = {
  BETA_TEACHER_TEST_ENABLED: "true",
  ARTYOU_ENV: "beta",
  ARTYOU_E2E_TEST_MODE: "true",
  BETA_TEACHER_TEST_PASSWORD: "x".repeat(12) + "Aa1!",
};
const baseState = () => ({
  users: [{ id: "u1", nome: "Altro Docente", email: "altro@example.com", ruolo: "Docente" }],
  courses: [{ id: "c-real", nome: "Corso reale", docente: "u1", stato: "Pubblicato" }],
  enrollments: [{ id: "e1", utente: "u1", corso: "c-real" }],
  lessons: [],
  attendance: [],
  payments: [],
  memberships: [],
  campaigns: [],
});

test("guard: disattivo di default, solo Beta, password minima 12, niente email/Stripe live/db condiviso", () => {
  assert.equal(guard(okEnv), "");
  assert.notEqual(guard({ ...okEnv, BETA_TEACHER_TEST_ENABLED: undefined }), "");
  assert.notEqual(guard({ ...okEnv, ARTYOU_ENV: "production" }), "");
  assert.notEqual(guard({ ...okEnv, ARTYOU_ENV: undefined }), "");
  assert.notEqual(guard({ ...okEnv, ARTYOU_E2E_TEST_MODE: "false" }), "");
  assert.notEqual(guard({ ...okEnv, ARTYOU_E2E_TEST_MODE: undefined }), "");
  assert.notEqual(guard({ ...okEnv, BETA_TEACHER_TEST_PASSWORD: "corta" }), "");
  assert.notEqual(guard({ ...okEnv, BETA_TEACHER_TEST_PASSWORD: "a".repeat(11) }), "");
  assert.notEqual(guard({ ...okEnv, EMAIL_DELIVERY_ENABLED: "true" }), "");
  assert.notEqual(guard({ ...okEnv, BETA_SHARED_DB: "true" }), "");
  assert.notEqual(guard({ ...okEnv, STRIPE_SECRET_KEY: "sk_live_abc" }), "");
});

test("fixture: docente non amministratore, due corsi TEST senza studenti, idempotente", () => {
  const state = baseState();
  applyTeacherFixture(state);
  applyTeacherFixture(state);
  const user = state.users.find((u) => u.email === TEACHER_TEST_EMAIL);
  assert.equal(user.ruolo, "Docente");
  assert.equal(user.testOnly, true);
  assert.equal(state.users.filter((u) => u.email === TEACHER_TEST_EMAIL).length, 1);
  const mine = state.courses.filter((c) => c.docente === TEACHER_TEST_USER_ID);
  assert.equal(mine.length, 2);
  assert.ok(mine.every((c) => c.nome.startsWith("TEST") && c.testOnly === true && c.stato !== "Pubblicato"));
  assert.equal(state.enrollments.length, 1, "nessuna iscrizione aggiunta");
});

test("fixture: rifiuta un'email già presente come account reale", () => {
  const state = baseState();
  state.users.push({ id: "real", email: TEACHER_TEST_EMAIL, ruolo: "Docente" });
  assert.throws(() => applyTeacherFixture(state));
});

test("il docente di collaudo vede solo i due corsi TEST e nessun dato reale", () => {
  const state = baseState();
  applyTeacherFixture(state);
  const actor = actorFor(state, { user: { email: TEACHER_TEST_EMAIL, emailVerified: true } });
  assert.equal(actor.ruolo, "Docente");
  const visible = visibleState(state, actor);
  assert.deepEqual(visible.courses.map((c) => c.id).sort(), ["teacher-test-course-a", "teacher-test-course-b"]);
  assert.equal(visible.enrollments.length, 0);
  assert.deepEqual(visible.users.map((u) => u.id), [TEACHER_TEST_USER_ID]);
});
