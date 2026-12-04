import test from "node:test";
import assert from "node:assert/strict";
import { cashMovements, rendiconto, sourceSummary } from "../public/rendiconto.js";

const feed = (receipts, available = true) => ({ available, receipts });
const r = (id, over = {}) => ({
  id: "show-booking:" + id,
  event: "Roma Improv Festival",
  date: "2026-11-20",
  amount: 95,
  currency: "EUR",
  method: "Carta (Stripe)",
  provider: "stripe",
  reference: "pi_" + id,
  status: "verified",
  ...over,
});
const state = (receipts, extra = {}) => ({ showReceipts: feed(receipts), ...extra });

test("biglietti online entrano come entrata in Banca, contanti in Cassa", () => {
  const { rows } = cashMovements(
    state([r("a"), r("b", { provider: "cash", method: "Contanti", amount: 40, reference: "" })]),
  );
  const tickets = rows.filter((x) => x.source === "showReceipts");
  assert.equal(tickets.length, 2);
  assert.deepEqual(tickets.map((x) => [x.direction, x.account, x.amount]).sort(), [
    ["in", "Banca", 9500],
    ["in", "Cassa", 4000],
  ]);
  assert.ok(tickets.every((x) => x.voce === "E.A7.1"));
});

test("stesso biglietto due volte conta una volta sola", () => {
  const { rows } = cashMovements(state([r("a"), r("a")]));
  assert.equal(rows.filter((x) => x.source === "showReceipts").length, 1);
});

test("non conta due volte ciò che l'archivio storico ha già (id o riferimento Stripe)", () => {
  const { rows } = cashMovements(
    state([r("a"), r("b")], { ledger: [{ id: "show-booking:a", data: "2026-11-20", importo: 95 }, { id: "x", stripeID: "pi_b", data: "2026-11-20", importo: 95 }] }),
  );
  assert.equal(rows.filter((x) => x.source === "showReceipts").length, 0);
});

test("feed non disponibile o valuta diversa: nessun movimento", () => {
  assert.equal(cashMovements({ showReceipts: feed([r("a")], false) }).rows.length, 0);
  assert.equal(cashMovements(state([r("a", { currency: "USD" })])).rows.length, 0);
});

test("importo o data non validi finiscono negli avvisi, non nei totali", () => {
  const { rows, warnings } = cashMovements(state([r("a", { date: "boh" }), r("b", { amount: "x" })]));
  assert.equal(rows.length, 0);
  assert.equal(warnings.length, 2);
});

test("il rendiconto per cassa include i biglietti nella voce e nel conto", () => {
  const rep = rendiconto(state([r("a"), r("b", { provider: "cash", method: "Contanti", amount: 40, reference: "" })]), 2026);
  assert.equal(rep.current.closing.banca, 9500);
  assert.equal(rep.current.closing.cassa, 4000);
  assert.equal(sourceSummary(state([r("a")])).showReceipts.counted, 1);
});
