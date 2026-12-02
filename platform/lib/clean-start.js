const ADMIN_ROLES = new Set(["Amministratore", "Amministratore + Docente"]);
const RESET_COLLECTIONS = [
  "memberships",
  "enrollments",
  "attendance",
  "payments",
  "receipts",
  "expenses",
  "refunds",
  "transfers",
  "membershipPayments",
  "otherMovements",
  "drafts",
  "outbox",
  "webhookEvents",
  "checkouts",
];
const LEGACY_KEYS = [
  "ledger",
  "teacherReports",
  "mirrorDecisions",
  "syncRuns",
  "financialDecisions",
  "sourceExports",
  "importMetadata",
];

const emailOf = (user) => String(user?.email || "").trim().toLowerCase();

export function previewCleanStart(state, keepAdminEmails) {
  const allow = new Set((keepAdminEmails || []).map((email) => String(email).trim().toLowerCase()).filter(Boolean));
  const isAllowed = (user) => ADMIN_ROLES.has(user?.ruolo) && (!allow.size || allow.has(emailOf(user)));
  const users = Array.isArray(state?.users) ? state.users : [];
  const admins = users.filter(isAllowed);
  if (!admins.length) throw new Error("Nessun amministratore autorizzato trovato: reset annullato");
  if (admins.some((user) => !emailOf(user))) throw new Error("Ogni amministratore da conservare deve avere un indirizzo email");
  const duplicateEmails = admins.filter((user, index) => admins.findIndex((other) => emailOf(other) === emailOf(user)) !== index);
  if (duplicateEmails.length) throw new Error("Email amministratore duplicate: reset annullato");
  const collections = Object.fromEntries(
    RESET_COLLECTIONS.map((name) => [name, Array.isArray(state?.[name]) ? state[name].length : 0]),
  );
  return {
    usersBefore: users.length,
    adminsRetained: admins.length,
    adminsRetainedEmails: admins.map(emailOf),
    contactsRemoved: users.length - admins.length,
    coursesRetained: Array.isArray(state?.courses) ? state.courses.length : 0,
    lessonsRetained: Array.isArray(state?.lessons) ? state.lessons.length : 0,
    collections,
    totalOperationalRowsRemoved: Object.values(collections).reduce((sum, count) => sum + count, 0),
  };
}

export function buildCleanStartState(state, { keepAdminEmails } = {}) {
  const report = previewCleanStart(state, keepAdminEmails);
  const allow = new Set((keepAdminEmails || []).map((email) => String(email).trim().toLowerCase()).filter(Boolean));
  const adminIds = new Set(
    (state.users || [])
      .filter((user) => ADMIN_ROLES.has(user?.ruolo) && (!allow.size || allow.has(emailOf(user))))
      .map((user) => user.id),
  );
  const next = structuredClone(state);
  next.users = (next.users || []).filter(
    (user) => ADMIN_ROLES.has(user?.ruolo) && (!allow.size || allow.has(emailOf(user))),
  );
  next.courses = (next.courses || []).map((course) => {
    const clean = { ...course };
    for (const key of [
      "docenteFonte",
      "allievoFonte",
      "docenteNome",
      "readOnly",
      "postiRimanentiFonte",
      "postiOccupatiFonte",
      "importMetadata",
      "source",
      "sourceId",
    ])
      delete clean[key];
    if (clean.docente && !adminIds.has(clean.docente)) clean.docente = "";
    return clean;
  });
  for (const name of RESET_COLLECTIONS) next[name] = [];
  next.receiptSequence = 0;
  next.rendicontoSettings = {
    ...(next.rendicontoSettings || {}),
    saldi: {},
  };
  for (const key of LEGACY_KEYS) delete next[key];
  return { state: next, report };
}

export const cleanStartResetCollections = Object.freeze([...RESET_COLLECTIONS]);
