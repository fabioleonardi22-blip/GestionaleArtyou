import { portalOriginFor } from "../public/portal-origin.js";
import { selectActor } from "../public/access-roles.js";
export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
export const fail = (status, message) => {
  throw new HttpError(status, message);
};
export function actorFor(state, session) {
  const email = String(session?.user?.email || "")
    .trim()
    .toLowerCase();
  const bootstrapEmail = String(process.env.BOOTSTRAP_ADMIN_EMAIL || "")
    .trim()
    .toLowerCase();
  const betaBootstrap =
    process.env.ARTYOU_ENV === "beta" &&
    bootstrapEmail &&
    email === bootstrapEmail;
  if (!session?.user) fail(401, "Accedi");
  if (!session.user.emailVerified && !betaBootstrap)
    fail(
      401,
      process.env.EMAIL_DELIVERY_ENABLED === "true"
        ? "Conferma la tua email con il link che ti abbiamo inviato, poi accedi"
        : "Account in attesa di attivazione: chiedi all’amministrazione il codice e inseriscilo in «Ho ricevuto un codice di attivazione».",
    );
  const matching = state.users.filter(u => u.email?.trim().toLowerCase() === email);
  if(betaBootstrap && matching.length === 1 && matching[0].ruolo === 'Amministratore + Docente') {
    try { return selectActor(matching[0], session.requestedRole); } catch(error) { fail(403,error.message); }
  }
  if (
    process.env.ARTYOU_ENV === "beta" &&
    bootstrapEmail &&
    email === bootstrapEmail
  )
    return {
      id: "bootstrap-beta",
      nome: "Amministratore Beta",
      email: session.user.email,
      ruolo: "Amministratore",
    };
  if (state.users.length === 0 && bootstrapEmail && email === bootstrapEmail)
    return {
      id: "bootstrap",
      nome: "Amministratore iniziale",
      email: session.user.email,
      ruolo: "Amministratore",
    };
  const users = state.users.filter(
    (u) => u.email?.trim().toLowerCase() === email,
  );
  if (users.length !== 1)
    fail(403, "Account non presente o ambiguo nell’anagrafica");
  try {
    return selectActor(users[0], session.requestedRole);
  } catch (error) {
    fail(403, error.message);
  }
}
export function allowed(actor, roles) {
  if (!roles.includes(actor.ruolo))
    fail(403, "Operazione non consentita per questo ruolo");
}
export function visibleState(state, actor) {
  if (actor.ruolo === "Commercialista") {
    // Proiezione contabile: nessuna email, telefono, documento o dato di contatto.
    return {
      users: (state.users || []).map(({ id, nome }) => ({ id, nome })),
      courses: (state.courses || []).map(({ id, nome }) => ({ id, nome })),
      enrollments: (state.enrollments || []).map(({ id, utente, corso }) => ({ id, utente, corso })),
      memberships: (state.memberships || []).map(({ id, utente }) => ({ id, utente })),
      payments: structuredClone(state.payments || []),
      membershipPayments: structuredClone(state.membershipPayments || []),
      expenses: structuredClone(state.expenses || []),
      transfers: structuredClone(state.transfers || []),
      refunds: structuredClone(state.refunds || []),
      ledger: structuredClone(state.ledger || []),
      otherMovements: structuredClone(state.otherMovements || []),
      rendicontoSettings: structuredClone(state.rendicontoSettings || {}),
    };
  }
  if (actor.ruolo === "Amministratore") {
    if (!state.activationCodes) return state;
    const { activationCodes, ...rest } = state;
    return rest;
  }
  const ownCourses = new Set(
    state.enrollments.filter((e) => e.utente === actor.id).map((e) => e.corso),
  );
  const courses = state.courses
    .filter((c) =>
      actor.ruolo === "Docente"
        ? c.docente === actor.id
        : (c.stato === "Pubblicato" && !c.cestinato) || ownCourses.has(c.id),
    )
    .map((c) => {
      const projected = {
        ...c,
        docenteNome:
          state.users.find((u) => u.id === c.docente)?.nome ||
          c.docenteFonte ||
          "",
      };
      if (
        c.readOnly &&
        Number.isInteger(c.postiRimanentiFonte) &&
        c.postiRimanentiFonte >= 0
      )
        projected.disponibilita = {
          rimanenti: c.postiRimanentiFonte,
          fonte: "Export InfinityMundi",
        };
      else if (
        !state.importMetadata ||
        state.importMetadata.iscrizioniComplete === true
      )
        projected.disponibilita = {
          rimanenti: Math.max(
            0,
            Number(c.posti) -
              state.enrollments.filter((e) => e.corso === c.id && !e.sospesa)
                .length,
          ),
          fonte: "Archivio verificato",
        };
      else projected.disponibilita = null;
      return projected;
    });
  const courseIds = new Set(courses.map((c) => c.id));
  const enrollments = state.enrollments.filter((e) =>
    actor.ruolo === "Docente" ? courseIds.has(e.corso) : e.utente === actor.id,
  );
  const enrollmentIds = new Set(enrollments.map((e) => e.id));
  const enrolledCourses = new Set(enrollments.map((e) => e.corso));
  const lessons = state.lessons.filter((l) =>
    (actor.ruolo === "Docente" ? courseIds : enrolledCourses).has(l.corso),
  );
  const lessonIds = new Set(lessons.map((l) => l.id));
  const studentIds = new Set(enrollments.map((e) => e.utente));
  studentIds.add(actor.id);
  return {
    sourceCoverage: {
      updatedAt: state.importMetadata?.ultimoAggiornamento || null,
      enrollmentsComplete:
        !state.importMetadata ||
        state.importMetadata.iscrizioniComplete === true,
      attendanceComplete: state.importMetadata?.presenzeComplete === true,
    },
    membershipPayments: (state.membershipPayments || []).filter((p) =>
      state.memberships.some(
        (m) => m.id === p.tessera && m.utente === actor.id,
      ),
    ),
    users: state.users
      .filter((u) => studentIds.has(u.id))
      .map((u) =>
        u.id === actor.id
          ? { ...u }
          : {
              id: u.id,
              nome: u.nome,
              ruolo: u.ruolo,
              anno: u.anno,
              // Il docente vede l'email degli allievi dei propri corsi (Dettaglio Iscrizione).
              ...(actor.ruolo === "Docente" && u.email ? { email: u.email } : {}),
            },
      ),
    courses,
    enrollments,
    lessons,
    attendance: state.attendance.filter(
      (a) => lessonIds.has(a.lezione) && enrollmentIds.has(a.iscrizione),
    ),
    payments: state.payments.filter((p) => enrollmentIds.has(p.iscrizione)),
    memberships: state.memberships.filter((m) => m.utente === actor.id),
    // Il docente vede solo i propri contratti di collaborazione e le relative ricevute.
    contracts:
      actor.ruolo === "Docente"
        ? (state.contracts || []).filter((c) => c.docente === actor.id).map(({ ...c }) => c)
        : [],
    campaigns: state.campaigns.filter(
      (c) =>
        c.stato === "Pubblicata" ||
        state.memberships.some(
          (m) => m.utente === actor.id && m.campagna === c.id,
        ),
    ),
    documentRequirements: (state.documentRequirements || []).filter(
      (r) => r.attivo !== false,
    ),
    documents: (state.documents || [])
      .filter((d) => d.utente === actor.id)
      .map(({ blobPath, ...d }) => d),
  };
}
export function checkTeacherCourse(state, actor, courseId) {
  allowed(actor, ["Docente", "Amministratore"]);
  if (
    actor.ruolo === "Docente" &&
    !state.courses.some((c) => c.id === courseId && c.docente === actor.id)
  )
    fail(403, "Corso non assegnato al docente");
}
export function applicationOrigins(env = process.env) {
  const values = [
    env.APP_ORIGIN,
    portalOriginFor(env),
    ...(env.ADDITIONAL_APP_ORIGINS || "").split(","),
  ]
    .filter(Boolean)
    .map((v) => v.trim())
    .filter(Boolean);
  for (const value of values) {
    let url;
    try {
      url = new URL(value);
    } catch {
      fail(503, "Origini applicazione non valide");
    }
    if (
      value.includes("*") ||
      url.origin !== value ||
      !(
        url.protocol === "https:" ||
        (url.protocol === "http:" &&
          ["localhost", "127.0.0.1"].includes(url.hostname))
      )
    )
      fail(503, "Origini applicazione non valide");
  }
  return [...new Set(values)];
}
export function checkOrigin(req, expected) {
  const origins = Array.isArray(expected) ? expected : [expected];
  if (
    !["GET", "HEAD", "OPTIONS"].includes(req.method) &&
    (!req.headers.origin || !origins.includes(req.headers.origin))
  )
    fail(403, "Origine richiesta non consentita");
}
