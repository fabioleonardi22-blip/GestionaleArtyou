// Controlli archivio, report operativi e verifica tessera.
import { reportCSV } from "../reports.js";
import { qualityCSV } from "../quality.js";
import { ui } from "./state.js";
import { $, api, button, downloadText, el, money } from "./core.js";
import { courseVisualCategory } from "./courses.js";
import { names } from "./nav.js";
import { render } from "./render.js";

async function renderQuality() {
  const view = $("view");
  el(
    "p",
    "Controlli automatici in sola lettura: nessuna correzione, riconciliazione o riapertura delle iscrizioni. “Bloccante” indica un problema tecnico da verificare, non un nuovo blocco applicato da questo pannello.",
    view,
  );
  const result = await api("quality");
  if (ui.section !== "quality" || ui.snapshot.actor.ruolo !== "Amministratore") return;
  if (result.comparison) {
    const card = el("article", undefined, view);
    card.className = "mirror-comparison";
    el("h2", "Confronto fonte e copia", card);
    el(
      "p",
      "Confrontiamo gli export archiviati, non i dati live di InfinityMundi. “Non disponibile” indica una fonte assente o non confrontabile.",
      card,
    );
    const wrap = el("div", undefined, card);
    wrap.className = "table";
    const table = el("table", undefined, wrap),
      head = el("tr", undefined, el("thead", undefined, table));
    for (const label of ["Dato", "Fonte", "Copia", "Differenza", "Come leggerlo"]) el("th", label, head);
    const body = el("tbody", undefined, table);
    for (const row of result.comparison.comparisons) {
      const tr = el("tr", undefined, body);
      for (const value of [
        row.label,
        row.source ?? "Non disponibile",
        row.copied,
        row.difference === null ? "—" : row.difference > 0 ? "+" + row.difference : row.difference,
        row.note,
      ])
        el("td", String(value), tr);
      tr.className =
        row.difference === null
          ? "comparison-unknown"
          : row.difference === 0
            ? "comparison-match"
            : "comparison-review";
    }
    const coverage = el("details", undefined, card);
    el("summary", "Confronto degli iscritti per sede e corso", coverage);
    for (const row of result.comparison.courseCoverage) {
      const line = el(
        "p",
        row.nome + " · " + row.sede + " — Fonte: " + row.source + " · Copia: " + row.copied,
        coverage,
      );
      line.className = row.source === row.copied ? "comparison-match" : "comparison-review";
    }
    if (!result.comparison.courseCoverage.length)
      el("p", "Il numero di iscritti dichiarato dalla fonte non è disponibile.", coverage);
  }
  const stats = el("div", undefined, view);
  stats.className = "stats";
  for (const [name, value] of [
    ["Segnalazioni", result.total],
    ["Problemi tecnici", result.counts.blocking],
    ["Da verificare", result.counts.review],
  ]) {
    const card = el("article", undefined, stats);
    el("span", name, card);
    el("strong", String(value), card);
  }
  el(
    "p",
    "Controllo del " + result.generatedAt + ". La completezza dei dati originali non è certificata.",
    view,
  );
  if (result.truncated)
    el(
      "p",
      "Visualizzazione e CSV limitati a 1000 segnalazioni con priorità ai problemi tecnici; i conteggi includono tutte quelle rilevate.",
      view,
    ).className = "notice";
  button(
    "Scarica segnalazioni CSV",
    () => downloadText(qualityCSV(result), "artyou-controlli-archivio.csv", "text/csv;charset=utf-8"),
    $("toolbar"),
  );
  const filters = el("div", undefined, view);
  filters.className = "report-filters";
  const searchLabel = el("label", "Cerca problema o ID", filters),
    search = el("input", undefined, searchLabel);
  search.type = "search";
  const priorityLabel = el("label", "Priorità", filters),
    priority = el("select", undefined, priorityLabel);
  ["Tutte", "Bloccante", "Da verificare"].forEach((v) => el("option", v, priority));
  const areaLabel = el("label", "Area", filters),
    area = el("select", undefined, areaLabel);
  el("option", "Tutte", area).value = "";
  for (const kind of [...new Set(result.issues.map((i) => i.kind))].sort()) {
    const o = el("option", names[kind] || kind, area);
    o.value = kind;
  }
  const content = el("div", undefined, view);
  content.setAttribute("aria-live", "polite");
  let page = 0;
  const draw = () => {
    content.replaceChildren();
    const rows = result.issues.filter(
      (i) =>
        (priority.value === "Tutte" || i.severity === priority.value) &&
        (!area.value || i.kind === area.value) &&
        [i.title, i.detail, i.recordId, names[i.kind] || i.kind]
          .join(" ")
          .toLowerCase()
          .includes(search.value.toLowerCase()),
    );
    page = Math.min(page, Math.max(0, Math.ceil(rows.length / 50) - 1));
    el(
      "p",
      rows.length +
        " segnalazioni nei risultati disponibili · Pagina " +
        (page + 1) +
        " di " +
        Math.max(1, Math.ceil(rows.length / 50)),
      content,
    );
    for (const i of rows.slice(page * 50, page * 50 + 50)) {
      const card = el("article", undefined, content);
      el("h2", i.title, card);
      el(
        "p",
        i.severity + " · " + (names[i.kind] || i.kind) + (i.recordId ? " · ID: " + i.recordId : ""),
        card,
      );
      el("p", i.detail, card);
      if (names[i.kind])
        button(
          "Consulta " + names[i.kind],
          () => {
            ui.section = i.kind;
            render();
            $("status").textContent = i.recordId
              ? "Record da verificare: " + i.recordId
              : "Consulta i dati originali di quest’area.";
          },
          card,
        );
    }
    if (!rows.length)
      el(
        "p",
        result.total
          ? "Nessuna segnalazione per questi filtri."
          : "Nessuna anomalia rilevata dai controlli disponibili; questo non certifica la completezza.",
        content,
      );
    const actions = el("div", undefined, content);
    actions.className = "actions";
    const back = button(
        "Pagina precedente",
        () => {
          page--;
          draw();
        },
        actions,
      ),
      next = button(
        "Pagina successiva",
        () => {
          page++;
          draw();
        },
        actions,
      );
    back.disabled = page === 0;
    next.disabled = (page + 1) * 50 >= rows.length;
  };
  for (const input of [search, priority, area])
    input.oninput = () => {
      page = 0;
      draw();
    };
  draw();
}

function renderReports() {
  const role = ui.snapshot.actor.ruolo,
    todayDate = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" }),
    view = el("div", undefined, $("view"));
  view.className = "report-dashboard";
  let request = 0,
    report;
  const intro = el("div", undefined, view);
  intro.className = "report-intro";
  el("h2", "Report dei corsi", intro);
  el("p", "Scegli il periodo e il corso. Consulta attività, presenze e incassi registrati.", intro);
  const note = el("details", undefined, intro);
  el("summary", "Come leggere questi dati", note);
  el(
    "p",
    "Iscrizioni attive: situazione di oggi. Lezioni, presenze e incassi: periodo selezionato. Movimenti storici importati e quote tessere sono separati; i pagamenti Stripe test sono esclusi dagli incassi. La percentuale di presenza considera solo le registrazioni compilate.",
    note,
  );
  const form = el("form", undefined, view);
  form.className = "report-filters";
  const startLabel = el("label", "Dal", form),
    start = el("input", undefined, startLabel);
  start.type = "date";
  start.required = true;
  start.value = todayDate.slice(0, 7) + "-01";
  const endLabel = el("label", "Al", form),
    end = el("input", undefined, endLabel);
  end.type = "date";
  end.required = true;
  end.value = todayDate;
  const courseLabel = el("label", "Corso", form),
    course = el("select", undefined, courseLabel);
  const all = el("option", "Tutti i corsi accessibili", course);
  all.value = "";
  for (const c of ui.snapshot.state.courses) {
    const o = el("option", c.nome + " · " + c.sede, course);
    o.value = c.id;
  }
  el("button", "Aggiorna report", form).type = "submit";
  const exports = el("div", undefined, view);
  exports.className = "report-exports";
  const coursesCSV = button(
      "CSV corsi",
      () => downloadText(reportCSV(report), "artyou-report-corsi.csv", "text/csv;charset=utf-8"),
      exports,
    ),
    studentsCSV = button(
      "CSV allievi",
      () =>
        downloadText(reportCSV(report, "students"), "artyou-report-allievi.csv", "text/csv;charset=utf-8"),
      exports,
    );
  coursesCSV.disabled = studentsCSV.disabled = true;
  const content = el("div", undefined, view);
  content.setAttribute("aria-live", "polite");
  const refresh = async () => {
    const token = ++request;
    coursesCSV.disabled = studentsCSV.disabled = true;
    content.replaceChildren();
    el("p", "Aggiornamento del report…", content);
    try {
      const result = await api("reports", { inizio: start.value, fine: end.value, corso: course.value });
      if (token !== request || ui.section !== "reports" || ui.snapshot.actor.ruolo !== role) return;
      report = result;
      content.replaceChildren();
      coursesCSV.disabled = studentsCSV.disabled = false;
      if (report.partial) {
        const warning = el("div", undefined, content);
        warning.className = "report-warning";
        el("strong", "Dati parziali", warning);
        el(
          "p",
          "Iscrizioni e presenze originali non sono ancora complete. Gli zeri indicano i dati presenti nella copia, non certificano assenza di attività o pagamenti su InfinityMundi.",
          warning,
        );
      }
      el("p", "Dati fino al " + report.asOf + " · Lezioni future e annullate escluse.", content).className =
        "report-period";
      const stats = el("div", undefined, content);
      stats.className = "report-summary";
      for (const [name, value, color] of [
        ["Corsi nel filtro", report.totals.courses, "blue"],
        ["Lezioni registrate", report.totals.lessons, "purple"],
        ["Incassi corsi registrati", money(report.totals.received), "green"],
      ]) {
        const card = el("article", undefined, stats);
        card.className = "report-summary-card " + color;
        el("span", name, card);
        el("strong", String(value), card);
      }
      if (report.totals.testReceived)
        el("p", "Pagamenti di collaudo esclusi: " + money(report.totals.testReceived), content).className =
          "report-period";
      if (!report.courses.length) el("p", "Nessun corso accessibile per questo filtro.", content);
      const legend = el("div", undefined, content);
      legend.className = "report-legend";
      for (const [text, color] of [
        ["Presenze", "green"],
        ["Assenze", "red"],
        ["Da verificare", "amber"],
        ["Incassi", "blue"],
      ])
        el("span", text, legend).className = color;
      const grid = el("div", undefined, content);
      grid.className = "report-course-grid";
      for (const c of report.courses) {
        const original = ui.snapshot.state.courses.find((row) => row.id === c.id) || c,
          category = courseVisualCategory(original),
          card = el("article", undefined, grid);
        card.className = "report-course " + category.key;
        const header = el("div", undefined, card);
        header.className = "report-course-header";
        el("span", category.label, header).className = "course-type-badge " + category.key;
        el("h3", c.nome, header);
        el("p", c.sede || "Sede non indicata", header).className = "report-course-location";
        el("p", "Docente: " + (c.docente || "Da assegnare"), header).className = "report-teacher";
        const activity = el("div", undefined, card);
        activity.className = "report-activity";
        el("span", "Iscrizioni attive oggi: " + c.currentEnrollments, activity);
        el("span", "Lezioni nel periodo: " + c.lessons, activity);
        const metrics = el("div", undefined, card);
        metrics.className = "report-metrics";
        for (const [label, value, color] of [
          ["Presenze", c.present, "green"],
          ["Assenze", c.absent, "red"],
          ["Non compilate", c.unmarked, "amber"],
          ["Incassi corsi", money(c.received), "blue"],
        ]) {
          const metric = el("div", undefined, metrics);
          metric.className = color;
          el("span", label, metric);
          el("strong", String(value), metric);
        }
        const split = el("div", undefined, card);
        split.className = "report-metrics report-payment-split";
        split.dataset.testid = "report-payment-split";
        for (const [label, value, color] of [
          ["Pagamenti elettronici (Stripe + PayPal)", c.electronicReceived, "blue"],
          ["Pagamenti contanti", c.cashReceived, "green"],
        ]) {
          const metric = el("div", undefined, split);
          metric.className = color;
          el("span", label, metric);
          el("strong", money(value), metric);
        }
        if (c.otherReceived)
          el(
            "p",
            "Altri metodi (bonifico, carta o non classificati): " +
              money(c.otherReceived) +
              ". Non inclusi nei due box: elettronici + contanti non coincidono con gli Incassi corsi.",
            card,
          ).className = "report-period report-other-methods";
        if (c.invalidPayments || c.invalidAttendance || c.unknownDates)
          el(
            "p",
            "Da verificare: " +
              c.invalidPayments +
              " pagamenti con data/importo invalidi, " +
              c.invalidAttendance +
              " presenze nel periodo, " +
              c.unknownDates +
              " combinazioni lezione/iscrizione senza data d’iscrizione.",
            card,
          ).className = "report-warning";
        if (!c.students.length) {
          el("p", "Nessuna iscrizione registrata nella copia per questo corso.", card).className =
            "report-empty";
          continue;
        }
        const details = el("details", undefined, card);
        details.className = "report-students";
        el("summary", "Dettaglio allievi (" + c.students.length + ")", details);
        const wrap = el("div", undefined, details);
        wrap.className = "table";
        const table = el("table", undefined, wrap);
        el("caption", "Allievi · " + report.inizio + " – " + report.fine, table);
        const head = el("tr", undefined, el("thead", undefined, table));
        for (const label of [
          "Allievo",
          "Stato attuale",
          "Presenze",
          "Assenze",
          "Non compilate",
          "Presenze %",
          "Incassi corsi",
        ])
          el("th", label, head).scope = "col";
        const body = el("tbody", undefined, table);
        for (const s of c.students) {
          const row = el("tr", undefined, body);
          for (const value of [
            s.nome,
            s.sospesa ? "Sospesa" : "Attiva",
            s.present,
            s.absent,
            s.unmarked,
            s.attendancePercent === null ? "Da verificare" : s.attendancePercent + "%",
            money(s.received),
          ])
            el("td", String(value), row);
        }
      }
    } catch (e) {
      if (token !== request || ui.section !== "reports") return;
      content.replaceChildren();
      el("p", e.message, content);
    }
  };
  form.onsubmit = (event) => {
    event.preventDefault();
    refresh();
  };
  refresh();
}

function renderCardCheck() {
  $("view").classList.add("card-check-page");
  el(
    "p",
    "Inserisci il numero tessera, l’ID o il testo letto dal QR. Il codice identifica la tessera: la validità viene controllata nell’archivio riservato. La lettura con fotocamera non è ancora integrata.",
    $("view"),
  );
  const form = el("form", undefined, $("view")),
    label = el("label", "Numero, ID o contenuto QR", form),
    input = el("textarea", undefined, label);
  input.required = true;
  input.maxLength = 500;
  input.rows = 2;
  input.placeholder = "Numero tessera, ID o codice QR";
  input.id = "card-check-query";
  label.htmlFor = input.id;
  el("button", "Verifica tessera", form).type = "submit";
  const report = el("article", undefined, $("view"));
  report.className = "card-check-result";
  report.hidden = true;
  report.setAttribute("aria-live", "polite");
  form.onsubmit = async (event) => {
    event.preventDefault();
    report.hidden = false;
    report.replaceChildren();
    try {
      const r = await api("card-check", { query: input.value });
      el("h2", r.valida ? "Tessera valida" : "Tessera non valida alla data odierna", report);
      el("p", r.intestatario + " · " + r.numero, report);
      el("p", r.campagna + " · " + r.inizio + " – " + r.fine, report);
      el("p", "Stato: " + r.stato + " · Verifica del " + r.verificataIl, report);
    } catch (e) {
      el("p", e.message, report);
    }
  };
}

export { renderQuality, renderReports, renderCardCheck };
