import { test } from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { runAttachmentQaSelftest, SELFTEST_CONFIRM } from "../lib/attachment-qa-selftest.js";

function backend(initial = {}) {
  const stores = {
    SRC: new Map(Object.entries(initial.src || {})),
    DST: new Map(Object.entries(initial.dst || {})),
  };
  const writes = [];
  return {
    stores,
    writes,
    list: async ({ token, limit }) => ({
      blobs: [...stores[token].keys()].slice(0, limit).map((pathname) => ({ pathname })),
    }),
    get: async (p, { token }) =>
      stores[token].has(p)
        ? { statusCode: 200, stream: Readable.from(stores[token].get(p)) }
        : { statusCode: 404 },
    put: async (p, body, { token }) => {
      writes.push(token);
      const chunks = [];
      for await (const c of Buffer.isBuffer(body) ? [body] : body) chunks.push(Buffer.from(c));
      stores[token].set(p, Buffer.concat(chunks));
    },
    del: async (paths, { token }) => {
      for (const p of [].concat(paths)) stores[token].delete(p);
    },
  };
}
const env = {
  ARTYOU_ENV: "beta",
  ATTACHMENT_QA_SELFTEST: SELFTEST_CONFIRM,
  BLOB_SOURCE_READ_TOKEN: "SRC",
  BLOB_QA_READ_WRITE_TOKEN: "DST",
  BLOB_SOURCE_STORE_ID: "a",
  BLOB_QA_STORE_ID: "b",
  BACKUP_ENCRYPTION_KEY: "ab".repeat(32),
};

test("selftest verifies upload, decrypt, byte comparison and leaves both stores empty", async () => {
  const b = backend();
  const r = await runAttachmentQaSelftest({ ...b, env });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(b.stores.DST.size, 0);
  assert.equal(b.stores.SRC.size, 0);
  assert.ok(!b.writes.includes("SRC"), "mai scrivere nello store origine");
  assert.ok(!JSON.stringify(r).includes("ab".repeat(32)));
});
test("selftest is off by default and refuses outside beta", async () => {
  const b = backend();
  assert.ok(
    (await runAttachmentQaSelftest({ ...b, env: { ...env, ATTACHMENT_QA_SELFTEST: "true" } })).skipped,
  );
  assert.ok((await runAttachmentQaSelftest({ ...b, env: { ...env, ARTYOU_ENV: "production" } })).refused);
  assert.equal(b.writes.length, 0);
});
test("selftest reports only names of missing variables", async () => {
  const r = await runAttachmentQaSelftest({ ...backend(), env: { ...env, BLOB_QA_STORE_ID: "" } });
  assert.deepEqual(r.missing, ["BLOB_QA_STORE_ID"]);
});
test("selftest stops without writing when a store is not empty", async () => {
  for (const initial of [
    { src: { "artyou/documents/x.pdf": Buffer.from("x") } },
    { dst: { y: Buffer.from("y") } },
  ]) {
    const b = backend(initial);
    const r = await runAttachmentQaSelftest({ ...b, env });
    assert.equal(r.ok, false);
    assert.match(r.refused, /non è vuoto/);
    assert.equal(b.writes.length, 0);
    assert.equal([...b.stores.SRC.keys(), ...b.stores.DST.keys()].length, 1);
  }
});
