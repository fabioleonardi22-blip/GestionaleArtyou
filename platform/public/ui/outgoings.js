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
const TYPES = [
  {
    id: "general",
    kind: "expenses",
    title: "Spesa generale",
    hint: "Affitto sale, utenze, materiali, promozione: costi della scuola non legati a un corso.",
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
const CATEGORIES = ["Affitto sale", "Utenze", "Materiali", "Promozione", "Servizi e consulenze", "Altro"];
const METHODS = ["Contanti", "Bonifico", "Carta"];

function typeOf(row) {
  if (row.kind === "refunds") return TYPES[3];
  if (row.kind === "transfers") return TYPES[2];
  return row.tipo === "Per Corso" ? TYPES[1] : TYPES[0];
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
    card.className = "outgoing-action";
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
  ).className = "finance-reset";

  const report = outgoingsReport(ui.snapshot.state, { from: ui.outgoingsFrom, to: ui.outgoingsTo });
  const stats = el("div", undefined, root);
  stats.className = "finance-stats";
  financeStat(stats, "Totale uscite", money(report.total), "red", "expense");
  financeStat(stats, "Spese generali", money(report.general), "blue", "balance");
  financeStat(stats, "Spese dei corsi", money(report.courses), "purple", "course");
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
    const badge = el("span", r.tipo, cells[1]);
    badge.className = "finance-badge course";
    if (!r.active) el("span", "Annullata", cells[1]).className = "finance-badge outgoing-void";
    el("span", r.nome || r.note || "—", cells[2]);
    if (r.categoria) el("small", r.categoria, cells[2]).className = "outgoing-sub";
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
      button("Annulla", () => cancelOutgoing(r), cells[6]).className = "finance-detail-button";
    }
  }
}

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
  name.maxLength = 200;
  name.placeholder =
    type.kind === "expenses" ? "Es. affitto sala San Giovanni – ottobre" : "Es. lezioni di ottobre";

  let category, courseBoxes, teacher, course;
  if (type.kind === "expenses") {
    category = el("select", undefined, el("label", "Categoria", form));
    for (const c of CATEGORIES) el("option", c, category);
    if (existing?.categoria) category.value = existing.categoria;
  }
  const courses = ui.snapshot.state.courses.filter((c) => !c.cestinato);
  if (type.id === "course") {
    const box = el("fieldset", undefined, form);
    box.className = "outgoing-courses";
    el("legend", "Corsi a cui attribuire la spesa", box);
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

  const error = el("p", undefined, form);
  error.setAttribute("role", "alert");
  error.className = "outgoing-error";
  const save = el("button", existing ? "Salva modifiche" : "Registra uscita", form);
  save.type = "submit";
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
      record.categoria = category.value;
      record.tipo = type.id === "course" ? "Per Corso" : "Generale";
      if (type.id === "course") {
        record.corsi = courseBoxes.filter((b) => b.checked).map((b) => b.value);
        if (!record.corsi.length) return (error.textContent = "Scegli almeno un corso.");
      } else delete record.corsi;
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
  if (!$("detail").open) $("detail").showModal();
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
  const reason = el("textarea", undefined, el("label", "Motivo dell'annullamento", form));
  reason.required = true;
  reason.minLength = 4;
  reason.maxLength = 500;
  const error = el("p", undefined, form);
  error.setAttribute("role", "alert");
  const back = el("button", "Indietro", form);
  back.type = "button";
  back.className = "finance-reset";
  back.onclick = () => $("detail").close();
  const confirm = el("button", "Annulla uscita", form);
  confirm.type = "submit";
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
  if (!$("detail").open) $("detail").showModal();
}

export { renderOutgoings };
