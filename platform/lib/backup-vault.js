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

export async function verifyExternalBackup(
  pathname,
  state,
  revision,
  env = process.env,
  storage = { get },
) {
  const token = tokenFor(env);
  if (typeof pathname !== "string" || !/^artyou\\/backups\\/[A-Za-z0-9T._-]+\\.json$/.test(pathname))
    throw new HttpError(400, "Percorso backup esterno non valido");
  const saved = await storage.get(pathname, { access: "private", token });
  if (!saved || saved.statusCode !== 200 || !saved.stream)
    throw new HttpError(404, "Backup esterno non trovato o non leggibile");
  const payload = decryptBackup(JSON.parse(await readStream(saved.stream)));
  if (Number(payload.revision) !== Number(revision))
    throw new HttpError(409, "Il backup esterno appartiene a una revisione diversa");
  const { recoveryBackup, ...expectedState } = state;
  if (JSON.stringify(payload.state) !== JSON.stringify(JSON.parse(JSON.stringify(expectedState))))
    throw new HttpError(409, "Il backup esterno non corrisponde esattamente allo stato corrente");
  return { pathname, revision: payload.revision, createdAt: payload.createdAt };
}
