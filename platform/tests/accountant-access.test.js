import test from "node:test";
import assert from "node:assert/strict";
import { isAccountantEmail } from "../lib/accountant-access.js";
import { signupBlocked } from "../lib/auth.js";
import { recordRegistration, registrationContext } from "../lib/registration.js";
import { actorFor, allowed, visibleState } from "../lib/access.js";
import { changeAccessRole } from "../lib/access-roles.js";
import { rendicontoAction } from "../lib/rendiconto-actions.js";

const accountantEmail = "chianeseagn@yahoo.it";

test("solo l'indirizzo autorizzato può creare l'account Commercialista anche con registrazioni pubbliche chiuse", async () => {
  const env = { PUBLIC_REGISTRATION_ENABLED: "false" };
  const load = async () => ({ state: { users: [] } });
  assert.equal(isAccountantEmail(accountantEmail), true);
  assert.equal(await signupBlocked(accountantEmail, env, load), true);
  assert.equal(await registrationContext.run({ role: "Commercialista" }, () => signupBlocked(accountantEmail, env, load)), false);
  assert.equal(await signupBlocked("altro@example.test", env, load), true);
});

test("la registrazione Commercialista crea un'identità dedicata senza campi anagrafici da allievo", () => {
  const state = { users: [] };
  const account = { id: "auth-1", email: accountantEmail };
  const user = recordRegistration(state, account, { role: "Commercialista" });
  assert.equal(user.ruolo, "Commercialista");
  assert.equal(user.email, accountantEmail);
  assert.equal(user.telefono, undefined);
  assert.equal(user.anno, undefined);
  assert.equal(state.users.length, 1);
  assert.throws(() => recordRegistration({ users: [] }, { id: "auth-2", email: "altro@example.test" }, { role: "Commercialista" }));
});

test("Commercialista accede solo alla pagina contabile e riceve una proiezione senza contatti", () => {
  const state = {
    users: [
      { id: "commercialista", nome: "Commercialista", email: accountantEmail, ruolo: "Commercialista" },
      { id: "student", nome: "Allievo", email: "allievo@example.test", telefono: "123456789", ruolo: "Membro" },
    ],
    courses: [{ id: "course", nome: "Corso" }],
    enrollments: [{ id: "enrollment", utente: "student", corso: "course" }],
    memberships: [{ id: "membership", utente: "student" }],
    payments: [{ id: "payment", iscrizione: "enrollment", importo: 10000 }],
    membershipPayments: [],
    expenses: [],
    transfers: [],
    refunds: [],
    ledger: [],
    otherMovements: [],
    rendicontoSettings: {},
    attendance: [{ id: "private-attendance" }],
    documents: [{ id: "private-document" }],
  };
  const actor = actorFor(state, { user: { email: accountantEmail, emailVerified: true } });
  assert.equal(actor.ruolo, "Commercialista");
  const visible = visibleState(state, actor);
  assert.deepEqual(visible.users, [
    { id: "commercialista", nome: "Commercialista" },
    { id: "student", nome: "Allievo" },
  ]);
  assert.equal(visible.users[1].email, undefined);
  assert.equal(visible.users[1].telefono, undefined);
  assert.equal(visible.documents, undefined);
  assert.equal(visible.attendance, undefined);
  assert.equal(visible.payments[0].importo, 10000);
  assert.throws(() => allowed(actor, ["Amministratore"]), (error) => error.status === 403);
  assert.throws(() => rendicontoAction(state, actor, { action: "add" }), (error) => error.status === 403);
});

test("solo l'email autorizzata può ricevere il ruolo Commercialista dall'amministrazione", () => {
  const state = { users: [
    { id: "admin", nome: "Fabio Leonardi", email: "admin@example.test", ruolo: "Amministratore" },
    { id: "other", email: "other@example.test", ruolo: "Membro" },
    { id: "accountant", email: accountantEmail, ruolo: "Membro" },
  ] };
  assert.throws(() => changeAccessRole(state, state.users[0], { userId: "other", ruolo: "Commercialista" }), (error) => error.status === 403);
  const result = changeAccessRole(state, state.users[0], { userId: "accountant", ruolo: "Commercialista" });
  assert.equal(result.ruolo, "Commercialista");
});
