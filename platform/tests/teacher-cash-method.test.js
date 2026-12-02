import test from "node:test";
import assert from "node:assert/strict";
import { cashPayment } from "../lib/workflows.js";

const state = () => ({
  users: [
    { id: "teacher-1", ruolo: "Docente" },
    { id: "admin-1", ruolo: "Amministratore" },
    { id: "student-1", ruolo: "Membro" },
  ],
  courses: [{ id: "course-1", docente: "teacher-1" }],
  enrollments: [{ id: "enrollment-1", utente: "student-1", corso: "course-1" }],
  payments: [],
  audit: [],
});

test("docente può registrare manualmente soltanto contanti", () => {
  const data = state();
  const teacher = data.users[0];
  const saved = cashPayment(data, teacher, {
    iscrizione: "enrollment-1",
    importo: 25,
    metodo: "Contanti",
  });
  assert.equal(saved.metodo, "Contanti");
  assert.equal(saved.registratoDa, "teacher-1");
  assert.throws(
    () => cashPayment(data, teacher, { iscrizione: "enrollment-1", importo: 25, metodo: "Bonifico" }),
    /solo pagamenti in contanti/,
  );
  assert.throws(
    () => cashPayment(data, teacher, { iscrizione: "enrollment-1", importo: 25, metodo: "Carta" }),
    /registrati automaticamente/,
  );
});

test("amministratore può registrare un bonifico, ma non una carta manuale", () => {
  const data = state();
  const admin = data.users[1];
  const saved = cashPayment(data, admin, {
    iscrizione: "enrollment-1",
    importo: 25,
    metodo: "Bonifico",
  });
  assert.equal(saved.metodo, "Bonifico");
  assert.throws(
    () => cashPayment(data, admin, { iscrizione: "enrollment-1", importo: 25, metodo: "Carta" }),
    /registrati automaticamente/,
  );
});
