import { allowed, HttpError } from "./access.js";
const normalize = (email) =>
  String(email || "")
    .trim()
    .toLowerCase();
// Ruoli attivabili con codice consegnato di persona. Il doppio ruolo è ammesso perché il riscatto
// del codice impone una nuova password e chiude ogni accesso precedente (vedi activation-codes.js).
// Il solo ruolo «Amministratore» resta escluso: si gestisce con BOOTSTRAP_ADMIN_EMAILS.
export const ACTIVATABLE_ROLES = ["Docente", "Membro", "Amministratore + Docente"];
export function activationTarget(state, actor, account, input) {
  allowed(actor, ["Amministratore"]);
  if (!account?.id || !normalize(account.email)) throw new HttpError(404, "Account non trovato");
  const users = state.users.filter((u) => normalize(u.email) === normalize(account.email));
  if (users.length !== 1 || users[0].id !== input.userId)
    throw new HttpError(409, "Anagrafica assente, ambigua o cambiata");
  if (!ACTIVATABLE_ROLES.includes(users[0].ruolo) || users[0].testAccount)
    throw new HttpError(
      403,
      "Attivazione disponibile soltanto per docenti, membri e amministratori-docenti reali",
    );
  const note = String(input.note || "").trim();
  if (note.length < 15 || note.length > 500)
    throw new HttpError(400, "Inserisci una nota di verifica da 15 a 500 caratteri");
  return { user: users[0], note };
}
