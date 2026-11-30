// Scheda corso del docente: "Visuale Pagamenti" (copertura mensile) e "Gestione Pagamenti"
// con dettaglio iscrizione (occhio) e registrazione pagamento (euro), come in InfinityMundi.
import {
  coverageCell,
  enrollmentPaymentStatus,
  enrollmentPaymentSummary,
  monthLabel,
  paymentMethodLabel,
  paymentMonths,
} from "../teacher-view.js";
import { ui } from "./state.js";
import { $, button, el, money, ref, write } from "./core.js";
import { showDues } from "./dues.js";
import { renderReminderSection } from "./payment-reminders.js";

const icons = {
  eye: "M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Zm10 3.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4Z",
  euro: "M17.5 6.2A7 7 0 0 0 7.8 9.5M17.5 17.8a7 7 0 0 1-9.7-3.3M4 10.5h10M4 13.5h10",
};

function icon(name, parent) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  for (const [k, v] of Object.entries({
    viewBox: "0 0 24 24",
    "aria-hidden": "true",
    focusable: "false",
  }))
    svg.setAttribute(k, v);
  svg.classList.add("pay-action-icon", "pay-action-icon-" + name);
  const path = document.createElementNS(svg.namespaceURI, "path");
  path.setAttribute("d", icons[name]);
  svg.append(path);
  parent.replaceChildren(svg);
}

const euro = (value) => Number(value || 0).toLocaleString("it-IT", { style: "currency", currency: "EUR" });
const longDate = (value) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value || "")
    ? new Date(value + "T12:00:00Z").toLocaleDateString("it-IT", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      })
    : "—";
const monthYear = (value) =>
  /^\d{4}-\d{2}/.test(value || "")
    ? new Date(value.slice(0, 7) + "-01T12:00:00Z").toLocaleDateString("it-IT", {
        month: "long",
        year: "numeric",
        timeZone: "UTC",
      })
    : "—";

function badge(text, tone, parent) {
  const b = el("span", text, parent);
  b.className = "pay-badge pay-badge-" + tone;
  return b;
}

function reportFor(enrollment) {
  return (
    ui.snapshot.dues?.find((r) => r.id === enrollment.id) || { available: false, reason: "Da verificare" }
  );
}

function registeredBy(payment, enrollment) {
  if (payment.registratoDa) {
    const name = ref("users", payment.registratoDa);
    return name === payment.registratoDa ? "Segreteria" : name;
  }
  if (/^stripe/i.test(payment.metodo || "")) return ref("users", enrollment.utente);
  return "Archivio importato";
}

function openDialog(title, kind) {
  const dialog = $("detail");
  $("detail-title").textContent = title;
  $("detail-body").replaceChildren();
  dialog.classList.add("pay-dialog", "pay-dialog-" + kind);
  dialog.addEventListener("close", () => dialog.classList.remove("pay-dialog", "pay-dialog-" + kind), {
    once: true,
  });
  return $("detail-body");
}

export function showEnrollmentDetail(enrollment, payments) {
  const report = reportFor(enrollment),
    summary = enrollmentPaymentSummary(report),
    status = enrollmentPaymentStatus(report),
    student = ui.snapshot.state.users?.find((u) => u.id === enrollment.utente);
  const root = openDialog("Dettaglio Iscrizione", "detail");
  const who = el("div", undefined, root);
  who.className = "pay-detail-who";
  el("h3", ref("users", enrollment.utente), who);
  if (student?.email) el("p", student.email, who);

  const recap = el("section", undefined, root);
  recap.className = "pay-detail-recap";
  el("h4", "Riepilogo Stato Pagamenti", recap);
  // Con il piano da riconciliare i contatori sarebbero falsi zeri: si mostra solo l'avviso.
  if (report.available) {
    const chips = el("div", undefined, recap);
    badge("Pagate: " + summary.paid, "paid", chips);
    badge("In ritardo: " + summary.late, summary.late ? "late" : "late-zero", chips);
  } else el("p", report.reason || "Piano da verificare.", recap).className = "pay-detail-note";

  const facts = el("dl", undefined, root);
  facts.className = "pay-detail-facts";
  const fact = (label, value) => {
    const row = el("div", undefined, facts);
    el("dt", label, row);
    const dd = el("dd", undefined, row);
    if (value instanceof Node) dd.append(value);
    else dd.textContent = value;
    return dd;
  };
  fact("Metodo Pagamento", enrollment.piano || "Da verificare");
  const statusBadge = document.createElement("span");
  statusBadge.textContent = status.label;
  statusBadge.className = "pay-badge pay-badge-" + status.tone;
  fact("Stato Pagamento", statusBadge);
  fact("Importo", summary.amount === null ? "—" : money(summary.amount)).className = "pay-detail-amount";
  fact("Iscritto a partire da", monthYear(enrollment.inizio));
  fact("Prossima Scadenza Pagamento", summary.next ? longDate(summary.next.data) : "Nessuna");
  fact("Rate", summary.available ? summary.paid + "/" + summary.total : "—");

  const history = el("section", undefined, root);
  history.className = "pay-detail-history";
  el("h4", "Storico Pagamenti:", history);
  const own = payments
    .filter((p) => p.iscrizione === enrollment.id)
    .sort((a, b) => String(b.data).localeCompare(String(a.data)));
  if (!own.length) el("p", "Nessun pagamento registrato.", history).className = "pay-detail-note";
  for (const p of own) {
    const item = el("article", undefined, history);
    item.className = "pay-history-item";
    const text = el("div", undefined, item);
    el("strong", "Pagamento - " + euro(p.importo), text);
    el("span", "Registrato da: " + registeredBy(p, enrollment), text);
    el("small", "Registrato il: " + longDate(p.data), text);
    if (p.note) el("em", p.note, text);
    badge(paymentMethodLabel(p.metodo), "method", item);
  }

  renderReminderSection(root, enrollment);

  const actions = el("div", undefined, root);
  actions.className = "pay-detail-actions";
  button("Piano rate completo", () => showDues(enrollment, report), actions).className = "pay-link-button";
  button("Registra pagamento", () => showPaymentForm(enrollment), actions).className = "pay-primary-button";
  if (!$("detail").open) $("detail").showModal();
}

export function showPaymentForm(enrollment) {
  const report = reportFor(enrollment),
    name = ref("users", enrollment.utente);
  const root = openDialog("Registra pagamento", "form");
  el("p", name + " · " + (enrollment.piano || "Piano da verificare"), root).className = "pay-form-intro";
  const form = el("form", undefined, root);
  form.className = "pay-form";
  const amountLabel = el("label", "Importo (€)", form);
  const amount = el("input", undefined, amountLabel);
  amount.type = "number";
  amount.min = "0.01";
  amount.step = "0.01";
  amount.required = true;
  amount.inputMode = "decimal";
  if (report.available && report.next?.remaining) amount.value = (report.next.remaining / 100).toFixed(2);

  const cashLabel = el("label", undefined, form);
  cashLabel.className = "pay-form-check";
  const cash = el("input", undefined, cashLabel);
  cash.type = "checkbox";
  cash.checked = true;
  cashLabel.append("Pagamento in contanti");

  const methodLabel = el("label", "Altro metodo", form);
  methodLabel.className = "pay-form-method";
  const method = el("select", undefined, methodLabel);
  for (const [value, text] of [
    ["Bonifico", "Bonifico"],
    ["Carta", "Carta (POS)"],
    ["PayPal", "PayPal"],
  ])
    el("option", text, method).value = value;
  const syncMethod = () => {
    methodLabel.hidden = cash.checked;
    method.disabled = cash.checked;
  };
  cash.onchange = syncMethod;
  syncMethod();

  const noteLabel = el("label", "Note", form);
  const note = el("textarea", undefined, noteLabel);
  note.maxLength = 2000;
  note.rows = 3;
  note.placeholder = "Es. rata di novembre consegnata a lezione";

  const error = el("p", undefined, form);
  error.className = "pay-form-error";
  error.setAttribute("role", "alert");
  const actions = el("div", undefined, form);
  actions.className = "pay-detail-actions";
  const back = el("button", "Annulla", actions);
  back.type = "button";
  back.className = "pay-link-button";
  back.onclick = () => $("detail").close();
  const save = el("button", "Registra pagamento", actions);
  save.type = "submit";
  save.className = "pay-primary-button";
  if (ui.snapshot?.capabilities?.consultation) save.disabled = true;
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const value = Number(amount.value);
    if (!Number.isFinite(value) || value <= 0) {
      error.textContent = "Inserisci un importo maggiore di zero.";
      return;
    }
    save.disabled = true;
    error.textContent = "";
    try {
      await write("payment", {
        iscrizione: enrollment.id,
        importo: value,
        metodo: cash.checked ? "Contanti" : method.value,
        note: note.value.trim(),
      });
      $("detail").close();
    } catch (err) {
      error.textContent = err.message;
      save.disabled = false;
    }
  };
  if (!$("detail").open) $("detail").showModal();
  amount.focus();
}

export function renderCoursePayments(view, course, enrollments, payments) {
  const months = paymentMonths(course);

  const visual = el("article", undefined, view);
  visual.className = "course-payments-panel pay-panel";
  el("h3", "Visuale Pagamenti", visual);
  if (!enrollments.length) el("p", "Nessun iscritto a questo corso.", visual);
  else if (!months.length) el("p", "Date del corso da verificare.", visual);
  else {
    const wrap = el("div", undefined, visual);
    wrap.className = "pay-coverage-wrap";
    wrap.tabIndex = 0;
    wrap.setAttribute("role", "region");
    wrap.setAttribute("aria-label", "Visuale pagamenti " + course.nome + " (scorrevole)");
    const table = el("table", undefined, wrap);
    table.className = "pay-coverage";
    const head = el("tr", undefined, el("thead", undefined, table));
    el("th", "Iscritto", head).scope = "col";
    for (const month of months) el("th", monthLabel(month), head).scope = "col";
    const body = el("tbody", undefined, table);
    for (const e of enrollments) {
      const row = el("tr", undefined, body),
        name = ref("users", e.utente),
        report = reportFor(e);
      el("th", name, row).scope = "row";
      for (const month of months) {
        const cell = coverageCell(report, month),
          td = el("td", undefined, row);
        td.className = "cov-" + cell.tone;
        const dot = el("span", undefined, td);
        dot.className = "cov-dot";
        td.title =
          name +
          " · " +
          monthLabel(month) +
          " · " +
          cell.label +
          (cell.installment ? " · rata del " + longDate(cell.installment.data) : "");
        dot.setAttribute("aria-label", td.title);
        dot.setAttribute("role", "img");
      }
    }
    const legend = el("p", undefined, visual);
    legend.className = "pay-coverage-legend";
    for (const [tone, text] of [
      ["paid", "Mese coperto"],
      ["partial", "Rata versata in parte"],
      ["unknown", "Piano da verificare"],
    ]) {
      const item = el("span", undefined, legend);
      el("i", undefined, item).className = "cov-swatch cov-" + tone;
      item.append(text);
    }
  }

  const manage = el("article", undefined, view);
  manage.className = "course-payments-panel pay-panel";
  el("h3", "Gestione Pagamenti", manage);
  if (!enrollments.length) {
    el("p", "Nessun iscritto a questo corso.", manage);
    return;
  }
  const wrap = el("div", undefined, manage);
  wrap.className = "pay-manage-wrap";
  const table = el("table", undefined, wrap);
  table.className = "pay-manage";
  const head = el("tr", undefined, el("thead", undefined, table));
  for (const label of ["Iscritto", "Pagamento", "Importo", "Stato", "Azioni"])
    el("th", label, head).scope = "col";
  const body = el("tbody", undefined, table);
  for (const e of enrollments) {
    const report = reportFor(e),
      summary = enrollmentPaymentSummary(report),
      status = enrollmentPaymentStatus(report),
      name = ref("users", e.utente);
    const row = el("tr", undefined, body);
    el("th", name, row).scope = "row";
    el("td", e.piano || "Da verificare", row).dataset.label = "Pagamento";
    el("td", summary.amount === null ? "—" : money(summary.amount), row).dataset.label = "Importo";
    const statusCell = el("td", undefined, row);
    statusCell.dataset.label = "Stato";
    badge(status.label, status.tone, statusCell);
    const actions = el("td", undefined, row);
    actions.className = "pay-actions";
    const eye = button("Dettaglio iscrizione", () => showEnrollmentDetail(e, payments), actions);
    eye.className = "pay-action pay-action-view";
    icon("eye", eye);
    eye.setAttribute("aria-label", "Dettaglio iscrizione di " + name);
    eye.dataset.tip = "Dettaglio iscrizione";
    const add = button("Registra pagamento", () => showPaymentForm(e), actions);
    const settled = report.available && report.remaining === 0;
    add.className = "pay-action pay-action-add" + (settled ? " is-settled" : "");
    icon("euro", add);
    add.setAttribute("aria-label", "Registra pagamento per " + name);
    add.dataset.tip = "Registra pagamento";
  }
}
