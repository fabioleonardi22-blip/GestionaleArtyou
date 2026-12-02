import test from "node:test";
import assert from "node:assert/strict";
import { signupBlocked } from "../lib/auth.js";
import { pruneCheckpoints } from "../lib/automatic-backups.js";

const state = {
  users: [
    { id: "a", email: "Admin@Example.test", ruolo: "Amministratore" },
    { id: "m", email: "socio@example.test", ruolo: "Membro" },
  ],
};
const load = async () => ({ state });
const env = {
  BOOTSTRAP_ADMIN_EMAILS: "info@example.test, secondo@example.test",
  PUBLIC_REGISTRATION_ENABLED: "true",
};

test("le email bootstrap non si registrano dal modulo pubblico", async () => {
  assert.equal(await signupBlocked("INFO@example.test", env, load), true);
  assert.equal(await signupBlocked("secondo@example.test", env, load), true);
  assert.equal(
    await signupBlocked("info@example.test", { ...env, BOOTSTRAP_SIGNUP_OPEN: "true" }, load),
    false,
  );
  assert.equal(
    await signupBlocked("SECONDO@example.test", { ...env, BOOTSTRAP_SIGNUP_OPEN: "true" }, load),
    false,
  );
});

test("installazione pulita: registrazione pubblica chiusa blocca ogni account non bootstrap", async () => {
  const closed = { ...env, PUBLIC_REGISTRATION_ENABLED: "false" };
  assert.equal(await signupBlocked("nuovo@example.test", closed, load), true);
  assert.equal(await signupBlocked("socio@example.test", closed, load), true);
  assert.equal(await signupBlocked("info@example.test", closed, load), true);
  assert.equal(await signupBlocked("info@example.test", { ...closed, BOOTSTRAP_SIGNUP_OPEN: "true" }, load), false);
  assert.equal(await signupBlocked("secondo@example.test", { ...closed, BOOTSTRAP_SIGNUP_OPEN: "true" }, load), false);
});

test("solo fixture nominati possono registrarsi nel test E2E beta isolato", async () => {
  const e2e = {
    ...env,
    ARTYOU_ENV: "beta",
    ARTYOU_E2E_TEST_MODE: "true",
    PUBLIC_REGISTRATION_ENABLED: "false",
  };
  assert.equal(await signupBlocked("docente-test-a1b2c3d4e5@example.com", e2e, load), false);
  assert.equal(await signupBlocked("studente-test-0123456789@example.com", e2e, load), false);
  assert.equal(await signupBlocked("persona@example.com", e2e, load), true);
  assert.equal(
    await signupBlocked("docente-test-a1b2c3d4e5@example.com", { ...e2e, ARTYOU_ENV: "production" }, load),
    true,
  );
  assert.equal(
    await signupBlocked("studente-test-0123456789@example.com", { ...e2e, ARTYOU_E2E_TEST_MODE: "false" }, load),
    true,
  );
});

test("gli amministratori dell'anagrafica non si registrano, i soci sì quando il flag pubblico è attivo", async () => {
  assert.equal(await signupBlocked("admin@example.test", env, load), true);
  assert.equal(await signupBlocked("socio@example.test", env, load), false);
  assert.equal(await signupBlocked("nuovo@example.test", env, load), false);
  assert.equal(await signupBlocked("", env, load), true);
});

test("database non leggibile: la registrazione resta chiusa quando il flag pubblico è disattivato", async () => {
  assert.equal(
    await signupBlocked("nuovo@example.test", { ...env, PUBLIC_REGISTRATION_ENABLED: "false" }, async () => {
      throw new Error("down");
    }),
    true,
  );
});

test("database non leggibile: la registrazione ordinaria viene bloccata (fail closed)", async () => {
  assert.equal(
    await signupBlocked("nuovo@example.test", env, async () => {
      throw new Error("down");
    }),
    true,
  );
  assert.equal(
    await signupBlocked("info@example.test", env, async () => {
      throw new Error("down");
    }),
    true,
  );
});

test("pulizia copie: conserva le più recenti e rispetta i giorni", async () => {
  const calls = [];
  const connection = {
    execute: async (sql) => {
      calls.push(sql);
      return [{ affectedRows: 3 }];
    },
  };
  const out = await pruneCheckpoints(connection, { BACKUP_RETENTION_DAYS: "7" });
  assert.deepEqual(out, { deleted: 3, days: 7 });
  assert.match(calls[0], /INTERVAL 7 DAY/);
  assert.match(calls[0], /LIMIT 24/);
  const bad = await pruneCheckpoints(connection, { BACKUP_RETENTION_DAYS: "xx" });
  assert.equal(bad.days, 14);
});
