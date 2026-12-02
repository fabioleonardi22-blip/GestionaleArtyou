import { table } from "./store.js";
import { HttpError } from "./access.js";

const RESET_COLLECTIONS = [
  "memberships",
  "enrollments",
  "attendance",
  "payments",
  "expenses",
  "refunds",
  "transfers",
  "drafts",
  "archives",
  "ledger",
  "teacherReports",
  "outbox",
  "webhookEvents",
  "membershipPayments",
  "financialDecisions",
  "mirrorDecisions",
  "syncRuns",
  "otherMovements",
  "checkouts",
];

const email = (value) => String(value || "").trim().toLowerCase();

export function planOperationalReset(state, env = process.env) {
  const bootstrap = [
    env.BOOTSTRAP_ADMIN_EMAIL,
    ...(String(env.BOOTSTRAP_ADMIN_EMAILS || "").split(/[;,]/)),
  ].map(email).filter(Boolean);
  const adminEmails = new Set(bootstrap);
  for (const user of state.users || [])
    if (user.ruolo === "Amministratore" || (user.ruoli || []).includes("Amministratore"))
      if (email(user.email)) adminEmails.add(email(user.email));

  const isAdministrator = (user) =>
    user.ruolo === "Amministratore" ||
    (user.ruoli || []).includes("Amministratore") ||
    adminEmails.has(email(user.email));
  const keptUsers = (state.users || [])
    .filter(isAdministrator)
    .map((user) => {
      if (!adminEmails.has(email(user.email))) return user;
      return {
        ...user,
        ruolo: "Amministratore",
        ruoli: [...new Set([...(user.ruoli || []), "Amministratore"])],
      };
    });
  const removedUsers = (state.users || []).filter((user) => !isAdministrator(user));
  const documentCount = (state.documents || []).length;
  const blockers = [];
  if (documentCount)
    blockers.push(
      documentCount + " documenti privati presenti: occorre verificarne e gestirne l'archivio prima di rimuovere i contatti.",
    );

  const next = structuredClone(state);
  next.users = structuredClone(keptUsers);
  const counts = {};
  for (const collection of RESET_COLLECTIONS) {
    counts[collection] = (state[collection] || []).length;
    next[collection] = [];
  }
  counts.users = removedUsers.length;
  counts.documents = documentCount;
  const removedIds = new Set(removedUsers.map((user) => user.id).filter(Boolean));
  next.courses = (next.courses || []).map((course) => {
    const clean = { ...course };
    if (removedIds.has(clean.docente)) clean.docente = null;
    delete clean.docenteFonte;
    delete clean.sourceId;
    delete clean.fonte;
    delete clean.postiOccupatiFonte;
    return clean;
  });
  if (!documentCount) next.documents = [];
  delete next.testAccess;

  return {
    state: next,
    counts,
    blockers,
    removedUserIds: removedUsers.map((user) => user.id).filter(Boolean),
    removedUserEmails: removedUsers.map((user) => email(user.email)).filter(Boolean),
    adminEmails: [...adminEmails],
    preserved: {
      administrators: keptUsers.length,
      courses: (state.courses || []).length,
      campaigns: (state.campaigns || []).length,
      lessons: (state.lessons || []).length,
      auditEntries: (state.audit || []).length,
      documentRequirements: (state.documentRequirements || []).length,
    },
  };
}

export async function deleteNonAdminAuthAccounts(connection, adminEmails = []) {
  const keep = new Set(adminEmails.map(email).filter(Boolean));
  const [rows] = await connection.execute(
    "SELECT id,email FROM " + table("ag_auth_user"),
  );
  const removed = (rows || []).filter((row) => !keep.has(email(row.email)));
  const ids = removed.map((row) => row.id).filter(Boolean);
  const emails = removed.map((row) => email(row.email)).filter(Boolean);
  for (let offset = 0; offset < ids.length; offset += 200) {
    const chunk = ids.slice(offset, offset + 200);
    const marks = chunk.map(() => "?").join(",");
    await connection.execute(
      "DELETE FROM " + table("ag_auth_session") + " WHERE userId IN (" + marks + ")",
      chunk,
    );
    await connection.execute(
      "DELETE FROM " + table("ag_auth_account") + " WHERE userId IN (" + marks + ")",
      chunk,
    );
    await connection.execute(
      "DELETE FROM " + table("ag_auth_user") + " WHERE id IN (" + marks + ")",
      chunk,
    );
  }
  for (let offset = 0; offset < emails.length; offset += 200) {
    const chunk = emails.slice(offset, offset + 200);
    await connection.execute(
      "DELETE FROM " + table("ag_auth_verification") + " WHERE identifier IN (" +
        chunk.map(() => "?").join(",") + ")",
      chunk,
    );
  }
  return { deletedAccounts: ids.length, deletedEmails: emails.length };
}

export async function assertResetHasNoDocumentBlockers(state, env = process.env) {
  const plan = planOperationalReset(state, env);
  if (plan.blockers.length)
    throw new HttpError(409, "Azzeramento sospeso: " + plan.blockers.join(" "));
  return plan;
}
