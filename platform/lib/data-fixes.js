// Correzioni dei dati eseguite una sola volta durante la migrazione (prima dell'avvio su Railway).
// Ogni correzione lascia un segno in state.dataFixes: se poi qualcuno cambia di nuovo il dato
// dal gestionale, la correzione non viene riapplicata.
import { randomUUID } from "node:crypto";
import { normalizeName } from "./registry-editors.js";

const DUAL_ROLE = "Amministratore + Docente";

// 11 ottobre 2026: Fabio Leonardi e Giulia Scarpino hanno entrambi i ruoli, amministratore e docente.
export const DUAL_ROLE_FIX = {
  id: "2026-10-11-doppio-ruolo-fabio-giulia",
  names: ["Fabio Leonardi", "Giulia Scarpino"],
};

export function applyDualRoleFix(state, fix = DUAL_ROLE_FIX, now = new Date()) {
  state.dataFixes ??= [];
  if (state.dataFixes.some((f) => f.id === fix.id)) return { skipped: true, changed: [], issues: [] };
  const changed = [],
    issues = [];
  for (const name of fix.names) {
    const key = normalizeName(name);
    const rows = (state.users || []).filter((u) => u.testAccount !== true && normalizeName(u.nome) === key);
    if (rows.length !== 1) {
      issues.push(name + (rows.length ? ": più schede con questo nome" : ": scheda non trovata"));
      continue;
    }
    const row = rows[0];
    if (row.ruolo === DUAL_ROLE) continue;
    const previous = row.ruolo;
    row.ruolo = DUAL_ROLE;
    state.audit ??= [];
    state.audit.push({
      id: randomUUID(),
      tipo: "accesso",
      azione: "modifica ruoli",
      data: now.toISOString(),
      registratoDa: "migrazione",
      recordId: row.id,
      note: "Correzione " + fix.id,
      previous: { ruolo: previous },
      next: { ruolo: DUAL_ROLE },
    });
    changed.push(name);
  }
  // Se una scheda manca o è ambigua la correzione resta in sospeso e si riprova al deploy successivo.
  if (!issues.length) state.dataFixes.push({ id: fix.id, data: now.toISOString(), changed });
  return { skipped: false, changed, issues };
}
