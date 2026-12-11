import test from "node:test";
import assert from "node:assert/strict";
import {
  applyRendicontoAction,
  raccoltaProblem,
  raccoltaTotals,
  raccolteDellAnno,
  settingsProblem,
} from "../public/rendiconto.js";

const actor = { id: "a1", ruolo: "Amministratore" };
let n = 0;
const newId = () => "id-" + ++n;
const record = (over = {}) => ({
  evento: "Natale solidale",
  descrizione: "Raccolta di Natale",
  dal: "2026-12-14",
  al: "2026-12-24",
  proventi: { liberalitaMonetarie: 500, liberalitaNonMonetarie: 0, altriProventi: 20.5 },
  oneri: { beni: 120, servizi: 0, promozionali: 30 },
  incassoContanti: 200,
  incassoBanca: 300,
  ...over,
});

test("totali: proventi, oneri e risultato a-b in centesimi", () => {
  const t = raccoltaTotals(record());
  assert.equal(t.proventi, 52050);
  assert.equal(t.oneri, 15000);
  assert.equal(t.risultato, 37050);
  assert.equal(t.denaro, 50000);
});

test("validazione della raccolta", () => {
  assert.equal(raccoltaProblem(record()), null);
  assert.match(raccoltaProblem(record({ evento: " " })), /evento/);
  assert.match(raccoltaProblem(record({ al: "2026-12-01" })), /prima dell'inizio/);
  assert.match(raccoltaProblem(record({ proventi: { altriProventi: -1 } })), /Importo/);
  assert.match(raccoltaProblem(record({ annullata: true, motivoAnnullamento: "x" })), /motivo/);
});

test("azione raccolta: crea, modifica, annulla; la raccolta resta nelle impostazioni", () => {
  const state = { rendicontoSettings: { rappresentante: "Mario Rossi", saldi: {} } };
  const created = applyRendicontoAction(
    state,
    actor,
    { action: "raccolta", record: record(), ente: { denominazione: "Artyou APS", cf: "123", sede: "Roma" } },
    newId,
  );
  assert.equal(state.rendicontoSettings.raccolte.length, 1);
  assert.equal(state.rendicontoSettings.ente.denominazione, "Artyou APS");
  assert.equal(state.rendicontoSettings.rappresentante, "Mario Rossi");
  applyRendicontoAction(
    state,
    actor,
    { action: "raccolta", record: record({ id: created.id, evento: "Natale 2026" }) },
    newId,
  );
  assert.equal(state.rendicontoSettings.raccolte[0].evento, "Natale 2026");
  assert.equal(state.rendicontoSettings.raccolte.length, 1);
  applyRendicontoAction(
    state,
    actor,
    {
      action: "raccolta",
      record: { ...record(), id: created.id, annullata: true, motivoAnnullamento: "inserita per errore" },
    },
    newId,
  );
  assert.throws(
    () =>
      applyRendicontoAction(state, actor, { action: "raccolta", record: record({ id: created.id }) }, newId),
    /annullata/,
  );
  assert.equal(raccolteDellAnno(state, 2026).length, 1);
  assert.equal(raccolteDellAnno(state, 2025).length, 0);
});

test("salvare le impostazioni non cancella le raccolte", () => {
  const state = { rendicontoSettings: {} };
  applyRendicontoAction(
    state,
    actor,
    { action: "raccolta", record: record(), ente: { denominazione: "Artyou" } },
    newId,
  );
  applyRendicontoAction(
    state,
    actor,
    { action: "settings", settings: { rappresentante: "Anna Verdi" } },
    newId,
  );
  assert.equal(state.rendicontoSettings.raccolte.length, 1);
  assert.equal(state.rendicontoSettings.ente.denominazione, "Artyou");
  assert.equal(settingsProblem(state.rendicontoSettings), null);
  assert.match(settingsProblem({ raccolte: [{ id: "x" }] }), /Raccolta fondi non valida/);
});
