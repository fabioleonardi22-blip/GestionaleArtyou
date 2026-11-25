// Area socio: presentation uses only the server-authorized snapshot.
import { validDate } from "./dues.js";
import { membershipSummary } from "./memberships.js";
export const memberCategories = [
  ["all", "Tutti i corsi"],
  ["special", "Workshop e Festival"],
  ["1", "1° Anno"],
  ["2", "2° Anno"],
  ["3", "3° Anno"],
  ["post", "Post Triennio"],
];
export function memberCourseCategory(course) {
  const text = String(course.anno || "")
    .trim()
    .toLocaleLowerCase("it-IT");
  if (/post|oltre|dopo/.test(text)) return "post";
  const year = text.match(/(?:^|\b)([1-9]\d*)/)?.[1];
  return ["1", "2", "3"].includes(year) ? year : Number(year) >= 4 ? "post" : "special";
}
export function memberCatalog(state, { category = "all", query = "" } = {}) {
  const term = query.trim().toLocaleLowerCase("it-IT");
  return state.courses.filter(
    (c) =>
      c.stato === "Pubblicato" &&
      !c.cestinato &&
      (category === "all" || memberCourseCategory(c) === category) &&
      [c.nome, c.sede, c.docenteNome, c.docenteFonte, c.giorni]
        .join(" ")
        .toLocaleLowerCase("it-IT")
        .includes(term),
  );
}
export function memberEnrollments(state, actorId, { hideEnded = false, date } = {}) {
  return state.enrollments
    .filter((e) => e.utente === actorId)
    .map((enrollment) => ({ enrollment, course: state.courses.find((c) => c.id === enrollment.corso) }))
    .filter(({ course }) => !hideEnded || !validDate(course?.fine) || course.fine >= date);
}
export function memberAttendance(state, enrollment) {
  const rows = state.lessons
    .filter((l) => l.corso === enrollment.corso)
    .map((lesson) => ({
      lesson,
      mark: state.attendance.find((a) => a.lezione === lesson.id && a.iscrizione === enrollment.id),
    }))
    .sort((a, b) => String(b.lesson.data).localeCompare(String(a.lesson.data)));
  return rows;
}
export function memberAvailability(course) {
  const value = course.disponibilita;
  return value && Number.isInteger(value.rimanenti) && value.rimanenti >= 0
    ? { remaining: value.rimanenti, source: value.fonte }
    : null;
}
export function memberPaymentRows(state, actorId) {
  const enrollments = new Map(state.enrollments.filter((e) => e.utente === actorId).map((e) => [e.id, e]));
  const cards = new Map(state.memberships.filter((m) => m.utente === actorId).map((m) => [m.id, m]));
  const courseRows = state.payments
    .filter((p) => enrollments.has(p.iscrizione))
    .map((p) => ({
      ...p,
      kind: "Corso",
      title:
        state.courses.find((c) => c.id === enrollments.get(p.iscrizione).corso)?.nome ||
        "Corso da verificare",
    }));
  const cardRows = (state.membershipPayments || [])
    .filter((p) => cards.has(p.tessera))
    .map((p) => ({
      ...p,
      kind: "Tessera",
      title: state.campaigns.find((c) => c.id === cards.get(p.tessera).campagna)?.nome || "Tesseramento",
    }));
  return [...courseRows, ...cardRows].sort((a, b) =>
    String(b.data || "").localeCompare(String(a.data || "")),
  );
}
let memberCategory = "all",
  memberSearch = "",
  memberHideEnded = false;
export function renderMemberPage(snapshot, section, ctx) {
  if (snapshot.actor.ruolo !== "Membro") return false;
  const { view, toolbar, el, button, goTo, money, api, courseAction, editProfile, loadShowBookings } = ctx,
    state = snapshot.state,
    actor = snapshot.actor,
    date = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" }),
    me = state.users.find((u) => u.id === actor.id);
  const own = memberEnrollments(state, actor.id, { date }),
    cardValid = state.memberships.find(
      (m) => m.utente === actor.id && membershipSummary(state, m, date).valid,
    );
  const empty = (title, text, parent = view) => {
    const box = el("article", undefined, parent);
    box.className = "member-empty";
    el("h2", title, box);
    el("p", text, box);
    return box;
  };
  const badge = (text, parent, tone = "") => {
    const item = el("span", text, parent);
    item.className = "member-badge " + tone;
    return item;
  };
  const quick = (kind, label, parent) => {
    const b = button(label, () => goTo(kind), parent);
    b.className = "member-shortcut";
    b.dataset.topic = kind;
    return b;
  };
  const info = (parent, label, value) => {
    const box = el("div", undefined, parent);
    el("dt", label, box);
    el("dd", value == null || value === "" ? "Non disponibile" : String(value), box);
  };
  const courseInfo = (course, parent) => {
    const dl = el("dl", undefined, parent);
    dl.className = "member-info";
    for (const [label, value] of [
      ["Sede", course.sede],
      ["Docente", course.docenteNome || course.docenteFonte || "Da assegnare"],
      ["Giorni e orario", [course.giorni, course.orario].filter(Boolean).join(" · ")],
      ["Periodo", [course.inizio, course.fine].filter(Boolean).join(" → ")],
    ])
      info(dl, label, value);
  };
  const attendance = (enrollment, parent) => {
    const rows = memberAttendance(state, enrollment),
      details = el("details", undefined, parent);
    details.className = "member-attendance";
    el("summary", "Lezioni e presenze (" + rows.length + ")", details);
    if (!rows.length)
      el("p", "Nessuna lezione importata per questo corso. Le presenze mancanti non sono assenze.", details);
    for (const { lesson, mark } of rows) {
      const row = el("div", undefined, details);
      row.className = "member-attendance-row";
      el("span", lesson.data || "Data da verificare", row);
      badge(
        lesson.stato === "Annullata"
          ? "Annullata"
          : mark?.presente === true
            ? "Presente"
            : mark?.presente === false
              ? "Assente"
              : "Non compilata",
        row,
        mark?.presente === true ? "green" : "",
      );
    }
  };
  if (!["overview", "courses", "enrollments", "profile", "trials", "payments"].includes(section))
    return false;
  view.classList.add("member-page");
  if (snapshot.capabilities?.consultation) {
    const coverage = state.sourceCoverage;
    const note = el(
      "p",
      coverage?.updatedAt
        ? "Dati dell’ultimo import: " +
            new Date(coverage.updatedAt).toLocaleString("it-IT", { timeZone: "Europe/Rome" }) +
            "."
        : "Copia consultabile dei dati importati.",
      view,
    );
    note.className = "muted";
    if (coverage?.enrollmentsComplete === false)
      note.textContent +=
        " Iscrizioni e presenze possono essere incomplete: nessun saldo viene ricostruito senza verifica.";
  }
  if (section === "overview") {
    const hero = el("article", undefined, view);
    hero.className = "member-hero";
    hero.dataset.topic = "overview";
    badge("Area socio", hero);
    el("h2", "Benvenuto, " + (me?.nome || actor.nome), hero);
    el("p", "Accedi ai tuoi corsi, consulta la tessera e segui le attività di Artyou Roma.", hero);
    const stats = el("div", undefined, hero);
    stats.className = "member-summary";
    for (const [label, value] of [
      ["Le mie iscrizioni", own.length],
      ["Tessera", cardValid ? "Attiva" : "Nessuna tessera attiva"],
      ["Lezioni in programma", state.lessons.filter((l) => l.data >= date && l.stato !== "Annullata").length],
    ]) {
      const box = el("div", undefined, stats);
      el("strong", String(value), box);
      el("span", label, box);
    }
    const actions = el("div", undefined, view);
    actions.className = "member-shortcuts";
    for (const [kind, label] of [
      ["courses", "Elenco Corsi"],
      ["enrollments", "Le mie iscrizioni"],
      ["lessons", "Il mio calendario"],
      ["memberships", "Tesseramento"],
      ["payments", "I miei pagamenti"],
      ["profile", "Il mio profilo"],
    ])
      quick(kind, label, actions);
    const next = el("article", undefined, view);
    next.className = "member-panel";
    next.dataset.topic = "lessons";
    el("h2", "Prossime lezioni", next);
    const upcoming = state.lessons
      .filter((l) => l.data >= date && l.stato !== "Annullata")
      .sort((a, b) => a.data.localeCompare(b.data))
      .slice(0, 5);
    if (!upcoming.length)
      el(
        "p",
        own.length
          ? "Nessuna lezione futura importata."
          : "Non sei ancora iscritto a un corso nella copia del gestionale.",
        next,
      );
    for (const l of upcoming)
      el(
        "p",
        l.data + " · " + (state.courses.find((c) => c.id === l.corso)?.nome || "Corso da verificare"),
        next,
      );
    quick("lessons", "Apri il mio calendario", next);
    renderShowBookings(el("article", undefined, view), el, loadShowBookings);
    el("h2", "I nostri servizi", view);
    const services = el("div", undefined, view);
    services.className = "member-services";
    for (const [title, text, kind] of [
      ["Gestione Corsi", "Consulta il catalogo e i tuoi percorsi.", "courses"],
      ["Membri", "Controlla tessera e campagne associative.", "memberships"],
      ["Pagamenti", "Leggi lo storico e le scadenze verificate.", "payments"],
      ["Calendario", "Trova le lezioni dei tuoi corsi.", "lessons"],
      ["Documenti", "Consulta i tuoi documenti e il loro stato.", "documents"],
      ["Formazione", "Scopri lezioni di prova e guida alla piattaforma.", "trials"],
    ]) {
      const box = el("article", undefined, services);
      box.dataset.topic = kind;
      el("h3", title, box);
      el("p", text, box);
      quick(kind, "Apri " + title, box);
    }
    return true;
  }
  if (section === "courses") {
    if (!cardValid) {
      const note = el("div", undefined, view);
      note.className = "member-card-notice";
      el("p", "Alcuni corsi richiedono una tessera associativa attiva.", note);
      quick("memberships", "Consulta il tesseramento", note);
    }
    const filters = el("div", undefined, view);
    filters.className = "member-course-filters";
    filters.setAttribute("role", "group");
    filters.setAttribute("aria-label", "Anno di corso");
    const search = el("input", undefined, toolbar);
    search.type = "search";
    search.placeholder = "Cerca corso, docente o sede";
    search.value = memberSearch;
    search.setAttribute("aria-label", "Cerca corsi");
    const count = el("p", undefined, view);
    count.setAttribute("role", "status");
    const grid = el("div", undefined, view);
    grid.className = "member-course-grid";
    const draw = () => {
      grid.replaceChildren();
      for (const b of filters.querySelectorAll("button"))
        b.setAttribute("aria-pressed", String(b.dataset.category === memberCategory));
      const courses = memberCatalog(state, { category: memberCategory, query: memberSearch });
      count.textContent = courses.length + " corsi nel catalogo";
      if (!courses.length)
        empty("Nessun corso nel filtro", "Scegli un altro anno o modifica la ricerca.", grid);
      for (const c of courses) {
        const box = el("article", undefined, grid);
        box.className = "member-course";
        badge(memberCategories.find(([key]) => key === memberCourseCategory(c))?.[1] || "Corso", box);
        el("h2", c.nome, box);
        const available = memberAvailability(c);
        badge(
          available
            ? available.remaining +
                " posti disponibili · " +
                (available.source === "Export InfinityMundi" ? "ultimo export" : "archivio verificato")
            : "Disponibilità da verificare",
          box,
          available?.remaining > 0 ? "green" : "",
        );
        courseInfo(c, box);
        if (c.descrizione) el("p", c.descrizione, box);
        const prices = el("ul", undefined, box);
        prices.className = "member-prices";
        let priced = false;
        for (const [label, value] of [
          ["al mese", c.mensile],
          ["ciascuna delle 3 rate annuali", c.treRate],
          ["annuale in 1 rata", c.annuale],
        ])
          if (typeof value === "number" && Number.isFinite(value) && value > 0) {
            el("li", money(Math.round(value * 100)) + " " + label, prices);
            priced = true;
          }
        if (!priced) el("p", "Quote originali da verificare.", box);
        courseAction(c, box);
      }
    };
    for (const [key, label] of memberCategories) {
      const b = button(
        label,
        () => {
          memberCategory = key;
          draw();
        },
        filters,
      );
      b.dataset.category = key;
    }
    search.oninput = () => {
      memberSearch = search.value;
      draw();
    };
    draw();
    return true;
  }
  if (section === "enrollments") {
    const label = el("label", undefined, toolbar);
    label.className = "member-check";
    const check = el("input", undefined, label);
    check.type = "checkbox";
    check.checked = memberHideEnded;
    el("span", "Nascondi corsi terminati", label);
    const grid = el("div", undefined, view);
    grid.className = "member-enrollment-grid";
    const draw = () => {
      grid.replaceChildren();
      const rows = memberEnrollments(state, actor.id, { date, hideEnded: memberHideEnded });
      if (!rows.length) {
        const box = empty(
          own.length ? "Nessuna iscrizione nel filtro" : "Non hai ancora iscrizioni ai corsi",
          own.length
            ? "Disattiva il filtro per consultare lo storico."
            : "Le iscrizioni compaiono quando sono importate e associate al tuo account.",
          grid,
        );
        quick("courses", "Vai ai Corsi", box);
        return;
      }
      for (const { enrollment: e, course: c } of rows) {
        const box = el("article", undefined, grid);
        box.className = "member-enrollment";
        el("h2", c?.nome || "Corso originale da verificare", box);
        badge(
          e.sospesa ? "Sospesa" : validDate(c?.fine) && c.fine < date ? "Terminato" : "Iscrizione registrata",
          box,
          e.sospesa ? "" : "green",
        );
        if (c) courseInfo(c, box);
        el(
          "p",
          "Piano: " + (e.piano || "Da verificare") + " · Iscrizione: " + (e.inizio || "Data da verificare"),
          box,
        );
        const due = snapshot.dues?.find((d) => d.id === e.id);
        if (due?.available) {
          el("p", "Versato " + money(due.totalPaid) + " · Residuo " + money(due.remaining), box);
          if (due.next) el("p", "Prossima rata: " + due.next.data + " · " + money(due.next.remaining), box);
          if (due.source !== "Registrato")
            el("p", "Scadenze stimate: da confrontare con il piano originale.", box);
        } else el("p", due?.reason || "Saldo originale da verificare.", box);
        attendance(e, box);
        const actions = el("div", undefined, box);
        actions.className = "actions";
        quick("payments", "Storico pagamenti", actions);
        quick("lessons", "Mio calendario", actions);
      }
    };
    check.onchange = () => {
      memberHideEnded = check.checked;
      draw();
    };
    draw();
    return true;
  }
  if (section === "profile") {
    const grid = el("div", undefined, view);
    grid.className = "member-profile-grid";
    const personal = el("article", undefined, grid);
    personal.className = "member-panel";
    el("h2", "Informazioni personali", personal);
    const dl = el("dl", undefined, personal);
    dl.className = "member-info";
    for (const [label, value] of [
      ["Nome completo", me?.nome],
      ["Email", me?.email],
      ["Telefono", me?.telefono],
      ["Telefono secondario", me?.telefonoSecondario],
      ["Taglia maglietta", me?.taglia],
      ["Anno di corso", me?.anno || "Da assegnare"],
      ["Ruolo", actor.ruolo],
    ])
      info(dl, label, value);
    if (me) {
      const records = el("dl", undefined, personal);
      records.className = "member-info";
      for (const [label, key] of [
        ["Privacy firmata", "privacyFirmata"],
        ["Statuto firmato", "statutoFirmato"],
        ["Liberatoria foto", "liberatoriaFoto"],
      ])
        info(records, label, typeof me[key] === "boolean" ? (me[key] ? "Sì" : "No") : "Non importata");
    }
    if (!snapshot.capabilities?.consultation && me) editProfile(me, personal);
    const aside = el("article", undefined, grid);
    aside.className = "member-panel";
    el("h2", "Tesseramento", aside);
    el(
      "p",
      cardValid
        ? "Tessera attiva · " + (cardValid.numero || "Numero da verificare")
        : "Nessun tesseramento attivo.",
      aside,
    );
    quick("memberships", "Le mie tessere", aside);
    el("h2", "Azioni rapide", aside);
    for (const [kind, label] of [
      ["courses", "Elenco Corsi"],
      ["enrollments", "Le mie iscrizioni"],
      ["lessons", "Mio calendario"],
      ["documents", "I miei documenti"],
    ])
      quick(kind, label, aside);
    return true;
  }
  if (section === "payments") {
    el(
      "p",
      "Storico dei pagamenti personali presenti nella copia. I movimenti non ancora associati alla tua iscrizione non compaiono qui.",
      view,
    ).className = "notice";
    const rows = memberPaymentRows(state, actor.id),
      history = el("div", undefined, view);
    history.className = "member-payment-grid";
    if (!rows.length)
      empty(
        "Nessun pagamento personale importato",
        "Il dato può essere incompleto: verifica lo storico originale prima di considerare una quota non pagata.",
        history,
      );
    for (const p of rows) {
      const box = el("article", undefined, history);
      box.className = "member-panel";
      badge(p.kind, box);
      el("h2", p.title, box);
      const dl = el("dl", undefined, box);
      dl.className = "member-info";
      info(dl, "Data", p.data);
      info(
        dl,
        "Importo",
        typeof p.importo === "number" && Number.isFinite(p.importo)
          ? money(Math.round(p.importo * 100))
          : "Da verificare",
      );
      info(dl, "Metodo", p.metodo);
      if (/test|demo/i.test(p.metodo || "")) badge("Pagamento di prova", box);
      if (p.data > date) badge("Data futura", box);
    }
    el("h2", "Le mie ricevute", view);
    const receipts = (state.receipts || []).filter((r) => r.userId === actor.id)
      .slice().sort((a, b) => String(b.paymentDate || "").localeCompare(String(a.paymentDate || "")));
    const receiptList = el("div", undefined, view);
    receiptList.className = "member-payment-grid";
    if (!receipts.length) empty(
      "Nessuna ricevuta disponibile",
      "Le ricevute dei pagamenti registrati compariranno qui dopo la conferma.",
      receiptList,
    );
    for (const receipt of receipts) {
      const card = el("article", undefined, receiptList);
      card.className = "member-panel member-receipt";
      el("h3", receipt.courseName || "Pagamento", card);
      const dl = el("dl", undefined, card);
      dl.className = "member-info";
      info(dl, "Numero ricevuta", receipt.number);
      info(dl, "Data pagamento", receipt.paymentDate);
      info(dl, "Importo", money(receipt.amountCents));
      const statusLabel = receipt.emailStatus === "sent" ? "Email inviata" :
        receipt.emailStatus === "failed" ? "Invio email non riuscito" : "Email in attesa";
      const emailBadge = badge(statusLabel, card, receipt.emailStatus === "sent" ? "green" : "");
      const actions = el("div", undefined, card);
      actions.className = "actions";
      const download = button("Scarica PDF", async () => {
        const response = await fetch("/api/my-receipts/" + encodeURIComponent(receipt.id) + ".pdf");
        if (!response.ok) throw Error("Download ricevuta non riuscito");
        const blob = await response.blob();
        const url = URL.createObjectURL(blob);
        const link = el("a");
        link.href = url;
        link.download = receipt.number + ".pdf";
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }, actions);
      download.className = "comm-btn-secondary";
      if (!receipt.emailAvailable) {
        el("p", "Email non disponibile: aggiorna l’indirizzo nell’anagrafica per ricevere la ricevuta.", card);
      }
      if (receipt.emailStatus !== "sent" && receipt.emailAvailable && !snapshot.capabilities?.consultation) {
        const retry = button("Invia / riprova email", async () => {
          const result = await api("my-receipts/" + encodeURIComponent(receipt.id) + "/send", {});
          if (!result.ok) throw Error("Invio non completato: " + result.status);
          await api("state").then((latest) => {
            const current = latest.state.receipts?.find((r) => r.id === receipt.id);
            if (current) receipt.emailStatus = current.emailStatus;
          });
          emailBadge.textContent = "Email inviata";
          emailBadge.className = "member-badge green";
          retry.remove();
        }, actions);
        retry.className = "comm-btn-primary";
      }
    }
    el("h2", "Rate e saldi dei miei corsi", view);
    if (!own.length) el("p", "Nessuna iscrizione personale importata.", view);
    for (const { enrollment: e, course: c } of own) {
      const box = el("article", undefined, view);
      box.className = "member-panel";
      el("h3", c?.nome || "Corso da verificare", box);
      const due = snapshot.dues?.find((d) => d.id === e.id);
      if (!due?.available) {
        el("p", due?.reason || "Piano originale da verificare.", box);
        continue;
      }
      el("p", "Versato " + money(due.totalPaid) + " · Residuo " + money(due.remaining), box);
      if (due.source !== "Registrato")
        el("p", "Scadenze stimate, da confrontare con il piano originale.", box);
      for (const rate of due.rows || [])
        el(
          "p",
          rate.data +
            " · " +
            money(rate.amount ?? Math.round(Number(rate.importo || 0) * 100)) +
            " · Residuo " +
            money(rate.remaining ?? 0),
          box,
        );
    }
    return true;
  }
  if (section === "trials") {
    empty(
      "Lezioni di Prova",
      "Le lezioni di prova gratuite non richiedono tessera associativa. Il calendario delle prove non è incluso negli export importati: consulta le disponibilità sulla piattaforma originale.",
    );
    const link = el("a", "Consulta le lezioni di prova su InfinityMundi", view);
    link.href = "https://artyou.infinitymundi.it/trial-lessons";
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.className = "member-original-link";
    return true;
  }
  return false;
}

// Spettacoli ed eventi prenotati sul sito: dati letti dal sito tramite il gestionale.
export function showBookingWhen(booking) {
  const date = booking.startsAt ? new Date(booking.startsAt) : null;
  if (date && !Number.isNaN(date.getTime()))
    return new Intl.DateTimeFormat("it-IT", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "Europe/Rome",
    }).format(date);
  return booking.dateLabel || "Data da definire";
}
export function renderShowBookings(panel, el, load) {
  panel.className = "member-panel";
  panel.dataset.topic = "shows";
  el("h2", "Spettacoli prenotati", panel);
  const body = el("div", undefined, panel);
  const message = (text) => {
    body.replaceChildren();
    el("p", text, body);
  };
  if (typeof load !== "function") return message("Prenotazioni del sito non disponibili.");
  message("Caricamento delle prenotazioni…");
  Promise.resolve()
    .then(load)
    .then((result) => {
      if (!result?.available) return message(result?.reason || "Prenotazioni del sito non disponibili.");
      if (!result.bookings.length) return message("Nessuna prenotazione sul sito con la tua email.");
      body.replaceChildren();
      for (const b of result.bookings) {
        const item = el("div", undefined, body);
        item.className = "member-show";
        el("strong", b.event || "Evento", item);
        el("p", [showBookingWhen(b), b.venue].filter(Boolean).join(" · "), item);
        el(
          "p",
          [b.statusLabel, b.seats + (b.seats === 1 ? " posto" : " posti"), b.checkedIn ? "ingresso registrato" : ""]
            .filter(Boolean)
            .join(" · "),
          item,
        );
        if (b.checkinCode) el("p", "Codice ingresso: " + b.checkinCode, item);
      }
    })
    .catch(() => message("Prenotazioni del sito non disponibili in questo momento."));
}
