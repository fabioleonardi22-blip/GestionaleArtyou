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
const env = { BOOTSTRAP_ADMIN_EMAIL: "info@example.test", PUBLIC_REGISTRATION_ENABLED: "true" };

test("l'email di bootstrap non si registra dal modulo pubblico", async () => {
  assert.equal(await signupBlocked("INFO@example.test", env, load), true);
  assert.equal(
    await signupBlocked("info@example.test", { ...env, BOOTSTRAP_SIGNUP_OPEN: "true" }, load),
    false,
  );
});
test("installazione pulita: registrazione pubblica chiusa blocca ogni account non bootstrap", async () => {
  const closed = { ...env, PUBLIC_REGISTRATION_ENABLED: "false" };
  assert.equal(await signupBlocked("nuovo@example.test", closed, load), true);
  assert.equal(await signupBlocked("socio@example.test", closed, load), true);
  assert.equal(await signupBlocked("info@example.test", closed, load), true);
  assert.equal(await signupBlocked("info@example.test", { ...closed, BOOTSTRAP_SIGNUP_OPEN: "true" }, load), false);
});
test("gli amministratori dell'anagrafica non si registrano, i soci sì", async () => {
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
test("database non leggibile: la registrazione ordinaria resta possibile", async () => {
  assert.equal(
    await signupBlocked("nuovo@example.test", env, async () => {
      throw new Error("down");
    }),
    false,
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
