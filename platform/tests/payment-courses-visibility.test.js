import test from "node:test";
import assert from "node:assert/strict";
import { visibleState } from "../lib/access.js";
import { courseTeacherLabel, paymentCourses } from "../public/teacher-view.js";

const state = {
  users: [
    { id: "admin", nome: "Admin", ruolo: "Amministratore" },
    { id: "t1", nome: "Elena Rossi", ruolo: "Docente" },
    { id: "t2", nome: "Luca Bianchi", ruolo: "Docente" },
    { id: "s1", nome: "Allieva", ruolo: "Membro" },
  ],
  courses: [
    { id: "c1", nome: "Impro 1", docente: "t1", stato: "Pubblicato" },
    { id: "c2", nome: "Teatro", docente: "t2", stato: "Pubblicato" },
    { id: "c3", nome: "Senza docente", docente: "", stato: "Pubblicato" },
    { id: "c4", nome: "Importato", docente: "", docenteFonte: "Maria Verdi", stato: "Pubblicato" },
    { id: "c5", nome: "Cestinato", docente: "t2", cestinato: true },
  ],
  enrollments: [
    { id: "e1", utente: "s1", corso: "c1" },
    { id: "e2", utente: "s1", corso: "c2" },
  ],
  lessons: [],
  attendance: [],
  payments: [],
  memberships: [],
  campaigns: [],
  membershipPayments: [],
};
const admin = { id: "admin", ruolo: "Amministratore" };
const t1 = { id: "t1", ruolo: "Docente" };
const ids = (rows) => rows.map((c) => c.id);

test("Amministratore sees the payment courses of every teacher, whoever owns the session", () => {
  const visible = visibleState(state, admin);
  assert.deepEqual(ids(paymentCourses(visible, admin)), ["c1", "c2", "c3", "c4"]);
  // l'account amministratore non è proprietario di nessun corso: nessun filtro per sessione
  assert.ok(!state.courses.some((c) => c.docente === admin.id));
});

test("Docente keeps seeing only the courses assigned to them", () => {
  const visible = visibleState(state, t1);
  assert.deepEqual(ids(visible.courses), ["c1"]);
  assert.deepEqual(ids(paymentCourses(visible, t1)), ["c1"]);
  // anche se il server consegnasse corsi in più, la vista Docente non li allarga
  assert.deepEqual(ids(paymentCourses(state, t1)), ["c1"]);
  assert.deepEqual(visible.enrollments.map((e) => e.corso), ["c1"]);
});

test("teacher label uses the display name and flags unassigned courses", () => {
  const visible = visibleState(state, admin);
  const label = (id) => courseTeacherLabel(visible.courses.find((c) => c.id === id), visible.users);
  assert.deepEqual(label("c1"), { text: "Insegnante: Elena Rossi", assigned: true });
  assert.deepEqual(label("c2"), { text: "Insegnante: Luca Bianchi", assigned: true });
  assert.deepEqual(label("c3"), { text: "Insegnante: non assegnato", assigned: false });
  assert.deepEqual(label("c4"), { text: "Insegnante: Maria Verdi (da collegare)", assigned: false });
  // per il Docente il nome arriva dalla proiezione del server
  const own = visibleState(state, t1);
  assert.equal(courseTeacherLabel(own.courses[0], own.users).text, "Insegnante: Elena Rossi");
});
