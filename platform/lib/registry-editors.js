// Chi può modificare le anagrafiche (utenti): soltanto gli amministratori elencati qui.
// Il controllo è sul server; il browser riceve solo l'esito per nascondere i comandi.
import { rolesFor } from "../public/access-roles.js";
import { fail } from "./access.js";

export const DEFAULT_REGISTRY_EDITORS = ["Fabio Leonardi", "Giulia Scarpino"];

// "Scarpino Giulia", "GIULIA  SCARPINO" e "Giulia Scarpìno" valgono come "Giulia Scarpino".
export function normalizeName(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .sort()
    .join(" ");
}

export function registryEditors(env = process.env) {
  const list = String(env.ANAGRAFICHE_EDITORS || "")
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);
  return list.length ? list : DEFAULT_REGISTRY_EDITORS;
}

// L'autorizzazione parte dall'email dell'accesso e dalla scheda anagrafica collegata,
// non dal nome mostrato in sessione: serve una sola scheda, con ruolo amministratore.
export function canEditRegistry(state, actor, env = process.env) {
  const email = String(actor?.email || "")
    .trim()
    .toLowerCase();
  if (!email) return false;
  const users = (state?.users || []).filter(
    (u) =>
      String(u.email || "")
        .trim()
        .toLowerCase() === email,
  );
  if (users.length !== 1 || users[0].testAccount === true) return false;
  if (!rolesFor(users[0]).includes("Amministratore")) return false;
  const allowedNames = new Set(registryEditors(env).map(normalizeName));
  return allowedNames.has(normalizeName(users[0].nome));
}

export function checkRegistryEditor(state, actor, env = process.env) {
  if (!canEditRegistry(state, actor, env))
    fail(403, "Solo " + registryEditors(env).join(" e ") + " possono modificare le anagrafiche");
}

// Confronto delle anagrafiche prima/dopo un'operazione massiva (importazioni, ripristini).
// Gli account di collaudo creati dal sistema non contano.
function registryFingerprint(state) {
  return JSON.stringify(
    (state?.users || [])
      .filter((u) => u.testAccount !== true)
      .map((u) => Object.fromEntries(Object.entries(u).sort(([a], [b]) => a.localeCompare(b))))
      .sort((a, b) => String(a.id).localeCompare(String(b.id))),
  );
}

export function registryChanged(before, after) {
  return registryFingerprint(before) !== registryFingerprint(after);
}

export function checkRegistryUnchangedOrEditor(before, after, actor, env = process.env) {
  if (registryChanged(before, after)) checkRegistryEditor(before, actor, env);
}
