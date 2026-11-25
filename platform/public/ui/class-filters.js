// Filtri cliccabili per categoria (anni di improvvisazione, amatori, teatro…) e per classe,
// nelle pagine Utenti e Corsi dell'amministrazione.
import { CATEGORIES, courseCategory, userGroups } from "../class-groups.js";
import { ui } from "./state.js";
import { el } from "./core.js";

const visibleCourses = () => (ui.snapshot.state.courses || []).filter((c) => !c.cestinato);

// Disegna la barra e restituisce le righe filtrate.
export function applyClassFilters(view, section, rows, redraw) {
  const active = ui.listCategory[section] || "";
  const groupsOf =
    section === "users"
      ? (r) => userGroups(ui.snapshot.state, r).categories
      : (r) => new Set([courseCategory(r).key]);
  const counts = new Map(CATEGORIES.map(([k]) => [k, 0]));
  for (const r of rows) for (const k of groupsOf(r)) counts.set(k, (counts.get(k) || 0) + 1);

  const bar = el("div", undefined, view);
  bar.className = "course-legend class-filter-bar";
  bar.setAttribute("role", "group");
  bar.setAttribute("aria-label", "Filtra per categoria");
  const chip = (key, label, count) => {
    const b = el("button", undefined, bar);
    b.type = "button";
    b.className = "course-legend-item class-chip " + (key || "all") + (active === key ? " active" : "");
    b.setAttribute("aria-pressed", String(active === key));
    el("i", "", b);
    el("span", label, b);
    el("b", String(count), b).className = "class-chip-count";
    b.onclick = () => {
      ui.listCategory[section] = active === key ? "" : key;
      if (section === "users") ui.usersClass = "";
      redraw();
    };
  };
  chip("", section === "users" ? "Tutti" : "Tutti i corsi", rows.length);
  for (const [key, label] of CATEGORIES) chip(key, label, counts.get(key) || 0);

  let filtered = active ? rows.filter((r) => groupsOf(r).has(active)) : rows;

  if (section === "users") {
    const classes = visibleCourses()
      .filter((c) => !active || courseCategory(c).key === active)
      .sort((a, b) => String(a.nome).localeCompare(String(b.nome), "it"));
    const label = el("label", "Classe", bar);
    label.className = "class-select";
    const select = el("select", undefined, label);
    el("option", "Tutte le classi", select).value = "";
    for (const c of classes)
      el(
        "option",
        c.nome + (c.sede ? " · " + c.sede : "") + (c.giorni ? " · " + c.giorni : ""),
        select,
      ).value = c.id;
    if (!classes.some((c) => c.id === ui.usersClass)) ui.usersClass = "";
    select.value = ui.usersClass;
    select.onchange = () => {
      ui.usersClass = select.value;
      redraw();
    };
    if (ui.usersClass)
      filtered = filtered.filter((u) =>
        userGroups(ui.snapshot.state, u).courses.some((c) => c.id === ui.usersClass),
      );
  }
  if (active || (section === "users" && ui.usersClass)) {
    const note = el("p", undefined, view);
    note.className = "class-filter-note";
    const course = visibleCourses().find((c) => c.id === ui.usersClass);
    note.textContent =
      filtered.length +
      (section === "users" ? " utenti" : " corsi") +
      " · " +
      (course ? course.nome : CATEGORIES.find(([k]) => k === active)?.[1] || "");
  }
  return filtered;
}
