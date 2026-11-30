// Regole pure dei promemoria di pagamento: nessun database, nessuna rete, nessun orologio implicito.
// Importi in centesimi (come public/dues.js). Date e orari sempre nel fuso Europe/Rome.
import { enrollmentDues, validDate } from "../public/dues.js";

export const REMINDER_DAYS = [5, 12, 20];
export const SEND_WINDOW = { fromHour: 9, toHour: 21 }; // ora di Roma: da 09:00 incluso a 21:00 escluso
export const MAX_AUTOMATIC_ATTEMPTS = 3;
export const EMAIL_PATTERN = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]{2,}$/;

// Configurazione. Tutto è spento se non esplicitamente acceso:
//   PAYMENT_REMINDERS_ENABLED=true   interruttore globale (kill switch); qualsiasi altro valore = spento
//   PAYMENT_REMINDERS_MODE=live      senza questo valore ogni invio è una simulazione (dry-run)
//   PAYMENT_REMINDERS_DEFAULT_ENABLED=true  solo così le iscrizioni senza scelta esplicita sono incluse; di default opt-in
// L'invio reale richiede inoltre EMAIL_DELIVERY_ENABLED=true e le chiavi Resend (lib/auth.js sendEmail).
export function reminderConfig(env = process.env) {
  const enabled = env.PAYMENT_REMINDERS_ENABLED === "true";
  const modeLive = env.PAYMENT_REMINDERS_MODE === "live";
  const allowlist = String(env.PAYMENT_REMINDERS_ALLOWLIST || "")
    .split(",")
    .map((v) => v.trim().toLowerCase())
    .filter(Boolean);
  const emailReady = env.EMAIL_DELIVERY_ENABLED === "true" && Boolean(env.RESEND_API_KEY && env.EMAIL_FROM);
  // In beta (ARTYOU_ENV=beta) l'invio reale è consentito solo a indirizzi esplicitamente elencati.
  const beta = env.ARTYOU_ENV === "beta";
  const liveBlockedReason = !enabled
    ? "Interruttore globale spento (PAYMENT_REMINDERS_ENABLED)"
    : !modeLive
      ? "Modalità prova: nessuna email viene inviata (PAYMENT_REMINDERS_MODE)"
      : !emailReady
        ? "Invio email non attivo o non configurato"
        : beta && !allowlist.length
          ? "Ambiente beta: serve PAYMENT_REMINDERS_ALLOWLIST per l'invio reale"
          : null;
  return {
    enabled,
    mode: liveBlockedReason ? "dry-run" : "live",
    liveBlockedReason,
    allowlist,
    beta,
    defaultAutoEnabled: env.PAYMENT_REMINDERS_DEFAULT_ENABLED === "true",
  };
}

// Orologio di Roma: data ISO, periodo (AAAA-MM), giorno e ora.
export function romeClock(now = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/Rome",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  return { date, period: date.slice(0, 7), day: Number(parts.day), hour: Number(parts.hour) };
}

// Fascia di invio automatica: solo il 5, 12 e 20 (Roma), fra le 09:00 e le 21:00.
export function scheduledSlot(clock) {
  if (!REMINDER_DAYS.includes(clock.day)) return null;
  if (clock.hour < SEND_WINDOW.fromHour || clock.hour >= SEND_WINDOW.toHour) return null;
  return { slot: String(clock.day).padStart(2, "0"), date: clock.date, period: clock.period };
}

// Prossima data di promemoria automatico a partire da ora (oggi compreso finché la fascia non è chiusa).
// `todayHandled`: oggi un promemoria automatico è già stato gestito (inviato, simulato o scartato).
export function nextReminderDate(clock, todayHandled = false) {
  const [y, m] = clock.period.split("-").map(Number);
  for (const day of REMINDER_DAYS)
    if (day > clock.day || (day === clock.day && clock.hour < SEND_WINDOW.toHour && !todayHandled))
      return `${clock.period}-${String(day).padStart(2, "0")}`;
  const next = new Date(Date.UTC(y, m, 1));
  return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}-05`;
}

const INACTIVE_USER = /^(inattiv|sospes|disattiv|cessat|archivi|cancell|eliminat|annull)/i;
const DEAD_ENROLLMENT = /^(annull|cancell|ritirat|chius|termin|rimbors)/i;
const WAIVED_ROW = /^(condon|esent|annull|cancell|gratuit|waiv)/i;
const CLOSED_COURSE = /^(chius|annull|cancell)/i;

export const isInactiveUser = (u) =>
  !u ||
  u.attivo === false ||
  u.active === false ||
  u.anonimizzato === true ||
  Boolean(u.eliminato) ||
  INACTIVE_USER.test(String(u.stato || ""));
export const isDeadEnrollment = (e) =>
  e.sospesa === true ||
  e.annullata === true ||
  e.cancellata === true ||
  e.cestinata === true ||
  DEAD_ENROLLMENT.test(String(e.stato || ""));
export const isWaivedRow = (r) =>
  r?.condonata === true ||
  r?.annullata === true ||
  r?.esente === true ||
  WAIVED_ROW.test(String(r?.stato || ""));

export const maskEmail = (email) => {
  const [name = "", domain = ""] = String(email).split("@");
  return (name.slice(0, 2) + "***@" + domain).slice(0, 190);
};
export const euro = (cents) => (cents / 100).toLocaleString("it-IT", { style: "currency", currency: "EUR" });

// Valutazione di idoneità: l'unica funzione che decide se un promemoria può esistere.
// Usata dalla pagina amministratore, dallo scheduler, dall'invio manuale e subito prima di ogni invio.
// `autoEnabled` conta solo per l'invio automatico.
export function evaluateReminder(state, enrollmentId, { today, autoEnabled = true, trigger = "auto" }) {
  const base = {
    eligible: false,
    reasons: [],
    amountCents: 0,
    totalCents: 0,
    dueDate: null,
    period: today.slice(0, 7),
    paymentStatus: "Da verificare",
  };
  const enrollment = (state.enrollments || []).find((e) => e.id === enrollmentId);
  if (!enrollment)
    return { ...base, reasons: [{ code: "enrollment_missing", label: "Iscrizione non trovata" }] };
  const user = (state.users || []).find((u) => u.id === enrollment.utente);
  const course = (state.courses || []).find((c) => c.id === enrollment.corso);
  const reasons = [];
  const add = (code, label) => reasons.push({ code, label });
  const email = String(user?.email || "").trim();
  const out = (extra = {}) => ({ ...base, reasons, enrollment, user, course, email, ...extra });

  if (isDeadEnrollment(enrollment)) add("enrollment_inactive", "Iscrizione sospesa, annullata o chiusa");
  if (!course) add("course_missing", "Corso non trovato");
  else if (course.cestinato || CLOSED_COURSE.test(String(course.stato || "")))
    add("course_closed", "Corso chiuso o cancellato");
  if (!user) add("user_missing", "Socio non trovato");
  else if (isInactiveUser(user)) add("member_inactive", "Socio non attivo");
  else if (!EMAIL_PATTERN.test(email)) add("invalid_email", "Email mancante o non valida");
  else if (
    (state.users || []).filter(
      (u) =>
        String(u.email || "")
          .trim()
          .toLowerCase() === email.toLowerCase(),
    ).length !== 1
  )
    add("ambiguous_email", "Email condivisa con un altro utente");
  if (trigger === "auto" && !autoEnabled)
    add("reminders_disabled", "Promemoria automatici disattivati per questo socio");
  if (!course || enrollment.sospesa === true) return out();

  // Quote condonate/annullate escluse prima di allocare i pagamenti, così non assorbono incassi.
  const hasPlan = Array.isArray(enrollment.scadenze);
  const live = hasPlan ? enrollment.scadenze.filter((r) => !isWaivedRow(r)) : null;
  const waivedAny = hasPlan && live.length !== enrollment.scadenze.length;
  if (hasPlan && !live.length) {
    add("fee_waived", "Quote condonate o annullate");
    return out({ paymentStatus: "Condonata" });
  }
  const report = enrollmentDues(state, hasPlan ? { ...enrollment, scadenze: live } : enrollment, today);
  if (!report.available) {
    add("plan_unavailable", report.reason || "Piano di pagamento da verificare");
    return out();
  }
  if (report.source !== "Registrato") {
    add("plan_estimated", "Piano stimato: nessuna scadenza registrata, nessun promemoria");
    return out();
  }
  const rows = report.rows.filter((r) => r.data.slice(0, 7) === base.period);
  const due = rows.reduce((n, r) => n + r.remaining, 0);
  const paymentStatus = !rows.length
    ? waivedAny
      ? "Condonata"
      : "Nessuna quota questo mese"
    : due === 0
      ? "Pagata"
      : rows.some((r) => r.paid > 0)
        ? "Parziale"
        : "Non pagata";
  if (!rows.length)
    add(
      waivedAny ? "fee_waived" : "nothing_due",
      waivedAny ? "Quota del mese condonata" : "Nessuna quota in scadenza questo mese",
    );
  else if (due === 0) add("already_paid", "Quota del mese già saldata");
  return out({
    eligible: reasons.length === 0 && due > 0,
    amountCents: due,
    totalCents: rows.reduce((n, r) => n + r.amount, 0),
    dueDate: rows.find((r) => r.remaining > 0)?.data || null,
    paymentStatus,
  });
}

// Motivi per cui una quota non è più dovuta: i promemoria in coda vengono annullati.
export const NOT_DUE_REASONS = new Set(["already_paid", "nothing_due", "fee_waived"]);

export function reminderEmail({ name, courseName, amountCents, period, dueDate, link }) {
  const month = new Date(period + "-01T12:00:00Z").toLocaleDateString("it-IT", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  return {
    subject: "Artyou · Promemoria quota di " + month,
    text:
      (name ? `Ciao ${name},` : "Ciao,") +
      `\n\nrisulta ancora da saldare ${euro(amountCents)} per ${courseName || "il tuo corso"} ` +
      `(quota di ${month}${validDate(dueDate) ? ", scadenza " + dueDate : ""}).\n\n` +
      (link ? `Puoi consultare e pagare la quota dalla tua area Artyou: ${link}\n\n` : "") +
      "Se hai già pagato nelle ultime ore, ignora questo messaggio: il pagamento verrà registrato a breve.\n",
  };
}
