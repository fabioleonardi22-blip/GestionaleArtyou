// Viste generiche delle collezioni (renderContent).
import { renderMemberPage } from "../member-portal.js";
import { labels, formatValue } from "../fields.js";
import { ui } from "./state.js";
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
import { renderMirrorImport, renderMirrorReconciliation, renderSyncDashboard } from "./sync.js";

function renderContent() {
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
  if (ui.section === "sync") {
    renderSyncDashboard();
    return;
  }
  if (ui.section === "quality") {
    renderQuality().catch((e) => ($("status").textContent = e.message));
    return;
  }
  if (ui.section === "reconcile") {
    renderMirrorReconciliation();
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
    el("p", introductions[ui.snapshot.actor.ruolo], $("view"));
    const stats = el("div", undefined, $("view"));
    stats.className = "stats";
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
      el("span", label, card);
      el("strong", String(value), card);
    }
    const actions = el("div", undefined, $("view"));
    actions.className = "actions";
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
    el("h2", "Calendario delle lezioni", $("view"));
    const upcoming = ui.snapshot.state.lessons
      .filter((l) => l.data >= new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" }))
      .sort((a, b) => a.data.localeCompare(b.data))
      .slice(0, 5);
    if (!upcoming.length) el("p", "Nessuna lezione futura inserita.", $("view"));
    for (const lesson of upcoming)
      el("p", lesson.data + " · " + formatValue(ui.snapshot.state, "corso", lesson.corso), $("view"));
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
    renderMirrorImport();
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
    button("Prepara promemoria dei piani registrati", () => write("reminders", {}), $("view"));
    el(
      "p",
      "Le rate stimate non generano promemoria. Nessuna email viene inviata durante la preparazione delle bozze. Gli invii con esito incerto richiedono una verifica nel servizio email.",
      $("view"),
    );
    for (const row of ui.snapshot.state.outbox || []) {
      const card = el("article", undefined, $("view"));
      el("h3", (row.oggetto || row.tipo) + " · " + row.stato, card);
      el("p", "Destinatario: " + row.email, card);
      el("p", row.testo, card);
      for (const attempt of row.tentativi || [])
        el("p", attempt.data + " · " + attempt.stato + " · " + (attempt.nota || ""), card);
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
        );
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
    if (ui.snapshot.state.payments.length) {
      el("h2", "Storico pagamenti", $("view"));
      table(ui.snapshot.state.payments);
    } else el("p", "Nessun pagamento registrato.", $("view"));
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
        if (due.next && due.source === "Registrato" && due.next.remaining > 0) {
          el("p", "Prossima rata " + due.next.data + " · " + money(due.next.remaining), card);
          button(
            "Paga " + money(due.next.remaining),
            async () => {
              const r = await api("checkout", { iscrizione: e.id, revision: ui.snapshot.revision });
              location.assign(r.result.url);
            },
            card,
          );
        } else
          el(
            "p",
            due.remaining === 0
              ? "Piano completamente saldato."
              : "Il piano deve essere verificato prima del pagamento online.",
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
    const amount = el("input", undefined, form);
    amount.type = "number";
    amount.step = "0.01";
    amount.min = "0.01";
    amount.required = true;
    amount.setAttribute("aria-label", "Importo pagamento");
    amount.placeholder = "Importo €";
    const method = el("select", undefined, form);
    method.setAttribute("aria-label", "Metodo di pagamento");
    ["Contanti", "Bonifico"].forEach((m) => el("option", m, method));
    el("button", "Registra pagamento", form).type = "submit";
    form.onsubmit = (e) => {
      e.preventDefault();
      write("payment", { iscrizione: en.value, importo: Number(amount.value), metodo: method.value }).catch(
        (e) => ($("status").textContent = e.message),
      );
    };
    return;
  }
  if (ui.section === "attendance") {
    el(
      "p",
      "Per ogni allievo scegli Presente, Assente oppure Non compilata. “Non compilata” non viene conteggiata come assenza.",
      $("view"),
    ).className = "notice";
    for (const l of ui.snapshot.state.lessons.filter((l) => l.stato !== "Annullata")) {
      const card = el("article", undefined, $("view"));
      card.className = "attendance-card";
      el("h3", ref("courses", l.corso) + " · " + l.data, card);
      for (const e of ui.snapshot.state.enrollments.filter((e) => e.corso === l.corso && !e.sospesa)) {
        const row = el("div", undefined, card);
        row.className = "attendance-row";
        el("span", ref("users", e.utente), row);
        const select = el("select", undefined, row);
        select.setAttribute("aria-label", "Presenza di " + ref("users", e.utente) + " il " + l.data);
        for (const [value, label] of [
          ["", "Non compilata"],
          ["true", "Presente"],
          ["false", "Assente"],
        ]) {
          const option = el("option", label, select);
          option.value = value;
        }
        const mark = ui.snapshot.state.attendance.find((x) => x.lezione === l.id && x.iscrizione === e.id);
        select.value = mark === undefined ? "" : mark.presente ? "true" : "false";
        select.onchange = () =>
          write("attendance", {
            lezione: l.id,
            iscrizione: e.id,
            presente: select.value === "" ? null : select.value === "true",
          }).catch((err) => ($("status").textContent = err.message));
      }
    }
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
    table(
      (ui.snapshot.state[ui.section] || []).filter((r) =>
        Object.entries(r)
          .map(([k, v]) => formatValue(ui.snapshot.state, k, v))
          .join(" ")
          .toLowerCase()
          .includes(search.value.toLowerCase()),
      ),
    );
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
