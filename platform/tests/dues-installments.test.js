import { test } from "node:test";
import assert from "node:assert/strict";
import { enrollmentDues, installmentSchedule } from "../public/dues.js";
import Model from "../lib/model.cjs";
import { enroll } from "../lib/workflows.js";

test("special course price creates one one-off installment", () => {
  const state = {
    courses: [{ id: "special", inizio: "2026-09-01", fine: "2027-06-30", speciale: 135 }],
    payments: [],
  };
  const enrollment = { id: "enrollment-special", corso: "special", piano: "Prezzo speciale", inizio: "2026-09-15" };
  const schedule = installmentSchedule(state, enrollment);
  assert.equal(schedule.available, true);
  assert.deepEqual(schedule.rows, [{ data: "2026-09-15", amount: 13500 }]);
});

test("payment selected for a month reduces only that installment", () => {
  const state = {
    courses: [{ id: "monthly", inizio: "2026-01-01", fine: "2026-12-31", mensile: 50 }],
    payments: [{ id: "payment-feb", iscrizione: "enrollment-monthly", scadenza: "2026-02-01", importo: 50, data: "2026-02-03" }],
  };
  const enrollment = {
    id: "enrollment-monthly",
    corso: "monthly",
    piano: "Mensile",
    inizio: "2026-01-01",
    scadenze: [
      { data: "2026-01-01", importo: 50 },
      { data: "2026-02-01", importo: 50 },
    ],
  };
  const report = enrollmentDues(state, enrollment, "2026-02-28");
  assert.equal(report.available, true);
  assert.equal(report.rows[0].remaining, 5000);
  assert.equal(report.rows[1].remaining, 0);
});

test("legacy unassigned payment continues to settle the oldest outstanding installment", () => {
  const state = {
    courses: [{ id: "monthly", inizio: "2026-01-01", fine: "2026-12-31", mensile: 50 }],
    payments: [{ id: "payment-legacy", iscrizione: "enrollment-monthly", importo: 50, data: "2026-01-02" }],
  };
  const enrollment = {
    id: "enrollment-monthly",
    corso: "monthly",
    piano: "Mensile",
    inizio: "2026-01-01",
    scadenze: [
      { data: "2026-01-01", importo: 50 },
      { data: "2026-02-01", importo: 50 },
    ],
  };
  const report = enrollmentDues(state, enrollment, "2026-02-28");
  assert.equal(report.rows[0].remaining, 0);
  assert.equal(report.rows[1].remaining, 5000);
});


test("administrator-configured special course price is used when student enrolls", () => {
  const state = Model.seed();
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
  state.users.push({ id: "student-special", nome: "Studente Speciale", email: "special@example.test", ruolo: "Membro" });
  state.courses.push({
    id: "course-special",
    nome: "Corso a prezzo speciale",
    sede: "Roma",
    anno: "1",
    posti: 10,
    tessera: false,
    descrizione: "",
    inizio: today,
    fine: "2099-06-30",
    orario: "19:00",
    mensile: 80,
    treRate: 210,
    annuale: 600,
    speciale: 125,
    giorni: "Lun",
    stato: "Pubblicato",
    docente: "",
  });
  const enrollment = enroll(
    state,
    { id: "student-special", ruolo: "Membro" },
    { corso: "course-special", piano: "Prezzo speciale" },
  );
  assert.equal(enrollment.piano, "Prezzo speciale");
  assert.equal(enrollment.scadenze.length, 1);
  assert.equal(enrollment.scadenze[0].importo, 125);
});
