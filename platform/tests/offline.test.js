import { test } from "node:test";
import assert from "node:assert/strict";
import { createDemoEngine, demoSeed } from "../public/demo-engine.js";
import { offlineFinance, offlineFinanceAction } from "../public/offline-finance.js";
const admin = { id: "a", ruolo: "Amministratore" };
test("Offline totals count paid courses once, exclude unpaid cards and unverified imported movements", () => {
  const s = demoSeed();
  assert.equal(offlineFinance(s, admin).incoming, 20000);
  delete s.ledgerDecisions;
  const r = offlineFinance(s, admin);
  assert.equal(r.incoming, 20000);
  assert.equal(r.pending.length, 3);
  assert.throws(() => offlineFinance(s, { ruolo: "Membro" }));
});
test("Offline reconciliation rejects mismatched and duplicate links", () => {
  const s = demoSeed();
  assert.throws(
    () =>
      offlineFinanceAction(s, admin, {
        action: "reconcile",
        id: "mov1",
        mode: "linked",
        collection: "payments",
        target: "p2",
      }),
    /Importi/,
  );
  s.ledger.push({ id: "dupe", data: s.payments[0].data, importo: 35 });
  assert.throws(
    () =>
      offlineFinanceAction(s, admin, {
        action: "reconcile",
        id: "dupe",
        mode: "linked",
        collection: "payments",
        target: "p1",
      }),
    /già collegato/,
  );
});
test("Offline expenses and teacher payments preserve exact cent allocations and date boundaries", () => {
  const s = demoSeed(),
    date = s.payments[0].data;
  offlineFinanceAction(s, admin, {
    action: "add",
    kind: "transfers",
    importo: 10.01,
    data: date,
    docente: "t1",
    corso: "c1",
    note: "Compenso",
  });
  s.expenses.push({ id: "split", importo: 1.01, data: date, corsi: ["c1", "c2"], note: "Condivisa" });
  const r = offlineFinance(s, admin);
  assert.equal(r.outgoing, 1102);
  assert.equal(r.courses[0].outgoing, 1052);
  assert.equal(r.courses[1].outgoing, 50);
  assert.throws(() =>
    offlineFinanceAction(s, admin, {
      action: "add",
      kind: "expenses",
      importo: 1.001,
      data: date,
      note: "Errore",
    }),
  );
  assert.equal(offlineFinance(s, admin, { to: "2000-01-01" }).net, 0);
});
test("Offline allievo payments settle exact residual and repeated card payment cannot duplicate receipt", () => {
  const e = createDemoEngine();
  const before = e.perform("state", undefined, "Membro").dues[0];
  const p = e.perform("offline-payment", { revision: 1, iscrizione: "e1" }, "Membro").result;
  assert.equal(p.importo, before.next.remaining / 100);
  assert.throws(() => e.perform("offline-payment", { revision: 2, iscrizione: "e3" }, "Membro"));
  e.perform("offline-payment", { revision: 2, tessera: "card-pending" }, "Membro");
  assert.throws(
    () => e.perform("offline-payment", { revision: 3, tessera: "card-pending" }, "Membro"),
    /già saldata/,
  );
  assert.equal(e.exportState().state.membershipPayments.length, 1);
});
test("Portable offline backup restores financial state in a new engine without external services", () => {
  const source = createDemoEngine();
  source.perform(
    "offline-finance-action",
    {
      revision: 1,
      action: "add",
      kind: "expenses",
      importo: 12.5,
      data: demoSeed().payments[0].data,
      note: "Sala",
    },
    "Amministratore",
  );
  source.perform("offline-payment", { revision: 2, tessera: "card-pending" }, "Membro");
  const b = source.perform("offline-backup", undefined, "Amministratore").backup,
    destination = createDemoEngine();
  assert.equal(
    destination.perform("offline-restore-preview", { backup: b }, "Amministratore").counts.expenses,
    1,
  );
  destination.perform("offline-restore", { revision: 1, backup: b }, "Amministratore");
  assert.equal(destination.perform("offline-finance", undefined, "Amministratore").net, 21750);
  assert.equal(destination.exportState().state.membershipPayments.length, 1);
});
test("Offline restore rejects private-account archives and broken membership references", () => {
  const e = createDemoEngine(),
    b = e.perform("offline-backup", undefined, "Amministratore").backup;
  b.state.users[0].email = "private@example.com";
  assert.throws(() => e.perform("offline-restore-preview", { backup: b }, "Amministratore"), /dimostrativi/);
  b.state.users[0].email = "a@example.test";
  b.state.membershipPayments = [
    { id: "bad", tessera: "missing", importo: 10, data: demoSeed().payments[0].data },
  ];
  assert.throws(
    () => e.perform("offline-restore-preview", { backup: b }, "Amministratore"),
    /senza riferimento/,
  );
});
