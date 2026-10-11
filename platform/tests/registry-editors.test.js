import { test } from "node:test";
import assert from "node:assert/strict";
import {
  canEditRegistry,
  checkRegistryUnchangedOrEditor,
  normalizeName,
  registryEditors,
} from "../lib/registry-editors.js";
import { saveRecord, updateProfile } from "../lib/workflows.js";
import { changeAccessRole } from "../lib/access-roles.js";
import { selectActor } from "../public/access-roles.js";

const state = () => ({
  users: [
    { id: "fabio", nome: "Fabio Leonardi", email: "fabio@test.test", ruolo: "Amministratore" },
    { id: "giulia", nome: "SCARPINO Giulia", email: "giulia@test.test", ruolo: "Amministratore + Docente" },
    { id: "altro", nome: "Marco Rossi", email: "marco@test.test", ruolo: "Amministratore" },
    { id: "m", nome: "Anna Bianchi", email: "anna@test.test", ruolo: "Membro" },
  ],
  courses: [],
  enrollments: [],
  lessons: [],
  campaigns: [],
  memberships: [],
  expenses: [],
  audit: [],
});

test("Only Fabio Leonardi and Giulia Scarpino can edit the registry", () => {
  const s = state();
  assert.equal(canEditRegistry(s, s.users[0]), true);
  assert.equal(canEditRegistry(s, s.users[1]), true);
  assert.equal(canEditRegistry(s, s.users[2]), false);
  assert.equal(canEditRegistry(s, s.users[3]), false);
  assert.equal(normalizeName("Giulia  Scarpìno"), normalizeName("scarpino giulia"));
  assert.deepEqual(registryEditors({}), ["Fabio Leonardi", "Giulia Scarpino"]);
});

test("Other administrators cannot create, edit or change roles of users", () => {
  const s = state();
  assert.throws(
    () => saveRecord(s, s.users[2], "users", { ...s.users[3], nome: "Anna B." }),
    (e) => e.status === 403 && /anagrafiche/.test(e.message),
  );
  assert.throws(
    () => saveRecord(s, s.users[2], "users", { nome: "Nuovo", email: "n@test.test", ruolo: "Membro" }),
    (e) => e.status === 403,
  );
  assert.throws(
    () => changeAccessRole(s, s.users[2], { userId: "m", ruolo: "Docente" }),
    (e) => e.status === 403,
  );
  assert.equal(s.users[3].nome, "Anna Bianchi");
  saveRecord(s, selectActor(s.users[1]), "users", { ...s.users[3], nome: "Anna B." });
  assert.equal(s.users.find((u) => u.id === "m").nome, "Anna B.");
  changeAccessRole(s, s.users[0], { userId: "m", ruolo: "Docente" });
  assert.equal(s.users.find((u) => u.id === "m").ruolo, "Docente");
});

test("Authorization follows the session email, not a name the actor carries", () => {
  const s = state();
  assert.equal(canEditRegistry(s, { ...s.users[2], nome: "Fabio Leonardi" }), false);
  assert.equal(
    canEditRegistry(s, { id: "bootstrap-beta", nome: "Amministratore Beta", email: "Fabio@Test.test" }),
    true,
  );
  const demoted = state();
  demoted.users[0].ruolo = "Docente";
  assert.equal(canEditRegistry(demoted, demoted.users[0]), false);
  const duplicate = state();
  duplicate.users.push({ id: "copy", nome: "Altro", email: "fabio@test.test", ruolo: "Membro" });
  assert.equal(canEditRegistry(duplicate, duplicate.users[0]), false);
});

test("Bulk operations are blocked only when they change the registry", () => {
  const s = state();
  const sameUsers = { ...state(), courses: [{ id: "c" }] };
  checkRegistryUnchangedOrEditor(s, sameUsers, s.users[2]);
  const withTest = { ...state(), users: [...state().users, { id: "t", testAccount: true }] };
  checkRegistryUnchangedOrEditor(s, withTest, s.users[2]);
  const changed = state();
  changed.users[3].email = "altra@test.test";
  assert.throws(
    () => checkRegistryUnchangedOrEditor(s, changed, s.users[2]),
    (e) => e.status === 403,
  );
  checkRegistryUnchangedOrEditor(s, changed, s.users[1]);
});

test("Members keep their own phone and size update", () => {
  const s = state();
  updateProfile(s, s.users[3], { telefono: "123", taglia: "M" });
  assert.equal(s.users[3].telefono, "123");
});

test("The editor list can be configured on the service", () => {
  const s = state();
  const env = { ANAGRAFICHE_EDITORS: "Marco Rossi" };
  assert.equal(canEditRegistry(s, s.users[2], env), true);
  assert.equal(canEditRegistry(s, s.users[0], env), false);
});
