import { test } from "node:test";
import assert from "node:assert/strict";
import { guard, provisionFirstAdmin, FIRST_ADMIN_EMAIL, FIRST_ADMIN_CONFIRM } from "../lib/beta-first-admin.js";

const base = {
  BETA_FIRST_ADMIN_MODE: "create",
  ARTYOU_ENV: "beta",
  BETA_FIRST_ADMIN_EMAIL: FIRST_ADMIN_EMAIL,
  BOOTSTRAP_ADMIN_EMAIL: FIRST_ADMIN_EMAIL,
  DATABASE_URL: "mysql://u:p@mysql.railway.internal:3306/railway",
  BETA_FIRST_ADMIN_DB_HOST: "mysql.railway.internal",
  BETA_FIRST_ADMIN_DB_NAME: "railway",
  BETA_FIRST_ADMIN_CONFIRM: FIRST_ADMIN_CONFIRM,
  BETA_FIRST_ADMIN_PASSWORD: "Una-Password-Di-Prova-1",
};

test("guard: via libera solo con tutte le condizioni", () => {
  assert.equal(guard(base), "");
  assert.equal(guard({ ...base, BETA_FIRST_ADMIN_MODE: "dry-run", BETA_FIRST_ADMIN_CONFIRM: undefined, BETA_FIRST_ADMIN_PASSWORD: undefined }), "");
});
test("guard: ogni condizione mancante blocca", () => {
  const bad = (o) => assert.notEqual(guard({ ...base, ...o }), "", JSON.stringify(Object.keys(o)));
  bad({ BETA_FIRST_ADMIN_MODE: undefined });
  bad({ BETA_FIRST_ADMIN_MODE: "x" });
  bad({ ARTYOU_ENV: "production" });
  bad({ ARTYOU_ENV: undefined });
  bad({ BETA_SHARED_DB: "true" });
  bad({ BOOTSTRAP_SIGNUP_OPEN: "true" });
  bad({ EMAIL_DELIVERY_ENABLED: "true" });
  bad({ STRIPE_SECRET_KEY: "sk_live_x" });
  bad({ BETA_FIRST_ADMIN_EMAIL: "altro@example.test" });
  bad({ BOOTSTRAP_ADMIN_EMAIL: "info@example.test" });
  bad({ DATABASE_URL: "mysql://u:p@db.example.com:3306/railway", BETA_FIRST_ADMIN_DB_HOST: "db.example.com" });
  bad({ DATABASE_URL: "mysql://u:p@other.railway.internal:3306/railway" });
  bad({ DATABASE_URL: "mysql://u:p@mysql.railway.internal:3306/prod" });
  bad({ BETA_FIRST_ADMIN_DB_HOST: undefined });
  bad({ BETA_FIRST_ADMIN_CONFIRM: "yes" });
  bad({ BETA_FIRST_ADMIN_PASSWORD: "corta" });
});

const fakeDeps = (users, stateUsers = []) => {
  const writes = [];
  const conn = {
    execute: async (sql) => writes.push(sql.slice(0, 20)),
    beginTransaction: async () => {},
    commit: async () => {},
    rollback: async () => {},
    release: () => {},
  };
  return {
    writes,
    deps: {
      auth: () => ({ $context: Promise.resolve({ password: { hash: async () => "h" } }) }),
      store: {
        table: (n) => n,
        readState: async () => ({ state: { users: stateUsers } }),
        db: () => ({ execute: async () => [users], getConnection: async () => conn }),
      },
    },
  };
};
test("dry-run non scrive; con account già presente è idempotente; con altro admin si ferma", async () => {
  let f = fakeDeps([]);
  let r = await provisionFirstAdmin({ env: { ...base, BETA_FIRST_ADMIN_MODE: "dry-run" }, log() {}, deps: f.deps });
  assert.equal(r.wouldCreate, true);
  assert.equal(f.writes.length, 0);
  f = fakeDeps([{ email: FIRST_ADMIN_EMAIL.toUpperCase() }]);
  r = await provisionFirstAdmin({ env: base, log() {}, deps: f.deps });
  assert.match(r.reason, /idempotente/);
  assert.equal(f.writes.length, 0);
  f = fakeDeps([], [{ ruolo: "Amministratore", email: "x@example.test" }]);
  r = await provisionFirstAdmin({ env: base, log() {}, deps: f.deps });
  assert.match(r.reason, /altro amministratore/);
  assert.equal(f.writes.length, 0);
});
test("create scrive solo utente e account, senza loggare la password", async () => {
  const f = fakeDeps([]);
  const logs = [];
  const r = await provisionFirstAdmin({ env: base, log: (m) => logs.push(m), deps: f.deps });
  assert.equal(r.skipped, false);
  assert.equal(f.writes.length, 2);
  assert.ok(!logs.join("\n").includes(base.BETA_FIRST_ADMIN_PASSWORD));
});
