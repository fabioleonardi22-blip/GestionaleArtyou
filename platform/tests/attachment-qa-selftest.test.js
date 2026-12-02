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

import { redact, describeError } from "../lib/attachment-qa-selftest.js";
test("redact removes tokens, env secrets, credentialed URLs and 64-hex strings", () => {
  const hex = "cd".repeat(32);
  const text = redact(
    `bad vercel_blob_rw_abc123_SECRETxyz and ${env.BLOB_SOURCE_READ_TOKEN}secretvalue mysql://u:p@host/db key ${hex} ${"Z".repeat(40)}`,
    { ...env, BLOB_SOURCE_READ_TOKEN: "SRC-secret-token" },
  );
  for (const leaked of ["vercel_blob_rw", "SECRETxyz", "u:p@", hex, "Z".repeat(40), "SRC-secret-token"])
    assert.ok(!text.includes(leaked), leaked);
  const d = describeError(
    Object.assign(new TypeError("boom " + hex), { code: "E_X", stack: "STACKTRACE" }),
    env,
  );
  assert.deepEqual(Object.keys(d).sort(), ["code", "message", "type"]);
  assert.ok(!JSON.stringify(d).includes("STACKTRACE") && !JSON.stringify(d).includes(hex));
});
test("selftest reports the failing phase with redacted error and never throws", async () => {
  const b = backend();
  const failingList = async () => {
    throw Object.assign(new Error("denied for vercel_blob_rw_x_y"), { code: "FORBIDDEN" });
  };
  const r = await runAttachmentQaSelftest({ ...b, list: failingList, env });
  assert.equal(r.ok, false);
  assert.equal(r.error.phase, "source-listing");
  assert.equal(r.error.code, "FORBIDDEN");
  assert.ok(!JSON.stringify(r).includes("vercel_blob_rw"));
  assert.equal(b.writes.length, 0);
});
test("selftest names a malformed key variable without printing it", async () => {
  const b = backend();
  const r = await runAttachmentQaSelftest({ ...b, env: { ...env, BACKUP_ENCRYPTION_KEY: "not-hex-value" } });
  assert.match(r.refused, /^BACKUP_ENCRYPTION_KEY: formato non valido/);
  assert.ok(!JSON.stringify(r).includes("not-hex-value"));
  assert.equal(b.writes.length, 0);
});
test("selftest cleans up and reports upload-phase errors", async () => {
  const b = backend();
  let n = 0;
  const flakyPut = async (...a) => {
    if (++n === 2) throw new Error("put failed");
    return b.put(...a);
  };
  const r = await runAttachmentQaSelftest({ ...b, put: flakyPut, env });
  assert.equal(r.ok, false);
  assert.equal(r.error.phase, "upload");
  assert.equal(b.stores.DST.size, 0);
  assert.equal(r.checks.destinationEmptyAfter, true);
});

test("selftest never writes or deletes with the source token, even if it is read-write", async () => {
  const b = backend();
  const calls = [];
  const spyPut = async (p, body, o) => {
    calls.push(["put", o.token]);
    return b.put(p, body, o);
  };
  const spyDel = async (p, o) => {
    calls.push(["del", o.token]);
    return b.del(p, o);
  };
  const r = await runAttachmentQaSelftest({ ...b, put: spyPut, del: spyDel, env });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok(calls.length > 0 && calls.every(([, token]) => token === "DST"));
});
