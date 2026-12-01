import { randomUUID } from "node:crypto";
import { allowed, fail } from "./access.js";
import { financialReceipts } from "../public/financial-reports.js";
export function financeAction(state, actor, input) {
  allowed(actor, ["Amministratore"]);
  const note = String(input.note || "").trim();
  if (note.length < 8 || note.length > 1000)
    fail(400, "Inserisci una nota di verifica tra 8 e 1000 caratteri");
  let previous, next;
  if (input.action === "course") {
    const row = state.ledger?.find((r) => r.id === input.id),
      course = state.courses?.find((c) => c.id === input.courseId);
    if (!row || !course || !["nuovo corso", "rinnovo corso"].includes(String(row.tipo).toLowerCase()))
      fail(400, "Movimento o corso non valido");
    if (row.corso && row.corso !== course.id)
      fail(409, "Movimento già associato a un altro corso: verifica la registrazione originale");
    if (row.corso === course.id) return { unchanged: true };
    previous = { corso: row.corso || "", collegamentoCorso: row.collegamentoCorso || "" };
    row.corso = course.id;
    row.collegamentoCorso = "Verificato dall’amministratore";
    next = { corso: row.corso, collegamentoCorso: row.collegamentoCorso };
  } else if (input.action === "payment") {
    if (!["linked", "additional"].includes(input.mode)) fail(400, "Trattamento pagamento non valido");
    const pending = financialReceipts(state).pending.find((p) => p.key === input.id);
    if (!pending) fail(409, "Pagamento già verificato o dati cambiati: aggiorna la pagina");
    if (input.mode === "linked" && !pending.candidates.includes(input.ledgerId))
      fail(400, "Il movimento scelto non corrisponde a importo, data, utente e metodo");
    if (
      input.mode === "linked" &&
      (state.financialDecisions || []).some(
        (d) => d.mode === "linked" && d.ledgerId === input.ledgerId && d.id !== input.id,
      )
    )
      fail(409, "Movimento già collegato a un altro pagamento");
    state.financialDecisions ??= [];
    previous = state.financialDecisions.find((d) => d.id === input.id) || null;
    next = {
      id: input.id,
      mode: input.mode,
      ...(input.mode === "linked" ? { ledgerId: input.ledgerId } : {}),
      note,
      actor: actor.id,
      date: new Date().toISOString(),
    };
    state.financialDecisions = state.financialDecisions.filter((d) => d.id !== input.id);
    state.financialDecisions.push(next);
  } else fail(400, "Operazione finanziaria non valida");
  state.audit ??= [];
  state.audit.push({
    id: randomUUID(),
    tipo: "riconciliazione finanziaria",
    azione: input.action,
    data: new Date().toISOString(),
    registratoDa: actor.id,
    recordId: input.id,
    note,
    previous: structuredClone(previous),
    next: structuredClone(next),
  });
  return { ok: true };
}
export function validateFinancialDecisions(raw, state) {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) fail(400, "Riconciliazioni finanziarie non valide");
  const ids = new Set(),
    links = new Set();
  return raw.map((d) => {
    if (
      !d ||
      typeof d.id !== "string" ||
      ids.has(d.id) ||
      !["linked", "additional"].includes(d.mode) ||
      typeof d.note !== "string" ||
      d.note.trim().length < 8 ||
      d.note.length > 1000
    )
      fail(400, "Riconciliazione finanziaria non valida");
    ids.add(d.id);
    const colon = d.id.indexOf(":"),
      kind = d.id.slice(0, colon),
      id = d.id.slice(colon + 1);
    if (!["payments", "membershipPayments"].includes(kind) || !(state[kind] || []).some((p) => p.id === id))
      fail(400, "Pagamento riconciliato non presente");
    if (d.mode === "linked") {
      if (!(state.ledger || []).some((r) => r.id === d.ledgerId) || links.has(d.ledgerId))
        fail(400, "Collegamento finanziario non valido o duplicato");
      links.add(d.ledgerId);
    }
    return structuredClone(d);
  });
}
