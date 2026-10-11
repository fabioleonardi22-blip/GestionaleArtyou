import { getMigrations } from "better-auth/db/migration";
import { auth } from "./lib/auth.js";
import { db, emptyState } from "./lib/store.js";
const migrations = await getMigrations(auth().options);
await migrations.runMigrations();
await db().execute(
  "CREATE TABLE IF NOT EXISTS ag_state (id INT PRIMARY KEY, revision BIGINT NOT NULL, payload JSON NOT NULL)",
);
await db().execute(
  "CREATE TABLE IF NOT EXISTS ag_backups (id VARCHAR(36) PRIMARY KEY, revision BIGINT NOT NULL, payload JSON NOT NULL, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)",
);
await db().execute("INSERT IGNORE INTO ag_state(id,revision,payload) VALUES(1,0,?)", [
  JSON.stringify(emptyState()),
]);
const { RELATIONAL_DDL } = await import("./lib/relational.js");
for (const sql of RELATIONAL_DDL) await db().execute(sql);
console.log("Migrazione completata nelle tabelle ag_*");
// Copia relazionale (AG_RELATIONAL_MIRROR=true): riempimento e verifica all'avvio.
// Un errore qui non blocca l'avvio: la copia resta non allineata e le letture usano il JSON.
try {
  const { prepareRelationalCopy } = await import("./lib/store.js");
  await prepareRelationalCopy();
} catch (error) {
  console.error("Copia relazionale non preparata:", error?.code || error?.message);
}
await db().end();
