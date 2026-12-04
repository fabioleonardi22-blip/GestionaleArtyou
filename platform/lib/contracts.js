import { randomUUID } from "node:crypto";
import { allowed, fail } from "./access.js";
import {
  associationMissing,
  contractAmounts,
  contractProblem,
  personalDataProblem,
} from "../public/contracts.js";
import { makePdf } from "./simple-pdf.js";
import Model from "./model.cjs";
import { outgoingProblem } from "../public/money-sources.js";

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

const personalOf = (c) => ({
  luogoNascita: c?.luogoNascita || "",
  dataNascita: c?.dataNascita || "",
  residenza: c?.residenza || "",
  codiceFiscale: c?.codiceFiscale || "",
});

// Crea o modifica un contratto (condizioni concordate: docente, periodo, attività, compenso). La ricevuta (lordo, ritenuta 20%, netto) è sempre derivata dal
// compenso del contratto: non si inserisce a mano, quindi le due cifre non possono divergere.
export function saveContract(state, actor, input) {
  allowed(actor, ["Amministratore"]);
  state.contracts ??= [];
  const existing = input.id ? state.contracts.find((c) => c.id === input.id) : null;
  if (input.id && !existing) fail(404, "Contratto non trovato");
  if (existing?.stato === "Annullato") fail(409, "Un contratto annullato non si modifica");
  if (existing?.stato === "Pagato") fail(409, "Un contratto già pagato non si modifica");
  const record = {
    docente: String(input.docente || ""),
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
  const problem = contractProblem(state, { ...record, ...personalOf(existing) });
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
    stato: personalDataProblem(existing || {}) ? "Da compilare" : "Compilato",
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

// Dati dell'associazione che compaiono nel contratto e nella ricevuta. Si inseriscono una volta sola
// dall'amministrazione; in mancanza si usano le variabili d'ambiente.
export function saveAssociation(state, actor, input) {
  allowed(actor, ["Amministratore"]);
  const record = {
    denominazione: clean(input.denominazione, 120),
    sedeLegale: clean(input.sedeLegale, 160),
    codiceFiscale: clean(input.codiceFiscale, 16).toUpperCase(),
    partitaIva: clean(input.partitaIva, 11),
    rappresentante: clean(input.rappresentante, 120),
    luogo: clean(input.luogo || "Roma", 80),
  };
  const missing = associationMissing(record);
  if (missing.length) fail(400, "Mancano: " + missing.join(", "));
  if (!/^(\d{11}|[A-Z0-9]{16})$/.test(record.codiceFiscale))
    fail(400, "Il codice fiscale dell'associazione deve avere 11 cifre o 16 caratteri");
  if (record.partitaIva && !/^\d{11}$/.test(record.partitaIva))
    fail(400, "La partita IVA deve avere 11 cifre");
  state.association = record;
  state.audit ??= [];
  state.audit.push({
    data: new Date().toISOString(),
    azione: "modifica",
    tipo: "association",
    id: "association",
    attore: actor.id,
  });
  return record;
}

export function associationProfile(state, env = process.env) {
  const saved = state.association || {};
  return {
    denominazione: saved.denominazione || clean(env.ARTYOU_LEGAL_NAME, 120),
    sedeLegale: saved.sedeLegale || clean(env.ARTYOU_ADDRESS, 160),
    codiceFiscale: saved.codiceFiscale || clean(env.ARTYOU_FISCAL_CODE, 16),
    partitaIva: saved.partitaIva || "",
    rappresentante:
      saved.rappresentante ||
      state.rendicontoSettings?.rappresentante ||
      clean(env.ARTYOU_LEGAL_REPRESENTATIVE, 120),
    luogo: saved.luogo || "Roma",
  };
}

// Il docente compila i propri dati anagrafici sul modulo: restano nella sua scheda e si scarica il PDF.
export function fillContract(state, actor, input) {
  allowed(actor, ["Docente"]);
  const row = (state.contracts || []).find((c) => c.id === input.id && c.docente === actor.id);
  if (!row) fail(404, "Contratto non trovato");
  if (row.stato === "Annullato") fail(409, "Il contratto è stato annullato");
  if (row.stato === "Pagato") fail(409, "Il contratto è già stato pagato e non si modifica");
  const data = {
    luogoNascita: clean(input.luogoNascita, 160),
    dataNascita: clean(input.dataNascita, 10),
    residenza: clean(input.residenza, 160),
    codiceFiscale: clean(input.codiceFiscale, 16).toUpperCase(),
  };
  const problem = personalDataProblem(data);
  if (problem) fail(400, problem);
  Object.assign(row, data, { stato: "Compilato", compilazione: new Date().toISOString() });
  state.audit ??= [];
  state.audit.push({
    data: row.compilazione,
    azione: "compilazione",
    tipo: "contracts",
    id: row.id,
    attore: actor.id,
  });
  return row;
}

// Registra il pagamento: il compenso LORDO entra tra i compensi docenti (voce U.A2.2 del rendiconto
// per cassa, sezione commercialista); la ritenuta resta indicata nella descrizione come da versare.
export function payContract(state, actor, input) {
  allowed(actor, ["Amministratore"]);
  const row = (state.contracts || []).find((c) => c.id === input.id);
  if (!row) fail(404, "Contratto non trovato");
  if (row.stato === "Annullato") fail(409, "Il contratto è annullato");
  if (row.stato === "Pagato") fail(409, "Il contratto risulta già pagato");
  if (row.stato !== "Compilato") fail(409, "Il docente deve prima compilare il modulo");
  const date = clean(input.data, 10),
    method = String(input.metodo || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) fail(400, "Data del pagamento non valida");
  if (!["Contanti", "Bonifico", "Carta"].includes(method)) fail(400, "Metodo di pagamento non valido");
  const r = row.ricevuta;
  const transfer = modelSave(state, "transfers", {
    docente: row.docente,
    importo: r.lordoCent / 100,
    data: date,
    metodo: method,
    direzione: "Associazione → Docente",
    nome:
      "Contratto " +
      r.numero +
      " · lordo " +
      eur(r.lordoCent) +
      ", ritenuta 20% " +
      eur(r.ritenutaCent) +
      ", netto " +
      eur(r.nettoCent),
    contratto: row.id,
    registratoDa: actor.id,
  });
  row.stato = "Pagato";
  row.pagamento = { data: date, metodo: method, compensoId: transfer.id };
  state.audit ??= [];
  state.audit.push({
    data: new Date().toISOString(),
    azione: "pagamento",
    tipo: "contracts",
    id: row.id,
    attore: actor.id,
  });
  return row;
}

function modelSave(state, kind, record) {
  const problem = outgoingProblem(state, kind, record);
  if (problem) fail(400, problem);
  try {
    return Model.save(state, kind, record);
  } catch (error) {
    fail(409, error?.message || "Dati non validi");
  }
}

export function cancelContract(state, actor, input) {
  allowed(actor, ["Amministratore"]);
  const row = (state.contracts || []).find((c) => c.id === input.id);
  if (!row) fail(404, "Contratto non trovato");
  if (row.stato === "Pagato") fail(409, "Il contratto è già pagato: annulla prima il compenso in Uscite");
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
export function contractPdf(contract, teacher, profile) {
  const missing = associationMissing(profile);
  if (missing.length)
    fail(
      409,
      "Completa i dati dell'associazione (" + missing.join(", ") + ") prima di generare il documento",
    );
  if (personalDataProblem(contract)) fail(409, "Il docente deve prima compilare il modulo con i propri dati");
  const org = clean(profile.denominazione, 120),
    address = clean(profile.sedeLegale, 160),
    fiscal = clean(profile.codiceFiscale + (profile.partitaIva ? " - P.IVA " + profile.partitaIva : ""), 60),
    legalRep = clean(profile.rappresentante, 120);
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
  const place = contract.luogoContratto || profile.luogo || "Roma";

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
