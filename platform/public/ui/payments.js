// Tabella dei pagamenti corsi.
import { ui } from "./state.js";
import { $, button, detail, el, ref } from "./core.js";
import {
  courseTeacherLabel,
  coverageCell,
  monthLabel,
  paymentCourses,
  paymentMethodLabel,
  paymentMonths,
} from "../teacher-view.js";

const paymentIcons = {
 calendar:"M8 2v4m8-4v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14H3V6a2 2 0 0 1 2-2Z",
 user:"M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21v-2a8 8 0 0 1 16 0v2",
 course:"M3 4h7l2 2 2-2h7v16h-7l-2 2-2-2H3ZM12 6v16",
 card:"M3 5h18v14H3ZM3 10h18M7 15h3",
 money:"M18 5a7 7 0 1 0 0 14M3 10h12M3 14h12",
 origin:"M5 3h14v18H5ZM8 7h8M8 11h8M8 15h5",
 eye:"M2 12s3-7 10-7 10 7 10 7-3 7-10 7S2 12 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z",
 search:"M16 10a6 6 0 1 1-12 0 6 6 0 0 1 12 0Zm-2 4 7 7",
 reset:"M3 10a9 9 0 1 1 2 9M3 3v7h7"
};
function paymentIcon(name,parent) {
 const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
 for(const [key,value] of Object.entries({viewBox:"0 0 24 24",fill:"none",stroke:"currentColor","stroke-width":"1.8","stroke-linecap":"round","stroke-linejoin":"round","aria-hidden":"true",focusable:"false"})) svg.setAttribute(key,value);
 svg.classList.add("payment-icon");
 const path=document.createElementNS(svg.namespaceURI,"path");path.setAttribute("d",paymentIcons[name]);svg.append(path);parent.prepend(svg);
}

function paymentOverview() {
  const state = ui.snapshot.state;
  const admin = ui.snapshot.actor?.ruolo === "Amministratore";
  for (const course of paymentCourses(state, ui.snapshot.actor)) {
    const enrollments = state.enrollments.filter(e => e.corso === course.id && !e.sospesa);
    // L'amministratore vede anche i corsi senza iscritti: nessuna classe resta fuori dall'elenco.
    if (!enrollments.length && !admin) continue;
    const months = paymentMonths(course);
    const panel = el("article", undefined, $("view"));
    panel.className = "payment-visual-panel";
    panel.dataset.courseId = course.id;
    const courseHead = el("div", undefined, panel);
    courseHead.className = "payment-course-head";
    el("h2", course.nome, courseHead);
    const teacher = courseTeacherLabel(course, state.users);
    const teacherTag = el("span", teacher.text, courseHead);
    teacherTag.className = "payment-course-teacher" + (teacher.assigned ? "" : " unassigned");
    el("h3", "Visuale Pagamenti", panel);
    if (!enrollments.length) { el("p", "Nessun iscritto attivo in questo corso.", panel); continue; }
    if (!months.length) { el("p", "Date del corso da verificare.", panel); continue; }
    const wrap = el("div", undefined, panel);
    wrap.className = "table payment-coverage-wrap";
    wrap.tabIndex = 0;
    wrap.setAttribute("role", "region");
    wrap.setAttribute("aria-label", "Pagamenti mensili " + course.nome + " (scorrevole)");
    const table = el("table", undefined, wrap);
    table.className = "payment-coverage-table";
    const head = el("tr", undefined, el("thead", undefined, table));
    el("th", "Iscritto", head).scope = "col";
    for (const month of months)
      el("th", monthLabel(month), head).scope = "col";
    const tbody = el("tbody", undefined, table);
    for (const enrollment of enrollments) {
      const row = el("tr", undefined, tbody);
      const name = ref("users", enrollment.utente);
      el("th", name, row).scope = "row";
      const report = ui.snapshot.dues?.find(d => d.id === enrollment.id);
      for (const month of months) {
        const cell = el("td", undefined, row);
        const coverage = coverageCell(report, month), installment = coverage.installment;
        const covered = coverage.tone === "paid", partial = coverage.tone === "partial";
        const label = coverage.label;
        cell.className = covered ? "coverage-paid" : partial ? "coverage-partial" : !report?.available ? "coverage-unknown" : "coverage-empty";
        const marker = el("span", covered ? "●" : partial ? "◐" : !report?.available ? "?" : "", cell);
        marker.setAttribute("aria-label", name + " · " + month + " · " + label);
        cell.title = name + " · " + month + " · " + label + (installment ? " · Rata del " + installment.data : "");
      }
    }
    el("p", "● Periodo saldato   ◐ Pagamento parziale   ? Dati da verificare. La copertura segue il piano rateale registrato.", panel).className = "payment-coverage-legend";
  }
}

function paymentsTable(rows) {
  paymentOverview();
  const view = $("view");
  const page = el("div", undefined, view); page.className = "payment-history-page";
  const summary = el("div",undefined,page); summary.className = "payment-history-summary";
  const tools = el("div",undefined,page);
  tools.className = "payment-search-toolbar";
  const search = el("input", undefined, tools);
  search.type = "search";
  search.placeholder = "Cerca allievo, corso o metodo";
  search.setAttribute("aria-label", "Cerca nello storico pagamenti");
  const count = el("p", undefined, tools);
  count.setAttribute("role", "status");
  const list = el("div", undefined, page);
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
      return [x.name, x.course, row.metodo, paymentMethodLabel(row.metodo), row.data, row.fonte]
        .join(" ")
        .toLocaleLowerCase("it")
        .includes(query);
    });
    count.textContent = filtered.length + " / " + rows.length + " pagamenti";
    summary.replaceChildren();
    const total=filtered.reduce((sum,row)=>sum+(Number.isFinite(Number(row.importo))?Number(row.importo):0),0);
    const methods=new Set(filtered.map(row=>String(row.metodo||"").trim().toLowerCase()).filter(Boolean));
    for(const [label,value,icon,tone] of [
      ["Pagamenti visualizzati",String(filtered.length),"origin","blue"],
      ["Totale visualizzato",new Intl.NumberFormat("it-IT",{style:"currency",currency:"EUR"}).format(total),"money","green"],
      ["Metodi di pagamento",String(methods.size),"card","sand"]
    ]) {
      const card=el("article",undefined,summary);card.className="payment-summary-card "+tone;
      const symbol=el("span",undefined,card);symbol.className="payment-summary-symbol";paymentIcon(icon,symbol);
      const text=el("div",undefined,card);el("span",label,text);el("strong",value,text);
    }
    const wrap = el("div", undefined, list);
    wrap.className = "table payment-history-wrap";
    wrap.tabIndex = 0;
    wrap.setAttribute("role", "region");
    wrap.setAttribute("aria-label", "Storico pagamenti (scorrevole)");
    const t = el("table", undefined, wrap);
    t.className = "payment-history-table";
    const head = el("tr", undefined, el("thead", undefined, t));
    const titles = ["Data pagamento", "Allievo", "Corso / causale", "Metodo", "Importo", "Origine", "Azioni"];
    for (const [i,title] of titles.entries()) { const th=el("th",undefined,head);th.scope="col";th.className="ph-"+["date","student","course","method","amount","origin","actions"][i];const label=el("span",title,th);label.className="payment-column-label";paymentIcon(["calendar","user","course","card","money","origin","eye"][i],label); }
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
        paymentMethodLabel(row.metodo),
        Number.isFinite(amount)
          ? new Intl.NumberFormat("it-IT", { style: "currency", currency: "EUR" }).format(amount)
          : "Da verificare",
        row.fonte || row.origin || "Gestionale",
      ];
      const columns = ["date", "student", "course", "method", "amount", "origin"];
      for (const [i, value] of values.entries()) {
        const td = el("td", value, tr);
        td.dataset.label = titles[i];
        td.className = "ph-" + columns[i];
        if (i === 4) td.classList.add("payment-history-amount");
        if(i===3) {
          td.classList.add("payment-history-method");td.replaceChildren();
          const badge=el("span",value,td);badge.className="payment-method-badge";
          const method=String(row.metodo||"").toLowerCase();
          badge.dataset.tone=/stripe|carta|card|pos/.test(method)?"blue":/contant|cash/.test(method)?"green":/bonific|bank/.test(method)?"sand":/paypal/.test(method)?"sky":"neutral";
          paymentIcon("card",badge);
        }
        if(i===5) {td.replaceChildren();const badge=el("span",value,td);badge.className="payment-origin-badge";paymentIcon("origin",badge);}
      }
      const actions = el("td", undefined, tr);
      actions.dataset.label = "Azioni";
      actions.className = "ph-actions";
      const open=button("Vedi dettaglio",()=>detail(row),actions);
      open.className="payment-detail-button";open.setAttribute("aria-label","Vedi dettaglio pagamento di "+x.name+" del "+date);paymentIcon("eye",open);
    }
    if (!filtered.length) el("p", "Nessun pagamento trovato.", list);
  };
  const find=button("Cerca",draw,tools);find.className="payment-search-button";paymentIcon("search",find);
  const reset=button(
    "Azzera",
    () => {
      search.value = "";
      draw();
    },
    tools,
  );
  reset.className="payment-reset-button";paymentIcon("reset",reset);
  search.oninput = draw;
  search.onkeydown = (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      draw();
    }
  };
  draw();
}

export { paymentOverview, paymentsTable };
