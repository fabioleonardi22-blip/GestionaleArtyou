// Uscite: registrazione di spese, compensi e rimborsi docenti in un'unica sezione.
// Le uscite non si cancellano: si annullano con un motivo, così il registro resta completo.
import { rolesFor } from "../access-roles.js";
import { outgoingsReport } from "../money-sources.js";
import { ui } from "./state.js";
import { $, button, el, formInput, money, ref, write } from "./core.js";
import { financeIcon, financeStat } from "./finance.js";
import { render } from "./render.js";

const today = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });

// Ogni voce corrisponde a una collezione già esistente nell'archivio.
// "Costo sale" e "Spese materiali" sono spese con categoria fissa: se scegli dei corsi
// diventano spese di corso, altrimenti restano spese generali.
const TYPES = [
  {
    id: "rooms",
    kind: "expenses",
    title: "Costo sale",
    hint: "Affitto delle sale per lezioni, prove e spettacoli. Puoi collegarlo ai corsi che usano la sala.",
    icon: "calendar",
    categoria: "Costo sale",
    optionalCourses: "Corsi che usano la sala (facoltativo)",
  },
  {
    id: "materials",
    kind: "expenses",
    title: "Spese materiali",
    hint: "Oggetti di scena, costumi, stampe, cancelleria. Puoi collegarle ai corsi che le usano.",
    icon: "card",
    categoria: "Materiali",
    optionalCourses: "Corsi per cui servono i materiali (facoltativo)",
  },
  {
    id: "show",
    kind: "expenses",
    title: "Materiali spettacolo",
    hint: "Scenografie, costumi, luci e attrezzatura per gli spettacoli. Puoi collegarli ai corsi coinvolti.",
    icon: "course",
    categoria: "Materiali spettacolo",
    optionalCourses: "Corsi coinvolti nello spettacolo (facoltativo)",
  },
  {
    id: "shirts",
    kind: "expenses",
    title: "Magliette",
    hint: "Acquisto e stampa delle magliette della scuola o dei corsi.",
    icon: "user",
    categoria: "Magliette",
    optionalCourses: "Corsi a cui sono destinate (facoltativo)",
  },
  {
    id: "insurance",
    kind: "expenses",
    title: "Assicurazioni",
    hint: "Polizze dell'associazione, degli allievi e degli eventi.",
    icon: "balance",
    categoria: "Assicurazioni",
  },
  {
    id: "general",
    kind: "expenses",
    title: "Spesa generale",
    hint: "Utenze, promozione, servizi e altri costi della scuola non legati a un corso.",
    icon: "balance",
  },
  {
    id: "course",
    kind: "expenses",
    title: "Spesa di corso",
    hint: "Costo di uno o più corsi; se scegli più corsi viene diviso in parti uguali.",
    icon: "course",
  },
  {
    id: "transfer",
    kind: "transfers",
    title: "Compenso docente",
    hint: "Quanto l'associazione paga al docente per le lezioni.",
    icon: "user",
  },
  {
    id: "refund",
    kind: "refunds",
    title: "Rimborso docente",
    hint: "Spese anticipate dal docente e restituite dall'associazione.",
    icon: "card",
  },
];
const CATEGORIES = [
  "Utenze",
  "Promozione",
  "Servizi e consulenze",
  "Costo sale",
  "Materiali",
  "Materiali spettacolo",
  "Magliette",
  "Assicurazioni",
  "Altro",
];
const byId = (id) => TYPES.find((t) => t.id === id);
const METHODS = ["Contanti", "Bonifico", "Carta"];

function typeOf(row) {
  if (row.kind === "refunds") return byId("refund");
  if (row.kind === "transfers") return byId("transfer");
  if (row.categoria === "Costo sale" || row.categoria === "Affitto sale") return byId("rooms");
  const fixed = TYPES.find((t) => t.categoria && t.categoria === row.categoria);
  if (fixed) return fixed;
  return row.tipo === "Per Corso" ? byId("course") : byId("general");
}

function renderOutgoings() {
  const root = el("div", undefined, $("view"));
  root.className = "finance-page outgoings-page";
  const top = el("div", undefined, root);
  top.className = "finance-heading";
  financeIcon("expense", top);
  const title = el("div", undefined, top);
  el("h2", "Uscite", title);
  el("p", "Registra spese, compensi e rimborsi. Entrano subito nel bilancio di Finanze.", title);

  const consultation = Boolean(ui.snapshot.capabilities?.consultation);
  const actions = el("div", undefined, root);
  actions.className = "outgoing-actions";
  for (const type of TYPES) {
    const card = button("", () => outgoingEditor(type), actions);
    card.className = "outgoing-action outgoing-" + type.id;
    card.disabled = consultation;
    financeIcon(type.icon, card);
    const text = el("span", undefined, card);
    el("strong", type.title, text);
    el("small", type.hint, text);
  }
  if (consultation)
    el("p", "Modalità consultazione: la registrazione delle uscite è disattivata.", root).className =
      "finance-warning";

  const filters = el("div", undefined, root);
  filters.className = "finance-toolbar";
  const from = formInput(filters, "Dal", "date", ui.outgoingsFrom),
    to = formInput(filters, "Al", "date", ui.outgoingsTo);
  from.required = to.required = false;
  button(
    "Applica periodo",
    () => {
      ui.outgoingsFrom = from.value;
      ui.outgoingsTo = to.value;
      render();
    },
    filters,
  );
  button(
    "Azzera periodo",
    () => {
      ui.outgoingsFrom = "";
      ui.outgoingsTo = "";
      render();
    },
    filters,
  ).className = "finance-reset outgoing-secondary";

  const report = outgoingsReport(ui.snapshot.state, { from: ui.outgoingsFrom, to: ui.outgoingsTo });
  const stats = el("div", undefined, root);
  stats.className = "finance-stats outgoings-stats";
  financeStat(stats, "Totale uscite", money(report.total), "red", "expense");
  financeStat(stats, "Costo sale", money(report.rooms), "blue", "calendar");
  financeStat(stats, "Materiali", money(report.materials), "purple", "card");
  financeStat(stats, "Materiali spettacolo", money(report.show), "purple", "course");
  financeStat(stats, "Magliette", money(report.shirts), "blue", "user");
  financeStat(stats, "Assicurazioni", money(report.insurance), "blue", "balance");
  financeStat(stats, "Altre spese", money(report.otherGeneral + report.otherCourses), "blue", "balance");
  financeStat(stats, "Compensi e rimborsi", money(report.teachers), "green", "user");

  const panel = el("section", undefined, root);
  panel.className = "finance-panel green";
  const head = el("div", undefined, panel);
  head.className = "finance-panel-heading";
  financeIcon("card", head);
  el("h3", "Uscite registrate", head);
  if (report.cancelled)
    el(
      "p",
      report.cancelled + " uscite annullate restano visibili ma non entrano nei totali.",
      panel,
    ).className = "finance-caption";
  if (!report.rows.length) {
    el("p", "Nessuna uscita nel periodo. Usa i pulsanti qui sopra per registrarne una.", panel).className =
      "finance-caption";
    return;
  }
  const wrap = el("div", undefined, panel);
  wrap.className = "table finance-ledger-wrap";
  const t = el("table", undefined, wrap);
  t.className = "finance-ledger outgoings-table";
  const titles = ["Data", "Tipo", "Descrizione", "Corso / docente", "Metodo", "Importo", "Azioni"];
  const h = el("tr", undefined, t);
  for (const x of titles) el("th", x, h);
  for (const r of report.rows) {
    const tr = el("tr", undefined, t);
    if (!r.active) tr.className = "outgoing-cancelled";
    const cells = titles.map((x) => {
      const td = el("td", undefined, tr);
      td.dataset.label = x;
      return td;
    });
    cells[0].textContent = r.data;
    const badge = el("span", typeOf(r).categoria ? typeOf(r).title : r.tipo, cells[1]);
    badge.className = "finance-badge course";
    if (!r.active) el("span", "Annullata", cells[1]).className = "finance-badge outgoing-void";
    el("span", r.nome || r.note || "—", cells[2]);
    if (r.sala) el("small", "Sala: " + r.sala, cells[2]).className = "outgoing-sub";
    if (r.categoria && typeOf(r).categoria !== r.categoria)
      el("small", r.categoria, cells[2]).className = "outgoing-sub";
    if (!r.active && r.motivoAnnullamento)
      el("small", "Motivo: " + r.motivoAnnullamento, cells[2]).className = "outgoing-sub";
    const who = [];
    if (r.kind !== "expenses" && r.docente) who.push(ref("users", r.docente));
    for (const id of r.corsi || (r.corso ? [r.corso] : [])) who.push(ref("courses", id));
    cells[3].textContent = who.join(" · ") || "Generale";
    cells[4].textContent = r.metodo || "—";
    cells[5].textContent = money(r.amount);
    cells[5].className = "finance-money red-text";
    if (r.active && !consultation) {
      button("Modifica", () => outgoingEditor(typeOf(r), r), cells[6]).className = "finance-detail-button";
      button("Annulla", () => cancelOutgoing(r), cells[6]).className =
        "finance-detail-button outgoing-void-button";
    }
  }
}

// Finestra compatta per i moduli delle uscite: il pulsante "Chiudi" generale è sostituito
// dai pulsanti del modulo, affiancati in fondo.
function openOutgoingDialog() {
  const dialog = $("detail");
  dialog.classList.add("outgoing-dialog");
  dialog.addEventListener("close", () => dialog.classList.remove("outgoing-dialog"), { once: true });
  if (!dialog.open) dialog.showModal();
}
function formActions(form, cancelLabel, submitLabel) {
  const row = el("div", undefined, form);
  row.className = "outgoing-form-actions wide";
  const cancel = el("button", cancelLabel, row);
  cancel.type = "button";
  cancel.className = "outgoing-cancel";
  cancel.onclick = () => $("detail").close();
  const submit = el("button", submitLabel, row);
  submit.type = "submit";
  submit.className = "outgoing-submit";
  return submit;
}
const wide = (input) => input.closest("label")?.classList.add("wide");

function outgoingEditor(type, existing) {
  $("detail-title").textContent = (existing ? "Modifica · " : "Registra · ") + type.title;
  $("detail-body").replaceChildren();
  el("p", type.hint, $("detail-body")).className = "finance-caption";
  const form = el("form", undefined, $("detail-body"));
  form.className = "outgoing-form";
  const date = formInput(form, "Data", "date", existing?.data || today()),
    amount = formInput(form, "Importo (€)", "number", existing?.importo ?? ""),
    name = formInput(form, "Descrizione", "text", existing?.nome || "");
  amount.min = "0.01";
  amount.step = "0.01";
  wide(name);
  name.maxLength = 200;
  name.placeholder =
    type.id === "rooms"
      ? "Es. sala prove – 4 lezioni di ottobre"
      : type.id === "materials"
        ? "Es. costumi per lo spettacolo di fine anno"
        : type.kind === "expenses"
          ? "Es. bolletta luce ottobre"
          : "Es. lezioni di ottobre";

  let category, courseBoxes, teacher, course, room;
  if (type.id === "rooms") {
    room = formInput(form, "Sala o sede", "text", existing?.sala || "");
    room.required = false;
    room.maxLength = 120;
    wide(room);
    room.placeholder = "Es. San Giovanni, Via La Spezia 83";
  }
  if (type.kind === "expenses" && !type.categoria) {
    category = el("select", undefined, el("label", "Categoria", form));
    for (const c of CATEGORIES) el("option", c, category);
    if (existing?.categoria) category.value = existing.categoria;
  }
  const courses = ui.snapshot.state.courses.filter((c) => !c.cestinato);
  if (type.id === "course" || type.optionalCourses) {
    const box = el("fieldset", undefined, form);
    box.className = "outgoing-courses wide";
    el("legend", type.optionalCourses || "Corsi a cui attribuire la spesa", box);
    if (type.optionalCourses)
      el("p", "Se ne scegli più di uno, l'importo viene diviso in parti uguali.", box).className =
        "finance-caption";
    const chosen = new Set(existing?.corsi || []);
    courseBoxes = courses.map((c) => {
      const label = el("label", undefined, box),
        input = el("input", undefined, label);
      input.type = "checkbox";
      input.value = c.id;
      input.checked = chosen.has(c.id);
      label.append(c.nome + (c.sede ? " · " + c.sede : ""));
      return input;
    });
  }
  if (type.kind !== "expenses") {
    teacher = el("select", undefined, el("label", "Docente", form));
    teacher.required = true;
    el("option", "Scegli il docente", teacher).value = "";
    for (const u of ui.snapshot.state.users.filter((u) => rolesFor(u).includes("Docente")))
      el("option", u.nome, teacher).value = u.id;
    if (existing?.docente) teacher.value = existing.docente;
    course = el("select", undefined, el("label", "Corso (facoltativo)", form));
    el("option", "Nessun corso specifico", course).value = "";
    for (const c of courses.filter((c) => !teacher.value || c.docente === teacher.value))
      el("option", c.nome + (c.sede ? " · " + c.sede : ""), course).value = c.id;
    if (existing?.corso) course.value = existing.corso;
    teacher.onchange = () => {
      course.replaceChildren();
      el("option", "Nessun corso specifico", course).value = "";
      for (const c of courses.filter((c) => c.docente === teacher.value))
        el("option", c.nome + (c.sede ? " · " + c.sede : ""), course).value = c.id;
    };
  }
  const method = el("select", undefined, el("label", "Metodo di pagamento", form));
  for (const m of METHODS) el("option", m, method);
  if (existing?.metodo) method.value = existing.metodo;
  const note = el("textarea", undefined, el("label", "Note (facoltative)", form));
  note.value = existing?.note || "";
  note.maxLength = 1000;
  note.rows = 2;
  wide(note);

  const error = el("p", undefined, form);
  error.setAttribute("role", "alert");
  error.className = "outgoing-error wide";
  const save = formActions(form, "Annulla", existing ? "Salva modifiche" : "Registra uscita");
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const value = Number(amount.value);
    if (!Number.isFinite(value) || value <= 0)
      return (error.textContent = "Inserisci un importo maggiore di zero.");
    if (!name.value.trim()) return (error.textContent = "Scrivi una breve descrizione.");
    const record = {
      ...(existing ? stripView(existing) : {}),
      data: date.value,
      importo: value,
      nome: name.value.trim(),
      metodo: method.value,
      note: note.value.trim(),
      registratoDa: existing?.registratoDa || ui.snapshot.actor.id,
    };
    if (type.kind === "expenses") {
      record.categoria = type.categoria || category.value;
      const chosen = courseBoxes ? courseBoxes.filter((b) => b.checked).map((b) => b.value) : [];
      if (type.id === "course" && !chosen.length) return (error.textContent = "Scegli almeno un corso.");
      record.tipo = chosen.length ? "Per Corso" : "Generale";
      if (chosen.length) record.corsi = chosen;
      else delete record.corsi;
      if (room) record.sala = room.value.trim();
    } else {
      if (!teacher.value) return (error.textContent = "Scegli il docente.");
      record.docente = teacher.value;
      record.corso = course.value || "";
      if (type.kind === "transfers") record.direzione = "Associazione → Docente";
    }
    save.disabled = true;
    error.textContent = "";
    try {
      await write("records/" + type.kind, { record });
      $("detail").close();
    } catch (err) {
      error.textContent = err.message;
      save.disabled = false;
    }
  };
  openOutgoingDialog();
  amount.focus();
}

// Toglie i campi aggiunti per la visualizzazione prima di salvare.
function stripView(r) {
  const { kind, tipo, amount, active, ...rest } = r;
  if (kind === "expenses") rest.tipo = tipo === "Spesa di corso" ? "Per Corso" : "Generale";
  return rest;
}

function cancelOutgoing(row) {
  $("detail-title").textContent = "Annulla uscita";
  $("detail-body").replaceChildren();
  el(
    "p",
    row.data + " · " + row.tipo + " · " + (row.nome || "") + " · " + money(row.amount),
    $("detail-body"),
  ).className = "finance-caption";
  el(
    "p",
    "L'uscita resta nel registro come annullata e non entra più nei totali. Usalo per registrazioni sbagliate o doppie.",
    $("detail-body"),
  );
  const form = el("form", undefined, $("detail-body"));
  form.className = "outgoing-form";
  const reason = el("textarea", undefined, el("label", "Motivo dell'annullamento", form));
  reason.rows = 2;
  wide(reason);
  reason.required = true;
  reason.minLength = 4;
  reason.maxLength = 500;
  const error = el("p", undefined, form);
  error.setAttribute("role", "alert");
  error.className = "outgoing-error wide";
  const confirm = formActions(form, "Indietro", "Annulla uscita");
  confirm.classList.add("danger");
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    confirm.disabled = true;
    try {
      await write("records/" + row.kind, {
        record: {
          ...stripView(row),
          annullata: true,
          motivoAnnullamento: reason.value.trim(),
          dataAnnullamento: today(),
          annullataDa: ui.snapshot.actor.id,
        },
      });
      $("detail").close();
    } catch (err) {
      error.textContent = err.message;
      confirm.disabled = false;
    }
  };
  openOutgoingDialog();
}

export { renderOutgoings };
