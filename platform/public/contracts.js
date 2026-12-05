// Contratti di collaborazione occasionale con i docenti e ricevute con ritenuta d'acconto.
// Regole condivise da server e browser: l'amministrazione registra il contratto, il sistema genera
// in automatico UNA ricevuta per ogni contratto (quindi per ogni docente) con lo stesso importo.
import { rolesFor } from "./access-roles.js";
import { validDate } from "./dues.js";

export const WITHHOLDING_RATE = 0.2;
export const ANNUAL_OCCASIONAL_LIMIT_CENTS = 500000;

const toCents = (value) => Math.round(Number(value) * 100);
const validAmount = (value, allowZero = false) => {
  const amount = Number(value),
    cents = amount * 100;
  return (
    value !== "" &&
    value !== null &&
    Number.isFinite(amount) &&
    (allowZero ? amount >= 0 : amount > 0) &&
    Number.isSafeInteger(Math.round(cents)) &&
    Math.abs(cents - Math.round(cents)) <= 1e-7
  );
};

// Importi in centesimi: ritenuta del 20% sul lordo, netto = lordo - ritenuta.
export function contractAmounts(grossEuro) {
  const gross = toCents(grossEuro),
    withholding = Math.round(gross * WITHHOLDING_RATE);
  return { gross, withholding, net: gross - withholding };
}

// Dati anagrafici del prestatore: li compila il docente sul modulo.
export function personalDataProblem(data) {
  if (!String(data?.luogoNascita || "").trim()) return "Indica il luogo di nascita";
  if (!validDate(data?.dataNascita)) return "Indica la data di nascita";
  if (!String(data?.residenza || "").trim()) return "Indica la residenza";
  if (!/^[A-Za-z0-9]{16}$/.test(String(data?.codiceFiscale || "").trim()))
    return "Il codice fiscale deve avere 16 caratteri";
  return "";
}

// Dati dell'associazione necessari a contratto e ricevuta.
export const ASSOCIATION_FIELDS = [
  ["denominazione", "Denominazione completa"],
  ["sedeLegale", "Sede legale"],
  ["codiceFiscale", "Codice fiscale"],
  ["rappresentante", "Legale rappresentante"],
];
export const associationMissing = (profile) =>
  ASSOCIATION_FIELDS.filter(([key]) => !String(profile?.[key] || "").trim()).map(([, label]) => label);

export const activeContracts = (state) => (state?.contracts || []).filter((c) => c.stato !== "Annullato");

// Compenso già concordato con lo stesso docente nell'anno del contratto (esclusi contratto corrente e annullati).
export function yearTotalCents(state, contract) {
  const year = String(contract.periodoDal || "").slice(0, 4);
  return activeContracts(state)
    .filter(
      (c) => c.id !== contract.id && c.docente === contract.docente && String(c.periodoDal).startsWith(year),
    )
    .reduce((sum, c) => sum + toCents(c.compensoLordo), 0);
}

export function contractProblem(state, input) {
  const teacher = (state.users || []).find((u) => u.id === input.docente);
  if (!teacher || !rolesFor(teacher).includes("Docente")) return "Scegli un docente valido";
  if (!validDate(input.periodoDal) || !validDate(input.periodoAl)) return "Indica il periodo del contratto";
  if (input.periodoAl < input.periodoDal) return "La fine del contratto è antecedente all'inizio";
  if (!validAmount(input.compensoLordo)) return "Il compenso lordo deve essere un importo maggiore di zero";
  if (!String(input.attivita || "").trim()) return "Descrivi l'attività svolta dal docente";
  if (String(input.attivita).length > 300 || String(input.progetto || "").length > 300)
    return "Attività o progetto troppo lunghi";
  if (!validDate(input.dataContratto)) return "Data del contratto non valida";
  if (!["no", "si"].includes(input.altriRapporti || "no"))
    return "Dichiarazione su altri rapporti non valida";
  if (input.altriRapporti === "si" && !validAmount(input.altriRapportiImporto, true))
    return "Indica l'importo degli altri rapporti di collaborazione";
  if (String(input.luogoContratto || "").length > 160) return "Luogo del contratto troppo lungo";
  return "";
}

// Avviso (non blocca): soglia di 5.000 € dichiarata nel contratto, sommando gli altri rapporti dell'anno.
export function annualLimitWarning(state, input) {
  if (!validAmount(input.compensoLordo)) return "";
  const other =
    input.altriRapporti === "si" && validAmount(input.altriRapportiImporto, true)
      ? toCents(input.altriRapportiImporto)
      : 0;
  const total = yearTotalCents(state, input) + other + toCents(input.compensoLordo);
  return total > ANNUAL_OCCASIONAL_LIMIT_CENTS
    ? "Con questo contratto il docente supera i 5.000 € di compensi occasionali nell'anno solare."
    : "";
}

// Il docente vede solo i propri contratti; l'amministratore tutti.
export const contractsFor = (state, actor) =>
  (state?.contracts || [])
    .filter((c) => actor.ruolo === "Amministratore" || c.docente === actor.id)
    .slice()
    .sort((a, b) => String(b.periodoDal).localeCompare(String(a.periodoDal)));
