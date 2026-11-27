// Pagina Commercialista: il rendiconto per cassa compilato da solo con i movimenti del gestionale.
// Entrate e uscite arrivano da Pagamenti, Tesseramento e Uscite; qui si registrano solo le voci che
// il gestionale non conosce (donazioni, 5 per mille, contributi, prestiti, giroconti) e i saldi
// di inizio anno. A fine anno: PDF stampabile ed Excel con lo stesso schema del foglio.
import {
  ACCOUNTS,
  DEFAULT_CATEGORY_MAP,
  MOVEMENT_METHODS,
  SHEET_BLOCKS,
  SUMMARY_ROWS,
  UNCATEGORIZED,
  VOCE_LABEL,
  VOCI,
  VOCI_MANUALI,
  blockRows,
  blockValue,
  cashMovements,
  movementYears,
  rendiconto,
  sourceSummary,
} from "../rendiconto.js";
import { STYLES, workbook } from "../xlsx-writer.js";
import { ui } from "./state.js";
import { $, button, el, formInput, money, write } from "./core.js";
import { financeIcon, financeStat } from "./finance.js";
import { render } from "./render.js";

const today = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
const euro = (c) => (c ? money(c) : "€ -");
const SOURCE_LABEL = {
  payments: "Pagamenti corsi",
  membershipPayments: "Tesseramento",
  expenses: "Uscite",
  transfers: "Uscite · compensi",
  refunds: "Uscite · rimborsi",
  otherMovements: "Altri movimenti",
  ledger: "Storico InfinityMundi",
};
const itDate = (d) => new Date(d + "T12:00:00").toLocaleDateString("it-IT");
const dayAfter = (d) => {
  const x = new Date(d + "T12:00:00");
  x.setDate(x.getDate() + 1);
  return x.toLocaleDateString("it-IT");
};

function selectedYear() {
  const years = movementYears(ui.snapshot.state);
  if (!years.includes(ui.accountantYear)) ui.accountantYear = Number(today().slice(0, 4));
  return { year: ui.accountantYear, years };
}

function renderAccountant() {
  const state = ui.snapshot.state;
  const { year, years } = selectedYear();
  const report = rendiconto(state, year);
  const readOnly = ui.snapshot.actor.ruolo === "Commercialista" || Boolean(ui.snapshot.capabilities?.consultation);
  const root = el("div", undefined, $("view"));
  root.className = "finance-page accountant-page";

  const top = el("div", undefined, root);
  top.className = "finance-heading";
  financeIcon("balance", top);
  const title = el("div", undefined, top);
  el("h2", "Commercialista", title);
  el(
    "p",
    "Rendiconto per cassa che si compila da solo con pagamenti, tessere e uscite registrati nel gestionale. " +
      "A fine anno scarichi il PDF o l’Excel da consegnare.",
    title,
  );

  const bar = el("div", undefined, root);
  bar.className = "finance-toolbar accountant-toolbar";
  const yearLabel = el("label", "Anno", bar);
  const yearSelect = el("select", undefined, yearLabel);
  for (const y of years) el("option", String(y), yearSelect).value = String(y);
  yearSelect.value = String(year);
  yearSelect.onchange = () => {
    ui.accountantYear = Number(yearSelect.value);
    render();
  };
  button("Scarica PDF", () => printRendiconto(report), bar).className = "accountant-primary";
  button("Scarica Excel", () => downloadExcel(report, state), bar).className = "accountant-secondary";
  const add = button("Registra altro movimento", () => movementEditor(), bar);
  add.className = "accountant-secondary";
  add.disabled = readOnly;

  const c = report.current;
  const stats = el("div", undefined, root);
  stats.className = "finance-stats";
  financeStat(stats, "Entrate " + year, money(c.totals.entrateA + c.totals.entrateC), "green", "income");
  financeStat(stats, "Uscite " + year, money(c.totals.usciteA + c.totals.usciteC), "red", "expense");
  financeStat(stats, "Avanzo/disavanzo d’esercizio", money(c.totals.avanzoEsercizio), "blue", "balance");
  financeStat(stats, "Cassa e banca a fine " + year, money(c.closing.cassaBanca), "purple", "card");

  // Cosa manca per un rendiconto completo.
  const checks = [];
  if (c.opening.source === "non impostato")
    checks.push([
      "Saldi di inizio " + year + " non impostati: cassa e banca partono da zero.",
      "Imposta saldi",
      () => balancesEditor(year),
    ]);
  if (report.warnings.length)
    checks.push([
      report.warnings.length +
        (report.warnings.length === 1 ? " movimento senza" : " movimenti senza") +
        " metodo di pagamento: conteggiati in banca.",
      "Vedi elenco",
      () => warningsDialog(report.warnings),
    ]);
  if (!report.rappresentante)
    checks.push([
      "Manca il nome del rappresentante legale per la firma.",
      "Inserisci",
      () => settingsEditor(),
    ]);
  if (checks.length) {
    const box = el("div", undefined, root);
    box.className = "accountant-checks";
    for (const [text, label, fn] of checks) {
      const row = el("div", undefined, box);
      el("span", text, row);
      const b = button(label, fn, row);
      b.className = "finance-detail-button";
      b.disabled = readOnly && label !== "Vedi elenco";
    }
  }

  const source = el("p", undefined, root);
  source.className = "accountant-source";
  source.append(
    "Fino al " +
      itDate(report.switchDate) +
      " fanno fede i movimenti importati da InfinityMundi; dal " +
      dayAfter(report.switchDate) +
      " quelli registrati nel gestionale. Le uscite vengono sempre dal gestionale.",
  );
  if (report.excludedBeforeSwitch.length) {
    const n = report.excludedBeforeSwitch.length;
    source.append(
      " " +
        n +
        (n === 1 ? " pagamento del gestionale datato" : " pagamenti del gestionale datati") +
        " entro il passaggio non " +
        (n === 1 ? "è contato" : "sono contati") +
        " perché già nello storico.",
    );
  }

  renderSources(root, state, c);

  renderSheet(root, report);

  const movementsPanel = el("section", undefined, root);
  movementsPanel.className = "finance-panel purple";
  const mh = el("div", undefined, movementsPanel);
  mh.className = "finance-panel-heading";
  financeIcon("card", mh);
  el("h3", "Altri movimenti " + year, mh);
  el(
    "p",
    "Entrate e uscite che non passano da Pagamenti o Uscite: erogazioni liberali, 5 per mille, contributi, " +
      "raccolte fondi, prestiti dei soci, versamenti dei contanti in banca.",
    movementsPanel,
  ).className = "finance-caption";
  renderOtherMovements(movementsPanel, year, consultation);

  const settings = el("section", undefined, root);
  settings.className = "finance-panel";
  const sh = el("div", undefined, settings);
  sh.className = "finance-panel-heading";
  financeIcon("search", sh);
  el("h3", "Impostazioni del rendiconto", sh);
  const list = el("dl", undefined, settings);
  list.className = "accountant-settings";
  const o = c.opening;
  el("dt", "Saldi a inizio " + year, list);
  el(
    "dd",
    "Cassa " +
      money(o.cassa) +
      " · Banca " +
      money(o.banca) +
      " · Prestiti soci " +
      money(o.prestitiSoci) +
      " (" +
      o.source +
      ")",
    list,
  );
  el("dt", "Data di passaggio", list);
  el("dd", "InfinityMundi fino al " + itDate(report.switchDate) + ", poi gestionale", list);
  el("dt", "Rappresentante legale", list);
  el("dd", report.rappresentante || "Non indicato", list);
  el("dt", "Voci delle categorie di spesa", list);
  el(
    "dd",
    Object.entries(report.categoryMap)
      .filter(([cat]) => cat !== "Affitto sale")
      .map(([cat, voce]) => cat + " → " + voce.slice(2))
      .join(" · "),
    list,
  );
  const actions = el("div", undefined, settings);
  actions.className = "accountant-settings-actions";
  for (const [label, fn] of [
    ["Saldi di inizio anno", () => balancesEditor(year)],
    ["Voci, passaggio e rappresentante", () => settingsEditor()],
  ]) {
    const b = button(label, fn, actions);
    b.className = "accountant-secondary";
    b.disabled = readOnly;
  }
}

// Da dove arrivano i dati: quanti movimenti ci sono in archivio per ogni fonte e quanti entrano.
function renderSources(root, state, current) {
  const sum = sourceSummary(state);
  const box = el("details", undefined, root);
  box.className = "accountant-sources";
  box.open = current.count === 0;
  el("summary", "Da dove arrivano i dati (" + current.count + " movimenti nel " + current.year + ")", box);
  const t = el("table", undefined, box);
  const h = el("tr", undefined, t);
  for (const x of ["Fonte", "In archivio", "Nel rendiconto", "Note"]) el("th", x, h);
  const years = Object.entries(sum.ledger.years)
    .sort()
    .map(([y, n]) => y + ": " + n)
    .join(" · ");
  const rows = [
    [
      "Storico InfinityMundi (quote e tessere)",
      sum.ledger.total,
      sum.ledger.counted,
      (years ? "Per anno " + years + ". " : "") +
        "Conta fino al " +
        itDate(sum.cutoff) +
        (sum.ledger.badDate ? ". " + sum.ledger.badDate + " con data non leggibile" : ""),
    ],
    [
      "Pagamenti corsi registrati nel gestionale",
      sum.payments.total,
      sum.payments.counted,
      "Contano dal " +
        dayAfter(sum.cutoff) +
        (sum.payments.reference
          ? "; " + sum.payments.reference + " copie InfinityMundi escluse (già nello storico)"
          : ""),
    ],
    [
      "Quote tessere registrate nel gestionale",
      sum.membershipPayments.total,
      sum.membershipPayments.counted,
      "Contano dal " + dayAfter(sum.cutoff),
    ],
    ["Spese (pagina Uscite)", sum.expenses.total, sum.expenses.counted, "Escluse le annullate"],
    [
      "Compensi e rimborsi docenti",
      sum.teachers.total,
      sum.teachers.counted,
      "Esclusi i versamenti del docente",
    ],
    ["Altri movimenti", sum.otherMovements.total, sum.otherMovements.counted, "Esclusi gli annullati"],
  ];
  for (const [label, total, counted, note] of rows) {
    const tr = el("tr", undefined, t);
    el("td", label, tr);
    el("td", String(total), tr).className = "rc-money";
    el("td", String(counted), tr).className = "rc-money";
    el("td", note, tr);
  }
  if (!sum.ledger.total && !sum.payments.total && !sum.membershipPayments.total)
    el(
      "p",
      "In questo archivio non c'è nessun incasso: né storico InfinityMundi né pagamenti registrati. " +
        "Quando registrate un pagamento in Pagamenti Corsi o una tessera, compare qui da solo.",
      box,
    ).className = "finance-warning";
}

// Foglio a schermo: due colonne come il modello della commercialista. Ogni voce apre il dettaglio.
function renderSheet(root, report) {
  const { current: c, previous: p } = report;
  const sheet = el("section", undefined, root);
  sheet.className = "rc-sheet";
  for (const side of ["left", "right"]) {
    const col = el("div", undefined, sheet);
    col.className = "rc-col rc-" + side;
    const table = el("table", undefined, col);
    const head = el("tr", undefined, el("thead", undefined, table));
    el("th", side === "left" ? "Uscite" : "Entrate", head);
    el("th", String(c.year), head).className = "rc-year";
    el("th", String(p.year), head).className = "rc-year";
    const body = el("tbody", undefined, table);
    for (const block of SHEET_BLOCKS)
      for (const row of blockRows(block[side])) {
        const tr = el("tr", undefined, body);
        tr.className = "rc-" + row.kind;
        if (row.kind === "head") {
          const th = el("th", row.label, tr);
          th.colSpan = 3;
          continue;
        }
        const label = el("td", undefined, tr);
        const cur = blockValue(row, c),
          prev = blockValue(row, p);
        if (row.kind === "voce") {
          const b = el("a", row.label, label);
          b.href = "#accountant";
          b.setAttribute("role", "button");
          b.className = "rc-voce";
          b.title = "Vedi i movimenti di questa voce";
          b.onclick = (event) => {
            event.preventDefault();
            voceDialog(report, row.key);
          };
          const n = c.detail[row.key].length;
          if (n) el("small", n + (n === 1 ? " movimento" : " movimenti"), label);
        } else label.textContent = row.label;
        const cc = el("td", euro(cur), tr),
          pc = el("td", euro(prev), tr);
        cc.className = "rc-money" + (cur < 0 ? " negative" : "");
        pc.className = "rc-money" + (prev < 0 ? " negative" : "");
      }
  }
  const summary = el("div", undefined, sheet);
  summary.className = "rc-summary";
  const table = el("table", undefined, summary);
  const head = el("tr", undefined, el("thead", undefined, table));
  el("th", "Riepilogo", head);
  el("th", String(c.year), head).className = "rc-year";
  el("th", String(p.year), head).className = "rc-year";
  const body = el("tbody", undefined, table);
  for (const r of SUMMARY_ROWS) {
    if (!r) continue;
    const [label, f, style] = r;
    const tr = el("tr", undefined, body);
    tr.className = "rc-" + style;
    if (!f) {
      el("th", label, tr).colSpan = 3;
      continue;
    }
    el("td", label, tr);
    for (const y of [c, p]) {
      const v = f(y);
      el("td", euro(v), tr).className = "rc-money" + (v < 0 ? " negative" : "");
    }
  }
}

function voceDialog(report, key) {
  const rows = report.current.detail[key];
  $("detail-title").textContent = VOCE_LABEL[key] + " · " + report.current.year;
  const body = $("detail-body");
  body.replaceChildren();
  el("p", "Totale " + money(report.current.voci[key]) + " · " + rows.length + " movimenti", body).className =
    "finance-caption";
  if (!rows.length) {
    el(
      "p",
      key.startsWith("E.A3") || key === "E.A1.1" || key.startsWith("U.A")
        ? "Nessun movimento in questa voce per l’anno scelto."
        : "Questa voce si compila con «Registra altro movimento».",
      body,
    );
  } else {
    const wrap = el("div", undefined, body);
    wrap.className = "table";
    const t = el("table", undefined, wrap);
    t.className = "rc-detail";
    const h = el("tr", undefined, t);
    for (const x of ["Data", "Descrizione", "Persona", "Conto", "Origine", "Importo"]) el("th", x, h);
    for (const r of rows) {
      const tr = el("tr", undefined, t);
      el("td", r.data, tr);
      el("td", r.description, tr);
      el("td", r.who || "—", tr);
      el("td", r.account + (r.method ? " · " + r.method : ""), tr);
      el("td", SOURCE_LABEL[r.source] || r.source, tr);
      el("td", money(r.amount), tr).className = "rc-money";
    }
  }
  if (key.startsWith("U.A") && !["U.A2.2", "U.A4.2"].includes(key))
    el(
      "p",
      "Le spese arrivano dalla pagina Uscite: la voce dipende dalla categoria (modificabile in «Voci e rappresentante»).",
      body,
    ).className = "finance-caption";
  $("detail").showModal();
}

function warningsDialog(warnings) {
  $("detail-title").textContent = "Movimenti da completare";
  const body = $("detail-body");
  body.replaceChildren();
  el(
    "p",
    "Senza metodo di pagamento il gestionale non sa se il movimento è passato dalla cassa o dalla banca. " +
      "Correggilo nella pagina in cui è stato registrato.",
    body,
  ).className = "finance-caption";
  const ul = el("ul", undefined, body);
  for (const w of warnings) el("li", (w.description || w.key) + " — " + w.reason, ul);
  $("detail").showModal();
}

function renderOtherMovements(panel, year, consultation) {
  const rows = (ui.snapshot.state.otherMovements || [])
    .filter((r) => String(r.data).startsWith(String(year)))
    .sort((a, b) => String(b.data).localeCompare(String(a.data)));
  if (!rows.length) {
    el("p", "Nessun altro movimento nel " + year + ".", panel).className = "finance-caption";
    return;
  }
  const wrap = el("div", undefined, panel);
  wrap.className = "table finance-ledger-wrap";
  const t = el("table", undefined, wrap);
  t.className = "finance-ledger";
  const titles = ["Data", "Tipo", "Voce", "Descrizione", "Conto", "Importo", "Azioni"];
  const h = el("tr", undefined, t);
  for (const x of titles) el("th", x, h);
  for (const r of rows) {
    const tr = el("tr", undefined, t);
    if (r.annullata) tr.className = "outgoing-cancelled";
    const cells = titles.map((x) => {
      const td = el("td", undefined, tr);
      td.dataset.label = x;
      return td;
    });
    cells[0].textContent = r.data;
    el("span", r.tipo, cells[1]).className =
      "finance-badge " + (r.tipo === "Entrata" ? "income" : r.tipo === "Uscita" ? "course" : "membership");
    if (r.annullata) el("span", "Annullato", cells[1]).className = "finance-badge outgoing-void";
    cells[2].textContent = r.tipo === "Giroconto" ? "—" : VOCE_LABEL[r.voce] || r.voce;
    el("span", r.descrizione || "—", cells[3]);
    if (r.controparte) el("small", r.controparte, cells[3]).className = "outgoing-sub";
    if (r.annullata && r.motivoAnnullamento)
      el("small", "Motivo: " + r.motivoAnnullamento, cells[3]).className = "outgoing-sub";
    cells[4].textContent = r.tipo === "Giroconto" ? r.da + " → " + r.a : r.metodo;
    cells[5].textContent = money(Math.round(Number(r.importo) * 100));
    cells[5].className = "finance-money " + (r.tipo === "Uscita" ? "red-text" : "green-text");
    if (!r.annullata && !consultation) {
      button("Modifica", () => movementEditor(r), cells[6]).className = "finance-detail-button";
      button("Annulla", () => cancelMovement(r), cells[6]).className =
        "finance-detail-button outgoing-void-button";
    }
  }
}

function dialogForm(titleText, hint) {
  $("detail-title").textContent = titleText;
  $("detail-body").replaceChildren();
  if (hint) el("p", hint, $("detail-body")).className = "finance-caption";
  const form = el("form", undefined, $("detail-body"));
  form.className = "outgoing-form";
  const dialog = $("detail");
  dialog.classList.add("outgoing-dialog");
  dialog.addEventListener("close", () => dialog.classList.remove("outgoing-dialog"), { once: true });
  return form;
}
function formFooter(form, submitLabel) {
  const error = el("p", undefined, form);
  error.className = "wide finance-warning";
  error.setAttribute("role", "alert");
  error.hidden = true;
  const row = el("div", undefined, form);
  row.className = "outgoing-form-actions wide";
  const cancel = el("button", "Annulla", row);
  cancel.type = "button";
  cancel.className = "outgoing-cancel";
  cancel.onclick = () => $("detail").close();
  const submit = el("button", submitLabel, row);
  submit.type = "submit";
  submit.className = "outgoing-submit";
  return { error, submit };
}
function submitWith(form, footer, run) {
  form.onsubmit = async (event) => {
    event.preventDefault();
    footer.submit.disabled = true;
    footer.error.hidden = true;
    try {
      await run();
      $("detail").close();
    } catch (e) {
      footer.error.textContent = e.message;
      footer.error.hidden = false;
    } finally {
      footer.submit.disabled = false;
    }
  };
}
const select = (form, label, options, value) => {
  const s = el("select", undefined, el("label", label, form));
  for (const [v, text] of options) el("option", text, s).value = v;
  if (value !== undefined) s.value = value;
  return s;
};

function movementEditor(existing) {
  const form = dialogForm(
    existing ? "Modifica movimento" : "Registra altro movimento",
    "Entra subito nella voce scelta del rendiconto. I movimenti non si cancellano: si annullano con un motivo.",
  );
  const type = select(
    form,
    "Tipo",
    [
      ["Entrata", "Entrata"],
      ["Uscita", "Uscita"],
      ["Giroconto", "Giroconto tra cassa e banca"],
    ],
    existing?.tipo || "Entrata",
  );
  const date = formInput(form, "Data", "date", existing?.data || today());
  const amount = formInput(form, "Importo (€)", "number", existing?.importo ?? "");
  amount.min = "0.01";
  amount.step = "0.01";
  const voce = select(form, "Voce del rendiconto", []);
  voce.closest("label").classList.add("wide");
  const method = select(
    form,
    "Metodo",
    MOVEMENT_METHODS.map((m) => [m, m]),
    existing?.metodo || "Bonifico",
  );
  const from = select(
    form,
    "Dal conto",
    ACCOUNTS.map((a) => [a, a]),
    existing?.da || "Cassa",
  );
  const to = select(
    form,
    "Al conto",
    ACCOUNTS.map((a) => [a, a]),
    existing?.a || "Banca",
  );
  const description = formInput(form, "Descrizione", "text", existing?.descrizione || "");
  description.required = false;
  description.maxLength = 300;
  description.placeholder = "Es. erogazione liberale per il festival";
  description.closest("label").classList.add("wide");
  const who = formInput(form, "Da / a chi (facoltativo)", "text", existing?.controparte || "");
  who.required = false;
  who.maxLength = 200;
  who.closest("label").classList.add("wide");
  const sync = () => {
    const move = type.value === "Giroconto";
    for (const s of [voce, method]) s.closest("label").hidden = move;
    for (const s of [from, to]) s.closest("label").hidden = !move;
    if (!move) {
      const keep = voce.value || existing?.voce;
      voce.replaceChildren();
      for (const k of VOCI_MANUALI[type.value]) el("option", VOCE_LABEL[k], voce).value = k;
      voce.value = VOCI_MANUALI[type.value].includes(keep)
        ? keep
        : type.value === "Entrata"
          ? "E.A4.1"
          : "U.A5.1";
    }
  };
  type.onchange = sync;
  sync();
  const footer = formFooter(form, existing ? "Salva modifiche" : "Registra");
  submitWith(form, footer, () =>
    write("rendiconto", {
      action: "movement",
      record: {
        ...(existing ? { id: existing.id } : {}),
        tipo: type.value,
        data: date.value,
        importo: Number(amount.value),
        ...(type.value === "Giroconto"
          ? { da: from.value, a: to.value }
          : { voce: voce.value, metodo: method.value }),
        descrizione: description.value.trim(),
        controparte: who.value.trim(),
      },
    }),
  );
  $("detail").showModal();
}

function cancelMovement(row) {
  const form = dialogForm("Annulla movimento", "Il movimento resta nell’elenco ma esce dal rendiconto.");
  const reason = formInput(form, "Motivo dell’annullamento", "text", "");
  reason.minLength = 4;
  reason.closest("label").classList.add("wide");
  const footer = formFooter(form, "Annulla movimento");
  submitWith(form, footer, () =>
    write("rendiconto", {
      action: "movement",
      record: { ...row, annullata: true, motivoAnnullamento: reason.value.trim() },
    }),
  );
  $("detail").showModal();
}

function balancesEditor(year) {
  const saldi = ui.snapshot.state.rendicontoSettings?.saldi || {};
  const current = saldi[year];
  const computed = rendiconto(ui.snapshot.state, year).current.opening;
  const form = dialogForm(
    "Saldi al 1° gennaio " + year,
    "Quanto c’era in cassa, in banca e quanto l’associazione doveva ai soci a inizio anno. " +
      "Gli anni successivi si calcolano da soli.",
  );
  const value = (k) => (current ? current[k] : computed[k] / 100);
  const cash = formInput(form, "Cassa (€)", "number", value("cassa"));
  const bank = formInput(form, "Banca e depositi postali (€)", "number", value("banca"));
  const loans = formInput(form, "Prestiti da soci (€)", "number", value("prestitiSoci"));
  for (const i of [cash, bank, loans]) i.step = "0.01";
  loans.min = "0";
  const footer = formFooter(form, "Salva saldi");
  submitWith(form, footer, () =>
    write("rendiconto", {
      action: "settings",
      settings: {
        saldi: {
          [year]: { cassa: Number(cash.value), banca: Number(bank.value), prestitiSoci: Number(loans.value) },
        },
      },
    }),
  );
  $("detail").showModal();
}

function settingsEditor() {
  const state = ui.snapshot.state;
  const map = rendiconto(state, ui.accountantYear).categoryMap;
  const form = dialogForm(
    "Voci e rappresentante",
    "Ogni categoria della pagina Uscite finisce in una voce del rendiconto. Le quote corsi vanno in A3.1, " +
      "le tessere in A1.1, i compensi docenti in A2.2 e i rimborsi docenti in A4.2.",
  );
  const rep = formInput(
    form,
    "Rappresentante legale (nome e cognome)",
    "text",
    state.rendicontoSettings?.rappresentante || "",
  );
  rep.required = false;
  rep.maxLength = 120;
  rep.closest("label").classList.add("wide");
  const cutoff = formInput(
    form,
    "Data di passaggio (InfinityMundi fino a questa data inclusa)",
    "date",
    rendiconto(state, ui.accountantYear).switchDate,
  );
  cutoff.closest("label").classList.add("wide");
  const used = new Set((state.expenses || []).map((e) => e.categoria || UNCATEGORIZED));
  const categories = [...new Set([...Object.keys(DEFAULT_CATEGORY_MAP), ...used])].filter(
    (c) => c !== "Affitto sale",
  );
  const options = VOCI.uscite.map(([k, label]) => [k, label]).concat(VOCI.usciteRaccolta);
  const selects = categories.map((cat) => [cat, select(form, cat, options, map[cat] || "U.A5.1")]);
  const footer = formFooter(form, "Salva");
  submitWith(form, footer, () => {
    const categorie = Object.fromEntries(selects.map(([cat, s]) => [cat, s.value]));
    if (categorie["Costo sale"]) categorie["Affitto sale"] = categorie["Costo sale"];
    return write("rendiconto", {
      action: "settings",
      settings: { rappresentante: rep.value, dataPassaggio: cutoff.value, categorie },
    });
  });
  $("detail").showModal();
}

// PDF: stampa del foglio con la finestra del browser ("Salva come PDF").
function printRendiconto(report) {
  const { current: c, previous: p } = report;
  let root = $("print-area");
  if (root) root.remove();
  root = el("section");
  root.id = "print-area";
  root.className = "rc-print";
  el("h1", "Artyou · Rendiconto per cassa " + c.year, root);
  el("p", "Confronto con il " + p.year + " · generato dal gestionale il " + today(), root).className =
    "rc-print-meta";
  const grid = el("div", undefined, root);
  grid.className = "rc-print-grid";
  const yearHead = (tr, label) => {
    el("th", label, tr).className = label === "Entrate" ? "rc-p-split" : "";
    el("th", String(c.year), tr);
    el("th", String(p.year), tr);
  };
  const t = el("table", undefined, grid);
  const gridHead = el("tr", undefined, el("thead", undefined, t));
  yearHead(gridHead, "Uscite");
  yearHead(gridHead, "Entrate");
  const body = el("tbody", undefined, t);
  for (const block of SHEET_BLOCKS) {
    const left = blockRows(block.left),
      right = blockRows(block.right),
      n = Math.max(left.length, right.length);
    for (let i = 0; i < n; i++) {
      const tr = el("tr", undefined, body);
      for (const [side, row] of [left[i], right[i]].entries()) {
        const split = side === 1 ? " rc-p-split" : "";
        if (!row) {
          const empty = el("td", "", tr);
          empty.colSpan = 3;
          empty.className = "rc-p-empty" + split;
          continue;
        }
        const label = el(row.kind === "head" ? "th" : "td", row.label, tr);
        label.className = "rc-p-" + row.kind + split;
        if (row.kind === "head") {
          label.colSpan = 3;
          continue;
        }
        for (const y of [c, p]) {
          const v = blockValue(row, y);
          el("td", euro(v), tr).className = "rc-p-money rc-p-" + row.kind;
        }
      }
    }
  }
  const s = el("table", undefined, root);
  s.className = "rc-print-summary";
  yearHead(el("tr", undefined, el("thead", undefined, s)), "Riepilogo");
  const sb = el("tbody", undefined, s);
  for (const r of SUMMARY_ROWS) {
    if (!r) continue;
    const [label, f, style] = r;
    const tr = el("tr", undefined, sb);
    if (!f) {
      el("th", label, tr).colSpan = 3;
      continue;
    }
    el("td", label, tr).className = "rc-p-" + style;
    for (const y of [c, p]) el("td", euro(f(y)), tr).className = "rc-p-money rc-p-" + style;
  }
  const sign = el("div", undefined, root);
  sign.className = "rc-print-sign";
  el("strong", "Il Rappresentante Legale", sign);
  el("span", report.rappresentante || "(nome cognome)", sign);
  el("span", "", sign).className = "rc-print-line";
  el("p", "Usa «Salva come PDF» nella finestra di stampa del browser.", root);
  document.body.append(root);
  window.print();
}

// Excel: foglio "Rendiconto" con lo stesso schema e foglio "Movimenti" con il dettaglio dell'anno.
function downloadExcel(report, state) {
  const { current: c, previous: p } = report;
  const S = STYLES;
  const cell = (v, s) => ({ v, s });
  const money = (cents, s = S.euro) => cell(Math.round(cents) / 100, s);
  const rows = [
    [cell("Artyou · Rendiconto per cassa " + c.year, S.title)],
    [cell("Confronto con il " + p.year + " · generato dal gestionale il " + today(), S.text)],
    [],
    [
      cell("", S.header),
      cell(c.year, S.header),
      cell(p.year, S.header),
      null,
      cell("", S.header),
      cell(c.year, S.header),
      cell(p.year, S.header),
    ],
  ];
  const styleFor = (kind) =>
    kind === "head"
      ? [S.section, S.section]
      : kind === "voce"
        ? [S.text, S.euro]
        : kind === "total"
          ? [S.bold, S.euroBold]
          : [S.bold, S.result];
  for (const block of SHEET_BLOCKS) {
    const left = blockRows(block.left),
      right = blockRows(block.right),
      n = Math.max(left.length, right.length);
    for (let i = 0; i < n; i++) {
      const line = [];
      for (const [k, row] of [left[i], right[i]].entries()) {
        if (k === 1) line.push(null);
        if (!row) {
          line.push(null, null, null);
          continue;
        }
        const [ls, ms] = styleFor(row.kind);
        if (row.kind === "head") {
          line.push(cell(row.label, ls), cell("", ls), cell("", ls));
          continue;
        }
        line.push(cell(row.label, ls), money(blockValue(row, c), ms), money(blockValue(row, p), ms));
      }
      rows.push(line);
    }
    rows.push([]);
  }
  rows.push([cell("Riepilogo", S.header), cell(c.year, S.header), cell(p.year, S.header)]);
  for (const r of SUMMARY_ROWS) {
    if (!r) {
      rows.push([]);
      continue;
    }
    const [label, f, style] = r;
    if (!f) rows.push([cell(label, S.section), cell("", S.section), cell("", S.section)]);
    else {
      const ms = style === "result" ? S.result : S.euro;
      rows.push([cell(label, style === "result" ? S.bold : S.text), money(f(c), ms), money(f(p), ms)]);
    }
  }
  rows.push([], [], [null, null, null, null, cell("Il Rappresentante Legale", S.bold)]);
  rows.push([null, null, null, null, cell(report.rappresentante || "(nome cognome)", S.text)]);

  const detail = [
    [cell("Movimenti " + c.year, S.title)],
    [],
    ["Data", "Voce", "Descrizione", "Persona", "Conto", "Metodo", "Origine", "Entrata", "Uscita"].map((h) =>
      cell(h, S.header),
    ),
  ];
  for (const r of cashMovements(state).rows.filter((r) => String(r.data).startsWith(String(c.year))))
    detail.push([
      r.data,
      r.voce ? VOCE_LABEL[r.voce] : "Giroconto " + r.account + " → " + r.to,
      r.description,
      r.who || "",
      r.account,
      r.method || "",
      SOURCE_LABEL[r.source] || r.source,
      r.direction === "in" ? money(r.amount) : null,
      r.direction === "out" ? money(r.amount) : null,
    ]);
  const blob = workbook([
    { name: "Rendiconto " + c.year, rows, cols: [52, 14, 14, 3, 56, 14, 14] },
    { name: "Movimenti " + c.year, rows: detail, cols: [12, 44, 40, 24, 9, 12, 18, 12, 12] },
  ]);
  const url = URL.createObjectURL(blob);
  const a = el("a");
  a.href = url;
  a.download = "rendiconto-artyou-" + c.year + ".xlsx";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export { renderAccountant };
