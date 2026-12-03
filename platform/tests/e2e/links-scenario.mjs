// Scenario completo sui collegamenti tra amministrazione, docenti, allievi e calendario delle lezioni.
// Gira contro un server di PROVA (mai la produzione): crea utenti, corso, iscrizione, lezioni,
// presenze e pagamenti fittizi e controlla che ogni ruolo veda e possa fare solo ciò che deve.
//   BASE=http://localhost:4002 ADMIN_EMAIL=a@example.test PASSWORD=... node tests/e2e/links-scenario.mjs
// Gli account sintetici vengono attivati tramite il flusso applicativo con codice monouso.
// e completa il flusso di attivazione amministrativa in ambiente isolato.
// L'amministratore di prova crea utenti: sul server di prova impostare ANAGRAFICHE_EDITORS con il suo nome.

const BASE = process.env.BASE || "http://localhost:4002";
const PASSWORD = process.env.PASSWORD || "password-di-prova-123";
const results = [];
const check = (label, ok, extra = "") => {
  results.push({ ok: Boolean(ok), label });
  console.log(`${ok ? "✔" : "✘"} ${label}${extra ? " · " + extra : ""}`);
};

// Il login è limitato (protezione contro i tentativi ripetuti): tra un accesso e l'altro si aspetta.
let lastLogin = 0;
async function session(email) {
  const wait = lastLogin + 11000 - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastLogin = Date.now();
  const res = await fetch(BASE + "/api/auth/sign-in/email", {
    method: "POST",
    headers: { Origin: BASE, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  const cookie = (res.headers.getSetCookie?.() || []).map((c) => c.split(";")[0]).join("; ");
  if (!res.ok) throw Error("login " + email + ": " + res.status);
  const call = async (path, body) => {
    const r = await fetch(BASE + "/api/" + path, {
      method: body === undefined ? "GET" : "POST",
      headers: { Origin: BASE, Cookie: cookie, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await r.json().catch(() => ({}));
    return { status: r.status, data };
  };
  return { call, state: async () => { const result = await call("state"); if (result.status !== 200 || !result.data?.state) throw Error("state " + email + ": HTTP " + result.status + " · " + (result.data?.error || "risposta non valida")); return result.data; } };
}
async function signup(email, name) {
  const res = await fetch(BASE + "/api/auth/sign-up/email", {
    method: "POST",
    headers: { Origin: BASE, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: PASSWORD, name }),
  });
  if (!res.ok) throw Error("signup " + email + ": " + res.status + " · " + (await res.text()).slice(0, 180));
}

const tag = Date.now().toString(36);
const admin = await session(process.env.ADMIN_EMAIL || "a@example.test");
const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
const year = Number(today.slice(0, 4)) - (Number(today.slice(5, 7)) < 9 ? 1 : 0);
const season = { inizio: `${year}-09-01`, fine: `${year + 1}-06-30` };

// 1. Amministrazione: crea docente, allievo, corso assegnato al docente, iscrizione.
const t = {
  id: "doc-" + tag,
  nome: "Docente Prova " + tag,
  email: `doc-${tag}@example.test`,
  ruolo: "Docente",
  anno: "",
  telefono: "",
  taglia: "M",
};
const s = {
  id: "all-" + tag,
  nome: "Allievo Prova " + tag,
  email: `all-${tag}@example.test`,
  ruolo: "Membro",
  anno: "1",
  telefono: "333",
  taglia: "M",
};
for (const u of [t, s])
  check(
    `Admin crea ${u.ruolo.toLowerCase()} ${u.nome}`,
    (await admin.call("records/users", { record: u })).status === 200,
  );
const dup = await admin.call("records/users", { record: { ...s, id: "altro-" + tag } });
check("Admin: email duplicata rifiutata", dup.status === 409, dup.data.error);
const course = {
  id: "corso-" + tag,
  nome: "Corso Prova " + tag,
  sede: "Sede Prova",
  anno: "1",
  posti: 10,
  tessera: false,
  descrizione: "Corso fittizio dello scenario",
  ...season,
  orario: "20:00",
  mensile: 80,
  treRate: 210,
  annuale: 600,
  giorni: "Gio",
  stato: "Pubblicato",
  docente: t.id,
};
check(
  "Admin crea corso assegnato al docente",
  (await admin.call("records/courses", { record: course })).status === 200,
);
const badTeacher = await admin.call("records/courses", {
  record: { ...course, id: "x-" + tag, docente: s.id },
});
check(
  "Admin: un allievo non può essere docente di un corso",
  badTeacher.status === 400,
  badTeacher.data.error,
);
const enrollment = {
  id: "iscr-" + tag,
  utente: s.id,
  corso: course.id,
  piano: "Mensile",
  inizio: season.inizio,
  sospesa: false,
};
const en = await admin.call("records/enrollments", { record: enrollment });
check("Admin iscrive l'allievo al corso", en.status === 200, en.data.error);

// Un secondo docente con un proprio corso: serve a provare che il primo non lo vede né lo modifica,
// anche su un database di prova vuoto.
const otherTeacher = {
  ...t,
  id: "doc2-" + tag,
  nome: "Altro Docente " + tag,
  email: `doc2-${tag}@example.test`,
};
await admin.call("records/users", { record: otherTeacher });
await admin.call("records/courses", {
  record: { ...course, id: "corso2-" + tag, nome: "Altro Corso " + tag, docente: otherTeacher.id },
});

// Registrazione e attivazione: riproduce il flusso reale con codici monouso,
// usando esclusivamente account sintetici e il database usa-e-getta della CI.
async function registerAndActivate(user) {
  await signup(user.email, user.nome);
  const pending = await admin.call("pending-access");
  if (pending.status !== 200) throw Error("pending-access: HTTP " + pending.status);
  const account = pending.data.rows?.find((row) => row.email === user.email);
  if (!account) throw Error("account sintetico non presente tra quelli in attesa di attivazione: " + user.email);
  const issued = await admin.call("activate-access", {
    accountId: account.accountId,
    userId: user.id,
    note: "Verifica identità sintetica per collaudo automatizzato",
  });
  const activation = issued.data.result || issued.data;
  if (issued.status !== 200 || !activation.code)
    throw Error("activate-access " + user.email + ": HTTP " + issued.status + " · " + (issued.data.error || "codice non generato"));
  const redeemed = await fetch(BASE + "/api/redeem-activation", {
    method: "POST",
    headers: { Origin: BASE, "Content-Type": "application/json" },
    body: JSON.stringify({
      email: user.email,
      code: activation.code,
      newPassword: PASSWORD,
      confirmPassword: PASSWORD,
    }),
  });
  const result = await redeemed.json().catch(() => ({}));
  if (!redeemed.ok || !result.activated)
    throw Error("redeem-activation " + user.email + ": HTTP " + redeemed.status + " · " + (result.error || "attivazione non completata"));
}
await registerAndActivate(t);
await registerAndActivate(s);
const teacher = await session(t.email);
const student = await session(s.email);

// 2. Docente: vede solo il suo corso, crea il calendario.
let ts = await teacher.state();
check(
  "Docente vede il corso assegnato",
  ts.state.courses.some((c) => c.id === course.id),
);
check(
  "Docente NON vede corsi di altri docenti",
  ts.state.courses.every((c) => c.docente === t.id),
  ts.state.courses.length + " corsi",
);
check(
  "Docente vede l'iscrizione del suo allievo",
  ts.state.enrollments.some((e) => e.id === enrollment.id),
);
const seenStudent = ts.state.users.find((u) => u.id === s.id);
// Dal commit e38d77d il docente vede l'email degli allievi dei propri corsi (Dettaglio Iscrizione); il telefono resta nascosto.
check(
  "Docente vede nome ed email dell'allievo del proprio corso ma non il telefono",
  seenStudent && seenStudent.email === s.email && !seenStudent.telefono,
);
const series = await teacher.call("calendar", {
  action: "series",
  corso: course.id,
  inizio: season.inizio,
  fine: `${year}-10-31`,
  giorno: 4,
});
check(
  "Docente crea serie settimanale (giovedì)",
  series.status === 200 && series.data.result?.create > 0,
  `${series.data.result?.create} lezioni`,
);
const again = await teacher.call("calendar", {
  action: "series",
  corso: course.id,
  inizio: season.inizio,
  fine: `${year}-10-31`,
  giorno: 4,
});
check(
  "Ripetere la serie non crea duplicati",
  again.data.result?.create === 0,
  `${again.data.result?.esistenti} già presenti`,
);
const otherCourse = (await admin.state()).state.courses.find((c) => c.docente && c.docente !== t.id);
const foreign = await teacher.call("calendar", {
  action: "series",
  corso: otherCourse.id,
  inizio: season.inizio,
  fine: `${year}-10-31`,
  giorno: 2,
});
check("Docente NON può creare lezioni in un corso non suo", foreign.status === 403, foreign.data.error);
const outside = await teacher.call("calendar", {
  action: "series",
  corso: course.id,
  inizio: `${year - 1}-01-01`,
  fine: `${year - 1}-02-01`,
  giorno: 4,
});
check("Lezioni fuori dal periodo del corso rifiutate", outside.status === 400, outside.data.error);

ts = await teacher.state();
const lessons = ts.state.lessons
  .filter((l) => l.corso === course.id)
  .sort((a, b) => a.data.localeCompare(b.data));
check(
  "Le lezioni create sono tutte di giovedì",
  lessons.every((l) => new Date(l.data + "T12:00:00Z").getUTCDay() === 4),
);

// 3. Docente: presenze e pagamenti.
const att = await teacher.call("attendance", {
  lezione: lessons[0].id,
  iscrizione: enrollment.id,
  presente: true,
});
check("Docente registra la presenza dell'allievo", att.status === 200, att.data.error);
const att2 = await teacher.call("attendance", {
  lezione: lessons[1].id,
  iscrizione: enrollment.id,
  presente: false,
});
check("Docente registra un'assenza", att2.status === 200);
const adminState0 = (await admin.state()).state;
const foreignEnrollment = adminState0.enrollments.find((e) => e.corso === otherCourse.id);
const foreignLesson = adminState0.lessons.find((l) => l.corso === otherCourse.id);
if (foreignLesson && foreignEnrollment) {
  const fa = await teacher.call("attendance", {
    lezione: foreignLesson.id,
    iscrizione: foreignEnrollment.id,
    presente: true,
  });
  check("Docente NON può segnare presenze in corsi non suoi", fa.status === 403, fa.data.error);
}
const mismatch = await teacher.call("attendance", {
  lezione: lessons[2].id,
  iscrizione: foreignEnrollment?.id || "x",
  presente: true,
});
check("Presenza con iscrizione di un altro corso rifiutata", mismatch.status >= 400, mismatch.data.error);
const pay = await teacher.call("payment", {
  iscrizione: enrollment.id,
  importo: 80,
  metodo: "Contanti",
  note: "prima rata",
});
check("Docente registra un pagamento in contanti", pay.status === 200, pay.data.error);
if (foreignEnrollment) {
  const fp = await teacher.call("payment", {
    iscrizione: foreignEnrollment.id,
    importo: 10,
    metodo: "Contanti",
  });
  check("Docente NON può registrare pagamenti di corsi non suoi", fp.status === 403, fp.data.error);
}
const neg = await teacher.call("payment", { iscrizione: enrollment.id, importo: -5, metodo: "Contanti" });
check("Pagamento negativo rifiutato", neg.status >= 400, neg.data.error);

// 4. Calendario: spostamenti e annullamenti, storico protetto.
const locked = await teacher.call("calendar", { action: "move", id: lessons[0].id, data: lessons[3].data });
check("Lezione con presenze non si può spostare", locked.status === 409, locked.data.error);
const cancel = await teacher.call("calendar", { action: "cancel", id: lessons[4].id });
check("Docente annulla una lezione senza presenze", cancel.status === 200);
const next = new Date(lessons[5].data + "T12:00:00Z");
next.setUTCDate(next.getUTCDate() + 1);
const moveTo = next.toISOString().slice(0, 10);
const move = await teacher.call("calendar", { action: "move", id: lessons[5].id, data: moveTo });
check("Docente sposta una lezione al giorno dopo", move.status === 200, move.data.error || moveTo);
const clash = await teacher.call("calendar", { action: "move", id: lessons[6].id, data: lessons[7].data });
check("Spostamento su una data già occupata rifiutato", clash.status >= 400, clash.data.error);
const moved = (await teacher.state()).state.lessons.find((l) => l.id === lessons[5].id);
check("La lezione spostata ha la nuova data", moved?.data === moveTo, moved?.data);
const attCancelled = await teacher.call("attendance", {
  lezione: lessons[4].id,
  iscrizione: enrollment.id,
  presente: true,
});
check("Nessuna presenza su lezione annullata", attCancelled.status === 404, attCancelled.data.error);

// 5. Allievo: vede corso, docente, calendario, presenze, pagamento e scadenze.
let ss = await student.state();
const myCourse = ss.state.courses.find((c) => c.id === course.id);
check(
  "Allievo vede il suo corso con il nome del docente",
  myCourse?.docenteNome === t.nome,
  myCourse?.docenteNome,
);
check(
  "Allievo vede il calendario delle sue lezioni",
  ss.state.lessons.filter((l) => l.corso === course.id).length === lessons.length,
);
check(
  "Allievo vede la lezione annullata come annullata",
  ss.state.lessons.find((l) => l.id === lessons[4].id)?.stato === "Annullata",
);
check(
  "Allievo vede le proprie presenze",
  ss.state.attendance.filter((a) => a.iscrizione === enrollment.id).length === 2,
);
check(
  "Allievo vede il proprio pagamento",
  ss.state.payments.some((p) => p.iscrizione === enrollment.id && p.importo === 80),
);
const due = ss.dues.find((d) => d.id === enrollment.id);
check(
  "Scadenziario dell'allievo aggiornato dal pagamento del docente",
  (due && JSON.stringify(due).includes("8000")) || JSON.stringify(due).includes('"paid'),
  JSON.stringify(due).slice(0, 160),
);
check(
  "Allievo NON vede iscrizioni, pagamenti o dati di altri",
  ss.state.enrollments.every((e) => e.utente === s.id) &&
    ss.state.users.every((u) => u.id === s.id || !u.email),
);
const sa = await student.call("attendance", {
  lezione: lessons[2].id,
  iscrizione: enrollment.id,
  presente: true,
});
check("Allievo NON può segnare presenze", sa.status === 403, sa.data.error);
const sp = await student.call("payment", { iscrizione: enrollment.id, importo: 80, metodo: "Contanti" });
check("Allievo NON può registrare pagamenti", sp.status === 403, sp.data.error);
const sl = await student.call("calendar", { action: "cancel", id: lessons[6].id });
check("Allievo NON può modificare il calendario", sl.status === 403, sl.data.error);
const sr = await student.call("records/users", { record: { ...s, ruolo: "Amministratore" } });
check("Allievo NON può cambiarsi ruolo", sr.status === 403, sr.data.error);
check(
  "Allievo NON accede ai controlli amministratore",
  (await student.call("relational-check")).status === 403,
);

// 6. Amministrazione: vede tutto ciò che il docente ha registrato.
let as = (await admin.state()).state;
const p = as.payments.find((x) => x.iscrizione === enrollment.id);
check("Admin vede il pagamento registrato dal docente", p?.registratoDa === t.id);
check(
  "Admin vede le presenze registrate dal docente",
  as.attendance.filter((a) => a.iscrizione === enrollment.id).length === 2,
);
const report = await admin.call("reports", { corso: course.id, da: season.inizio, a: season.fine });
check(
  "Report operativo del corso disponibile",
  report.status === 200,
  report.data.error || Object.keys(report.data).slice(0, 4).join(","),
);
const teacherReport = await teacher.call("reports", { corso: course.id, da: season.inizio, a: season.fine });
check(
  "Report del docente sul proprio corso disponibile",
  teacherReport.status === 200,
  teacherReport.data.error,
);

// 7. Riassegnazione del corso a un altro docente.
const other = as.users.find((u) => u.ruolo === "Docente" && u.id !== t.id);
const reassign = await admin.call("records/courses", {
  record: { ...as.courses.find((c) => c.id === course.id), docente: other.id },
});
check("Admin riassegna il corso a un altro docente", reassign.status === 200, reassign.data.error);
ts = await teacher.state();
check("Il vecchio docente non vede più il corso", !ts.state.courses.some((c) => c.id === course.id));
const lost = await teacher.call("payment", { iscrizione: enrollment.id, importo: 10, metodo: "Contanti" });
check("Il vecchio docente non può più registrare pagamenti", lost.status === 403);
ss = await student.state();
check(
  "L'allievo vede il nuovo docente",
  ss.state.courses.find((c) => c.id === course.id)?.docenteNome === other.nome,
  other.nome,
);

// 8. Due persone al lavoro insieme: conflitto solo se toccano lo stesso record.
const rc0 = await admin.call("relational-check");
if (rc0.data.attiva) {
  const adminSeen = (await admin.state()).revision;
  const teacher2 = await session(other.email);
  const newTeacherState = await teacher2.state();
  const myLessons = newTeacherState.state.lessons.filter(
    (l) => l.corso === course.id && l.stato !== "Annullata",
  );
  const free = myLessons.filter((l) => !newTeacherState.state.attendance.some((a) => a.lezione === l.id));
  const w1 = await teacher2.call("attendance", {
    lezione: free[0].id,
    iscrizione: enrollment.id,
    presente: true,
    revision: adminSeen,
  });
  check("Docente segna una presenza mentre l'admin ha la pagina aperta", w1.status === 200, w1.data.error);
  const w2 = await admin.call("records/users", {
    record: { ...as.users.find((u) => u.id === s.id), telefono: "06 555" },
    revision: adminSeen,
  });
  check(
    "L'admin salva un'altra cosa con la pagina non aggiornata: accettato",
    w2.status === 200,
    w2.data.error,
  );
  const lessonRecord = (await admin.state()).state.lessons.find((l) => l.id === free[1].id);
  const seenByTeacher = (await teacher2.state()).revision;
  const w3 = await admin.call("records/lessons", { record: { ...lessonRecord, note: "aula cambiata" } });
  check("L'admin modifica una lezione", w3.status === 200, w3.data.error);
  const w4 = await teacher2.call("calendar", { action: "cancel", id: free[1].id, revision: seenByTeacher });
  check(
    "Il docente annulla la stessa lezione con la pagina vecchia: conflitto",
    w4.status === 409,
    w4.data.error,
  );
  const fresh = (await teacher2.state()).revision;
  const w5 = await teacher2.call("calendar", { action: "cancel", id: free[1].id, revision: fresh });
  check("Dopo aver aggiornato la pagina il docente può annullarla", w5.status === 200, w5.data.error);
  const w6 = await admin.call("import", { revision: adminSeen });
  check(
    "Le importazioni restano bloccate con la pagina non aggiornata",
    w6.status === 409 || w6.status === 400,
    w6.status + " " + w6.data.error,
  );
}

// 9. Copia relazionale allineata dopo tutte le operazioni (se attiva).
const rc = await admin.call("relational-check?deep=1");
if (rc.data.attiva) check("Copia relazionale allineata dopo lo scenario", rc.data.allineata === true);

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} controlli superati`);
process.exitCode = failed.length ? 1 : 0;
