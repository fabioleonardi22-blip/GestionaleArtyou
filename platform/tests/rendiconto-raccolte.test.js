import test from "node:test";
import assert from "node:assert/strict";
import {
  applyRendicontoAction,
  automaticRaccolte,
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

import { sanitizeFundraisingOrders } from "../lib/site-bookings.js";

const order = (id, over = {}) => ({
  id: "merch-order:" + id,
  campaign: "Raccolta fondi di Natale",
  campaignStart: "2026-12-20",
  campaignEnd: "2026-12-27",
  orderedAt: "2026-12-21",
  paidAt: "",
  amount: 30,
  currency: "EUR",
  pieces: 1,
  method: "In sede",
  paid: false,
  ...over,
});
const feedState = (orders, extra = {}) => ({ fundraisingOrders: { available: true, orders }, ...extra });

test("raccolte automatiche: contano solo le offerte incassate, le altre sono 'da incassare'", () => {
  const state = feedState([
    order("a", { paid: true, paidAt: "2026-12-22", method: "Contanti", amount: 30 }),
    order("b", { paid: true, paidAt: "2026-12-23", method: "PayPal", amount: 14 }),
    order("c", { paid: true, paidAt: "2026-12-23", method: "Carta", amount: 20 }),
    order("d", { amount: 5 }),
  ]);
  const [r] = automaticRaccolte(state);
  assert.equal(r.automatica, true);
  assert.equal(r.evento, "Raccolta fondi di Natale");
  assert.equal(r.dal, "2026-12-20");
  assert.equal(r.al, "2026-12-27");
  assert.equal(r.proventi.liberalitaMonetarie, 64);
  assert.equal(r.incassoContanti, 30);
  assert.equal(r.incassoBanca, 20);
  assert.equal(r.incassoAltro, 14);
  assert.deepEqual(r.daIncassare, { count: 1, amount: 5 });
  assert.equal(raccoltaTotals(r).proventi, 6400);
  assert.equal(raccolteDellAnno(state, 2026).length, 1);
});

test("raccolta automatica: gli oneri salvati a mano si conservano e i proventi restano del sito", () => {
  const state = feedState(
    [order("a", { paid: true, paidAt: "2026-12-22", method: "Contanti", amount: 30 })],
    {
      rendicontoSettings: {},
    },
  );
  const [auto] = automaticRaccolte(state);
  applyRendicontoAction(
    state,
    actor,
    {
      action: "raccolta",
      record: { ...auto, oneri: { beni: 12 }, finalita: "Corsi", proventi: { liberalitaMonetarie: 9999 } },
    },
    newId,
  );
  applyRendicontoAction(
    state,
    actor,
    { action: "raccolta", record: { ...auto, oneri: { beni: 15 } } },
    newId,
  );
  assert.equal(state.rendicontoSettings.raccolte.length, 1);
  const [merged] = raccolteDellAnno(state, 2026);
  assert.equal(merged.oneri.beni, 15);
  assert.equal(merged.proventi.liberalitaMonetarie, 30);
  assert.equal(raccolteDellAnno(state, 2026).length, 1);
  assert.equal(raccoltaTotals(merged).risultato, 1500);
});

test("feed non disponibile: restano le raccolte salvate, nessuna automatica", () => {
  const state = {
    fundraisingOrders: { available: false, reason: "x", orders: [] },
    rendicontoSettings: { raccolte: [{ id: "1", ...record() }] },
  };
  assert.equal(automaticRaccolte(state).length, 0);
  assert.equal(raccolteDellAnno(state, 2026).length, 1);
});

test("sanificazione del feed: scarta ordini non validi e campi extra", () => {
  const out = sanitizeFundraisingOrders({
    source: "artyou-fundraising-orders",
    orders: [
      { ...order("a"), email: "x@y.it", nome: "Mario" },
      { ...order("b"), amount: -1 },
      { ...order("a") },
      { ...order("c"), id: "altro:c" },
    ],
  });
  assert.equal(out.length, 1);
  assert.equal(out[0].email, undefined);
  assert.equal(sanitizeFundraisingOrders({ source: "x", orders: [] }).length, 0);
});
