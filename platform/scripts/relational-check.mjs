// Controllo della copia relazionale da riga di comando (stessa logica del pannello amministratore).
//   node scripts/relational-check.mjs            conteggi e impronte
//   node scripts/relational-check.mjs --deep     verifica anche il testo di ogni riga
//   node scripts/relational-check.mjs --rebuild  riscrive l'intera copia dal JSON (richiede AG_RELATIONAL_MIRROR=true)
// Non stampa dati personali e non modifica mai ag_state.
import { checkRelationalCopy, rebuildRelationalCopy, db } from "../lib/store.js";

const args = new Set(process.argv.slice(2));
try {
  if (args.has("--rebuild")) {
    const stats = await rebuildRelationalCopy();
    console.log(`Riallineamento completato: ${stats.written} righe scritte, ${stats.deleted} rimosse.`);
  }
  const report = await checkRelationalCopy({ deep: args.has("--deep") || args.has("--rebuild") });
  console.table(report.collezioni);
  console.log(
    `Revisione ${report.revisione} · copia ${report.attiva ? "attiva" : "non attiva"} · lettura dalle tabelle ${report.letturaDalleTabelle ? "attiva" : "non attiva"} · ${report.allineata ? "ALLINEATA" : "NON ALLINEATA"}`,
  );
  process.exitCode = report.allineata ? 0 : 1;
} finally {
  await db().end();
}
