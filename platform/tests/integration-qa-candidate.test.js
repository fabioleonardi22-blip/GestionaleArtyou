// Test combinati PR #54 (Stripe livemode), #55 (signup fail-closed), #56 (BOOTSTRAP_ADMIN_EMAILS).
import test from "node:test";
import assert from "node:assert/strict";
import { signupBlocked } from "../lib/auth.js";
import { actorFor } from "../lib/access.js";
import { isBootstrapAdminEmail } from "../lib/bootstrap-admins.js";
import { recordStripeEvent, assertStripeEventMode } from "../lib/payments.js";

const A = "uno@example.test";
const B = "due@example.test";
const OUT = "estraneo@example.test";
const state = {
  users: [
    { id: "m", email: "socio@example.test", ruolo: "Membro" },
    { id: "adm", email: "anag-admin@example.test", ruolo: "Amministratore" },
  ],
};
const up = async () => ({ state });
const down = async () => {
  throw new Error("db down");
};
const list = { BOOTSTRAP_ADMIN_EMAILS: ` ${A.toUpperCase()} , ${B} ,, ` };
const withEnv = (vars, fn) => {
  const keys = ["BOOTSTRAP_ADMIN_EMAILS", "BOOTSTRAP_ADMIN_EMAIL", "ARTYOU_ENV", "BOOTSTRAP_SIGNUP_OPEN"];
  const old = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  keys.forEach((k) => delete process.env[k]);
  Object.assign(process.env, vars);
  try {
    return fn();
  } finally {
    keys.forEach((k) => (old[k] === undefined ? delete process.env[k] : (process.env[k] = old[k])));
  }
};
const session = (email, emailVerified = false) => ({ user: { email, emailVerified } });
const isAdmin = (st, s) => {
  try {
    return actorFor(st, s).ruolo === "Amministratore";
  } catch {
    return false;
  }
};

test("errore DB: signup ordinario bloccato con ogni configurazione bootstrap", async () => {
  for (const env of [{}, list, { BOOTSTRAP_ADMIN_EMAIL: A }, { ...list, BOOTSTRAP_SIGNUP_OPEN: "true" }])
    for (const e of [OUT, "socio@example.test", "anag-admin@example.test", B.replace("due", "tre")])
      assert.equal(await signupBlocked(e, env, down), true, `${e} ${JSON.stringify(env)}`);
});
test("errore DB: indirizzi bootstrap restano bloccati a toggle chiuso (anche con elenco multiplo)", async () => {
  for (const toggle of [undefined, "false", "", "TRUE", "1", " true"])
    for (const e of [A, B])
      assert.equal(await signupBlocked(e, { ...list, BOOTSTRAP_SIGNUP_OPEN: toggle }, down), true);
});
test("toggle aperto: sblocca solo gli indirizzi in elenco, nessun altro diventa ammissibile", async () => {
  const open = { ...list, BOOTSTRAP_SIGNUP_OPEN: "true" };
  assert.equal(await signupBlocked(A, open, up), false);
  assert.equal(await signupBlocked(B, open, up), false);
  assert.equal(await signupBlocked("anag-admin@example.test", open, up), true);
  assert.equal(await signupBlocked("", open, up), true);
  assert.equal(await signupBlocked(OUT, open, down), true); // fail closed anche a toggle aperto
});
test("parsing elenco: separatori non virgola non creano autorizzazioni", () => {
  for (const bad of [`${A};${B}`, `${A} ${B}`, `${A}|${B}`, `*@example.test`, `@example.test`, "example.test", "*"]) {
    const env = { BOOTSTRAP_ADMIN_EMAILS: bad };
    assert.equal(isBootstrapAdminEmail(OUT, env), false, bad);
    assert.equal(isBootstrapAdminEmail("x@example.test", env), false, bad);
  }
  assert.equal(isBootstrapAdminEmail(A, list), true);
  assert.equal(isBootstrapAdminEmail(B.toUpperCase(), list), true);
  assert.equal(isBootstrapAdminEmail(OUT, list), false);
});
test("autorizzazione: solo l'elenco ottiene il ruolo Amministratore (beta, senza verifica email)", () =>
  withEnv({ ...list, ARTYOU_ENV: "beta" }, () => {
    assert.equal(isAdmin(state, session(A)), true);
    assert.equal(isAdmin(state, session(B.toUpperCase())), true);
    for (const e of [OUT, "socio@example.test", `${A}.evil`, `x${B}`, "", undefined]) assert.equal(isAdmin(state, session(e)), false, String(e));
    // un'email dell'anagrafica con ruolo Amministratore ma verificata passa dall'anagrafica, non dal bootstrap
    assert.equal(actorFor(state, session("anag-admin@example.test", true)).id, "adm");
  }));
test("autorizzazione: fuori dalla beta il bootstrap richiede email verificata e anagrafica vuota", () =>
  withEnv({ ...list, ARTYOU_ENV: "production" }, () => {
    assert.equal(isAdmin(state, session(A, false)), false);
    assert.equal(isAdmin(state, session(A, true)), false); // anagrafica non vuota
    assert.equal(isAdmin({ users: [] }, session(A, false)), false);
    assert.equal(actorFor({ users: [] }, session(A, true)).id, "bootstrap");
    assert.equal(isAdmin({ users: [] }, session(OUT, true)), false);
  }));
test("senza variabili nessuno è bootstrap (nessun indirizzo predefinito)", () =>
  withEnv({ ARTYOU_ENV: "beta" }, () => {
    assert.equal(isAdmin(state, session(A)), false);
    assert.equal(isAdmin({ users: [] }, session(A, true)), false);
  }));
test("fallback legacy: BOOTSTRAP_ADMIN_EMAIL identico a prima se l'elenco è vuoto, ignorato se l'elenco c'è", async () => {
  const legacy = { BOOTSTRAP_ADMIN_EMAIL: A };
  assert.equal(await signupBlocked(A, legacy, up), true);
  assert.equal(await signupBlocked(A, { ...legacy, BOOTSTRAP_SIGNUP_OPEN: "true" }, up), false);
  withEnv({ ...legacy, ARTYOU_ENV: "beta" }, () => {
    assert.equal(isAdmin(state, session(A)), true);
    assert.equal(isAdmin(state, session(B)), false);
  });
  withEnv({ BOOTSTRAP_ADMIN_EMAILS: B, BOOTSTRAP_ADMIN_EMAIL: A, ARTYOU_ENV: "beta" }, () => {
    assert.equal(isAdmin(state, session(A)), false); // l'elenco restringe, non allarga
    assert.equal(isAdmin(state, session(B)), true);
  });
});
test("coerenza signupBlocked / actorFor: gli stessi indirizzi sono 'riservati' in entrambi i gate, anche con DB giù", async () => {
  const cases = [
    { vars: list },
    { vars: { BOOTSTRAP_ADMIN_EMAIL: A } },
    { vars: { BOOTSTRAP_ADMIN_EMAILS: B, BOOTSTRAP_ADMIN_EMAIL: A } },
    { vars: {} },
  ];
  for (const { vars } of cases)
    for (const loader of [up, down])
      for (const e of [A, B, OUT]) {
        const blockedAtSignup = await signupBlocked(e, { ...vars, BOOTSTRAP_SIGNUP_OPEN: "false" }, loader);
        const adminViaBootstrap = withEnv({ ...vars, ARTYOU_ENV: "beta" }, () => isAdmin({ users: [] }, session(e)));
        // ogni indirizzo che l'actor tratta come admin bootstrap deve essere non registrabile a toggle chiuso
        if (adminViaBootstrap) assert.equal(blockedAtSignup, true, `${e} ${JSON.stringify(vars)}`);
        // e con DB su l'insieme coincide esattamente (con DB giù si blocca tutto: più restrittivo, mai più largo)
        if (loader === up && ![OUT].includes(e)) assert.equal(blockedAtSignup, adminViaBootstrap);
      }
});
test("Stripe: mismatch livemode test/live respinto sul percorso del webhook (env di processo)", () => {
  const ev = (livemode) => ({
    id: "evt_x",
    type: "checkout.session.completed",
    livemode,
    data: { object: { id: "cs_x", payment_status: "paid", currency: "eur", amount_total: 100 } },
  });
  const run = (key, livemode) => {
    const s = { webhookEvents: [], checkouts: [], payments: [] };
    const old = process.env.STRIPE_SECRET_KEY;
    if (key === undefined) delete process.env.STRIPE_SECRET_KEY;
    else process.env.STRIPE_SECRET_KEY = key;
    try {
      recordStripeEvent(s, ev(livemode));
      return "ok";
    } catch (e) {
      assert.equal(s.webhookEvents.length, 0, "evento rifiutato non va memorizzato");
      return e.status;
    } finally {
      if (old === undefined) delete process.env.STRIPE_SECRET_KEY;
      else process.env.STRIPE_SECRET_KEY = old;
    }
  };
  assert.equal(run("sk_test_abc", true), 400);
  assert.equal(run(undefined, true), 400);
  assert.equal(run("sk_live_abc", false), 400);
  assert.equal(run("sk_live_abc", undefined), 400);
  assert.notEqual(run("sk_test_abc", false), 400);
  assert.throws(() => assertStripeEventMode({ livemode: true }, { STRIPE_SECRET_KEY: "pk_live_x" }), { status: 400 });
  assert.doesNotThrow(() => assertStripeEventMode({ livemode: true }, { STRIPE_SECRET_KEY: "sk_live_x" }));
});
