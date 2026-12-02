import { test } from "node:test";
import assert from "node:assert/strict";
import { recordRegistration } from "../lib/registration.js";

const registration = (courseId = "course-a") => ({
  firstName: "Ada",
  lastName: "Studente",
  phone: "+39 333 1234567",
  secondaryPhone: "",
  size: "M",
  year: "1",
  courseId,
  courseName: courseId === "course-a" ? "Corso A" : "Corso B",
  regulations: true,
  privacy: true,
  photo: true,
  consentVersion: "2026-10-12",
  submittedAt: "2026-12-02T10:00:00.000Z",
});

test("student registration stores the selected course as an administrator-reviewable request", () => {
  const state = { users: [], registrationRequests: [] };
  const user = recordRegistration(
    state,
    { id: "auth-account-a", email: "ada@example.test" },
    registration("course-a"),
  );

  assert.equal(user.ruolo, "Membro");
  assert.equal(user.corsoRichiesto, "course-a");
  assert.equal(state.registrationRequests.length, 1);
  assert.equal(state.registrationRequests[0].courseId, "course-a");
  assert.equal(state.registrationRequests[0].courseName, "Corso A");
  assert.equal(state.registrationRequests[0].userId, user.id);
});

test("a later registration request never changes an existing account role or identity", () => {
  const existing = {
    id: "member-1",
    nome: "Ada Studente",
    email: "ada@example.test",
    ruolo: "Membro",
    corsoRichiesto: "course-a",
  };
  const state = { users: [existing], registrationRequests: [] };
  const user = recordRegistration(
    state,
    { id: "auth-account-b", email: "ADA@example.test" },
    registration("course-b"),
  );

  assert.equal(user, existing);
  assert.equal(user.ruolo, "Membro");
  assert.equal(user.corsoRichiesto, "course-a");
  assert.equal(state.registrationRequests[0].courseId, "course-b");
  assert.equal(state.registrationRequests[0].userId, "member-1");
});
