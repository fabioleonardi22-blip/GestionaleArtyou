// Contratti docenti: l'amministrazione registra il contratto di collaborazione occasionale e il sistema
// genera in automatico la ricevuta con ritenuta d'acconto (20%), una per ogni contratto/docente, con lo
// stesso importo. Ogni docente vede e scarica solo i propri documenti dalla sua scheda.
import { rolesFor } from "../access-roles.js";
import { annualLimitWarning, contractAmounts, contractsFor } from "../contracts.js";
import { ui } from "./state.js";
import { $, button, el, money, write } from "./core.js";

const today = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
const itDate = (iso) =>
  /^\d{4}-\d{2}-\d{2}$/.test(iso || "") ? iso.split("-").reverse().join("/") : iso || "—";

async function downloadContract(contract) {
  const response = await fetch("/api/contracts/" + encodeURIComponent(contract.id) + ".pdf", {
    headers: ui.activeRole ? { "X-Artyou-Role": ui.activeRole } : {},
  });
  if (!response.ok) throw Error("Download non riuscito");
  const url = URL.createObjectURL(await response.blob());
  const link = el("a");
  link.href = url;
  link.download = "Contratto e ricevuta " + contract.ricevuta.numero + ".pdf";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function teacherName(id) {
  return ui.snapshot.state.users.find((u) => u.id === id)?.nome || "Docente";
}

// Riquadro con i tre importi della ricevuta: identico per amministrazione e docente.
function receiptSummary(contract, parent) {
  const box = el("div", undefined, parent);
  box.className = "contract-receipt";
  const r = contract.ricevuta;
  el("strong", "Ricevuta " + r.numero, box);
  el("span", "Lordo " + money(r.lordoCent) + " · Ritenuta 20% " + money(r.ritenutaCent), box);
  el("strong", "Netto " + money(r.nettoCent), box);
  return box;
}

function renderContracts() {
  const actor = ui.snapshot.actor,
    admin = actor.ruolo === "Amministratore",
    consultation = Boolean(ui.snapshot.capabilities?.consultation);
  const root = el("div", undefined, $("view"));
  root.className = "finance-page outgoings-page contracts-page";
  el(
    "p",
    admin
      ? "Registra il contratto di collaborazione occasionale. La ricevuta con ritenuta d'acconto del 20% viene creata in automatico per ogni docente, con la stessa cifra del contratto, e compare nella sua scheda."
      : "Qui trovi i tuoi contratti di collaborazione occasionale e le ricevute con la ritenuta d'acconto, con gli stessi importi del contratto.",
    root,
  ).className = "finance-caption";

  if (admin && !consultation) {
    const actions = el("div", undefined, root);
    actions.className = "outgoing-actions";
    const card = button("", () => contractEditor(), actions);
    card.className = "outgoing-action outgoing-transfer";
    el("strong", "Nuovo contratto docente", card);
    el("small", "Contratto + ricevuta con ritenuta d'acconto, generata in automatico.", card);
  }

  const rows = contractsFor(ui.snapshot.state, actor);
  const panel = el("section", undefined, root);
  panel.className = "finance-panel green";
  el("h3", admin ? "Contratti registrati" : "I miei contratti e ricevute", panel);
  if (!rows.length) {
    el(
      "p",
      admin ? "Nessun contratto registrato." : "Non ci sono ancora contratti a tuo nome.",
      panel,
    ).className = "finance-caption";
    return;
  }
  const wrap = el("div", undefined, panel);
  wrap.className = "table finance-ledger-wrap";
  const t = el("table", undefined, wrap);
  t.className = "finance-ledger outgoings-table";
  const titles = [
    ...(admin ? ["Docente"] : []),
    "Periodo",
    "Attività",
    "Lordo",
    "Ritenuta 20%",
    "Netto",
    "Ricevuta",
    "Azioni",
  ];
  const h = el("tr", undefined, t);
  for (const x of titles) el("th", x, h);
  for (const c of rows) {
    const tr = el("tr", undefined, t);
    const cancelled = c.stato === "Annullato";
    if (cancelled) tr.className = "outgoing-cancelled";
    const cells = titles.map((x) => {
      const td = el("td", undefined, tr);
      td.dataset.label = x;
      return td;
    });
    let i = 0;
    if (admin) cells[i++].textContent = teacherName(c.docente);
    cells[i++].textContent = itDate(c.periodoDal) + " – " + itDate(c.periodoAl);
    const what = cells[i++];
    el("span", c.attivita, what);
    if (c.progetto) el("small", "Progetto: " + c.progetto, what).className = "outgoing-sub";
    if (cancelled) {
      el("span", "Annullato", what).className = "finance-badge outgoing-void";
      if (c.motivoAnnullamento)
        el("small", "Motivo: " + c.motivoAnnullamento, what).className = "outgoing-sub";
    }
    for (const key of ["lordoCent", "ritenutaCent", "nettoCent"]) {
      const td = cells[i++];
      td.textContent = money(c.ricevuta[key]);
      td.className = "finance-money";
    }
    cells[i++].textContent = c.ricevuta.numero;
    const act = cells[i];
    button(
      "Scarica PDF",
      () => downloadContract(c).catch((e) => ($("status").textContent = e.message)),
      act,
    ).className = "finance-detail-button";
    if (admin && !cancelled && !consultation) {
      button("Modifica", () => contractEditor(c), act).className = "finance-detail-button";
      button("Annulla", () => cancelContract(c), act).className =
        "finance-detail-button outgoing-void-button";
    }
  }
}

// Riepilogo per la scheda personale del docente (sezione "Il mio profilo").
function renderTeacherContractsCard(parent) {
  const rows = contractsFor(ui.snapshot.state, ui.snapshot.actor).filter((c) => c.stato !== "Annullato");
  const card = el("section", undefined, parent);
  card.className = "finance-panel green teacher-contracts-card";
  el("h3", "I miei contratti e ricevute", card);
  if (!rows.length) {
    el("p", "Non ci sono ancora contratti a tuo nome.", card).className = "finance-caption";
    return card;
  }
  for (const c of rows) {
    const item = el("article", undefined, card);
    item.className = "contract-item";
    el("strong", c.attivita, item);
    el("small", itDate(c.periodoDal) + " – " + itDate(c.periodoAl), item).className = "outgoing-sub";
    receiptSummary(c, item);
    button(
      "Scarica contratto e ricevuta (PDF)",
      () => downloadContract(c).catch((e) => ($("status").textContent = e.message)),
      item,
    ).className = "finance-detail-button";
  }
  return card;
}

function openDialog() {
  const dialog = $("detail");
  dialog.classList.add("outgoing-dialog");
  dialog.addEventListener("close", () => dialog.classList.remove("outgoing-dialog"), { once: true });
  if (!dialog.open) dialog.showModal();
}

function field(form, label, type, value, { required = true, wide = false, max } = {}) {
  const l = el("label", label, form),
    input = el(type === "textarea" ? "textarea" : "input", undefined, l);
  if (type !== "textarea") input.type = type;
  input.value = value ?? "";
  input.required = required;
  if (max) input.maxLength = max;
  if (wide) l.classList.add("wide");
  return input;
}

function contractEditor(existing) {
  $("detail-title").textContent = existing ? "Modifica contratto docente" : "Nuovo contratto docente";
  $("detail-body").replaceChildren();
  el(
    "p",
    "Compila i dati del contratto. Ritenuta e netto della ricevuta sono calcolati dal compenso lordo e non si inseriscono a mano.",
    $("detail-body"),
  ).className = "finance-caption";
  const form = el("form", undefined, $("detail-body"));
  form.className = "outgoing-form";

  const teacher = el("select", undefined, el("label", "Docente", form));
  teacher.required = true;
  el("option", "Scegli il docente", teacher).value = "";
  for (const u of ui.snapshot.state.users.filter((u) => rolesFor(u).includes("Docente")))
    el("option", u.nome, teacher).value = u.id;
  teacher.value = existing?.docente || "";
  if (existing) teacher.disabled = true;

  const birthPlace = field(form, "Nato a (luogo e provincia)", "text", existing?.luogoNascita, {
    required: false,
    max: 160,
  });
  const birthDate = field(form, "Data di nascita", "date", existing?.dataNascita, { required: false });
  const residence = field(form, "Residente a (città, via e numero)", "text", existing?.residenza, {
    required: false,
    wide: true,
    max: 160,
  });
  const fiscal = field(form, "Codice fiscale", "text", existing?.codiceFiscale, { required: false, max: 16 });
  const activity = field(form, "Attività svolta", "text", existing?.attivita, { wide: true, max: 300 });
  activity.placeholder = "Es. conduzione del corso di improvvisazione teatrale";
  const project = field(form, "Progetto da rendicontare (facoltativo)", "text", existing?.progetto, {
    required: false,
    wide: true,
    max: 300,
  });
  const from = field(form, "Dal", "date", existing?.periodoDal);
  const to = field(form, "Al", "date", existing?.periodoAl);
  const gross = field(form, "Compenso lordo (€)", "number", existing?.compensoLordo);
  gross.min = "0.01";
  gross.step = "0.01";

  const preview = el("p", undefined, form);
  preview.className = "contract-preview wide";
  preview.setAttribute("aria-live", "polite");

  const others = el("select", undefined, el("label", "Altri rapporti di collaborazione nell'anno", form));
  el("option", "Nessuno oltre 5.000 €", others).value = "no";
  el("option", "Altri rapporti per un totale di…", others).value = "si";
  others.value = existing?.altriRapporti || "no";
  const othersAmount = field(
    form,
    "Totale altri rapporti (€)",
    "number",
    existing?.altriRapportiImporto || "",
    { required: false },
  );
  othersAmount.min = "0";
  othersAmount.step = "0.01";
  const place = field(form, "Luogo", "text", existing?.luogoContratto || "Roma", { max: 160 });
  const date = field(form, "Data del contratto", "date", existing?.dataContratto || today());

  const warning = el("p", undefined, form);
  warning.className = "finance-warning wide";
  const error = el("p", undefined, form);
  error.setAttribute("role", "alert");
  error.className = "outgoing-error wide";

  const refresh = () => {
    othersAmount.closest("label").hidden = others.value !== "si";
    const value = Number(gross.value);
    if (Number.isFinite(value) && value > 0) {
      const a = contractAmounts(value);
      preview.textContent =
        "Ricevuta automatica: lordo " +
        money(a.gross) +
        " · ritenuta 20% " +
        money(a.withholding) +
        " · netto " +
        money(a.net);
    } else preview.textContent = "";
    warning.textContent = annualLimitWarning(ui.snapshot.state, {
      id: existing?.id,
      docente: teacher.value,
      periodoDal: from.value,
      compensoLordo: gross.value,
      altriRapporti: others.value,
      altriRapportiImporto: othersAmount.value,
    });
  };
  for (const input of [teacher, gross, from, others, othersAmount]) input.addEventListener("input", refresh);
  refresh();

  const actions = el("div", undefined, form);
  actions.className = "outgoing-form-actions wide";
  const cancel = el("button", "Annulla", actions);
  cancel.type = "button";
  cancel.className = "outgoing-cancel";
  cancel.onclick = () => $("detail").close();
  const submit = el("button", existing ? "Salva modifiche" : "Crea contratto e ricevuta", actions);
  submit.type = "submit";
  submit.className = "outgoing-submit";
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    submit.disabled = true;
    error.textContent = "";
    try {
      await write("contracts", {
        record: {
          ...(existing ? { id: existing.id } : {}),
          docente: teacher.value,
          luogoNascita: birthPlace.value,
          dataNascita: birthDate.value,
          residenza: residence.value,
          codiceFiscale: fiscal.value,
          attivita: activity.value,
          progetto: project.value,
          periodoDal: from.value,
          periodoAl: to.value,
          compensoLordo: Number(gross.value),
          altriRapporti: others.value,
          altriRapportiImporto: others.value === "si" ? Number(othersAmount.value || 0) : 0,
          luogoContratto: place.value,
          dataContratto: date.value,
        },
      });
      $("detail").close();
    } catch (err) {
      error.textContent = err.message;
      submit.disabled = false;
    }
  };
  openDialog();
}

function cancelContract(contract) {
  $("detail-title").textContent = "Annulla contratto";
  $("detail-body").replaceChildren();
  el(
    "p",
    teacherName(contract.docente) +
      " · " +
      contract.ricevuta.numero +
      " · lordo " +
      money(contract.ricevuta.lordoCent),
    $("detail-body"),
  ).className = "finance-caption";
  el(
    "p",
    "Il contratto e la sua ricevuta restano nell'elenco come annullati. Il numero della ricevuta non viene riutilizzato.",
    $("detail-body"),
  );
  const form = el("form", undefined, $("detail-body"));
  form.className = "outgoing-form";
  const reason = el("textarea", undefined, el("label", "Motivo dell'annullamento", form));
  reason.rows = 2;
  reason.required = true;
  reason.minLength = 4;
  reason.maxLength = 500;
  reason.closest("label").classList.add("wide");
  const error = el("p", undefined, form);
  error.setAttribute("role", "alert");
  error.className = "outgoing-error wide";
  const actions = el("div", undefined, form);
  actions.className = "outgoing-form-actions wide";
  const back = el("button", "Indietro", actions);
  back.type = "button";
  back.className = "outgoing-cancel";
  back.onclick = () => $("detail").close();
  const confirm = el("button", "Annulla contratto", actions);
  confirm.type = "submit";
  confirm.className = "outgoing-submit danger";
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    confirm.disabled = true;
    try {
      await write("contracts", { action: "cancel", id: contract.id, motivo: reason.value.trim() });
      $("detail").close();
    } catch (err) {
      error.textContent = err.message;
      confirm.disabled = false;
    }
  };
  openDialog();
}

export { renderContracts, renderTeacherContractsCard };
