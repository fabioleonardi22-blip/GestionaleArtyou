import test from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import {
  savePrivateDatabaseBackup,
  verifyPrivateDatabaseBackup,
} from "../lib/database-backup-vault.js";
import {
  encryptDatabaseBackup,
  databaseSnapshotDigest,
} from "../lib/database-backups.js";

const passphrase = "Artyou-external-backup-test-2026";
const makeEnvelope = () => {
  const tables = [{
    name: "ag_state",
    createSql: "CREATE TABLE ag_state (id INT)",
    insertColumns: ["id"],
    columnTypes: { id: "int" },
    rowCount: 1,
    rows: [{ id: 1 }],
  }];
  return encryptDatabaseBackup({
    format: "ARTYOU_MYSQL_SNAPSHOT",
    version: 1,
    meta: {
      databaseName: "artyou_test",
      tablePrefix: "",
      revision: 3,
      createdAt: "2026-12-02T00:00:00.000Z",
      tableCount: 1,
      totalRows: 1,
      tables: [{ name: "ag_state", rowCount: 1 }],
      contentDigest: databaseSnapshotDigest(tables),
    },
    tables,
  }, passphrase);
};

test("encrypted MySQL backup is saved privately and verified by reading it back", async () => {
  const envelope = makeEnvelope();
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
  const result = await savePrivateDatabaseBackup(
    envelope,
    passphrase,
    { BLOB_READ_WRITE_TOKEN: "private-token" },
    storage,
  );
  assert.equal(result.stored, true);
  assert.match(result.pathname, /^artyou\/mysql-backups\/.+\.json$/);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].options.access, "private");
  assert.equal(calls[1].options.access, "private");
  const verified = await verifyPrivateDatabaseBackup(
    result.pathname,
    envelope,
    passphrase,
    { BLOB_READ_WRITE_TOKEN: "private-token" },
    storage,
  );
  assert.equal(verified.verified, true);
});

test("private MySQL backup vault fails closed for altered or mismatched envelopes", async () => {
  const envelope = makeEnvelope();
  const other = { ...envelope, ciphertext: envelope.ciphertext.slice(0, -4) + "AAAA" };
  const storage = {
    async get() {
      return { statusCode: 200, stream: Readable.from([JSON.stringify(envelope)]) };
    },
  };
  await assert.rejects(
    () => verifyPrivateDatabaseBackup(
      "artyou/mysql-backups/test.json",
      other,
      passphrase,
      { BLOB_READ_WRITE_TOKEN: "private-token" },
      storage,
    ),
  );
  await assert.rejects(
    () => verifyPrivateDatabaseBackup(
      "../outside.json",
      envelope,
      passphrase,
      { BLOB_READ_WRITE_TOKEN: "private-token" },
      storage,
    ),
    (error) => error.status === 400,
  );
});


test("private MySQL backup verification fails closed when Blob credentials are missing", async () => {
  await assert.rejects(
    () => verifyPrivateDatabaseBackup(
      "artyou/mysql-backups/test.json",
      makeEnvelope(),
      passphrase,
      {},
      { async get() { throw new Error("storage must not be called without a token"); } },
    ),
    (error) => error.status === 503 && /non configurato/i.test(error.message),
  );
});
