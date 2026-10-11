import { HttpError } from "./access.js";
const invalid = (message) => new HttpError(400, message);
const clean = (value) => String(value ?? "").trim();
const emailKey = (value) => clean(value).toLowerCase();
const excluded = new Set(["giggioz@gmail.com"]);
const yes = (value) => /^(si|sì|true|1)$/i.test(clean(value));
export function mergeMirrorUsers(state, rows, filename = "utenti-importati.csv") {
  if (!Array.isArray(rows) || rows.length > 5000) throw invalid("CSV utenti non valido o troppo grande");
  const next = structuredClone(state),
    issues = [],
    stats = { usersCreated: 0, usersUpdated: 0, usersUnchanged: 0, usersExcluded: 0 };
  const ids = new Map(next.users.map((u) => [u.id, u])),
    emails = new Map();
  for (const u of next.users) {
    const key = emailKey(u.email);
    if (key && emails.has(key))
      throw invalid("Email duplicata nell’archivio: riconciliare prima di importare");
    if (key) emails.set(key, u);
  }
  const seenIds = new Set(),
    seenEmails = new Set(),
    accepted = [];
  for (const row of rows) {
    if (!row || typeof row !== "object" || Array.isArray(row)) throw invalid("Riga utenti non valida");
    const id = clean(row.ID),
      email = emailKey(row.Email),
      name = [clean(row.Nome), clean(row.Cognome)].filter(Boolean).join(" ");
    if (excluded.has(email)) {
      stats.usersExcluded++;
      continue;
    }
    if (!id || !name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
      throw invalid("CSV utenti: servono ID, nome ed email valida per ogni riga");
    if (seenIds.has(id) || seenEmails.has(email)) throw invalid("CSV utenti con ID o email duplicati");
    seenIds.add(id);
    seenEmails.add(email);
    const byId = ids.get(id),
      byEmail = emails.get(email);
    if ((byId && emailKey(byId.email) !== email) || (byId && byEmail && byId !== byEmail))
      throw invalid("ID ed email discordanti: verificare l’anagrafica originale");
    const existing = byId || byEmail,
      originalRole = clean(row.Ruoli) || "Membro";
    if (!["Membro", "Docente", "Amministratore"].includes(originalRole))
      throw invalid("Ruolo CSV non riconosciuto");
    const user = {
      ...(existing || {}),
      id: existing?.id || id,
      sourceId: id,
      nome: name,
      email: existing?.email || clean(row.Email),
      ruolo: existing?.ruolo || "Membro",
      ruoloFonte: originalRole,
      anno: clean(row["Anno di Corso"]),
      telefono: clean(row.Telefono),
      telefonoSecondario: clean(row["Telefono Secondario"]),
      taglia: clean(row["Taglia Maglietta"]),
      creazione: clean(row["Data Creazione"]),
      primoAccesso: yes(row["Primo Accesso"]),
      privacyFirmata: yes(row["Privacy Firmata"]),
      statutoFirmato: yes(row["Statuto Firmato"]),
      fotoDisponibile: yes(row.Foto),
      fonte: "InfinityMundi · CSV utenti",
      readOnly: true,
    };
    if (user.ruolo !== originalRole)
      issues.push("Ruolo originale differente: autorizzazioni esistenti conservate per ID " + user.id);
    if (existing) {
      if (JSON.stringify(existing) === JSON.stringify(user)) stats.usersUnchanged++;
      else stats.usersUpdated++;
      Object.assign(existing, user);
    } else {
      next.users.push(user);
      ids.set(id, user);
      emails.set(email, user);
      stats.usersCreated++;
    }
    accepted.push({ ...row });
  }
  const sourceName = /^utenti[\w. -]*\.csv$/i.test(filename) ? filename : "utenti-importati.csv";
  next.sourceExports = { ...(next.sourceExports || {}), [sourceName]: accepted };
  next.importMetadata = {
    ...(next.importMetadata || {}),
    utentiImportati: accepted.length,
    exportUtenti: sourceName,
    ultimoAggiornamentoUtenti: new Date().toISOString(),
    utentiEsclusi: stats.usersExcluded,
  };
  return { state: next, stats, issues };
}
