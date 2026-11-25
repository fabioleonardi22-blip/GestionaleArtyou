import Model from "./demo-model.js";
import { financialAmount, offlineFinance } from "./offline-finance.js";
import { validDate } from "./dues.js";
export function offlineBackup(state) {
  return {
    format: "artyou-offline-demo",
    version: 1,
    createdAt: new Date().toISOString(),
    state: structuredClone(state),
  };
}
export function readOfflineBackup(backup) {
  if (backup?.format !== "artyou-offline-demo" || backup.version !== 1)
    throw Error("Seleziona un backup della versione offline");
  const s = backup.state;
  if (
    !s ||
    !["a", "t1", "m1"].every((id) => s.users?.some((u) => u.id === id)) ||
    s.users.some(
      (u) =>
        !u.email?.endsWith("@example.test") || !["Membro", "Docente", "Amministratore"].includes(u.ruolo),
    )
  )
    throw Error("Il backup deve contenere solo account dimostrativi example.test");
  for (const [id, role] of [
    ["a", "Amministratore"],
    ["t1", "Docente"],
    ["m1", "Membro"],
  ])
    if (s.users.find((u) => u.id === id).ruolo !== role) throw Error("Ruoli della demo non validi");
  const parsed = Model.prepareImport(s);
  for (const name of ["payments", "expenses", "refunds", "transfers", "membershipPayments"])
    for (const row of s[name] || []) {
      financialAmount(row.importo);
      if (!validDate(row.data)) throw Error("Data finanziaria non valida");
    }
  for (const name of [
    "membershipPayments",
    "outbox",
    "documents",
    "documentRequirements",
    "ledgerDecisions",
  ]) {
    if (!Array.isArray(s[name] || [])) throw Error("Collezione non valida");
    parsed[name] = structuredClone(s[name] || []);
  }
  for (const p of parsed.membershipPayments)
    if (!parsed.memberships.some((m) => m.id === p.tessera))
      throw Error("Pagamento tessera senza riferimento");
  for (const d of parsed.documents)
    if (d.blobPath || d.url || d.demo !== true)
      throw Error("Allegati esterni non ammessi nel backup offline");
  offlineFinance(parsed, { ruolo: "Amministratore" });
  return parsed;
}
