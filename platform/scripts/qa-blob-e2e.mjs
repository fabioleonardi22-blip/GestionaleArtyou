// Collaudo end-to-end backup/restore allegati con dati SOLO sintetici.
// --memory : backend Blob in memoria (nessuna rete, nessun segreto).
// default  : due store Blob QA reali (BLOB_QA_SOURCE_RW_TOKEN / BLOB_QA_RW_TOKEN, ID relativi).
// Tutti gli oggetti creati vengono eliminati nel blocco finally.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { createEncryptedAttachmentBackup, restoreEncryptedAttachmentsToQa } from "../lib/attachment-backup.js";

const memory = process.argv.includes("--memory");
function memoryBackend(stores) {
  const store = (token) => stores[token];
  return {
    list: async ({ prefix, token }) => ({
      blobs: [...store(token)].filter(([k]) => k.startsWith(prefix)).map(([pathname, b]) => ({ pathname, size: b.length })),
      hasMore: false,
    }),
    get: async (path, { token }) => {
      const b = store(token).get(path);
      return b ? { statusCode: 200, stream: Readable.from(b) } : { statusCode: 404 };
    },
    put: async (path, body, { token }) => {
      const chunks = [];
      for await (const c of Buffer.isBuffer(body) ? [body] : body) chunks.push(Buffer.from(c));
      store(token).set(path, Buffer.concat(chunks));
      return { pathname: path };
    },
    del: async (paths, { token }) => {
      for (const p of [].concat(paths)) store(token).delete(p);
    },
  };
}
const readAll = async (r) => Buffer.concat(await Array.fromAsync(r.stream, (c) => Buffer.from(c)));

let api, srcToken, dstToken, srcId, dstId;
if (memory) {
  api = memoryBackend({ "mem-src": new Map(), "mem-qa": new Map() });
  [srcToken, dstToken, srcId, dstId] = ["mem-src", "mem-qa", "mem-src", "mem-qa"];
} else {
  for (const n of ["BLOB_QA_SOURCE_RW_TOKEN", "BLOB_QA_RW_TOKEN", "BLOB_QA_SOURCE_STORE_ID", "BLOB_QA_STORE_ID"])
    if (!process.env[n]) throw new Error("Variabile richiesta assente: " + n);
  const blob = await import("@vercel/blob");
  api = { list: blob.list, get: blob.get, put: blob.put, del: blob.del };
  srcToken = process.env.BLOB_QA_SOURCE_RW_TOKEN;
  dstToken = process.env.BLOB_QA_RW_TOKEN;
  srcId = process.env.BLOB_QA_SOURCE_STORE_ID;
  dstId = process.env.BLOB_QA_STORE_ID;
}
if (!/^[a-f\d]{64}$/i.test(process.env.BACKUP_ENCRYPTION_KEY || "")) {
  if (!memory) throw new Error("Variabile richiesta assente: BACKUP_ENCRYPTION_KEY");
  process.env.BACKUP_ENCRYPTION_KEY = randomBytes(32).toString("hex"); // chiave effimera sintetica
}
const env = {
  ...process.env,
  ARTYOU_ENV: "beta",
  ATTACHMENT_BACKUP_CONFIRM: "COPY_DOCUMENTS_TO_QA_STORE",
  ATTACHMENT_RESTORE_CONFIRM: "RESTORE_DOCUMENTS_TO_QA_STORE",
};
const sha = (b) => createHash("sha256").update(b).digest("hex");

// Prima di scrivere: entrambi gli store devono essere vuoti sotto artyou/, altrimenti il backup copierebbe dati non sintetici.
for (const [name, token] of [["origine", srcToken], ["QA", dstToken]]) {
  const page = await api.list({ prefix: "artyou/", limit: 1, token });
  if (page.blobs.length) throw new Error(`Store ${name} non vuoto sotto artyou/: collaudo interrotto senza toccare nulla`);
}

const created = { src: [], dst: [] };
const report = { mode: memory ? "memory" : "blob-qa", files: 0, checks: {} };
let failure;
try {
  const synthetic = [];
  for (const ext of ["pdf", "png", "jpg"]) {
    const path = `artyou/documents/${randomUUID()}.${ext}`;
    const bytes = Buffer.concat([Buffer.from("SYNTHETIC-QA-" + ext + "-"), randomBytes(2048 + Math.floor(Math.random() * 4096))]);
    synthetic.push({ path, bytes, sha: sha(bytes) });
    created.src.push(path);
    await api.put(path, bytes, { access: "private", token: srcToken, addRandomSuffix: false, contentType: "application/octet-stream" });
  }
  report.files = synthetic.length;

  const backup = await createEncryptedAttachmentBackup({
    ...api, sourceToken: srcToken, destinationToken: dstToken, sourceStoreId: srcId, destinationStoreId: dstId, env,
  });
  const after = (await api.list({ prefix: "artyou/", limit: 1000, token: dstToken })).blobs.map((b) => b.pathname);
  created.dst.push(...after);
  report.checks.backupObjects = after.length === synthetic.length + 1;
  report.checks.manifestCreated = after.includes(backup.manifestPath);

  let plaintextLeak = false;
  for (const p of after) {
    const buf = await readAll(await api.get(p, { access: "private", token: dstToken }));
    if (buf.includes(Buffer.from("SYNTHETIC-QA-"))) plaintextLeak = true;
  }
  report.checks.encryptedAtRest = !plaintextLeak;

  // Manifest/hash: il restore rilegge, decifra e confronta SHA-256 e dimensione.
  const restore = await restoreEncryptedAttachmentsToQa({
    get: api.get, put: api.put, destinationToken: dstToken, manifestPath: backup.manifestPath, env,
  });
  report.checks.restoredCount = restore.restored === synthetic.length;
  for (const f of synthetic) created.dst.push(f.path);

  let identical = true;
  for (const f of synthetic) {
    const got = await readAll(await api.get(f.path, { access: "private", token: dstToken }));
    if (!got.equals(f.bytes) || sha(got) !== f.sha) identical = false;
  }
  report.checks.byteForByte = identical;

  let rejected = false;
  try {
    await restoreEncryptedAttachmentsToQa({
      get: api.get, put: api.put, destinationToken: dstToken, manifestPath: backup.manifestPath,
      env: { ...env, BACKUP_ENCRYPTION_KEY: randomBytes(32).toString("hex") },
    });
  } catch {
    rejected = true;
  }
  report.checks.wrongKeyRejected = rejected;
} catch (e) {
  failure = e;
} finally {
  const clean = async (paths, token) => {
    for (const p of [...new Set(paths)]) {
      try { await api.del(p, { token }); } catch (e) { report.cleanupError = String(e.message); }
    }
  };
  await clean(created.src, srcToken);
  await clean(created.dst, dstToken);
  const left = [];
  for (const token of [srcToken, dstToken]) left.push(...(await api.list({ prefix: "artyou/", limit: 1000, token })).blobs);
  report.checks.cleanupComplete = left.length === 0;
}
console.log(JSON.stringify(report, null, 2));
if (failure) { console.error("Errore:", failure.message); process.exit(1); }
if (Object.values(report.checks).some((v) => v !== true)) process.exit(1);
