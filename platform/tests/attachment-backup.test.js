import { test } from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { createHash } from "node:crypto";
import { createEncryptedAttachmentBackup, restoreEncryptedAttachmentsToQa } from "../lib/attachment-backup.js";

const env = { ARTYOU_ENV: "beta", ATTACHMENT_BACKUP_CONFIRM: "COPY_DOCUMENTS_TO_QA_STORE", ATTACHMENT_RESTORE_CONFIRM: "RESTORE_DOCUMENTS_TO_QA_STORE", BACKUP_ENCRYPTION_KEY: "ab".repeat(32) };
const sourcePath = "artyou/documents/123e4567-e89b-12d3-a456-426614174000.pdf";
const bytes = Buffer.from("%PDF-1.7 Artyou QA fixture");
const sha256 = createHash("sha256").update(bytes).digest("hex");

test("attachment backup encrypts files, writes manifest and restores only after hash/size checks", async () => {
  const source = new Map([[sourcePath, bytes]]);
  const archive = new Map();
  const restored = new Map();
  const list = async ({ prefix }) => ({ blobs: [...source].filter(([path]) => path.startsWith(prefix)).map(([pathname, data]) => ({ pathname, size: data.length })), hasMore: false });
  const get = async (path, options) => {
    assert.equal(options.access, "private");
    const data = source.get(path) ?? archive.get(path);
    if (!data) return null;
    return { statusCode: 200, stream: Readable.from(data) };
  };
  const put = async (path, body, options) => {
    assert.equal(options.access, "private");
    const data = Buffer.isBuffer(body) ? body : await (async () => { const chunks=[]; for await (const c of body) chunks.push(Buffer.from(c)); return Buffer.concat(chunks); })();
    (path.startsWith("artyou/attachment-backups/") ? archive : restored).set(path, data);
    return { pathname: path };
  };
  const result = await createEncryptedAttachmentBackup({ list, get, put, sourceToken: "source-private-token", destinationToken: "qa-private-token", sourceStoreId: "store-source", destinationStoreId: "store-qa", env });
  assert.equal(result.files, 1);
  assert.equal(archive.has(result.manifestPath), true);
  assert.equal(archive.has("artyou/attachment-backups/" + sha256 + ".json.enc"), true);
  const restoredResult = await restoreEncryptedAttachmentsToQa({ get: async (path, options) => {
    assert.equal(options.token, "qa-private-token");
    const data = archive.get(path);
    return data ? { statusCode: 200, stream: Readable.from(data) } : null;
  }, put, destinationToken: "qa-private-token", manifestPath: result.manifestPath, env });
  assert.equal(restoredResult.restored, 1);
  assert.deepEqual(restored.get(sourcePath), bytes);
});

test("attachment backup refuses shared tokens and non-QA mode", async () => {
  await assert.rejects(() => createEncryptedAttachmentBackup({ list: async()=>({blobs:[]}), get: async()=>null, put: async()=>{}, sourceToken:"same", destinationToken:"same", sourceStoreId:"store-a", destinationStoreId:"store-b", env }), /token distinti/);
  await assert.rejects(() => createEncryptedAttachmentBackup({ list: async()=>({blobs:[]}), get: async()=>null, put: async()=>{}, sourceToken:"a", destinationToken:"b", sourceStoreId:"store-a", destinationStoreId:"store-b", env:{...env, ARTYOU_ENV:"production"} }), /QA/);
});

test("attachment backup accepts numeric hexadecimal key bytes and requires distinct store IDs", async () => {
  const numericKeyEnv = { ...env, BACKUP_ENCRYPTION_KEY: "12".repeat(32) };
  const noFiles = async () => ({ blobs: [], hasMore: false });
  const result = await createEncryptedAttachmentBackup({
    list: noFiles, get: async () => null, put: async () => {},
    sourceToken: "source-token", destinationToken: "destination-token",
    sourceStoreId: "store-source", destinationStoreId: "store-qa", env: numericKeyEnv,
  });
  assert.equal(result.files, 0);
  await assert.rejects(() => createEncryptedAttachmentBackup({
    list: noFiles, get: async () => null, put: async () => {},
    sourceToken: "source-token", destinationToken: "destination-token",
    sourceStoreId: "same-store", destinationStoreId: "same-store", env,
  }), /ID verificati e distinti/);
  await assert.rejects(() => createEncryptedAttachmentBackup({
    list: noFiles, get: async () => null, put: async () => {},
    sourceToken: "source-token", destinationToken: "destination-token",
    sourceStoreId: "store-source", destinationStoreId: "", env,
  }), /ID verificati e distinti/);
});
