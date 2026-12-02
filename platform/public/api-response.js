export function parseApiResponse(raw, ok, status) {
  let data = {};
  let validJson = true;
  if (raw) {
    try {
      data = JSON.parse(raw);
    } catch {
      validJson = false;
    }
  }
  if (!ok) {
    throw Error(
      (validJson && (data.error?.message || (typeof data.error === "string" ? data.error : "") || data.message)) ||
        (status >= 500
          ? "Servizio temporaneamente non disponibile. Riprova tra poco."
          : "Operazione non riuscita"),
    );
  }
  if (!validJson)
    throw Error("Il server ha restituito una risposta non valida. Riprova tra poco.");
  if (!data || typeof data !== "object" || Array.isArray(data))
    throw Error("Il server ha restituito una risposta non valida. Riprova tra poco.");
  return data;
}
