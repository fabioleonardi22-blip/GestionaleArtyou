// Stato del gestionale con dati personali sostituiti, per la beta (audit 10/10/2026, A7).
// Le relazioni (id, corsi, iscrizioni, presenze, importi) restano uguali, così i flussi si
// provano con numeri realistici; nomi, email, telefoni, note e documenti non escono dall'archivio reale.

const USER_KEEP = new Set([
  "id",
  "ruolo",
  "anno",
  "stato",
  "attivo",
  "active",
  "testAccount",
  "creazione",
  "sede",
  "livello",
]);
// Collezioni che descrivono persone o contengono testi liberi scritti su di loro: si svuotano.
const DROP = new Set([
  "documents",
  "drafts",
  "outbox",
  "audit",
  "webhookEvents",
  "stripeAnomalies",
  "checkouts",
  "activationCodes",
  "testAccess",
  "mirrorDecisions",
  "syncRuns",
  "archives",
  "teacherReports",
]);
// In tutte le altre collezioni si tolgono i campi personali o di testo libero.
const PERSONAL =
  /(nome|cognome|name|email|mail|telefon|phone|cellular|indirizz|address|nascita|birth|fiscal|tax|note|notes|messagg|message|iban|documento|blob|taglia|consens|foto|photo|firma|descrizione|description|causale|pagatore|payer|docenteFonte|allievoFonte)/i;
const KEEP_IN_ALL = new Set(["id"]);
const COURSE_LIKE = new Set(["courses", "campaigns", "lessons", "documentRequirements"]);

export function anonymizeState(state) {
  const out = {};
  const users = Array.isArray(state.users) ? state.users : [];
  const pad = (n) => String(n).padStart(4, "0");
  const label = new Map();
  users.forEach((u, i) => label.set(u.id, { n: pad(i + 1), role: u.ruolo }));
  for (const [kind, value] of Object.entries(state || {})) {
    if (DROP.has(kind)) {
      out[kind] = Array.isArray(value) ? [] : undefined;
      continue;
    }
    if (kind === "users") {
      out.users = users.map((u) => {
        const keep = Object.fromEntries(Object.entries(u).filter(([k]) => USER_KEEP.has(k)));
        const l = label.get(u.id);
        const who =
          u.ruolo === "Docente" ? "Docente" : u.ruolo === "Amministratore" ? "Amministratore" : "Socio";
        return { ...keep, nome: who + " " + l.n, email: who.toLowerCase() + "-" + l.n + "@beta.invalid" };
      });
      continue;
    }
    if (!Array.isArray(value)) {
      out[kind] = structuredClone(value);
      continue;
    }
    out[kind] = value.map((row) => {
      if (!row || typeof row !== "object") return row;
      const clean = {};
      for (const [k, v] of Object.entries(row)) {
        if (KEEP_IN_ALL.has(k)) {
          clean[k] = v;
          continue;
        }
        // nomi di corsi, campagne e lezioni non sono dati personali, i nomi dei docenti sì
        if (COURSE_LIKE.has(kind) && /^(nome|name|titolo|descrizione|description)$/i.test(k)) {
          clean[k] = v;
          continue;
        }
        if (PERSONAL.test(k)) continue;
        clean[k] = structuredClone(v);
      }
      if (kind === "courses" && row.docente && label.has(row.docente))
        clean.docenteFonte = "Docente " + label.get(row.docente).n;
      return clean;
    });
  }
  return out;
}

// Controllo di sicurezza: nessuna email o telefono dell'archivio reale deve comparire nel risultato.
export function leakedValues(original, anonymized) {
  const text = JSON.stringify(anonymized).toLowerCase();
  const leaks = [];
  for (const u of original.users || []) {
    for (const v of [u.email, u.telefono, u.phone, u.cellulare]) {
      const s = String(v || "")
        .trim()
        .toLowerCase();
      if (s.length >= 6 && text.includes(s)) leaks.push(s.replace(/(.{2}).+(.{2})/, "$1…$2"));
    }
    const name = String(u.nome || "")
      .trim()
      .toLowerCase();
    if (name.length >= 6 && text.includes(name)) leaks.push(name.replace(/(.{2}).+(.{2})/, "$1…$2"));
  }
  return leaks;
}
