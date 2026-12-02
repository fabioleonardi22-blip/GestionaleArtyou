import { get, put } from "@vercel/blob";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { HttpError } from "./access.js";
import { decryptBackup, encryptBackup } from "./operations.js";

const tokenFor = (env) => {
  if (!env.BLOB_READ_WRITE_TOKEN) throw new HttpError(503, "Archivio esterno privato non configurato");
  return env.BLOB_READ_WRITE_TOKEN;
};

async function readStream(stream) {
  const chunks = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString("utf8");
}

export async function saveExternalBackup(
  state,
  revision,
  env = process.env,
  storage = { put, get },
) {
  const token = tokenFor(env);
  const envelope = encryptBackup(state, revision);
  const body = JSON.stringify(envelope);
  const createdAt = new Date().toISOString();
  const stamp = createdAt.replace(/[:.]/g, "-");
  const pathname = `artyou/backups/${stamp}-${randomUUID()}.json`;
  const options = { access: "private", addRandomSuffix: false, contentType: "application/json", token };
  const saved = await storage.put(pathname, body, options);
  if (!saved?.pathname) throw new HttpError(502, "Il servizio di backup non ha confermato il file salvato");
  const check = await storage.get(saved.pathname, { access: "private", token });
  if (!check || check.statusCode !== 200 || !check.stream)
    throw new HttpError(502, "Backup esterno salvato ma verifica di lettura non riuscita");
  const restored = JSON.parse(await readStream(check.stream));
  decryptBackup(restored);
  if (JSON.stringify(restored) !== body)
    throw new HttpError(502, "Verifica integrità del backup esterno non superata");
  return {
    backup: envelope,
    pathname: saved.pathname,
    createdAt,
    revision,
    bytes: Buffer.byteLength(body),
  };
}
