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
  if (!session?.user?.emailVerified) fail(401, "Accedi con un account verificato");
  if (
    state.users.length === 0 &&
    process.env.BOOTSTRAP_ADMIN_EMAIL &&
    session.user.email.trim().toLowerCase() === process.env.BOOTSTRAP_ADMIN_EMAIL.trim().toLowerCase()
  )
    return {
      id: "bootstrap",
      nome: "Amministratore iniziale",
      email: session.user.email,
      ruolo: "Amministratore",
    };
  const users = state.users.filter(
    (u) => u.email?.trim().toLowerCase() === session.user.email.trim().toLowerCase(),
  );
  if (users.length !== 1) fail(403, "Account non presente o ambiguo nell’anagrafica");
  return users[0];
}
export function allowed(actor, roles) {
  if (!roles.includes(actor.ruolo)) fail(403, "Operazione non consentita per questo ruolo");
}
export function visibleState(state, actor) {
  if (actor.ruolo === "Amministratore") return state;
  const ownCourses = new Set(state.enrollments.filter((e) => e.utente === actor.id).map((e) => e.corso));
  const courses = state.courses
    .filter((c) =>
      actor.ruolo === "Docente"
        ? c.docente === actor.id
        : (c.stato === "Pubblicato" && !c.cestinato) || ownCourses.has(c.id),
    )
    .map((c) => {
      const projected = {
        ...c,
        docenteNome: state.users.find((u) => u.id === c.docente)?.nome || c.docenteFonte || "",
      };
      if (c.readOnly && Number.isInteger(c.postiRimanentiFonte) && c.postiRimanentiFonte >= 0)
        projected.disponibilita = { rimanenti: c.postiRimanentiFonte, fonte: "Export InfinityMundi" };
      else if (!state.importMetadata || state.importMetadata.iscrizioniComplete === true)
        projected.disponibilita = {
          rimanenti: Math.max(
            0,
            Number(c.posti) - state.enrollments.filter((e) => e.corso === c.id && !e.sospesa).length,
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
      enrollmentsComplete: !state.importMetadata || state.importMetadata.iscrizioniComplete === true,
      attendanceComplete: state.importMetadata?.presenzeComplete === true,
    },
    membershipPayments: (state.membershipPayments || []).filter((p) =>
      state.memberships.some((m) => m.id === p.tessera && m.utente === actor.id),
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
              ...(actor.ruolo === "Docente" && u.email ? { email: u.email } : {}),
            },
      ),
    courses,
    enrollments,
    lessons,
    attendance: state.attendance.filter((a) => lessonIds.has(a.lezione) && enrollmentIds.has(a.iscrizione)),
    payments: state.payments.filter((p) => enrollmentIds.has(p.iscrizione)),
    memberships: state.memberships.filter((m) => m.utente === actor.id),
    campaigns: state.campaigns.filter(
      (c) =>
        c.stato === "Pubblicata" ||
        state.memberships.some((m) => m.utente === actor.id && m.campagna === c.id),
    ),
    documentRequirements: (state.documentRequirements || []).filter((r) => r.attivo !== false),
    documents: (state.documents || []).filter((d) => d.utente === actor.id).map(({ blobPath, ...d }) => d),
  };
}
export function checkTeacherCourse(state, actor, courseId) {
  allowed(actor, ["Docente", "Amministratore"]);
  if (actor.ruolo === "Docente" && !state.courses.some((c) => c.id === courseId && c.docente === actor.id))
    fail(403, "Corso non assegnato al docente");
}
export function checkOrigin(req, expected) {
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && req.headers.origin !== expected)
    fail(403, "Origine richiesta non consentita");
}
