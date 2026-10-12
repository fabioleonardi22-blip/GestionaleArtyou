// Stato condiviso dell'interfaccia. Prima erano variabili globali di app.js riassegnate ovunque;
// ora vivono in un solo oggetto, importato dai moduli che le leggono o le modificano.
export const ui = {
  snapshot: undefined,
  activeRole: "",
  section: location.hash.slice(1) || "overview",
  signup: false,
  emailDelivery: false,
  betaEnvironment: false,
  teacherCourseId: null,
  // Primo ingresso del docente: con un solo corso si apre subito la sua scheda.
  landed: false,
  teacherAutoOpen: false,
  adminCourseId: null,
  adminCourseFocus: "",
  memberCalendarCourse: "",
  calendarMonth: new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" }).slice(0, 7),
  financeFrom: "",
  financeTo: new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" }),
  importedFrom: "",
  importedTo: "",
  // Filtri per categoria (per sezione) e per classe nelle pagine Utenti e Corsi.
  listCategory: {},
  usersClass: "",
  outgoingsFrom: "",
  outgoingsTo: "",
  // Pagina Commercialista e Live operazioni.
  accountantYear: Number(new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" }).slice(0, 4)),
  liveFilter: "all",
};

