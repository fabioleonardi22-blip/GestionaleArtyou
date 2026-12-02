import test from "node:test";
import assert from "node:assert/strict";
import { bootstrapAdminEmails, isBootstrapAdminEmail } from "../lib/bootstrap-admins.js";
import { signupBlocked } from "../lib/auth.js";
import { actorFor } from "../lib/access.js";

const state = { users: [{ id: "m", email: "socio@example.test", ruolo: "Membro" }] };
const load = async () => ({ state });
const A = "uno@example.test";
const B = "due@example.test";
const withEnv = (vars, fn) => {
  const keys = ["BOOTSTRAP_ADMIN_EMAILS", "BOOTSTRAP_ADMIN_EMAIL", "ARTYOU_ENV"];
  const old = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  keys.forEach((k) => delete process.env[k]);
  Object.assign(process.env, vars);
  try {
    return fn();
  } finally {
    keys.forEach((k) => (old[k] === undefined ? delete process.env[k] : (process.env[k] = old[k])));
  }
};
const session = (email, emailVerified = true) => ({ user: { email, emailVerified } });
const actorOrStatus = (st, s) => {
  try {
    return actorFor(st, s);
  } catch (e) {
    return e.status;
  }
};

test("elenco: virgole, trim, minuscole, vuoti e duplicati", () => {
  assert.deepEqual(bootstrapAdminEmails({ BOOTSTRAP_ADMIN_EMAILS: ` Uno@Example.test , ,${B},, UNO@example.test ` }), [A, B]);
  assert.deepEqual(bootstrapAdminEmails({ BOOTSTRAP_ADMIN_EMAILS: A }), [A]);
});
test("senza variabili o solo vuote nessun indirizzo è autorizzato", () => {
  assert.deepEqual(bootstrapAdminEmails({}), []);
  assert.deepEqual(bootstrapAdminEmails({ BOOTSTRAP_ADMIN_EMAILS: "", BOOTSTRAP_ADMIN_EMAIL: "  " }), []);
  assert.deepEqual(bootstrapAdminEmails({ BOOTSTRAP_ADMIN_EMAILS: " , ," }), []);
  assert.equal(isBootstrapAdminEmail("", {}), false);
  assert.equal(isBootstrapAdminEmail(undefined, { BOOTSTRAP_ADMIN_EMAILS: A }), false);
});
test("fallback singolo: BOOTSTRAP_ADMIN_EMAIL vale solo se l'elenco è assente o vuoto", () => {
  assert.deepEqual(bootstrapAdminEmails({ BOOTSTRAP_ADMIN_EMAIL: " Uno@Example.test " }), [A]);
  assert.deepEqual(bootstrapAdminEmails({ BOOTSTRAP_ADMIN_EMAILS: "  ", BOOTSTRAP_ADMIN_EMAIL: A }), [A]);
  assert.deepEqual(bootstrapAdminEmails({ BOOTSTRAP_ADMIN_EMAILS: B, BOOTSTRAP_ADMIN_EMAIL: A }), [B]);
  assert.equal(isBootstrapAdminEmail(A, { BOOTSTRAP_ADMIN_EMAILS: B, BOOTSTRAP_ADMIN_EMAIL: A }), false);
});
test("corrispondenza esatta, senza jolly né sottostringhe", () => {
  const env = { BOOTSTRAP_ADMIN_EMAILS: `${A},${B}` };
  assert.equal(isBootstrapAdminEmail(" DUE@example.test ", env), true);
  for (const x of ["tre@example.test", "uno@example.test.evil", "xuno@example.test", "*@example.test", "example.test"])
    assert.equal(isBootstrapAdminEmail(x, env), false);
});
test("signupBlocked: toggle chiuso blocca ogni indirizzo dell'elenco, aperto li sblocca soltanto", async () => {
  const env = { BOOTSTRAP_ADMIN_EMAILS: `${A}, ${B}` };
  for (const open of [undefined, "false", "", "TRUE", "1"])
    for (const e of [A, B.toUpperCase()])
      assert.equal(await signupBlocked(e, { ...env, BOOTSTRAP_SIGNUP_OPEN: open }, load), true);
  for (const e of [A, B.toUpperCase()])
    assert.equal(await signupBlocked(e, { ...env, BOOTSTRAP_SIGNUP_OPEN: "true" }, load), false);
});
test("signupBlocked: il toggle aperto non apre indirizzi fuori elenco né gli admin dell'anagrafica", async () => {
  const open = { BOOTSTRAP_ADMIN_EMAILS: A, BOOTSTRAP_SIGNUP_OPEN: "true" };
  assert.equal(await signupBlocked(B, open, async () => ({ state: { users: [{ email: B, ruolo: "Amministratore" }] } })), true);
  assert.equal(await signupBlocked(B, open, load), false); // comportamento ordinario invariato
  assert.equal(await signupBlocked("", open, load), true);
});
test("signupBlocked: senza BOOTSTRAP_ADMIN_EMAILS il comportamento legacy è identico", async () => {
  const env = { BOOTSTRAP_ADMIN_EMAIL: A };
  assert.equal(await signupBlocked(A, env, load), true);
  assert.equal(await signupBlocked(A, { ...env, BOOTSTRAP_SIGNUP_OPEN: "true" }, load), false);
  assert.equal(await signupBlocked(B, { ...env, BOOTSTRAP_SIGNUP_OPEN: "true" }, load), false);
  assert.equal(await signupBlocked(A, {}, load), false); // nessun bootstrap configurato
});
test("actorFor in beta: ogni indirizzo dell'elenco è amministratore, gli altri no", () =>
  withEnv({ ARTYOU_ENV: "beta", BOOTSTRAP_ADMIN_EMAILS: `${A},${B}` }, () => {
    for (const e of [A, B.toUpperCase()]) {
      const actor = actorFor(state, session(e, false));
      assert.equal(actor.id, "bootstrap-beta");
      assert.equal(actor.ruolo, "Amministratore");
    }
    assert.equal(actorOrStatus(state, session("tre@example.test", false)), 401);
    assert.equal(actorOrStatus(state, session("tre@example.test")), 403);
    assert.equal(actorOrStatus(state, { user: null }), 401);
  }));
test("actorFor fuori dalla beta: nessuna scorciatoia, serve email verificata e anagrafica vuota", () =>
  withEnv({ ARTYOU_ENV: "production", BOOTSTRAP_ADMIN_EMAILS: `${A},${B}` }, () => {
    assert.equal(actorOrStatus(state, session(A, false)), 401);
    assert.equal(actorOrStatus(state, session(A)), 403); // anagrafica non vuota
    for (const e of [A, B]) assert.equal(actorFor({ users: [] }, session(e)).id, "bootstrap");
    assert.equal(actorOrStatus({ users: [] }, session("tre@example.test")), 403);
  }));
test("actorFor: senza BOOTSTRAP_ADMIN_EMAILS resta il comportamento del singolo indirizzo", () =>
  withEnv({ ARTYOU_ENV: "beta", BOOTSTRAP_ADMIN_EMAIL: A }, () => {
    assert.equal(actorFor(state, session(A, false)).id, "bootstrap-beta");
    assert.equal(actorOrStatus(state, session(B, false)), 401);
    withEnv({ ARTYOU_ENV: "beta" }, () => assert.equal(actorOrStatus(state, session(A, false)), 401));
  }));
test("coerenza tra i gate: stesso elenco in signupBlocked e actorFor, con elenco prioritario sul fallback", async () => {
  const vars = { BOOTSTRAP_ADMIN_EMAILS: B, BOOTSTRAP_ADMIN_EMAIL: A };
  for (const e of [A, B, "tre@example.test"]) {
    const bySignup = (await signupBlocked(e, { ...vars, BOOTSTRAP_SIGNUP_OPEN: "false" }, load)) === true;
    const byActor = withEnv({ ...vars, ARTYOU_ENV: "beta" }, () => actorOrStatus(state, session(e, false)) !== 401);
    assert.equal(bySignup, byActor, e);
    assert.equal(byActor, e === B);
  }
});
