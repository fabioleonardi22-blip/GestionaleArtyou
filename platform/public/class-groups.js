// Raggruppamento di corsi e utenti per categoria (anni di improvvisazione, amatori, teatro…)
// e per classe. Condiviso da interfaccia e test.

export const CATEGORIES = [
  ["improv-1", "Impro · 1° anno"],
  ["improv-2", "Impro · 2° anno"],
  ["improv-3", "Impro · 3° anno"],
  ["amatori", "Amatori / Post triennio"],
  ["teatro", "Teatro"],
  ["altri", "Altri corsi"],
];
const LONG = {
  "improv-1": "Improvvisazione · 1° anno",
  "improv-2": "Improvvisazione · 2° anno",
  "improv-3": "Improvvisazione · 3° anno",
  amatori: "Amatori / Post triennio",
  teatro: "Teatro",
  altri: "Altri corsi",
};

export function courseCategory(course) {
  const name = String(course?.nome || "").toLowerCase(),
    year = String(course?.anno || "").trim();
  let key = "altri";
  if (name.includes("stand-up") || name.includes("standup") || name.includes("stand up")) key = "altri";
  else if (name.includes("amatori") || Number(year) > 3) key = "amatori";
  else if (name.includes("teatro") || name.includes("testo")) key = "teatro";
  else if (year === "1" || name.includes("1 anno") || name.includes("1°")) key = "improv-1";
  else if (year === "2" || name.includes("2 anno") || name.includes("2°")) key = "improv-2";
  else if (year === "3" || name.includes("3 anno") || name.includes("3°")) key = "improv-3";
  return { key, label: LONG[key] };
}

// Categoria dall'"Anno di corso" della scheda utente, usata quando non ha iscrizioni.
export function yearCategory(anno) {
  const v = String(anno || "")
    .trim()
    .toLowerCase();
  if (!v) return null;
  if (/^1\b|^1°|prim/.test(v)) return "improv-1";
  if (/^2\b|^2°|second/.test(v)) return "improv-2";
  if (/^3\b|^3°|terz/.test(v)) return "improv-3";
  if (/post|amator|^[4-9]/.test(v)) return "amatori";
  if (/teatro|testo/.test(v)) return "teatro";
  return "altri";
}

// Classi e categorie di un utente: dalle iscrizioni attive; se non ne ha, dall'anno di corso.
export function userGroups(state, user) {
  const courses = (state?.enrollments || [])
    .filter((e) => e.utente === user.id && !e.sospesa)
    .map((e) => (state.courses || []).find((c) => c.id === e.corso && !c.cestinato))
    .filter(Boolean);
  const categories = new Set(courses.map((c) => courseCategory(c).key));
  if (!categories.size) {
    const fromYear = yearCategory(user.anno);
    if (fromYear) categories.add(fromYear);
  }
  return { courses, categories };
}
