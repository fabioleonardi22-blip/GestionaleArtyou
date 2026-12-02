import { accessRoles, rolesFor } from "./access-roles.js";
export const labels = {
  nome: "Nome completo",
  email: "Email",
  ruolo: "Ruolo",
  anno: "Anno di corso",
  corsoRichiesto: "Corso richiesto",
  telefono: "Telefono",
  taglia: "Taglia maglietta",
  sede: "Sede",
  posti: "Capienza",
  tessera: "Richiede tessera",
  descrizione: "Descrizione",
  inizio: "Data inizio",
  fine: "Data fine",
  orario: "Orario",
  mensile: "Prezzo mensile (€)",
  treRate: "Importo di ciascuna delle 3 rate (€)",
  annuale: "Prezzo annuale (€)",
  speciale: "Prezzo speciale una tantum (€)",
  giorni: "Giorni",
  stato: "Stato",
  docente: "Docente",
  importo: "Quota tessera associativa (€)",
  valuta: "Valuta",
  utente: "Allievo",
  campagna: "Campagna",
  numero: "Numero tessera",
  corso: "Corso",
  piano: "Piano di pagamento",
  sospesa: "Iscrizione sospesa",
  data: "Data lezione",
  metodo: "Metodo",
  registratoDa: "Registrato da",
  iscrizione: "Iscrizione",
  occupatiFonte: "Iscritti nell’export",
};
export const options = {
  ruolo: accessRoles,
  taglia: ["", "XS", "S", "M", "L", "XL", "XXL"],
  piano: ["Mensile", "Annuale (3 rate)", "Annuale (1 rata)", "Prezzo speciale"],
  valuta: ["EUR"],
};
export const relationKinds = {
  utente: "users",
  docente: "users",
  corsoRichiesto: "courses",
  corso: "courses",
  campagna: "campaigns",
  iscrizione: "enrollments",
  registratoDa: "users",
  lezione: "lessons",
};
export function referenceOptions(state, key) {
  const kind = relationKinds[key];
  return (state[kind] || [])
    .filter((r) => key !== "docente" || rolesFor(r).includes("Docente"))
    .filter((r) => !["corso", "corsoRichiesto"].includes(key) || r.readOnly !== true)
    .map((r) => ({
      value: r.id,
      label:
        kind === "courses"
          ? `${r.nome} · ${r.sede}`
          : kind === "enrollments"
            ? `${state.users.find((u) => u.id === r.utente)?.nome || r.utente} · ${state.courses.find((c) => c.id === r.corso)?.nome || r.corso}`
            : kind === "lessons"
              ? `${state.courses.find((c) => c.id === r.corso)?.nome || r.corso} · ${r.data}`
              : r.nome || r.id,
    }));
}
export function formatValue(state, key, value) {
  if (value === null || value === undefined) return "Da verificare";
  if (relationKinds[key])
    return (
      referenceOptions(state, key).find((r) => r.value === value)?.label ||
      value ||
      "Da assegnare"
    );
  if (typeof value === "boolean") return value ? "Sì" : "No";
  if (typeof value === "object") return JSON.stringify(value, null, 2);
  return String(value);
}
export function calendarFile(lessons, courses) {
  const escape = (s) =>
    String(s || "")
      .replaceAll("\\", "\\\\")
      .replaceAll("\n", "\\n")
      .replaceAll("\r", "")
      .replaceAll(",", "\\,")
      .replaceAll(";", "\\;");
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Artyou//Calendario//IT",
  ];
  for (const l of lessons) {
    const c = courses.find((c) => c.id === l.corso);
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(l.data) ||
      !c ||
      Number.isNaN(Date.parse(l.data + "T12:00:00Z")) ||
      new Date(l.data + "T12:00:00Z").toISOString().slice(0, 10) !== l.data
    )
      continue;
    lines.push(
      "BEGIN:VEVENT",
      "UID:" + escape(l.id) + "@artyou",
      "DTSTAMP:" +
        new Date()
          .toISOString()
          .replace(/[-:]/g, "")
          .replace(/\.\d{3}/, ""),
      "DTSTART;VALUE=DATE:" + l.data.replaceAll("-", ""),
      "SUMMARY:" + escape(c.nome),
      "LOCATION:" + escape(c.sede),
      "DESCRIPTION:" +
        escape("Orario del corso: " + (c.orario || "da verificare")),
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return lines.join("\r\n") + "\r\n";
}
