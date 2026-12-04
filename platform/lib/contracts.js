import { randomUUID } from "node:crypto";
import { allowed, fail } from "./access.js";
import { contractAmounts, contractProblem } from "../public/contracts.js";
import { makePdf } from "./simple-pdf.js";

const clean = (value, max) =>
  String(value ?? "")
    .replace(/[\r\n\x00-\x1f]/g, " ")
    .trim()
    .slice(0, max);
const centsOf = (value) => Math.round(Number(value) * 100);

// Numero progressivo per anno: RIT-2026-001. I contratti non si cancellano (si annullano), quindi
// il numero più alto già usato resta sempre nell'elenco e non viene mai riassegnato.
function nextReceiptNumber(state, year) {
  const highest = (state.contracts || []).reduce((max, c) => {
    const m = String(c.ricevuta?.numero || "").match(/^RIT-(\d{4})-(\d+)$/);
    return m && m[1] === year ? Math.max(max, Number(m[2])) : max;
  }, 0);
  return "RIT-" + year + "-" + String(highest + 1).padStart(3, "0");
}

// Crea o modifica un contratto. La ricevuta (lordo, ritenuta 20%, netto) è sempre derivata dal
// compenso del contratto: non si inserisce a mano, quindi le due cifre non possono divergere.
export function saveContract(state, actor, input) {
  allowed(actor, ["Amministratore"]);
  state.contracts ??= [];
  const existing = input.id ? state.contracts.find((c) => c.id === input.id) : null;
  if (input.id && !existing) fail(404, "Contratto non trovato");
  if (existing?.stato === "Annullato") fail(409, "Un contratto annullato non si modifica");
  const record = {
    docente: String(input.docente || ""),
    luogoNascita: clean(input.luogoNascita, 160),
    dataNascita: clean(input.dataNascita, 10),
    residenza: clean(input.residenza, 160),
    codiceFiscale: clean(input.codiceFiscale, 16).toUpperCase(),
    attivita: clean(input.attivita, 300),
    progetto: clean(input.progetto, 300),
    periodoDal: clean(input.periodoDal, 10),
    periodoAl: clean(input.periodoAl, 10),
    compensoLordo: Number(input.compensoLordo),
    altriRapporti: input.altriRapporti === "si" ? "si" : "no",
    altriRapportiImporto: input.altriRapporti === "si" ? Number(input.altriRapportiImporto) : 0,
    luogoContratto: clean(input.luogoContratto || "Roma", 160),
    dataContratto: clean(input.dataContratto, 10),
  };
  const problem = contractProblem(state, record);
  if (problem) fail(400, problem);
  const amounts = contractAmounts(record.compensoLordo);
  const now = new Date().toISOString();
  const id = existing?.id || randomUUID();
  const year = record.periodoDal.slice(0, 4);
  const receiptNumber =
    existing?.ricevuta?.numero && existing.ricevuta.numero.startsWith("RIT-" + year + "-")
      ? existing.ricevuta.numero
      : nextReceiptNumber(state, year);
  const row = {
    ...(existing || {}),
    ...record,
    id,
    stato: "Attivo",
    creazione: existing?.creazione || now,
    modifica: now,
    ricevuta: {
      numero: receiptNumber,
      data: existing?.ricevuta?.data || record.dataContratto,
      lordoCent: amounts.gross,
      ritenutaCent: amounts.withholding,
      nettoCent: amounts.net,
      generataAutomaticamente: true,
    },
  };
  if (existing) state.contracts[state.contracts.indexOf(existing)] = row;
  else state.contracts.push(row);
  state.audit ??= [];
  state.audit.push({
    data: now,
    azione: existing ? "modifica" : "creazione",
    tipo: "contracts",
    id,
    attore: actor.id,
  });
  return row;
}

export function cancelContract(state, actor, input) {
  allowed(actor, ["Amministratore"]);
  const row = (state.contracts || []).find((c) => c.id === input.id);
  if (!row) fail(404, "Contratto non trovato");
  const reason = clean(input.motivo, 500);
  if (reason.length < 4) fail(400, "Scrivi il motivo dell'annullamento");
  row.stato = "Annullato";
  row.motivoAnnullamento = reason;
  row.dataAnnullamento = new Date().toISOString();
  state.audit ??= [];
  state.audit.push({
    data: row.dataAnnullamento,
    azione: "annullamento",
    tipo: "contracts",
    id: row.id,
    attore: actor.id,
  });
  return row;
}

const eur = (cents) =>
  (cents / 100).toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const itDate = (iso) =>
  /^\d{4}-\d{2}-\d{2}$/.test(iso || "") ? iso.split("-").reverse().join("/") : iso || "";
const blank = (value, fallback = "____________________") => (value ? value : fallback);

// PDF a due pagine, come il modello Word: 1) contratto, 2) ricevuta con ritenuta d'acconto.
export function contractPdf(contract, teacher, env = process.env, legalRepresentative = "") {
  const org = clean(env.ARTYOU_LEGAL_NAME || "Associazione ARTYOU", 120),
    address = clean(env.ARTYOU_ADDRESS || "sede legale: dati da configurare", 160),
    fiscal = clean(env.ARTYOU_FISCAL_CODE || "dati da configurare", 40),
    legalRep = clean(legalRepresentative || env.ARTYOU_LEGAL_REPRESENTATIVE || "____________________", 120);
  const name = teacher?.nome || "____________________";
  const person =
    "il/la sig. " +
    name +
    " nato/a a " +
    blank(contract.luogoNascita) +
    " il " +
    blank(itDate(contract.dataNascita), "__/__/____") +
    " e residente a " +
    blank(contract.residenza) +
    " - codice fiscale " +
    blank(contract.codiceFiscale);
  const period = "dal " + itDate(contract.periodoDal) + " al " + itDate(contract.periodoAl);
  const days = Math.round((Date.parse(contract.periodoAl) - Date.parse(contract.periodoDal)) / 86400000) + 1;
  const { lordoCent, ritenutaCent, nettoCent, numero } = contract.ricevuta;
  const place = contract.luogoContratto || "Roma";

  const page1 = [
    { text: "COLLABORAZIONE SALTUARIA ED OCCASIONALE", bold: true, size: 14, gap: 14 },
    {
      text:
        "tra l'" +
        org +
        " con sede legale in " +
        address +
        " - C.F. " +
        fiscal +
        " in persona del legale rappresentante " +
        legalRep +
        ", di seguito l'Associazione",
      gap: 8,
    },
    { text: "e", gap: 8 },
    { text: person, gap: 12 },
    { text: "PREMESSO", bold: true, gap: 6 },
    {
      text:
        "- che " +
        name +
        " si è dichiarato disponibile a svolgere un'attività professionale autonoma a favore dell'" +
        org +
        ";",
      indent: 12,
      gap: 4,
    },
    {
      text:
        "- che " +
        name +
        " dichiara che non intende in alcun modo instaurare un rapporto di lavoro subordinato essendo sua intenzione svolgere la prestazione in piena autonomia decisionale professionale e organizzativa, con esclusione esplicita di ogni forma di subordinazione nei confronti del committente;",
      indent: 12,
      gap: 4,
    },
    ...(contract.progetto
      ? [
          {
            text: "- che le attività saranno svolte nell'ambito del progetto: " + contract.progetto + ".",
            indent: 12,
            gap: 4,
          },
        ]
      : []),
    {
      text: "TUTTO CIÒ PREMESSO e che forma parte integrante del presente contratto, tra le parti si conviene e si stipula quanto segue:",
      gap: 10,
    },
    { text: "1) il presente contratto avrà la durata di " + days + " giorni:", gap: 4 },
    {
      text:
        "- " +
        period +
        " ed al termine del suddetto periodo e raggiunto lo scopo, il presente contratto scadrà automaticamente.",
      indent: 12,
      gap: 6,
    },
    {
      text:
        "Quale compenso per l'espletamento delle attività di " +
        contract.attivita +
        ", l'Associazione corrisponderà al prestatore d'opera un importo complessivo pari a euro " +
        eur(lordoCent) +
        " al lordo della ritenuta d'acconto del 20%, che verrà corrisposto a fine mandato.",
      gap: 10,
    },
    { text: "2) il prestatore d'opera dichiara che nell'arco dell'anno solare:", gap: 4 },
    contract.altriRapporti === "si"
      ? {
          text:
            "- ha svolto altri rapporti di collaborazione per un totale di € " +
            eur(Math.round(Number(contract.altriRapportiImporto || 0) * 100)) +
            ".",
          indent: 12,
          gap: 8,
        }
      : {
          text: "- non ha svolto altri rapporti di collaborazione occasionale superiori ad euro 5.000,00.",
          indent: 12,
          gap: 8,
        },
    {
      text: "Il suddetto compenso è escluso dal campo di applicazione dell'IVA ai sensi dell'art. 5, comma 2, D.P.R. 633/72 e successive modifiche.",
      gap: 14,
    },
    { text: place + ", " + itDate(contract.dataContratto), gap: 20 },
    { cols: ["L'Associazione", "Il prestatore d'opera"], gap: 24 },
    { cols: ["______________________", "______________________"] },
  ];
  const page2 = [
    { text: "Spett.le Associazione", gap: 2 },
    { text: org, bold: true, gap: 2 },
    { text: address, gap: 2 },
    { text: "C.F. " + fiscal, gap: 22 },
    { text: "RICEVUTA PER PRESTAZIONE OCCASIONALE n. " + numero, bold: true, size: 13, gap: 14 },
    {
      text:
        "Io sottoscritto/a " +
        name +
        " nato/a a " +
        blank(contract.luogoNascita) +
        " il " +
        blank(itDate(contract.dataNascita), "__/__/____") +
        " e residente a " +
        blank(contract.residenza) +
        " - codice fiscale " +
        blank(contract.codiceFiscale),
      gap: 10,
    },
    { text: "dichiaro", bold: true, gap: 8 },
    {
      text:
        "di ricevere la somma sottoindicata al lordo della ritenuta d'acconto del 20% per prestazioni occasionali svolte nel periodo " +
        period +
        ", " +
        (contract.progetto ? "per le attività svolte per il progetto " + contract.progetto + " e " : "") +
        "per l'attività di " +
        contract.attivita +
        ".",
      gap: 16,
    },
    { cols: ["Compenso lordo", "€ " + eur(lordoCent)], colAt: 0.4, indent: 12, gap: 4 },
    { cols: ["Ritenuta d'acconto (20%)", "€ " + eur(ritenutaCent)], colAt: 0.4, indent: 12, gap: 4 },
    { cols: ["Compenso netto", "€ " + eur(nettoCent)], colAt: 0.4, indent: 12, bold: true, gap: 14 },
    { text: "I suddetti compensi non sono soggetti ad IVA ai sensi dell'art. 5 del D.P.R. 633/72.", gap: 18 },
    { text: place + ", " + itDate(contract.ricevuta.data || contract.dataContratto), gap: 24 },
    { text: "Firma del prestatore d'opera", gap: 22 },
    { text: "______________________" },
  ];
  return makePdf([page1, page2]);
}
