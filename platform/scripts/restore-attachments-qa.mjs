import { get, put } from "@vercel/blob";
import { restoreEncryptedAttachmentsToQa } from "../lib/attachment-backup.js";

for (const name of ["BLOB_QA_READ_WRITE_TOKEN", "BLOB_QA_STORE_ID", "BACKUP_ENCRYPTION_KEY", "ATTACHMENT_BACKUP_MANIFEST_PATH"]) {
  if (!process.env[name]) throw new Error("Variabile richiesta assente: " + name);
}
if (process.env.ARTYOU_ENV !== "beta" || process.env.ATTACHMENT_RESTORE_CONFIRM !== "RESTORE_DOCUMENTS_TO_QA_STORE") {
  throw new Error("Impostare esplicitamente la conferma di ripristino sullo store QA");
}
const result = await restoreEncryptedAttachmentsToQa({
  get, put,
  destinationToken: process.env.BLOB_QA_READ_WRITE_TOKEN,
  manifestPath: process.env.ATTACHMENT_BACKUP_MANIFEST_PATH,
});
console.log(JSON.stringify({ ok: true, target: "QA store", ...result }));
