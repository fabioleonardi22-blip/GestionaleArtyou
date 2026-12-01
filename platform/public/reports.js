import { OperationError } from "./actions.js";
import { validDate, euroCents, isReferencePayment } from "./dues.js";
// Ripartizione degli incassi per metodo: ogni pagamento valido ricade in una sola classe.
// "Stripe test" è collaudo e resta escluso dagli incassi (vedi testReceived).
export function paymentMethodClass(metodo) {
  const m = String(metodo || "").trim();
  if (/^stripe[\s_-]*test$/i.test(m)) return "test";
  if (/^(stripe|paypal)\b/i.test(m)) return "electronic";
  if (/^(cash|contant)/i.test(m)) return "cash";
  return "other";
}
export function operationalReport(
  state,
  actor,
  input = {},
  todayDate = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" }),
) {
  if (!["Amministratore", "Docente"].includes(actor.ruolo))
    throw new OperationError(403, "Report riservati a amministratore e docente");
  const start = input.inizio || todayDate.slice(0, 7) + "-01",
    end = input.fine || todayDate;
  if (!validDate(start) || !validDate(end) || start > end)
    throw new OperationError(400, "Intervallo del report non valido");
  const allowedCourses = state.courses.filter(
    (c) => actor.ruolo === "Amministratore" || c.docente === actor.id,
  );
  if (input.corso && !allowedCourses.some((c) => c.id === input.corso))
    throw new OperationError(403, "Corso non accessibile");
  const inPeriod = (date) => validDate(date) && date >= start && date <= end && date <= todayDate;
  const byMethod = (list) => {
    const sums = { electronic: 0, cash: 0, other: 0 };
    for (const p of list) {
      const kind = paymentMethodClass(p.metodo);
      if (kind !== "test") sums[kind] += euroCents(p.importo);
    }
    return {
      electronicReceived: sums.electronic,
      cashReceived: sums.cash,
      otherReceived: sums.other,
    };
  };
  const courses = allowedCourses
    .filter((c) => !input.corso || c.id === input.corso)
    .map((course) => {
      const enrollments = state.enrollments.filter((e) => e.corso === course.id),
        ids = new Set(enrollments.map((e) => e.id));
      const lessons = state.lessons.filter(
        (l) => l.corso === course.id && l.stato !== "Annullata" && inPeriod(l.data),
      );
      const lessonIds = new Set(lessons.map((l) => l.id));
      let invalidPayments = 0;
      const payments = state.payments.filter((p) => {
        if (!ids.has(p.iscrizione) || isReferencePayment(p)) return false;
        if (!validDate(p.data) || euroCents(p.importo) === null) {
          invalidPayments++;
          return false;
        }
        return inPeriod(p.data);
      });
      const rows = state.attendance.filter((a) => lessonIds.has(a.lezione));
      const seen = new Set(),
        marks = new Map();
      let invalidAttendance = 0;
      for (const row of rows) {
        const key = row.lezione + "|" + row.iscrizione,
          e = enrollments.find((e) => e.id === row.iscrizione),
          l = lessons.find((l) => l.id === row.lezione);
        if (
          !e ||
          typeof row.presente !== "boolean" ||
          seen.has(key) ||
          (validDate(e.inizio) && e.inizio > l.data)
        ) {
          invalidAttendance++;
          marks.delete(key);
          seen.add(key);
          continue;
        }
        seen.add(key);
        marks.set(key, row.presente);
      }
      const students = enrollments.map((e) => {
        let present = 0,
          absent = 0,
          unmarked = 0,
          unknownDates = 0;
        for (const lesson of lessons) {
          const key = lesson.id + "|" + e.id;
          if (marks.has(key)) {
            if (marks.get(key)) present++;
            else absent++;
          } else if (!validDate(e.inizio)) {
            unknownDates++;
          } else if (e.inizio <= lesson.data) {
            unmarked++;
          }
        }
        return {
          id: e.id,
          nome: state.users.find((u) => u.id === e.utente)?.nome || "Allievo da verificare",
          sospesa: Boolean(e.sospesa),
          present,
          absent,
          unmarked,
          unknownDates,
          attendancePercent: present + absent ? Math.round((100 * present) / (present + absent)) : null,
          received: payments
            .filter((p) => p.iscrizione === e.id && paymentMethodClass(p.metodo) !== "test")
            .reduce((n, p) => n + euroCents(p.importo), 0),
          ...byMethod(payments.filter((p) => p.iscrizione === e.id)),
          testReceived: payments
            .filter((p) => p.iscrizione === e.id && paymentMethodClass(p.metodo) === "test")
            .reduce((n, p) => n + euroCents(p.importo), 0),
        };
      });
      return {
        id: course.id,
        nome: course.nome,
        sede: course.sede || "Da verificare",
        docente: state.users.find((u) => u.id === course.docente)?.nome || "Da assegnare",
        currentEnrollments: enrollments.filter((e) => !e.sospesa).length,
        lessons: lessons.length,
        received: students.reduce((n, s) => n + s.received, 0),
        electronicReceived: students.reduce((n, s) => n + s.electronicReceived, 0),
        cashReceived: students.reduce((n, s) => n + s.cashReceived, 0),
        otherReceived: students.reduce((n, s) => n + s.otherReceived, 0),
        testReceived: students.reduce((n, s) => n + s.testReceived, 0),
        present: students.reduce((n, s) => n + s.present, 0),
        absent: students.reduce((n, s) => n + s.absent, 0),
        unmarked: students.reduce((n, s) => n + s.unmarked, 0),
        unknownDates: students.reduce((n, s) => n + s.unknownDates, 0),
        invalidPayments,
        invalidAttendance,
        students,
      };
    });
  return {
    inizio: start,
    fine: end,
    asOf: todayDate,
    partial: Boolean(state.importMetadata && state.importMetadata.iscrizioniComplete !== true),
    courses,
    totals: {
      courses: courses.length,
      lessons: courses.reduce((n, c) => n + c.lessons, 0),
      received: courses.reduce((n, c) => n + c.received, 0),
      electronicReceived: courses.reduce((n, c) => n + c.electronicReceived, 0),
      cashReceived: courses.reduce((n, c) => n + c.cashReceived, 0),
      otherReceived: courses.reduce((n, c) => n + c.otherReceived, 0),
      testReceived: courses.reduce((n, c) => n + c.testReceived, 0),
      invalidPayments: courses.reduce((n, c) => n + c.invalidPayments, 0),
      invalidAttendance: courses.reduce((n, c) => n + c.invalidAttendance, 0),
    },
  };
}
export function reportCSV(report, kind = "courses") {
  const cell = (value) =>
    '"' +
    String(value ?? "")
      .replace(/^[\s\u0000-\u001f]*[=+@-]/, "'$&")
      .replaceAll('"', '""') +
    '"';
  const headers =
    kind === "students"
      ? [
          "Dal",
          "Al",
          "Corso",
          "Sede",
          "Allievo",
          "Sospesa oggi",
          "Presenze registrate",
          "Assenze registrate",
          "Non compilate o da verificare",
          "Date iscrizione mancanti",
          "Presenze % su registrate",
          "Incassi corsi EUR",
          "Pagamenti Stripe test EUR",
        ]
      : [
          "Dal",
          "Al",
          "Corso",
          "Sede",
          "Docente",
          "Iscrizioni attive oggi",
          "Lezioni nel periodo",
          "Presenze registrate",
          "Assenze registrate",
          "Non compilate o da verificare",
          "Incassi corsi EUR",
          "Pagamenti elettronici Stripe+PayPal EUR",
          "Pagamenti contanti EUR",
          "Altri metodi non classificati EUR",
          "Pagamenti Stripe test EUR",
          "Pagamenti da verificare",
          "Presenze da verificare",
        ];
  const rows =
    kind === "students"
      ? report.courses.flatMap((c) =>
          c.students.map((s) => [
            report.inizio,
            report.fine,
            c.nome,
            c.sede,
            s.nome,
            s.sospesa ? "Sì" : "No",
            s.present,
            s.absent,
            s.unmarked,
            s.unknownDates,
            s.attendancePercent ?? "Da verificare",
            (s.received / 100).toFixed(2),
            (s.testReceived / 100).toFixed(2),
          ]),
        )
      : report.courses.map((c) => [
          report.inizio,
          report.fine,
          c.nome,
          c.sede,
          c.docente,
          c.currentEnrollments,
          c.lessons,
          c.present,
          c.absent,
          c.unmarked,
          (c.received / 100).toFixed(2),
          (c.electronicReceived / 100).toFixed(2),
          (c.cashReceived / 100).toFixed(2),
          (c.otherReceived / 100).toFixed(2),
          (c.testReceived / 100).toFixed(2),
          c.invalidPayments,
          c.invalidAttendance,
        ]);
  const metadata = ["Dati fino al", "Copertura archivio"];
  const coverage = report.partial
    ? "Parziale: importazione da riconciliare"
    : "Dati registrati: completezza presenze da verificare";
  return (
    "\uFEFF" +
    [[...metadata, ...headers], ...rows.map((row) => [report.asOf, coverage, ...row])]
      .map((row) => row.map(cell).join(";"))
      .join("\r\n") +
    "\r\n"
  );
}
