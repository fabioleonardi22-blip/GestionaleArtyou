import { put, get, del } from "@vercel/blob";
import { randomUUID } from "node:crypto";
import { HttpError } from "./access.js";
import { documentContext } from "../public/actions.js";
export function decodeDocument(input) {
  if (
    typeof input.base64 !== "string" ||
    input.base64.length > 7 * 1024 * 1024 ||
    !input.base64.length ||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(input.base64)
  )
    throw new HttpError(400, "File non valido o oltre 5 MB");
  const bytes = Buffer.from(input.base64, "base64");
  if (bytes.length > 5 * 1024 * 1024) throw new HttpError(413, "File oltre 5 MB");
  const mime =
    bytes.subarray(0, 5).toString() === "%PDF-"
      ? "application/pdf"
      : bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
        ? "image/png"
        : bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
          ? "image/jpeg"
          : null;
  if (!mime || input.mime !== mime) throw new HttpError(400, "Carica soltanto PDF, PNG o JPEG riconoscibili");
  return {
    bytes,
    mime,
    extension: mime === "application/pdf" ? "pdf" : mime === "image/png" ? "png" : "jpg",
  };
}
function blobOptions() {
  if (!process.env.BLOB_READ_WRITE_TOKEN)
    throw new HttpError(503, "Archivio documenti privato non configurato");
  return { token: process.env.BLOB_READ_WRITE_TOKEN };
}
export async function uploadDocument(state, actor, input) {
  const { owner, requirement } = documentContext(state, actor, input),
    { bytes, mime, extension } = decodeDocument(input),
    options = blobOptions();
  const id = randomUUID(),
    pathname = "artyou/documents/" + id + "." + extension;
  const blob = await put(pathname, bytes, {
    ...options,
    access: "private",
    addRandomSuffix: false,
    contentType: mime,
  });
  const row = {
    id,
    utente: owner,
    requisito: requirement.id,
    nome: String(input.nome || "documento." + extension)
      .replace(/[\r\n\x00-\x1f/\\]/g, "")
      .slice(0, 180),
    mime,
    dimensione: bytes.length,
    blobPath: blob.pathname,
    stato: "In verifica",
    creazione: new Date().toISOString(),
  };
  state.documents ??= [];
  state.documents.push(row);
  state.audit ??= [];
  state.audit.push({
    data: new Date().toISOString(),
    attore: actor.id,
    tipo: "documents",
    id,
    azione: "caricamento privato",
  });
  return row;
}
export async function documentBytes(row) {
  if (!/^artyou\/documents\/[a-f0-9-]{36}\.(?:pdf|png|jpg)$/.test(row.blobPath || ""))
    throw new HttpError(404, "File originale non disponibile");
  const result = await get(row.blobPath, { ...blobOptions(), access: "private" });
  if (!result || result.statusCode !== 200) throw new HttpError(404, "File assente");
  return result.stream;
}
export async function cleanupDocument(row) {
  if (row?.blobPath) await del(row.blobPath, blobOptions());
}
