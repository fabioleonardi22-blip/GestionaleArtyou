// Scadenziario, saldi e piani di pagamento.
import { formatValue } from "../fields.js";
import { ui } from "./state.js";
import { $, button, downloadText, el, formInput, money, ref, write } from "./core.js";
import { render } from "./render.js";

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
    ui.snapshot.state.enrollments
      .map((e) => ({
        e,
        r: ui.snapshot.dues?.find((r) => r.id === e.id) || {
          available: false,
          reason: "Saldo non disponibile",
        },
      }))
      .filter(
        ({ e, r }) =>
          [ref("users", e.utente), formatValue(ui.snapshot.state, "corso", e.corso)]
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
      el("small", formatValue(ui.snapshot.state, "corso", e.corso), person);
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
          formatValue(ui.snapshot.state, "corso", e.corso),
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
  el("p", formatValue(ui.snapshot.state, "corso", e.corso) + " · " + e.piano, root);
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
    ui.snapshot.actor.ruolo === "Membro" ? "Vai ai pagamenti" : "Registra pagamento",
    () => {
      $("detail").close();
      ui.section = "payments";
      render();
    },
    root,
  );
  if (ui.snapshot.actor.ruolo === "Amministratore")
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

export { renderDues, showDues, planEditor };
