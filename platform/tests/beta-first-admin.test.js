import { test } from "node:test";
import assert from "node:assert/strict";
import { guard, provisionFirstAdmin, FIRST_ADMIN_EMAIL, FIRST_ADMIN_CONFIRM, QA_ENVIRONMENT_ID } from "../lib/beta-first-admin.js";

const base = {
  BETA_FIRST_ADMIN_MODE: "create",
  ARTYOU_ENV: "beta",
  RAILWAY_ENVIRONMENT_ID: QA_ENVIRONMENT_ID,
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
  bad({ RAILWAY_ENVIRONMENT_ID: "00000000-0000-0000-0000-000000000000" });
  bad({ RAILWAY_ENVIRONMENT_ID: undefined });
  bad({ BETA_SHARED_DB: "true" });
  bad({ BOOTSTRAP_SIGNUP_OPEN: "true" });
  bad({ EMAIL_DELIVERY_ENABLED: "true" });
  bad({ STRIPE_SECRET_KEY: "sk_live_x" });
  bad({ BETA_FIRST_ADMIN_EMAIL: "altro@example.test" });
  bad({ BOOTSTRAP_ADMIN_EMAIL: "info@example.test" });
  bad({ BOOTSTRAP_ADMIN_EMAILS: "fabioleonardi22@gmail.com,secondo@example.test" });
  bad({ BOOTSTRAP_ADMIN_EMAILS: "secondo@example.test,fABIOLEONARDI22@gmail.com" });
  bad({ BOOTSTRAP_ADMIN_EMAILS: "secondo@example.test", BOOTSTRAP_ADMIN_EMAIL: FIRST_ADMIN_EMAIL });
  bad({ DATABASE_URL: "mysql://u:p@db.example.com:3306/railway", BETA_FIRST_ADMIN_DB_HOST: "db.example.com" });
  bad({ DATABASE_URL: "mysql://u:p@other.railway.internal:3306/railway" });
  bad({ DATABASE_URL: "mysql://u:p@mysql.railway.internal:3306/prod" });
  bad({ BETA_FIRST_ADMIN_DB_HOST: undefined });
  bad({ BETA_FIRST_ADMIN_CONFIRM: "yes" });
  bad({ BETA_FIRST_ADMIN_PASSWORD: "corta" });
});

// Database finto: registra ogni istruzione e risponde ai soli SELECT usati dallo script.
const fakeDeps = ({ users = 0, same = 0, stateUsers = [], dbName = "railway", lock = 1, failOn } = {}) => {
  const sqls = [];
  const events = [];
  const exec = async (sql) => {
    sqls.push(sql);
    if (failOn && sql.includes(failOn)) throw new Error("boom");
    if (sql.startsWith("SELECT DATABASE()")) return [[{ name: dbName }]];
    if (sql.startsWith("SELECT GET_LOCK")) return [[{ got: lock }]];
    if (sql.includes("COUNT(*)") && sql.includes("LOWER(email)")) return [[{ n: same }]];
    if (sql.includes("COUNT(*)")) return [[{ n: users }]];
    return [[]];
  };
  const conn = {
    execute: exec,
    beginTransaction: async () => events.push("begin"),
    commit: async () => events.push("commit"),
    rollback: async () => events.push("rollback"),
    release: () => events.push("release"),
  };
  return {
    sqls,
    events,
    deps: {
      auth: () => ({ $context: Promise.resolve({ password: { hash: async () => "h" } }) }),
      store: {
        table: (n) => n,
        readState: async () => ({ state: { users: stateUsers } }),
        db: () => ({ execute: exec, getConnection: async () => conn }),
      },
    },
  };
};
const writes = (f) => f.sqls.filter((q) => !/^SELECT/.test(q));
const run = (env, f) => provisionFirstAdmin({ env, log() {}, deps: f.deps });

test("dry-run: solo SELECT, nessun lock, nessuna transazione", async () => {
  const f = fakeDeps();
  const r = await run({ ...base, BETA_FIRST_ADMIN_MODE: "dry-run" }, f);
  assert.equal(r.wouldCreate, true);
  assert.equal(writes(f).length, 0);
  assert.ok(!f.sqls.some((q) => /GET_LOCK/.test(q)));
  assert.equal(f.events.length, 0);
});
test("idempotente con account già presente; si ferma con un altro amministratore", async () => {
  let f = fakeDeps({ same: 1 });
  assert.match((await run(base, f)).reason, /idempotente/);
  assert.equal(writes(f).filter((q) => /INSERT/.test(q)).length, 0);
  f = fakeDeps({ stateUsers: [{ ruolo: "Amministratore", email: "x@example.test" }] });
  assert.match((await run(base, f)).reason, /altro amministratore/);
  assert.equal(writes(f).filter((q) => /INSERT/.test(q)).length, 0);
});
test("database connesso diverso dall'allowlist: nessuna azione", async () => {
  const f = fakeDeps({ dbName: "produzione" });
  assert.match((await run(base, f)).reason, /diverso/);
  assert.equal(f.sqls.length, 1);
});
test("esecuzione concorrente: chi non ottiene il lock non scrive", async () => {
  const f = fakeDeps({ lock: 0 });
  assert.match((await run(base, f)).reason, /concorrente/);
  assert.equal(f.sqls.filter((q) => /INSERT/.test(q)).length, 0);
  assert.ok(!f.sqls.some((q) => /RELEASE_LOCK/.test(q)));
  assert.ok(f.events.includes("release"));
});
test("create: due INSERT in transazione, commit, lock rilasciato, password non loggata", async () => {
  const f = fakeDeps();
  const logs = [];
  const r = await provisionFirstAdmin({ env: base, log: (m) => logs.push(m), deps: f.deps });
  assert.equal(r.skipped, false);
  assert.equal(f.sqls.filter((q) => /^INSERT/.test(q)).length, 2);
  assert.deepEqual(f.events, ["begin", "commit", "release"]);
  assert.ok(f.sqls.some((q) => /RELEASE_LOCK/.test(q)));
  assert.ok(!logs.join("\n").includes(base.BETA_FIRST_ADMIN_PASSWORD));
});
test("errore sul secondo INSERT: rollback, nessun commit, lock rilasciato", async () => {
  const f = fakeDeps({ failOn: "ag_auth_account" });
  await assert.rejects(run(base, f), /boom/);
  assert.deepEqual(f.events, ["begin", "rollback", "release"]);
  assert.ok(f.sqls.some((q) => /RELEASE_LOCK/.test(q)));
});
