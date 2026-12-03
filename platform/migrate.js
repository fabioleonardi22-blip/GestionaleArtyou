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
// Promemoria di pagamento: tabelle nuove, solo CREATE IF NOT EXISTS (nessuna modifica alle tabelle esistenti).
const { REMINDER_DDL } = await import("./lib/payment-reminder-tables.js");
for (const sql of REMINDER_DDL) await db().execute(sql);
console.log("Migrazione completata nelle tabelle ag_*");
// Copia relazionale (AG_RELATIONAL_MIRROR=true): riempimento e verifica all'avvio.
// Un errore qui non blocca l'avvio: la copia resta non allineata e le letture usano il JSON.
try {
  const { prepareRelationalCopy } = await import("./lib/store.js");
  await prepareRelationalCopy();
} catch (error) {
  console.error("Copia relazionale non preparata:", error?.code || error?.message);
}
// Correzioni dei dati una tantum (lib/data-fixes.js). Un errore non blocca l'avvio.
try {
  const { readState, mutate } = await import("./lib/store.js");
  const { applyDualRoleFix, DUAL_ROLE_FIX } = await import("./lib/data-fixes.js");
  const { state } = await readState();
  if (!(state.dataFixes || []).some((f) => f.id === DUAL_ROLE_FIX.id)) {
    const { result } = await mutate(undefined, (current) => applyDualRoleFix(current));
    console.log(
      "Correzione " + DUAL_ROLE_FIX.id + ":",
      result.changed.length ? "aggiornati " + result.changed.join(", ") : "nessuna modifica necessaria",
      result.issues.length ? "· da verificare: " + result.issues.join("; ") : "",
    );
  }
} catch (error) {
  console.error("Correzione dati non applicata:", error?.code || error?.message);
}
// Account Docente di collaudo: solo con BETA_TEACHER_TEST_ENABLED=true e ARTYOU_ENV=beta (vedi lib/beta-teacher-test-account.js).
try {
  const { provisionTeacherTestAccount } = await import("./lib/beta-teacher-test-account.js");
  await provisionTeacherTestAccount();
} catch (error) {
  console.error("Account docente di collaudo non creato:", error?.code || error?.message);
}
// Primo amministratore QA: solo con BETA_FIRST_ADMIN_MODE=dry-run|create e tutti i guard (vedi lib/beta-first-admin.js).
// Un errore non blocca l'avvio ma viene registrato come esito strutturato e sicuro (FIRST_ADMIN_BOOTSTRAP {...}), mai ignorato.
const { runFirstAdminBootstrap } = await import("./lib/beta-first-admin.js");
await runFirstAdminBootstrap();
// Collaudo allegati su store Blob QA con dati sintetici: solo con ATTACHMENT_QA_SELFTEST=CONFIRM_QA_SYNTHETIC_ONLY (vedi lib/attachment-qa-selftest.js).
try {
  const { selftestRequested, runAttachmentQaSelftest } = await import("./lib/attachment-qa-selftest.js");
  if (selftestRequested()) {
    const { list, get, put, del } = await import("@vercel/blob");
    console.log(
      "ATTACHMENT_QA_SELFTEST " + JSON.stringify(await runAttachmentQaSelftest({ list, get, put, del })),
    );
  }
} catch (error) {
  console.error(
    "ATTACHMENT_QA_SELFTEST " +
      JSON.stringify({
        ok: false,
        phase: "import",
        type: String(error?.name || "Error").slice(0, 60),
        code: error?.code && String(error.code).slice(0, 60),
      }),
  );
}
await db().end();
