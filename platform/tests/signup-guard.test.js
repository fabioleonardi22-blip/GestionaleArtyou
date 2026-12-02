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
const env = { BOOTSTRAP_ADMIN_EMAIL: "info@example.test" };

test("l'email di bootstrap non si registra dal modulo pubblico", async () => {
  assert.equal(await signupBlocked("INFO@example.test", env, load), true);
  assert.equal(
    await signupBlocked("info@example.test", { ...env, BOOTSTRAP_SIGNUP_OPEN: "true" }, load),
    false,
  );
});
test("gli amministratori dell'anagrafica non si registrano, i soci sì", async () => {
  assert.equal(await signupBlocked("admin@example.test", env, load), true);
  assert.equal(await signupBlocked("socio@example.test", env, load), false);
  assert.equal(await signupBlocked("nuovo@example.test", env, load), false);
  assert.equal(await signupBlocked("", env, load), true);
});
test("database non leggibile: la registrazione ordinaria viene bloccata (fail closed)", async () => {
  const down = async () => {
    throw new Error("down");
  };
  assert.equal(await signupBlocked("nuovo@example.test", env, down), true);
  assert.equal(await signupBlocked("socio@example.test", env, down), true);
  assert.equal(await signupBlocked("nuovo@example.test", { ...env, BOOTSTRAP_SIGNUP_OPEN: "true" }, down), true);
  assert.equal(await signupBlocked("nuovo@example.test", {}, down), true);
});
test("database non leggibile: l'email di bootstrap resta bloccata a toggle chiuso", async () => {
  const down = async () => {
    throw new Error("down");
  };
  assert.equal(await signupBlocked("info@example.test", env, down), true);
  assert.equal(await signupBlocked("INFO@example.test", { ...env, BOOTSTRAP_SIGNUP_OPEN: "false" }, down), true);
  assert.equal(await signupBlocked("info@example.test", { ...env, BOOTSTRAP_SIGNUP_OPEN: "" }, down), true);
});
test("toggle bootstrap esplicito: consente solo l'email di bootstrap, senza leggere il registro", async () => {
  const open = { ...env, BOOTSTRAP_SIGNUP_OPEN: "true" };
  let reads = 0;
  const counted = async () => {
    reads += 1;
    return { state };
  };
  assert.equal(await signupBlocked("info@example.test", open, counted), false);
  assert.equal(reads, 0);
  assert.equal(await signupBlocked("admin@example.test", open, load), true);
  assert.equal(await signupBlocked("", open, load), true);
  // Con il toggle aperto restano valide le regole ordinarie per gli altri indirizzi.
  assert.equal(await signupBlocked("socio@example.test", open, load), false);
});
test("nessun account predefinito: senza email di bootstrap nessun indirizzo è esentato", async () => {
  const down = async () => {
    throw new Error("down");
  };
  assert.equal(await signupBlocked("info@example.test", { BOOTSTRAP_SIGNUP_OPEN: "true" }, down), true);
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
