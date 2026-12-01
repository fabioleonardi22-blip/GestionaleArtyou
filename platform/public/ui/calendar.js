// Calendario, corsi del docente, serie di lezioni e dettaglio lezione.
import { teacherManualCashReport, teacherSummary, monthLabel } from "../teacher-view.js";
import { formatValue, calendarFile } from "../fields.js";
import { ui } from "./state.js";
import { $, button, downloadText, el, formInput, ref, write } from "./core.js";
import { attendanceLegend, attendanceToggle } from "./attendance-toggle.js";
import { renderCoursePayments } from "./course-payments.js";
import { editor } from "./editor.js";
import { goTo } from "./nav.js";
import { render } from "./render.js";

function renderCalendar() {
  if (ui.snapshot.actor.ruolo === "Membro" && !ui.snapshot.state.enrollments.length) {
    el(
      "p",
      "Non sei iscritto a nessun corso nella copia. Consulta il catalogo per vedere i percorsi disponibili.",
      $("view"),
    );
    button("Vai ai Corsi", () => goTo("courses"), $("view"));
    return;
  }
  let calendarLessons = ui.snapshot.state.lessons;
  if (ui.snapshot.actor.ruolo === "Membro") {
    const ownIds = new Set(
      ui.snapshot.state.enrollments.filter((e) => e.utente === ui.snapshot.actor.id).map((e) => e.corso),
    );
    if (ui.memberCalendarCourse && !ownIds.has(ui.memberCalendarCourse)) ui.memberCalendarCourse = "";
    const filter = el("select", undefined, $("toolbar"));
    filter.setAttribute("aria-label", "Filtra calendario per corso");
    el("option", "Tutti i miei corsi", filter).value = "";
    for (const c of ui.snapshot.state.courses.filter((c) => ownIds.has(c.id)))
      el("option", c.nome + " · " + (c.sede || ""), filter).value = c.id;
    filter.value = ui.memberCalendarCourse;
    filter.onchange = () => {
      ui.memberCalendarCourse = filter.value;
      render();
    };
    calendarLessons = calendarLessons.filter(
      (l) => ownIds.has(l.corso) && (!ui.memberCalendarCourse || l.corso === ui.memberCalendarCourse),
    );
    button(
      "Oggi",
      () => {
        ui.calendarMonth = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" }).slice(0, 7);
        render();
      },
      $("toolbar"),
    );
    if (ui.snapshot.state.sourceCoverage?.attendanceComplete === false)
      el(
        "p",
        "Le presenze importate possono essere incomplete. “Non compilata” non significa assenza.",
        $("view"),
      ).className = "notice";
  }
  const [year, month] = ui.calendarMonth.split("-").map(Number),
    date = new Date(Date.UTC(year, month - 1, 1, 12)),
    staff = ui.snapshot.actor.ruolo !== "Membro";
  const change = (step) => {
    const d = new Date(Date.UTC(year, month - 1 + step, 1, 12));
    ui.calendarMonth = d.toISOString().slice(0, 7);
    render();
  };
  const navigation = el("div", undefined, $("toolbar"));
  navigation.className = "calendar-navigation";
  const tools = el("div", undefined, $("toolbar"));
  tools.className = "calendar-tools";
  button("← Mese precedente", () => change(-1), navigation);
  el(
    "strong",
    date.toLocaleDateString("it-IT", { month: "long", year: "numeric", timeZone: "UTC" }),
    navigation,
  );
  button("Mese successivo →", () => change(1), navigation);
  if (staff) button("Oggi", () => {
    ui.calendarMonth = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" }).slice(0, 7);
    render();
  }, navigation);
  button(
    "↓ Scarica calendario",
    () =>
      downloadText(
        calendarFile(
          calendarLessons.filter((l) => l.stato !== "Annullata"),
          ui.snapshot.state.courses,
        ),
        "artyou-calendario.ics",
        "text/calendar",
      ),
    tools,
  );
  if (staff) {
    button("+ Aggiungi lezione", () => editor("lessons", {}), tools);
    button("Crea serie settimanale", () => seriesEditor(), tools);
  }
  el(
    "p",
    staff
      ? "Le lezioni annullate restano visibili nello storico. Le presenze registrate impediscono spostamenti o annullamenti accidentali."
      : "Lezioni dei tuoi corsi. Apri una data per consultare sede, orario e presenza registrata.",
    $("view"),
  ).className = "calendar-help";
  const summary = el("div", undefined, $("view"));
  summary.className = "calendar-month-summary";
  const monthCount = calendarLessons.filter((l) => l.data.startsWith(ui.calendarMonth) && l.stato !== "Annullata").length;
  el("strong", monthCount + (monthCount === 1 ? " lezione in programma" : " lezioni in programma"), summary);
  el("span", "Seleziona una lezione per aprire il dettaglio", summary);
  const grid = el("div", undefined, $("view"));
  grid.className = "calendar-grid";
  for (const day of ["Lun", "Mar", "Mer", "Gio", "Ven", "Sab", "Dom"]) {
    const d = el("div", day, grid);
    d.className = "calendar-weekday";
  }
  for (let i = 0; i < (date.getUTCDay() + 6) % 7; i++) el("div", "", grid);
  const count = new Date(Date.UTC(year, month, 0)).getUTCDate();
  for (let i = 1; i <= count; i++) {
    const key = ui.calendarMonth + "-" + String(i).padStart(2, "0"),
      cell = el("div", undefined, grid);
    cell.className = "calendar-day";
    const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
    cell.classList.toggle("is-today", key === today);
    cell.classList.toggle("is-weekend", new Date(key + "T12:00:00Z").getUTCDay() % 6 === 0);
    if (key === today) cell.setAttribute("aria-label", "Oggi, " + i);
    el("strong", String(i), cell);
    for (const l of calendarLessons.filter((l) => l.data === key)) {
      const b = button(
        ref("courses", l.corso) + (l.stato === "Annullata" ? " · Annullata" : ""),
        () => lessonDetail(l),
        cell,
      );
      b.className = l.stato === "Annullata" ? "calendar-event cancelled" : "calendar-event";
      const course = ui.snapshot.state.courses.find((c) => c.id === l.corso);
      if (course?.orario) el("small", course.orario, b).className = "calendar-event-time";
    }
  }
  const agenda = el("div", undefined, $("view"));
  agenda.className = "calendar-agenda";
  const monthLessons = calendarLessons
    .filter((l) => l.data.startsWith(ui.calendarMonth))
    .sort(
      (x, y) =>
        x.data.localeCompare(y.data) || ref("courses", x.corso).localeCompare(ref("courses", y.corso)),
    );
  if (!monthLessons.length) el("p", "Nessuna lezione in questo mese.", agenda);
  for (const l of monthLessons) {
    const item = button("", () => lessonDetail(l), agenda);
    item.className = "calendar-agenda-item" + (l.stato === "Annullata" ? " cancelled" : "");
    el(
      "strong",
      new Date(l.data + "T12:00:00Z").toLocaleDateString("it-IT", {
        weekday: "short",
        day: "numeric",
        month: "short",
        timeZone: "UTC",
      }),
      item,
    );
    el("span", ref("courses", l.corso), item);
    if (l.stato === "Annullata") el("small", "Annullata", item);
  }
}

function renderTeacherCourses() {
  const view = $("view"),
    courses = ui.snapshot.state.courses || [];
  if (ui.teacherCourseId && !courses.some((c) => c.id === ui.teacherCourseId)) ui.teacherCourseId = null;
  if (ui.teacherAutoOpen) {
    ui.teacherAutoOpen = false;
    if (!ui.teacherCourseId && courses.length === 1) ui.teacherCourseId = courses[0].id;
  }
  if (!ui.teacherCourseId) {
    const totals = teacherSummary(ui.snapshot.state),
      stats = el("div", undefined, view);
    stats.className = "stats";
    for (const [label, value] of [
      ["Corsi gestiti", totals.courses],
      ["Studenti totali", totals.students],
      ["Iscrizioni attive", totals.enrollments],
    ]) {
      const card = el("article", undefined, stats);
      el("strong", String(value), card);
      el("span", label, card);
    }
    const cash = teacherManualCashReport(ui.snapshot.state, ui.snapshot.actor.id);
    const cashPanel = el("article", undefined, view);
    cashPanel.className = "course-payments-panel pay-panel teacher-cash-summary";
    const cashHeading = el("div", undefined, cashPanel);
    cashHeading.className = "course-section-heading";
    el("h3", "Incassi manuali in contanti", cashHeading);
    el("p", "Totale dei contanti registrati direttamente da te su tutti i corsi assegnati", cashPanel);
    const cashStats = el("div", undefined, cashPanel);
    cashStats.className = "course-kpi-grid";
    for (const [label, value] of [
      ["Totale registrato", (cash.total / 100).toLocaleString("it-IT", { style: "currency", currency: "EUR" })],
      ["Registrazioni", cash.count],
      ["Corsi coinvolti", new Set(cash.months.flatMap((m) => m.courses ? [m.courses] : [])).size],
    ]) {
      const item = el("article", undefined, cashStats);
      item.className = "course-kpi orange";
      el("span", label, item);
      el("strong", String(value), item);
    }
    if (cash.months.length) {
      const cashWrap = el("div", undefined, cashPanel);
      cashWrap.className = "pay-manage-wrap";
      const cashTable = el("table", undefined, cashWrap);
      cashTable.className = "pay-manage";
      const cashHead = el("tr", undefined, el("thead", undefined, cashTable));
      for (const label of ["Mese", "Registrazioni", "Corsi", "Contanti inseriti"])
        el("th", label, cashHead).scope = "col";
      const cashBody = el("tbody", undefined, cashTable);
      for (const month of cash.months) {
        const row = el("tr", undefined, cashBody);
        el("th", monthLabel(month.month), row).scope = "row";
        el("td", String(month.count), row);
        el("td", String(month.courses), row);
        el("td", (month.amount / 100).toLocaleString("it-IT", { style: "currency", currency: "EUR" }), row);
      }
    } else {
      el("p", "Non risultano ancora registrazioni manuali in contanti sui tuoi corsi.", cashPanel);
    }
    button("Calendario corsi", () => goTo("lessons"), view);
    el(
      "p",
      "Apri un corso per gestire in un’unica schermata informazioni, registro presenze, pagamenti e andamento. ",
      view,
    ).className = "course-hub-intro";
    const grid = el("div", undefined, view);
    grid.className = "teacher-course-grid";
    for (const c of courses) {
      const card = el("article", undefined, grid);
      card.className = "teacher-course-summary";
      const top = el("div", undefined, card);
      top.className = "teacher-course-summary-head";
      const title = el("div", undefined, top);
      el("h2", c.nome, title);
      el("p", [c.sede, c.giorni, c.orario].filter(Boolean).join(" · "), title);
      const badge = el("span", c.stato || "Corso", top);
      badge.className = "course-badge";
      const enrollments = ui.snapshot.state.enrollments.filter((e) => e.corso === c.id && !e.sospesa);
      const lessons = ui.snapshot.state.lessons.filter((l) => l.corso === c.id && l.stato !== "Annullata");
      const stats = el("div", undefined, card);
      stats.className = "teacher-course-mini-stats";
      for (const [label, value] of [
        ["Iscritti", enrollments.length + "/" + (c.posti || "—")],
        ["Lezioni", lessons.length],
        ["Anno", c.anno || "—"],
      ]) {
        const item = el("div", undefined, stats);
        el("strong", String(value), item);
        el("span", label, item);
      }
      button(
        "Apri gestione corso",
        () => {
          ui.teacherCourseId = c.id;
          render();
        },
        card,
      ).className = "course-open-button";
    }
    if (!courses.length) el("p", "Nessun corso assegnato.", view);
    return;
  }
  const c = courses.find((x) => x.id === ui.teacherCourseId);
  const enrollments = ui.snapshot.state.enrollments.filter((e) => e.corso === c.id && !e.sospesa);
  const lessons = ui.snapshot.state.lessons
    .filter((l) => l.corso === c.id && l.stato !== "Annullata")
    .sort((a, b) => a.data.localeCompare(b.data));
  const payments = ui.snapshot.state.payments.filter((p) => enrollments.some((e) => e.id === p.iscrizione));
  const attendance = ui.snapshot.state.attendance.filter(
    (a) => lessons.some((l) => l.id === a.lezione) && enrollments.some((e) => e.id === a.iscrizione),
  );
  const topbar = el("div", undefined, view);
  topbar.className = "course-detail-topbar";
  button(
    "← Tutti i corsi",
    () => {
      ui.teacherCourseId = null;
      render();
    },
    topbar,
  ).className = "secondary-course-button";
  const heading = el("div", undefined, topbar);
  el("h2", c.nome, heading);
  el("p", [c.sede, c.giorni, c.orario].filter(Boolean).join(" · "), heading);
  const info = el("article", undefined, view);
  info.className = "course-info-panel";
  const infoHead = el("div", undefined, info);
  infoHead.className = "course-section-heading";
  el("h3", "Info corso", infoHead);
  el("span", c.stato || "Corso", infoHead).className = "course-badge";
  const infoGrid = el("div", undefined, info);
  infoGrid.className = "course-info-grid";
  for (const [label, value] of [
    ["Sede", c.sede || "—"],
    ["Anno di corso", c.anno || "—"],
    ["Posti", enrollments.length + "/" + (c.posti || "—")],
    ["Data inizio", c.inizio || "—"],
    ["Data fine", c.fine || "—"],
    ["Giorno e ora", [c.giorni, c.orario].filter(Boolean).join(" · ") || "—"],
  ]) {
    const item = el("div", undefined, infoGrid);
    el("span", label, item);
    el("strong", String(value), item);
  }
  const overview = el("div", undefined, view);
  overview.className = "course-kpi-grid";
  const paid = payments.reduce((n, p) => n + Number(p.importo || 0), 0);
  const marked = attendance.filter((a) => a.presente === true || a.presente === false).length;
  const possible = Math.max(1, enrollments.length * lessons.length);
  for (const [label, value, tone] of [
    ["Iscritti attivi", enrollments.length, "blue"],
    ["Lezioni", lessons.length, "purple"],
    ["Presenze compilate", Math.round((marked / possible) * 100) + "%", "green"],
    ["Incassi registrati", paid.toLocaleString("it-IT", { style: "currency", currency: "EUR" }), "orange"],
  ]) {
    const k = el("article", undefined, overview);
    k.className = "course-kpi " + tone;
    el("span", label, k);
    el("strong", String(value), k);
  }
  const register = el("article", undefined, view);
  register.className = "course-register-panel";
  const regHead = el("div", undefined, register);
  regHead.className = "course-section-heading";
  const regTitle = el("div", undefined, regHead);
  el("h3", "Registro presenze", regTitle);
  el("p", "Clic sulla casella: verde presente, giallo ocra assente, vuota da compilare.", regTitle);
  button("+ Aggiungi data", () => editor("lessons", { corso: c.id }), regHead).className = "compact-action";
  if (!lessons.length || !enrollments.length)
    el(
      "p",
      !lessons.length
        ? "Aggiungi una lezione per iniziare il registro."
        : "Nessun iscritto attivo in questo corso.",
      register,
    );
  else {
    const wrap = el("div", undefined, register);
    wrap.className = "attendance-matrix-wrap";
    wrap.dataset.attendanceScroll = "corso-" + c.id;
    const table = el("table", undefined, wrap);
    table.className = "attendance-matrix";
    const thead = el("thead", undefined, table),
      hr = el("tr", undefined, thead);
    el("th", "Iscritto", hr);
    for (const l of lessons) {
      const th = el("th", undefined, hr);
      const d = new Date(l.data + "T12:00:00Z");
      el("strong", d.toLocaleDateString("it-IT", { day: "2-digit", month: "2-digit", timeZone: "UTC" }), th);
      el("small", d.getUTCFullYear(), th);
    }
    const tbody = el("tbody", undefined, table);
    for (const e of enrollments) {
      const tr = el("tr", undefined, tbody);
      el("th", ref("users", e.utente), tr);
      for (const l of lessons) {
        const td = el("td", undefined, tr),
          mark = attendance.find((a) => a.lezione === l.id && a.iscrizione === e.id);
        attendanceToggle(td, {
          lesson: l,
          enrollment: e,
          mark,
          name: ref("users", e.utente),
          dateLabel: l.data,
        });
      }
    }
    attendanceLegend(register, el);
  }
  renderCoursePayments(view, c, enrollments, payments);
}

function seriesEditor() {
  $("detail-title").textContent = "Serie di lezioni settimanali";
  $("detail-body").replaceChildren();
  const form = el("form", undefined, $("detail-body")),
    label = el("label", "Corso", form),
    course = el("select", undefined, label);
  for (const c of ui.snapshot.state.courses) {
    const o = el("option", c.nome + " · " + c.sede, course);
    o.value = c.id;
  }
  const start = formInput(form, "Dal", "date"),
    end = formInput(form, "Al", "date"),
    dayLabel = el("label", "Giorno della settimana", form),
    day = el("select", undefined, dayLabel);
  for (const [value, text] of [
    [1, "Lunedì"],
    [2, "Martedì"],
    [3, "Mercoledì"],
    [4, "Giovedì"],
    [5, "Venerdì"],
    [6, "Sabato"],
    [0, "Domenica"],
  ]) {
    const o = el("option", text, day);
    o.value = value;
  }
  const set = () => {
    const c = ui.snapshot.state.courses.find((c) => c.id === course.value);
    if (c) {
      start.value = c.inizio;
      end.value = c.fine;
    }
  };
  course.onchange = set;
  set();
  const error = el("p", undefined, form);
  error.setAttribute("role", "alert");
  el("p", "Le date già presenti, anche annullate, non vengono duplicate.", form);
  el("button", "Crea lezioni", form).type = "submit";
  form.onsubmit = async (e) => {
    e.preventDefault();
    try {
      await write("calendar", {
        action: "series",
        corso: course.value,
        inizio: start.value,
        fine: end.value,
        giorno: Number(day.value),
      });
      $("detail").close();
    } catch (e) {
      error.textContent = e.message;
    }
  };
  $("detail").showModal();
}

function lessonDetail(l) {
  $("detail-title").textContent = "Lezione · " + l.data;
  $("detail-body").replaceChildren();
  const root = $("detail-body");
  el("p", formatValue(ui.snapshot.state, "corso", l.corso), root);
  el("p", l.stato || "Programmata", root);
  if (ui.snapshot.actor.ruolo !== "Membro" && l.stato !== "Annullata") {
    const form = el("form", undefined, root),
      date = formInput(form, "Nuova data", "date", l.data),
      error = el("p", undefined, form);
    error.setAttribute("role", "alert");
    el("button", "Sposta lezione", form).type = "submit";
    form.onsubmit = async (e) => {
      e.preventDefault();
      try {
        await write("calendar", { action: "move", id: l.id, data: date.value });
        $("detail").close();
      } catch (e) {
        error.textContent = e.message;
      }
    };
    button(
      "Annulla lezione",
      async () => {
        await write("calendar", { action: "cancel", id: l.id });
        $("detail").close();
      },
      root,
    );
  } else if (ui.snapshot.actor.ruolo === "Membro") {
    const c = ui.snapshot.state.courses.find((c) => c.id === l.corso);
    el("p", [c?.sede, c?.orario].filter(Boolean).join(" · "), root);
    for (const e of ui.snapshot.state.enrollments.filter(
      (e) => e.corso === l.corso && e.utente === ui.snapshot.actor.id,
    )) {
      const mark = ui.snapshot.state.attendance.find((a) => a.lezione === l.id && a.iscrizione === e.id);
      el(
        "p",
        "Presenza: " +
          (mark?.presente === true ? "Presente" : mark?.presente === false ? "Assente" : "Non compilata"),
        root,
      );
    }
  } else el("p", "Consulta la guida per la gestione delle lezioni e delle presenze.", root);
  $("detail").showModal();
}

export { renderCalendar, renderTeacherCourses, seriesEditor, lessonDetail };
