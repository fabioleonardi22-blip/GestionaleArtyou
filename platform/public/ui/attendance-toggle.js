// Casella presenza a tre stati, condivisa da "Presenze" e dalla scheda corso del docente.
// Un clic passa da neutra (trasparente) a Presente (verde), poi Assente (giallo ocra), poi di nuovo neutra.
import { button, write } from "./core.js";

export function nextAttendance(value) {
  return value === null ? true : value === true ? false : null;
}

export function attendanceToggle(cell, { lesson, enrollment, mark, name, dateLabel }) {
  const value = mark?.presente === true ? true : mark?.presente === false ? false : null;
  const label = value === true ? "Presente" : value === false ? "Assente" : "Non compilata";
  const control = button(
    value === true ? "✓" : value === false ? "×" : "",
    async () => {
      const wrap = control.closest("[data-attendance-scroll]");
      const key = wrap?.dataset.attendanceScroll;
      const left = wrap?.scrollLeft || 0,
        top = window.scrollY;
      await write("attendance", {
        lezione: lesson.id,
        iscrizione: enrollment.id,
        presente: nextAttendance(value),
      });
      // Dopo il ricaricamento la tabella viene ridisegnata: si torna allo stesso punto.
      const again = key && document.querySelector('[data-attendance-scroll="' + CSS.escape(key) + '"]');
      if (again) again.scrollLeft = left;
      window.scrollTo({ top });
    },
    cell,
  );
  control.className =
    "attendance-mark " + (value === true ? "mark-present" : value === false ? "mark-absent" : "mark-empty");
  control.title = label + " · " + name + " · " + dateLabel;
  control.setAttribute("aria-label", control.title + ". Clic per cambiare");
  control.setAttribute("aria-pressed", value === null ? "false" : "true");
  return control;
}

export function attendanceLegend(parent, el) {
  const legend = el("div", undefined, parent);
  legend.className = "attendance-legend";
  for (const [cls, symbol, text] of [
    ["mark-present", "✓", "Presente"],
    ["mark-absent", "×", "Assente"],
    ["mark-empty", "", "Non compilata"],
  ]) {
    const item = el("span", undefined, legend);
    el("i", symbol, item).className = "attendance-mark " + cls;
    item.append(text);
  }
  return legend;
}
