import { test } from "node:test";
import assert from "node:assert/strict";
import { QA_ENVIRONMENT_ID, FIRST_ADMIN_EMAIL, runFirstAdminBootstrap, safeSummary } from "../lib/beta-first-admin.js";
import { firstAdminDiagnostic, diagnosticEnabled } from "../lib/beta-first-admin-diagnostic.js";

const SECRET = "s".repeat(24) + "AbCdEf0123456789";
const env = {
  BETA_FIRST_ADMIN_MODE: "dry-run",
  ARTYOU_ENV: "beta",
  RAILWAY_ENVIRONMENT_ID: QA_ENVIRONMENT_ID,
  BETA_FIRST_ADMIN_EMAIL: FIRST_ADMIN_EMAIL,
  BOOTSTRAP_ADMIN_EMAIL: FIRST_ADMIN_EMAIL,
  DATABASE_URL: "mysql://u:pw-secret@mysql.railway.internal:3306/railway",
  BETA_FIRST_ADMIN_DB_HOST: "mysql.railway.internal",
  BETA_FIRST_ADMIN_DB_NAME: "railway",
  BETA_DIAGNOSTIC_SECRET: SECRET,
};
const fake = ({ users = 3, same = 0, stateUsers = [], failOn } = {}) => {
  const sqls = [];
  const exec = async (sql) => {
    sqls.push(sql);
    if (failOn && sql.includes(failOn)) throw Object.assign(new Error("host=10.0.0.1 password=hunter2"), { code: "ER_BAD" });
    if (sql.startsWith("SELECT DATABASE()")) return [[{ name: "railway" }]];
    if (sql.includes("LOWER(email)")) return [[{ n: same }]];
    return [[{ n: users }]];
  };
  return {
    sqls,
    deps: {
      table: (n) => n,
      readState: async () => ({ state: { users: stateUsers } }),
      db: () => ({ execute: exec, getConnection: async () => assert.fail("no connection/transaction") }),
    },
  };
};
const call = (over = {}, f = fake(), authorization = "Bearer " + SECRET) =>
  firstAdminDiagnostic({ env: { ...env, ...over }, authorization, deps: f.deps });

test("autorizzazione: senza header, schema sbagliato o segreto errato = 401, nessuna query", async () => {
  for (const h of [null, "", SECRET, "Basic " + SECRET, "Bearer wrong", "Bearer " + SECRET + "x", "Bearer"]) {
    const f = fake();
    const r = await call({}, f, h);
    assert.equal(r.status, 401);
    assert.deepEqual(r.body, { error: "Unauthorized" });
    assert.equal(f.sqls.length, 0);
  }
});
test("disabilitato (404, nessuna query) senza segreto, segreto corto, ambiente o modalità sbagliati", async () => {
  const cases = [
    { BETA_DIAGNOSTIC_SECRET: undefined },
    { BETA_DIAGNOSTIC_SECRET: "corto" },
    { ARTYOU_ENV: "production" },
    { ARTYOU_ENV: undefined },
    { RAILWAY_ENVIRONMENT_ID: "11111111-2222-3333-4444-555555555555" },
    { RAILWAY_ENVIRONMENT_ID: undefined },
    { BETA_FIRST_ADMIN_MODE: "create", BETA_FIRST_ADMIN_PASSWORD: "Una-Password-Di-Prova-1", BETA_FIRST_ADMIN_CONFIRM: "CREATE_FIRST_QA_ADMIN" },
    { BETA_FIRST_ADMIN_MODE: undefined },
  ];
  for (const over of cases) {
    const f = fake();
    const r = await call(over, f);
    assert.equal(r.status, 404, JSON.stringify(Object.keys(over)));
    assert.equal(f.sqls.length, 0);
    assert.equal(diagnosticEnabled({ ...env, ...over }), false);
  }
});
test("risposta: solo conteggi, wouldCreate e codice del motivo; nessuna scrittura", async () => {
  const f = fake({ users: 7, stateUsers: [{ ruolo: "Socio", email: "persona@example.test" }] });
  const r = await call({}, f);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, {
    ok: true,
    mode: "dry-run",
    status: "dry-run",
    reasonCode: "dry_run_ok",
    wouldCreate: true,
    counts: { authUsers: 7, authUserWithEmail: 0, stateUsers: 1, stateAdminsOtherEmail: 0 },
  });
  assert.ok(f.sqls.length > 0 && f.sqls.every((q) => /^SELECT/.test(q)));
  assert.ok(!f.sqls.some((q) => /GET_LOCK|INSERT|UPDATE|DELETE/.test(q)));
});
test("account già presente o altro admin: wouldCreate false con codice", async () => {
  let r = await call({}, fake({ same: 1 }));
  assert.equal(r.body.wouldCreate, false);
  assert.equal(r.body.reasonCode, "account_already_present");
  r = await call({}, fake({ stateUsers: [{ ruolo: "Amministratore", email: "x@example.test" }] }));
  assert.equal(r.body.reasonCode, "other_admin_exists");
});
test("guard di bootstrap non soddisfatto: nessuna query, motivo come codice", async () => {
  const f = fake();
  const r = await call({ BETA_SHARED_DB: "true" }, f);
  assert.equal(r.status, 200);
  assert.equal(r.body.status, "skipped");
  assert.equal(r.body.reasonCode, "unsafe_environment");
  assert.equal(f.sqls.length, 0);
});
test("sanitizzazione: nessun segreto, email, host, password o messaggio d'errore nelle risposte", async () => {
  const outs = [
    await call({}, fake({ stateUsers: [{ ruolo: "Amministratore", email: "x@example.test" }] })),
    await call({}, fake({ failOn: "ag_auth_user" })),
    await call({ BETA_SHARED_DB: "true" }),
  ];
  assert.equal(outs[1].status, 500);
  assert.deepEqual(outs[1].body, { ok: false, mode: "dry-run", status: "error", reasonCode: "exception", error: { type: "Error", code: "ER_BAD" } });
  const text = JSON.stringify(outs);
  for (const bad of [SECRET, "pw-secret", FIRST_ADMIN_EMAIL, "x@example.test", "hunter2", "10.0.0.1", "railway.internal"])
    assert.ok(!text.includes(bad), bad);
});

test("migrate: errore del bootstrap registrato in modo strutturato e sicuro, non ignorato", async () => {
  const errs = [];
  const logs = [];
  const err = Object.assign(new Error("password=hunter2 host=10.0.0.1"), { code: "ECONNREFUSED" });
  const r = await runFirstAdminBootstrap({
    env: { BETA_FIRST_ADMIN_MODE: "dry-run" },
    log: (m) => logs.push(m),
    logError: (m) => errs.push(m),
    provision: async () => { throw err; },
  });
  assert.deepEqual(r, { status: "error", reasonCode: "exception", error: { type: "Error", code: "ECONNREFUSED" } });
  assert.equal(errs.length, 1);
  assert.match(errs[0], /^FIRST_ADMIN_BOOTSTRAP \{"mode":"dry-run","status":"error"/);
  assert.ok(!errs.join().includes("hunter2") && !errs.join().includes("10.0.0.1"));
});
test("migrate: esito dry-run strutturato; disattivato non produce log", async () => {
  const logs = [];
  const seen = { authUsers: 1, authUserWithEmail: 0, stateUsers: 2, stateAdminsOtherEmail: 0 };
  const r = await runFirstAdminBootstrap({
    env: { BETA_FIRST_ADMIN_MODE: "dry-run" },
    log: (m) => logs.push(m),
    provision: async () => ({ skipped: true, reason: "dry-run", seen, wouldCreate: true }),
  });
  assert.deepEqual(r, { status: "dry-run", reasonCode: "dry_run_ok", wouldCreate: true, counts: seen });
  assert.equal(logs.length, 1);
  const off = [];
  await runFirstAdminBootstrap({ env: {}, log: (m) => off.push(m), provision: async () => ({ skipped: true, reason: "disattivato" }) });
  assert.equal(off.length, 0);
  assert.equal(safeSummary({ skipped: false, userId: "abc", seen }).status, "created");
  assert.ok(!JSON.stringify(safeSummary({ skipped: false, userId: "abc", seen })).includes("abc"));
});
