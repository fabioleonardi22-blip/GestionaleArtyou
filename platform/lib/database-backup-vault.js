import { get, put } from "@vercel/blob";
import { randomUUID } from "node:crypto";
import { decryptDatabaseBackup } from "./database-backups.js";
import { HttpError } from "./access.js";

async function streamText(stream) {
  const chunks = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString("utf8");
}

const tokenFor = (env) => env.BLOB_READ_WRITE_TOKEN || "";

export async function savePrivateDatabaseBackup(
  envelope,
  passphrase,
  env = process.env,
  storage = { put, get },
) {
  const token = tokenFor(env);
  if (!token) return { stored: false, reason: "Archivio privato esterno non configurato" };
  decryptDatabaseBackup(envelope, passphrase);
  const body = JSON.stringify(envelope);
  const createdAt = new Date().toISOString();
  const pathname =
    "artyou/mysql-backups/" +
    createdAt.replace(/[:.]/g, "-") +
    "-" +
    randomUUID() +
    ".json";
  const saved = await storage.put(pathname, body, {
    access: "private",
    addRandomSuffix: false,
    contentType: "application/json",
    token,
  });
  if (!saved?.pathname)
    throw new HttpError(502, "Archivio privato esterno non ha confermato il backup MySQL");
  const check = await storage.get(saved.pathname, { access: "private", token });
  if (!check || check.statusCode !== 200 || !check.stream)
    throw new HttpError(502, "Backup MySQL caricato ma non rileggibile dall'archivio privato");
  const restored = JSON.parse(await streamText(check.stream));
  decryptDatabaseBackup(restored, passphrase);
  if (JSON.stringify(restored) !== body)
    throw new HttpError(502, "Verifica integrità della copia MySQL esterna non superata");
  return { stored: true, pathname: saved.pathname, createdAt, bytes: Buffer.byteLength(body) };
}

export async function verifyPrivateDatabaseBackup(
  pathname,
  envelope,
  passphrase,
  env = process.env,
  storage = { get },
) {
  const token = tokenFor(env);
  if (!token) throw new HttpError(503, "Archivio privato esterno non configurato");
  if (typeof pathname !== "string" || !/^artyou\/mysql-backups\/[A-Za-z0-9T._-]+\.json$/.test(pathname))
    throw new HttpError(400, "Percorso backup MySQL esterno non valido");
  const saved = await storage.get(pathname, { access: "private", token });
  if (!saved || saved.statusCode !== 200 || !saved.stream)
    throw new HttpError(404, "Copia MySQL esterna non trovata o non leggibile");
  const restored = JSON.parse(await streamText(saved.stream));
  decryptDatabaseBackup(restored, passphrase);
  if (JSON.stringify(restored) !== JSON.stringify(envelope))
    throw new HttpError(409, "La copia MySQL esterna non corrisponde al file selezionato");
  return { pathname, verified: true };
}
