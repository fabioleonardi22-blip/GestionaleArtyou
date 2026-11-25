// Separazione tra i soldi del gestionale e i dati di InfinityMundi.
//
// Il gestionale Artyou e InfinityMundi lavorano in parallelo. InfinityMundi serve solo come termine
// di confronto: le sue copie (movimenti importati e pagamenti ricostruiti dal mirror) restano
// nell'archivio ma non entrano mai in entrate, totali per corso, scadenze, vista docente o scheda
// allievo. Contano solo i pagamenti registrati nel gestionale.
//
// Condiviso da server e browser.
import { importedFinance } from "./imported-finance.js";
import { isReferencePayment, validDate } from "./dues.js";
import { rolesFor } from "./access-roles.js";

export { isReferencePayment };

export function operationalPayments(state) {
  return (state?.payments || []).filter((p) => !isReferencePayment(p));
}

// Stato con i soli pagamenti del gestionale: base per scadenze, vista docente e scheda allievo.
// Non modifica l'archivio: filtra solo ciò che viene letto.
export function operationalState(state) {
  return { ...state, payments: operationalPayments(state) };
}

// Uscite valide: escluse quelle annullate e i versamenti del docente all'associazione
// (sono contanti già incassati come pagamenti, non un costo).
export const OUTGOING_KINDS = ["expenses", "refunds", "transfers"];
export function isActiveOutgoing(kind, r) {
  if (!r || r.annullata === true) return false;
  if (kind === "transfers" && r.direzione && r.direzione !== "Associazione → Docente") return false;
  return true;
}
export function activeOutgoings(state) {
  return Object.fromEntries(
    OUTGOING_KINDS.map((k) => [k, (state?.[k] || []).filter((r) => isActiveOutgoing(k, r))]),
  );
}

const isRoom = (r) => r.categoria === "Costo sale" || r.categoria === "Affitto sale";
// Categorie con un modulo e un totale dedicati nella pagina Uscite.
const FIXED_CATEGORIES = ["Materiali", "Materiali spettacolo", "Magliette", "Assicurazioni"];
const isFixed = (r) => isRoom(r) || FIXED_CATEGORIES.includes(r.categoria);

// Riepilogo della pagina Uscite: totali del periodo per tipo. Importi in centesimi.
export function outgoingsReport(state, { from = "", to = "" } = {}) {
  const inPeriod = (d) => typeof d === "string" && (!from || d >= from) && (!to || d <= to);
  const cents = (v) => Math.round(Number(v) * 100);
  const rows = [];
  for (const kind of OUTGOING_KINDS)
    for (const r of state?.[kind] || []) {
      if (kind === "transfers" && r.direzione && r.direzione !== "Associazione → Docente") continue;
      if (!inPeriod(r.data)) continue;
      const amount = cents(r.importo);
      if (!Number.isFinite(amount) || amount <= 0) continue;
      const tipo =
        kind === "refunds"
          ? "Rimborso docente"
          : kind === "transfers"
            ? "Compenso docente"
            : r.tipo === "Per Corso"
              ? "Spesa di corso"
              : "Spesa generale";
      rows.push({ ...r, kind, tipo, amount, active: isActiveOutgoing(kind, r) });
    }
  rows.sort((a, b) => String(b.data).localeCompare(String(a.data)));
  const sum = (f) => rows.filter((r) => r.active && f(r)).reduce((n, r) => n + r.amount, 0);
  return {
    rows,
    total: sum(() => true),
    general: sum((r) => r.tipo === "Spesa generale"),
    courses: sum((r) => r.tipo === "Spesa di corso"),
    teachers: sum((r) => r.kind !== "expenses"),
    rooms: sum((r) => r.kind === "expenses" && isRoom(r)),
    materials: sum((r) => r.kind === "expenses" && r.categoria === "Materiali"),
    show: sum((r) => r.kind === "expenses" && r.categoria === "Materiali spettacolo"),
    shirts: sum((r) => r.kind === "expenses" && r.categoria === "Magliette"),
    insurance: sum((r) => r.kind === "expenses" && r.categoria === "Assicurazioni"),
    otherGeneral: sum((r) => r.tipo === "Spesa generale" && !isFixed(r)),
    otherCourses: sum((r) => r.tipo === "Spesa di corso" && !isFixed(r)),
    cancelled: rows.filter((r) => !r.active).length,
  };
}


function addShowReceipts(report, source, filter = {}) {
  const feed = source?.showReceipts;
  report.showReceiptsAvailable = feed?.available === true;
  report.showReceiptsUnavailableReason = feed?.available === false ? String(feed.reason || "Fonte non disponibile") : "";
  report.showReceiptsCount = 0;
  report.showReceiptsDuplicates = 0;
  if (!report.showReceiptsAvailable || !Array.isArray(feed.receipts)) return report;
  const inPeriod = (d) => (!filter.from || d >= filter.from) && (!filter.to || d <= filter.to);
  const existingRefs = new Set((source.ledger || []).map((r) => String(r.stripeID || "")).filter(Boolean));
  const existingIds = new Set((source.ledger || []).map((r) => String(r.id || "")));
  const seen = new Set();
  const monthly = new Map(report.monthly.map((r) => [r.month, { ...r }]));
  let added = 0;
  for (const receipt of feed.receipts) {
    const id = String(receipt.id || ""), reference = String(receipt.reference || "");
    if (!id || seen.has(id) || existingIds.has(id) || (reference && existingRefs.has(reference))) {
      report.showReceiptsDuplicates++;
      continue;
    }
    seen.add(id);
    if (!inPeriod(receipt.date)) continue;
    const cents = Math.round(Number(receipt.amount) * 100);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(receipt.date) || !Number.isSafeInteger(cents) || cents <= 0 || receipt.currency !== "EUR") continue;
    const row = {
      id, tipo: "incasso spettacolo", nome: String(receipt.event || "Spettacolo"),
      data: receipt.date, metodo: String(receipt.method || "Pagamento online"),
      importo: cents / 100, amount: cents, origin: "Sito Artyou · spettacoli",
      linked: false, utente: "", corso: "", registratoDa: "Feed aggregato sito",
      paymentStatus: receipt.status
    };
    report.rows.push(row);
    const key = receipt.date.slice(0, 7);
    if (!monthly.has(key)) monthly.set(key, { month: key, incoming: 0, outgoing: 0, net: 0 });
    monthly.get(key).incoming += cents;
    report.incoming += cents;
    report.newIncoming += cents;
    added++;
  }
  report.monthly = [...monthly.values()].sort((a,b) => b.month.localeCompare(a.month)).map((r) => ({...r,net:r.incoming-r.outgoing}));
  report.net = report.incoming - report.outgoing;
  report.showReceiptsCount = added;
  report.rows.sort((a,b) => String(b.data).localeCompare(String(a.data)));
  return report;
}

// Entrate della scuola: pagamenti registrati nel gestionale e incassi verificati degli spettacoli.
// I movimenti InfinityMundi non vengono sommati né usati per deduplicare.
// Le uscite annullate non entrano nel bilancio.
export function schoolFinance(state, filter = {}) {
  const report = importedFinance(
    {
      ...state,
      ...activeOutgoings(state),
      ledger: [],
      financialDecisions: [],
      payments: operationalPayments(state).filter((p) => p.metodo !== "Stripe test"),
    },
    filter,
  );
  report.source = "Pagamenti registrati nel gestionale e incassi spettacoli";
  return addShowReceipts(report, state, filter);
}

// Movimenti InfinityMundi da soli, per consultazione e confronto.
export function referenceFinance(state, filter = {}) {
  const report = importedFinance(
    { ...state, ...activeOutgoings(state), payments: [], membershipPayments: [] },
    filter,
  );
  report.source = "InfinityMundi · solo confronto";
  return report;
}

// Confronto per corso tra gestionale e InfinityMundi. Serve a verificare che il gestionale funzioni:
// non corregge e non somma nulla.
export function compareWithReference(state, filter = {}) {
  const ours = schoolFinance(state, filter),
    ref = referenceFinance(state, filter);
  const refByCourse = new Map(ref.courses.map((c) => [c.id, c.incoming]));
  const courses = ours.courses
    .map((c) => {
      const course = (state.courses || []).find((x) => x.id === c.id);
      const reference = refByCourse.get(c.id) || 0;
      return {
        id: c.id,
        nome: course?.nome || c.id,
        gestionale: c.incoming,
        infinityMundi: reference,
        differenza: c.incoming - reference,
      };
    })
    .filter((r) => r.gestionale || r.infinityMundi);
  return {
    gestionale: ours.incoming,
    infinityMundi: ref.incoming,
    differenza: ours.incoming - ref.incoming,
    courses,
    referenceUnlinked: ref.unlinked.length,
    referenceUnlinkedAmount: ref.unlinked.reduce((n, r) => n + r.amount, 0),
  };
}

// Controlli di un'uscita prima del salvataggio, uguali per server e preview.
// Restituisce il messaggio d'errore oppure null.
export function outgoingProblem(state, kind, input) {
  if (!OUTGOING_KINDS.includes(kind)) return "Tipo di uscita non valido";
  if (!validDate(input?.data)) return "Data dell'uscita non valida";
  const amount = Number(input.importo);
  if (!Number.isFinite(amount) || amount <= 0) return "Importo deve essere positivo";
  const cents = amount * 100;
  if (!Number.isSafeInteger(Math.round(cents)) || Math.abs(cents - Math.round(cents)) > 1e-7)
    return "Importo non valido: inserire un valore positivo con massimo due decimali";
  if (input.nome !== undefined && String(input.nome).length > 200) return "Descrizione troppo lunga";
  if (input.metodo !== undefined && !["Contanti", "Bonifico", "Carta"].includes(input.metodo))
    return "Metodo di pagamento non valido";
  if (input.annullata === true && String(input.motivoAnnullamento || "").trim().length < 4)
    return "Indica il motivo dell'annullamento";
  const courseExists = (id) => (state.courses || []).some((c) => c.id === id);
  if (kind === "expenses") {
    if (!["Generale", "Per Corso"].includes(input.tipo)) return "Tipo spesa non valido";
    if (
      input.tipo === "Per Corso" &&
      (!Array.isArray(input.corsi) || !input.corsi.length || input.corsi.some((id) => !courseExists(id)))
    )
      return "Corsi della spesa non validi";
    return null;
  }
  if (!(state.users || []).some((u) => u.id === input.docente && rolesFor(u).includes("Docente")))
    return "Docente non valido";
  if (input.corso && !courseExists(input.corso)) return "Corso non valido";
  if (kind === "transfers" && !["Associazione → Docente", "Docente → Associazione"].includes(input.direzione))
    return "Direzione trasferimento non valida";
  return null;
}
