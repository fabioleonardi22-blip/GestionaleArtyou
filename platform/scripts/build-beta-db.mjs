// Crea l'archivio della beta con dati anonimizzati, in un database separato (audit 10/10/2026, A7).
//
//   SOURCE_DATABASE_URL=mysql://... (produzione, solo lettura)
//   TARGET_DATABASE_URL=mysql://... (database della beta, diverso dalla produzione)
//   node scripts/build-beta-db.mjs            -> simulazione: conteggi e controllo fughe di dati
//   node scripts/build-beta-db.mjs --apply    -> scrive ag_state nel database della beta
//   aggiungere --replace se la beta ha già un archivio
//
// Dalla sorgente legge soltanto `SELECT revision,payload FROM ag_state`. Non copia account,
// password, sessioni, documenti o allegati. Dopo l'import la beta usa BETA_SHARED_DB=false.
import mysql from "mysql2/promise";
import { anonymizeState, leakedValues } from "../lib/anonymize.js";

const APPLY = process.argv.includes("--apply"),
  REPLACE = process.argv.includes("--replace");
const same = (a, b) => {
  const x = new URL(a),
    y = new URL(b);
  return (
    x.hostname === y.hostname &&
    String(x.port || 3306) === String(y.port || 3306) &&
    x.pathname === y.pathname
  );
};
const ssl = () =>
  process.env.MYSQL_SSL === "true"
    ? process.env.MYSQL_SSL_CA
      ? { ca: process.env.MYSQL_SSL_CA.replace(/\\n/g, "\n") }
      : { rejectUnauthorized: false }
    : undefined;

const src = process.env.SOURCE_DATABASE_URL,
  dst = process.env.TARGET_DATABASE_URL;
if (!src || !dst) throw new Error("Servono SOURCE_DATABASE_URL e TARGET_DATABASE_URL");
if (same(src, dst)) throw new Error("Il database della beta deve essere diverso da quello di produzione");

const source = await mysql.createConnection({ uri: src, ssl: ssl() });
let state;
try {
  const [rows] = await source.execute("SELECT revision,payload FROM ag_state WHERE id=1");
  if (!rows.length) throw new Error("ag_state vuoto nella sorgente");
  state = typeof rows[0].payload === "string" ? JSON.parse(rows[0].payload) : rows[0].payload;
} finally {
  await source.end();
}

const anonymized = anonymizeState(state);
const leaks = leakedValues(state, anonymized);
for (const [k, v] of Object.entries(anonymized))
  if (Array.isArray(v)) console.log(k.padEnd(22), String(v.length).padStart(5));
if (leaks.length) {
  console.error(
    "\nDati personali ancora presenti (" +
      leaks.length +
      "), es.: " +
      leaks.slice(0, 5).join(", ") +
      "\nNessuna scrittura eseguita.",
  );
  process.exit(2);
}
console.log("\nControllo fughe di dati: nessuna email, telefono o nome reale nel risultato.");
if (!APPLY) {
  console.log("Simulazione: nulla scritto. Rilancia con --apply.");
  process.exit(0);
}

const target = await mysql.createConnection({ uri: dst, ssl: ssl() });
try {
  await target.execute(
    "CREATE TABLE IF NOT EXISTS ag_state (id INT PRIMARY KEY, revision BIGINT NOT NULL, payload JSON NOT NULL)",
  );
  const [rows] = await target.execute("SELECT revision FROM ag_state WHERE id=1");
  if (rows.length && !REPLACE)
    throw new Error("La beta ha già un archivio: aggiungi --replace per sostituirlo");
  await target.execute(
    "INSERT INTO ag_state(id,revision,payload) VALUES(1,0,?) ON DUPLICATE KEY UPDATE revision=revision+1,payload=VALUES(payload)",
    [JSON.stringify(anonymized)],
  );
  console.log("Archivio anonimizzato scritto nella beta.");
} finally {
  await target.end();
}
