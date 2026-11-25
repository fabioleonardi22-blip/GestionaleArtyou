import { test } from "node:test";
import assert from "node:assert/strict";
import { automaticCheckpoint, automaticBackupsEnabled } from "../lib/automatic-backups.js";
import { decryptBackup } from "../lib/operations.js";
test("Automatic checkpoint is encrypted, precedes mutation, skips recent backups and propagates database failure", async () => {
  process.env.BACKUP_ENCRYPTION_KEY = "ab".repeat(32);
  const state = { users: [{ id: "a" }], payments: [{ id: "p", importo: 10 }], financialDecisions: [] };
  const calls = [];
  const connection = {
    execute: async (sql, args) => {
      calls.push({ sql, args });
      return [[]];
    },
  };
  const result = await automaticCheckpoint(connection, state, 7);
  assert.equal(result.created, true);
  assert.equal(calls.length, 3);
  assert.match(calls[2].sql, /^DELETE FROM ag_backups/);
  const envelope = JSON.parse(calls[1].args[2]);
  assert.equal(envelope.format, "artyou-encrypted-v1");
  assert.deepEqual(decryptBackup(envelope).state, state);
  assert.equal(calls[1].args[1], 7);
  const recent = { execute: async () => [[{ id: "existing" }]] };
  assert.equal((await automaticCheckpoint(recent, state, 8)).created, false);
  const failing = {
    execute: async () => {
      throw Error("database unavailable");
    },
  };
  await assert.rejects(() => automaticCheckpoint(failing, state, 8), /database unavailable/);
});
test("Unconfigured or suspended automatic backups never query the database", async () => {
  const connection = {
    execute: async () => {
      throw Error("must not query");
    },
  };
  assert.equal(automaticBackupsEnabled({}), false);
  assert.equal((await automaticCheckpoint(connection, {}, 1, {})).created, false);
  assert.equal(
    (
      await automaticCheckpoint(connection, {}, 1, {
        BACKUP_ENCRYPTION_KEY: "ab".repeat(32),
        AUTOMATIC_BACKUPS_ENABLED: "false",
      })
    ).created,
    false,
  );
});
