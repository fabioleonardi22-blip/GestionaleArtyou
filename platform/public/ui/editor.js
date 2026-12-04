// Modulo di modifica dei record e profilo personale.
import { labels, options, relationKinds, referenceOptions } from "../fields.js";
import { ui } from "./state.js";
import { $, el, write } from "./core.js";
import { names } from "./nav.js";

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

function editor(kind, row = {}) {
  $("detail-body").replaceChildren();
  $("detail-title").textContent = (row.id ? "Modifica" : "Aggiungi") + " · " + names[kind];
  const form = el("form", undefined, $("detail-body"));
  const values = {};
  const controlTypes = {};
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
    const related = relationKinds[key] ? referenceOptions(ui.snapshot.state, key) : null;
    const tag = opts || related ? "select" : key === "descrizione" ? "textarea" : "input";
    const input = el(tag, undefined, label);
    let controlType = tag === "input" ? "text" : tag;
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
    } else if (tag === "input") {
      controlType = ["tessera", "sospesa"].includes(key)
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
      input.type = controlType;
      if (controlType === "number") {
        input.min = "0";
        input.step = key === "posti" ? "1" : "0.01";
      }
    }
    input.value = row[key] ?? (key === "ruolo" ? "Membro" : key === "valuta" ? "EUR" : "");
    if (controlType === "checkbox") input.checked = Boolean(row[key]);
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
    controlTypes[key] = controlType;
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
        controlTypes[key] === "checkbox"
          ? input.checked
          : controlTypes[key] === "number"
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

function detailProfile(me, parent = $("view"), { readOnly = false } = {}) {
  const admin = ui.snapshot?.actor?.ruolo === "Amministratore" && parent === $("view");
  const teacher = ui.snapshot?.actor?.ruolo === "Docente" && parent === $("view");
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
      readOnly
        ? "Questo account non ha una scheda anagrafica collegata: telefono e taglia non sono modificabili."
        : ui.snapshot.capabilities?.consultation
          ? "Dati importati dalla scuola · modifiche sospese in modalità consultazione."
          : "Aggiorna le informazioni di contatto e la taglia associata al profilo.",
      head,
    );
    if (readOnly) {
      const meta = el("div", undefined, card);
      meta.className = "admin-profile-meta";
      el("span", "Ruolo", meta);
      el("strong", me.ruolo || "Amministratore", meta);
      return;
    }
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

export { editable, editor, detailProfile };
