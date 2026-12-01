// Box "Incassi manuali in contanti" nella pagina Pagamenti del docente.
import { ui } from "./state.js";
import { $, el } from "./core.js";
import {
  monthLabel,
  teacherManualCashByCourse,
  teacherManualCashDemo,
  teacherManualCashReport,
} from "../teacher-view.js";

const euro = (cents) => (cents / 100).toLocaleString("it-IT", { style: "currency", currency: "EUR" });
const COLORS = ["#0a62c2", "#0faf62", "#f09000", "#9b1237", "#6b7f95", "#8a5cc2"];
const SVG = "http://www.w3.org/2000/svg";

function svg(tag, attrs, parent) {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  parent?.append(node);
  return node;
}

function donut(parent, slices, total) {
  const chart = svg("svg", { viewBox: "0 0 120 120", role: "img", class: "tcr-donut" }, parent);
  chart.setAttribute("aria-label", "Incassi per corso: " + slices.map((s) => s.course + " " + euro(s.amount)).join(", "));
  const r = 44,
    c = 2 * Math.PI * r;
  svg("circle", { cx: 60, cy: 60, r, fill: "none", stroke: "#edf1f4", "stroke-width": 18 }, chart);
  let offset = 0;
  slices.forEach((s, i) => {
    const len = (s.amount / total) * c;
    svg(
      "circle",
      {
        cx: 60,
        cy: 60,
        r,
        fill: "none",
        stroke: COLORS[i % COLORS.length],
        "stroke-width": 18,
        "stroke-dasharray": len + " " + (c - len),
        "stroke-dashoffset": -offset,
        transform: "rotate(-90 60 60)",
      },
      chart,
    );
    offset += len;
  });
  const label = svg("text", { x: 60, y: 64, "text-anchor": "middle", class: "tcr-donut-total" }, chart);
  label.textContent = euro(total);
}

export function renderTeacherCashReport(parent = $("view")) {
  const { state, actor } = ui.snapshot;
  let report = { ...teacherManualCashReport(state, actor.id), byCourse: teacherManualCashByCourse(state, actor.id) };
  report.demo = report.count === 0;
  if (report.demo) report = { ...teacherManualCashDemo(), demo: true };
  report.months = [...report.months].reverse();
  const box = el("section", undefined, parent);
  box.className = "tcr-box";
  box.setAttribute("aria-labelledby", "tcr-title");
  const head = el("div", undefined, box);
  head.className = "tcr-head";
  const titles = el("div", undefined, head);
  const h = el("h2", "Incassi manuali in contanti", titles);
  h.id = "tcr-title";
  el(
    "p",
    "Solo i pagamenti in contanti che hai registrato tu nei tuoi corsi. Stripe, PayPal, bonifici e altri docenti sono esclusi.",
    titles,
  );
  if (report.demo) {
    const demo = el("span", "DEMO · valori ipotetici", head);
    demo.className = "tcr-demo-badge";
    const note = el(
      "p",
      "Non hai ancora registrato incassi in contanti: questi valori sono un esempio e non vengono salvati.",
      box,
    );
    note.className = "tcr-demo-note";
    note.setAttribute("role", "note");
  }

  const stats = el("div", undefined, box);
  stats.className = "tcr-stats";
  const courseCount = report.byCourse.length;
  for (const [label, value, tone] of [
    ["Totale incassato", euro(report.total), "blue"],
    ["Registrazioni", String(report.count), "green"],
    ["Corsi coinvolti", String(courseCount), "sand"],
  ]) {
    const card = el("article", undefined, stats);
    card.className = "tcr-stat " + tone;
    el("span", label, card);
    el("strong", value, card);
  }

  const body = el("div", undefined, box);
  body.className = "tcr-body";
  const details = el("div", undefined, body);
  details.className = "tcr-details";
  el("h3", "Dettagli mensili", details);
  const wrap = el("div", undefined, details);
  wrap.className = "table tcr-table-wrap";
  wrap.tabIndex = 0;
  wrap.setAttribute("role", "region");
  wrap.setAttribute("aria-label", "Dettagli mensili incassi in contanti (scorrevole)");
  const table = el("table", undefined, wrap);
  table.className = "tcr-table";
  const tr = el("tr", undefined, el("thead", undefined, table));
  for (const t of ["Mese", "Registrazioni", "Corsi", "Importo"]) el("th", t, tr).scope = "col";
  const tbody = el("tbody", undefined, table);
  for (const m of report.months) {
    const row = el("tr", undefined, tbody);
    for (const [i, v] of [monthLabel(m.month), String(m.count), String(m.courses), euro(m.amount)].entries()) {
      const td = el("td", v, row);
      td.dataset.label = ["Mese", "Registrazioni", "Corsi", "Importo"][i];
      if (i === 3) td.className = "tcr-amount";
    }
  }

  const side = el("div", undefined, body);
  side.className = "tcr-side";
  el("h3", "Incassi per corso", side);
  donut(side, report.byCourse, report.total);
  const legend = el("ul", undefined, side);
  legend.className = "tcr-legend";
  report.byCourse.forEach((c, i) => {
    const li = el("li", undefined, legend);
    const dot = el("i", undefined, li);
    dot.style.background = COLORS[i % COLORS.length];
    dot.setAttribute("aria-hidden", "true");
    el("span", c.course, li);
    el("strong", euro(c.amount) + " · " + Math.round((c.amount / report.total) * 100) + "%", li);
  });
  return box;
}
