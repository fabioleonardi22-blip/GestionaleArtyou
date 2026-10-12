// Corsi: elenco, scheda corso, partecipanti, iscrizione da parte del socio.
import { consultationMessage } from "../consultation.js";
import { ui } from "./state.js";
import { $, button, el, money, ref, write } from "./core.js";
import { editor } from "./editor.js";
import { render } from "./render.js";

function courseVisualCategory(course) {
  const name = String(course.nome || "").toLowerCase(),
    year = String(course.anno || "").trim();
  if (name.includes("amatori") || Number(year) > 3)
    return { key: "amatori", label: "Amatori / Post triennio" };
  if (name.includes("teatro") || name.includes("testo")) return { key: "teatro", label: "Teatro" };
  if (year === "1" || name.includes("1 anno") || name.includes("1°"))
    return { key: "improv-1", label: "Improvvisazione · 1° anno" };
  if (year === "2" || name.includes("2 anno") || name.includes("2°"))
    return { key: "improv-2", label: "Improvvisazione · 2° anno" };
  if (year === "3" || name.includes("3 anno") || name.includes("3°"))
    return { key: "improv-3", label: "Improvvisazione · 3° anno" };
  return { key: "altri", label: "Altri corsi" };
}

function openAdminCourse(course, focus = "") {
  ui.adminCourseId = course.id;
  ui.adminCourseFocus = focus;
  render();
  requestAnimationFrame(() => {
    if (focus) {
      const target = document.querySelector('[data-course-section="' + focus + '"]');
      if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  });
}

function courseDuplicate(course) {
  const name = "COPIA - " + course.nome;
  if (
    !confirm(
      'Duplicare il corso "' +
        course.nome +
        '"? Verrà creato "' +
        name +
        '" senza iscritti e in stato Bozza.',
    )
  )
    return;
  return write("course-action", { action: "duplicate", id: course.id });
}

function courseTrash(course) {
  if (
    !confirm(
      'Cestinare "' +
        course.nome +
        '"? Il corso verrà chiuso e nascosto dall’elenco operativo, mantenendo lo storico.',
    )
  )
    return;
  return write("course-action", { action: "trash", id: course.id });
}

function addCourseParticipant(course) {
  $("detail-title").textContent = "Aggiungi Partecipante al Corso";
  $("detail-body").replaceChildren();
  const root = $("detail-body");
  const info = el("div", undefined, root);
  info.className = "participant-course-info";
  el("h3", "Informazioni Corso", info);
  for (const [label, value] of [
    ["Nome", course.nome],
    ["Sede", course.sede || "—"],
    ["Docente", course.docente ? ref("users", course.docente) : "Da assegnare"],
    ["Data inizio", course.inizio || "—"],
    ["Data fine", course.fine || "—"],
    [
      "Posti disponibili",
      Math.max(
        0,
        Number(course.posti || 0) -
          ui.snapshot.state.enrollments.filter((e) => e.corso === course.id && !e.sospesa).length,
      ),
    ],
    ["Tessera associativa", course.tessera ? "Richiesta" : "Non richiesta"],
  ]) {
    const p = el("p", undefined, info);
    el("strong", label + ": ", p);
    p.append(document.createTextNode(String(value)));
  }
  const form = el("form", undefined, root);
  form.className = "participant-course-form";
  const userLabel = el("label", "Seleziona Utente", form),
    user = el("select", undefined, userLabel);
  const enrolledIds = new Set(
    ui.snapshot.state.enrollments.filter((e) => e.corso === course.id).map((e) => e.utente),
  );
  const candidates = ui.snapshot.state.users.filter((u) => u.ruolo === "Membro" && !enrolledIds.has(u.id));
  el("option", "Seleziona Utente", user).value = "";
  for (const u of candidates) {
    const o = el("option", u.nome + " · " + u.email, user);
    o.value = u.id;
  }
  user.required = true;
  const planLabel = el("label", "Seleziona Piano di Pagamento", form),
    plan = el("select", undefined, planLabel);
  for (const [label, amount] of [
    ["Mensile", course.mensile],
    ["Annuale (3 rate)", course.treRate],
    ["Annuale (1 rata)", course.annuale],
  ])
    if (Number(amount) > 0) {
      const o = el("option", label + " · €" + Number(amount), plan);
      o.value = label;
    }
  const startLabel = el("label", "Iscrizione valida a partire da", form),
    start = el("input", undefined, startLabel);
  start.type = "date";
  start.min = course.inizio || "";
  start.max = course.fine || "";
  start.value = course.inizio || "";
  start.required = true;
  const actions = el("div", undefined, form);
  actions.className = "participant-course-actions";
  button("Annulla", () => $("detail").close(), actions).className = "participant-cancel";
  const save = el("button", "Iscrivi", actions);
  save.type = "submit";
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    save.disabled = true;
    try {
      await write("records/enrollments", {
        record: {
          utente: user.value,
          corso: course.id,
          piano: plan.value,
          inizio: start.value,
          sospesa: false,
        },
      });
      $("detail").close();
    } catch (err) {
      $("status").textContent = err.message;
    } finally {
      save.disabled = false;
    }
  };
  $("detail").showModal();
}

function showCourseEnrollmentDetail(course, e, due) {
  $("detail-title").textContent = "Dettaglio Iscrizione";
  $("detail-body").replaceChildren();
  const root = $("detail-body"),
    user = ui.snapshot.state.users.find((u) => u.id === e.utente),
    payments = ui.snapshot.state.payments
      .filter((p) => p.iscrizione === e.id)
      .sort((a, b) => String(b.data || "").localeCompare(String(a.data || "")));
  const intro = el("div", undefined, root);
  intro.className = "course-enrollment-person";
  el("strong", user?.nome || ref("users", e.utente), intro);
  if (user?.email) el("span", user.email, intro);
  const summary = el("div", undefined, root);
  summary.className = "course-payment-summary";
  el("strong", "Riepilogo Stato Pagamenti", summary);
  const badges = el("div", undefined, summary);
  badges.className = "course-payment-summary-badges";
  const paidCount = due?.available ? due.rows.filter((r) => r.remaining === 0).length : payments.length;
  const lateCount = due?.available
    ? due.rows.filter(
        (r) =>
          r.status === "Scaduta" ||
          r.status === "In ritardo" ||
          (r.remaining > 0 && r.data < new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" })),
      ).length
    : 0;
  el("span", "Pagate: " + paidCount, badges).className = "ifm-pay-status ok";
  el("span", "In ritardo: " + lateCount, badges).className = "ifm-pay-status " + (lateCount ? "late" : "ok");
  const table = el("div", undefined, root);
  table.className = "course-enrollment-detail-grid";
  const next = due?.available ? due.rows.find((r) => r.remaining > 0) : null;
  for (const [label, value] of [
    ["Metodo Pagamento", e.piano || "—"],
    [
      "Stato Pagamento",
      due?.available && due.remaining === 0 ? "Pagato" : due?.available ? "Da pagare" : "Da verificare",
    ],
    ["Importo", due?.available ? money(due.expected) : "—"],
    ["Iscritto a partire da", e.inizio || "—"],
    ["Prossima Scadenza Pagamento", next?.data || "Completato"],
    ["Rate", due?.available ? paidCount + "/" + due.rows.length : "—"],
  ]) {
    const row = el("div", undefined, table);
    el("span", label, row);
    el("strong", String(value), row);
  }
  el("h4", "Storico Pagamenti:", root);
  const history = el("div", undefined, root);
  history.className = "course-payment-history";
  if (!payments.length) el("p", "Nessun pagamento registrato.", history);
  for (const p of payments) {
    const item = el("div", undefined, history);
    const text = el("div", undefined, item);
    el(
      "strong",
      "Iscrizione - " +
        Number(p.importo || 0).toLocaleString("it-IT", { style: "currency", currency: "EUR" }),
      text,
    );
    el("small", "Registrato il: " + (p.data || "—"), text);
    if (p.note) el("small", p.note, text);
    el("span", p.metodo || "—", item).className = "payment-method-badge";
  }
  $("detail").showModal();
}

function registerCoursePayment(course, e, due) {
  $("detail-title").textContent = "€  Registra Pagamento";
  $("detail-body").replaceChildren();
  const root = $("detail-body"),
    name = ref("users", e.utente),
    next = due?.available ? due.rows.find((r) => r.remaining > 0) : null;
  const fallback =
    e.piano === "Mensile"
      ? Number(course.mensile || 0)
      : e.piano === "Annuale (3 rate)"
        ? Number(course.treRate || 0)
        : Number(course.annuale || 0);
  const defaultAmount = next ? next.remaining / 100 : fallback;
  const top = el("div", undefined, root);
  top.className = "manual-payment-intro";
  const p1 = el("p", undefined, top);
  el("strong", "Membro: ", p1);
  p1.append(document.createTextNode(name));
  const p2 = el("p", undefined, top);
  el("strong", "Importo da pagare: ", p2);
  p2.append(
    document.createTextNode(defaultAmount.toLocaleString("it-IT", { style: "currency", currency: "EUR" })),
  );
  const form = el("form", undefined, root);
  form.className = "manual-course-payment-form";
  const methodLabel = el("label", "Tipo di Pagamento", form),
    method = el("select", undefined, methodLabel);
  for (const v of ["Contanti", "Carta"]) el("option", v, method);
  const customLine = el("label", undefined, form);
  customLine.className = "manual-payment-toggle";
  const custom = el("input", undefined, customLine);
  custom.type = "checkbox";
  customLine.append(document.createTextNode(" Usa importo personalizzato"));
  const amountLabel = el("label", "Importo personalizzato (€)", form),
    amount = el("input", undefined, amountLabel);
  amount.type = "number";
  amount.min = "0.01";
  amount.step = "0.01";
  amount.value = defaultAmount ? String(defaultAmount) : "";
  amount.disabled = true;
  custom.onchange = () => {
    amount.disabled = !custom.checked;
    if (!custom.checked) amount.value = defaultAmount ? String(defaultAmount) : "";
  };
  const noteLabel = el("label", "Note (opzionale)", form),
    note = el("textarea", undefined, noteLabel);
  note.maxLength = 500;
  note.rows = 4;
  const counter = el("small", "0/500 caratteri", noteLabel);
  note.oninput = () => (counter.textContent = note.value.length + "/500 caratteri");
  const actions = el("div", undefined, form);
  actions.className = "manual-payment-actions";
  button("Annulla", () => $("detail").close(), actions).className = "participant-cancel";
  const save = el("button", "€  Registra Pagamento", actions);
  save.type = "submit";
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    save.disabled = true;
    try {
      await write("payment", {
        iscrizione: e.id,
        importo: Number(custom.checked ? amount.value : defaultAmount),
        metodo: method.value,
        note: note.value,
      });
      $("detail").close();
    } catch (err) {
      $("status").textContent = err.message;
    } finally {
      save.disabled = false;
    }
  };
  $("detail").showModal();
}

function renderAdminCoursePage(course) {
  $("title").hidden = true;
  const view = $("view");
  view.classList.add("ifm-course-page");
  const enrollments = ui.snapshot.state.enrollments.filter((e) => e.corso === course.id && !e.sospesa),
    lessons = ui.snapshot.state.lessons
      .filter((l) => l.corso === course.id && l.stato !== "Annullata")
      .sort((a, b) => a.data.localeCompare(b.data)),
    attendance = ui.snapshot.state.attendance.filter(
      (a) => enrollments.some((e) => e.id === a.iscrizione) && lessons.some((l) => l.id === a.lezione),
    ),
    payments = ui.snapshot.state.payments.filter((p) => enrollments.some((e) => e.id === p.iscrizione));
  const head = el("div", undefined, view);
  head.className = "ifm-course-head";
  button(
    "← Corsi",
    () => {
      ui.adminCourseId = null;
      ui.adminCourseFocus = "";
      render();
    },
    head,
  ).className = "ifm-back";
  const title = el("div", undefined, head);
  el("h2", course.nome, title);
  el("small", course.docente ? ref("users", course.docente) : "Da assegnare", head).className =
    "ifm-teacher-name";
  const mirror = el("span", "InfinityMundi · sola lettura", head);
  mirror.className = "mirror-readonly-badge";
  const info = el("article", undefined, view);
  info.className = "ifm-panel info";
  info.dataset.courseSection = "info";
  const ih = el("div", undefined, info);
  ih.className = "ifm-panel-title";
  el("strong", "ⓘ  Info Corso", ih);
  const badge = el("span", course.stato || "—", ih);
  badge.className = "course-state " + String(course.stato || "").toLowerCase();
  const ig = el("div", undefined, info);
  ig.className = "ifm-info-grid";
  for (const [icon, label, value] of [
    ["⌖", "Sede", course.sede || "—"],
    ["⌂", "Anno di corso", course.anno || "—"],
    ["♟", "Posti", enrollments.length + "/" + (course.posti || "—")],
    ["▣", "Data inizio", course.inizio || "—"],
    ["▣", "Data fine", course.fine || "—"],
    ["▣", "Giorni", [course.giorni, course.orario].filter(Boolean).join(" · ") || "—"],
  ]) {
    const item = el("div", undefined, ig);
    el("span", icon, item).className = "ifm-info-icon";
    const txt = el("div", undefined, item);
    el("small", label, txt);
    el("strong", String(value), txt);
  }
  const reg = el("article", undefined, view);
  reg.className = "ifm-panel";
  reg.dataset.courseSection = "calendar";
  const rh = el("div", undefined, reg);
  rh.className = "ifm-panel-title";
  el("strong", "Registro Presenze", rh);
  if (enrollments.length && lessons.length) {
    const wrap = el("div", undefined, reg);
    wrap.className = "ifm-scroll-table";
    const t = el("table", undefined, wrap);
    t.className = "ifm-attendance";
    const hr = el("tr", undefined, el("thead", undefined, t));
    el("th", "Iscritto", hr);
    for (const l of lessons) {
      const th = el("th", undefined, hr);
      const d = new Date(l.data + "T12:00:00Z");
      el("small", "🗑", th);
      el("strong", d.toLocaleDateString("it-IT", { day: "2-digit", month: "2-digit", timeZone: "UTC" }), th);
      el("small", String(d.getUTCFullYear()), th);
    }
    const body = el("tbody", undefined, t);
    for (const e of enrollments) {
      const tr = el("tr", undefined, body);
      el("th", ref("users", e.utente), tr);
      for (const l of lessons) {
        const td = el("td", undefined, tr),
          cb = el("input", undefined, td);
        cb.type = "checkbox";
        const mark = attendance.find((a) => a.lezione === l.id && a.iscrizione === e.id);
        cb.checked = mark?.presente === true;
        cb.onchange = () =>
          write("attendance", { lezione: l.id, iscrizione: e.id, presente: cb.checked }).catch(
            (err) => ($("status").textContent = err.message),
          );
      }
    }
  } else {
    const empty = el("div", undefined, reg);
    empty.className = "ifm-empty-state";
    el(
      "strong",
      !enrollments.length ? "Nessun iscritto importato per questo corso" : "Nessuna data lezione inserita",
      empty,
    );
    el(
      "span",
      !enrollments.length
        ? "Per visualizzare registro, pagamenti e presenze vanno collegate le iscrizioni reali della classe."
        : "Aggiungi le date del corso per iniziare il registro presenze.",
      empty,
    );
  }
  button("+  Aggiungi Data", () => editor("lessons", { corso: course.id }), reg).className = "ifm-add-date";
  const visual = el("article", undefined, view);
  visual.className = "ifm-panel";
  visual.dataset.courseSection = "payments";
  const visualTitle = el("div", undefined, visual);
  visualTitle.className = "ifm-panel-title";
  el("strong", "Visuale Pagamenti", visualTitle);
  el("span", "Dati importati · non modificabili", visualTitle).className = "mirror-data-note";
  if (enrollments.length) {
    const wrap = el("div", undefined, visual);
    wrap.className = "ifm-scroll-table";
    const t = el("table", undefined, wrap);
    t.className = "ifm-payment-visual";
    const months = [];
    for (
      let d = new Date((course.inizio || "2026-10-01") + "T12:00:00Z"),
        end = new Date((course.fine || course.inizio) + "T12:00:00Z");
      d <= end && months.length < 12;
      d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1, 12))
    )
      months.push(d);
    const hr = el("tr", undefined, el("thead", undefined, t));
    el("th", "Iscritto", hr);
    months.forEach((m) =>
      el("th", m.toLocaleDateString("it-IT", { month: "short", year: "2-digit", timeZone: "UTC" }), hr),
    );
    const body = el("tbody", undefined, t);
    for (const e of enrollments) {
      const tr = el("tr", undefined, body);
      el("th", ref("users", e.utente), tr);
      const due = ui.snapshot.dues?.find((r) => r.id === e.id);
      for (const m of months) {
        const td = el("td", undefined, tr);
        const rows = due?.available
          ? due.rows.filter((r) => {
              const d = new Date(r.data + "T12:00:00Z");
              return d.getUTCFullYear() === m.getUTCFullYear() && d.getUTCMonth() === m.getUTCMonth();
            })
          : [];
        if (rows.length) {
          const paid = rows.every((r) => r.remaining === 0);
          td.textContent = "●";
          td.className = paid ? "paid-month" : "due-month";
        }
      }
    }
  }
  const management = el("article", undefined, view);
  management.className = "ifm-panel";
  const managementTitle = el("div", undefined, management);
  managementTitle.className = "ifm-panel-title";
  el("strong", "Gestione Pagamenti", managementTitle);
  if (ui.snapshot.capabilities?.consultation)
    el("span", "Modalità consultazione · pagamenti disattivati", managementTitle).className =
      "mirror-data-note";
  const wrap = el("div", undefined, management);
  wrap.className = "ifm-scroll-table";
  const t = el("table", undefined, wrap);
  t.className = "ifm-payment-management";
  const hr = el("tr", undefined, el("thead", undefined, t));
  ["Iscritto", "Pagamento", "Importo", "Stato", "Azioni"].forEach((x) => el("th", x, hr));
  const body = el("tbody", undefined, t);
  for (const e of enrollments) {
    const due = ui.snapshot.dues?.find((r) => r.id === e.id),
      tr = el("tr", undefined, body);
    el("td", ref("users", e.utente), tr);
    el("td", e.piano || "—", tr);
    const next = due?.available ? due.rows.find((r) => r.remaining > 0) : null;
    const amount = next
      ? next.remaining / 100
      : e.piano === "Mensile"
        ? course.mensile
        : e.piano === "Annuale (3 rate)"
          ? course.treRate
          : course.annuale;
    el(
      "td",
      amount ? Number(amount).toLocaleString("it-IT", { style: "currency", currency: "EUR" }) : "—",
      tr,
    );
    const st = el("td", undefined, tr);
    const paid = due?.available && due.remaining === 0;
    const sb = el("span", paid ? "Pagato" : "Da Pagare", st);
    sb.className = "ifm-pay-status " + (paid ? "ok" : "due");
    const act = el("td", undefined, tr);
    act.className = "ifm-payment-actions";
    const eye = button("◉", () => showCourseEnrollmentDetail(course, e, due || {}), act);
    eye.title = "Dettaglio iscrizione";
    eye.setAttribute("aria-label", "Dettaglio iscrizione");
    // I pagamenti si registrano qui, nel gestionale: InfinityMundi resta solo per il confronto.
    const consultation = Boolean(ui.snapshot.capabilities?.consultation);
    if (!paid && !consultation) {
      const euro = button("€", () => registerCoursePayment(course, e, due || {}), act);
      euro.title = "Registra pagamento";
      euro.setAttribute("aria-label", "Registra pagamento di " + ref("users", e.utente));
      euro.className = "ifm-euro-action";
    } else {
      const euro = el("span", "€", act);
      euro.className = "ifm-euro-action disabled";
      euro.title = paid ? "Quote saldate" : "Modalità consultazione: pagamenti disattivati";
    }
  }
}

function courseDetail(course) {
  $("detail-title").textContent = course.nome || "Scheda corso";
  $("detail-body").replaceChildren();
  const root = $("detail-body");
  const teacherName = course.docente ? ref("users", course.docente) : "Da assegnare";
  const hero = el("div", undefined, root);
  hero.className = "course-detail-hero";
  const heroText = el("div", undefined, hero);
  el("h2", course.nome || "Corso", heroText);
  el("p", [course.sede, course.giorni, course.orario].filter(Boolean).join(" · "), heroText);
  const teacher = el("div", undefined, hero);
  teacher.className = "course-detail-teacher";
  el("span", "Docente", teacher);
  el("strong", teacherName, teacher);
  const grid = el("div", undefined, root);
  grid.className = "course-detail-grid";
  for (const [label, value] of [
    ["Categoria", courseVisualCategory(course).label],
    ["Anno di corso", course.anno || "—"],
    ["Sede", course.sede || "—"],
    ["Data inizio", course.inizio || "—"],
    ["Data fine", course.fine || "—"],
    ["Giorni", course.giorni || "—"],
    ["Orario", course.orario || "—"],
    ["Capienza", course.posti ?? "—"],
    ["Stato", course.stato || "—"],
  ]) {
    const item = el("div", undefined, grid);
    el("span", label, item);
    el("strong", String(value), item);
  }
  if (course.descrizione) {
    const desc = el("div", undefined, root);
    desc.className = "course-detail-description";
    el("h3", "Descrizione", desc);
    el("p", course.descrizione, desc);
  }
  const enrolled = ui.snapshot.state.enrollments.filter((e) => e.corso === course.id && !e.sospesa).length;
  const lessons = ui.snapshot.state.lessons.filter(
    (l) => l.corso === course.id && l.stato !== "Annullata",
  ).length;
  const stats = el("div", undefined, root);
  stats.className = "course-detail-stats";
  for (const [label, value] of [
    ["Iscritti attivi", enrolled],
    ["Lezioni", lessons],
    ["Posti disponibili", Math.max(0, Number(course.posti || 0) - enrolled)],
  ]) {
    const card = el("div", undefined, stats);
    el("strong", String(value), card);
    el("span", label, card);
  }
  if (ui.snapshot.actor.ruolo === "Amministratore")
    button(
      "Modifica corso",
      () => {
        $("detail").close();
        editor("courses", course);
      },
      root,
    ).className = "course-detail-edit";
  $("detail").showModal();
}

const courseActionPaths = {
  edit: "M16 3l5 5M3 21l5-1L21 7a2.12 2.12 0 0 0-3-3L5 17l-2 4Z",
  duplicate: "M9 9h12v12H9zM5 15H3V3h12v2",
  calendar: "M4 5h16v16H4zM8 3v4M16 3v4M4 10h16M8 14h2M14 14h2M8 18h2",
  participant: "M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0M2 21v-2a7 7 0 0 1 14 0v2M19 8v6M16 11h6",
  trash: "M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7",
};

function courseActionButton(kind, label, fn, parent) {
  const action = button(label, fn, parent);
  action.replaceChildren();
  action.className = "course-action course-action-" + kind;
  action.setAttribute("aria-label", label);
  action.title = label + (action.disabled ? " · " + consultationMessage : "");
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  for (const [name, value] of Object.entries({
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "2",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "aria-hidden": "true",
    focusable: "false",
  }))
    svg.setAttribute(name, value);
  const path = document.createElementNS(svg.namespaceURI, "path");
  path.setAttribute("d", courseActionPaths[kind]);
  svg.append(path);
  action.append(svg);
  return action;
}

function adminCoursesTable(rows) {
  const view = $("view");
  const legend = el("div", undefined, view);
  legend.className = "course-legend";
  const categories = [
    ["improv-1", "Impro · 1° anno"],
    ["improv-2", "Impro · 2° anno"],
    ["improv-3", "Impro · 3° anno"],
    ["amatori", "Amatori / Post triennio"],
    ["teatro", "Teatro"],
    ["altri", "Altri corsi"],
  ];
  for (const [key, label] of categories) {
    const item = el("span", undefined, legend);
    item.className = "course-legend-item " + key;
    el("i", "", item);
    el("span", label, item);
  }
  const wrap = el("div", undefined, view);
  wrap.className = "table admin-course-table";
  const t = el("table", undefined, wrap),
    thead = el("thead", undefined, t),
    h = el("tr", undefined, thead);
  for (const title of [
    "Categoria",
    "Corso",
    "Docente",
    "Sede",
    "Fine",
    "Capienza",
    "Stato",
    "Giorni",
    "Azioni",
  ])
    el("th", title, h);
  const body = el("tbody", undefined, t);
  for (const row of rows) {
    const cat = courseVisualCategory(row),
      tr = el("tr", undefined, body);
    tr.className = "course-row " + cat.key;
    const typeCell = el("td", undefined, tr);
    const badge = el("span", cat.label, typeCell);
    badge.className = "course-type-badge " + cat.key;
    const name = el("td", undefined, tr);
    const courseLink = button(row.nome || "Corso senza nome", () => openAdminCourse(row), name);
    courseLink.className = "course-name-link";
    courseLink.setAttribute("aria-label", "Apri scheda corso " + (row.nome || ""));
    if (row.fonte) el("small", row.fonte, name);
    const teacher = el("td", undefined, tr);
    const teacherName = row.docente ? ref("users", row.docente) : "Da assegnare";
    const teacherBadge = el("span", teacherName, teacher);
    teacherBadge.className = "course-teacher-badge" + (row.docente ? "" : " unassigned");
    el("td", row.sede || "—", tr);
    el("td", row.fine || "—", tr);
    el("td", String(row.posti ?? "—"), tr);
    const state = el("td", undefined, tr);
    const stateBadge = el("span", row.stato || "—", state);
    stateBadge.className =
      "course-state " +
      String(row.stato || "")
        .toLowerCase()
        .replace(/\s+/g, "-");
    el("td", row.giorni || "—", tr);
    const actions = el("td", undefined, tr);
    actions.className = "course-actions";
    courseActionButton("edit", "Modifica corso", () => editor("courses", row), actions);
    courseActionButton("duplicate", "Duplica corso", () => courseDuplicate(row), actions);
    courseActionButton("calendar", "Calendario corso", () => openAdminCourse(row, "calendar"), actions);
    courseActionButton(
      "participant",
      "Aggiungi partecipante al corso",
      () => addCourseParticipant(row),
      actions,
    );
    courseActionButton("trash", "Cestina corso", () => courseTrash(row), actions);
  }
  if (!rows.length) el("p", "Nessun corso disponibile.", wrap);
}

function memberCourseAction(course, parent) {
  if (ui.snapshot.capabilities?.consultation) {
    const note = el(
      "p",
      ui.snapshot.state.enrollments.some((e) => e.corso === course.id && e.utente === ui.snapshot.actor.id)
        ? "Già iscritto · consulta le tue iscrizioni"
        : "Iscrizioni gestite su InfinityMundi · copia in sola consultazione",
      parent,
    );
    note.className = "course-status";
    return;
  }
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" }),
    existing = ui.snapshot.state.enrollments.some(
      (e) => e.corso === course.id && e.utente === ui.snapshot.actor.id,
    ),
    start = today < course.inizio ? course.inizio : today,
    hasCard =
      !course.tessera ||
      ui.snapshot.state.memberships.some(
        (m) =>
          m.stato === "Attiva" &&
          ui.snapshot.state.campaigns.some(
            (cp) => cp.id === m.campagna && cp.inizio <= start && cp.fine >= start,
          ),
      );
  const select = el("select", undefined, parent);
  select.setAttribute("aria-label", "Piano per " + course.nome);
  for (const [label, value] of [
    ["Mensile", course.mensile],
    ["Annuale (3 rate)", course.treRate],
    ["Annuale (1 rata)", course.annuale],
  ])
    if (Number(value) > 0) el("option", label + " · " + money(Math.round(value * 100)), select).value = label;
  const full = course.disponibilita?.rimanenti === 0,
    closed = course.fine < today;
  const join = button(
    existing
      ? "Già iscritto"
      : !hasCard
        ? "Tessera richiesta"
        : full
          ? "Corso completo"
          : closed
            ? "Corso terminato"
            : "Iscriviti",
    () => write("enroll", { corso: course.id, piano: select.value }),
    parent,
  );
  select.disabled = join.disabled =
    existing ||
    !hasCard ||
    full ||
    closed ||
    !select.options.length ||
    !ui.snapshot.capabilities.newEnrollments;
}

export {
  courseVisualCategory,
  openAdminCourse,
  courseDuplicate,
  courseTrash,
  addCourseParticipant,
  showCourseEnrollmentDetail,
  registerCoursePayment,
  renderAdminCoursePage,
  courseDetail,
  courseActionPaths,
  courseActionButton,
  adminCoursesTable,
  memberCourseAction,
};
