// Utilità condivise dell'interfaccia: elementi DOM, chiamate API, tabelle, download.
import { consultationMessage, consultationRequestAllowed } from "../consultation.js";
import { labels, formatValue } from "../fields.js";
import { ui } from "./state.js";
import { adminCoursesTable } from "./courses.js";
import { editable, editor } from "./editor.js";
import { adminUsersTable, names } from "./nav.js";
import { paymentsTable } from "./payments.js";
import { load } from "./session.js";

const $ = (id) => document.getElementById(id);

const resetToken = new URLSearchParams(location.search).get("token");

function el(tag, text, parent) {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  if (parent) parent.append(e);
  return e;
}

function button(label, fn, parent) {
  const b = el("button", label, parent);
  const consultationSafe = [
    "Attiva accesso verificato",
    "Genera codice di attivazione",
    "Importa dati verificati",
    "Crea accesso studente test",
    "Rigenera accesso studente test",
    "Elimina accesso test",
  ];
  if (
    ui.snapshot?.capabilities?.consultation &&
    !consultationSafe.includes(label) &&
    (/write\(|editor\(|financeReconciliationDialog\(/.test(String(fn)) ||
      /^(Nuovo|Nuova|Aggiungi|Crea |Iscriviti|Richiedi tessera|Paga |Registra |Salva |Sospendi|Invia |Riprova dopo|Ripristina |Simula )/.test(
        label,
      ))
  ) {
    b.disabled = true;
    b.title = consultationMessage;
  }
  b.type = "button";
  b.onclick = async () => {
    const disabled = b.disabled;
    b.disabled = true;
    try {
      await fn();
    } catch (e) {
      $("status").textContent = e.message;
    } finally {
      if (b.isConnected) b.disabled = disabled;
    }
  };
  return b;
}

async function api(path, body) {
  if (body && ui.snapshot?.capabilities?.consultation && !consultationRequestAllowed("POST", "/api/" + path))
    throw Error(consultationMessage);
  let r;
  try {
    r = await fetch("/api/" + path, {
      method: body ? "POST" : "GET",
      headers: {...(body ? { "Content-Type": "application/json" } : {}), ...(ui.activeRole ? {"X-Artyou-Role":ui.activeRole} : {})},
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw Error("Connessione al gestionale non disponibile. Riprova tra poco.");
  }
  const raw = await r.text();
  let data;
  try {
    data = raw ? JSON.parse(raw) : {};
  } catch {
    data = {};
  }
  if (!r.ok)
    throw Error(
      data.error?.message ||
        data.error ||
        data.message ||
        (r.status >= 500
          ? "Servizio temporaneamente non disponibile. Riprova tra poco."
          : "Operazione non riuscita"),
    );
  return data;
}

function detail(row) {
  $("detail-title").textContent = "Dettaglio · " + names[ui.section];
  $("detail-body").replaceChildren();
  const dl = el("dl", undefined, $("detail-body"));
  dl.className = "record-details";
  for (const [k, v] of Object.entries(row)) {
    el("dt", labels[k] || k, dl);
    el("dd", formatValue(ui.snapshot.state, k, v), dl);
  }
  $("detail").showModal();
}

function ref(k, id) {
  return ui.snapshot.state[k]?.find((r) => r.id === id)?.nome || id;
}


function enrollmentsTable(rows) {
  const groups = new Map();
  for (const row of rows) {
    const courseId = row.corso || "";
    if (!groups.has(courseId)) groups.set(courseId, []);
    groups.get(courseId).push(row);
  }
  for (const [courseId, entries] of groups) {
    const card = el("article", undefined, $("view"));
    card.className = "enrollment-course-card";
    const head = el("div", undefined, card);
    head.className = "enrollment-course-heading";
    const course = ui.snapshot.state.courses.find(c => c.id === courseId);
    const title = el("div", undefined, head);
    el("h2", course?.nome || courseId || "Corso da assegnare", title);
    if (course?.sede) el("p", "📍 " + course.sede, title);
    const count = el("span", entries.length + (entries.length === 1 ? " allievo" : " allievi"), head);
    count.className = "enrollment-count";
    const wrap = el("div", undefined, card);
    wrap.className = "table enrollment-table";
    const t = el("table", undefined, wrap);
    const header = el("tr", undefined, el("thead", undefined, t));
    for (const label of ["Allievo", "Pagamento", "Data inizio", "Stato", "Azioni"]) {
      const th = el("th", label, header);
      th.scope = "col";
    }
    const body = el("tbody", undefined, t);
    for (const row of entries) {
      const tr = el("tr", undefined, body);
      const student = el("td", undefined, tr);
      el("strong", formatValue(ui.snapshot.state, "utente", row.utente), student);
      const planCell = el("td", undefined, tr);
      const plan = el("span", row.piano || "Da verificare", planCell);
      plan.className = "enrollment-badge " + (row.piano === "Mensile" ? "plan-monthly" : "plan-annual");
      const date = typeof row.inizio === "string" && /^\d{4}-\d{2}-\d{2}$/.test(row.inizio)
        ? row.inizio.split("-").reverse().join("/") : (row.inizio || "Da verificare");
      el("td", date, tr);
      const statusCell = el("td", undefined, tr);
      const status = el("span", row.sospesa === true ? "Sospesa" : row.sospesa === false ? "Attiva" : "Da verificare", statusCell);
      status.className = "enrollment-badge " + (row.sospesa === true ? "is-suspended" : row.sospesa === false ? "is-active" : "is-unknown");
      const actions = el("td", undefined, tr);
      const details = button("Dettagli", () => detail(row), actions);
      details.setAttribute("aria-label", "Dettagli iscrizione " + formatValue(ui.snapshot.state, "utente", row.utente));
      if (ui.snapshot.actor.ruolo === "Amministratore" && editable.enrollments)
        button("Modifica", () => editor("enrollments", row), actions);
    }
  }
  if (!rows.length) el("p", "Nessuna iscrizione disponibile.", $("view"));
}

function table(rows) {
  if (ui.section === "enrollments") {
    enrollmentsTable(rows);
    return;
  }
  if (ui.section === "payments") {
    paymentsTable(rows);
    return;
  }
  if (ui.section === "users" && ui.snapshot.actor.ruolo === "Amministratore") {
    adminUsersTable(rows);
    return;
  }
  if (ui.section === "courses" && ui.snapshot.actor.ruolo === "Amministratore") {
    adminCoursesTable(rows);
    return;
  }
  const wrap = el("div", undefined, $("view"));
  wrap.className = "table";
  const t = el("table", undefined, wrap);
  const keys = [...new Set(rows.flatMap((r) => Object.keys(r)))]
    .filter((k) => !["id", "sourceExports", "snapshot"].includes(k))
    .slice(0, 8);
  const h = el("tr", undefined, t);
  keys.forEach((k) => el("th", labels[k] || k, h));
  el("th", "Azioni", h);
  for (const r of rows) {
    const tr = el("tr", undefined, t);
    for (const k of keys) el("td", formatValue(ui.snapshot.state, k, r[k]), tr);
    const actions = el("td", undefined, tr);
    button("Dettaglio", () => detail(r), actions);
    if (
      editable[ui.section] &&
      (ui.snapshot.actor.ruolo === "Amministratore" ||
        (ui.section === "lessons" && ui.snapshot.actor.ruolo === "Docente")) &&
      (ui.section !== "users" || ui.snapshot.capabilities?.registryEdit === true)
    )
      button("Modifica", () => editor(ui.section, r), actions);
  }
  if (!rows.length) el("p", "Nessun dato disponibile.", wrap).className = "table-empty";
}

async function write(path, body) {
  await api(path, { ...body, revision: ui.snapshot.revision });
  await load();
  $("status").textContent = ui.snapshot.demo
    ? "Simulazione salvata solo in questa preview. Nessun invio o addebito reale."
    : "Salvato nel database.";
}

const money = (cents) => (cents / 100).toLocaleString("it-IT", { style: "currency", currency: "EUR" });

function formInput(form, label, type, value) {
  const l = el("label", label, form),
    input = el(type === "textarea" ? "textarea" : "input", undefined, l);
  if (type !== "textarea") input.type = type;
  input.value = value || "";
  input.required = true;
  return input;
}

function downloadText(content, name, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = el("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function download(data) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  const a = el("a");
  a.href = url;
  a.download = "artyou-backup.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Audit 10/10/2026: le tabelle che scorrono in orizzontale devono essere raggiungibili da tastiera
// (WCAG 2.1.1) e annunciate con un nome; su mobile mostrano solo le prime colonne.
function labelScrollRegions(root) {
  for (const wrap of (root || document).querySelectorAll(".table,.ifm-scroll-table")) {
    if (wrap.hasAttribute("tabindex")) continue;
    wrap.tabIndex = 0;
    wrap.setAttribute("role", "region");
    const heading = wrap.closest("section,article,#view")?.querySelector("h1,h2,h3");
    wrap.setAttribute("aria-label", (heading?.textContent?.trim() || "Tabella") + " (scorrevole)");
  }
}

export {
  $,
  resetToken,
  el,
  button,
  api,
  detail,
  ref,
  table,
  write,
  money,
  formInput,
  downloadText,
  download,
  labelScrollRegions,
};

