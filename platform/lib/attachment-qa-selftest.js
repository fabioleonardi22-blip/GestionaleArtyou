// Collaudo reale e limitato degli allegati sugli store Blob QA, SOLO con dati sintetici.
// Disattivato per default: parte da migrate.js soltanto con ATTACHMENT_QA_SELFTEST=CONFIRM_QA_SYNTHETIC_ONLY e ARTYOU_ENV=beta.
// Lo store origine ha un token in sola lettura: viene solo elencato (mai scritto). Tutto il resto avviene nello store QA di destinazione.
// Il report contiene solo booleani e nomi di variabili mancanti: mai token, chiavi o contenuti.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import {
  ATTACHMENT_BACKUP_FORMAT,
  encrypt,
  keyFrom,
  restoreEncryptedAttachmentsToQa,
  storeIdFromToken,
} from "./attachment-backup.js";

export const SELFTEST_CONFIRM = "CONFIRM_QA_SYNTHETIC_ONLY";
const REQUIRED = [
  "BLOB_SOURCE_READ_TOKEN",
  "BLOB_QA_READ_WRITE_TOKEN",
  "BLOB_SOURCE_STORE_ID",
  "BLOB_QA_STORE_ID",
  "BACKUP_ENCRYPTION_KEY",
];
const sha = (b) => createHash("sha256").update(b).digest("hex");
const readAll = async (r) => Buffer.concat(await Array.fromAsync(r.stream, (c) => Buffer.from(c)));

export const selftestRequested = (env = process.env) => env.ATTACHMENT_QA_SELFTEST === SELFTEST_CONFIRM;

export async function runAttachmentQaSelftest({ list, get, put, del, env = process.env }) {
  const report = { selftest: "attachments-qa", ok: false, checks: {} };
  if (!selftestRequested(env)) return { ...report, skipped: "disattivato" };
  if (env.ARTYOU_ENV !== "beta") return { ...report, refused: "ARTYOU_ENV non è beta" };
  const missing = REQUIRED.filter((n) => !env[n]);
  if (missing.length) return { ...report, refused: "variabili mancanti", missing };
  const src = env.BLOB_SOURCE_READ_TOKEN;
  const dst = env.BLOB_QA_READ_WRITE_TOKEN;
  if (src === dst || env.BLOB_SOURCE_STORE_ID === env.BLOB_QA_STORE_ID)
    return { ...report, refused: "store origine e QA non distinti" };
  const idMatches = (token, id) => {
    const fromToken = storeIdFromToken(token);
    return (
      !fromToken ||
      fromToken ===
        String(id)
          .replace(/^store_/, "")
          .toLowerCase()
    );
  };
  if (!idMatches(src, env.BLOB_SOURCE_STORE_ID) || !idMatches(dst, env.BLOB_QA_STORE_ID))
    return { ...report, refused: "ID store non coerente con il token" };
  const key = keyFrom(env);
  const secrets = [src, dst, env.BACKUP_ENCRYPTION_KEY];
  const scrub = (m) =>
    secrets.reduce((acc, s) => acc.split(s).join("[redatto]"), String(m || "")).slice(0, 200);

  // Pre-controllo: entrambi gli store devono essere vuoti, altrimenti ci si ferma senza scrivere nulla.
  const srcBefore = await list({ limit: 1, token: src });
  report.checks.sourceListedReadOnly = Array.isArray(srcBefore.blobs);
  report.checks.sourceEmptyBefore = srcBefore.blobs.length === 0;
  const dstBefore = await list({ limit: 1, token: dst });
  report.checks.destinationEmptyBefore = dstBefore.blobs.length === 0;
  if (!report.checks.sourceEmptyBefore || !report.checks.destinationEmptyBefore)
    return { ...report, refused: "uno degli store non è vuoto: nessuna scrittura eseguita" };

  const created = [];
  try {
    const original = Buffer.concat([Buffer.from("SYNTHETIC-QA-"), randomBytes(4096)]);
    const sourcePath = "artyou/documents/" + randomUUID() + ".pdf";
    const sha256 = sha(original);
    const destinationPath = "artyou/attachment-backups/" + sha256 + ".json.enc";
    const putOpts = {
      access: "private",
      token: dst,
      addRandomSuffix: false,
      contentType: "application/octet-stream",
      cacheControlMaxAge: 0,
    };
    const objectEnvelope = Buffer.from(JSON.stringify(encrypt(original, key, sourcePath)), "utf8");
    created.push(destinationPath);
    await put(destinationPath, objectEnvelope, putOpts);
    const manifest = {
      format: ATTACHMENT_BACKUP_FORMAT,
      createdAt: new Date().toISOString(),
      files: [{ sourcePath, destinationPath, size: original.length, sha256 }],
    };
    const manifestBytes = Buffer.from(JSON.stringify(manifest), "utf8");
    const manifestPath = "artyou/attachment-backups/manifests/" + sha(manifestBytes) + ".json.enc";
    created.push(manifestPath);
    await put(
      manifestPath,
      Buffer.from(JSON.stringify(encrypt(manifestBytes, key, ATTACHMENT_BACKUP_FORMAT)), "utf8"),
      putOpts,
    );
    report.checks.encryptedUploaded = true;

    // Download grezzo: l'oggetto cifrato non deve contenere il payload in chiaro.
    const raw = await readAll(await get(destinationPath, { access: "private", token: dst }));
    report.checks.encryptedAtRest = !raw.includes(Buffer.from("SYNTHETIC-QA-"));

    // Codice reale di restore: scarica manifest, decifra, verifica hash e dimensione, riscrive nel solo store QA.
    created.push(sourcePath);
    const restored = await restoreEncryptedAttachmentsToQa({
      get,
      put,
      destinationToken: dst,
      manifestPath,
      env: { ...env, ATTACHMENT_RESTORE_CONFIRM: "RESTORE_DOCUMENTS_TO_QA_STORE" },
    });
    report.checks.restoreVerified = restored.restored === 1;
    const back = await readAll(await get(sourcePath, { access: "private", token: dst }));
    report.checks.byteForByte = back.equals(original) && sha(back) === sha256;
  } catch (error) {
    report.error = scrub(error?.message);
  } finally {
    try {
      await del(created, { token: dst });
    } catch (error) {
      report.cleanupError = scrub(error?.message);
    }
    try {
      const dstAfter = await list({ limit: 10, token: dst });
      const srcAfter = await list({ limit: 10, token: src });
      report.checks.destinationEmptyAfter = dstAfter.blobs.length === 0;
      report.checks.sourceEmptyAfter = srcAfter.blobs.length === 0;
      report.leftoverDestination = dstAfter.blobs.length;
    } catch (error) {
      report.cleanupError = scrub(error?.message);
    }
  }
  report.ok =
    !report.error &&
    !report.cleanupError &&
    [
      "sourceListedReadOnly",
      "sourceEmptyBefore",
      "destinationEmptyBefore",
      "encryptedUploaded",
      "encryptedAtRest",
      "restoreVerified",
      "byteForByte",
      "destinationEmptyAfter",
      "sourceEmptyAfter",
    ].every((k) => report.checks[k] === true);
  return report;
}
