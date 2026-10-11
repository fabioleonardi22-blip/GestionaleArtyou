import { test } from "node:test";
import assert from "node:assert/strict";
import { applyDualRoleFix } from "../lib/data-fixes.js";
import { canEditRegistry } from "../lib/registry-editors.js";
import { selectActor } from "../public/access-roles.js";

const state = () => ({
  users: [
    { id: "f", nome: "Fabio Leonardi", email: "f@test.test", ruolo: "Amministratore" },
    { id: "g", nome: "Scarpino Giulia", email: "g@test.test", ruolo: "Docente" },
    { id: "m", nome: "Marco Rossi", email: "m@test.test", ruolo: "Amministratore" },
  ],
  audit: [],
});

test("Fabio and Giulia get both administrator and teacher roles once", () => {
  const s = state();
  const out = applyDualRoleFix(s);
  assert.deepEqual(out.changed, ["Fabio Leonardi", "Giulia Scarpino"]);
  assert.equal(s.users[0].ruolo, "Amministratore + Docente");
  assert.equal(s.users[1].ruolo, "Amministratore + Docente");
  assert.equal(s.users[2].ruolo, "Amministratore");
  assert.equal(s.audit.length, 2);
  assert.equal(s.audit[1].previous.ruolo, "Docente");
  assert.deepEqual(selectActor(s.users[1], "Docente").ruolo, "Docente");
  assert.equal(canEditRegistry(s, selectActor(s.users[1])), true);
  s.users[0].ruolo = "Amministratore";
  assert.equal(applyDualRoleFix(s).skipped, true);
  assert.equal(s.users[0].ruolo, "Amministratore");
});

test("Missing or duplicate records leave the fix pending without touching others", () => {
  const s = state();
  s.users.push({ id: "g2", nome: "Giulia Scarpino", email: "g2@test.test", ruolo: "Membro" });
  const out = applyDualRoleFix(s);
  assert.deepEqual(out.changed, ["Fabio Leonardi"]);
  assert.equal(out.issues.length, 1);
  assert.equal(s.users[1].ruolo, "Docente");
  assert.equal(s.dataFixes.length, 0);
});
