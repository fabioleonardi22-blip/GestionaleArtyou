import { test } from "node:test";
import assert from "node:assert/strict";
import { registrationInput } from "../lib/registration.js";
import {
  pendingTeacherApprovals,
  approveTeacherRegistration,
  rejectTeacherRegistration,
} from "../lib/registration-approval.js";
const base = { firstName: "Anna", lastName: "Rossi", phone: "3331234567", size: "M", year: "1", regulations: true, privacy: true, photo: true };
const admin = { id: "admin", nome: "Fabio Leonardi", ruolo: "Amministratore", email: "fabioleonardi22@gmail.com" };
const mk = (over = {}) => ({
  users: [
    { id: "admin", nome: "Fabio Leonardi", email: "fabioleonardi22@gmail.com", ruolo: "Amministratore + Docente" },
    { id: "u1", nome: "Anna Rossi", email: "anna@example.com", ruolo: "Membro" },
  ],
  registrationRequests: [{ id: "r1", accountId: "a1", userId: "u1", email: "anna@example.com", requestedRole: "Docente" }],
  audit: [],
  ...over,
});
const verified = new Set(["anna@example.com"]);
test("Il modulo accetta Allievo (default) o Docente e rifiuta altri ruoli", () => {
  assert.equal(registrationInput(base).requestedRole, "Membro");
  assert.equal(registrationInput({ ...base, requestedRole: "Docente" }).requestedRole, "Docente");
  assert.throws(() => registrationInput({ ...base, requestedRole: "Amministratore" }));
});
test("La richiesta compare solo dopo la conferma email", () => {
  assert.equal(pendingTeacherApprovals(mk(), new Set()).length, 0);
  assert.equal(pendingTeacherApprovals(mk(), verified).length, 1);
});
test("Le richieste di allievi, già gestite o di anagrafiche con altro ruolo non compaiono", () => {
  const s = mk(); s.registrationRequests[0].requestedRole = "Membro";
  assert.equal(pendingTeacherApprovals(s, verified).length, 0);
  const t = mk(); t.registrationRequests[0].approvedAt = "x";
  assert.equal(pendingTeacherApprovals(t, verified).length, 0);
  const u = mk(); u.users[1].ruolo = "Docente";
  assert.equal(pendingTeacherApprovals(u, verified).length, 0);
});
test("L'approvazione rende Docente, scrive il registro e chiude la richiesta", () => {
  const s = mk();
  const actor = admin;
  const out = approveTeacherRegistration(s, actor, { requestId: "r1", emailVerified: true });
  assert.equal(out.ruolo, "Docente");
  assert.equal(s.users.find((u) => u.id === "u1").ruolo, "Docente");
  assert.ok(s.registrationRequests[0].approvedAt);
  assert.equal(s.audit.at(-1).azione, "modifica ruoli");
  assert.throws(() => approveTeacherRegistration(s, actor, { requestId: "r1", emailVerified: true }), /già gestita/);
});
test("Non si approva senza email confermata, senza essere amministratori o con anagrafica cambiata", () => {
  assert.throws(() => approveTeacherRegistration(mk(), admin, { requestId: "r1", emailVerified: false }), /confermata/);
  assert.throws(() => approveTeacherRegistration(mk(), { ruolo: "Docente" }, { requestId: "r1", emailVerified: true }));
  const s = mk(); s.registrationRequests[0].userId = "diverso";
  assert.throws(() => approveTeacherRegistration(s, admin, { requestId: "r1", emailVerified: true }), /cambiata/);
  assert.throws(() => approveTeacherRegistration(mk(), admin, { requestId: "nope", emailVerified: true }), /non trovata/);
});
test("Il rifiuto chiude la richiesta senza cambiare il ruolo", () => {
  const s = mk();
  rejectTeacherRegistration(s, admin, { requestId: "r1" });
  assert.ok(s.registrationRequests[0].rejectedAt);
  assert.equal(s.users[1].ruolo, "Membro");
  assert.equal(pendingTeacherApprovals(s, verified).length, 0);
});
