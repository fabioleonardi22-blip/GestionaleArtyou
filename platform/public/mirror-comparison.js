const excluded = (email) =>
  String(email || "")
    .trim()
    .toLowerCase() === "giggioz@gmail.com";
export function mirrorComparison(state) {
  const exports = state.sourceExports || {},
    list = Object.entries(exports).filter(([, rows]) => Array.isArray(rows));
  const latest = (pattern) =>
    list.filter(([name]) => pattern.test(name)).sort(([a], [b]) => b.localeCompare(a))[0];
  const userExport = exports[state.importMetadata?.exportUtenti]
    ? [state.importMetadata.exportUtenti, exports[state.importMetadata.exportUtenti]]
    : latest(/^utenti/);
  const courseExport = latest(/^corsi/),
    cardExport = latest(/^tesserati/);
  const users = state.users || [],
    courses = state.courses || [],
    enrollments = state.enrollments || [];
  const row = (label, source, copied, note) => ({
    label,
    source,
    copied,
    difference: source === null ? null : copied - source,
    note,
  });
  const occupancy = courses.filter((c) => Number.isInteger(c.postiOccupatiFonte));
  const comparedIds = new Set(occupancy.map((c) => c.id));
  const comparisons = [
    row(
      "Utenti",
      userExport
        ? new Set(
            userExport[1].filter((r) => !excluded(r.Email)).map((r) => r.ID || String(r.Email).toLowerCase()),
          ).size
        : null,
      users.length,
      userExport ? "CSV " + userExport[0] + " · account escluso omesso" : "CSV utenti non disponibile",
    ),
    row(
      "Corsi",
      courseExport ? courseExport[1].length : null,
      courses.length,
      courseExport
        ? "Ultimo CSV archiviato: " + courseExport[0] + "; può precedere importazioni successive"
        : "CSV corsi non disponibile",
    ),
    row(
      "Tesserati",
      cardExport ? cardExport[1].length : null,
      (state.memberships || []).length,
      cardExport ? "CSV " + cardExport[0] : "CSV tesserati non disponibile",
    ),
    row(
      "Iscrizioni nei corsi confrontabili",
      occupancy.length ? occupancy.reduce((n, c) => n + c.postiOccupatiFonte, 0) : null,
      enrollments.filter((e) => comparedIds.has(e.corso) && !e.sospesa).length,
      "Posti occupati dichiarati dalla fonte; iscrizioni ricostruite da pagamenti non certificano la classe completa",
    ),
    row(
      "Pagamenti collegati alle iscrizioni",
      null,
      (state.payments || []).length,
      "Un pagamento collegato e un movimento finanziario sono entità diverse; serve l’export dello stesso tipo per confrontarli",
    ),
    row(
      "Movimenti economici archiviati",
      null,
      (state.ledger || []).length,
      "Archivio cumulativo importato; non equivale al numero dei pagamenti dei corsi",
    ),
  ];
  return {
    comparisons,
    courseCoverage: occupancy.map((c) => ({
      id: c.id,
      nome: c.nome,
      sede: c.sede || "",
      source: c.postiOccupatiFonte,
      copied: enrollments.filter((e) => e.corso === c.id && !e.sospesa).length,
    })),
    lastUsersUpdate: state.importMetadata?.ultimoAggiornamentoUtenti || null,
    completeCertified: false,
  };
}
