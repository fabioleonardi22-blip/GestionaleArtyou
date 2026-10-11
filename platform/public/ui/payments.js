// Tabella dei pagamenti corsi.
import { ui } from "./state.js";
import { $, button, detail, el, ref } from "./core.js";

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
    const enrollment = ui.snapshot.state.enrollments.find((e) => e.id === row.iscrizione),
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

export { paymentsTable };
