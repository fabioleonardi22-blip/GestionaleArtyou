// Account dedicati alla consultazione contabile. L'elenco è ristretto e può essere
// sostituito da ACCOUNTANT_EMAILS in ambiente senza aprire la registrazione pubblica.
const DEFAULT_ACCOUNTANT_EMAILS = ["chianeseagn@yahoo.it"];

export function accountantEmails(env = process.env) {
  const configured = String(env.ACCOUNTANT_EMAILS || "").trim();
  return (configured ? configured.split(",") : DEFAULT_ACCOUNTANT_EMAILS)
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
}

export function isAccountantEmail(email, env = process.env) {
  const normalized = String(email || "").trim().toLowerCase();
  return Boolean(normalized) && accountantEmails(env).includes(normalized);
}
