import {accessRoles} from "../access-roles.js";
import {load} from "./session.js";
// Menu di navigazione e intestazione dell'area amministratore.
import { ui } from "./state.js";
import { $, button, detail, el, write } from "./core.js";
import { editor } from "./editor.js";
import { render } from "./render.js";
import { courseCategory, userGroups } from "../class-groups.js";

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
  reports: "Report operativi",
  finance: "Finanza",
  outgoings: "Uscite",
  contracts: "Contratti e ricevute",
  accountant: "Commercialista",
  live: "Live",
  communications: "Comunicazioni",
  operations: "Servizi e ripristino",
  beta: "Collaudo Beta",
  quality: "Controlli archivio",
  data: "Backup e ripristino",
  cardCheck: "Verifica tessera",
  guide: "Tutorial",
  profile: "Il mio profilo",
  trials: "Lezioni di Prova",
};

function renderNav() {
  $("nav").replaceChildren();
  const role = ui.snapshot.actor.ruolo,
    allowed =
      role === "Commercialista"
        ? ["accountant"]
        : role === "Amministratore"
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
              "contracts",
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
  if (!allowed.includes(ui.section)) ui.section = role === "Commercialista" ? "accountant" : "overview";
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
      ui.section = kind;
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
    more.value = primary.includes(ui.section) ? "" : ui.section;
    more.onchange = () => {
      if (more.value) {
        ui.section = more.value;
        location.hash = ui.section;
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
  outgoings: "M3 7h15v13H3zM18 10h3v7h-3M7 3h11v4M15 13.5h.01M12 2l-3 3 3 3",
  contracts: "M6 2h9l3 3v17H6zM14 2v4h4M9 9h6M9 13h6M9 17h4",
  accountant: "M6 2h9l3 3v17H6zM14 2v4h4M9 10h6M9 14h6M9 18h3",
  live: "M2 12h4l3-8 4 16 3-8h6",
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
  ui.section = kind;
  location.hash = kind;
  render();
}

function betaEmptyImportCta(parent) {
  if (
    ui.snapshot?.capabilities?.beta !== true ||
    ui.snapshot.state.users.length ||
    ui.snapshot.state.courses.length
  )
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
  const admin = ui.snapshot.actor.ruolo === "Amministratore";
  document.body.classList.toggle("admin-screen", admin);
  if (!admin) $("admin-more")?.remove();
  let dashboard = $("admin-dashboard");
  if (!dashboard) {
    dashboard = el("div");
    dashboard.id = "admin-dashboard";
    $("workspace").before(dashboard);
  }
  dashboard.hidden = !admin || !["users", "overview"].includes(ui.section);
  dashboard.replaceChildren();
  let links = $("header-links");
  if (!links) {
    links = el("div", undefined, document.querySelector("header"));
    links.id = "header-links";
  }
  links.replaceChildren();
  if(!ui.snapshot.demo && ui.snapshot.actor.ruoli?.length > 1){
    const select=el('select',undefined,links);select.setAttribute('aria-label','Vista di accesso');
    for(const role of ui.snapshot.actor.ruoli) el('option','Vista '+role,select).value=role;
    select.value=ui.snapshot.actor.ruolo;
    select.onchange=async()=>{const previous=ui.activeRole;select.disabled=true;ui.activeRole=select.value;ui.section='overview';ui.landed=false;try{await load();}catch(error){ui.activeRole=previous;select.value=ui.snapshot.actor.ruolo;$('status').textContent=error.message;}finally{select.disabled=false;}};
  }

  if (ui.snapshot.actor.ruolo === "Membro") {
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
      ui.snapshot.actor.nome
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
  if (ui.snapshot.actor.ruolo === "Docente") {
    for (const [kind, label] of [
      ["guide", "Tutorial"],
      ["lessons", "Calendario"],
      ["courses", "Corsi"],
    ]) {
      const shortcut = button(label, () => goTo(kind), links);
      shortcut.dataset.topic = kind;
    }
    const profile = button(
      ui.snapshot.actor.nome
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
      ui.snapshot.actor.nome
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
    const state = ui.snapshot.state;
    for (const [kind, label, value, tone] of [
      ["users", "Utenti", state.users.length, "forest"],
      ["memberships", "Tesserati", state.memberships.length, "olive"],
      ["courses", "Corsi", state.courses.length, "red"],
      ["payments", "Pagamenti", state.payments.length, "orange"],
      ["finance", "Gestione Finanziaria", null, "forest"],
      ["communications", "Comunicazioni", null, "red"],
      ["reports", "Reportistica", null, "olive"],
      ["operations", "Avanzate", null, "orange"],
      ["outgoings", "Uscite", null, "red"],
      ["contracts", "Contratti docenti", null, "forest"],
      ["accountant", "Commercialista", null, "olive"],
      ["live", "Live operazioni", null, "orange"],
    ]) {
      const tile = button("", () => goTo(kind), grid);
      tile.className = "admin-tile " + tone + (value === null ? " feature-tile" : "");
      tile.setAttribute("aria-label", label + (value === null ? "" : ": " + value));
      adminIcon(kind, tile);
      const content = el("span", undefined, tile);
      if (value !== null) el("strong", String(value), content);
      el("span", label, content);
    }
    const primary = [
      "users",
      "memberships",
      "campaigns",
      "courses",
      "payments",
      "outgoings",
      "contracts",
      "accountant",
      "live",
      "profile",
    ];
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
        if (kind === "live") {
          a.classList.add("live-tab");
          el("span", "", a).className = "live-dot";
        }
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
    more.value = primary.includes(ui.section) ? "" : ui.section;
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
  for (const title of ["Nome", "Ruolo", "Anno di Corso", "Classi", "Foto", "Azioni"]) el("th", title, h);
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
    // Classi frequentate, con il colore della categoria del corso.
    const classes = el("td", undefined, tr);
    classes.className = "user-classes";
    const groups = userGroups(ui.snapshot.state, row);
    for (const c of groups.courses) {
      const badge = el("span", c.nome, classes);
      badge.className = "course-type-badge " + courseCategory(c).key;
      badge.title = [c.sede, c.giorni].filter(Boolean).join(" · ");
    }
    if (!groups.courses.length) el("span", "—", classes).className = "user-classes-empty";
    el("td", row.foto ? "Sì" : "—", tr);
    const actions = el("td", undefined, tr);
    actions.className = "user-actions";
    const view = button("◉", () => detail(row), actions);
    view.setAttribute("aria-label", "Dettaglio di " + row.nome);
    view.title = "Dettaglio";
    // Solo gli amministratori autorizzati dal server modificano le anagrafiche.
    if (ui.snapshot.capabilities?.registryEdit === true) {
      const edit = button("✎", () => editor("users", row), actions);
      edit.setAttribute("aria-label", "Modifica " + row.nome);
      edit.title = "Modifica";
    }
    const docs = button("⌕", () => goTo("documents"), actions);
    docs.setAttribute("aria-label", "Apri gestione documenti");
    docs.title = "Documenti";
    if (
      row.ruolo === "Commercialista" &&
      String(row.email || "").trim().toLowerCase() === "chianeseagn@yahoo.it"
    ) {
      const access = ui.snapshot.state.commercialistaAuthorization || {};
      const authorized = access.authorized === true;
      const authorization = button(
        authorized ? "✓" : "!",
        async () => {
          if (authorized) return;
          if (!access.registered) throw new Error("Registrazione della commercialista non trovata.");
          if (!confirm("Autorizzare l'accesso di sola lettura per chianeseagn@yahoo.it?")) return;
          await write("authorize-commercialista", { email: row.email });
        },
        actions,
      );
      authorization.className =
        "commercialista-authorization-button " + (authorized ? "is-authorized" : "is-pending");
      authorization.title = authorized
        ? "Accesso autorizzato"
        : access.registered
          ? "Non autorizzato — clicca per autorizzare"
          : "Registrazione non trovata";
      authorization.setAttribute(
        "aria-label",
        authorized ? "Accesso Commercialista autorizzato" : "Autorizza accesso Commercialista",
      );
      authorization.disabled = authorized || !access.registered;
    }
  }
  if (!rows.length) el("p", "Nessun utente trovato.", wrap);
}

export {
  names,
  renderNav,
  adminIcons,
  adminIcon,
  goTo,
  betaEmptyImportCta,
  renderAdminShell,
  adminUsersTable,
};


function accessRoleDialog(row) {
  $("detail-body").replaceChildren();
  $("detail-title").textContent = "Accessi · " + row.nome;
  const form = el("form", undefined, $("detail-body")),
    label = el("label", "Ruoli di accesso", form),
    select = el("select", undefined, label);
  for (const role of accessRoles) {
    const option = el("option", role, select);
    option.value = role;
  }
  select.value = row.ruolo;
  el(
    "p",
    "Amministratore + Docente permette di cambiare vista sullo stesso account. La vista Docente mostra solo i corsi assegnati.",
    form,
  );
  const error = el("p", undefined, form);
  error.setAttribute("role", "alert");
  const save = el("button", "Salva accessi", form);
  save.type = "submit";
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (!confirm("Confermi i ruoli " + select.value + " per " + row.nome + "?"))
      return;
    save.disabled = true;
    try {
      await write("access-role", { userId: row.id, ruolo: select.value });
      $("detail").close();
    } catch (e) {
      error.textContent = e.message;
    } finally {
      save.disabled = false;
    }
  };
  $("detail").showModal();
}
