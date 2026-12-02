import { list, get, put } from "@vercel/blob";
import { createEncryptedAttachmentBackup } from "../lib/attachment-backup.js";

const required = ["BLOB_SOURCE_READ_TOKEN", "BLOB_QA_READ_WRITE_TOKEN", "BLOB_SOURCE_STORE_ID", "BLOB_QA_STORE_ID", "BACKUP_ENCRYPTION_KEY"];
for (const name of required) if (!process.env[name]) throw new Error("Variabile richiesta assente: " + name);

const result = await createEncryptedAttachmentBackup({
  list, get, put,
  sourceToken: process.env.BLOB_SOURCE_READ_TOKEN,
  destinationToken: process.env.BLOB_QA_READ_WRITE_TOKEN,
  sourceStoreId: process.env.BLOB_SOURCE_STORE_ID,
  destinationStoreId: process.env.BLOB_QA_STORE_ID,
});
console.log(JSON.stringify({ ok: true, target: "QA store", ...result }));
