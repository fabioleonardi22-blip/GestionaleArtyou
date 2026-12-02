// Collaudo reale e limitato degli allegati sugli store Blob QA, SOLO con dati sintetici.
// Disattivato per default: parte da migrate.js soltanto con ATTACHMENT_QA_SELFTEST=CONFIRM_QA_SYNTHETIC_ONLY e ARTYOU_ENV=beta.
// Lo store origine ha un token in sola lettura: viene solo elencato (mai scritto). Tutto il resto avviene nello store QA di destinazione.
// Il report contiene solo booleani, la fase, nomi di variabili e un errore redatto (tipo, code, messaggio sanitizzato): mai token, chiavi, stack o contenuti.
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

// Redige valori env sensibili, token Blob, URL con credenziali e stringhe lunghe esadecimali/token-like.
export function redact(value, env = process.env) {
  let text = String(value ?? "");
  for (const name of REQUIRED) {
    const secret = env[name];
    if (secret && String(secret).length >= 6 && !name.endsWith("_STORE_ID"))
      text = text.split(String(secret)).join("[redatto]");
  }
  return text
    .replace(/[a-z][a-z0-9+.-]*:\/\/[^\s/@]+@[^\s]*/gi, "[url-redatto]")
    .replace(/vercel_blob_[A-Za-z0-9_-]+/g, "[token-redatto]")
    .replace(/\b[a-f0-9]{64}\b/gi, "[hex-redatto]")
    .replace(/[A-Za-z0-9_-]{32,}/g, "[stringa-redatta]")
    .replace(/\s+/g, " ")
    .slice(0, 200);
}
export function describeError(error, env = process.env) {
  return {
    type: redact(error?.name || typeof error, env).slice(0, 60),
    code: error?.code === undefined ? undefined : redact(error.code, env).slice(0, 60),
    message: redact(error?.message, env),
  };
}

export async function runAttachmentQaSelftest({ list, get, put, del, env = process.env }) {
  const report = { selftest: "attachments-qa", ok: false, phase: "config", checks: {} };
  try {
    return await execute({ list, get, put, del, env }, report);
  } catch (error) {
    // Ultima rete di sicurezza: non propaga mai eccezioni e non include stack.
    report.ok = false;
    report.error = { phase: report.phase, ...describeError(error, env) };
    return report;
  }
}

async function execute({ list, get, put: rawPut, del: rawDel, env }, report) {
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
  // Difesa in profondità: il token origine può essere read-write, quindi put/del lo rifiutano a runtime.
  const put = (path, body, options = {}) => {
    if (options.token !== dst)
      throw new Error("Scrittura rifiutata: ammessa solo sullo store QA di destinazione");
    return rawPut(path, body, options);
  };
  const del = (paths, options = {}) => {
    if (options.token !== dst)
      throw new Error("Cancellazione rifiutata: ammessa solo sullo store QA di destinazione");
    return rawDel(paths, options);
  };
  if (!/^[a-f\d]{64}$/i.test(env.BACKUP_ENCRYPTION_KEY))
    return {
      ...report,
      refused: "BACKUP_ENCRYPTION_KEY: formato non valido (attesi 64 caratteri esadecimali)",
    };
  const key = keyFrom(env);

  // Pre-controllo con listing reale: se uno store è non vuoto, o non è leggibile, nessuna scrittura.
  report.phase = "source-listing";
  const srcBefore = await list({ limit: 1, token: src });
  report.checks.sourceListedReadOnly = Array.isArray(srcBefore?.blobs);
  report.checks.sourceEmptyBefore = report.checks.sourceListedReadOnly && srcBefore.blobs.length === 0;
  report.phase = "destination-listing";
  const dstBefore = await list({ limit: 1, token: dst });
  report.checks.destinationListed = Array.isArray(dstBefore?.blobs);
  report.checks.destinationEmptyBefore = report.checks.destinationListed && dstBefore.blobs.length === 0;
  if (!report.checks.sourceEmptyBefore || !report.checks.destinationEmptyBefore)
    return {
      ...report,
      refused: "uno degli store non è vuoto o non è leggibile: nessuna scrittura eseguita",
    };

  const created = [];
  try {
    report.phase = "upload";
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

    report.phase = "download";
    const raw = await readAll(await get(destinationPath, { access: "private", token: dst }));
    report.checks.encryptedAtRest = !raw.includes(Buffer.from("SYNTHETIC-QA-"));

    report.phase = "restore";
    created.push(sourcePath);
    const restored = await restoreEncryptedAttachmentsToQa({
      get,
      put,
      destinationToken: dst,
      manifestPath,
      env: { ...env, ATTACHMENT_RESTORE_CONFIRM: "RESTORE_DOCUMENTS_TO_QA_STORE" },
    });
    report.checks.restoreVerified = restored.restored === 1;
    report.phase = "compare";
    const back = await readAll(await get(sourcePath, { access: "private", token: dst }));
    report.checks.byteForByte = back.equals(original) && sha(back) === sha256;
  } catch (error) {
    report.error = { phase: report.phase, ...describeError(error, env) };
  } finally {
    report.phase = "cleanup";
    try {
      await del(created, { token: dst });
    } catch (error) {
      report.cleanupError = { phase: "cleanup-delete", ...describeError(error, env) };
    }
    try {
      const dstAfter = await list({ limit: 10, token: dst });
      const srcAfter = await list({ limit: 10, token: src });
      report.checks.destinationEmptyAfter = dstAfter.blobs.length === 0;
      report.checks.sourceEmptyAfter = srcAfter.blobs.length === 0;
      report.leftoverDestination = dstAfter.blobs.length;
    } catch (error) {
      report.cleanupError ??= { phase: "cleanup-listing", ...describeError(error, env) };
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
