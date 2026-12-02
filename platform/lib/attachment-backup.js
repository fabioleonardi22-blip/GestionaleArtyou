import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { Readable } from "node:stream";

export const ATTACHMENT_BACKUP_FORMAT = "artyou-attachments-v1";
const PREFIX = "artyou/documents/";
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_MANIFEST_BYTES = 16 * 1024 * 1024;

export function keyFrom(env) {
  if (!/^[a-f\d]{64}$/i.test(env.BACKUP_ENCRYPTION_KEY || "")) {
    throw new Error("BACKUP_ENCRYPTION_KEY deve contenere 64 caratteri esadecimali");
  }
  return Buffer.from(env.BACKUP_ENCRYPTION_KEY, "hex");
}

export function encrypt(bytes, key, aad) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(aad));
  const data = Buffer.concat([cipher.update(bytes), cipher.final()]);
  return {
    algorithm: "aes-256-gcm",
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    data: data.toString("base64"),
  };
}

function decrypt(envelope, key, aad) {
  if (envelope?.algorithm !== "aes-256-gcm" || typeof envelope.data !== "string")
    throw new Error("Oggetto cifrato non valido");
  const iv = Buffer.from(envelope.iv || "", "base64");
  const tag = Buffer.from(envelope.tag || "", "base64");
  if (iv.length !== 12 || tag.length !== 16 || envelope.data.length > 8 * 1024 * 1024)
    throw new Error("Busta cifrata non valida");
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(Buffer.from(envelope.data, "base64")), decipher.final()]);
}

async function streamBuffer(stream, maxBytes) {
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    const bytes = Buffer.from(chunk);
    size += bytes.length;
    if (size > maxBytes) throw new Error("Allegato oltre il limite consentito");
    chunks.push(bytes);
  }
  return Buffer.concat(chunks, size);
}

function safeDocumentPath(pathname) {
  return typeof pathname === "string" && /^artyou\/documents\/[a-f0-9-]{36}\.(?:pdf|png|jpg)$/.test(pathname);
}

// Vercel Blob read-write tokens have the form vercel_blob_rw_<storeId>_<secret>: the declared ID must match.
export function storeIdFromToken(token) {
  const match = /^vercel_blob_(?:rw|r)_([A-Za-z0-9]+)_/.exec(token || "");
  return match ? match[1].toLowerCase() : null;
}
function assertVerifiedStoreId(token, declared) {
  const fromToken = storeIdFromToken(token);
  if (
    fromToken &&
    fromToken !==
      String(declared)
        .replace(/^store_/, "")
        .toLowerCase()
  ) {
    throw new Error("ID verificati e distinti: l'ID dichiarato non corrisponde al token");
  }
}

export async function createEncryptedAttachmentBackup({
  list,
  get,
  put,
  sourceToken,
  destinationToken,
  sourceStoreId,
  destinationStoreId,
  env = process.env,
}) {
  if (!sourceToken || !destinationToken || sourceToken === destinationToken) {
    throw new Error("Servono token distinti per archivio origine e archivio QA");
  }
  if (!sourceStoreId || !destinationStoreId || sourceStoreId === destinationStoreId) {
    throw new Error("Servono ID verificati e distinti per gli store Blob origine e QA");
  }
  assertVerifiedStoreId(sourceToken, sourceStoreId);
  assertVerifiedStoreId(destinationToken, destinationStoreId);
  if (env.ARTYOU_ENV !== "beta" || env.ATTACHMENT_BACKUP_CONFIRM !== "COPY_DOCUMENTS_TO_QA_STORE") {
    throw new Error("Copia allegati consentita soltanto da procedura QA confermata esplicitamente");
  }
  const key = keyFrom(env);
  const manifest = { format: ATTACHMENT_BACKUP_FORMAT, createdAt: new Date().toISOString(), files: [] };
  let cursor;
  do {
    const page = await list({ prefix: PREFIX, limit: 1000, cursor, token: sourceToken });
    for (const blob of page.blobs || []) {
      if (!safeDocumentPath(blob.pathname))
        throw new Error("Percorso documento non riconosciuto: backup interrotto");
      const result = await get(blob.pathname, { access: "private", token: sourceToken });
      if (!result || result.statusCode !== 200 || !result.stream)
        throw new Error("Documento sorgente non leggibile: " + blob.pathname);
      const bytes = await streamBuffer(result.stream, MAX_FILE_BYTES);
      if (Number(blob.size) !== bytes.length)
        throw new Error("Dimensione documento non coerente: " + blob.pathname);
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      const encrypted = Buffer.from(JSON.stringify(encrypt(bytes, key, blob.pathname)), "utf8");
      const destinationPath = "artyou/attachment-backups/" + sha256 + ".json.enc";
      await put(destinationPath, encrypted, {
        access: "private",
        token: destinationToken,
        addRandomSuffix: false,
        contentType: "application/octet-stream",
        cacheControlMaxAge: 0,
      });
      manifest.files.push({ sourcePath: blob.pathname, destinationPath, size: bytes.length, sha256 });
      if (Buffer.byteLength(JSON.stringify(manifest)) > MAX_MANIFEST_BYTES)
        throw new Error("Manifest allegati oltre il limite consentito");
    }
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);

  const manifestBytes = Buffer.from(JSON.stringify(manifest), "utf8");
  const manifestEnvelope = Buffer.from(
    JSON.stringify(encrypt(manifestBytes, key, ATTACHMENT_BACKUP_FORMAT)),
    "utf8",
  );
  const manifestPath =
    "artyou/attachment-backups/manifests/" +
    createHash("sha256").update(manifestBytes).digest("hex") +
    ".json.enc";
  await put(manifestPath, manifestEnvelope, {
    access: "private",
    token: destinationToken,
    addRandomSuffix: false,
    contentType: "application/octet-stream",
    cacheControlMaxAge: 0,
  });
  return {
    manifestPath,
    files: manifest.files.length,
    totalBytes: manifest.files.reduce((sum, file) => sum + file.size, 0),
  };
}

export async function restoreEncryptedAttachmentsToQa({
  get,
  put,
  destinationToken,
  manifestPath,
  env = process.env,
}) {
  if (
    !destinationToken ||
    env.ARTYOU_ENV !== "beta" ||
    env.ATTACHMENT_RESTORE_CONFIRM !== "RESTORE_DOCUMENTS_TO_QA_STORE"
  ) {
    throw new Error("Ripristino allegati consentito soltanto su store QA con conferma esplicita");
  }
  if (
    typeof manifestPath !== "string" ||
    !/^artyou\/attachment-backups\/manifests\/[a-f0-9]{64}\.json\.enc$/.test(manifestPath)
  ) {
    throw new Error("Percorso manifest QA non valido");
  }
  const key = keyFrom(env);
  const manifestBlob = await get(manifestPath, { access: "private", token: destinationToken });
  if (!manifestBlob || manifestBlob.statusCode !== 200 || !manifestBlob.stream)
    throw new Error("Manifest allegati QA non leggibile");
  const encryptedManifest = JSON.parse(
    (await streamBuffer(manifestBlob.stream, MAX_MANIFEST_BYTES)).toString("utf8"),
  );
  const manifest = JSON.parse(decrypt(encryptedManifest, key, ATTACHMENT_BACKUP_FORMAT).toString("utf8"));
  if (manifest?.format !== ATTACHMENT_BACKUP_FORMAT || !Array.isArray(manifest.files))
    throw new Error("Manifest allegati non valido");
  let restored = 0;
  const seenPaths = new Set();
  for (const item of manifest.files) {
    if (
      !safeDocumentPath(item.sourcePath) ||
      !/^artyou\/attachment-backups\/[a-f0-9]{64}\.json\.enc$/.test(item.destinationPath) ||
      item.destinationPath !== "artyou/attachment-backups/" + item.sha256 + ".json.enc" ||
      !Number.isInteger(item.size) ||
      item.size < 0 ||
      item.size > MAX_FILE_BYTES ||
      !/^[a-f0-9]{64}$/.test(item.sha256 || "") ||
      seenPaths.has(item.sourcePath)
    )
      throw new Error("Voce manifest non valida");
    seenPaths.add(item.sourcePath);
    const blob = await get(item.destinationPath, { access: "private", token: destinationToken });
    if (!blob || blob.statusCode !== 200 || !blob.stream)
      throw new Error("Allegato QA mancante: " + item.destinationPath);
    const envelope = JSON.parse((await streamBuffer(blob.stream, 8 * 1024 * 1024)).toString("utf8"));
    const bytes = decrypt(envelope, key, item.sourcePath);
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    if (bytes.length !== Number(item.size) || sha256 !== item.sha256)
      throw new Error("Hash o dimensione allegato non corrispondente");
    await put(item.sourcePath, Readable.from(bytes), {
      access: "private",
      token: destinationToken,
      addRandomSuffix: false,
      contentType: item.sourcePath.endsWith(".pdf")
        ? "application/pdf"
        : item.sourcePath.endsWith(".png")
          ? "image/png"
          : "image/jpeg",
      cacheControlMaxAge: 0,
    });
    restored++;
  }
  return { restored, totalBytes: manifest.files.reduce((sum, item) => sum + Number(item.size), 0) };
}
