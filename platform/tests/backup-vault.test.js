import test from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { saveExternalBackup, verifyExternalBackup } from "../lib/backup-vault.js";

test("external encrypted backup is uploaded privately and read back for integrity verification", async () => {
  const previous = process.env.BACKUP_ENCRYPTION_KEY;
  process.env.BACKUP_ENCRYPTION_KEY = "cd".repeat(32);
  try {
    let stored;
    const calls = [];
    const storage = {
      async put(pathname, body, options) {
        calls.push({ kind: "put", pathname, options });
        stored = body;
        return { pathname };
      },
      async get(pathname, options) {
        calls.push({ kind: "get", pathname, options });
        return { statusCode: 200, stream: Readable.from([stored]) };
      },
    };
    const state = { users: [{ id: "admin-1", ruolo: "Amministratore" }], payments: [] };
    const result = await saveExternalBackup(state, 42, { BLOB_READ_WRITE_TOKEN: "test-token" }, storage);
    assert.match(result.pathname, /^artyou\/backups\/.+\.json$/);
    assert.equal(result.revision, 42);
    assert.ok(result.bytes > 0);
    assert.equal(calls.length, 2);
    assert.equal(calls[0].options.access, "private");
    assert.equal(calls[0].options.token, "test-token");
    assert.equal(calls[1].options.access, "private");
    assert.equal(calls[1].options.token, "test-token");
    assert.equal(JSON.parse(stored).format, "artyou-encrypted-v1");
  } finally {
    if (previous === undefined) delete process.env.BACKUP_ENCRYPTION_KEY;
    else process.env.BACKUP_ENCRYPTION_KEY = previous;
  }
});

test("external backup fails closed when private blob storage is not configured", async () => {
  await assert.rejects(
    () => saveExternalBackup({ users: [] }, 1, {}, { put: async () => {}, get: async () => {} }),
    (error) => error.status === 503,
  );
});

test("external backup refuses to report success if read-back integrity fails", async () => {
  const previous = process.env.BACKUP_ENCRYPTION_KEY;
  process.env.BACKUP_ENCRYPTION_KEY = "ef".repeat(32);
  try {
    const storage = {
      async put(pathname) { return { pathname }; },
      async get() { return { statusCode: 200, stream: Readable.from(['{"format":"corrupt"}']) }; },
    };
    await assert.rejects(
      () => saveExternalBackup({ users: [] }, 1, { BLOB_READ_WRITE_TOKEN: "test-token" }, storage),
    );
  } finally {
    if (previous === undefined) delete process.env.BACKUP_ENCRYPTION_KEY;
    else process.env.BACKUP_ENCRYPTION_KEY = previous;
  }
});

test("reset verification accepts only an external backup of the exact current revision and state", async () => {
  const previous = process.env.BACKUP_ENCRYPTION_KEY;
  process.env.BACKUP_ENCRYPTION_KEY = "91".repeat(32);
  try {
    let stored;
    const storage = {
      async put(pathname, body) { stored = body; return { pathname }; },
      async get(pathname) { return { statusCode: 200, stream: Readable.from([stored]) }; },
    };
    const state = { users: [{ id: "admin-1" }], payments: [], recoveryBackup: { ignored: true } };
    const saved = await saveExternalBackup(state, 7, { BLOB_READ_WRITE_TOKEN: "test-token" }, storage);
    const verified = await verifyExternalBackup(
      saved.pathname,
      state,
      7,
      { BLOB_READ_WRITE_TOKEN: "test-token" },
      storage,
    );
    assert.equal(verified.revision, 7);
    await assert.rejects(
      () => verifyExternalBackup(saved.pathname, state, 8, { BLOB_READ_WRITE_TOKEN: "test-token" }, storage),
      (error) => error.status === 409,
    );
    await assert.rejects(
      () => verifyExternalBackup(saved.pathname, { users: [], payments: [] }, 7, { BLOB_READ_WRITE_TOKEN: "test-token" }, storage),
      (error) => error.status === 409,
    );
    await assert.rejects(
      () => verifyExternalBackup("../outside.json", state, 7, { BLOB_READ_WRITE_TOKEN: "test-token" }, storage),
      (error) => error.status === 400,
    );
  } finally {
    if (previous === undefined) delete process.env.BACKUP_ENCRYPTION_KEY;
    else process.env.BACKUP_ENCRYPTION_KEY = previous;
  }
});
