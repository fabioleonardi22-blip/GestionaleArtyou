// Separazione tra i soldi del gestionale e i dati di InfinityMundi.
//
// Il gestionale Artyou e InfinityMundi lavorano in parallelo. InfinityMundi serve solo come termine
// di confronto: le sue copie (movimenti importati e pagamenti ricostruiti dal mirror) restano
// nell'archivio ma non entrano mai in entrate, totali per corso, scadenze, vista docente o scheda
// allievo. Contano solo i pagamenti registrati nel gestionale.
//
// Condiviso da server e browser.
import { importedFinance } from "./imported-finance.js";
import { isReferencePayment } from "./dues.js";

export { isReferencePayment };

export function operationalPayments(state) {
  return (state?.payments || []).filter((p) => !isReferencePayment(p));
}

// Stato con i soli pagamenti del gestionale: base per scadenze, vista docente e scheda allievo.
// Non modifica l'archivio: filtra solo ciò che viene letto.
export function operationalState(state) {
  return { ...state, payments: operationalPayments(state) };
}

// Entrate della scuola: solo pagamenti registrati nel gestionale (quote corsi e tessere).
// I movimenti InfinityMundi non vengono sommati né usati per deduplicare.
export function schoolFinance(state, filter = {}) {
  const report = importedFinance(
    { ...state, ledger: [], financialDecisions: [], payments: operationalPayments(state) },
    filter,
  );
  report.source = "Pagamenti registrati nel gestionale";
  return report;
}

// Movimenti InfinityMundi da soli, per consultazione e confronto.
export function referenceFinance(state, filter = {}) {
  const report = importedFinance({ ...state, payments: [], membershipPayments: [] }, filter);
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
