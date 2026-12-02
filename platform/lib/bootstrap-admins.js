// Indirizzi autorizzati al bootstrap amministratore. Unica fonte per tutti i gate server:
// signupBlocked (lib/auth.js) e actorFor (lib/access.js).
// BOOTSTRAP_ADMIN_EMAILS (separati da virgola) ha la precedenza; solo se è assente o vuota
// vale il fallback legacy BOOTSTRAP_ADMIN_EMAIL (un solo indirizzo, comportamento invariato).
// Nessun indirizzo predefinito: senza variabili l'elenco è vuoto e nessuno è autorizzato.
const normalize = (value) =>
  String(value ?? "")
    .trim()
    .toLowerCase();
export function bootstrapAdminEmails(env = process.env) {
  const list = String(env.BOOTSTRAP_ADMIN_EMAILS ?? "").trim();
  const source = list ? list.split(",") : [env.BOOTSTRAP_ADMIN_EMAIL];
  return [...new Set(source.map(normalize).filter(Boolean))];
}
// Corrispondenza esatta (senza caratteri jolly), senza distinzione tra maiuscole e minuscole.
export function isBootstrapAdminEmail(email, env = process.env) {
  const normalized = normalize(email);
  return Boolean(normalized) && bootstrapAdminEmails(env).includes(normalized);
}
