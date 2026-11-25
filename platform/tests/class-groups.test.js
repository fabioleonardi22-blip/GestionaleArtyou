import test from "node:test";
import assert from "node:assert/strict";
import { courseCategory, yearCategory, userGroups } from "../public/class-groups.js";

test("Categoria del corso da nome e anno", () => {
  assert.equal(courseCategory({ nome: "Improvvisazione 1 anno lun", anno: "1" }).key, "improv-1");
  assert.equal(courseCategory({ nome: "Improvvisazione 3 anno merc", anno: "3" }).key, "improv-3");
  assert.equal(courseCategory({ nome: "Compagnia Amatori", anno: "5" }).key, "amatori");
  assert.equal(courseCategory({ nome: "Teatro Open lun", anno: "2" }).key, "teatro");
  assert.equal(courseCategory({ nome: "Stand-up" }).key, "altri");
  assert.equal(courseCategory({ nome: "Stand-up · Laboratorio", anno: "1" }).key, "altri");
});

test("Categoria dall'anno di corso della scheda utente", () => {
  assert.equal(yearCategory("1"), "improv-1");
  assert.equal(yearCategory("2° anno"), "improv-2");
  assert.equal(yearCategory("post"), "amatori");
  assert.equal(yearCategory("teatro"), "teatro");
  assert.equal(yearCategory("standup"), "altri");
  assert.equal(yearCategory(""), null);
});

test("Le classi dell'utente vengono dalle iscrizioni attive, altrimenti dall'anno", () => {
  const state = {
    courses: [
      { id: "a", nome: "Improvvisazione 2 anno mart", anno: "2" },
      { id: "b", nome: "Compagnia Amatori", anno: "5" },
      { id: "x", nome: "Corso cestinato", anno: "1", cestinato: true },
    ],
    enrollments: [
      { utente: "u1", corso: "a" },
      { utente: "u1", corso: "b" },
      { utente: "u1", corso: "x" },
      { utente: "u2", corso: "a", sospesa: true },
    ],
  };
  const u1 = userGroups(state, { id: "u1", anno: "1" });
  assert.deepEqual(
    u1.courses.map((c) => c.id),
    ["a", "b"],
  );
  assert.deepEqual([...u1.categories].sort(), ["amatori", "improv-2"]);
  const u2 = userGroups(state, { id: "u2", anno: "3" });
  assert.equal(u2.courses.length, 0);
  assert.deepEqual([...u2.categories], ["improv-3"]);
});
