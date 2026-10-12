// Controllo di coerenza dei dati economici. SOLA LETTURA: non scrive nulla nel database.
//
// Uso:
//   node scripts/audit-finanze.mjs                 legge l'archivio dal database (DATABASE_URL)
//   node scripts/audit-finanze.mjs archivio.json   legge un archivio esportato in chiaro
//   node scripts/audit-finanze.mjs --demo          usa i dati fittizi della preview
//   aggiungere --json per l'output completo in formato JSON
//
// Su Railway: `railway run node scripts/audit-finanze.mjs` dal servizio del gestionale.
import { readFile } from "node:fs/promises";
import { schoolFinance, compareWithReference, isReferencePayment } from "../public/money-sources.js";
import { installmentSchedule } from "../public/dues.js";

const args = process.argv.slice(2);
const asJson = args.includes("--json");
const source = args.find((a) => !a.startsWith("--"));

async function loadState() {
  if (args.includes("--demo")) {
    const { demoSeed } = await import("../public/demo-engine.js");
    return { state: demoSeed(), origin: "dati fittizi della preview" };
  }
  if (source) {
    const raw = JSON.parse(await readFile(source, "utf8"));
    return { state: raw.state || raw, origin: source };
  }
  const { readState, db } = await import("../lib/store.js");
  const { state, revision } = await readState();
  await db().end();
  return { state, origin: "database, revisione " + revision };
}

const cents = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
};
const eur = (c) => (c / 100).toLocaleString("it-IT", { style: "currency", currency: "EUR" });

function audit(state) {
  const users = new Map((state.users || []).map((u) => [u.id, u]));
  const courses = new Map((state.courses || []).map((c) => [c.id, c]));
  const enrollments = new Map((state.enrollments || []).map((e) => [e.id, e]));
  // Solo i pagamenti registrati nel gestionale: le copie InfinityMundi servono solo al confronto.
  const payments = (state.payments || []).filter((p) => !isReferencePayment(p));
  const copies = (state.payments || []).filter(isReferencePayment);
  const ledger = state.ledger || [];
  const out = { conteggi: {}, totali: {}, problemi: {} };

  out.conteggi = {
    utenti: users.size,
    corsi: courses.size,
    iscrizioni: enrollments.size,
    pagamentiNuovi: payments.length,
    pagamentiTessera: (state.membershipPayments || []).length,
    movimentiImportati: ledger.length,
    iscrizioniImportateComplete: !state.importMetadata || state.importMetadata.iscrizioniComplete === true,
  };

  // 1. Totale pagamenti vs entrate mostrate in amministrazione
  const fin = schoolFinance(state);
  const cmp = compareWithReference(state);
  const sumPayments = payments
    .filter((p) => p.metodo !== "Stripe test")
    .reduce((n, p) => n + (cents(p.importo) || 0), 0);
  const sumMembership = (state.membershipPayments || [])
    .filter((p) => p.metodo !== "Stripe test")
    .reduce((n, p) => n + (cents(p.importo) || 0), 0);
  const sumLedger = ledger
    .filter((r) => r.metodo !== "Stripe test")
    .reduce((n, r) => n + (cents(r.importo) || 0), 0);
  out.totali = {
    entrateAmministrazione: eur(fin.incoming),
    sommaPagamentiCorsiGestionale: eur(sumPayments),
    sommaPagamentiTessera: eur(sumMembership),
    pagamentiScartatiPerErrori: fin.issues.length,
    confrontoInfinityMundi: {
      totaleInfinityMundi: eur(cmp.infinityMundi),
      sommaGrezzaMovimenti: eur(sumLedger),
      differenzaGestionaleMenoIM: eur(cmp.differenza),
      copieInArchivioIgnorate: copies.length,
    },
  };

  // 2. Totale per corso: entrate in amministrazione vs pagamenti che vede il docente
  out.problemi.corsiConTotaliDiversi = [];
  for (const c of fin.courses) {
    const enrIds = new Set([...enrollments.values()].filter((e) => e.corso === c.id).map((e) => e.id));
    const teacherView = payments
      .filter((p) => enrIds.has(p.iscrizione) && p.metodo !== "Stripe test")
      .reduce((n, p) => n + (cents(p.importo) || 0), 0);
    if (teacherView !== c.incoming)
      out.problemi.corsiConTotaliDiversi.push({
        corso: courses.get(c.id)?.nome || c.id,
        amministrazione: eur(c.incoming),
        vistaDocente: eur(teacherView),
        differenza: eur(c.incoming - teacherView),
      });
  }

  // 3. Pagamenti orfani
  out.problemi.pagamentiOrfani = payments
    .filter((p) => {
      const e = enrollments.get(p.iscrizione);
      return !e || !users.has(e.utente) || !courses.has(e.corso);
    })
    .map((p) => ({ id: p.id, data: p.data, importo: p.importo, iscrizione: p.iscrizione }));
  out.problemi.movimentiImportatiSenzaCorso = ledger
    .filter((r) => String(r.tipo || "").toLowerCase() !== "tesseramento" && !courses.has(r.corso))
    .map((r) => ({
      id: r.id,
      data: r.data,
      importo: r.importo,
      utente: r.nomeUtente || r.utente,
      voce: r.nome,
    }));
  out.problemi.movimentiImportatiSenzaUtente = ledger
    .filter((r) => !users.has(r.utente))
    .map((r) => ({ id: r.id, data: r.data, importo: r.importo, nome: r.nomeUtente || "" }));

  // 4. Allievi con pagamenti ma senza iscrizione
  const enrolledUsers = new Set([...enrollments.values()].map((e) => e.utente));
  const payers = new Set(
    ledger
      .filter((r) => String(r.tipo || "").toLowerCase() !== "tesseramento" && r.utente)
      .map((r) => r.utente),
  );
  out.problemi.allieviPaganteSenzaIscrizione = [...payers]
    .filter((u) => !enrolledUsers.has(u))
    .map((u) => users.get(u)?.nome || u);

  // 5. Corsi senza docente
  out.problemi.corsiSenzaDocente = [...courses.values()]
    .filter((c) => !c.cestinato && (!c.docente || !users.has(c.docente)))
    .map((c) => ({ corso: c.nome, docenteRegistrato: c.docente || c.docenteFonte || "" }));

  // 6. Duplicati
  const dupKey = (r) => [r.utente || r.iscrizione, r.data, cents(r.importo), r.metodo].join("|");
  const groups = new Map();
  for (const r of [...ledger, ...payments]) {
    const k = dupKey(r);
    groups.set(k, [...(groups.get(k) || []), r.id]);
  }
  out.problemi.possibiliDuplicati = [...groups.entries()]
    .filter(([, ids]) => ids.length > 1)
    .map(([k, ids]) => ({ chiave: k, record: ids }));
  // Stesso pagamento registrato due volte: a mano nel gestionale e poi arrivato da InfinityMundi.
  // La vista docente e la scheda allievo lo contano due volte, l'amministrazione una.
  out.problemi.pagamentiDoppiStessaIscrizione = [];
  const byEnrollment = new Map();
  for (const p of payments) byEnrollment.set(p.iscrizione, [...(byEnrollment.get(p.iscrizione) || []), p]);
  for (const list of byEnrollment.values())
    for (const a of list)
      for (const b of list)
        if (
          a.id < b.id &&
          cents(a.importo) === cents(b.importo) &&
          String(a.id).startsWith("im-pay-") !== String(b.id).startsWith("im-pay-") &&
          Math.abs(Date.parse(a.data) - Date.parse(b.data)) <= 31 * 864e5
        ) {
          const e = enrollments.get(a.iscrizione);
          out.problemi.pagamentiDoppiStessaIscrizione.push({
            allievo: users.get(e?.utente)?.nome,
            corso: courses.get(e?.corso)?.nome,
            importo: a.importo,
            date: [a.data, b.data],
            record: [a.id, b.id],
          });
        }
  out.problemi.iscrizioniDoppie = [];
  const seen = new Map();
  for (const e of enrollments.values()) {
    const k = e.utente + "|" + e.corso;
    if (seen.has(k))
      out.problemi.iscrizioniDoppie.push({
        utente: users.get(e.utente)?.nome,
        corso: courses.get(e.corso)?.nome,
      });
    seen.set(k, e.id);
  }

  // 7. Scheda allievo: piani non calcolabili (l'allievo vede "da verificare" invece delle rate)
  out.problemi.iscrizioniSenzaPianoCalcolabile = [...enrollments.values()]
    .map((e) => ({ e, plan: installmentSchedule(state, e) }))
    .filter(({ plan }) => !plan.available)
    .map(({ e, plan }) => ({
      allievo: users.get(e.utente)?.nome || e.utente,
      corso: courses.get(e.corso)?.nome || e.corso,
      motivo: plan.reason,
    }));

  return out;
}

const { state, origin } = await loadState();
const result = audit(state);
if (asJson) {
  console.log(JSON.stringify({ origine: origin, ...result }, null, 2));
} else {
  console.log("Controllo dati economici — " + origin + "\n");
  console.log("Conteggi", result.conteggi);
  console.log("\nTotali", result.totali);
  console.log("\nProblemi trovati:");
  for (const [k, v] of Object.entries(result.problemi)) {
    console.log(" - " + k + ": " + v.length);
    for (const row of v.slice(0, 5)) console.log("     ", JSON.stringify(row));
    if (v.length > 5) console.log("      … altri " + (v.length - 5) + " (usa --json per l'elenco completo)");
  }
}
