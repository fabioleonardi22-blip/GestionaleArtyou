import { test } from "node:test";
import assert from "node:assert/strict";
import { activationTarget } from "../lib/account-activation.js";
const state = { users: [{ id: "teacher", email: "teacher@example.com", ruolo: "Docente" }] },
  admin = { ruolo: "Amministratore" },
  account = { id: "account", email: "Teacher@example.com" },
  input = { userId: "teacher", note: "Identità confermata direttamente dal titolare" };
test("Administrator activation matches one existing teacher without changing roles", () => {
  const before = structuredClone(state);
  assert.equal(activationTarget(state, admin, account, input).user.id, "teacher");
  assert.deepEqual(state, before);
});
test("Activation rejects non-admins, missing or ambiguous identities, admins and short notes", () => {
  assert.throws(() => activationTarget(state, { ruolo: "Docente" }, account, input));
  assert.throws(() => activationTarget(state, admin, null, input));
  assert.throws(() => activationTarget(state, admin, account, { ...input, userId: "other" }));
  assert.throws(() =>
    activationTarget(
      { users: [...state.users, { ...state.users[0], id: "duplicate" }] },
      admin,
      account,
      input,
    ),
  );
  assert.throws(() =>
    activationTarget({ users: [{ ...state.users[0], ruolo: "Amministratore" }] }, admin, account, input),
  );
  assert.throws(() => activationTarget(state, admin, account, { ...input, note: "breve" }));
});
test("Activation accepts an administrator-teacher (code redemption resets the password)", () => {
  const dual = { users: [{ ...state.users[0], ruolo: "Amministratore + Docente" }] };
  assert.equal(activationTarget(dual, admin, account, input).user.id, "teacher");
});
