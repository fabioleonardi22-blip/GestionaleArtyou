import { accessRoles, rolesFor } from "../public/access-roles.js";
import { allowed, fail } from "./access.js";
import { checkRegistryEditor } from "./registry-editors.js";
import { randomUUID } from "node:crypto";
import { isAccountantEmail } from "./accountant-access.js";
export function changeAccessRole(state, actor, input) {
  allowed(actor, ["Amministratore"]);
  checkRegistryEditor(state, actor);
  const row = state.users.find((user) => user.id === input.userId);
  if (!row) fail(404, "Utente non trovato");
  if (!accessRoles.includes(input.ruolo)) fail(400, "Ruolo non valido");
  if (input.ruolo === "Commercialista" && !isAccountantEmail(row.email))
    fail(403, "Il ruolo Commercialista è riservato all’indirizzo autorizzato");
  if (row.id === actor.id)
    fail(409, "Usa un altro amministratore per cambiare i tuoi accessi");
  if (
    rolesFor(row).includes("Amministratore") &&
    !rolesFor({ ruolo: input.ruolo }).includes("Amministratore") &&
    !state.users.some(
      (user) => user.id !== row.id && rolesFor(user).includes("Amministratore"),
    )
  )
    fail(409, "Deve restare almeno un amministratore");
  const previous = row.ruolo;
  row.ruolo = input.ruolo;
  state.audit ??= [];
  state.audit.push({
    id: randomUUID(),
    tipo: "accesso",
    azione: "modifica ruoli",
    data: new Date().toISOString(),
    registratoDa: actor.id,
    recordId: row.id,
    previous: { ruolo: previous },
    next: { ruolo: row.ruolo },
  });
  return { userId: row.id, ruolo: row.ruolo, ruoli: rolesFor(row) };
}
