// Scritture della pagina Commercialista sul server: solo amministratori.
// La logica è condivisa con la preview in public/rendiconto.js.
import { randomUUID } from "node:crypto";
import { allowed, fail } from "./access.js";
import { applyRendicontoAction, otherMovementProblem, settingsProblem } from "../public/rendiconto.js";

export function rendicontoAction(state, actor, input) {
  allowed(actor, ["Amministratore"]);
  try {
    return applyRendicontoAction(state, actor, input, randomUUID);
  } catch (error) {
    fail(400, error?.message || "Dati non validi");
  }
}

// Validazione per importazione e ripristino dei backup.
export function validateRendicontoData(raw) {
  const movements = raw.otherMovements === undefined ? [] : raw.otherMovements;
  if (!Array.isArray(movements)) fail(400, "Altri movimenti non validi");
  const ids = new Set();
  for (const r of movements) {
    if (!r || typeof r.id !== "string" || !r.id || ids.has(r.id)) fail(400, "ID altri movimenti non valido");
    ids.add(r.id);
    const problem = otherMovementProblem(r);
    if (problem) fail(400, "Altro movimento non valido: " + problem);
  }
  const settings = raw.rendicontoSettings;
  if (settings !== undefined) {
    const problem = settingsProblem(settings);
    if (problem) fail(400, problem);
  }
  return {
    otherMovements: structuredClone(movements),
    ...(settings !== undefined ? { rendicontoSettings: structuredClone(settings) } : {}),
  };
}
