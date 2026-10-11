import { test } from "node:test";
import assert from "node:assert/strict";
import { referenceOptions, formatValue, calendarFile } from "../public/fields.js";
test("Relation names disambiguate course locations and restrict teacher options", () => {
  const s = {
    users: [
      { id: "t", nome: "Docente", ruolo: "Docente" },
      { id: "m", nome: "Allievo", ruolo: "Membro" },
    ],
    courses: [{ id: "c", nome: "Teatro", sede: "Roma" }],
  };
  assert.deepEqual(referenceOptions(s, "docente"), [{ value: "t", label: "Docente" }]);
  assert.equal(formatValue(s, "corso", "c"), "Teatro · Roma");
  assert.equal(formatValue(s, "importo", null), "Da verificare");
});
test("Calendar escapes content and skips nonexistent dates or courses", () => {
  const result = calendarFile(
    [
      { id: "l", corso: "c", data: "2026-10-06" },
      { id: "bad", corso: "c", data: "2026-02-30" },
      { id: "bad2", corso: "missing", data: "2026-10-06" },
      { id: "bad3", corso: "c", data: "2026-99-01" },
    ],
    [{ id: "c", nome: "Teatro, Roma", sede: "Sede; Aula", orario: "21:00" }],
  );
  assert.equal((result.match(/BEGIN:VEVENT/g) || []).length, 1);
  assert(result.includes("DTSTART;VALUE=DATE:20261006"));
  assert(result.includes("SUMMARY:Teatro\\, Roma"));
  assert(result.includes("LOCATION:Sede\\; Aula"));
  assert(result.includes("21:00"));
  assert(result.endsWith("END:VCALENDAR\r\n"));
});
