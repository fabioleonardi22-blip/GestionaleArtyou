// Approvazione delle registrazioni di docenti (5 dic 2026).
// Chi si registra come "Docente" resta "Membro" finché un amministratore non lo approva.
// La richiesta compare soltanto dopo la conferma dell'email (il link prova che l'indirizzo è suo)
// e l'approvazione riusa changeAccessRole: stessi permessi e stesso registro delle operazioni.
import { allowed, fail } from "./access.js";
import { changeAccessRole } from "./access-roles.js";
const normalize = (email) => String(email || "").trim().toLowerCase();

// verifiedEmails: Set di email (minuscole) con emailVerified=1 nella tabella account.
export function pendingTeacherApprovals(state, verifiedEmails) {
  const rows = [];
  for (const request of state.registrationRequests || []) {
    if (request.requestedRole !== "Docente" || request.approvedAt || request.rejectedAt) continue;
    const email = normalize(request.email);
    if (!verifiedEmails.has(email)) continue;
    const matching = (state.users || []).filter((u) => normalize(u.email) === email);
    if (matching.length !== 1) continue;
    const user = matching[0];
    if (user.ruolo !== "Membro" || user.testAccount) continue;
    rows.push({
      requestId: request.id,
      userId: user.id,
      email,
      name: user.nome,
      phone: request.phone,
      submittedAt: request.submittedAt,
    });
  }
  return rows;
}

export function approveTeacherRegistration(state, actor, { requestId, emailVerified }, now = new Date()) {
  allowed(actor, ["Amministratore"]);
  const request = (state.registrationRequests || []).find((r) => r.id === requestId);
  if (!request) fail(404, "Richiesta non trovata");
  if (request.requestedRole !== "Docente") fail(409, "La richiesta non riguarda un docente");
  if (request.approvedAt || request.rejectedAt) fail(409, "Richiesta già gestita");
  if (!emailVerified) fail(409, "L'email non è ancora stata confermata dalla persona");
  const matching = (state.users || []).filter((u) => normalize(u.email) === normalize(request.email));
  if (matching.length !== 1 || matching[0].id !== request.userId)
    fail(409, "Anagrafica assente, ambigua o cambiata");
  const user = matching[0];
  if (user.testAccount) fail(403, "Account di prova: non approvabile");
  if (user.ruolo !== "Membro") fail(409, "L'anagrafica ha già un ruolo diverso da Membro");
  const result = changeAccessRole(state, actor, { userId: user.id, ruolo: "Docente" });
  request.approvedAt = now.toISOString();
  request.approvedBy = actor.id;
  return { ...result, requestId };
}

export function rejectTeacherRegistration(state, actor, { requestId }, now = new Date()) {
  allowed(actor, ["Amministratore"]);
  const request = (state.registrationRequests || []).find((r) => r.id === requestId);
  if (!request) fail(404, "Richiesta non trovata");
  if (request.requestedRole !== "Docente") fail(409, "La richiesta non riguarda un docente");
  if (request.approvedAt || request.rejectedAt) fail(409, "Richiesta già gestita");
  request.rejectedAt = now.toISOString();
  request.rejectedBy = actor.id;
  return { requestId, rejected: true };
}
