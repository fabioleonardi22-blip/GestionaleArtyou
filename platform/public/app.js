import { renderMemberPage } from "./member-portal.js";
import { teacherSummary, paymentMonths, paymentCell } from "./teacher-view.js";
import { consultationMessage, consultationRequestAllowed } from "./consultation.js";
import { importedFinance, importedFinanceCSV } from "./imported-finance.js?v=20261008-import-review-v1";
import { offlineFinanceCSV } from "./offline-finance.js";
import { labels, options, relationKinds, referenceOptions, formatValue, calendarFile } from "./fields.js";
import { communicationRecipients } from "./actions.js";
import { guideSections } from "./guide.js";
import qrcode from "./vendor/qrcode.mjs";
import { membershipSummary } from "./memberships.js";
import { reportCSV } from "./reports.js";
import { qualityCSV } from "./quality.js";
const $ = (id) => document.getElementById(id);
let snapshot,
  section = location.hash.slice(1) || "overview",
  signup = false,
  emailDelivery = false,
  betaEnvironment = false;
const resetToken = new URLSearchParams(location.search).get("token");
function el(tag, text, parent) {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  if (parent) parent.append(e);
  return e;
}
function button(label, fn, parent) {
  const b = el("button", label, parent);
  const consultationSafe = [
    "Attiva accesso verificato",
    "Importa dati verificati",
    "Crea accesso studente test",
    "Rigenera accesso studente test",
    "Elimina accesso test",
  ];
  if (
    snapshot?.capabilities?.consultation &&
    !consultationSafe.includes(label) &&
    (/write\(|editor\(|financeReconciliationDialog\(/.test(String(fn)) ||
      /^(Nuovo|Nuova|Aggiungi|Crea |Iscriviti|Richiedi tessera|Paga |Registra |Salva |Sospendi|Invia |Riprova dopo|Ripristina |Simula )/.test(
        label,
      ))
  ) {
    b.disabled = true;
    b.title = consultationMessage;
  }
  b.type = "button";
  b.onclick = async () => {
    const disabled = b.disabled;
    b.disabled = true;
    try {
      await fn();
    } catch (e) {
      $("status").textContent = e.message;
    } finally {
      if (b.isConnected) b.disabled = disabled;
    }
  };
  return b;
}
async function api(path, body) {
  if (body && snapshot?.capabilities?.consultation && !consultationRequestAllowed("POST", "/api/" + path))
    throw Error(consultationMessage);
  let r;
  try {
    r = await fetch("/api/" + path, {
      method: body ? "POST" : "GET",
      headers: body ? { "Content-Type": "application/json" } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw Error("Connessione al gestionale non disponibile. Riprova tra poco.");
  }
  const raw = await r.text();
  let data;
  try {
    data = raw ? JSON.parse(raw) : {};
  } catch {
    data = {};
  }
  if (!r.ok)
    throw Error(
      data.error?.message ||
        data.error ||
        data.message ||
        (r.status >= 500
          ? "Servizio temporaneamente non disponibile. Riprova tra poco."
          : "Operazione non riuscita"),
    );
  return data;
}
async function load() {
  snapshot = await api("state");
  $("consultation-notice").hidden = Boolean(snapshot.demo) || snapshot.capabilities?.consultation === false;
  $("login").hidden = true;
  $("workspace").hidden = false;
  $("logout").hidden = false;
  $("identity").textContent = snapshot.actor.nome + " · " + snapshot.actor.ruolo;
  renderNav();
  if (snapshot.actor.ruolo === "Amministratore" && section === "overview") section = "users";
  render();
}
if ($("activation-form"))
  $("activation-form").onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const st = $("activation-status");
    st.textContent = "Verifica in corso…";
    try {
      await api("redeem-activation", { email: f.get("email"), code: f.get("code") });
      st.textContent = "Account attivato: ora puoi accedere con la tua password.";
      e.currentTarget.reset();
    } catch (err) {
      st.textContent = err.message || "Codice non valido o scaduto";
    }
  };
$("auth-form").onsubmit = async (e) => {
  e.preventDefault();
  const f = new FormData(e.currentTarget);
  try {
    if (resetToken) {
      await api("auth/reset-password", { token: resetToken, newPassword: f.get("password") });
      $("auth-status").textContent =
        "Password aggiornata. Riapri la pagina senza il link di recupero e accedi.";
      return;
    }
    await api(signup ? "auth/sign-up/email" : "auth/sign-in/email", {
      email: f.get("email"),
      password: f.get("password"),
      ...(signup ? { name: f.get("name") } : {}),
      callbackURL: location.origin,
    });
    if (signup) {
      if (betaEnvironment) {
        signup = false;
        $("name-label").hidden = true;
        $("auth-form").querySelector("button").textContent = "Accedi";
        $("register").textContent = "Crea accesso";
        await load();
        return;
      }
      $("auth-status").textContent = emailDelivery
        ? "Controlla l’email per verificare l’account."
        : "Account creato. Accesso in attesa di verifica: gli invii email sono sospesi. Contatta l’amministratore per completare l’attivazione.";
      signup = false;
      $("name-label").hidden = true;
      $("auth-form").querySelector("button").textContent = "Accedi";
      $("register").textContent = "Crea accesso";
      $("auth-form").elements.password.value = "";
    } else await load();
  } catch (err) {
    $("auth-status").textContent =
      err.message === "Invalid email or password"
        ? "Email o password non valide. Usa le credenziali create per questa piattaforma."
        : err.message;
  }
};
$("register").onclick = () => {
  signup = !signup;
  $("name-label").hidden = !signup;
  $("auth-form").querySelector("button").textContent = signup ? "Crea accesso" : "Accedi";
  $("register").textContent = signup ? "Torna al login" : "Crea accesso";
};
$("reset").onclick = async () => {
  if (!emailDelivery) {
    $("auth-status").textContent = "Recupero password sospeso: gli invii email sono disattivati.";
    return;
  }
  try {
    const email = $("auth-form").elements.email.value;
    await api("auth/request-password-reset", { email, redirectTo: location.origin + "/" });
    $("auth-status").textContent = "Se l’account esiste, riceverai le istruzioni.";
  } catch (e) {
    $("auth-status").textContent = e.message;
  }
};
api("access-settings")
  .then((settings) => {
    emailDelivery = settings.emailEnabled === true;
    betaEnvironment = settings.beta === true;
    $("consultation-notice").hidden = settings.consultation !== true;
    $("reset").disabled = !emailDelivery;
    $("register").disabled = false;
    if (betaEnvironment) {
      $("auth-notice").textContent =
        "Beta operativa: puoi creare un account e accedere subito. Email e pagamenti reali sono disattivati.";
      $("register").title = "Crea account Beta";
    } else if (!emailDelivery) {
      $("auth-notice").textContent =
        "Puoi creare il tuo account. Gli invii email sono sospesi: l’accesso resterà in attesa di verifica e il recupero password non è disponibile.";
      $("register").title = "Crea un account in attesa di verifica";
    }
  })
  .catch(() => {});
$("logout").onclick = async () => {
  await api("auth/sign-out", {});
  location.reload();
};
$("close").onclick = () => $("detail").close();
window.addEventListener("hashchange", () => {
  const next = location.hash.slice(1) || "overview";
  if (snapshot && names[next] && next !== section) {
    section = next;
    render();
  }
});
const names = {
  overview: "Panoramica",
  users: "Utenti",
  courses: "Corsi",
  memberships: "Tesserati",
  campaigns: "Campagne",
  enrollments: "Iscrizioni",
  lessons: "Calendario",
  attendance: "Presenze",
  payments: "Pagamenti",
  dues: "Scadenziario e saldi",
  documents: "Documenti",
  ledger: "Movimenti importati",
  reports: "Report operativi",
  teacherReports: "Report docenti importati",
  finance: "Finanza",
  communications: "Comunicazioni",
  operations: "Servizi e ripristino",
  beta: "Collaudo Beta",
  sync: "Sincronizzazione InfinityMundi",
  quality: "Controlli archivio",
  reconcile: "Da riconciliare",
  data: "Importazione e backup",
  cardCheck: "Verifica tessera",
  guide: "Tutorial",
  profile: "Il mio profilo",
  trials: "Lezioni di Prova",
};
function renderNav() {
  $("nav").replaceChildren();
  const role = snapshot.actor.ruolo,
    allowed =
      role === "Amministratore"
        ? Object.keys(names)
        : role === "Docente"
          ? [
              "overview",
              "courses",
              "enrollments",
              "lessons",
              "attendance",
              "payments",
              "reports",
              "dues",
              "documents",
              "cardCheck",
              "profile",
              "guide",
            ]
          : [
              "overview",
              "courses",
              "memberships",
              "enrollments",
              "lessons",
              "payments",
              "dues",
              "documents",
              "cardCheck",
              "profile",
              "trials",
              "guide",
            ];
  if (!allowed.includes(section)) section = "overview";
  const primary =
    role === "Docente"
      ? ["overview", "courses", "lessons", "attendance", "payments", "profile"]
      : role === "Membro"
        ? ["overview", "courses", "enrollments", "lessons", "memberships", "profile"]
        : allowed;
  for (const kind of allowed) {
    const memberNames = {
      overview: "Area socio",
      courses: "Elenco Corsi",
      enrollments: "Le mie iscrizioni",
      lessons: "Il mio calendario",
      memberships: "Tesseramento",
      payments: "I miei pagamenti",
    };
    const link = el("a", role === "Membro" ? memberNames[kind] || names[kind] : names[kind], $("nav"));
    link.href = "#" + kind;
    link.dataset.kind = kind;
    link.classList.toggle("role-primary-tab", role !== "Amministratore" && primary.includes(kind));
    link.classList.toggle("role-secondary-tab", role !== "Amministratore" && !primary.includes(kind));
    link.onclick = () => {
      section = kind;
      location.hash = kind;
      render();
    };
  }
  if (role !== "Amministratore") {
    const more = el("select", undefined, $("nav"));
    more.id = "role-more";
    more.setAttribute("aria-label", "Altre funzioni");
    const first = el("option", "Altre funzioni…", more);
    first.value = "";
    for (const kind of allowed.filter((k) => !primary.includes(k))) {
      const option = el("option", names[kind], more);
      option.value = kind;
    }
    more.value = primary.includes(section) ? "" : section;
    more.onchange = () => {
      if (more.value) {
        section = more.value;
        location.hash = section;
        render();
      }
    };
  }
}
const adminIcons = {
  users:
    "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M16 3a4 4 0 0 1 0 8M22 21v-2a4 4 0 0 0-3-3.87M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0",
  memberships: "M9 6V2h6v4M3 6h18v16H3zM7 11h3M7 16h3M14 11h4M14 16h4",
  campaigns: "M6 2h9l3 3v17H6zM14 2v4h4M9 11h6M9 15h6",
  courses: "m2 9 10-6 10 6-10 6zM5 11v7l7 4 7-4v-7M22 9v9",
  payments: "M3 4h18v16H3zM3 9h18",
  profile: "M20 21a8 8 0 0 0-16 0M12 13a4 4 0 1 0 0-8 4 4 0 0 0 0 8",
  finance: "m2 7 10-5 10 5zM5 10v9M10 10v9M15 10v9M20 10v9M2 22h20",
  communications: "M3 3h18v15H8l-5 4zM7 7h10M7 11h10",
  reports: "M3 3h18v18H3zM7 16v-5M12 16V7M17 16v-3",
  operations: "M3 6h18M3 12h18M3 18h18M8 3v6M16 9v6M10 15v6",
};
function adminIcon(kind, parent) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(svg.namespaceURI, "path");
  path.setAttribute("d", adminIcons[kind] || adminIcons.operations);
  svg.append(path);
  parent.append(svg);
}
function goTo(kind) {
  section = kind;
  location.hash = kind;
  render();
}
function betaEmptyImportCta(parent) {
  if (snapshot?.capabilities?.beta !== true || snapshot.state.users.length || snapshot.state.courses.length)
    return;
  const card = el("section", undefined, parent);
  card.className = "beta-empty-import";
  el("strong", "Beta pronta, archivio ancora vuoto", card);
  el(
    "span",
    "Carica il backup verificato per iniziare i test con utenti, corsi, lezioni e movimenti reali copiati nell’ambiente isolato.",
    card,
  );
  const go = button("Carica dati Beta", () => goTo("data"), card);
  go.className = "btn-primary";
}
function renderAdminShell() {
  const admin = snapshot.actor.ruolo === "Amministratore";
  document.body.classList.toggle("admin-screen", admin);
  if (!admin) $("admin-more")?.remove();
  let dashboard = $("admin-dashboard");
  if (!dashboard) {
    dashboard = el("div");
    dashboard.id = "admin-dashboard";
    $("workspace").before(dashboard);
  }
  dashboard.hidden = !admin || !["users", "overview"].includes(section);
  dashboard.replaceChildren();
  let links = $("header-links");
  if (!links) {
    links = el("div", undefined, document.querySelector("header"));
    links.id = "header-links";
  }
  links.replaceChildren();
  if (snapshot.actor.ruolo === "Membro") {
    button("Tutorial", () => goTo("guide"), links);
    button("Calendario", () => goTo("lessons"), links);
    const menu = el("details", undefined, links);
    menu.className = "member-header-menu";
    el("summary", "Corsi", menu);
    const menuItems = el("div", undefined, menu);
    menuItems.className = "school-menu-items";
    for (const [kind, label] of [
      ["trials", "Lezioni di Prova"],
      ["courses", "Elenco Corsi"],
      ["enrollments", "Miei Corsi"],
    ])
      button(label, () => goTo(kind), menuItems);
    const profile = button(
      snapshot.actor.nome
        .split(" ")
        .map((v) => v[0])
        .slice(0, 2)
        .join("")
        .toUpperCase(),
      () => goTo("profile"),
      links,
    );
    profile.className = "profile-avatar";
    profile.setAttribute("aria-label", "Il mio profilo");
  }
  if (snapshot.actor.ruolo === "Docente") {
    for (const [kind, label] of [
      ["guide", "Tutorial"],
      ["lessons", "Calendario"],
      ["courses", "Corsi"],
    ]) {
      const shortcut = button(label, () => goTo(kind), links);
      shortcut.dataset.topic = kind;
    }
    const profile = button(
      snapshot.actor.nome
        .split(" ")
        .map((v) => v[0])
        .slice(0, 2)
        .join("")
        .toUpperCase(),
      () => goTo("profile"),
      links,
    );
    profile.className = "profile-avatar";
    profile.dataset.topic = "profile";
    profile.setAttribute("aria-label", "Il mio profilo");
  }
  if (admin) {
    button("Tutorial", () => goTo("guide"), links);
    button("Amministrazione", () => goTo("users"), links);
    const profile = button(
      snapshot.actor.nome
        .split(" ")
        .map((v) => v[0])
        .slice(0, 2)
        .join("")
        .toUpperCase(),
      () => goTo("profile"),
      links,
    );
    profile.className = "profile-avatar";
    profile.setAttribute("aria-label", "Il mio profilo");
    el("h1", "Pannello Amministrazione", dashboard);
    const grid = el("div", undefined, dashboard);
    grid.className = "admin-tiles";
    const state = snapshot.state;
    for (const [kind, label, value, tone] of [
      ["users", "Utenti", state.users.length, "forest"],
      ["memberships", "Tesserati", state.memberships.length, "olive"],
      ["courses", "Corsi", state.courses.length, "red"],
      ["payments", "Pagamenti", state.payments.length, "orange"],
      ["finance", "Gestione Finanziaria", null, "forest"],
      ["communications", "Comunicazioni", null, "red"],
      ["reports", "Reportistica", null, "olive"],
      ["sync", "Sincronizzazione", null, "forest"],
      ["operations", "Avanzate", null, "orange"],
    ]) {
      const tile = button("", () => goTo(kind), grid);
      tile.className = "admin-tile " + tone + (value === null ? " feature-tile" : "");
      tile.setAttribute("aria-label", label + (value === null ? "" : ": " + value));
      adminIcon(kind, tile);
      const content = el("span", undefined, tile);
      if (value !== null) el("strong", String(value), content);
      el("span", label, content);
    }
    const primary = ["users", "memberships", "campaigns", "courses", "payments", "profile"];
    for (const a of $("nav").querySelectorAll("a")) {
      const kind = a.hash.slice(1);
      a.style.order = String(primary.includes(kind) ? primary.indexOf(kind) : 10);
      a.classList.toggle("secondary-tab", !primary.includes(kind));
      a.classList.toggle("primary-admin-tab", primary.includes(kind));
      let label = names[kind] || a.textContent;
      if (kind === "campaigns") label = "Campagne di Tesseramento";
      if (kind === "payments") label = "Pagamenti Corsi";
      if (primary.includes(kind)) {
        a.replaceChildren();
        adminIcon(kind, a);
        const span = el("span", label.replace("Tesseramento", "Tessera\u00admento"), a);
        span.className = "admin-nav-label";
        a.setAttribute("aria-label", label);
      } else a.textContent = label;
    }
    let more = $("admin-more");
    if (more) more.remove();
    more = el("select", undefined, $("nav"));
    more.id = "admin-more";
    more.setAttribute("aria-label", "Altre funzioni amministrative");
    el("option", "Altre funzioni…", more).value = "";
    for (const kind of Object.keys(names).filter((k) => !primary.includes(k))) {
      const o = el("option", names[kind], more);
      o.value = kind;
    }
    more.value = primary.includes(section) ? "" : section;
    more.onchange = () => {
      if (more.value) goTo(more.value);
    };
  }
}
function adminUsersTable(rows) {
  const wrap = el("div", undefined, $("view"));
  wrap.className = "table admin-user-table";
  const t = el("table", undefined, wrap);
  const head = el("thead", undefined, t),
    h = el("tr", undefined, head);
  for (const title of ["Nome", "Ruolo", "Anno di Corso", "Foto", "Azioni"]) el("th", title, h);
  const body = el("tbody", undefined, t);
  for (const row of rows) {
    const tr = el("tr", undefined, body),
      name = el("td", undefined, tr);
    el("span", row.nome || "Nome non disponibile", name);
    el("small", row.email || "Email non disponibile", name);
    const role = el("span", row.ruolo, el("td", undefined, tr));
    role.className =
      "role-badge " +
      (row.ruolo === "Amministratore" ? "admin" : row.ruolo === "Docente" ? "teacher" : "member");
    const year = el("span", row.anno || "N/A", el("td", undefined, tr));
    year.className = "year-badge";
    el("td", row.foto ? "Sì" : "—", tr);
    const actions = el("td", undefined, tr);
    actions.className = "user-actions";
    const view = button("◉", () => detail(row), actions);
    view.setAttribute("aria-label", "Dettaglio di " + row.nome);
    view.title = "Dettaglio";
    const edit = button("✎", () => editor("users", row), actions);
    edit.setAttribute("aria-label", "Modifica " + row.nome);
    edit.title = "Modifica";
    const docs = button("⌕", () => goTo("documents"), actions);
    docs.setAttribute("aria-label", "Apri gestione documenti");
    docs.title = "Documenti";
  }
  if (!rows.length) el("p", "Nessun utente trovato.", wrap);
}
function renderGuide() {
  const view = $("view");
  view.classList.add("tutorial-view");
  if (snapshot.demo) {
    const local = el("article", undefined, view);
    local.className = "tutorial-welcome";
    el("h2", "Versione offline · percorso completo", local);
    el(
      "p",
      "Allievo: scegli un corso, richiedi la tessera e usa i pagamenti simulati. Amministratore: registra gli incassi manuali, attiva le tessere e controlla Finanza. Docente: gestisci lezioni e presenze dei corsi assegnati. Da Importazione e backup scarica e riapri un backup completo anche su un altro computer. Nessuna carta, email o collegamento al database viene utilizzato.",
      local,
    );
  }
  const welcome = el("article", undefined, view);
  welcome.className = "tutorial-welcome";
  const heading = el("div", undefined, welcome);
  heading.className = "tutorial-heading";
  el("span", "i", heading).className = "tutorial-icon";
  el("h2", "Esplorazione della Piattaforma", heading);
  el("p", "Benvenuto su Artyou", welcome);
  const tips = el("ul", undefined, welcome);
  for (const text of [
    snapshot.demo
      ? "Questa preview contiene solo dati di esempio."
      : "Questa area riservata consulta i dati della scuola salvati nel database.",
    snapshot.demo
      ? "Puoi provare le funzioni senza email o addebiti reali."
      : "Le funzioni disponibili dipendono dal tuo ruolo.",
    snapshot.demo
      ? "Usa “Esplora come” per passare tra allievo, docente e amministratore."
      : "Usa il menu per aprire corsi, tessere, calendario e documenti.",
  ])
    el("li", text, tips);
  const features = el("details", undefined, view);
  features.className = "tutorial-section";
  features.open = true;
  const summary = el("summary", undefined, features);
  el("span", "⚙", summary).className = "tutorial-icon";
  el("span", "Funzionalità", summary);
  const grid = el("div", undefined, features);
  grid.className = "tutorial-grid";
  const icons = ["●", "▣", "€", "▦", "✉", "▤", "i"];
  for (const [i, g] of (snapshot.demo
    ? guideSections.map((g, i) => ({
        ...g,
        text:
          i === 0
            ? "Scegli Allievo, Docente o Amministratore dal selettore Esplora come. Non servono password o login. I dati sono fittizi, salvati nel browser. Scarica un backup completo prima di cambiare computer."
            : i === 1
              ? g.text.replace(
                  "Puoi pagarla online nell’ambiente Stripe test;",
                  "Puoi simularne il pagamento offline senza addebiti;",
                )
              : i === 5
                ? g.text.replace(
                    "Ogni utente carica i propri PDF o immagini;",
                    "I documenti sono esempi fittizi, con caricamento simulato;",
                  )
                : g.text,
      }))
    : guideSections
  ).entries()) {
    const card = el("article", undefined, grid);
    card.className = "tutorial-card";
    const top = el("div", undefined, card);
    top.className = "tutorial-heading";
    el("span", icons[i], top).className = "tutorial-icon";
    el("h3", g.title, top);
    const parts = g.text.match(/[^.!?]+[.!?]+|[^.!?]+$/g) || [g.text];
    el("p", parts[0].trim(), card);
    const list = el("ul", undefined, card);
    for (const text of parts.slice(1, 4)) el("li", text.trim(), list);
    button(
      "Leggi tutte le regole",
      () => {
        $("detail-title").textContent = "Tutorial · " + g.title;
        $("detail-body").replaceChildren();
        el("p", g.text, $("detail-body"));
        if (!snapshot.demo && (i === 0 || i === 4))
          el(
            "p",
            "Gli invii email sono attualmente sospesi. La creazione di nuovi account e il recupero password sono sospesi finché gli invii email restano disattivati.",
            $("detail-body"),
          ).className = "notice";
        $("detail").showModal();
      },
      card,
    ).className = "tutorial-read";
  }
  const usage = el("details", undefined, view);
  usage.className = "tutorial-section";
  usage.open = true;
  const usageSummary = el("summary", undefined, usage);
  el("span", "●", usageSummary).className = "tutorial-icon";
  el("span", "Usa la Piattaforma", usageSummary);
  const notice = el("div", undefined, usage);
  notice.className = "tutorial-payment-note";
  el("strong", "Accessi, email e pagamenti", notice);
  el(
    "p",
    snapshot.demo
      ? "Usa il selettore dei ruoli senza password. Tutte le operazioni restano locali, i pagamenti sono simulati e nessuna email viene inviata. Scarica un backup completo dalla sezione Importazione e backup."
      : "Accedi con la password creata per questa piattaforma. Le password di InfinityMundi non sono state importate. Gli invii email sono sospesi; la creazione di nuovi accessi e il recupero password sono temporaneamente disabilitati. I pagamenti online richiedono un servizio configurato: la preview li simula e non effettua addebiti.",
    notice,
  );
  const roleGrid = el("div", undefined, usage);
  roleGrid.className = "tutorial-grid tutorial-roles";
  const roles = [
    {
      title: "Allievo",
      subtitle: "Profilo, tessera e iscrizioni",
      steps: [
        [
          "Accesso e profilo",
          "Accedi con la tua email e consulta i dati personali; aggiorna telefono e taglia.",
        ],
        [
          "Tesseramento",
          "Consulta la tessera e le campagne disponibili. Richiedi il tesseramento quando la campagna è attiva.",
        ],
        [
          "Corsi e calendario",
          "Consulta corsi, iscrizioni, lezioni e pagamenti. Le nuove iscrizioni possono essere sospese se i dati importati sono incompleti.",
        ],
      ],
    },
    {
      title: "Docente",
      subtitle: "Corsi e allievi assegnati",
      steps: [
        [
          "Accesso",
          "Accedi con il tuo account docente; puoi vedere soltanto i dati previsti per il tuo ruolo.",
        ],
        [
          "Calendario e presenze",
          "Apri i corsi assegnati, crea le lezioni e registra le presenze degli iscritti.",
        ],
        [
          "Report e pagamenti",
          "Consulta i report dei tuoi corsi e registra i pagamenti consentiti. Le assenze esplicite sono distinte dalle presenze non compilate.",
        ],
      ],
    },
    {
      title: "Amministratore",
      subtitle: "Gestione della scuola",
      steps: [
        ["Pannelli di gestione", "Apri Utenti, Tesserati, Campagne di Tesseramento, Corsi e Pagamenti."],
        [
          "Archivio e controlli",
          "Usa Altre funzioni per consultare iscrizioni, documenti, movimenti, controlli archivio e backup.",
        ],
        [
          "Comunicazioni",
          "Seleziona i destinatari e prepara le bozze. Finché le email sono sospese, nessun invio reale viene eseguito.",
        ],
      ],
    },
  ];
  for (const role of roles) {
    const card = el("article", undefined, roleGrid);
    card.className = "tutorial-card tutorial-role";
    const top = el("div", undefined, card);
    top.className = "tutorial-heading";
    el("span", role.title.slice(0, 1), top).className = "tutorial-avatar";
    const title = el("div", undefined, top);
    el("h3", role.title, title);
    el("small", role.subtitle, title);
    const steps = el("ol", undefined, card);
    for (const [title, text] of role.steps) {
      const step = el("li", undefined, steps);
      el("h4", title, step);
      el("p", text, step);
    }
  }
}
function detail(row) {
  $("detail-title").textContent = "Dettaglio · " + names[section];
  $("detail-body").replaceChildren();
  const dl = el("dl", undefined, $("detail-body"));
  dl.className = "record-details";
  for (const [k, v] of Object.entries(row)) {
    el("dt", labels[k] || k, dl);
    el("dd", formatValue(snapshot.state, k, v), dl);
  }
  $("detail").showModal();
}
function ref(k, id) {
  return snapshot.state[k]?.find((r) => r.id === id)?.nome || id;
}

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
  adminCourseId = course.id;
  adminCourseFocus = focus;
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
          snapshot.state.enrollments.filter((e) => e.corso === course.id && !e.sospesa).length,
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
    snapshot.state.enrollments.filter((e) => e.corso === course.id).map((e) => e.utente),
  );
  const candidates = snapshot.state.users.filter((u) => u.ruolo === "Membro" && !enrolledIds.has(u.id));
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
    user = snapshot.state.users.find((u) => u.id === e.utente),
    payments = snapshot.state.payments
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
  const enrollments = snapshot.state.enrollments.filter((e) => e.corso === course.id && !e.sospesa),
    lessons = snapshot.state.lessons
      .filter((l) => l.corso === course.id && l.stato !== "Annullata")
      .sort((a, b) => a.data.localeCompare(b.data)),
    attendance = snapshot.state.attendance.filter(
      (a) => enrollments.some((e) => e.id === a.iscrizione) && lessons.some((l) => l.id === a.lezione),
    ),
    payments = snapshot.state.payments.filter((p) => enrollments.some((e) => e.id === p.iscrizione));
  const head = el("div", undefined, view);
  head.className = "ifm-course-head";
  button(
    "← Corsi",
    () => {
      adminCourseId = null;
      adminCourseFocus = "";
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
      const due = snapshot.dues?.find((r) => r.id === e.id);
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
  el("span", "Sola lettura · modifica su InfinityMundi", managementTitle).className = "mirror-data-note";
  const wrap = el("div", undefined, management);
  wrap.className = "ifm-scroll-table";
  const t = el("table", undefined, wrap);
  t.className = "ifm-payment-management";
  const hr = el("tr", undefined, el("thead", undefined, t));
  ["Iscritto", "Pagamento", "Importo", "Stato", "Azioni"].forEach((x) => el("th", x, hr));
  const body = el("tbody", undefined, t);
  for (const e of enrollments) {
    const due = snapshot.dues?.find((r) => r.id === e.id),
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
    if (!paid) {
      const euro = button("€", () => {}, act);
      euro.disabled = true;
      euro.title = "Sola consultazione: registra il pagamento su InfinityMundi";
      euro.setAttribute("aria-label", "Pagamento gestibile solo su InfinityMundi");
      euro.className = "ifm-euro-action disabled";
    } else {
      const euro = el("span", "€", act);
      euro.className = "ifm-euro-action disabled";
      euro.title = "Pagamento già registrato su InfinityMundi";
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
  const enrolled = snapshot.state.enrollments.filter((e) => e.corso === course.id && !e.sospesa).length;
  const lessons = snapshot.state.lessons.filter(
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
  if (snapshot.actor.ruolo === "Amministratore")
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

function paymentsTable(rows) {
  const view = $("view"),
    tools = el("div", undefined, view);
  tools.className = "payment-search-toolbar";
  const search = el("input", undefined, tools);
  search.type = "search";
  search.placeholder = "Cerca allievo, corso o metodo";
  search.setAttribute("aria-label", "Cerca nello storico pagamenti");
  const count = el("p", undefined, tools);
  count.setAttribute("role", "status");
  const list = el("div", undefined, view);
  const info = (row) => {
    const enrollment = snapshot.state.enrollments.find((e) => e.id === row.iscrizione),
      user = row.utente || enrollment?.utente,
      course = row.corso || enrollment?.corso;
    return {
      name: user ? ref("users", user) : row.nomeUtente || "Da verificare",
      course: course ? ref("courses", course) : row.note || row.nome || "Da verificare",
    };
  };
  const draw = () => {
    list.replaceChildren();
    const query = search.value.trim().toLocaleLowerCase("it");
    const filtered = rows.filter((row) => {
      const x = info(row);
      return [x.name, x.course, row.metodo, row.data, row.fonte]
        .join(" ")
        .toLocaleLowerCase("it")
        .includes(query);
    });
    count.textContent = filtered.length + " pagamenti";
    const wrap = el("div", undefined, list);
    wrap.className = "table payment-history-wrap";
    const t = el("table", undefined, wrap);
    t.className = "payment-history-table";
    const head = el("tr", undefined, el("thead", undefined, t));
    const titles = ["Data pagamento", "Allievo", "Corso / causale", "Metodo", "Importo", "Origine", "Azioni"];
    for (const title of titles) el("th", title, head);
    const body = el("tbody", undefined, t);
    for (const row of filtered) {
      const x = info(row),
        tr = el("tr", undefined, body);
      const rawDate = String(row.data || "");
      const date = /^\d{4}-\d{2}-\d{2}$/.test(rawDate)
        ? rawDate.split("-").reverse().join("/")
        : rawDate || "—";
      const amount = Number(row.importo);
      const values = [
        date,
        x.name,
        x.course,
        row.metodo || "—",
        Number.isFinite(amount)
          ? new Intl.NumberFormat("it-IT", { style: "currency", currency: "EUR" }).format(amount)
          : "Da verificare",
        row.fonte || row.origin || "Gestionale",
      ];
      for (const [i, value] of values.entries()) {
        const td = el("td", value, tr);
        td.dataset.label = titles[i];
        if (i === 4) td.className = "payment-history-amount";
        if (i === 3) td.className = "payment-history-method";
      }
      const actions = el("td", undefined, tr);
      actions.dataset.label = "Azioni";
      button("Vedi dettaglio", () => detail(row), actions);
    }
    if (!filtered.length) el("p", "Nessun pagamento trovato.", list);
  };
  button("Cerca", draw, tools);
  button(
    "Azzera",
    () => {
      search.value = "";
      draw();
    },
    tools,
  );
  search.oninput = draw;
  search.onkeydown = (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      draw();
    }
  };
  draw();
}
function table(rows) {
  if (section === "payments") {
    paymentsTable(rows);
    return;
  }
  if (section === "users" && snapshot.actor.ruolo === "Amministratore") {
    adminUsersTable(rows);
    return;
  }
  if (section === "courses" && snapshot.actor.ruolo === "Amministratore") {
    adminCoursesTable(rows);
    return;
  }
  const wrap = el("div", undefined, $("view"));
  wrap.className = "table";
  const t = el("table", undefined, wrap);
  const keys = [...new Set(rows.flatMap((r) => Object.keys(r)))]
    .filter((k) => !["id", "sourceExports", "snapshot"].includes(k))
    .slice(0, 8);
  const h = el("tr", undefined, t);
  keys.forEach((k) => el("th", labels[k] || k, h));
  el("th", "Azioni", h);
  for (const r of rows) {
    const tr = el("tr", undefined, t);
    for (const k of keys) el("td", formatValue(snapshot.state, k, r[k]), tr);
    const actions = el("td", undefined, tr);
    button("Dettaglio", () => detail(r), actions);
    if (
      editable[section] &&
      (snapshot.actor.ruolo === "Amministratore" ||
        (section === "lessons" && snapshot.actor.ruolo === "Docente"))
    )
      button("Modifica", () => editor(section, r), actions);
  }
  if (!rows.length) el("p", "Nessun dato disponibile.", wrap);
}
async function write(path, body) {
  await api(path, { ...body, revision: snapshot.revision });
  await load();
  $("status").textContent = snapshot.demo
    ? "Simulazione salvata solo in questa preview. Nessun invio o addebito reale."
    : "Salvato nel database.";
}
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
  const current = (snapshot.state.enrollments || []).filter(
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
      const r = await api("mirror-roster", { courseId: course.id, names, revision: snapshot.revision });
      dialog.close();
      $("status").textContent =
        "Aggiunti " +
        r.result.linked +
        " iscritti al mirror" +
        (r.result.duplicates.length ? " · " + r.result.duplicates.length + " già presenti" : "") +
        ".";
      await load();
      section = "reconcile";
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
  const ambiguous = (snapshot.state.ledger || [])
    .filter((r) => r.origin === "InfinityMundi" && !/tesseramento/i.test(String(r.tipo || "")) && !r.corso)
    .map((r) => ({
      row: r,
      candidates: (snapshot.state.courses || []).filter((c) => normText(c.nome) === normText(r.nome)),
    }))
    .filter((x) => x.candidates.length > 1);
  const stats = el("div", undefined, view);
  stats.className = "reconcile-stats";
  const incomplete = (snapshot.state.courses || [])
    .map((c) => ({
      course: c,
      actual: (snapshot.state.enrollments || []).filter((e) => e.corso === c.id && !e.sospesa).length,
      expected: Number.isInteger(c.postiOccupatiFonte) ? c.postiOccupatiFonte : null,
    }))
    .filter((x) => x.expected !== null && x.actual !== x.expected);
  for (const [label, value] of [
    ["Movimenti ambigui", ambiguous.length],
    ["Classi non allineate", incomplete.length],
    ["Decisioni registrate", (snapshot.state.mirrorDecisions || []).length],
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
        const actual = (snapshot.state.enrollments || []).filter(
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
          revision: snapshot.revision,
        });
        $("status").textContent = "Associazione salvata nel mirror.";
        await load();
        section = "reconcile";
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
  const state = snapshot.state,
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
        await api("mirror-reconcile", { ledgerId: m.id, courseId: course.id, revision: snapshot.revision });
        dialog.close();
        $("status").textContent = "Movimento assegnato alla classe.";
        await load();
        section = "sync";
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
    state = snapshot.state,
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
    "InfinityMundi resta la fonte ufficiale. Artyou conserva la copia, le riconciliazioni e lo storico delle differenze.",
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
    return { users, usersFilename: usersInput.files[0]?.name, courses, finance };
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
      const r = await api("mirror-import", { ...prepared, preview: false, revision: snapshot.revision });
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
  $("view").dataset.section = section;
  document.body.dataset.role = snapshot.actor.ruolo;
  $("title").hidden = false;
  renderAdminShell();
  $("title").textContent =
    section === "guide"
      ? "Tutorial della piattaforma"
      : snapshot.actor.ruolo === "Amministratore"
        ? "Gestione " + names[section]
        : names[section];
  $("view").replaceChildren();
  $("toolbar").replaceChildren();
  for (const a of $("nav").querySelectorAll("a"))
    a.setAttribute("aria-current", a.hash === "#" + section ? "page" : "false");
  if (snapshot.actor.ruolo === "Membro") {
    document.body.classList.add("member-screen");
    document.body.dataset.memberTopic = section;
    const titles = {
      overview: "Area socio",
      courses: "Elenco Corsi",
      enrollments: "Le Mie Iscrizioni",
      profile: "Profilo Utente",
      lessons: "Il Mio Calendario",
      memberships: "Tesseramento",
      payments: "I miei pagamenti",
    };
    $("title").textContent = titles[section] || names[section];
    if (
      renderMemberPage(snapshot, section, {
        view: $("view"),
        toolbar: $("toolbar"),
        el,
        button,
        goTo,
        money,
        courseAction: memberCourseAction,
        editProfile: (me, parent) => detailProfile(me, parent),
      })
    )
      return;
  } else document.body.classList.remove("member-screen");
  if (section === "beta") {
    renderBetaLab();
    return;
  }
  if (section === "sync") {
    renderSyncDashboard();
    return;
  }
  if (section === "quality") {
    renderQuality().catch((e) => ($("status").textContent = e.message));
    return;
  }
  if (section === "reconcile") {
    renderMirrorReconciliation();
    return;
  }
  if (section === "reports") {
    renderReports();
    return;
  }
  if (section === "cardCheck") {
    renderCardCheck();
    return;
  }
  if (section === "memberships") {
    renderMemberships();
    return;
  }
  if (section === "operations") {
    renderOperations().catch((e) => ($("status").textContent = e.message));
    return;
  }
  if (section === "overview") {
    betaEmptyImportCta($("view"));
    const introductions = {
      Amministratore: "Gestisci anagrafiche, corsi, campagne e comunicazioni della scuola.",
      Docente: "Consulta i tuoi corsi, registra le presenze e aggiorna i pagamenti degli allievi.",
      Membro: "Consulta le tue iscrizioni, la tessera, il calendario e i pagamenti.",
    };
    el("p", introductions[snapshot.actor.ruolo], $("view"));
    const stats = el("div", undefined, $("view"));
    stats.className = "stats";
    for (const [label, value] of [
      ["Corsi visibili", snapshot.state.courses.length],
      ["Iscrizioni", snapshot.state.enrollments.length],
      [
        snapshot.actor.ruolo === "Docente" ? "Incassi importati dei tuoi corsi" : "Pagamenti registrati",
        snapshot.state.payments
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
    for (const kind of snapshot.actor.ruolo === "Amministratore"
      ? ["courses", "users", "communications"]
      : snapshot.actor.ruolo === "Docente"
        ? ["attendance", "lessons", "payments"]
        : ["enrollments", "memberships", "payments"])
      button(
        names[kind],
        () => {
          section = kind;
          render();
        },
        actions,
      );
    el("h2", "Calendario delle lezioni", $("view"));
    const upcoming = snapshot.state.lessons
      .filter((l) => l.data >= new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" }))
      .sort((a, b) => a.data.localeCompare(b.data))
      .slice(0, 5);
    if (!upcoming.length) el("p", "Nessuna lezione futura inserita.", $("view"));
    for (const lesson of upcoming)
      el("p", lesson.data + " · " + formatValue(snapshot.state, "corso", lesson.corso), $("view"));
    if (snapshot.demo)
      el(
        "p",
        "Prova: registra una presenza come docente, poi passa al ruolo allievo. Puoi ripristinare i dati fittizi in qualsiasi momento.",
        $("view"),
      );
    return;
  }
  if (section === "data") {
    if (snapshot.demo) {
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
        download(snapshot.state);
        backedUp = true;
        apply.disabled = !pending;
      },
      $("view"),
    );
    const apply = button(
      "Importa dati verificati",
      async () => {
        if (!pending) return;
        if (snapshot.capabilities?.beta === true && !backedUp) {
          download(snapshot.state);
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
        apply.disabled = snapshot.capabilities?.beta === true ? false : !backedUp;
      } catch (e) {
        report.textContent = e.message;
      }
    };
    return;
  }
  if (section === "profile") {
    const me = snapshot.state.users.find((u) => u.id === snapshot.actor.id);
    if (!me) return;
    detailProfile(me);
    return;
  }
  if (section === "dues") {
    renderDues();
    return;
  }
  if (section === "documents") {
    renderDocuments();
    return;
  }
  if (section === "lessons") {
    renderCalendar();
    return;
  }
  if (section === "guide") {
    renderGuide();
    return;
  }
  if (section === "ledger" && snapshot.actor.ruolo === "Amministratore" && !snapshot.demo) {
    renderImportedFinance(true);
    return;
  }
  if (section === "finance") {
    if (snapshot.demo) {
      renderOfflineFinance().catch((e) => ($("status").textContent = e.message));
      return;
    }
    renderImportedFinance();
    return;
  }
  if (section === "communications") {
    renderComposer();
    button("Prepara promemoria dei piani registrati", () => write("reminders", {}), $("view"));
    el(
      "p",
      "Le rate stimate non generano promemoria. Nessuna email viene inviata durante la preparazione delle bozze. Gli invii con esito incerto richiedono una verifica nel servizio email.",
      $("view"),
    );
    for (const row of snapshot.state.outbox || []) {
      const card = el("article", undefined, $("view"));
      el("h3", (row.oggetto || row.tipo) + " · " + row.stato, card);
      el("p", "Destinatario: " + row.email, card);
      el("p", row.testo, card);
      for (const attempt of row.tentativi || [])
        el("p", attempt.data + " · " + attempt.stato + " · " + (attempt.nota || ""), card);
      if (["Bozza", "Errore configurazione"].includes(row.stato))
        button(
          snapshot.demo
            ? "Simula invio · nessuna email"
            : row.stato === "Bozza"
              ? "Invia questa bozza"
              : "Riprova dopo la configurazione",
          async () => {
            await write("send-draft", { id: row.id });
            const latest = snapshot.state.outbox.find((r) => r.id === row.id);
            $("status").textContent = latest?.stato || "Stato aggiornato";
          },
          card,
        );
    }
    return;
  }
  if (section === "courses" && snapshot.actor.ruolo === "Amministratore" && adminCourseId) {
    const course = snapshot.state.courses.find((c) => c.id === adminCourseId);
    if (course) {
      renderAdminCoursePage(course);
      return;
    }
    adminCourseId = null;
  }
  if (section === "courses" && snapshot.actor.ruolo === "Docente") {
    renderTeacherCourses();
    return;
  }
  if (section === "courses" && snapshot.actor.ruolo === "Membro") {
    if (!snapshot.capabilities.newEnrollments)
      el(
        "p",
        "Nuove iscrizioni sospese fino alla riconciliazione delle iscrizioni importate.",
        $("view"),
      ).className = "notice";
    const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
    for (const c of snapshot.state.courses) {
      const card = el("article", undefined, $("view"));
      card.className = "student-course-card";
      el("h3", c.nome, card);
      el("p", [c.sede, c.giorni, c.orario].filter(Boolean).join(" · "), card);
      const existing = snapshot.state.enrollments.some((e) => e.corso === c.id);
      const start = today < c.inizio ? c.inizio : today;
      const hasCard =
        !c.tessera ||
        snapshot.state.memberships.some(
          (m) =>
            m.stato === "Attiva" &&
            snapshot.state.campaigns.some(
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
      join.disabled = existing || !snapshot.capabilities.newEnrollments || !select.options.length || !hasCard;
    }
    return;
  }
  if (section === "payments" && snapshot.demo && snapshot.actor.ruolo === "Membro") {
    renderOfflinePayments();
    return;
  }
  if (section === "payments") {
    if (snapshot.state.payments.length) {
      el("h2", "Storico pagamenti", $("view"));
      table(snapshot.state.payments);
    } else el("p", "Nessun pagamento registrato.", $("view"));
    if (snapshot.actor.ruolo === "Membro") {
      el("h2", "Rate da pagare", $("view"));
      for (const e of snapshot.state.enrollments) {
        const due = snapshot.dues.find((r) => r.id === e.id),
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
              const r = await api("checkout", { iscrizione: e.id, revision: snapshot.revision });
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
    if (!snapshot.state.enrollments.length) {
      el("p", "Nessuna iscrizione disponibile per registrare un pagamento.", $("view"));
      return;
    }
    const form = el("form", undefined, $("view"));
    form.className = "payment-entry-form";
    const en = el("select", undefined, form);
    en.setAttribute("aria-label", "Iscrizione da saldare");
    for (const e of snapshot.state.enrollments) {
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
  if (section === "attendance") {
    el(
      "p",
      "Per ogni allievo scegli Presente, Assente oppure Non compilata. “Non compilata” non viene conteggiata come assenza.",
      $("view"),
    ).className = "notice";
    for (const l of snapshot.state.lessons.filter((l) => l.stato !== "Annullata")) {
      const card = el("article", undefined, $("view"));
      card.className = "attendance-card";
      el("h3", ref("courses", l.corso) + " · " + l.data, card);
      for (const e of snapshot.state.enrollments.filter((e) => e.corso === l.corso && !e.sospesa)) {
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
        const mark = snapshot.state.attendance.find((x) => x.lezione === l.id && x.iscrizione === e.id);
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
    editable[section] &&
    (snapshot.actor.ruolo === "Amministratore" ||
      (section === "lessons" && snapshot.actor.ruolo === "Docente"))
  )
    button("Aggiungi", () => editor(section, {}), $("toolbar"));
  if (section === "courses" && snapshot.actor.ruolo === "Amministratore")
    snapshot.state.courses = snapshot.state.courses.filter((c) => !c.cestinato);
  const search = el("input", undefined, $("toolbar"));
  search.type = "search";
  search.placeholder = "Cerca in tutti i campi";
  search.setAttribute("aria-label", "Cerca");
  const draw = () => {
    $("view").replaceChildren();
    table(
      (snapshot.state[section] || []).filter((r) =>
        Object.entries(r)
          .map(([k, v]) => formatValue(snapshot.state, k, v))
          .join(" ")
          .toLowerCase()
          .includes(search.value.toLowerCase()),
      ),
    );
  };
  search.oninput = draw;
  if (snapshot.actor.ruolo === "Amministratore" && section === "users")
    button(
      "↓ Esporta CSV",
      () => {
        const rows = snapshot.state.users.filter((r) =>
          Object.entries(r)
            .map(([k, v]) => formatValue(snapshot.state, k, v))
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
function memberCourseAction(course, parent) {
  if (snapshot.capabilities?.consultation) {
    const note = el(
      "p",
      snapshot.state.enrollments.some((e) => e.corso === course.id && e.utente === snapshot.actor.id)
        ? "Già iscritto · consulta le tue iscrizioni"
        : "Iscrizioni gestite su InfinityMundi · copia in sola consultazione",
      parent,
    );
    note.className = "course-status";
    return;
  }
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" }),
    existing = snapshot.state.enrollments.some(
      (e) => e.corso === course.id && e.utente === snapshot.actor.id,
    ),
    start = today < course.inizio ? course.inizio : today,
    hasCard =
      !course.tessera ||
      snapshot.state.memberships.some(
        (m) =>
          m.stato === "Attiva" &&
          snapshot.state.campaigns.some(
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
    existing || !hasCard || full || closed || !select.options.length || !snapshot.capabilities.newEnrollments;
}
const editable = {
  users: ["nome", "email", "ruolo", "anno", "telefono", "taglia"],
  courses: [
    "nome",
    "sede",
    "anno",
    "posti",
    "tessera",
    "descrizione",
    "inizio",
    "fine",
    "orario",
    "mensile",
    "treRate",
    "annuale",
    "giorni",
    "stato",
    "docente",
  ],
  campaigns: ["nome", "descrizione", "importo", "valuta", "inizio", "fine", "stato"],
  memberships: ["utente", "campagna", "numero", "stato"],
  enrollments: ["utente", "corso", "piano", "inizio", "sospesa"],
  lessons: ["corso", "data"],
};
function editor(kind, row) {
  $("detail-body").replaceChildren();
  $("detail-title").textContent = (row.id ? "Modifica" : "Aggiungi") + " · " + names[kind];
  const form = el("form", undefined, $("detail-body"));
  const values = {};
  const error = el("p");
  error.setAttribute("role", "alert");
  for (const key of editable[kind]) {
    const label = el("label", labels[key] || key, form);
    let opts = options[key];
    if (key === "stato")
      opts =
        kind === "courses"
          ? ["Bozza", "Pubblicato", "Chiuso"]
          : kind === "campaigns"
            ? ["Bozza", "Pubblicata", "Chiusa"]
            : ["In attesa", "Attiva", "Sospesa"];
    const related = relationKinds[key] ? referenceOptions(snapshot.state, key) : null;
    const input = el(
      opts || related ? "select" : key === "descrizione" ? "textarea" : "input",
      undefined,
      label,
    );
    if (opts || related) {
      const entries = related || opts.map((value) => ({ value, label: value || "Non specificato" }));
      if (related) {
        const empty = el("option", key === "docente" ? "Da assegnare" : "Seleziona…", input);
        empty.value = "";
      }
      for (const entry of entries) {
        const o = el("option", entry.label, input);
        o.value = entry.value;
      }
    } else {
      input.type = ["tessera", "sospesa"].includes(key)
        ? "checkbox"
        : ["posti", "mensile", "treRate", "annuale", "importo"].includes(key)
          ? "number"
          : ["inizio", "fine", "data"].includes(key)
            ? "date"
            : key === "orario"
              ? "time"
              : key === "email"
                ? "email"
                : key === "telefono"
                  ? "tel"
                  : "text";
      if (input.type === "number") {
        input.min = "0";
        input.step = key === "posti" ? "1" : "0.01";
      }
    }
    input.value = row[key] ?? (key === "ruolo" ? "Membro" : key === "valuta" ? "EUR" : "");
    if (input.type === "checkbox") input.checked = Boolean(row[key]);
    input.required = ![
      "docente",
      "anno",
      "telefono",
      "taglia",
      "descrizione",
      "tessera",
      "sospesa",
      "mensile",
      "treRate",
      "annuale",
      "orario",
      "giorni",
    ].includes(key);
    values[key] = input;
  }
  form.append(error);
  const save = el("button", "Salva", form);
  save.type = "submit";
  form.onsubmit = async (e) => {
    e.preventDefault();
    save.disabled = true;
    const record = { ...row };
    for (const [key, input] of Object.entries(values))
      record[key] =
        input.type === "checkbox"
          ? input.checked
          : input.type === "number"
            ? input.value === ""
              ? null
              : Number(input.value)
            : input.value;
    try {
      await write("records/" + kind, { record });
      $("detail").close();
    } catch (e) {
      error.textContent = e.message;
    } finally {
      save.disabled = false;
    }
  };
  $("detail").showModal();
}
function detailProfile(me, parent = $("view")) {
  const admin = snapshot?.actor?.ruolo === "Amministratore" && parent === $("view");
  const teacher = snapshot?.actor?.ruolo === "Docente" && parent === $("view");
  if (admin || teacher) {
    parent.classList.add("admin-profile-page");
    const shell = el("section", undefined, parent);
    shell.className = "admin-profile-shell";
    const hero = el("div", undefined, shell);
    hero.className = "admin-profile-hero";
    const avatar = el(
      "div",
      (me.nome || "A")
        .split(" ")
        .map((v) => v[0])
        .filter(Boolean)
        .slice(0, 2)
        .join("")
        .toUpperCase(),
      hero,
    );
    avatar.className = "admin-profile-avatar";
    const identity = el("div", undefined, hero);
    identity.className = "admin-profile-identity";
    el("span", teacher ? "Profilo docente" : "Profilo amministratore", identity).className =
      "admin-profile-eyebrow";
    el("h2", me.nome || "Amministratore", identity);
    el("p", me.email || "Email non disponibile", identity);
    const badge = el("span", me.ruolo || "Amministratore", hero);
    badge.className = "admin-profile-role";
    const card = el("article", undefined, shell);
    card.className = "admin-profile-card";
    const head = el("div", undefined, card);
    head.className = "admin-profile-card-head";
    el("h3", "Dati personali", head);
    el(
      "p",
      snapshot.capabilities?.consultation
        ? "Dati importati dalla scuola · modifiche sospese in modalità consultazione."
        : "Aggiorna le informazioni di contatto e la taglia associata al profilo.",
      head,
    );
    const form = el("form", undefined, card);
    form.className = "admin-profile-form";
    const phoneLabel = el("label", undefined, form);
    el("span", "Telefono", phoneLabel);
    const phone = el("input", undefined, phoneLabel);
    phone.type = "tel";
    phone.value = me.telefono || "";
    phone.placeholder = "Numero di telefono";
    const sizeLabel = el("label", undefined, form);
    el("span", "Taglia maglietta", sizeLabel);
    const size = el("select", undefined, sizeLabel);
    for (const v of options.taglia) {
      const o = el("option", v || "Non specificata", size);
      o.value = v;
    }
    size.value = me.taglia || "";
    const meta = el("div", undefined, form);
    meta.className = "admin-profile-meta";
    el("span", "Ruolo", meta);
    el("strong", me.ruolo || "Amministratore", meta);
    const actions = el("div", undefined, form);
    actions.className = "admin-profile-actions";
    const save = el("button", "Salva modifiche", actions);
    save.type = "submit";
    save.className = "admin-profile-save";
    form.onsubmit = (e) => {
      e.preventDefault();
      write("profile", { telefono: phone.value, taglia: size.value }).catch(
        (e) => ($("status").textContent = e.message),
      );
    };
    return;
  }
  el("p", me.nome + " · " + me.email, parent);
  const form = el("form", undefined, parent);
  const phoneLabel = el("label", "Telefono", form),
    phone = el("input", undefined, phoneLabel);
  phone.type = "tel";
  phone.value = me.telefono || "";
  const sizeLabel = el("label", "Taglia maglietta", form),
    size = el("select", undefined, sizeLabel);
  for (const v of options.taglia) {
    const o = el("option", v || "Non specificata", size);
    o.value = v;
  }
  size.value = me.taglia || "";
  el("button", "Salva profilo", form).type = "submit";
  form.onsubmit = (e) => {
    e.preventDefault();
    write("profile", { telefono: phone.value, taglia: size.value }).catch(
      (e) => ($("status").textContent = e.message),
    );
  };
}
const money = (cents) => (cents / 100).toLocaleString("it-IT", { style: "currency", currency: "EUR" });
async function renderQuality() {
  const view = $("view");
  el(
    "p",
    "Controlli automatici in sola lettura: nessuna correzione, riconciliazione o riapertura delle iscrizioni. “Bloccante” indica un problema tecnico da verificare, non un nuovo blocco applicato da questo pannello.",
    view,
  );
  const result = await api("quality");
  if (section !== "quality" || snapshot.actor.ruolo !== "Amministratore") return;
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
            section = i.kind;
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
  const role = snapshot.actor.ruolo,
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
  for (const c of snapshot.state.courses) {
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
      if (token !== request || section !== "reports" || snapshot.actor.ruolo !== role) return;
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
        const original = snapshot.state.courses.find((row) => row.id === c.id) || c,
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
      if (token !== request || section !== "reports") return;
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
function renderMemberships() {
  const date = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" }),
    admin = snapshot.actor.ruolo === "Amministratore";
  button(
    "Verifica numero o QR",
    () => {
      section = "cardCheck";
      render();
    },
    $("toolbar"),
  );
  if (admin) button("Aggiungi tessera storica", () => editor("memberships", {}), $("toolbar"));
  el(
    "p",
    "Le nuove richieste conservano la quota della campagna. Il pagamento non attiva automaticamente la tessera: serve la verifica amministrativa. Le tessere importate non producono incassi presunti.",
    $("view"),
  );
  const search = el("input", undefined, $("toolbar"));
  search.type = "search";
  search.placeholder = "Nome, cognome, email o numero tessera";
  search.setAttribute("aria-label", "Cerca tesserati");
  const membershipGrid = el("div", undefined, $("view"));
  membershipGrid.className = "membership-grid";
  const searchCount = el("p", undefined, $("view"));
  searchCount.setAttribute("role", "status");
  const normalizeSearch = (value) =>
    String(value ?? "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLocaleLowerCase("it")
      .trim();
  const applySearch = () => {
    const words = normalizeSearch(search.value).split(/\s+/).filter(Boolean);
    let count = 0;
    for (const card of membershipGrid.children) {
      const match = words.every((word) =>
        normalizeSearch(card.dataset.searchText || card.textContent).includes(word),
      );
      card.hidden = !match;
      if (match) count++;
    }
    searchCount.textContent = count
      ? count + " schede trovate"
      : "Nessun risultato. Prova un altro nome o numero tessera.";
  };
  button("Cerca", applySearch, $("toolbar"));
  button(
    "Azzera ricerca",
    () => {
      search.value = "";
      applySearch();
      search.focus();
    },
    $("toolbar"),
  );
  search.oninput = applySearch;
  search.onkeydown = (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      applySearch();
    }
  };
  for (const card of snapshot.state.memberships) {
    const report = membershipSummary(snapshot.state, card, date),
      campaign = snapshot.state.campaigns.find((c) => c.id === card.campagna),
      root = el("article", undefined, membershipGrid);
    root.className = "membership-card";
    root.dataset.cardStatus = card.stato;
    const user = snapshot.state.users.find((u) => u.id === card.utente);
    root.dataset.searchText = [user?.nome, user?.email, card.numero, campaign?.nome, card.stato]
      .filter(Boolean)
      .join(" ");
    el("h2", ref("users", card.utente) + " · " + (card.numero || "Numero da assegnare"), root);
    el("p", (campaign?.nome || "Campagna da verificare") + " · " + card.stato, root);
    el("p", "Validità: " + (campaign?.inizio || "—") + " – " + (campaign?.fine || "—"), root);
    el(
      "p",
      report.available
        ? "Quota " +
            money(report.quota) +
            " · Pagato " +
            money(report.paid) +
            " · Residuo " +
            money(report.remaining) +
            (report.credit ? " · Eccedenza " + money(report.credit) : "")
        : report.reason,
      root,
    );
    for (const payment of (snapshot.state.membershipPayments || []).filter((p) => p.tessera === card.id))
      el("p", payment.data + " · " + payment.metodo + " · " + money(Math.round(payment.importo * 100)), root);
    if (card.stato === "Attiva")
      button("Stampa tessera " + card.numero + " / salva PDF", () => printCard(card), root);
    if (admin && card.quota === undefined)
      button("Verifica/modifica tessera storica", () => editor("memberships", card), root);
    if (!admin && card.stato === "In attesa" && report.available && report.remaining > 0)
      button(
        snapshot.demo ? "Simula saldo tessera · nessun addebito" : "Paga quota tessera · Stripe test",
        async () => {
          if (snapshot.demo) {
            await write("offline-payment", { tessera: card.id });
            return;
          }
          const r = await api("membership-checkout", { tessera: card.id, revision: snapshot.revision });
          location.assign(r.result.url);
        },
        root,
      );
    if (admin && card.quota !== undefined) {
      if (report.available && report.remaining > 0) {
        const form = el("form", undefined, root),
          label = el("label", "Pagamento manuale · " + money(report.remaining), form),
          method = el("select", undefined, label);
        ["Contanti", "Bonifico"].forEach((v) => el("option", v, method));
        el("button", "Registra quota ricevuta", form).type = "submit";
        form.onsubmit = (event) => {
          event.preventDefault();
          write("card-action", {
            action: "payment",
            id: card.id,
            importo: report.remaining / 100,
            metodo: method.value,
          }).catch((e) => ($("status").textContent = e.message));
        };
      }
      if (card.stato !== "Attiva") {
        const form = el("form", undefined, root),
          label = el("label", "Numero tessera da assegnare", form),
          number = el("input", undefined, label);
        number.required = true;
        number.maxLength = 80;
        number.value = card.numero || "";
        const activate = el("button", "Verifica e attiva tessera", form);
        activate.type = "submit";
        activate.disabled = !report.settled;
        form.onsubmit = (event) => {
          event.preventDefault();
          write("card-action", { action: "activate", id: card.id, numero: number.value }).catch(
            (e) => ($("status").textContent = e.message),
          );
        };
      }
    }
    if (admin && card.stato === "Attiva")
      button(
        "Sospendi tessera",
        () => {
          if (confirm("Sospendere questa tessera conservando pagamenti e storico?"))
            return write("card-action", { action: "suspend", id: card.id });
        },
        root,
      ).classList.add("membership-suspend");
  }
  if (!admin)
    for (const c of snapshot.state.campaigns.filter((c) => c.stato === "Pubblicata")) {
      const root = el("article", undefined, membershipGrid);
      root.className = "membership-card membership-campaign-card";
      el("h2", c.nome, root);
      el("p", c.inizio + " – " + c.fine + " · " + c.importo + " €", root);
      const request = button("Richiedi tessera", () => write("membership", { campagna: c.id }), root);
      request.disabled =
        snapshot.state.memberships.some((m) => m.campagna === c.id) ||
        date < c.inizio ||
        date > c.fine ||
        c.importo == null;
    }
  applySearch();
}
async function renderBetaLab() {
  const view = $("view");
  view.classList.add("beta-lab");
  const hero = el("section", undefined, view);
  hero.className = "beta-hero";
  el("span", "AMBIENTE ISOLATO", hero).className = "beta-kicker";
  el("h2", "Collaudo operativo Beta", hero);
  el(
    "p",
    "Questa branch usa tabelle dedicate e può eseguire test di scrittura senza modificare lo stato gestionale di produzione.",
    hero,
  );
  const ready = snapshot.capabilities?.beta === true && !snapshot.capabilities?.consultation;
  const status = el("div", undefined, view);
  status.className = "beta-status-grid";
  for (const [label, ok, note] of [
    ["Ambiente Beta", snapshot.capabilities?.beta === true, "Namespace database dedicato"],
    ["Scritture abilitate", !snapshot.capabilities?.consultation, "Solo su beta-operativa"],
    ["Dati produzione protetti", snapshot.capabilities?.beta === true, "Test su copia/namespace separato"],
    ["Stripe reale", true, "Non utilizzato dal collaudo automatico"],
  ]) {
    const card = el("article", undefined, status);
    card.className = ok ? "ok" : "review";
    el("strong", ok ? "✓" : "!", card);
    const txt = el("div", undefined, card);
    el("b", label, txt);
    el("span", note, txt);
  }
  const panel = el("section", undefined, view);
  panel.className = "beta-test-panel";
  el("h3", "Test end-to-end rapido", panel);
  el(
    "p",
    "Verifica creazione campagna, tessera, corso, iscrizione, lezione, presenza e pagamento manuale su uno scenario temporaneo.",
    panel,
  );
  const out = el("div", undefined, panel);
  out.className = "beta-test-results";
  const run = button(
    "Esegui collaudo rapido",
    async () => {
      run.disabled = true;
      out.replaceChildren();
      try {
        const r = await api("beta-self-test", { revision: snapshot.revision });
        snapshot.revision = r.revision;
        for (const c of r.checks) {
          const row = el("div", undefined, out);
          row.className = c.ok ? "ok" : "fail";
          el("span", c.ok ? "✓" : "✕", row);
          el("strong", c.name, row);
        }
        const total = el(
          "p",
          r.passed ? "Tutti i test superati." : "Uno o più test non sono stati superati.",
          out,
        );
        total.className = r.passed ? "beta-pass" : "beta-fail";
        $("status").textContent = r.passed
          ? "Collaudo Beta completato con successo."
          : "Collaudo Beta completato con anomalie.";
      } catch (e) {
        el("p", e.message, out).className = "beta-fail";
      } finally {
        run.disabled = false;
      }
    },
    panel,
  );
  run.disabled = !ready;
  if (!ready) {
    const n = el(
      "p",
      "La Beta non è ancora armata: le scritture restano bloccate finché l’ambiente non viene riconosciuto come beta isolata.",
      panel,
    );
    n.className = "notice";
  }
  const next = el("section", undefined, view);
  next.className = "beta-next";
  el("h3", "Checklist per passare a Beta pubblica", next);
  for (const text of [
    "Collaudo automatico end-to-end senza errori",
    "Login amministratore, docente e studente verificati",
    "Stripe esclusivamente in test mode",
    "Email reali disattivate o intercettate",
    "Backup/ripristino verificato",
    "Nessuna lettura o scrittura sulle tabelle di produzione",
  ]) {
    const p = el("p", "□ " + text, next);
    p.className = "beta-check-item";
  }
}
async function renderOperations() {
  if (snapshot.demo) {
    renderOfflineStorage();
    return;
  }
  const view = $("view");
  view.classList.add("operations-page");
  const intro = el("section", undefined, view);
  intro.className = "operations-intro-card";
  el("h2", "Servizi e ripristino", intro);
  el(
    "p",
    "Controlla lo stato dei servizi principali, gestisci gli accessi di test e conserva copie protette dell’archivio. Nessun segreto viene mostrato.",
    intro,
  );

  const result = await api("operations");
  if (section !== "operations") return;
  const services = el("section", undefined, view);
  services.className = "operations-services";
  el("h3", "Stato servizi", services);
  const grid = el("div", undefined, services);
  grid.className = "operations-service-grid";
  for (const service of result.services) {
    const card = el("article", undefined, grid);
    card.className = "operations-service-card " + (service.configurato ? "ok" : "warn");
    const top = el("div", undefined, card);
    top.className = "operations-service-head";
    const left = el("div", undefined, top);
    el("h4", service.nome, left);
    const badge = el("span", service.configurato ? "Configurazione presente" : "Da configurare", top);
    badge.className = "operations-status " + (service.configurato ? "ok" : "warn");
    el("p", service.nota, card);
  }

  const testSection = el("section", undefined, view);
  testSection.className = "operations-section operations-test";
  const testHead = el("div", undefined, testSection);
  testHead.className = "operations-section-head";
  const testText = el("div", undefined, testHead);
  el("h3", "Collaudo accesso studente", testText);
  el(
    "p",
    "Crea un account Membro verificato e isolato. Al login vedrà automaticamente uno scenario completo di test con corso, iscrizione, tessera, pagamento e calendario, senza modificare i dati reali.",
    testText,
  );
  const testCard = el("article", undefined, testSection);
  testCard.className = "student-test-card";
  const creds = el("div", undefined, testCard);
  creds.className = "student-test-creds";
  const existing = snapshot.state.testAccess;
  if (existing) {
    el("strong", "Accesso test già presente", creds);
    el("span", existing.email, creds);
  } else {
    el("strong", "Nessun accesso test attivo", creds);
    el("span", "Genera credenziali temporanee per il collaudo lato studente.", creds);
  }
  const testActions = el("div", undefined, testCard);
  testActions.className = "operations-actions";
  const create = button(
    existing ? "Rigenera accesso studente test" : "Crea accesso studente test",
    async () => {
      create.disabled = true;
      try {
        const r = await api("student-test-access", { action: "create", revision: snapshot.revision });
        creds.replaceChildren();
        el("strong", "Credenziali temporanee", creds);
        el("code", r.email, creds);
        el("code", r.password, creds);
        el("small", "Copiale ora: la password non viene mostrata di nuovo.", creds);
        $("status").textContent = "Accesso studente test creato. Fai logout e accedi con queste credenziali.";
        snapshot.revision = r.revision;
        remove.hidden = false;
      } catch (e) {
        $("status").textContent = e.message;
      } finally {
        create.disabled = false;
      }
    },
    testActions,
  );
  create.className = "btn-primary";
  const remove = button(
    "Elimina accesso test",
    async () => {
      remove.disabled = true;
      try {
        const r = await api("student-test-access", { action: "delete", revision: snapshot.revision });
        snapshot.revision = r.revision;
        creds.replaceChildren();
        el("strong", "Nessun accesso test attivo", creds);
        el("span", "Puoi generarne uno nuovo quando vuoi.", creds);
        remove.hidden = true;
        $("status").textContent = "Accesso studente test eliminato.";
      } catch (e) {
        $("status").textContent = e.message;
        remove.disabled = false;
      }
    },
    testActions,
  );
  remove.className = "btn-danger";
  remove.hidden = !existing;

  const pendingSection = el("section", undefined, view);
  pendingSection.className = "operations-section operations-pending";
  const pendingHead = el("div", undefined, pendingSection);
  pendingHead.className = "operations-section-head";
  const pendingText = el("div", undefined, pendingHead);
  el("h3", "Account in attesa di attivazione", pendingText);
  el(
    "p",
    "Attiva soltanto account la cui identità è stata verificata direttamente. Ruolo, password e corsi non vengono modificati.",
    pendingText,
  );
  try {
    const pending = await api("pending-access");
    if (section !== "operations") return;
    if (!pending.rows.length) {
      const empty = el("div", undefined, pendingSection);
      empty.className = "operations-empty";
      el("span", "✓", empty);
      el("p", "Nessun account docente o membro in attesa.", empty);
    }
    for (const account of pending.rows) {
      const card = el("article", undefined, pendingSection);
      card.className = "pending-account-card";
      const ident = el("div", undefined, card);
      ident.className = "pending-account-identity";
      el("strong", account.name, ident);
      el("span", account.role + " · " + account.email, ident);
      const label = el("label", undefined, card);
      el("span", "Nota della verifica identità", label);
      const note = el("textarea", undefined, label);
      note.minLength = 15;
      note.maxLength = 500;
      note.setAttribute("aria-label", "Nota attivazione " + account.email);
      note.placeholder = "Descrivi brevemente come è stata verificata l’identità…";
      const actions = el("div", undefined, card);
      actions.className = "operations-actions";
      const activate = button(
        "Genera codice di attivazione",
        async () => {
          if (note.value.trim().length < 15) {
            $("status").textContent = "Inserisci una nota di verifica di almeno 15 caratteri.";
            return;
          }
          if (
            !confirm(
              "Attivare " +
                account.email +
                " con ruolo " +
                account.role +
                " dopo verifica diretta dell’identità?",
            )
          )
            return;
          const issued = await api("activate-access", {
            accountId: account.accountId,
            userId: account.userId,
            note: note.value,
            revision: snapshot.revision,
          });
          await load();
          $("status").textContent =
            "Codice di attivazione per " +
            account.email +
            ": " +
            issued.code +
            " (valido fino al " +
            new Date(issued.expiresAt).toLocaleDateString("it-IT") +
            "). Consegnalo di persona al titolare: lo inserirà nella schermata di accesso. Il codice non verrà più mostrato.";
        },
        actions,
      );
      activate.className = "btn-success";
    }
  } catch (e) {
    const warning = el(
      "p",
      "Attivazioni account non disponibili in questo momento: " + e.message,
      pendingSection,
    );
    warning.className = "notice";
  }

  const backupSection = el("section", undefined, view);
  backupSection.className = "operations-section operations-backup";
  const backupHead = el("div", undefined, backupSection);
  backupHead.className = "operations-section-head";
  const backupText = el("div", undefined, backupHead);
  el("h3", "Backup e ripristino protetto", backupText);
  el(
    "p",
    "Scarica una copia cifrata dell’archivio gestionale. Password e contenuto degli allegati non vengono inclusi.",
    backupText,
  );
  const backupActions = el("div", undefined, backupSection);
  backupActions.className = "operations-actions";
  const backup = button(
    snapshot.demo ? "Scarica backup di prova" : "Scarica backup cifrato",
    async () => {
      const r = await api("backup", { revision: snapshot.revision });
      download(r.backup);
    },
    backupActions,
  );
  backup.className = "btn-primary";
  if (!snapshot.demo || snapshot.state.recoveryBackup) {
    const recovery = button(
      "Scarica copia prima dell’ultimo ripristino",
      async () => {
        const r = await api("recovery-backup");
        download(r.backup);
      },
      backupActions,
    );
    recovery.className = "btn-secondary";
  }
  if (snapshot.capabilities?.consultation) {
    const note = el(
      "p",
      "Ripristino disattivato durante la consultazione. Per aggiornare la copia usa Importazione e backup.",
      backupSection,
    );
    note.className = "operations-notice";
    return;
  }
  const restoreArea = el("div", undefined, backupSection);
  restoreArea.className = "operations-restore";
  const label = el("label", undefined, restoreArea);
  el("span", "Backup da verificare", label);
  const file = el("input", undefined, label);
  file.type = "file";
  file.accept = ".json";
  const report = el("pre", undefined, restoreArea);
  let envelope, plan;
  const restore = button(
    "Ripristina il backup verificato",
    async () => {
      if (
        !plan ||
        !envelope ||
        !confirm("Ripristinare l’archivio verificato? Una copia dell’archivio attuale verrà conservata.")
      )
        return;
      restore.disabled = true;
      try {
        const before = await api("backup", { revision: snapshot.revision });
        download(before.backup);
        await write("restore", { backup: envelope, token: plan.token });
      } finally {
        restore.disabled = false;
      }
    },
    restoreArea,
  );
  restore.className = "btn-danger";
  restore.disabled = true;
  file.onchange = async () => {
    plan = undefined;
    envelope = undefined;
    restore.disabled = true;
    try {
      const f = file.files[0];
      if (!f) return;
      if (f.size > 23 * 1024 * 1024) throw Error("Backup oltre 23 MB");
      envelope = JSON.parse(await f.text());
      plan = await api("restore-preview", { backup: envelope });
      report.textContent =
        "Creato: " +
        plan.createdAt +
        "\n" +
        Object.entries(plan.counts)
          .map(([k, v]) => (names[k] || k) + ": " + v)
          .join("\n");
      restore.disabled = false;
    } catch (e) {
      report.textContent = e.message;
    }
  };
}
function renderDues() {
  $("view").classList.add("dues-page");
  const search = el("input", undefined, $("toolbar"));
  search.type = "search";
  search.placeholder = "Cerca allievo o corso";
  search.setAttribute("aria-label", "Cerca nello scadenziario");
  const filter = el("select", undefined, $("toolbar"));
  filter.setAttribute("aria-label", "Filtra saldi");
  for (const text of ["Tutte", "Con scaduti", "Con residuo", "Da verificare"]) el("option", text, filter);
  const reports = () =>
    snapshot.state.enrollments
      .map((e) => ({
        e,
        r: snapshot.dues?.find((r) => r.id === e.id) || { available: false, reason: "Saldo non disponibile" },
      }))
      .filter(
        ({ e, r }) =>
          [ref("users", e.utente), formatValue(snapshot.state, "corso", e.corso)]
            .join(" ")
            .toLowerCase()
            .includes(search.value.toLowerCase()) &&
          (filter.value === "Tutte" ||
            (filter.value === "Con scaduti" && r.overdue > 0) ||
            (filter.value === "Con residuo" && r.remaining > 0) ||
            (filter.value === "Da verificare" && !r.available)),
      );
  const draw = () => {
    $("view").replaceChildren();
    el(
      "p",
      "I versamenti coprono le rate più vecchie. Un piano “Stimato” va verificato con le quote originali; le iscrizioni sospese o incomplete non generano saldi.",
      $("view"),
    );
    const rows = reports(),
      known = rows.filter((x) => x.r.available),
      stats = el("div", undefined, $("view"));
    stats.className = "stats dues-stats";
    for (const [label, key] of [
      ["Previsto nel piano", "expected"],
      ["Pagato alla data odierna", "totalPaid"],
      ["Residuo complessivo", "remaining"],
      ["Residuo scaduto", "overdue"],
    ]) {
      const card = el("article", undefined, stats);
      el("span", label, card);
      el("strong", known.length ? money(known.reduce((n, x) => n + x.r[key], 0)) : "Non disponibile", card);
    }
    if (rows.some((x) => !x.r.available))
      el(
        "p",
        "I totali escludono " + rows.filter((x) => !x.r.available).length + " iscrizioni da verificare.",
        $("view"),
      );
    const wrap = el("div", undefined, $("view"));
    wrap.className = "table";
    const t = el("table", undefined, wrap),
      thead = el("thead", undefined, t),
      head = el("tr", undefined, thead);
    for (const text of ["Allievo e corso", "Piano", "Previsto", "Pagato", "Residuo", "Scaduto", "Azioni"])
      el("th", text, head);
    const body = el("tbody", undefined, t);
    for (const { e, r } of rows) {
      const tr = el("tr", undefined, body);
      const person = el("td", undefined, tr);
      el("strong", ref("users", e.utente), person);
      el("small", formatValue(snapshot.state, "corso", e.corso), person);
      el("td", e.piano + " · " + (r.source || "Da verificare"), tr);
      for (const key of ["expected", "totalPaid", "remaining", "overdue"])
        el("td", r.available ? money(r[key]) : "Da verificare", tr);
      const actions = el("td", undefined, tr);
      button("Rate e dettagli", () => showDues(e, r), actions);
    }
    if (!rows.length) el("p", "Nessuna iscrizione corrisponde al filtro.", $("view"));
  };
  search.oninput = draw;
  filter.onchange = draw;
  button(
    "Scarica CSV dei saldi",
    () => {
      const quote = (value) =>
        '"' +
        String(value ?? "")
          .replace(/^[=+\-@\t\r]/, "'$&")
          .replaceAll('"', '""') +
        '"';
      const rows = [
        [
          "Allievo",
          "Corso",
          "Piano",
          "Origine",
          "Previsto EUR",
          "Pagato EUR",
          "Residuo EUR",
          "Scaduto EUR",
          "Credito EUR",
        ],
        ...reports().map(({ e, r }) => [
          ref("users", e.utente),
          formatValue(snapshot.state, "corso", e.corso),
          e.piano,
          r.source || r.reason,
          ...["expected", "totalPaid", "remaining", "overdue", "credit"].map((k) =>
            r.available ? (r[k] / 100).toFixed(2) : "Da verificare",
          ),
        ]),
      ];
      downloadText(
        "\uFEFF" + rows.map((row) => row.map(quote).join(";")).join("\r\n"),
        "artyou-saldi.csv",
        "text/csv;charset=utf-8",
      );
    },
    $("toolbar"),
  );
  draw();
}
function showDues(e, r) {
  $("detail-title").textContent = "Rate · " + ref("users", e.utente);
  $("detail-body").replaceChildren();
  const root = $("detail-body");
  el("p", formatValue(snapshot.state, "corso", e.corso) + " · " + e.piano, root);
  if (!r.available) el("p", r.reason, root).className = "dues-unavailable";
  else {
    el("p", "Piano " + r.source.toLowerCase() + " · Credito eccedente: " + money(r.credit), root);
    const wrap = el("div", undefined, root);
    wrap.className = "table";
    const t = el("table", undefined, wrap),
      h = el("tr", undefined, t);
    for (const text of ["Rata", "Scadenza", "Previsto", "Pagato", "Residuo", "Stato"]) el("th", text, h);
    for (const row of r.rows) {
      const tr = el("tr", undefined, t);
      for (const value of [
        row.number,
        row.data,
        money(row.amount),
        money(row.paid),
        money(row.remaining),
        row.status,
      ])
        el("td", String(value), tr);
    }
  }
  button(
    snapshot.actor.ruolo === "Membro" ? "Vai ai pagamenti" : "Registra pagamento",
    () => {
      $("detail").close();
      section = "payments";
      render();
    },
    root,
  );
  if (snapshot.actor.ruolo === "Amministratore")
    button("Inserisci o correggi piano originale", () => planEditor(e, r), root);
  $("detail").showModal();
}
function planEditor(e, r) {
  $("detail-title").textContent = "Piano originale · " + ref("users", e.utente);
  $("detail-body").replaceChildren();
  const form = el("form", undefined, $("detail-body"));
  el(
    "p",
    "Trascrivi le quote originali verificate. Il piano registrato sostituisce le stime; i pagamenti esistenti restano associati e vengono ricalcolati sulle rate. La riconciliazione complessiva dei dati importati resta necessaria.",
    form,
  );
  const rows = el("div", undefined, form);
  let fields = [];
  const add = (value) => {
    if (fields.length >= 120) return;
    const line = el("div", undefined, rows);
    line.className = "dates";
    const date = formInput(line, "Data rata", "date", value?.data),
      amount = formInput(line, "Importo rata (€)", "number", value?.importo);
    amount.min = "0.01";
    amount.step = "0.01";
    const record = { line, date, amount };
    fields.push(record);
    button(
      "Rimuovi rata",
      () => {
        line.remove();
        fields = fields.filter((f) => f !== record);
      },
      line,
    );
  };
  const originals =
    e.scadenze || (r.available ? r.rows.map((x) => ({ data: x.data, importo: x.amount / 100 })) : []);
  for (const row of originals) add(row);
  if (!fields.length) add();
  button("Aggiungi rata", () => add(), form);
  const error = el("p", undefined, form);
  error.setAttribute("role", "alert");
  el("button", "Registra piano verificato", form).type = "submit";
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    try {
      await write("plan", {
        iscrizione: e.id,
        scadenze: fields.map((f) => ({ data: f.date.value, importo: Number(f.amount.value) })),
      });
      $("detail").close();
    } catch (e) {
      error.textContent = e.message;
    }
  };
}

let teacherCourseId = null;
let adminCourseId = null;
let adminCourseFocus = "";
let memberCalendarCourse = "";
let calendarMonth = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" }).slice(0, 7);
function renderCalendar() {
  if (snapshot.actor.ruolo === "Membro" && !snapshot.state.enrollments.length) {
    el(
      "p",
      "Non sei iscritto a nessun corso nella copia. Consulta il catalogo per vedere i percorsi disponibili.",
      $("view"),
    );
    button("Vai ai Corsi", () => goTo("courses"), $("view"));
    return;
  }
  let calendarLessons = snapshot.state.lessons;
  if (snapshot.actor.ruolo === "Membro") {
    const ownIds = new Set(
      snapshot.state.enrollments.filter((e) => e.utente === snapshot.actor.id).map((e) => e.corso),
    );
    if (memberCalendarCourse && !ownIds.has(memberCalendarCourse)) memberCalendarCourse = "";
    const filter = el("select", undefined, $("toolbar"));
    filter.setAttribute("aria-label", "Filtra calendario per corso");
    el("option", "Tutti i miei corsi", filter).value = "";
    for (const c of snapshot.state.courses.filter((c) => ownIds.has(c.id)))
      el("option", c.nome + " · " + (c.sede || ""), filter).value = c.id;
    filter.value = memberCalendarCourse;
    filter.onchange = () => {
      memberCalendarCourse = filter.value;
      render();
    };
    calendarLessons = calendarLessons.filter(
      (l) => ownIds.has(l.corso) && (!memberCalendarCourse || l.corso === memberCalendarCourse),
    );
    button(
      "Oggi",
      () => {
        calendarMonth = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" }).slice(0, 7);
        render();
      },
      $("toolbar"),
    );
    if (snapshot.state.sourceCoverage?.attendanceComplete === false)
      el(
        "p",
        "Le presenze importate possono essere incomplete. “Non compilata” non significa assenza.",
        $("view"),
      ).className = "notice";
  }
  const [year, month] = calendarMonth.split("-").map(Number),
    date = new Date(Date.UTC(year, month - 1, 1, 12)),
    staff = snapshot.actor.ruolo !== "Membro";
  const change = (step) => {
    const d = new Date(Date.UTC(year, month - 1 + step, 1, 12));
    calendarMonth = d.toISOString().slice(0, 7);
    render();
  };
  button("← Mese precedente", () => change(-1), $("toolbar"));
  el(
    "strong",
    date.toLocaleDateString("it-IT", { month: "long", year: "numeric", timeZone: "UTC" }),
    $("toolbar"),
  );
  button("Mese successivo →", () => change(1), $("toolbar"));
  button(
    "Scarica calendario",
    () =>
      downloadText(
        calendarFile(
          calendarLessons.filter((l) => l.stato !== "Annullata"),
          snapshot.state.courses,
        ),
        "artyou-calendario.ics",
        "text/calendar",
      ),
    $("toolbar"),
  );
  if (staff) {
    button("Aggiungi lezione", () => editor("lessons", {}), $("toolbar"));
    button("Crea serie settimanale", () => seriesEditor(), $("toolbar"));
  }
  el(
    "p",
    staff
      ? "Le lezioni annullate restano visibili nello storico. Le presenze registrate impediscono spostamenti o annullamenti accidentali."
      : "Lezioni dei tuoi corsi. Apri una data per consultare sede, orario e presenza registrata.",
    $("view"),
  );
  const grid = el("div", undefined, $("view"));
  grid.className = "calendar-grid";
  for (const day of ["Lun", "Mar", "Mer", "Gio", "Ven", "Sab", "Dom"]) {
    const d = el("div", day, grid);
    d.className = "calendar-weekday";
  }
  for (let i = 0; i < (date.getUTCDay() + 6) % 7; i++) el("div", "", grid);
  const count = new Date(Date.UTC(year, month, 0)).getUTCDate();
  for (let i = 1; i <= count; i++) {
    const key = calendarMonth + "-" + String(i).padStart(2, "0"),
      cell = el("div", undefined, grid);
    cell.className = "calendar-day";
    el("strong", String(i), cell);
    for (const l of calendarLessons.filter((l) => l.data === key)) {
      const b = button(
        ref("courses", l.corso) + (l.stato === "Annullata" ? " · Annullata" : ""),
        () => lessonDetail(l),
        cell,
      );
      b.className = l.stato === "Annullata" ? "calendar-event cancelled" : "calendar-event";
    }
  }
  const agenda = el("div", undefined, $("view"));
  agenda.className = "calendar-agenda";
  const monthLessons = calendarLessons
    .filter((l) => l.data.startsWith(calendarMonth))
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
    courses = snapshot.state.courses || [];
  if (teacherCourseId && !courses.some((c) => c.id === teacherCourseId)) teacherCourseId = null;
  if (!teacherCourseId) {
    const totals = teacherSummary(snapshot.state),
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
      const enrollments = snapshot.state.enrollments.filter((e) => e.corso === c.id && !e.sospesa);
      const lessons = snapshot.state.lessons.filter((l) => l.corso === c.id && l.stato !== "Annullata");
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
          teacherCourseId = c.id;
          render();
        },
        card,
      ).className = "course-open-button";
    }
    if (!courses.length) el("p", "Nessun corso assegnato.", view);
    return;
  }
  const c = courses.find((x) => x.id === teacherCourseId);
  const enrollments = snapshot.state.enrollments.filter((e) => e.corso === c.id && !e.sospesa);
  const lessons = snapshot.state.lessons
    .filter((l) => l.corso === c.id && l.stato !== "Annullata")
    .sort((a, b) => a.data.localeCompare(b.data));
  const payments = snapshot.state.payments.filter((p) => enrollments.some((e) => e.id === p.iscrizione));
  const attendance = snapshot.state.attendance.filter(
    (a) => lessons.some((l) => l.id === a.lezione) && enrollments.some((e) => e.id === a.iscrizione),
  );
  const topbar = el("div", undefined, view);
  topbar.className = "course-detail-topbar";
  button(
    "← Tutti i corsi",
    () => {
      teacherCourseId = null;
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
  el("p", "Aggiorna la presenza direttamente sulla data della lezione.", regTitle);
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
          select = el("select", undefined, td);
        select.className = "attendance-compact-select";
        select.setAttribute("aria-label", "Presenza di " + ref("users", e.utente) + " il " + l.data);
        for (const [value, label] of [
          ["", "—"],
          ["true", "P"],
          ["false", "A"],
        ]) {
          const o = el("option", label, select);
          o.value = value;
        }
        const mark = attendance.find((a) => a.lezione === l.id && a.iscrizione === e.id);
        select.value = mark === undefined ? "" : mark.presente ? "true" : "false";
        select.classList.toggle("present", select.value === "true");
        select.classList.toggle("absent", select.value === "false");
        select.onchange = () => {
          select.classList.toggle("present", select.value === "true");
          select.classList.toggle("absent", select.value === "false");
          write("attendance", {
            lezione: l.id,
            iscrizione: e.id,
            presente: select.value === "" ? null : select.value === "true",
          }).catch((err) => ($("status").textContent = err.message));
        };
      }
    }
  }
  const visual = el("article", undefined, view);
  visual.className = "course-payments-panel";
  el("h3", "Visuale Pagamenti", visual);
  el(
    "p",
    "Stato per scadenza del piano condiviso con l’amministrazione. I mesi senza rata sono indicati con —. I saldi incompleti restano da verificare.",
    visual,
  );
  const matrixWrap = el("div", undefined, visual);
  matrixWrap.className = "attendance-matrix-wrap";
  const matrix = el("table", undefined, matrixWrap);
  matrix.className = "attendance-matrix payment-month-matrix";
  const mh = el("tr", undefined, el("thead", undefined, matrix));
  el("th", "Iscritto", mh);
  const months = paymentMonths(c);
  for (const month of months)
    el(
      "th",
      new Date(month + "-01T12:00:00Z").toLocaleDateString("it-IT", {
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      }),
      mh,
    );
  const mb = el("tbody", undefined, matrix);
  for (const e of enrollments) {
    const row = el("tr", undefined, mb);
    el("th", ref("users", e.utente), row);
    const due = snapshot.dues?.find((r) => r.id === e.id);
    for (const month of months) {
      const cell = paymentCell(due, month),
        td = el("td", undefined, row),
        badge = el("span", cell.label, td);
      badge.className = "payment-state " + cell.tone;
      if (cell.amount !== undefined)
        badge.title =
          "Previsto " +
          money(cell.amount) +
          " · Versato " +
          money(cell.paid) +
          " · Residuo " +
          money(cell.remaining);
    }
  }
  const pay = el("article", undefined, view);
  pay.className = "course-payments-panel";
  const payHead = el("div", undefined, pay);
  payHead.className = "course-section-heading";
  const payTitle = el("div", undefined, payHead);
  el("h3", "Pagamenti del corso", payTitle);
  el("p", "Situazione economica degli iscritti, senza uscire dal corso.", payTitle);
  if (!enrollments.length) el("p", "Nessun iscritto a questo corso.", pay);
  else {
    const list = el("div", undefined, pay);
    list.className = "course-payment-list";
    for (const e of enrollments) {
      const row = el("div", undefined, list);
      row.className = "course-payment-row";
      const who = el("div", undefined, row);
      el("strong", ref("users", e.utente), who);
      el("small", e.piano || "Piano da verificare", who);
      const due = snapshot.dues?.find((r) => r.id === e.id);
      button(
        "Dettagli iscrizione e rate",
        () => showDues(e, due || { available: false, reason: "Iscrizione da verificare" }),
        who,
      );
      const figures = el("div", undefined, row);
      figures.className = "course-payment-figures";
      if (due?.available) {
        el("span", "Pagato " + money(due.totalPaid), figures);
        el("span", "Residuo " + money(due.remaining), figures);
      } else {
        const own = payments
          .filter((p) => p.iscrizione === e.id)
          .reduce((n, p) => n + Number(p.importo || 0), 0);
        el(
          "span",
          "Registrato " + own.toLocaleString("it-IT", { style: "currency", currency: "EUR" }),
          figures,
        );
        el("span", "Saldo da verificare", figures);
      }
      const form = el("form", undefined, row);
      form.className = "course-inline-payment";
      const amount = el("input", undefined, form);
      amount.type = "number";
      amount.min = "0.01";
      amount.step = "0.01";
      amount.placeholder = "€";
      amount.required = true;
      amount.setAttribute("aria-label", "Importo per " + ref("users", e.utente));
      const method = el("select", undefined, form);
      ["Contanti", "Bonifico"].forEach((v) => el("option", v, method));
      const save = el("button", "Registra", form);
      save.type = "submit";
      form.onsubmit = (ev) => {
        ev.preventDefault();
        write("payment", { iscrizione: e.id, importo: Number(amount.value), metodo: method.value }).catch(
          (err) => ($("status").textContent = err.message),
        );
      };
    }
  }
}

function formInput(form, label, type, value) {
  const l = el("label", label, form),
    input = el(type === "textarea" ? "textarea" : "input", undefined, l);
  if (type !== "textarea") input.type = type;
  input.value = value || "";
  input.required = true;
  return input;
}
function seriesEditor() {
  $("detail-title").textContent = "Serie di lezioni settimanali";
  $("detail-body").replaceChildren();
  const form = el("form", undefined, $("detail-body")),
    label = el("label", "Corso", form),
    course = el("select", undefined, label);
  for (const c of snapshot.state.courses) {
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
    const c = snapshot.state.courses.find((c) => c.id === course.value);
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
  el("p", formatValue(snapshot.state, "corso", l.corso), root);
  el("p", l.stato || "Programmata", root);
  if (snapshot.actor.ruolo !== "Membro" && l.stato !== "Annullata") {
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
  } else if (snapshot.actor.ruolo === "Membro") {
    const c = snapshot.state.courses.find((c) => c.id === l.corso);
    el("p", [c?.sede, c?.orario].filter(Boolean).join(" · "), root);
    for (const e of snapshot.state.enrollments.filter(
      (e) => e.corso === l.corso && e.utente === snapshot.actor.id,
    )) {
      const mark = snapshot.state.attendance.find((a) => a.lezione === l.id && a.iscrizione === e.id);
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

function renderComposer() {
  const box = el("article", undefined, $("view"));
  el("h2", "Nuova comunicazione", box);
  const form = el("form", undefined, box),
    label = el("label", "Destinatari del corso", form),
    course = el("select", undefined, label);
  el("option", "Tutti gli utenti", course).value = "";
  for (const c of snapshot.state.courses) {
    const o = el("option", c.nome + " · " + c.sede, course);
    o.value = c.id;
  }
  const tplLabel = el("label", "Modello", form),
    tpl = el("select", undefined, tplLabel);
  for (const text of ["Messaggio libero", "Avviso lezione", "Promemoria documenti"]) el("option", text, tpl);
  const subject = formInput(form, "Oggetto", "text"),
    message = formInput(form, "Messaggio", "textarea");
  subject.maxLength = 180;
  message.maxLength = 8000;
  el("p", "Personalizzazione: {nome} e {corso}. Prima verifica destinatari e anteprima.", form);
  tpl.onchange = () => {
    subject.value =
      tpl.value === "Avviso lezione"
        ? "Artyou · Avviso sul corso"
        : tpl.value === "Promemoria documenti"
          ? "Artyou · Documenti da verificare"
          : "";
    message.value =
      tpl.value === "Avviso lezione"
        ? "Ciao {nome}, ti scriviamo per il corso {corso}. [Inserisci l’avviso]"
        : tpl.value === "Promemoria documenti"
          ? "Ciao {nome}, consulta la sezione Documenti della tua area riservata."
          : "";
  };
  const recipients = el("div", undefined, form);
  recipients.className = "recipient-list";
  let checks = [];
  const draw = () => {
    recipients.replaceChildren();
    checks = [];
    for (const u of communicationRecipients(snapshot.state, { corso: course.value })) {
      const l = el(
          "label",
          u.nome +
            " · " +
            (u.email || "Email mancante") +
            (u.valid ? "" : " · Escluso: email mancante o ambigua"),
          recipients,
        ),
        input = el("input", undefined, l);
      input.type = "checkbox";
      input.disabled = !u.valid;
      checks.push({ u, input });
    }
  };
  course.onchange = draw;
  draw();
  button(
    "Seleziona tutti i destinatari validi",
    () =>
      checks.forEach(({ input }) => {
        if (!input.disabled) input.checked = true;
      }),
    form,
  );
  const preview = el("pre", undefined, form);
  button(
    "Mostra anteprima",
    () => {
      const selected = checks.filter((x) => x.input.checked);
      preview.textContent = selected
        .map(
          ({ u }) =>
            "A: " +
            u.email +
            "\nOggetto: " +
            subject.value +
            "\n" +
            message.value
              .replaceAll("{nome}", u.nome)
              .replaceAll("{corso}", ref("courses", course.value) || "Artyou"),
        )
        .join("\n\n");
    },
    form,
  );
  const error = el("p", undefined, form);
  error.setAttribute("role", "alert");
  el("button", "Crea bozze per i selezionati", form).type = "submit";
  form.onsubmit = async (e) => {
    e.preventDefault();
    try {
      await write("compose", {
        corso: course.value,
        destinatari: checks.filter((x) => x.input.checked).map((x) => x.u.id),
        oggetto: subject.value,
        testo: message.value,
      });
    } catch (e) {
      error.textContent = e.message;
    }
  };
}
function renderDocuments() {
  const admin = snapshot.actor.ruolo === "Amministratore",
    requirements = snapshot.state.documentRequirements || [],
    docs = snapshot.state.documents || [];
  el(
    "p",
    "Carica PDF, JPEG o PNG fino a 5 MB. I file sono privati; soltanto l’amministratore può verificarli. I requisiti sono configurati dalla scuola.",
    $("view"),
  );
  if (admin) {
    const form = el("form", undefined, $("view")),
      name = formInput(form, "Nuovo documento richiesto", "text"),
      label = el("label", "Obbligatorio", form),
      required = el("input", undefined, label);
    required.type = "checkbox";
    el("button", "Aggiungi requisito", form).type = "submit";
    form.onsubmit = (e) => {
      e.preventDefault();
      write("documents", { action: "requirement", nome: name.value, obbligatorio: required.checked }).catch(
        (e) => ($("status").textContent = e.message),
      );
    };
  }
  for (const req of requirements) {
    const card = el("article", undefined, $("view"));
    el("h2", req.nome + (req.obbligatorio ? " · Obbligatorio" : ""), card);
    const rows = docs.filter((d) => d.requisito === req.id);
    if (!rows.length) el("p", "Nessun documento caricato.", card);
    for (const d of rows) {
      el("p", ref("users", d.utente) + " · " + d.nome + " · " + d.stato, card);
      if (d.note) el("p", d.note, card);
      if (!snapshot.demo) {
        const link = el("a", "Scarica file privato", card);
        link.href = "/api/documents/" + encodeURIComponent(d.id) + "/content";
      }
      if (admin) {
        button("Approva", () => write("documents", { action: "review", id: d.id, stato: "Approvato" }), card);
        const note = el("input", undefined, card);
        note.placeholder = "Motivo della correzione";
        note.setAttribute("aria-label", "Motivo correzione per " + d.nome);
        button(
          "Richiedi correzione",
          () => write("documents", { action: "review", id: d.id, stato: "Da correggere", note: note.value }),
          card,
        );
      }
    }
    const form = el("form", undefined, card);
    let owner;
    if (admin) {
      const label = el("label", "Utente", form);
      owner = el("select", undefined, label);
      for (const u of snapshot.state.users) {
        const o = el("option", u.nome, owner);
        o.value = u.id;
      }
    }
    if (snapshot.demo) {
      button(
        "Simula caricamento documento fittizio",
        () => write("documents/upload", { requisito: req.id, utente: owner?.value || snapshot.actor.id }),
        form,
      );
    } else {
      const label = el("label", "File PDF, JPEG o PNG", form),
        file = el("input", undefined, label);
      file.type = "file";
      file.accept = ".pdf,.jpg,.jpeg,.png";
      file.required = true;
      const error = el("p", undefined, form);
      error.setAttribute("role", "alert");
      const submit = el("button", "Carica documento privato", form);
      submit.type = "submit";
      form.onsubmit = async (e) => {
        e.preventDefault();
        submit.disabled = true;
        try {
          const f = file.files[0];
          if (!f || f.size > 5 * 1024 * 1024) throw Error("File assente o oltre 5 MB");
          const data = new Uint8Array(await f.arrayBuffer());
          let binary = "";
          for (let i = 0; i < data.length; i += 8192)
            binary += String.fromCharCode(...data.subarray(i, i + 8192));
          await write("documents/upload", {
            requisito: req.id,
            utente: owner?.value || snapshot.actor.id,
            nome: f.name,
            mime: f.type,
            base64: btoa(binary),
          });
        } catch (e) {
          error.textContent = e.message;
        } finally {
          submit.disabled = false;
        }
      };
    }
  }
  if (!requirements.length) el("p", "La scuola non ha ancora configurato documenti richiesti.", $("view"));
}
function printCard(card) {
  const user = snapshot.state.users.find((u) => u.id === card.utente),
    campaign = snapshot.state.campaigns.find((c) => c.id === card.campagna);
  if (card.stato !== "Attiva" || !user || !campaign) throw Error("Tessera non stampabile");
  let root = $("print-area");
  if (root) root.remove();
  root = el("section");
  root.id = "print-area";
  el("h1", snapshot.demo ? "ARTYOU · TESSERA DEMO" : "ARTYOU · TESSERA ASSOCIATIVA", root);
  el("h2", user.nome, root);
  el("p", "Numero tessera: " + (card.numero || "Da assegnare"), root);
  el("p", campaign.nome + " · " + campaign.inizio + " – " + campaign.fine, root);
  const qr = qrcode(0, "M");
  qr.addData(JSON.stringify({ tipo: "ARTYOU", tessera: card.id }));
  qr.make();
  const image = document.createElement("div");
  image.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 16, scalable: true });
  image.className = "card-qr";
  root.append(image);
  el(
    "p",
    "QR identificativo. Verificare lo stato della tessera nella piattaforma; il codice non concede accesso.",
    root,
  );
  el("p", "Usa “Salva come PDF” nella finestra di stampa del browser.", root);
  document.body.append(root);
  window.print();
}
function downloadText(content, name, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = el("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function download(data) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  const a = el("a");
  a.href = url;
  a.download = "artyou-backup.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
window.addEventListener("artyou-demo-role", (event) => {
  if (!snapshot?.demo) return;
  section = event.detail?.section || "overview";
  if ($("detail").open) $("detail").close();
  $("status").textContent = "";
  load()
    .then(() => {
      history.replaceState(null, "", "#" + section);
    })
    .catch((e) => ($("status").textContent = e.message));
});
window.addEventListener("hashchange", () => {
  if (!snapshot) return;
  const target = location.hash.slice(1);
  if (!target || target === section) return;
  section = target;
  renderNav();
  render();
});
if (resetToken) {
  $("login").querySelector("h1").textContent = "Imposta una nuova password";
  const email = $("auth-form").elements.email;
  email.required = false;
  email.closest("label").hidden = true;
  $("auth-form").elements.password.autocomplete = "new-password";
  $("auth-form").querySelector("button").textContent = "Salva nuova password";
  $("register").hidden = true;
  $("reset").hidden = true;
} else load().catch((e) => ($("auth-status").textContent = e.message));
let financeFrom = "",
  financeTo = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
async function renderOfflineFinance() {
  const view = $("view");
  el(
    "p",
    "Contabilità della demo locale. Quote corsi e tessere sono conteggiate dai pagamenti registrati; la semplice attivazione di una tessera non genera un incasso. Lo storico richiede una scelta esplicita per evitare duplicati.",
    view,
  );
  const filters = el("div", undefined, view);
  filters.className = "dates";
  const from = formInput(filters, "Dal", "date", financeFrom),
    to = formInput(filters, "Al", "date", financeTo);
  button(
    "Applica periodo",
    () => {
      financeFrom = from.value;
      financeTo = to.value;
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
  const report = await api("offline-finance", { from: financeFrom, to: financeTo });
  if (section !== "finance") return;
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
  for (const row of snapshot.state.ledger || []) {
    const card = el("article", undefined, view),
      decision = (snapshot.state.ledgerDecisions || []).find((d) => d.id === row.id);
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
      for (const p of snapshot.state[collection] || []) {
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
  for (const c of snapshot.state.courses) el("option", c.nome + " · " + c.sede, course).value = c.id;
  let teacher;
  if (kind !== "expenses") {
    teacher = el("select", undefined, el("label", "Docente", form));
    for (const u of snapshot.state.users.filter((u) => u.ruolo === "Docente"))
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
  for (const row of (snapshot.state.audit || []).slice(-20).reverse())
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
  for (const enrollment of snapshot.state.enrollments) {
    const dues = snapshot.dues.find((r) => r.id === enrollment.id),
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
  table(snapshot.state.payments);
  button("Consulta tutte le rate", () => goTo("dues"), view);
}

let importedFrom = "",
  importedTo = "";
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
  const root = el("div", undefined, $("view"));
  root.className = "finance-page";
  const top = el("div", undefined, root);
  top.className = "finance-heading";
  financeIcon("balance", top);
  const title = el("div", undefined, top);
  el("h2", ledgerOnly ? "Archivio dei movimenti" : "Finanze della scuola", title);
  el(
    "p",
    ledgerOnly
      ? "Consulta e filtra gli incassi importati."
      : "Incassi, bilanci e movimenti in un unico posto.",
    title,
  );
  const filters = el("div", undefined, root);
  filters.className = "finance-toolbar";
  const from = formInput(filters, "Dal", "date", importedFrom),
    to = formInput(filters, "Al", "date", importedTo);
  button(
    "Applica periodo",
    () => {
      importedFrom = from.value;
      importedTo = to.value;
      render();
    },
    filters,
  );
  button(
    "Azzera periodo",
    () => {
      importedFrom = "";
      importedTo = "";
      render();
    },
    filters,
  ).className = "finance-reset";
  let report;
  try {
    report = importedFinance(snapshot.state, { from: importedFrom, to: importedTo });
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
    "Fonte: " +
      report.source +
      ". Storico importato e nuovi pagamenti verificabili; rate e incassi mancanti non sono ricostruiti.",
    root,
  );
  source.className = "finance-source";
  el(
    "p",
    "Storico " +
      money(report.historicalIncoming) +
      " · Nuovi incassi inclusi " +
      money(report.newIncoming) +
      " · " +
      report.duplicates.length +
      " duplicati già collegati esclusi.",
    root,
  ).className = "finance-caption";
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
          importedFrom = start;
          importedTo = date.toISOString().slice(0, 10);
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
    el(
      "p",
      report.unlinked.length +
        " movimenti corso da riconciliare: inclusi nel totale generale, esclusi dai singoli corsi. Le spese non registrate non possono essere dedotte dallo storico.",
      courses,
    ).className = "finance-warning";
    const select = el("select", undefined, courses);
    select.setAttribute("aria-label", "Corso del bilancio");
    el("option", "Seleziona un corso", select).value = "";
    for (const c of snapshot.state.courses) el("option", c.nome + " · " + c.sede, select).value = c.id;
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
  if (report.importedWarnings.length) {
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
          () => detail((snapshot.state.ledger || []).find((r) => r.id === row.id) || row),
          box,
        ).className = "finance-detail-button";
    }
  }
  const movements = section("Movimenti importati", "card", "green");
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
        "artyou-finanza-importata.csv",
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
            (snapshot.state[r.collection || "ledger"] || []).find(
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
  const reconcile = section("Riconciliazione dei movimenti", "course", "purple");
  el(
    "p",
    "I collegamenti si salvano con una nota di verifica e restano nel registro delle modifiche. Non vengono ricostruite iscrizioni o rate.",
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
    for (const c of snapshot.state.courses) el("option", c.nome + " · " + c.sede, selector).value = c.id;
  else {
    for (const id of row.candidates) {
      const receipt = snapshot.state.ledger.find((r) => r.id === id);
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

function applyConsultationControls() {
  if (!snapshot?.capabilities?.consultation) return;
  for (const root of [$("view"), $("toolbar"), $("detail-body")]) {
    for (const form of root.querySelectorAll("form")) {
      if (root === $("view") && ["data", "reports", "cardCheck"].includes(section)) continue;
      for (const input of form.querySelectorAll("input,select,textarea,button")) {
        input.disabled = true;
        input.title = consultationMessage;
      }
    }
    for (const select of root.querySelectorAll("select"))
      if (/write\(/.test(String(select.onchange))) {
        select.disabled = true;
        select.title = consultationMessage;
      }
  }
}
function render() {
  try {
    renderContent();
  } finally {
    $("consultation-notice").hidden = snapshot?.capabilities?.consultation !== true;
    const teacher = snapshot?.actor?.ruolo === "Docente";
    document.body.classList.toggle("teacher-screen", teacher);
    document.body.dataset.teacherTopic = teacher ? section : "";
    if (teacher) {
      const topics = {
        Presenze: "attendance",
        Calendario: "lessons",
        "Calendario corsi": "lessons",
        Pagamenti: "payments",
        "Apri corso": "courses",
      };
      for (const b of $("view").querySelectorAll("button")) {
        const topic = topics[b.textContent.trim()];
        if (topic) b.dataset.topic = topic;
      }
      for (const [i, card] of [...$("view").querySelectorAll(":scope > .stats > article")].entries())
        card.dataset.topic = (
          section === "overview"
            ? ["courses", "enrollments", "payments"]
            : ["courses", "enrollments", "attendance"]
        )[i % 3];
    }
    applyConsultationControls();
  }
}
const consultationNotice = el("aside", consultationMessage);
consultationNotice.id = "consultation-notice";
consultationNotice.hidden = true;
consultationNotice.className = "consultation-notice";
consultationNotice.setAttribute("role", "note");
$("workspace").before(consultationNotice);
const consultationObserver = new MutationObserver(applyConsultationControls);
for (const root of [$("view"), $("toolbar"), $("detail-body")])
  consultationObserver.observe(root, { childList: true, subtree: true });

// Audit 10/10/2026: le tabelle che scorrono in orizzontale devono essere raggiungibili da tastiera
// (WCAG 2.1.1) e annunciate con un nome; su mobile mostrano solo le prime colonne.
function labelScrollRegions(root) {
  for (const wrap of (root || document).querySelectorAll(".table,.ifm-scroll-table")) {
    if (wrap.hasAttribute("tabindex")) continue;
    wrap.tabIndex = 0;
    wrap.setAttribute("role", "region");
    const heading = wrap.closest("section,article,#view")?.querySelector("h1,h2,h3");
    wrap.setAttribute("aria-label", (heading?.textContent?.trim() || "Tabella") + " (scorrevole)");
  }
}
new MutationObserver(() => labelScrollRegions()).observe(document.body, { childList: true, subtree: true });
labelScrollRegions();
