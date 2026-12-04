import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { profileSubject } from "../public/profile-subject.js";

const content = readFileSync(new URL("../public/ui/content.js", import.meta.url), "utf8");
const editor = readFileSync(new URL("../public/ui/editor.js", import.meta.url), "utf8");

test("profilo account senza scheda anagrafica: mostra identità in sola lettura", () => {
  const actor = { id: "bootstrap", nome: "Amministratore", ruolo: "Amministratore", email: "admin@example.test" };
  const result = profileSubject(actor, []);
  assert.equal(result.readOnly, true);
  assert.equal(result.me.nome, actor.nome);
  assert.equal(result.me.email, actor.email);
  assert.equal(result.me.ruolo, actor.ruolo);
});

test("profilo account con scheda collegata: conserva i dati e la modifica", () => {
  const record = { id: "u1", nome: "Fabio", ruolo: "Amministratore", telefono: "123" };
  const result = profileSubject({ id: "u1", nome: "Altro" }, [record]);
  assert.equal(result.readOnly, false);
  assert.equal(result.me, record);
});

test("la pagina profilo usa il fallback e non resta vuota", () => {
  assert.match(content, /profileSubject\(ui\.snapshot\.actor, ui\.snapshot\.state\.users\)/);
  assert.match(editor, /if \(readOnly\) \{/);
  assert.match(content, /ui\.section !== "profile"/);
});
