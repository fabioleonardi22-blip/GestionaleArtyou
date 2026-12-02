// Sincronizzazione e riconciliazione con InfinityMundi.
import { ui } from "./state.js";
import { $, api, button, el, money, ref } from "./core.js";
import { openAdminCourse } from "./courses.js";
import { goTo } from "./nav.js";
import { render } from "./render.js";
import { load } from "./session.js";

function parseMirrorCsv(text) {
  const rows = [];
  let row = [],
    cell = "",
    quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      if (quoted && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = !quoted;
    } else if (ch === "," && !quoted) {
      row.push(cell);
      cell = "";
    } else if ((ch === "\n" || ch === "\r") && !quoted) {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      cell = "";
      if (row.some((v) => v !== "")) rows.push(row);
      row = [];
    } else cell += ch;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    if (row.some((v) => v !== "")) rows.push(row);
  }
  if (!rows.length) return [];
  const headers = rows.shift().map((v, i) => (i === 0 ? v.replace(/^\uFEFF/, "").trim() : v.trim()));
  return rows.map((cols) => Object.fromEntries(headers.map((h, i) => [h, String(cols[i] ?? "").trim()])));
}

function openRosterReconciliation(course) {
  const dialog = $("detail");
  dialog.replaceChildren();
  el("h2", "Completa iscritti · " + course.nome, dialog);
  el(
    "p",
    [
      course.docente ? ref("users", course.docente) : course.docenteFonte || "Docente da verificare",
      course.sede,
      course.giorni,
      course.orario,
    ]
      .filter(Boolean)
      .join(" · "),
    dialog,
  );
  const current = (ui.snapshot.state.enrollments || []).filter(
      (e) => e.corso === course.id && !e.sospesa,
    ).length,
    expected = Number.isInteger(course.postiOccupatiFonte) ? course.postiOccupatiFonte : null;
  if (expected !== null)
    el(
      "p",
      "Attualmente " + current + " iscritti ricostruiti su " + expected + " dichiarati da InfinityMundi.",
      dialog,
    ).className = "notice";
  const label = el("label", undefined, dialog);
  el("strong", "Nominativi mancanti", label);
  el(
    "span",
    "Inserisci una persona per riga. Se il nome esiste già, verrà collegato senza duplicarlo.",
    label,
  );
  const area = el("textarea", undefined, label);
  area.rows = 9;
  area.placeholder = "Mario Rossi\nGiulia Bianchi\n...";
  area.className = "roster-textarea";
  const hint = el(
    "small",
    "I nuovi nominativi restano dati mirror in sola lettura. Email e piano economico restano da verificare finché non arrivano dalla fonte.",
    dialog,
  );
  const actions = el("div", undefined, dialog);
  actions.className = "dialog-actions";
  button("Annulla", () => dialog.close(), actions);
  const save = button(
    "Aggiungi al corso",
    async () => {
      const names = area.value
        .split(/\r?\n/)
        .map((v) => v.trim())
        .filter(Boolean);
      if (!names.length) {
        hint.textContent = "Inserisci almeno un nominativo.";
        return;
      }
      const r = await api("mirror-roster", { courseId: course.id, names, revision: ui.snapshot.revision });
      dialog.close();
      $("status").textContent =
        "Aggiunti " +
        r.result.linked +
        " iscritti al mirror" +
        (r.result.duplicates.length ? " · " + r.result.duplicates.length + " già presenti" : "") +
        ".";
      await load();
      ui.section = "reconcile";
      location.hash = "reconcile";
      render();
    },
    actions,
  );
  save.className = "primary";
  dialog.showModal();
}

function renderMirrorReconciliation() {
  const view = $("view"),
    normText = (v) =>
      String(v || "")
        .trim()
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9]+/g, " ")
        .trim();
  const intro = el("div", undefined, view);
  intro.className = "reconcile-intro";
  el("strong", "Riconciliazione mirror InfinityMundi", intro);
  el(
    "span",
    "Qui compaiono solo i dati che non possono essere assegnati automaticamente. Le scelte modificano esclusivamente il mirror in sola lettura.",
    intro,
  );
  const ambiguous = (ui.snapshot.state.ledger || [])
    .filter((r) => r.origin === "InfinityMundi" && !/tesseramento/i.test(String(r.tipo || "")) && !r.corso)
    .map((r) => ({
      row: r,
      candidates: (ui.snapshot.state.courses || []).filter((c) => normText(c.nome) === normText(r.nome)),
    }))
    .filter((x) => x.candidates.length > 1);
  const stats = el("div", undefined, view);
  stats.className = "reconcile-stats";
  const incomplete = (ui.snapshot.state.courses || [])
    .map((c) => ({
      course: c,
      actual: (ui.snapshot.state.enrollments || []).filter((e) => e.corso === c.id && !e.sospesa).length,
      expected: Number.isInteger(c.postiOccupatiFonte) ? c.postiOccupatiFonte : null,
    }))
    .filter((x) => x.expected !== null && x.actual !== x.expected);
  for (const [label, value] of [
    ["Movimenti ambigui", ambiguous.length],
    ["Classi non allineate", incomplete.length],
    ["Decisioni registrate", (ui.snapshot.state.mirrorDecisions || []).length],
  ]) {
    const box = el("div", undefined, stats);
    el("strong", String(value), box);
    el("span", label, box);
  }
  const h = el("h2", "Movimenti da associare", view);
  h.className = "reconcile-heading";
  if (!ambiguous.length)
    el("p", "Nessun movimento economico ambiguo da associare.", view).className = "notice success";
  for (const item of ambiguous) {
    const card = el("article", undefined, view);
    card.className = "reconcile-card";
    const top = el("div", undefined, card);
    top.className = "reconcile-card-top";
    const who = el("div", undefined, top);
    el("strong", item.row.nomeUtente || item.row.emailUtente || "Utente", who);
    el(
      "span",
      [
        item.row.emailUtente,
        item.row.data,
        item.row.importo != null ? money(Math.round(Number(item.row.importo) * 100)) : "",
      ]
        .filter(Boolean)
        .join(" · "),
      who,
    );
    const cause = el("span", item.row.nome || "Corso non identificato", top);
    cause.className = "reconcile-cause";
    const choices = el("div", undefined, card);
    choices.className = "reconcile-options";
    let selected = item.candidates[0]?.id || "";
    for (const c of item.candidates) {
      const label = el("label", undefined, choices);
      label.className = "reconcile-option";
      const radio = el("input", undefined, label);
      radio.type = "radio";
      radio.name = "reconcile-" + item.row.id;
      radio.value = c.id;
      radio.checked = c.id === selected;
      radio.onchange = () => (selected = radio.value);
      const body = el("span", undefined, label);
      el("strong", c.nome, body);
      el(
        "span",
        [
          c.docente ? ref("users", c.docente) : c.docenteFonte || "Docente da verificare",
          c.sede,
          c.giorni,
          c.orario,
        ]
          .filter(Boolean)
          .join(" · "),
        body,
      );
      if (Number.isInteger(c.postiOccupatiFonte)) {
        const actual = (ui.snapshot.state.enrollments || []).filter(
          (e) => e.corso === c.id && !e.sospesa,
        ).length;
        el("small", actual + " / " + c.postiOccupatiFonte + " iscritti ricostruiti", body);
      }
    }
    const assign = button(
      "Assegna classe",
      async () => {
        await api("mirror-reconcile", {
          ledgerId: item.row.id,
          courseId: selected,
          revision: ui.snapshot.revision,
        });
        $("status").textContent = "Associazione salvata nel mirror.";
        await load();
        ui.section = "reconcile";
        location.hash = "reconcile";
        render();
      },
      card,
    );
    assign.className = "reconcile-assign";
  }
  el("h2", "Classi da completare", view).className = "reconcile-heading";
  if (!incomplete.length)
    el(
      "p",
      "Tutte le classi importate coincidono con i posti occupati dichiarati da InfinityMundi.",
      view,
    ).className = "notice success";
  const grid = el("div", undefined, view);
  grid.className = "reconcile-course-grid";
  for (const x of incomplete) {
    const card = el("article", undefined, grid);
    card.className = "reconcile-course-card";
    const title = el("div", undefined, card);
    el("strong", x.course.nome, title);
    el(
      "span",
      [
        x.course.docente ? ref("users", x.course.docente) : x.course.docenteFonte || "Docente da verificare",
        x.course.sede,
      ]
        .filter(Boolean)
        .join(" · "),
      title,
    );
    const count = el("strong", x.actual + " / " + x.expected, card);
    count.className = x.actual < x.expected ? "reconcile-count missing" : "reconcile-count excess";
    el(
      "small",
      x.actual < x.expected
        ? "Mancano " + (x.expected - x.actual) + " iscritti"
        : "Ci sono " + (x.actual - x.expected) + " iscritti in più",
      card,
    );
    const actions = el("div", undefined, card);
    actions.className = "reconcile-course-actions";
    const fill = button("Completa iscritti", () => openRosterReconciliation(x.course), actions);
    fill.className = "reconcile-fill";
    const open = button("Apri corso", () => openAdminCourse(x.course), actions);
    open.className = "reconcile-open";
  }
}

function openSyncCourseDetail(course) {
  const dialog = $("detail");
  dialog.replaceChildren();
  const state = ui.snapshot.state,
    enrollments = (state.enrollments || []).filter((e) => e.corso === course.id && !e.sospesa),
    users = new Map((state.users || []).map((u) => [u.id, u]));
  const expected = Number.isInteger(course.postiOccupatiFonte) ? course.postiOccupatiFonte : null;
  el("h2", course.nome, dialog);
  el(
    "p",
    [
      course.docente ? ref("users", course.docente) : course.docenteFonte || "Docente da verificare",
      course.sede,
      course.giorni,
      course.orario,
    ]
      .filter(Boolean)
      .join(" · "),
    dialog,
  );
  const summary = el("div", undefined, dialog);
  summary.className = "sync-detail-summary";
  for (const [label, value] of [
    ["InfinityMundi", expected === null ? "—" : expected],
    ["Artyou", enrollments.length],
    ["Differenza", expected === null ? "—" : enrollments.length - expected],
  ]) {
    const box = el("div", undefined, summary);
    el("span", label, box);
    el("strong", String(value), box);
  }
  el("h3", "Iscritti già ricostruiti", dialog);
  const list = el("div", undefined, dialog);
  list.className = "sync-roster-list";
  for (const e of enrollments.sort((a, b) =>
    (users.get(a.utente)?.nome || "").localeCompare(users.get(b.utente)?.nome || ""),
  )) {
    const u = users.get(e.utente),
      row = el("div", undefined, list);
    el("strong", u?.nome || e.utente, row);
    el(
      "span",
      [u?.email || "Email da verificare", e.piano || "Piano da verificare", e.fonte || ""]
        .filter(Boolean)
        .join(" · "),
      row,
    );
  }
  if (!enrollments.length) el("p", "Nessun iscritto ricostruito.", list);
  const compatible = (state.ledger || []).filter(
    (r) =>
      r.origin === "InfinityMundi" &&
      !/tesseramento/i.test(String(r.tipo || "")) &&
      !r.corso &&
      String(r.nome || "")
        .trim()
        .toLowerCase() ===
        String(course.nome || "")
          .trim()
          .toLowerCase(),
  );
  el("h3", "Movimenti non assegnati compatibili", dialog);
  const moves = el("div", undefined, dialog);
  moves.className = "sync-compatible-list";
  if (!compatible.length) el("p", "Nessun movimento non assegnato con lo stesso nome corso.", moves);
  for (const m of compatible) {
    const row = el("div", undefined, moves);
    const info = el("div", undefined, row);
    el("strong", m.nomeUtente || m.emailUtente || "Utente", info);
    el(
      "span",
      [
        m.emailUtente,
        m.data,
        m.importo != null
          ? Number(m.importo).toLocaleString("it-IT", { style: "currency", currency: "EUR" })
          : "",
      ]
        .filter(Boolean)
        .join(" · "),
      info,
    );
    button(
      "Assegna a questa classe",
      async () => {
        await api("mirror-reconcile", {
          ledgerId: m.id,
          courseId: course.id,
          revision: ui.snapshot.revision,
        });
        dialog.close();
        $("status").textContent = "Movimento assegnato alla classe.";
        await load();
        ui.section = "sync";
        location.hash = "sync";
        render();
      },
      row,
    );
  }
  const actions = el("div", undefined, dialog);
  actions.className = "dialog-actions";
  if (expected !== null && enrollments.length < expected)
    button(
      "Completa classe",
      () => {
        dialog.close();
        openRosterReconciliation(course);
      },
      actions,
    );
  button(
    "Apri corso",
    () => {
      dialog.close();
      openAdminCourse(course);
    },
    actions,
  );
  button("Chiudi", () => dialog.close(), actions);
  dialog.showModal();
}

function renderSyncDashboard() {
  const view = $("view"),
    state = ui.snapshot.state,
    runs = Array.isArray(state.syncRuns) ? state.syncRuns : [],
    meta = state.importMetadata || {};
  const courses = (state.courses || []).filter(
    (c) => String(c.fonte || "").includes("InfinityMundi") || c.sourceId,
  );
  const activeEnrollments = state.enrollments || [];
  const rows = courses.map((c) => {
    const actual = activeEnrollments.filter((e) => e.corso === c.id && !e.sospesa).length,
      expected = Number.isInteger(c.postiOccupatiFonte) ? c.postiOccupatiFonte : null,
      diff = expected === null ? null : actual - expected;
    return { c, actual, expected, diff, aligned: expected !== null && diff === 0 };
  });
  const ambiguousRows = (state.ledger || []).filter(
      (r) => r.origin === "InfinityMundi" && !/tesseramento/i.test(String(r.tipo || "")) && !r.corso,
    ),
    ambiguous = ambiguousRows.length;
  const head = el("section", undefined, view);
  head.className = "sync-hero";
  const title = el("div", undefined, head);
  el("span", "Mirror controllato", title).className = "sync-kicker";
  el("h2", "InfinityMundi ↔ Artyou", title);
  el(
    "p",
    "Il gestionale Artyou e InfinityMundi lavorano in parallelo. InfinityMundi non viene mai modificato: la copia importata serve solo a verificare che il gestionale funzioni correttamente.",
    title,
  );
  const badge = el(
    "span",
    rows.length && rows.every((r) => r.aligned) && ambiguous === 0 ? "Allineato" : "Da verificare",
    head,
  );
  badge.className =
    "sync-overall " + (rows.length && rows.every((r) => r.aligned) && ambiguous === 0 ? "ok" : "review");
  const coverage = el("div", undefined, view);
  coverage.className = "sync-coverage-grid";
  for (const [label, status, note, tone] of [
    ["Amministratore", "Verificabile", "Corsi, utenti, finanze, riconciliazione e sincronizzazione", "ok"],
    ["Docente", "Verificabile", "Corsi assegnati, iscritti, calendario e presenze", "ok"],
    [
      "Studente",
      "Scenario completo",
      "Corso, iscrizione, tessera, pagamento e calendario disponibili in test isolato",
      "ok",
    ],
    [
      "InfinityMundi studente attivo",
      "Da verificare",
      "Serve ancora un account reale con iscrizione e tessera attive per il confronto 1:1",
      "review",
    ],
  ]) {
    const card = el("article", undefined, coverage);
    card.className = "sync-coverage-card " + tone;
    const top = el("div", undefined, card);
    el("strong", label, top);
    el("span", status, top);
    el("p", note, card);
  }

  const stripeLedger = (state.ledger || []).filter(
    (r) =>
      r.origin === "InfinityMundi" ||
      String(r.fonte || "").includes("InfinityMundi") ||
      String(r.id || "").startsWith("export-finanze-"),
  );
  const stripeLinked = stripeLedger.filter((r) => r.stripeId).length;
  const stripeMethod = stripeLedger.filter((r) => String(r.metodo || "").toLowerCase() === "stripe").length;
  const stripeMissingId = stripeLedger.filter(
    (r) => String(r.metodo || "").toLowerCase() === "stripe" && !r.stripeId,
  );
  const stripeIdOtherMethod = stripeLedger.filter(
    (r) => r.stripeId && String(r.metodo || "").toLowerCase() !== "stripe",
  );
  const stripeCoverage = el("section", undefined, view);
  stripeCoverage.className = "stripe-crossing-summary";
  const stripeTitle = el("div", undefined, stripeCoverage);
  el("span", "Cross-check pagamenti", stripeTitle).className = "sync-kicker";
  el("h3", "InfinityMundi ↔ Stripe", stripeTitle);
  el(
    "p",
    "Gli ID Payment Intent importati permettono una verifica diretta dell’incasso senza creare o modificare pagamenti.",
    stripeTitle,
  );
  const stripeStats = el("div", undefined, stripeCoverage);
  stripeStats.className = "stripe-crossing-stats";
  for (const [label, value, tone, note] of [
    [
      "Movimenti InfinityMundi",
      stripeLedger.length,
      "neutral",
      "Righe economiche disponibili per il confronto",
    ],
    ["Con ID Stripe", stripeLinked, "green", "Associabili direttamente a un Payment Intent"],
    [
      "Metodo Stripe senza ID",
      stripeMissingId.length,
      "orange",
      "Richiedono confronto per email, data e importo",
    ],
    [
      "ID Stripe / metodo diverso",
      stripeIdOtherMethod.length,
      "red",
      "Possibile discordanza del metodo da verificare",
    ],
  ]) {
    const card = el("article", undefined, stripeStats);
    card.className = "stripe-crossing-stat " + tone;
    el("strong", String(value), card);
    el("span", label, card);
    el("small", note, card);
  }
  const stripeNote = el(
    "p",
    "La presenza dell’ID Stripe indica un collegamento forte ma non equivale da sola alla conferma dell’incasso. La conferma live verifica stato, importo e valuta sul Payment Intent originale.",
    stripeCoverage,
  );
  stripeNote.className = "stripe-crossing-note";

  const stats = el("div", undefined, view);
  stats.className = "sync-stats";
  const aligned = rows.filter((r) => r.aligned).length;
  for (const [label, value, tone] of [
    ["Corsi mirror", courses.length, "blue"],
    ["Classi allineate", aligned, "green"],
    ["Classi da verificare", rows.filter((r) => !r.aligned).length, "orange"],
    ["Movimenti ambigui", ambiguous, "red"],
    ["Decisioni memorizzate", (state.mirrorDecisions || []).length, "purple"],
  ]) {
    const card = el("article", undefined, stats);
    card.className = "sync-stat " + tone;
    el("strong", String(value), card);
    el("span", label, card);
  }
  const summary = el("article", undefined, view);
  summary.className = "sync-summary";
  const summaryHead = el("div", undefined, summary);
  el("h3", "Stato della copia", summaryHead);
  el(
    "span",
    meta.ultimoAggiornamento
      ? "Ultimo aggiornamento " + new Date(meta.ultimoAggiornamento).toLocaleString("it-IT")
      : "Nessuna sincronizzazione registrata",
    summaryHead,
  );
  const bar = el("div", undefined, summary);
  bar.className = "sync-progress";
  const fill = el("span", undefined, bar);
  fill.style.width = (rows.length ? Math.round((aligned / rows.length) * 100) : 0) + "%";
  el(
    "p",
    (rows.length ? Math.round((aligned / rows.length) * 100) : 0) +
      "% delle classi coincide con i posti occupati dichiarati dalla fonte.",
    summary,
  );
  const actions = el("div", undefined, summary);
  actions.className = "sync-actions";
  button("Importa nuovi export", () => goTo("data"), actions);
  button("Risolvi anomalie", () => goTo("reconcile"), actions);
  button("Controlli archivio", () => goTo("quality"), actions);

  el("h2", "Allineamento per corso", view).className = "sync-section-title";
  const controls = el("div", undefined, view);
  controls.className = "sync-controls";
  const onlyLabel = el("label", undefined, controls);
  const only = el("input", undefined, onlyLabel);
  only.type = "checkbox";
  only.checked = true;
  el("span", "Solo discrepanti", onlyLabel);
  const sortLabel = el("label", undefined, controls);
  el("span", "Ordina", sortLabel);
  const sort = el("select", undefined, sortLabel);
  for (const [v, l] of [
    ["gap", "Differenza maggiore"],
    ["name", "Nome corso"],
    ["teacher", "Docente"],
  ]) {
    const o = el("option", l, sort);
    o.value = v;
  }
  const search = el("input", undefined, controls);
  search.type = "search";
  search.placeholder = "Cerca corso, docente o sede";
  search.setAttribute("aria-label", "Cerca nella sincronizzazione");
  const resultCount = el("span", undefined, controls);
  resultCount.className = "sync-result-count";

  const wrap = el("div", undefined, view);
  wrap.className = "table sync-course-table";
  const t = el("table", undefined, wrap),
    thead = el("thead", undefined, t),
    hr = el("tr", undefined, thead);
  for (const h of [
    "Corso",
    "Fonte ID",
    "Docente / sede",
    "InfinityMundi",
    "Artyou",
    "Scarto",
    "Stato",
    "Azioni",
  ])
    el("th", h, hr);
  const body = el("tbody", undefined, t);
  const draw = () => {
    body.replaceChildren();
    let data = rows
      .filter((r) => !only.checked || !r.aligned)
      .filter((r) =>
        [r.c.nome, r.c.sede, r.c.docente ? ref("users", r.c.docente) : r.c.docenteFonte]
          .join(" ")
          .toLowerCase()
          .includes(search.value.toLowerCase()),
      );
    if (sort.value === "gap")
      data.sort(
        (a, b) => Math.abs(b.diff ?? -999) - Math.abs(a.diff ?? -999) || a.c.nome.localeCompare(b.c.nome),
      );
    else if (sort.value === "teacher")
      data.sort((a, b) =>
        (a.c.docente ? ref("users", a.c.docente) : a.c.docenteFonte || "").localeCompare(
          b.c.docente ? ref("users", b.c.docente) : b.c.docenteFonte || "",
        ),
      );
    else data.sort((a, b) => a.c.nome.localeCompare(b.c.nome));
    resultCount.textContent = data.length + " corsi";
    for (const r of data) {
      const tr = el("tr", undefined, body);
      tr.className = r.aligned ? "sync-row-ok" : "sync-row-review";
      const name = el("td", undefined, tr);
      el("strong", r.c.nome, name);
      if (!r.aligned && r.expected !== null) {
        const small = el(
          "small",
          r.diff < 0 ? "Mancano " + Math.abs(r.diff) + " iscritti" : "Ci sono " + r.diff + " iscritti in più",
          name,
        );
        small.className = "sync-gap-note";
      }
      el("td", r.c.sourceId || "—", tr);
      el(
        "td",
        [r.c.docente ? ref("users", r.c.docente) : r.c.docenteFonte || "Docente da verificare", r.c.sede]
          .filter(Boolean)
          .join(" · "),
        tr,
      );
      el("td", r.expected === null ? "—" : String(r.expected), tr);
      el("td", String(r.actual), tr);
      const gap = el("td", r.diff === null ? "—" : (r.diff > 0 ? "+" : "") + r.diff, tr);
      gap.className = r.diff === 0 ? "sync-gap-zero" : "sync-gap-value";
      const status = el("td", undefined, tr);
      const pill = el(
        "span",
        r.expected === null
          ? "Fonte incompleta"
          : r.aligned
            ? "Allineato"
            : r.diff < 0
              ? "Mancano " + Math.abs(r.diff)
              : "+" + r.diff + " in più",
        status,
      );
      pill.className = "sync-pill " + (r.aligned ? "ok" : "review");
      const act = el("td", undefined, tr);
      act.className = "sync-table-actions";
      button("Dettagli", () => openSyncCourseDetail(r.c), act);
      if (!r.aligned && r.expected !== null && r.diff < 0)
        button("Completa classe", () => openRosterReconciliation(r.c), act);
    }
    if (!data.length) {
      const tr = el("tr", undefined, body),
        td = el("td", only.checked ? "Nessuna discrepanza con questi filtri." : "Nessun corso trovato.", tr);
      td.colSpan = 8;
      td.className = "sync-empty";
    }
  };
  for (const input of [only, sort, search]) input.oninput = draw;
  draw();

  if (ambiguousRows.length) {
    el("h2", "Movimenti economici ancora senza classe", view).className = "sync-section-title";
    const amb = el("div", undefined, view);
    amb.className = "sync-ambiguous-grid";
    for (const m of ambiguousRows.slice(0, 20)) {
      const card = el("article", undefined, amb);
      const txt = el("div", undefined, card);
      el("strong", m.nomeUtente || m.emailUtente || "Utente", txt);
      el(
        "span",
        [
          m.nome,
          m.data,
          m.importo != null
            ? Number(m.importo).toLocaleString("it-IT", { style: "currency", currency: "EUR" })
            : "",
        ]
          .filter(Boolean)
          .join(" · "),
        txt,
      );
      button("Riconcilia", () => goTo("reconcile"), card);
    }
    if (ambiguousRows.length > 20)
      el(
        "p",
        "Altri " + (ambiguousRows.length - 20) + " movimenti disponibili nella schermata Da riconciliare.",
        view,
      ).className = "notice";
  }

  el("h2", "Storico sincronizzazioni", view).className = "sync-section-title";
  if (!runs.length) el("p", "Lo storico inizierà dal prossimo import applicato.", view).className = "notice";
  const history = el("div", undefined, view);
  history.className = "sync-history";
  for (const run of runs.slice(0, 12)) {
    const card = el("article", undefined, history);
    card.className = "sync-run";
    const top = el("div", undefined, card);
    el("strong", new Date(run.createdAt).toLocaleString("it-IT"), top);
    el("span", run.issues ? run.issues + " anomalie" : "Nessuna anomalia", top);
    const deltas = el("div", undefined, card);
    deltas.className = "sync-run-deltas";
    for (const [label, key] of [
      ["Corsi", "courses"],
      ["Iscrizioni", "enrollments"],
      ["Pagamenti", "payments"],
      ["Movimenti", "ledger"],
      ["Ambigui", "ambiguous"],
    ]) {
      const d = Number(run.delta?.[key] || 0),
        item = el("span", (d > 0 ? "+" : "") + d + " " + label, deltas);
      item.className = d === 0 ? "neutral" : d > 0 ? "up" : "down";
    }
    if (run.reconciliationsReused)
      el(
        "small",
        "Riusate automaticamente " + run.reconciliationsReused + " riconciliazioni già approvate.",
        card,
      );
  }
}

function renderMirrorImport() {
  const view = $("view");
  if (ui.snapshot.capabilities?.legacyMirrorEnabled !== true) {
    const notice = el("section", undefined, view);
    notice.className = "operations-empty";
    el("h2", "Importazione InfinityMundi disattivata", notice);
    el(
      "p",
      "Il Gestionale Artyou non dipende più da InfinityMundi. L'importazione storica è stata chiusa; per il lavoro quotidiano usa anagrafiche, corsi e movimenti nativi di Artyou.",
      notice,
    );
    return;
  }
  const card = el("article", undefined, view);
  card.className = "mirror-import-card";
  el("h2", "Specchio InfinityMundi", card);
  el(
    "p",
    "Importa utenti, corsi e movimenti economici come dati di sola lettura. Controlla l’anteprima prima di salvare. Le autorizzazioni esistenti vengono conservate.",
    card,
  );
  const grid = el("div", undefined, card);
  grid.className = "mirror-import-grid";
  const usersBox = el("label", undefined, grid);
  el("strong", "CSV Utenti", usersBox);
  el("span", "Aggiorna anagrafiche e aggiunge utenti senza duplicare i collegamenti.", usersBox);
  const usersInput = el("input", undefined, usersBox);
  usersInput.type = "file";
  usersInput.accept = ".csv,text/csv";
  usersInput.setAttribute("aria-label", "CSV Utenti");
  if (ui.snapshot.capabilities?.registryEdit !== true) {
    usersInput.disabled = true;
    el("span", "Riservato agli amministratori autorizzati a modificare le anagrafiche.", usersBox);
  }
  const courseBox = el("label", undefined, grid);
  el("strong", "CSV Corsi", courseBox);
  el("span", "Esporta l’elenco corsi da InfinityMundi.", courseBox);
  const coursesInput = el("input", undefined, courseBox);
  coursesInput.type = "file";
  coursesInput.accept = ".csv,text/csv";
  const financeBox = el("label", undefined, grid);
  el("strong", "CSV Finanze", financeBox);
  el("span", "Esporta movimenti, pagamenti e tesseramenti.", financeBox);
  const financeInput = el("input", undefined, financeBox);
  financeInput.type = "file";
  financeInput.accept = ".csv,text/csv";
  const result = el("div", undefined, card);
  result.className = "mirror-import-result";
  let prepared = null;
  const readFiles = async () => {
    for (const input of [usersInput, coursesInput, financeInput])
      if (input.files[0]?.size > 10 * 1024 * 1024) throw Error("CSV oltre 10 MB");
    const users = usersInput.files[0] ? parseMirrorCsv(await usersInput.files[0].text()) : [],
      courses = coursesInput.files[0] ? parseMirrorCsv(await coursesInput.files[0].text()) : [],
      finance = financeInput.files[0] ? parseMirrorCsv(await financeInput.files[0].text()) : [];
    return { users, usersFilename: usersInput.files[0]?.name, courses, finance, financeFilename: financeInput.files[0]?.name };
  };
  const preview = el("button", "Analizza importazione", card);
  preview.type = "button";
  preview.onclick = async () => {
    preview.disabled = true;
    try {
      prepared = await readFiles();
      const r = await api("mirror-import", { ...prepared, preview: true });
      result.replaceChildren();
      const stats = el("div", undefined, result);
      stats.className = "mirror-import-stats";
      for (const [label, value] of [
        ["Corsi nuovi", r.stats.coursesCreated],
        ["Corsi aggiornati", r.stats.coursesUpdated],
        ["Nuovi utenti", r.stats.usersCreated],
        ["Utenti aggiornati", r.stats.usersUpdated || 0],
        ["Utenti invariati", r.stats.usersUnchanged || 0],
        ["Utenti esclusi", r.stats.usersExcluded || 0],
        ["Iscrizioni ricostruite", r.stats.enrollmentsCreated],
        ["Pagamenti collegati", r.stats.paymentsImported],
        ["Movimenti importati", r.stats.ledgerImported],
        ["Pagamenti ambigui", r.stats.ambiguousCoursePayments],
      ]) {
        const box = el("div", undefined, stats);
        el("strong", String(value), box);
        el("span", label, box);
      }
      const delta = el("div", undefined, result);
      delta.className = "mirror-import-delta";
      for (const [label, key] of [
        ["Corsi", "courses"],
        ["Iscrizioni", "enrollments"],
        ["Pagamenti", "payments"],
        ["Movimenti", "ledger"],
        ["Ambigui", "ambiguous"],
      ]) {
        const d = Number(r.delta?.[key] || 0),
          box = el("span", (d > 0 ? "+" : "") + d + " " + label, delta);
        box.className = d === 0 ? "neutral" : d > 0 ? "up" : "down";
      }
      if (r.stats.reconciliationsReused)
        el(
          "p",
          "Saranno riutilizzate automaticamente " +
            r.stats.reconciliationsReused +
            " riconciliazioni già approvate.",
          result,
        ).className = "notice success";
      if (r.issueCount) {
        el("h3", "Da riconciliare: " + r.issueCount, result);
        const list = el("ul", undefined, result);
        r.issues.slice(0, 20).forEach((x) => el("li", x, list));
      }
      apply.hidden = false;
      apply.disabled = false;
    } catch (e) {
      result.textContent = e.message;
      prepared = null;
    } finally {
      preview.disabled = false;
    }
  };
  const apply = el("button", "Importa specchio InfinityMundi", card);
  apply.type = "button";
  apply.hidden = true;
  apply.disabled = true;
  apply.onclick = async () => {
    if (!prepared) return;
    apply.disabled = true;
    try {
      const r = await api("mirror-import", { ...prepared, preview: false, revision: ui.snapshot.revision });
      $("status").textContent =
        "Specchio aggiornato: " +
        (r.stats.usersUpdated || 0) +
        " utenti aggiornati, " +
        r.stats.usersCreated +
        " nuovi utenti, " +
        r.stats.enrollmentsCreated +
        " iscrizioni ricostruite, " +
        r.issueCount +
        " elementi da riconciliare.";
      await load();
    } catch (e) {
      $("status").textContent = e.message;
      apply.disabled = false;
    }
  };
  for (const input of [usersInput, coursesInput, financeInput])
    input.onchange = () => {
      prepared = null;
      apply.hidden = true;
      apply.disabled = true;
      result.replaceChildren();
    };
}

export {
  parseMirrorCsv,
  openRosterReconciliation,
  renderMirrorReconciliation,
  openSyncCourseDetail,
  renderSyncDashboard,
  renderMirrorImport,
};
