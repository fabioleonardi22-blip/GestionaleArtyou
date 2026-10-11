import mysql from "mysql2/promise";
import { gunzipSync } from "node:zlib";

if (process.env.ARTYOU_ENV !== "beta" || process.env.BETA_SEED_ENABLED !== "true") {
  console.log("Beta seed skipped");
  process.exit(0);
}
const count = Number(process.env.BETA_SEED_CHUNKS || 0);
if (!Number.isInteger(count) || count < 1) throw new Error("BETA_SEED_CHUNKS non valido");
let raw = "";
for (let i = 0; i < count; i++) {
  const key = "BETA_SEED_" + String(i).padStart(2, "0");
  const chunk = process.env[key];
  if (typeof chunk !== "string") throw new Error("Chunk mancante: " + key);
  raw += chunk;
}
const state = JSON.parse(gunzipSync(Buffer.from(raw, "base64")).toString("utf8"));
const required = ["users", "courses", "ledger"];
for (const key of required)
  if (!Array.isArray(state[key])) throw new Error("Snapshot Beta non valido: " + key);
const db = await mysql.createConnection(process.env.DATABASE_URL);
try {
  const [[row]] = await db.query("SELECT revision,payload FROM ag_state WHERE id=1");
  const current = row?.payload
    ? JSON.parse(typeof row.payload === "string" ? row.payload : JSON.stringify(row.payload))
    : {};
  const nonEmpty = Array.isArray(current?.users) && current.users.length > 0;
  if (nonEmpty && process.env.BETA_SEED_FORCE !== "true") {
    console.log("Beta seed skipped: database non vuoto");
    process.exit(0);
  }
  state.importMetadata = {
    ...(state.importMetadata || {}),
    betaSeededAt: new Date().toISOString(),
    betaSeedSource: "Artyou-schema-docente-backup.json",
  };
  const payload = JSON.stringify(state);
  await db.execute("UPDATE ag_state SET revision=?,payload=? WHERE id=1", [
    Number(row?.revision || 0) + 1,
    payload,
  ]);
  console.log(
    "Beta seed completed: " +
      state.users.length +
      " users, " +
      state.courses.length +
      " courses, " +
      state.ledger.length +
      " ledger rows",
  );
} finally {
  await db.end();
}
