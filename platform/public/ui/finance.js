import { rolesFor } from "../access-roles.js";
// Finanza: movimenti importati, contabilità offline e riconciliazione.
import { importedFinanceCSV } from "../imported-finance.js?v=20261008-import-review-v1";
import { schoolFinance, referenceFinance, compareWithReference } from "../money-sources.js";
import { offlineFinanceCSV } from "../offline-finance.js";
import { ui } from "./state.js";
import {
  $,
  api,
  button,
  detail,
  download,
  downloadText,
  el,
  formInput,
  money,
  ref,
  table,
  write,
} from "./core.js";
import { goTo, names } from "./nav.js";
import { render } from "./render.js";

async function renderOfflineFinance() {
  const view = $("view");
  el(
    "p",
    "Contabilità della demo locale. Quote corsi e tessere sono conteggiate dai pagamenti registrati; la semplice attivazione di una tessera non genera un incasso. Lo storico richiede una scelta esplicita per evitare duplicati.",
    view,
  );
  const filters = el("div", undefined, view);
  filters.className = "dates";
  const from = formInput(filters, "Dal", "date", ui.financeFrom),
    to = formInput(filters, "Al", "date", ui.financeTo);
  button(
    "Applica periodo",
    () => {
      ui.financeFrom = from.value;
      ui.financeTo = to.value;
      render();
    },
    filters,
  );
  for (const [kind, label] of [
    ["expenses", "Registra spesa"],
    ["refunds", "Registra rimborso docente"],
    ["transfers", "Registra compenso docente"],
  ])
    button(label, () => offlineExpenseEditor(kind), $("toolbar"));
  const report = await api("offline-finance", { from: ui.financeFrom, to: ui.financeTo });
  if (ui.section !== "finance") return;
  const stats = el("div", undefined, view);
  stats.className = "stats dues-stats";
  for (const [label, key] of [
    ["Entrate registrate", "incoming"],
    ["Uscite registrate", "outgoing"],
    ["Saldo del periodo", "net"],
  ]) {
    const card = el("article", undefined, stats);
    el("span", label, card);
    el("strong", money(report[key]), card);
  }
  button(
    "Esporta movimenti CSV",
    () => downloadText(offlineFinanceCSV(report), "artyou-contabilita-demo.csv", "text/csv;charset=utf-8"),
    view,
  );
  el("h2", "Movimenti del periodo", view);
  const wrap = el("div", undefined, view);
  wrap.className = "table";
  const t = el("table", undefined, wrap),
    h = el("tr", undefined, t);
  for (const label of ["Data", "Categoria", "Corso / docente", "Metodo", "Entrata", "Uscita", "Descrizione"])
    el("th", label, h);
  for (const r of report.rows) {
    const tr = el("tr", undefined, t);
    for (const value of [
      r.data,
      r.category,
      r.corso ? ref("courses", r.corso) : r.docente ? ref("users", r.docente) : "Generale",
      r.metodo,
      r.direction === "Entrata" ? money(r.amount) : "—",
      r.direction === "Uscita" ? money(r.amount) : "—",
      r.note,
    ])
      el("td", value, tr);
  }
  if (!report.rows.length) el("p", "Nessun movimento nel periodo selezionato.", view);
  el("h2", "Risultato per corso", view);
  for (const c of report.courses) {
    const card = el("article", undefined, view);
    el("h3", c.nome, card);
    el(
      "p",
      "Entrate " +
        money(c.incoming) +
        " · Uscite attribuite " +
        money(c.outgoing) +
        " · Saldo " +
        money(c.net),
      card,
    );
  }
  el(
    "p",
    "Le spese generali restano nel saldo complessivo. Rimborsi e compensi incidono sul corso solo quando lo scegli esplicitamente.",
    view,
  );
  el("h2", "Riconciliazione dello storico", view);
  el(
    "p",
    report.pending.length +
      " movimenti ancora da verificare, esclusi dai totali. Collegare un movimento al pagamento corrispondente evita di contarlo due volte.",
    view,
  );
  for (const row of ui.snapshot.state.ledger || []) {
    const card = el("article", undefined, view),
      decision = (ui.snapshot.state.ledgerDecisions || []).find((d) => d.id === row.id);
    el("h3", row.data + " · " + money(Math.round(Number(row.importo) * 100)), card);
    el(
      "p",
      "Stato: " +
        (decision?.mode === "linked"
          ? "Collegato a pagamento"
          : decision?.mode === "included"
            ? "Incluso nello storico"
            : decision?.mode === "excluded"
              ? "Escluso"
              : "Da verificare"),
      card,
    );
    const mode = el("select", undefined, card);
    mode.setAttribute("aria-label", "Trattamento movimento " + row.id);
    for (const [value, label] of [
      ["linked", "Collega a pagamento già registrato"],
      ["excluded", "Escludi dal riepilogo"],
      ["included", "Includi come movimento aggiuntivo"],
    ]) {
      const o = el("option", label, mode);
      o.value = value;
    }
    mode.value = decision?.mode || "linked";
    const target = el("select", undefined, card);
    target.setAttribute("aria-label", "Pagamento corrispondente " + row.id);
    for (const collection of ["payments", "membershipPayments"])
      for (const p of ui.snapshot.state[collection] || []) {
        const o = el(
          "option",
          p.data + " · " + money(Math.round(p.importo * 100)) + " · " + p.metodo + " · " + p.id,
          target,
        );
        o.value = collection + ":" + p.id;
      }
    if (decision?.target) target.value = decision.collection + ":" + decision.target;
    const update = () => {
      target.hidden = mode.value !== "linked";
    };
    mode.onchange = update;
    update();
    button(
      "Salva riconciliazione",
      () => {
        const [collection, ...id] = target.value.split(":");
        return write("offline-finance-action", {
          action: "reconcile",
          id: row.id,
          mode: mode.value,
          collection,
          target: id.join(":"),
        });
      },
      card,
    );
  }
}

function offlineExpenseEditor(kind) {
  $("detail-title").textContent =
    kind === "expenses" ? "Spesa" : kind === "refunds" ? "Rimborso docente" : "Compenso docente";
  $("detail-body").replaceChildren();
  const form = el("form", undefined, $("detail-body"));
  const date = formInput(
      form,
      "Data movimento",
      "date",
      new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" }),
    ),
    amount = formInput(form, "Importo (€)", "number", ""),
    note = formInput(form, "Descrizione", "text", "");
  amount.min = "0.01";
  amount.step = "0.01";
  for (const input of [date, amount, note]) input.required = true;
  const label = el("label", "Attribuzione al corso", form),
    course = el("select", undefined, label);
  el("option", "Generale / non attribuito", course).value = "";
  for (const c of ui.snapshot.state.courses) el("option", c.nome + " · " + c.sede, course).value = c.id;
  let teacher;
  if (kind !== "expenses") {
    teacher = el("select", undefined, el("label", "Docente", form));
    for (const u of ui.snapshot.state.users.filter((u) => rolesFor(u).includes("Docente")))
      el("option", u.nome, teacher).value = u.id;
    teacher.required = true;
  }
  const method = el("select", undefined, el("label", "Metodo", form));
  for (const name of ["Contanti", "Bonifico"]) el("option", name, method);
  const error = el("p", undefined, form);
  error.setAttribute("role", "alert");
  el("button", "Salva movimento offline", form).type = "submit";
  form.onsubmit = async (e) => {
    e.preventDefault();
    try {
      await write("offline-finance-action", {
        action: "add",
        kind,
        data: date.value,
        importo: Number(amount.value),
        note: note.value,
        corso: course.value,
        docente: teacher?.value,
        metodo: method.value,
      });
      $("detail").close();
    } catch (err) {
      error.textContent = err.message;
    }
  };
  $("detail").showModal();
}

function renderOfflineStorage() {
  const view = $("view");
  el("h2", "Salvataggio e ripristino offline", view);
  el(
    "p",
    "Le modifiche restano in questo browser quando lo spazio locale è disponibile. Scarica un backup per trasferire la demo su un altro computer o riprenderla dopo la chiusura. Il file contiene tutti i dati di prova ed è leggibile, senza password o servizi esterni.",
    view,
  );
  button(
    "Scarica backup offline completo",
    async () => {
      const r = await api("offline-backup");
      download(r.backup);
    },
    view,
  );
  const file = el("input", undefined, el("label", "Backup offline da aprire", view));
  file.type = "file";
  file.accept = ".json";
  const report = el("pre", undefined, view);
  let backup;
  const restore = button(
    "Ripristina demo dal file",
    async () => {
      if (
        !backup ||
        !confirm(
          "Sostituire i dati di prova con il backup verificato? Verrà prima scaricata una copia completa dello stato attuale.",
        )
      )
        return;
      const current = await api("offline-backup");
      download(current.backup);
      await write("offline-restore", { backup });
    },
    view,
  );
  restore.disabled = true;
  file.onchange = async () => {
    backup = undefined;
    restore.disabled = true;
    try {
      const f = file.files[0];
      if (!f) return;
      if (f.size > 10 * 1024 * 1024) throw Error("Backup oltre 10 MB");
      const candidate = JSON.parse(await f.text()),
        preview = await api("offline-restore-preview", { backup: candidate });
      report.textContent = Object.entries(preview.counts)
        .map(([k, v]) => (names[k] || k) + ": " + v)
        .join("\n");
      backup = candidate;
      restore.disabled = false;
    } catch (err) {
      report.textContent = err.message;
    }
  };
  el("h2", "Storico delle operazioni", view);
  for (const row of (ui.snapshot.state.audit || []).slice(-20).reverse())
    el("p", row.data + " · " + row.azione, view);
  el(
    "p",
    "I documenti sono esempi simulati. Tessere PDF, QR, calendario ICS e CSV vengono generati localmente. Le email non vengono mai spedite.",
    view,
  );
}

function renderOfflinePayments() {
  const view = $("view");
  el(
    "p",
    "Ogni pulsante mostra il residuo della prossima rata registrata. La simulazione aggiorna scadenziario, storico e contabilità, senza addebiti.",
    view,
  );
  for (const enrollment of ui.snapshot.state.enrollments) {
    const dues = ui.snapshot.dues.find((r) => r.id === enrollment.id),
      card = el("article", undefined, view);
    el("h2", ref("courses", enrollment.corso), card);
    el("p", enrollment.piano, card);
    if (!dues?.available) {
      el("p", dues?.reason || "Piano da verificare", card);
      continue;
    }
    el(
      "p",
      "Già versato: " + money(dues.totalPaid) + " · Residuo complessivo: " + money(dues.remaining),
      card,
    );
    if (dues.next && dues.source === "Registrato") {
      el("p", "Prossima rata: " + dues.next.data + " · Da saldare " + money(dues.next.remaining), card);
      button(
        "Simula pagamento di " + money(dues.next.remaining),
        () => write("offline-payment", { iscrizione: enrollment.id }),
        card,
      );
    } else
      el(
        "p",
        dues.remaining === 0
          ? "Piano completamente saldato."
          : "Inserire un piano registrato prima di simulare il pagamento.",
        card,
      );
  }
  el("h2", "Storico dei tuoi pagamenti", view);
  table(ui.snapshot.state.payments);
  button("Consulta tutte le rate", () => goTo("dues"), view);
}

function financeIcon(kind, parent) {
  const paths = {
    income: "M12 3v12m-4-4 4 4 4-4M4 17v4h16v-4",
    expense: "M12 15V3m-4 4 4-4 4 4M4 17v4h16v-4",
    balance: "M4 7h16v14H4zM8 7V3h8v4M8 12h8m-8 4h5",
    course: "m3 7 9-4 9 4-9 4-9-4Zm4 3v6c3 3 7 3 10 0v-6M21 7v9",
    search: "M21 21l-5-5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0",
    download: "M12 3v12m-4-4 4 4 4-4M4 17v4h16v-4",
    user: "M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0M4 21v-2a8 8 0 0 1 16 0v2",
    calendar: "M4 5h16v16H4zM8 3v4m8-4v4M4 11h16",
    card: "M3 5h18v14H3zM3 9h18M7 15h4",
  };
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.8");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(svg.namespaceURI, "path");
  path.setAttribute("d", paths[kind] || paths.balance);
  svg.append(path);
  parent.append(svg);
  return svg;
}

function financeStat(parent, label, value, tone, icon) {
  const box = el("div", undefined, parent);
  box.className = "finance-stat " + tone;
  financeIcon(icon, box);
  const text = el("div", undefined, box);
  el("span", label, text);
  el("strong", value, text);
}

function renderImportedFinance(ledgerOnly = false) {
  const legacyMirror = ui.snapshot.capabilities?.legacyMirror === true;
  const root = el("div", undefined, $("view"));
  if (ledgerOnly && !legacyMirror) {
    el("p", "I movimenti importati sono disattivati in questa installazione.", root);
    return;
  }
  root.className = "finance-page";
  const top = el("div", undefined, root);
  top.className = "finance-heading";
  financeIcon("balance", top);
  const title = el("div", undefined, top);
  el("h2", ledgerOnly ? "Movimenti InfinityMundi" : "Finanze della scuola", title);
  el(
    "p",
    ledgerOnly
      ? "Solo confronto: questi movimenti non entrano nelle entrate del gestionale."
      : legacyMirror
        ? "Incassi registrati nel gestionale, bilanci e confronto con la fonte esterna."
        : "Incassi e uscite registrati direttamente nel gestionale Artyou.",
    title,
  );
  const filters = el("div", undefined, root);
  filters.className = "finance-toolbar";
  const from = formInput(filters, "Dal", "date", ui.importedFrom),
    to = formInput(filters, "Al", "date", ui.importedTo);
  button(
    "Applica periodo",
    () => {
      ui.importedFrom = from.value;
      ui.importedTo = to.value;
      render();
    },
    filters,
  );
  button(
    "Azzera periodo",
    () => {
      ui.importedFrom = "";
      ui.importedTo = "";
      render();
    },
    filters,
  ).className = "finance-reset";
  if (!ledgerOnly) button("Registra un'uscita", () => goTo("outgoings"), filters).className = "finance-out-link";
  let report;
  try {
    const period = { from: ui.importedFrom, to: ui.importedTo };
    report = ledgerOnly
      ? referenceFinance(ui.snapshot.state, period)
      : schoolFinance(ui.snapshot.state, period);
  } catch (error) {
    el("p", error.message, root).setAttribute("role", "alert");
    return;
  }
  const stats = el("div", undefined, root);
  stats.className = "finance-stats";
  financeStat(stats, "Ingressi", money(report.incoming), "green", "income");
  financeStat(stats, "Uscite registrate", money(report.outgoing), "red", "expense");
  financeStat(stats, "Bilancio complessivo", money(report.net), "blue", "balance");
  financeStat(stats, "Movimenti nel periodo", String(report.rows.length), "purple", "card");
  const source = el(
    "p",
    ledgerOnly
      ? "Fonte: copia dei movimenti InfinityMundi. Serve solo a verificare che il gestionale funzioni: nessun importo viene sommato alle entrate della scuola."
      : legacyMirror
        ? "Fonte: pagamenti del gestionale e incassi aggregati degli spettacoli dal sito Artyou. Le fonti esterne restano separate."
        : "Fonte: pagamenti e movimenti registrati direttamente nel gestionale Artyou.",
    root,
  );
  source.className = "finance-source";
  if (!ledgerOnly && report.showReceiptsAvailable === false)
    el("p", "Incassi spettacoli non aggiornati: " + (report.showReceiptsUnavailableReason || "fonte non disponibile") + ". Gli altri totali restano consultabili.", root).className = "finance-warning";
  else if (!ledgerOnly && report.showReceiptsCount)
    el("p", report.showReceiptsCount + " incassi spettacoli aggregati inclusi nel totale; " + (report.showReceiptsDuplicates || 0) + " duplicati esclusi.", root).className = "finance-caption";
  if (report.testPayments)
    el("p", report.testPayments + " pagamenti Stripe test esclusi dalla contabilità reale.", root).className =
      "finance-caption";
  if (report.pending.length)
    el(
      "p",
      report.pending.length +
        " nuovi pagamenti potrebbero essere già nello storico: esclusi dai totali fino alla verifica.",
      root,
    ).className = "finance-warning";
  if (report.unallocatedOutgoing)
    el(
      "p",
      money(report.unallocatedOutgoing) +
        " di uscite sono nel bilancio generale ma non attribuibili con certezza a un corso.",
      root,
    ).className = "finance-warning";
  const section = (name, icon, tone) => {
    const box = el("section", undefined, root);
    box.className = "finance-panel " + tone;
    const header = el("div", undefined, box);
    header.className = "finance-panel-heading";
    financeIcon(icon, header);
    el("h3", name, header);
    return box;
  };
  if (!ledgerOnly) {
    const monthly = section("Bilancio mensile", "calendar", "blue");
    el(
      "p",
      "Entrate da corsi, rinnovi e tesseramenti. Uscite da spese generali, spese corsi, rimborsi e compensi registrati.",
      monthly,
    ).className = "finance-caption";
    const wrap = el("div", undefined, monthly);
    wrap.className = "table finance-months";
    const tableEl = el("table", undefined, wrap),
      head = el("tr", undefined, tableEl);
    for (const label of ["Mese", "Ingressi", "Uscite", "Bilancio", "Dettagli"]) el("th", label, head);
    for (const row of report.monthly) {
      const tr = el("tr", undefined, tableEl);
      const date = new Date(row.month + "-01T12:00:00Z");
      const name = new Intl.DateTimeFormat("it-IT", {
        month: "long",
        year: "numeric",
        timeZone: "UTC",
      }).format(date);
      for (const [i, value] of [name, money(row.incoming), money(row.outgoing), money(row.net)].entries()) {
        const td = el("td", value, tr);
        td.className = i
          ? "finance-money " + (i === 1 ? "green-text" : i === 2 ? "red-text" : "")
          : "finance-month-name";
      }
      button(
        "Vedi movimenti",
        () => {
          const start = row.month + "-01",
            date = new Date(start + "T12:00:00Z");
          date.setUTCMonth(date.getUTCMonth() + 1);
          date.setUTCDate(0);
          ui.importedFrom = start;
          ui.importedTo = date.toISOString().slice(0, 10);
          render();
        },
        el("td", undefined, tr),
      ).className = "finance-detail-button";
    }
    const total = el("tr", undefined, tableEl);
    total.className = "finance-total";
    for (const value of ["Totale", money(report.incoming), money(report.outgoing), money(report.net), ""])
      el("td", value, total);
    const courses = section("Bilancio per corso", "course", "purple");
    if (report.unlinked.length)
      el(
        "p",
        report.unlinked.length +
          " incassi senza corso: inclusi nel totale generale, esclusi dai singoli corsi.",
        courses,
      ).className = "finance-warning";
    const select = el("select", undefined, courses);
    select.setAttribute("aria-label", "Corso del bilancio");
    el("option", "Seleziona un corso", select).value = "";
    for (const c of ui.snapshot.state.courses) el("option", c.nome + " · " + c.sede, select).value = c.id;
    const result = el("div", undefined, courses);
    select.onchange = () => {
      result.replaceChildren();
      const c = report.courses.find((c) => c.id === select.value);
      if (!c) return;
      const cards = el("div", undefined, result);
      cards.className = "finance-stats course-finance-stats";
      financeStat(cards, "Ingressi attribuiti", money(c.incoming), "green", "income");
      financeStat(cards, "Uscite attribuite", money(c.outgoing), "red", "expense");
      financeStat(cards, "Bilancio parziale", money(c.net), "blue", "balance");
      el("p", c.receipts.length + " incassi associati con riferimento al corso.", result).className =
        "finance-caption";
    };
  }
  if (report.issues.length)
    el(
      "p",
      report.issues.length + " movimenti esclusi per dati invalidi, duplicati o tipo da classificare.",
      root,
    ).className = "notice";
  if (legacyMirror && report.importedWarnings.length) {
    const warnings = section("Incassi importati da verificare", "search", "orange");
    el(
      "p",
      report.importedWarnings.length +
        " gruppi con dati coincidenti · " +
        money(report.importedWarnings.reduce((sum, g) => sum + g.additionalAmount, 0)) +
        " nelle righe aggiuntive. Tutte le righe restano incluse nei totali: verificare le ricevute originali prima di considerarle duplicazioni.",
      warnings,
    ).className = "finance-warning";
    for (const group of report.importedWarnings) {
      const first = group.rows[0],
        box = el("div", undefined, warnings);
      box.className = "finance-reconcile-row";
      el(
        "span",
        first.data +
          " · " +
          (first.nomeUtente || ref("users", first.utente)) +
          " · " +
          first.nome +
          " · " +
          money(first.amount) +
          " · " +
          group.rows.length +
          " righe coincidenti",
        box,
      );
      for (const row of group.rows)
        button(
          "Dettaglio " + row.id,
          () => detail((ui.snapshot.state.ledger || []).find((r) => r.id === row.id) || row),
          box,
        ).className = "finance-detail-button";
    }
  }
  const movements = section(ledgerOnly ? "Movimenti InfinityMundi" : "Incassi registrati", "card", "green");
  const toolbar = el("div", undefined, movements);
  toolbar.className = "finance-movement-toolbar";
  const searchBox = el("div", undefined, toolbar);
  searchBox.className = "finance-search";
  financeIcon("search", searchBox);
  const search = el("input", undefined, searchBox);
  search.type = "search";
  search.placeholder = "Cerca allievo, corso o metodo";
  search.setAttribute("aria-label", "Cerca movimenti finanziari");
  const list = el("div", undefined, movements),
    count = el("p", undefined, toolbar);
  count.className = "finance-count";
  const choices = el("div", undefined, movements);
  choices.className = "finance-filter-row";
  movements.insertBefore(choices, list);
  const makeChoice = (label, entries) => {
    const field = el("label", label, choices),
      input = el("select", undefined, field);
    input.setAttribute("aria-label", label);
    for (const [value, name] of entries) el("option", name, input).value = value;
    return input;
  };
  const typeFilter = makeChoice("Tipo movimento", [
    ["", "Tutti i tipi"],
    ...Array.from(new Set(report.rows.map((r) => r.tipo)))
      .sort()
      .map((x) => [x, x]),
  ]);
  const methodFilter = makeChoice("Metodo pagamento", [
    ["", "Tutti i metodi"],
    ...Array.from(new Set(report.rows.map((r) => r.metodo)))
      .sort()
      .map((x) => [x, x]),
  ]);
  const linkFilter = makeChoice("Collegamento corso", [
    ["", "Tutti i movimenti"],
    ["linked", "Corso associato"],
    ["unlinked", "Corso da riconciliare"],
    ["membership", "Tesseramenti"],
  ]);
  const order = makeChoice("Ordina per", [
    ["recent", "Data più recente"],
    ["old", "Data meno recente"],
    ["high", "Importo più alto"],
    ["low", "Importo più basso"],
  ]);
  const filtered = () =>
    report.rows
      .filter(
        (r) =>
          [r.nome, r.nomeUtente, r.metodo, r.tipo, r.linked ? ref("courses", r.corso) : ""]
            .join(" ")
            .toLowerCase()
            .includes(search.value.toLowerCase()) &&
          (!typeFilter.value || r.tipo === typeFilter.value) &&
          (!methodFilter.value || r.metodo === methodFilter.value) &&
          (!linkFilter.value ||
            (linkFilter.value === "linked"
              ? r.linked
              : linkFilter.value === "membership"
                ? String(r.tipo).toLowerCase() === "tesseramento"
                : !r.linked && String(r.tipo).toLowerCase() !== "tesseramento")),
      )
      .sort((a, b) =>
        order.value === "high"
          ? b.amount - a.amount
          : order.value === "low"
            ? a.amount - b.amount
            : order.value === "old"
              ? a.data.localeCompare(b.data)
              : b.data.localeCompare(a.data),
      );
  const exportBtn = button(
    "Esporta CSV",
    () =>
      downloadText(
        importedFinanceCSV({ ...report, rows: filtered() }),
        ledgerOnly ? "infinitymundi-movimenti-confronto.csv" : "artyou-incassi.csv",
        "text/csv;charset=utf-8",
      ),
    toolbar,
  );
  exportBtn.className = "finance-export";
  financeIcon("download", exportBtn);
  const person = (td, name, avatar) => {
    const box = el("div", undefined, td);
    box.className = "finance-person";
    if (avatar) {
      const badge = el(
        "span",
        String(name || "")
          .trim()
          .split(/\s+/)
          .slice(0, 2)
          .map((x) => x[0] || "")
          .join("")
          .toUpperCase() || "—",
        box,
      );
      badge.className = "finance-avatar";
      badge.setAttribute("aria-hidden", "true");
    }
    el("span", name || "—", box);
  };
  const draw = () => {
    list.replaceChildren();
    const rows = filtered();
    count.textContent =
      rows.length + " movimenti · " + money(rows.reduce((total, row) => total + row.amount, 0));
    const wrap = el("div", undefined, list);
    wrap.className = "table finance-ledger-wrap";
    const t = el("table", undefined, wrap);
    t.className = "finance-ledger";
    const h = el("tr", undefined, t);
    const titles = [
      "Tipo",
      "Nome",
      "Data",
      "Metodo",
      "Importo",
      "Utente",
      "Registrato da",
      "Corso",
      "Dettagli",
    ];
    for (const title of titles) el("th", title, h);
    for (const r of rows) {
      const tr = el("tr", undefined, t);
      const cells = titles.map((title) => {
        const td = el("td", undefined, tr);
        td.dataset.label = title;
        return td;
      });
      const membership = String(r.tipo).toLowerCase() === "tesseramento";
      const type = el("span", r.tipo, cells[0]);
      type.className = "finance-badge " + (membership ? "membership" : "course");
      financeIcon(membership ? "user" : "course", type);
      el("span", r.nome || "—", cells[1]);
      cells[1].className = "finance-ledger-name";
      cells[2].textContent = r.data;
      const method = el("span", r.metodo || "—", cells[3]);
      method.className = "finance-badge method";
      financeIcon("card", method);
      cells[4].textContent = money(r.amount);
      cells[4].className = "finance-money green-text";
      person(cells[5], r.nomeUtente || ref("users", r.utente), true);
      person(cells[6], r.registratoDa, false);
      cells[7].textContent = r.linked ? ref("courses", r.corso) : membership ? "—" : "Da riconciliare";
      if (!r.linked && !membership) cells[7].className = "finance-unlinked";
      button(
        "Dettaglio",
        () =>
          detail(
            (ui.snapshot.state[r.collection || "ledger"] || []).find(
              (row) => row.id === (r.originalId || r.id),
            ) || r,
          ),
        cells[8],
      ).className = "finance-detail-button";
    }
    if (!rows.length) el("p", "Nessun movimento nel filtro.", list).className = "finance-empty";
  };
  search.oninput = draw;
  for (const field of [typeFilter, methodFilter, linkFilter, order]) field.onchange = draw;
  button(
    "Azzera filtri",
    () => {
      search.value = "";
      typeFilter.value = "";
      methodFilter.value = "";
      linkFilter.value = "";
      order.value = "recent";
      draw();
    },
    choices,
  ).className = "finance-reset";
  draw();
  if (!ledgerOnly) {
    if (legacyMirror) renderReferenceComparison(root, section);
    return;
  }
  const reconcile = section("Associazione dei movimenti InfinityMundi ai corsi", "course", "purple");
  el(
    "p",
    "Serve solo a rendere confrontabili i totali per corso. I collegamenti si salvano con una nota di verifica e non modificano incassi, iscrizioni o rate del gestionale.",
    reconcile,
  ).className = "finance-caption";
  if (!report.unlinked.length && !report.pending.length)
    el("p", "Nessun movimento da riconciliare nel periodo.", reconcile);
  for (const row of report.unlinked) {
    const box = el("div", undefined, reconcile);
    box.className = "finance-reconcile-row";
    el(
      "span",
      row.data +
        " · " +
        row.nome +
        " · " +
        (row.nomeUtente || ref("users", row.utente)) +
        " · " +
        money(row.amount),
      box,
    );
    button("Associa corso", () => financeReconciliationDialog("course", row), box).className =
      "finance-detail-button";
  }
  for (const pending of report.pending) {
    const box = el("div", undefined, reconcile);
    box.className = "finance-reconcile-row";
    el(
      "span",
      pending.row.data +
        " · " +
        pending.row.nomeUtente +
        " · " +
        money(Math.round(pending.row.importo * 100)) +
        " · Possibile duplicato",
      box,
    );
    button("Verifica pagamento", () => financeReconciliationDialog("payment", pending), box).className =
      "finance-detail-button";
  }
}

// Confronto con InfinityMundi: verifica, non contabilità. Le differenze indicano cosa controllare.
function renderReferenceComparison(root, section) {
  let cmp;
  try {
    cmp = compareWithReference(ui.snapshot.state, { from: ui.importedFrom, to: ui.importedTo });
  } catch {
    return;
  }
  const box = section("Confronto con InfinityMundi", "search", "orange");
  el(
    "p",
    "Solo verifica: i due sistemi lavorano in parallelo e InfinityMundi non viene mai modificato. Una differenza indica un pagamento da controllare, non un errore da correggere in automatico.",
    box,
  ).className = "finance-caption";
  const stats = el("div", undefined, box);
  stats.className = "finance-stats";
  financeStat(stats, "Gestionale", money(cmp.gestionale), "green", "income");
  financeStat(stats, "InfinityMundi", money(cmp.infinityMundi), "purple", "income");
  financeStat(stats, "Differenza", money(cmp.differenza), cmp.differenza ? "red" : "blue", "balance");
  if (cmp.referenceUnlinked)
    el(
      "p",
      cmp.referenceUnlinked +
        " movimenti InfinityMundi (" +
        money(cmp.referenceUnlinkedAmount) +
        ") non sono associati a un corso: compaiono solo nel totale InfinityMundi.",
      box,
    ).className = "finance-warning";
  const rows = cmp.courses.filter((r) => r.differenza);
  if (!rows.length) {
    el("p", "Nessuna differenza per corso nel periodo.", box).className = "finance-caption";
    return;
  }
  const wrap = el("div", undefined, box);
  wrap.className = "table finance-months";
  const t = el("table", undefined, wrap),
    head = el("tr", undefined, t);
  for (const label of ["Corso", "Gestionale", "InfinityMundi", "Differenza"]) el("th", label, head);
  for (const r of rows) {
    const tr = el("tr", undefined, t);
    el("td", r.nome, tr);
    for (const v of [r.gestionale, r.infinityMundi, r.differenza])
      el("td", money(v), tr).className = "finance-money";
  }
}

function financeReconciliationDialog(kind, row) {
  $("detail-title").textContent =
    kind === "course" ? "Verifica il corso del movimento" : "Verifica il collegamento del pagamento";
  const body = $("detail-body");
  body.replaceChildren();
  const form = el("form", undefined, body);
  el(
    "p",
    "Salva soltanto dopo aver verificato la registrazione originale. La nota verrà conservata nel registro modifiche.",
    form,
  ).className = "finance-warning";
  const selector = el(
    "select",
    undefined,
    el("label", kind === "course" ? "Corso verificato" : "Trattamento pagamento", form),
  );
  selector.required = true;
  el("option", "Seleziona…", selector).value = "";
  if (kind === "course")
    for (const c of ui.snapshot.state.courses) el("option", c.nome + " · " + c.sede, selector).value = c.id;
  else {
    for (const id of row.candidates) {
      const receipt = ui.snapshot.state.ledger.find((r) => r.id === id);
      el(
        "option",
        "Già nello storico · " + receipt.data + " · " + receipt.nome + " · " + id,
        selector,
      ).value = id;
    }
    el("option", "Incasso aggiuntivo verificato, distinto dallo storico", selector).value = "additional";
  }
  const note = el("textarea", undefined, el("label", "Nota e fonte della verifica", form));
  note.required = true;
  note.minLength = 8;
  note.maxLength = 1000;
  note.placeholder = "Es. verificato sul registro del corso, data e riferimento…";
  const error = el("p", undefined, form);
  error.setAttribute("role", "alert");
  const save = el("button", "Salva riconciliazione", form);
  save.type = "submit";
  form.onsubmit = async (event) => {
    event.preventDefault();
    save.disabled = true;
    try {
      await write(
        "finance-action",
        kind === "course"
          ? { action: "course", id: row.id, courseId: selector.value, note: note.value }
          : {
              action: "payment",
              id: row.key,
              mode: selector.value === "additional" ? "additional" : "linked",
              ledgerId: selector.value === "additional" ? undefined : selector.value,
              note: note.value,
            },
      );
      $("detail").close();
    } catch (e) {
      error.textContent = e.message;
    } finally {
      save.disabled = false;
    }
  };
  $("detail").showModal();
}

export {
  renderOfflineFinance,
  offlineExpenseEditor,
  renderOfflineStorage,
  renderOfflinePayments,
  financeIcon,
  financeStat,
  renderImportedFinance,
  financeReconciliationDialog,
};
