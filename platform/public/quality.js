import {accessRoles, rolesFor} from "./access-roles.js";
import { OperationError } from "./actions.js";
import { validDate, euroCents } from "./dues.js";
import { mirrorComparison } from "./mirror-comparison.js";
export function archiveQuality(state, actor) {
  if (actor.ruolo !== "Amministratore")
    throw new OperationError(403, "Controlli archivio riservati all’amministratore");
  const issues = [],
    counts = { blocking: 0, review: 0 },
    collections = [
      "users",
      "courses",
      "campaigns",
      "memberships",
      "enrollments",
      "lessons",
      "attendance",
      "payments",
      "membershipPayments",
      "documents",
      "documentRequirements",
      "ledger",
      "teacherReports",
    ];
  let total = 0;
  const add = (level, kind, row, code, title, detail) => {
    counts[level === "Bloccante" ? "blocking" : "review"]++;
    total++;
    const issue = {
      id: code + "-" + kind + "-" + String(row?.id || total),
      severity: level,
      kind,
      recordId: row?.id || "",
      title,
      detail,
    };
    if (issues.length < 1000) issues.push(issue);
    else if (level === "Bloccante") {
      const replace = issues.findLastIndex((i) => i.severity !== "Bloccante");
      if (replace >= 0) issues[replace] = issue;
    }
  };
  const source = state;
  state = { ...source };
  for (const kind of collections) {
    if (source[kind] !== undefined && !Array.isArray(source[kind]))
      add(
        "Bloccante",
        kind,
        null,
        "collection",
        "Collezione non valida",
        "Serve una lista di record verificabile.",
      );
    state[kind] = Array.isArray(source[kind])
      ? source[kind].filter((row) => {
          if (!row || typeof row !== "object" || Array.isArray(row)) {
            add(
              "Bloccante",
              kind,
              null,
              "record",
              "Record non valido",
              "Verificare il formato originale senza ricostruire i campi automaticamente.",
            );
            return false;
          }
          return true;
        })
      : [];
  }
  const maps = Object.fromEntries(
    collections.map((k) => [
      k,
      new Map((state[k] || []).filter((r) => r && typeof r === "object").map((r) => [r.id, r])),
    ]),
  );
  const exists = (kind, id) => Boolean(id && maps[kind]?.has(id));
  const duplicates = (kind, key, code, title) => {
    const groups = new Map();
    for (const row of state[kind] || []) {
      const value = key(row);
      if (value) {
        if (!groups.has(value)) groups.set(value, []);
        groups.get(value).push(row);
      }
    }
    for (const rows of groups.values())
      if (rows.length > 1)
        add(
          "Bloccante",
          kind,
          rows[0],
          code,
          title,
          rows.length + " record condividono lo stesso identificatore; verificare l’originale.",
        );
  };
  for (const kind of collections) {
    for (const row of state[kind] || [])
      if (!row || typeof row.id !== "string" || !row.id.trim())
        add(
          "Bloccante",
          kind,
          row,
          "id",
          "ID assente o non valido",
          "Non correggere automaticamente: verificare la fonte.",
        );
    duplicates(kind, (r) => r?.id, "duplicate-id", "ID duplicato");
  }
  if (state.importMetadata) {
    if (state.importMetadata.iscrizioniComplete !== true)
      add(
        "Bloccante",
        "enrollments",
        null,
        "partial-enrollments",
        "Iscrizioni originali da riconciliare",
        "Le nuove iscrizioni e i saldi restano limitati. Questo controllo non certifica l’importazione e non cambia il blocco.",
      );
    if (state.importMetadata.presenzeComplete !== true)
      add(
        "Da verificare",
        "attendance",
        null,
        "partial-attendance",
        "Presenze originali non certificate complete",
        "Un registro vuoto o parziale non equivale ad assenze.",
      );
  }
  for (const row of state.users || []) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(row.email || "")))
      add(
        "Bloccante",
        "users",
        row,
        "email",
        "Email da verificare",
        "L’accesso richiede un’email valida e univoca.",
      );
    if (!accessRoles.includes(row.ruolo))
      add(
        "Bloccante",
        "users",
        row,
        "role",
        "Ruolo non riconosciuto",
        "Verificare l’anagrafica prima di assegnare autorizzazioni.",
      );
  }
  duplicates(
    "users",
    (r) =>
      String(r?.email || "")
        .trim()
        .toLowerCase(),
    "duplicate-email",
    "Email condivisa da più utenti",
  );
  const relations = [
    ["courses", "docente", "users", true],
    ["memberships", "utente", "users"],
    ["memberships", "campagna", "campaigns"],
    ["enrollments", "utente", "users"],
    ["enrollments", "corso", "courses"],
    ["lessons", "corso", "courses"],
    ["attendance", "lezione", "lessons"],
    ["attendance", "iscrizione", "enrollments"],
    ["payments", "iscrizione", "enrollments"],
    ["membershipPayments", "tessera", "memberships"],
    ["documents", "utente", "users"],
    ["documents", "requisito", "documentRequirements"],
  ];
  for (const [kind, key, target, optional] of relations)
    for (const row of state[kind] || [])
      if (row && !(optional && !row[key]) && !exists(target, row[key]))
        add(
          "Bloccante",
          kind,
          row,
          "relation-" + key,
          "Collegamento mancante: " + key,
          "Il riferimento non è presente in " + target + ".",
        );
  for (const row of state.courses || []) {
    if (!Number.isInteger(row.posti) || row.posti < 1)
      add(
        "Bloccante",
        "courses",
        row,
        "capacity",
        "Capienza non valida",
        "Verificare il numero di posti della fonte.",
      );
    if (!validDate(row.inizio) || !validDate(row.fine) || row.inizio > row.fine)
      add(
        "Bloccante",
        "courses",
        row,
        "dates",
        "Periodo del corso non valido",
        "Servono date originali valide e ordinate.",
      );
    if (!row.docente)
      add(
        "Da verificare",
        "courses",
        row,
        "teacher",
        "Docente non assegnato",
        "Il corso non sarà accessibile a un docente finché non viene assegnato.",
      );
    else if (!rolesFor(maps.users.get(row.docente)).includes("Docente"))
      add(
        "Bloccante",
        "courses",
        row,
        "teacher-role",
        "Assegnazione docente da verificare",
        "L’anagrafica assegnata non ha il ruolo Docente.",
      );
    const active = (state.enrollments || []).filter((e) => e.corso === row.id && !e.sospesa).length;
    if (active > row.posti)
      add(
        "Bloccante",
        "courses",
        row,
        "overcapacity",
        "Iscrizioni oltre la capienza",
        "Non eliminare iscrizioni: verificare capienza e sospensioni originali.",
      );
    if (Number.isInteger(row.postiOccupatiFonte) && active !== row.postiOccupatiFonte)
      add(
        "Da verificare",
        "courses",
        row,
        "mirror-occupancy",
        "Iscritti diversi da InfinityMundi",
        active + " iscritti ricostruiti nel mirror, " + row.postiOccupatiFonte + " dichiarati dalla fonte.",
      );
  }
  duplicates(
    "enrollments",
    (r) => (r?.utente && r.corso ? r.utente + "|" + r.corso : null),
    "duplicate-enrollment",
    "Iscrizione ripetuta per utente e corso",
  );
  for (const row of state.enrollments || []) {
    if (!validDate(row.inizio))
      add(
        "Da verificare",
        "enrollments",
        row,
        "start",
        "Data d’iscrizione da verificare",
        "La copertura delle presenze non può essere ricostruita senza data originale.",
      );
    if (row.scadenze === undefined)
      add(
        "Da verificare",
        "enrollments",
        row,
        "plan",
        "Piano originale non registrato",
        "Non trasformare una stima in debito o richiesta di pagamento.",
      );
    else if (
      !Array.isArray(row.scadenze) ||
      !row.scadenze.length ||
      row.scadenze.some((r) => !r || !validDate(r.data) || euroCents(r.importo) === null) ||
      new Set(row.scadenze.map((r) => r?.data)).size !== row.scadenze.length
    )
      add(
        "Bloccante",
        "enrollments",
        row,
        "plan-invalid",
        "Scadenze non valide",
        "Verificare date, importi positivi e duplicati nel piano originale.",
      );
  }
  duplicates(
    "lessons",
    (r) => (r?.corso && r.data ? r.corso + "|" + r.data : null),
    "duplicate-lesson",
    "Lezione duplicata",
  );
  for (const row of state.lessons || []) {
    const c = maps.courses.get(row.corso);
    if (!validDate(row.data) || (c && (row.data < c.inizio || row.data > c.fine)))
      add(
        "Bloccante",
        "lessons",
        row,
        "lesson-date",
        "Data lezione fuori periodo o non valida",
        "Non spostare lezioni con presenze senza preservare lo storico.",
      );
  }
  duplicates(
    "attendance",
    (r) => (r?.lezione && r.iscrizione ? r.lezione + "|" + r.iscrizione : null),
    "duplicate-mark",
    "Presenza duplicata",
  );
  for (const row of state.attendance || []) {
    const l = maps.lessons.get(row.lezione),
      e = maps.enrollments.get(row.iscrizione);
    if (
      typeof row.presente !== "boolean" ||
      (l &&
        e &&
        (l.corso !== e.corso || l.stato === "Annullata" || (validDate(e.inizio) && e.inizio > l.data)))
    )
      add(
        "Bloccante",
        "attendance",
        row,
        "mark",
        "Registrazione di presenza incoerente",
        "Verificare corso, data, annullamento e valore della registrazione.",
      );
  }
  for (const kind of ["payments", "membershipPayments"])
    for (const row of state[kind] || [])
      if (!validDate(row.data) || euroCents(row.importo) === null)
        add(
          "Bloccante",
          kind,
          row,
          "payment",
          "Data o importo del pagamento non valido",
          "Non modificare incassi automaticamente: confrontare il documento originale.",
        );
  duplicates(
    "memberships",
    (r) =>
      String(r?.numero || "")
        .trim()
        .toLowerCase(),
    "duplicate-card-number",
    "Numero tessera condiviso",
  );
  for (const row of state.memberships || [])
    if (row.quota === undefined)
      add(
        "Da verificare",
        "memberships",
        row,
        "legacy-quota",
        "Quota tessera originale non registrata",
        "La tessera storica non viene trasformata in incasso presunto.",
      );
  const normalize = (value) =>
    String(value || "")
      .trim()
      .toLowerCase();
  for (const row of state.ledger || []) {
    if (/riconciliare|ambigu/i.test(row.collegamentoCorso || ""))
      add(
        "Da verificare",
        "ledger",
        row,
        "ledger-course",
        "Movimento con corso ambiguo",
        "Confrontare sede e identificativo originali; nessun pagamento viene generato da questa segnalazione.",
      );
    else if (row.corso && !exists("courses", row.corso)) {
      const matches = (state.courses || []).filter((c) => normalize(c.nome) === normalize(row.corso));
      if (matches.length !== 1)
        add(
          "Da verificare",
          "ledger",
          row,
          "ledger-course",
          "Collegamento corso del movimento da verificare",
          matches.length > 1
            ? "Più corsi condividono il nome: serve la sede originale."
            : "Il corso originale non è identificato in modo univoco.",
        );
    }
  }
  return {
    generatedAt: new Date().toISOString(),
    comparison: mirrorComparison(state),
    counts,
    total,
    truncated: total > issues.length,
    issues: issues.sort(
      (a, b) =>
        (a.severity === "Bloccante" ? 0 : 1) - (b.severity === "Bloccante" ? 0 : 1) ||
        a.kind.localeCompare(b.kind) ||
        a.id.localeCompare(b.id),
    ),
    completeCertified: false,
  };
}
export function qualityCSV(report) {
  const cell = (v) =>
    '"' +
    String(v ?? "")
      .replace(/^[\s\u0000-\u001f]*[=+@-]/, "'$&")
      .replaceAll('"', '""') +
    '"';
  const rows = [
    ["Controllo del", "Copertura risultati", "Priorità", "Area", "ID record", "Problema", "Indicazione"],
    ...report.issues.map((i) => [
      report.generatedAt,
      report.truncated
        ? "Massimo 1000 risultati; priorità ai problemi tecnici"
        : "Controlli automatici; completezza non certificata",
      i.severity,
      i.kind,
      i.recordId,
      i.title,
      i.detail,
    ]),
  ];
  return "\uFEFF" + rows.map((row) => row.map(cell).join(";")).join("\r\n") + "\r\n";
}

