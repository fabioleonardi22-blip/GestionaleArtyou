import test from "node:test";
import assert from "node:assert/strict";
import {
  applyRendicontoAction,
  cashMovements,
  otherMovementProblem,
  rendiconto,
  rendicontoSheet,
  settingsProblem,
} from "../public/rendiconto.js";
import { workbook } from "../public/xlsx-writer.js";

const base = () => ({
  users: [
    { id: "u1", nome: "Allievo Uno", ruolo: "Membro" },
    { id: "d1", nome: "Docente Uno", ruolo: "Docente" },
  ],
  courses: [{ id: "c1", nome: "Improv 1" }],
  enrollments: [{ id: "e1", utente: "u1", corso: "c1" }],
  memberships: [{ id: "m1", utente: "u1", numero: "12" }],
  payments: [
    { id: "p1", iscrizione: "e1", importo: 100, data: "2026-02-10", metodo: "Contanti" },
    { id: "p2", iscrizione: "e1", importo: 150, data: "2026-03-10", metodo: "Bonifico" },
    { id: "p3", iscrizione: "e1", importo: 80, data: "2025-11-10", metodo: "Carta" },
    { id: "p4", iscrizione: "e1", importo: 70, data: "2026-03-11", metodo: "Stripe test" },
  ],
  membershipPayments: [{ id: "mp1", tessera: "m1", importo: 30, data: "2026-01-15", metodo: "Contanti" }],
  expenses: [
    {
      id: "x1",
      tipo: "Generale",
      categoria: "Costo sale",
      importo: 200,
      data: "2026-02-01",
      metodo: "Bonifico",
    },
    {
      id: "x2",
      tipo: "Generale",
      categoria: "Materiali",
      importo: 40,
      data: "2026-02-02",
      metodo: "Contanti",
    },
    { id: "x3", tipo: "Generale", categoria: "Utenze", importo: 60, data: "2026-02-03" },
    {
      id: "x4",
      tipo: "Generale",
      categoria: "Altro",
      importo: 5,
      data: "2026-02-03",
      metodo: "Carta",
      annullata: true,
    },
  ],
  transfers: [
    {
      id: "t1",
      docente: "d1",
      importo: 300,
      data: "2026-04-01",
      metodo: "Bonifico",
      direzione: "Associazione → Docente",
    },
    {
      id: "t2",
      docente: "d1",
      importo: 100,
      data: "2026-04-02",
      metodo: "Contanti",
      direzione: "Docente → Associazione",
    },
  ],
  refunds: [{ id: "r1", docente: "d1", importo: 25, data: "2026-04-03", metodo: "Contanti" }],
  otherMovements: [
    { id: "o1", tipo: "Entrata", voce: "E.A5.1", importo: 400, data: "2026-07-01", metodo: "Bonifico" },
    { id: "o2", tipo: "Entrata", voce: "E.P4.1", importo: 1000, data: "2026-05-01", metodo: "Bonifico" },
    { id: "o3", tipo: "Uscita", voce: "U.P4.1", importo: 250, data: "2026-09-01", metodo: "Bonifico" },
    { id: "o4", tipo: "Giroconto", da: "Cassa", a: "Banca", importo: 50, data: "2026-06-01" },
    {
      id: "o5",
      tipo: "Entrata",
      voce: "E.A4.1",
      importo: 9,
      data: "2026-06-01",
      metodo: "Contanti",
      annullata: true,
      motivoAnnullamento: "doppio",
    },
  ],
  rendicontoSettings: {
    dataPassaggio: "2024-12-31",
    saldi: { 2026: { cassa: 500, banca: 2000, prestitiSoci: 300 } },
  },
});

test("rendiconto: voci dalle fonti del gestionale, esclusi Stripe test e annullati", () => {
  const r = rendiconto(base(), 2026).current;
  assert.equal(r.voci["E.A3.1"], 25000, "quote corsi");
  assert.equal(r.voci["E.A1.1"], 3000, "quote associative");
  assert.equal(r.voci["U.A3.1"], 20000, "costo sale → godimento beni di terzi");
  assert.equal(r.voci["U.A1.1"], 4000, "materiali");
  assert.equal(r.voci["U.A2.1"], 6000, "utenze → servizi");
  assert.equal(r.voci["U.A5.1"], 0, "spesa annullata esclusa");
  assert.equal(r.voci["U.A2.2"], 30000, "compenso docente; versamento del docente escluso");
  assert.equal(r.voci["U.A4.2"], 2500, "rimborso docente");
  assert.equal(r.voci["E.A5.1"], 40000);
  assert.equal(r.voci["E.A4.1"], 0, "altro movimento annullato escluso");
  assert.equal(r.totals.entrateA, 25000 + 3000 + 40000);
  assert.equal(r.totals.usciteA, 20000 + 4000 + 6000 + 30000 + 2500);
  assert.equal(r.totals.avanzoA, r.totals.entrateA - r.totals.usciteA);
  assert.equal(r.totals.avanzoPrestiti, 100000 - 25000);
  assert.equal(r.totals.avanzoComplessivo, r.totals.avanzoA + 75000);
});

test("rendiconto: cassa, banca e prestiti soci tornano con l'avanzo complessivo", () => {
  const r = rendiconto(base(), 2026).current;
  assert.equal(r.opening.source, "inserito");
  // cassa: 500 +100 +30 -40 -25 -50 = 515
  assert.equal(r.closing.cassa, 51500);
  // banca: 2000 +150 -200 -60(senza metodo → banca) -300 +400 +1000 -250 +50 = 2790
  assert.equal(r.closing.banca, 279000);
  assert.equal(r.closing.cassaBanca - (r.opening.cassa + r.opening.banca), r.totals.avanzoComplessivo);
  assert.equal(r.closing.prestitiSoci, 30000 + 100000 - 25000);
  const w = rendiconto(base(), 2026).warnings;
  assert.equal(w.length, 1);
  assert.match(w[0].reason, /metodo/i);
});

test("rendiconto: anno precedente e saldi portati avanti", () => {
  const s = base();
  s.rendicontoSettings = {
    dataPassaggio: "2024-12-31",
    saldi: { 2025: { cassa: 10, banca: 0, prestitiSoci: 0 } },
  };
  const report = rendiconto(s, 2026);
  assert.equal(report.previous.year, 2025);
  assert.equal(report.previous.voci["E.A3.1"], 8000);
  assert.equal(report.current.opening.source, "calcolato dal 2025");
  assert.equal(report.current.opening.cassa, 1000);
  assert.equal(report.current.opening.banca, 8000, "carta 2025 → banca");
  const none = rendiconto({ ...s, rendicontoSettings: { dataPassaggio: "2024-12-31" } }, 2026).current
    .opening;
  assert.equal(none.source, "non impostato");
});

test("rendiconto: la voce delle categorie si cambia dalle impostazioni", () => {
  const s = base();
  s.rendicontoSettings.categorie = { Utenze: "U.A3.2" };
  const r = rendiconto(s, 2026).current;
  assert.equal(r.voci["U.A3.2"], 6000);
  assert.equal(r.voci["U.A2.1"], 0);
});

test("altri movimenti: controlli e scritture con annullamento", () => {
  assert.equal(
    otherMovementProblem({
      tipo: "Entrata",
      voce: "U.A1.1",
      importo: 1,
      data: "2026-01-01",
      metodo: "Bonifico",
    }),
    "Voce del rendiconto non valida",
  );
  assert.equal(
    otherMovementProblem({ tipo: "Giroconto", da: "Cassa", a: "Cassa", importo: 1, data: "2026-01-01" }),
    "Giroconto: scegli due conti diversi",
  );
  assert.equal(
    otherMovementProblem({
      tipo: "Uscita",
      voce: "U.A5.2",
      importo: 0,
      data: "2026-01-01",
      metodo: "Contanti",
    }),
    "Importo deve essere positivo",
  );
  const s = { audit: [] };
  let n = 0;
  const id = () => "id" + ++n;
  const row = applyRendicontoAction(
    s,
    { id: "a" },
    {
      action: "movement",
      record: {
        tipo: "Entrata",
        voce: "E.A4.1",
        importo: "50",
        data: "2026-03-01",
        metodo: "Contanti",
        da: "Cassa",
      },
    },
    id,
  );
  assert.equal(row.id, "id1");
  assert.equal(row.importo, 50);
  assert.equal(row.da, undefined, "campi del giroconto rimossi");
  assert.throws(
    () =>
      applyRendicontoAction(s, { id: "a" }, { action: "movement", record: { ...row, annullata: true } }, id),
    /motivo/,
  );
  applyRendicontoAction(
    s,
    { id: "a" },
    { action: "movement", record: { ...row, annullata: true, motivoAnnullamento: "errore" } },
    id,
  );
  assert.equal(s.otherMovements[0].annullata, true);
  assert.throws(
    () => applyRendicontoAction(s, { id: "a" }, { action: "movement", record: { ...row, importo: 5 } }, id),
    /annullato/,
  );
  applyRendicontoAction(
    s,
    { id: "a" },
    {
      action: "settings",
      settings: { saldi: { 2026: { cassa: 1, banca: 2 } }, rappresentante: " Mario Rossi " },
    },
    id,
  );
  assert.deepEqual(s.rendicontoSettings.saldi["2026"], { cassa: 1, banca: 2, prestitiSoci: 0 });
  assert.equal(s.rendicontoSettings.rappresentante, "Mario Rossi");
  assert.equal(settingsProblem({ categorie: { Utenze: "E.A1.1" } }), "Voce di uscita non valida");
  assert.equal(s.audit.length, 3);
});

test("foglio del rendiconto e file Excel", async () => {
  const sheet = rendicontoSheet(rendiconto(base(), 2026));
  assert.equal(sheet[0].label, "A) Uscite da attività di interesse generale");
  assert.ok(sheet.some((r) => r.label === "Avanzo/disavanzo complessivo"));
  const blob = workbook([{ name: "Prova", rows: [["Voce", { v: 12.5, s: 2 }]] }]);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  assert.deepEqual([...bytes.slice(0, 4)], [0x50, 0x4b, 0x03, 0x04], "intestazione ZIP");
  assert.ok(cashMovements(base()).rows.every((r) => r.amount > 0));
});

test("rendiconto autonomo: tutti i pagamenti registrati in Artyou contano senza date di passaggio", () => {
  const s = base();
  s.ledger = [
    { id: "legacy-1", tipo: "Rinnovo corso", data: "2026-01-10", importo: 120, metodo: "Stripe" },
    { id: "legacy-2", tipo: "Tesseramento", data: "2026-02-01", importo: 30, metodo: "Contanti" },
  ];
  s.rendicontoSettings = { saldi: { 2026: { cassa: 0, banca: 0, prestitiSoci: 0 } } };
  const report = rendiconto(s, 2026);
  assert.equal(report.current.voci["E.A3.1"], 25000, "pagamenti corsi Artyou nel 2026");
  assert.equal(rendiconto(s, 2025).current.voci["E.A3.1"], 8000, "pagamento corso Artyou nel 2025");
  assert.equal(report.current.voci["E.A1.1"], 3000, "tutti i pagamenti tessere Artyou");
  assert.ok(cashMovements(s).rows.every((row) => row.source !== "ledger"));
  assert.equal("switchDate" in report, false);
  assert.equal("excludedBeforeSwitch" in report, false);
});

test("date e riepilogo delle fonti autonome", async () => {
  const { isoDate, sourceSummary } = await import("../public/rendiconto.js");
  assert.equal(isoDate("12/03/2026"), "2026-03-12");
  assert.equal(isoDate("3-mar-26"), "2026-03-03");
  assert.equal(isoDate("2026-03-12T09:00:00Z"), "2026-03-12");
  assert.equal(isoDate("domani"), "");
  const s = base();
  s.ledger = [{ id: "legacy", tipo: "Rinnovo corso", data: "2026-03-12", importo: 1234.5 }];
  const sum = sourceSummary(s);
  assert.equal(sum.payments.total, s.payments.length);
  assert.equal(sum.payments.counted, s.payments.length - 1, "Stripe test esclusi");
  assert.equal(sum.membershipPayments.total, 1);
  assert.equal("ledger" in sum, false);
  assert.equal("cutoff" in sum, false);
});
test("date e importi dei pagamenti Artyou", async () => {
  const { isoDate, sourceSummary } = await import("../public/rendiconto.js");
  assert.equal(isoDate("12/03/2026"), "2026-03-12");
  assert.equal(isoDate("3-mar-26"), "2026-03-03");
  assert.equal(isoDate("2026-03-12T09:00:00Z"), "2026-03-12");
  assert.equal(isoDate("domani"), "");
  const s = {
    users: [{ id: "u", nome: "Allievo" }],
    courses: [{ id: "c", nome: "Corso" }],
    enrollments: [{ id: "e", utente: "u", corso: "c" }],
    memberships: [{ id: "m", utente: "u", numero: "12" }],
    payments: [{ id: "a", iscrizione: "e", data: "2026-03-12", importo: 1234.5, metodo: "Bonifico" }],
    membershipPayments: [{ id: "b", tessera: "m", data: "2026-02-05", importo: 30, metodo: "Contanti" }],
  };
  const r = rendiconto(s, 2026).current;
  assert.equal(r.voci["E.A3.1"], 123450);
  assert.equal(r.voci["E.A1.1"], 3000);
  const sum = sourceSummary(s);
  assert.equal(sum.payments.total, 1);
  assert.equal(sum.payments.counted, 1);
  assert.equal(sum.membershipPayments.total, 1);
});
