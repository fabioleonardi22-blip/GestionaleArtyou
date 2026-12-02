// Viste generiche delle collezioni (renderContent).
import { renderMemberPage } from "../member-portal.js";
import { labels, formatValue } from "../fields.js";
import { ui } from "./state.js";
import { attendanceLegend, attendanceToggle } from "./attendance-toggle.js";
import { renderCalendar, renderTeacherCourses } from "./calendar.js";
import { renderComposer, renderDocuments } from "./communications.js";
import { $, api, button, download, downloadText, el, money, ref, table, write } from "./core.js";
import { memberCourseAction, renderAdminCoursePage } from "./courses.js";
import { renderDues } from "./dues.js";
import { detailProfile, editable, editor } from "./editor.js";
import {
  renderImportedFinance,
  renderOfflineFinance,
  renderOfflinePayments,
  renderOfflineStorage,
} from "./finance.js";
import { renderGuide } from "./guide.js";
import { renderMemberships } from "./memberships.js";
import { betaEmptyImportCta, goTo, names, renderAdminShell } from "./nav.js";
import { renderBetaLab, renderOperations } from "./operations.js";
import { render } from "./render.js";
import { renderCardCheck, renderQuality, renderReports } from "./reports.js";
import { renderOutgoings } from "./outgoings.js";
import { renderAccountant } from "./accountant.js";
import { renderLive } from "./live.js";
import { renderTeacherCashReport } from "./teacher-cash-report.js";
import { paymentOverview } from "./payments.js";
import { applyClassFilters } from "./class-filters.js";

function renderContent() {
  // Le vecchie sezioni di sincronizzazione non sono più raggiungibili, neppure via hash diretto.
  if (ui.section === "sync" || ui.section === "reconcile" || ui.section === "teacherReports") {
    ui.section = ui.section === "teacherReports" ? "reports" : "overview";
    history.replaceState(null, "", location.pathname + location.search + "#" + ui.section);
  }
  $("view").classList.remove(
    "tutorial-view",
    "ifm-course-page",
    "member-page",
    "card-check-page",
    "admin-profile-page",
    "dues-page",
    "operations-page",
  );
  $("view").classList.add("portal-view");
  $("view").dataset.section = ui.section;
  $("toolbar").dataset.section = ui.section;
  document.body.dataset.role = ui.snapshot.actor.ruolo;
  $("title").hidden = false;
  renderAdminShell();
  $("title").textContent =
    ui.section === "guide"
      ? "Tutorial della piattaforma"
      : ui.snapshot.actor.ruolo === "Amministratore"
        ? "Gestione " + names[ui.section]
        : names[ui.section];
  $("view").replaceChildren();
  $("toolbar").replaceChildren();
  for (const a of $("nav").querySelectorAll("a"))
    a.setAttribute("aria-current", a.hash === "#" + ui.section ? "page" : "false");
  if (ui.snapshot.actor.ruolo === "Membro") {
    document.body.classList.add("member-screen");
    document.body.dataset.memberTopic = ui.section;
    const titles = {
      overview: "Area socio",
      courses: "Elenco Corsi",
      enrollments: "Le Mie Iscrizioni",
      profile: "Profilo Utente",
      lessons: "Il Mio Calendario",
      memberships: "Tesseramento",
      payments: "I miei pagamenti",
    };
    $("title").textContent = titles[ui.section] || names[ui.section];
    if (
      renderMemberPage(ui.snapshot, ui.section, {
        view: $("view"),
        toolbar: $("toolbar"),
        el,
        button,
        goTo,
        money,
        api,
        courseAction: memberCourseAction,
        editProfile: (me, parent) => detailProfile(me, parent),
        loadShowBookings: () => api("my-show-bookings"),
      })
    )
      return;
  } else document.body.classList.remove("member-screen");
  if (ui.section === "beta") {
    renderBetaLab();
    return;
  }
  if (ui.section === "quality") {
    renderQuality().catch((e) => ($("status").textContent = e.message));
    return;
  }
  if (ui.section === "reports") {
    renderReports();
    return;
  }
  if (ui.section === "cardCheck") {
    renderCardCheck();
    return;
  }
  if (ui.section === "memberships") {
    renderMemberships();
    return;
  }
  if (ui.section === "operations") {
    renderOperations().catch((e) => ($("status").textContent = e.message));
    return;
  }
  if (ui.section === "overview") {
    betaEmptyImportCta($("view"));
    const introductions = {
      Amministratore: "Gestisci anagrafiche, corsi, campagne e comunicazioni della scuola.",
      Docente: "Consulta i tuoi corsi, registra le presenze e aggiorna i pagamenti degli allievi.",
      Membro: "Consulta le tue iscrizioni, la tessera, il calendario e i pagamenti.",
    };
    el("p", introductions[ui.snapshot.actor.ruolo], $("view")).className = "overview-intro";
    const stats = el("div", undefined, $("view"));
    stats.className = "stats overview-stats";
    for (const [label, value] of [
      ["Corsi visibili", ui.snapshot.state.courses.length],
      ["Iscrizioni", ui.snapshot.state.enrollments.length],
      [
        ui.snapshot.actor.ruolo === "Docente" ? "Incassi importati dei tuoi corsi" : "Pagamenti registrati",
        ui.snapshot.state.payments
          .reduce((n, p) => n + Number(p.importo), 0)
          .toLocaleString("it-IT", { style: "currency", currency: "EUR" }),
      ],
    ]) {
      const card = el("article", undefined, stats);
      const icon = el("span", ["▦", "♙", "€"][stats.children.length - 1], card);
      icon.className = "overview-stat-icon";
      icon.setAttribute("aria-hidden", "true");
      el("span", label, card).className = "overview-stat-label";
      el("strong", String(value), card);
    }
    const actions = el("div", undefined, $("view"));
    actions.className = "actions overview-actions";
    for (const kind of ui.snapshot.actor.ruolo === "Amministratore"
      ? ["courses", "users", "communications"]
      : ui.snapshot.actor.ruolo === "Docente"
        ? ["attendance", "lessons", "payments"]
        : ["enrollments", "memberships", "payments"])
      button(
        names[kind],
        () => {
          ui.section = kind;
          render();
        },
        actions,
      );
    const lessonHeading = el("div", undefined, $("view"));
    lessonHeading.className = "overview-lessons-heading";
    el("h2", "Prossime lezioni", lessonHeading);
    button("Apri calendario →", () => goTo("lessons"), lessonHeading);
    const lessonList = el("div", undefined, $("view"));
    lessonList.className = "overview-lesson-list";
    const upcoming = ui.snapshot.state.lessons
      .filter((l) => l.data >= new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" }))
      .sort((a, b) => a.data.localeCompare(b.data))
      .slice(0, 5);
    if (!upcoming.length) el("p", "Nessuna lezione futura inserita.", $("view"));
    for (const lesson of upcoming) {
      const row = el("article", undefined, lessonList);
      row.className = "overview-lesson-row";
      const date = new Date(lesson.data + "T12:00:00Z");
      const stamp = el("div", undefined, row);
      stamp.className = "overview-date";
      el("strong", date.toLocaleDateString("it-IT", { day: "2-digit", timeZone: "UTC" }), stamp);
      el("span", date.toLocaleDateString("it-IT", { month: "short", timeZone: "UTC" }).replace(".", ""), stamp);
      const details = el("div", undefined, row);
      el("strong", formatValue(ui.snapshot.state, "corso", lesson.corso), details);
      const course = ui.snapshot.state.courses.find((c) => c.id === lesson.corso);
      el("p", [date.toLocaleDateString("it-IT", { weekday: "long", timeZone: "UTC" }), course?.orario, course?.sede].filter(Boolean).join(" · "), details);
      if (lesson.stato === "Annullata") el("span", "Annullata", row).className = "overview-lesson-status";
    }
    if (ui.snapshot.demo)
      el(
        "p",
        "Prova: registra una presenza come docente, poi passa al ruolo allievo. Puoi ripristinare i dati fittizi in qualsiasi momento.",
        $("view"),
      );
    return;
  }
  if (ui.section === "data") {
    if (ui.snapshot.demo) {
      renderOfflineStorage();
      return;
    }
    const legacyNotice = el("section", undefined, $("view"));
    legacyNotice.className = "operations-empty";
    el("h2", "Importazioni storiche disattivate", legacyNotice);
    el(
      "p",
      "Artyou gestisce autonomamente anagrafiche, corsi e movimenti. Per recuperare un archivio usa esclusivamente il ripristino da backup verificato.",
      legacyNotice,
    );
    el("hr", undefined, $("view")).className = "mirror-import-separator";
    el(
      "p",
      "Backup completo JSON: prima dell’importazione vedrai le quantità e potrai salvare una copia dell’archivio attuale.",
      $("view"),
    );
    const file = el("input", undefined, $("view"));
    file.type = "file";
    file.accept = ".json";
    file.setAttribute("aria-label", "Backup JSON da importare");
    const report = el("pre", undefined, $("view"));
    let pending,
      backedUp = false;
    const backup = button(
      "Scarica backup attuale",
      () => {
        download(ui.snapshot.state);
        backedUp = true;
        apply.disabled = !pending;
      },
      $("view"),
    );
    const apply = button(
      "Importa dati verificati",
      async () => {
        if (!pending) return;
        if (ui.snapshot.capabilities?.beta === true && !backedUp) {
          download(ui.snapshot.state);
          backedUp = true;
        }
        if (!backedUp) return;
        await write("import", { state: pending });
      },
      $("view"),
    );
    apply.disabled = true;
    file.onchange = async () => {
      pending = undefined;
      apply.disabled = true;
      try {
        const f = file.files[0];
        if (!f) return;
        if (f.size > 10 * 1024 * 1024) throw Error("File oltre 10 MB");
        const json = JSON.parse(await f.text());
        const required = [
          "users",
          "courses",
          "campaigns",
          "memberships",
          "enrollments",
          "lessons",
          "attendance",
          "payments",
        ];
        if (required.some((k) => !Array.isArray(json[k]))) throw Error("Formato backup non valido");
        pending = json;
        report.textContent = required.map((k) => `${names[k]}: ${json[k].length}`).join("\n");
        apply.disabled = ui.snapshot.capabilities?.beta === true ? false : !backedUp;
      } catch (e) {
        report.textContent = e.message;
      }
    };
    return;
  }
  if (ui.section === "profile") {
    const me = ui.snapshot.state.users.find((u) => u.id === ui.snapshot.actor.id);
    if (!me) return;
    detailProfile(me);
    return;
  }
  if (ui.section === "dues") {
    renderDues();
    return;
  }
  if (ui.section === "documents") {
    renderDocuments();
    return;
  }
  if (ui.section === "lessons") {
    renderCalendar();
    return;
  }
  if (ui.section === "guide") {
    renderGuide();
    return;
  }
  if (ui.section === "ledger" && ui.snapshot.actor.ruolo === "Amministratore" && !ui.snapshot.demo) {
    renderImportedFinance(true);
    return;
  }
  if (ui.section === "outgoings" && ui.snapshot.actor.ruolo === "Amministratore") {
    renderOutgoings();
    return;
  }
  if (ui.section === "accountant" && ui.snapshot.actor.ruolo === "Amministratore") {
    renderAccountant();
    return;
  }
  if (ui.section === "live" && ui.snapshot.actor.ruolo === "Amministratore") {
    renderLive();
    return;
  }
  if (ui.section === "finance") {
    if (ui.snapshot.demo) {
      renderOfflineFinance().catch((e) => ($("status").textContent = e.message));
      return;
    }
    renderImportedFinance();
    return;
  }
  if (ui.section === "communications") {
    renderComposer();
    const outbox = el("article", undefined, $("view"));
    outbox.className = "comm-panel comm-outbox";
    const head = el("div", undefined, outbox);
    head.className = "comm-head comm-head-row";
    const headText = el("div", undefined, head);
    el("h2", "Bozze e promemoria", headText);
    el(
      "p",
      "Le rate stimate non generano promemoria. Nessuna email viene inviata durante la preparazione delle bozze. Gli invii con esito incerto richiedono una verifica nel servizio email.",
      headText,
    );
    button("Prepara promemoria dei piani registrati", () => write("reminders", {}), head).className =
      "comm-btn-secondary";
    const rows = ui.snapshot.state.outbox || [];
    if (!rows.length) el("p", "Nessuna bozza in coda.", outbox).className = "comm-empty";
    const list = el("div", undefined, outbox);
    list.className = "comm-drafts";
    for (const row of rows) {
      const card = el("article", undefined, list);
      card.className = "comm-draft";
      const top = el("div", undefined, card);
      top.className = "comm-draft-top";
      el("h3", row.oggetto || row.tipo, top);
      const tone = row.stato === "Bozza" ? "draft" : /error|incert/i.test(row.stato || "") ? "warn" : /inviat/i.test(row.stato || "") ? "sent" : "neutral";
      const stato = el("span", row.stato, top);
      stato.className = "comm-status comm-status-" + tone;
      el("p", "Destinatario: " + row.email, card).className = "comm-draft-to";
      el("p", row.testo, card).className = "comm-draft-text";
      for (const attempt of row.tentativi || [])
        el("p", attempt.data + " · " + attempt.stato + " · " + (attempt.nota || ""), card).className =
          "comm-draft-attempt";
      if (["Bozza", "Errore configurazione"].includes(row.stato))
        button(
          ui.snapshot.demo
            ? "Simula invio · nessuna email"
            : row.stato === "Bozza"
              ? "Invia questa bozza"
              : "Riprova dopo la configurazione",
          async () => {
            await write("send-draft", { id: row.id });
            const latest = ui.snapshot.state.outbox.find((r) => r.id === row.id);
            $("status").textContent = latest?.stato || "Stato aggiornato";
          },
          card,
        ).className = "comm-btn-primary comm-btn-small";
    }
    return;
  }
  if (ui.section === "courses" && ui.snapshot.actor.ruolo === "Amministratore" && ui.adminCourseId) {
    const course = ui.snapshot.state.courses.find((c) => c.id === ui.adminCourseId);
    if (course) {
      renderAdminCoursePage(course);
      return;
    }
    ui.adminCourseId = null;
  }
  if (ui.section === "courses" && ui.snapshot.actor.ruolo === "Docente") {
    renderTeacherCourses();
    return;
  }
  if (ui.section === "courses" && ui.snapshot.actor.ruolo === "Membro") {
    if (!ui.snapshot.capabilities.newEnrollments)
      el(
        "p",
        "Nuove iscrizioni sospese fino alla riconciliazione delle iscrizioni importate.",
        $("view"),
      ).className = "notice";
    const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
    for (const c of ui.snapshot.state.courses) {
      const card = el("article", undefined, $("view"));
      card.className = "student-course-card";
      el("h3", c.nome, card);
      el("p", [c.sede, c.giorni, c.orario].filter(Boolean).join(" · "), card);
      const existing = ui.snapshot.state.enrollments.some((e) => e.corso === c.id);
      const start = today < c.inizio ? c.inizio : today;
      const hasCard =
        !c.tessera ||
        ui.snapshot.state.memberships.some(
          (m) =>
            m.stato === "Attiva" &&
            ui.snapshot.state.campaigns.some(
              (cp) => cp.id === m.campagna && cp.inizio <= start && cp.fine >= start,
            ),
        );
      const select = el("select", undefined, card);
      for (const [label, amount] of [
        ["Mensile", c.mensile],
        ["Annuale (3 rate)", c.treRate],
        ["Annuale (1 rata)", c.annuale],
      ])
        if (Number(amount) > 0) {
          const o = el(
            "option",
            label + " · " + Number(amount).toLocaleString("it-IT", { style: "currency", currency: "EUR" }),
            select,
          );
          o.value = label;
        }
      select.setAttribute("aria-label", "Piano per " + c.nome);
      if (existing) {
        select.disabled = true;
        el("p", "Sei già iscritto a questo corso.", card).className = "course-status";
      } else if (c.tessera && !hasCard) {
        select.disabled = true;
        el("p", "Per questo corso serve una tessera attiva alla data di iscrizione.", card).className =
          "course-status";
      } else if (!select.options.length) {
        el("p", "Quote da verificare: iscrizione online non disponibile.", card).className = "course-status";
      }
      const join = button(
        existing ? "Già iscritto" : c.tessera && !hasCard ? "Tessera richiesta" : "Iscriviti",
        () => write("enroll", { corso: c.id, piano: select.value }),
        card,
      );
      join.disabled =
        existing || !ui.snapshot.capabilities.newEnrollments || !select.options.length || !hasCard;
    }
    return;
  }
  if (ui.section === "payments" && ui.snapshot.demo && ui.snapshot.actor.ruolo === "Membro") {
    renderOfflinePayments();
    return;
  }
  if (ui.section === "payments") {
    if (ui.snapshot.actor.ruolo === "Amministratore" && ui.snapshot.capabilities?.beta === true) {
      const testPanel = el("section", undefined, $("view"));
      testPanel.className = "beta-test-panel";
      el("h3", "Collaudo Stripe Sandbox", testPanel);
      el("p", "Pagamento isolato da 1,00 €: il webhook registrerà il movimento come test, senza usare carte o fondi reali.", testPanel);
      if (ui.snapshot.state.testAccess) {
        button(
          "Avvia checkout Stripe Sandbox · 1 €",
          async () => {
            try {
              const r = await api("beta-stripe-test-checkout", { revision: ui.snapshot.revision });
              location.assign(r.url);
            } catch (e) {
              $("status").textContent = "Checkout non creato: " + e.message;
            }
          },
          testPanel,
        ).className = "btn-primary";
      } else {
        button("Crea prima l'accesso studente test", () => goTo("operations"), testPanel).className = "btn-secondary";
      }
    }
    if (ui.snapshot.actor.ruolo === "Docente") renderTeacherCashReport();
    if (ui.snapshot.state.payments.length) {
      el("h2", "Storico pagamenti", $("view"));
      table(ui.snapshot.state.payments);
    } else {
      el("p", "Nessun pagamento registrato.", $("view"));
      // Amministratore e Docente vedono comunque i riquadri dei propri corsi, con insegnante e iscritti.
      if (["Amministratore", "Docente"].includes(ui.snapshot.actor.ruolo)) paymentOverview();
    }
    if (ui.snapshot.actor.ruolo === "Membro") {
      el("h2", "Rate da pagare", $("view"));
      for (const e of ui.snapshot.state.enrollments) {
        const due = ui.snapshot.dues.find((r) => r.id === e.id),
          card = el("article", undefined, $("view"));
        card.className = "payment-card";
        el("h3", ref("courses", e.corso), card);
        if (!due?.available) {
          el("p", due?.reason || "Piano da verificare.", card);
          continue;
        }
        el("p", "Versato " + money(due.totalPaid) + " · Residuo " + money(due.remaining), card);
        const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
        const currentMonthRows = due.rows.filter((row) => row.data.slice(0, 7) === today.slice(0, 7) && row.remaining > 0);
        if (currentMonthRows.length) {
          el("p", "Seleziona il mese da pagare:", card);
          const month = el("select", undefined, card);
          month.setAttribute("aria-label", "Mese del pagamento");
          for (const row of currentMonthRows) {
            const label = new Date(row.data + "T12:00:00Z").toLocaleDateString("it-IT", { month: "long", year: "numeric", timeZone: "UTC" });
            const option = el("option", label + " · " + money(row.remaining), month);
            option.value = row.data;
          }
          const selected = currentMonthRows[0];
          el("p", "Quota del mese: " + money(selected.remaining), card);
          button(
            "Paga online con Stripe",
            async () => {
              try {
                const r = await api("checkout", { iscrizione: e.id, scadenza: month.value, revision: ui.snapshot.revision });
                location.assign(r.result.url);
              } catch (error) {
                $("status").textContent = "Pagamento non avviato: " + error.message;
              }
            },
            card,
          );
          if (ui.paypalEnabled) {
            button(
              "Paga online con PayPal",
              async () => {
                try {
                  const r = await api("paypal/checkout", { iscrizione: e.id, scadenza: month.value, revision: ui.snapshot.revision });
                  location.assign(r.url);
                } catch (error) {
                  $("status").textContent = "Pagamento PayPal non avviato: " + error.message;
                }
              },
              card,
            );
          }
        } else
          el(
            "p",
            due.remaining === 0
              ? "Piano completamente saldato."
              : "Nessuna quota residua disponibile per il mese in corso.",
            card,
          );
      }
      return;
    }
    if (!ui.snapshot.state.enrollments.length) {
      el("p", "Nessuna iscrizione disponibile per registrare un pagamento.", $("view"));
      return;
    }
    const form = el("form", undefined, $("view"));
    form.className = "payment-entry-form";
    const en = el("select", undefined, form);
    en.setAttribute("aria-label", "Iscrizione da saldare");
    for (const e of ui.snapshot.state.enrollments) {
      const o = el("option", ref("users", e.utente) + " · " + ref("courses", e.corso), en);
      o.value = e.id;
    }
    const dueMonth = el("select", undefined, form);
    dueMonth.setAttribute("aria-label", "Quota del corso da associare al pagamento");
    const fillDueMonths = () => {
      dueMonth.replaceChildren();
      const none = el("option", "Associa al saldo più vecchio (automatico)", dueMonth);
      none.value = "";
      const report = ui.snapshot.dues.find((item) => item.id === en.value);
      for (const row of report?.rows || []) {
        if (row.remaining <= 0) continue;
        const label = new Date(row.data + "T12:00:00Z").toLocaleDateString("it-IT", { month: "long", year: "numeric", timeZone: "UTC" });
        const option = el("option", label + " · " + money(row.remaining), dueMonth);
        option.value = row.data;
      }
    };
    en.addEventListener("change", fillDueMonths);
    fillDueMonths();
    const amount = el("input", undefined, form);
    amount.type = "number";
    amount.step = "0.01";
    amount.min = "0.01";
    amount.required = true;
    amount.setAttribute("aria-label", "Importo pagamento");
    amount.placeholder = "Importo €";
    const method = el("select", undefined, form);
    method.setAttribute("aria-label", "Metodo di pagamento");
    (ui.snapshot.actor.ruolo === "Docente" ? ["Contanti"] : ["Contanti", "Bonifico"]).forEach((m) => el("option", m, method));
    el("button", "Registra pagamento", form).type = "submit";
    let requestId = crypto.randomUUID();
    form.onsubmit = (e) => {
      e.preventDefault();
      write("payment", { iscrizione: en.value, importo: Number(amount.value), metodo: method.value, ...(dueMonth.value ? { scadenza: dueMonth.value } : {}), requestId })
        .then(() => (requestId = crypto.randomUUID()))
        .catch((e) => ($("status").textContent = e.message));
    };
    return;
  }
  if (ui.section === "attendance") {
    el("p", "Clicca una casella: vuota → Presente (verde) → Assente (giallo ocra) → di nuovo vuota. Le presenze non compilate non contano come assenze.", $("view")).className = "notice";
    const state = ui.snapshot.state;
    const dates = value => /^\d{4}-\d{2}-\d{2}$/.test(value || "") ? value.split("-").reverse().join("/") : value || "Da verificare";
    const courseIds = [...new Set(state.lessons.filter(l => l.stato !== "Annullata").map(l => l.corso))];
    for (const courseId of courseIds) {
      const course = state.courses.find(c => c.id === courseId) || {};
      const lessons = state.lessons.filter(l => l.corso === courseId && l.stato !== "Annullata").sort((a,b) => String(a.data).localeCompare(String(b.data)));
      const enrollments = state.enrollments.filter(e => e.corso === courseId && !e.sospesa);
      const card = el("article", undefined, $("view"));
      card.className = "attendance-register-card";
      const info = el("div", undefined, card);
      info.className = "attendance-course-info";
      el("h2", course.nome || courseId, info);
      const summary = el("div", undefined, info);
      summary.className = "attendance-course-summary";
      el("span", "📍 Sede: " + (course.sede || "Da verificare"), summary);
      el("span", "🎓 Anno: " + (course.anno || "Da verificare"), summary);
      el("span", "👥 Iscritti: " + enrollments.length + (course.posti ? " / " + course.posti : ""), summary);
      el("span", "📅 Inizio: " + dates(course.inizio), summary);
      el("span", "📅 Fine: " + dates(course.fine), summary);
      el("span", "🕒 " + [course.giorni, course.orario].filter(Boolean).join(" · "), summary);
      const register = el("div", undefined, card);
      register.className = "attendance-register-body";
      el("h3", "Registro Presenze", register);
      const wrap = el("div", undefined, register);
      wrap.className = "table attendance-matrix";
      wrap.tabIndex = 0;
      wrap.setAttribute("role", "region");
      wrap.setAttribute("aria-label", "Registro presenze " + (course.nome || courseId) + " (scorrevole)");
      wrap.dataset.attendanceScroll = "presenze-" + courseId;
      const t = el("table", undefined, wrap);
      const header = el("tr", undefined, el("thead", undefined, t));
      const studentHead = el("th", "Iscritto", header);
      studentHead.scope = "col";
      for (const lesson of lessons) {
        const th = el("th", undefined, header);
        th.scope = "col";
        const pieces = dates(lesson.data).split("/");
        el("strong", pieces.slice(0,2).join("/"), th);
        el("small", pieces[2] || "", th);
      }
      const tbody = el("tbody", undefined, t);
      for (const enrollment of enrollments) {
        const row = el("tr", undefined, tbody);
        const name = ref("users", enrollment.utente);
        const nameCell = el("th", name, row);
        nameCell.scope = "row";
        for (const lesson of lessons) {
          const cell = el("td", undefined, row);
          const mark = state.attendance.find(a => a.lezione === lesson.id && a.iscrizione === enrollment.id);
          attendanceToggle(cell, { lesson, enrollment, mark, name, dateLabel: dates(lesson.data) });
        }
      }
      if (!enrollments.length) el("p", "Nessun allievo iscritto al corso.", register);
      const foot = el("div", undefined, register);
      foot.className = "attendance-register-footer";
      attendanceLegend(foot, el);
      if (ui.snapshot.actor.ruolo === "Amministratore" || ui.snapshot.actor.ruolo === "Docente")
        button("+ Aggiungi data", () => editor("lessons", { corso: courseId }), foot);
    }
    if (!courseIds.length) el("p", "Nessuna lezione disponibile.", $("view"));
    return;
  }
  if (
    editable[ui.section] &&
    (ui.snapshot.actor.ruolo === "Amministratore" ||
      (ui.section === "lessons" && ui.snapshot.actor.ruolo === "Docente")) &&
    (ui.section !== "users" || ui.snapshot.capabilities?.registryEdit === true)
  )
    button("Aggiungi", () => editor(ui.section, {}), $("toolbar"));
  if (ui.section === "courses" && ui.snapshot.actor.ruolo === "Amministratore")
    ui.snapshot.state.courses = ui.snapshot.state.courses.filter((c) => !c.cestinato);
  const search = el("input", undefined, $("toolbar"));
  search.type = "search";
  search.placeholder = "Cerca in tutti i campi";
  search.setAttribute("aria-label", "Cerca");
  const draw = () => {
    $("view").replaceChildren();
    let rows = (ui.snapshot.state[ui.section] || []).filter((r) =>
      Object.entries(r)
        .map(([k, v]) => formatValue(ui.snapshot.state, k, v))
        .join(" ")
        .toLowerCase()
        .includes(search.value.toLowerCase()),
    );
    // Utenti e Corsi: filtri cliccabili per anno di improvvisazione, categoria e classe.
    if (ui.snapshot.actor.ruolo === "Amministratore" && ["users", "courses"].includes(ui.section))
      rows = applyClassFilters($("view"), ui.section, rows, draw);
    table(rows);
  };
  search.oninput = draw;
  if (ui.snapshot.actor.ruolo === "Amministratore" && ui.section === "users")
    button(
      "↓ Esporta CSV",
      () => {
        const rows = ui.snapshot.state.users.filter((r) =>
          Object.entries(r)
            .map(([k, v]) => formatValue(ui.snapshot.state, k, v))
            .join(" ")
            .toLowerCase()
            .includes(search.value.toLowerCase()),
        );
        const keys = ["nome", "email", "ruolo", "anno", "telefono", "taglia"];
        const cell = (v) =>
          '"' +
          String(v ?? "")
            .replace(/^[=+@-]/, "'$&")
            .replaceAll('"', '""') +
          '"';
        downloadText(
          "\uFEFF" +
            [
              keys
                .map((k) => labels[k] || k)
                .map(cell)
                .join(";"),
              ...rows.map((r) => keys.map((k) => cell(r[k])).join(";")),
            ].join("\r\n"),
          "artyou-utenti.csv",
          "text/csv;charset=utf-8",
        );
      },
      $("toolbar"),
    );
  draw();
}

export { renderContent };
