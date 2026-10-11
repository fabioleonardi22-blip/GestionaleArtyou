// Smistamento verso la vista della sezione corrente.
import { consultationMessage } from "../consultation.js";
import { ui } from "./state.js";
import { renderContent } from "./content.js";
import { $ } from "./core.js";

function applyConsultationControls() {
  if (!ui.snapshot?.capabilities?.consultation) return;
  for (const root of [$("view"), $("toolbar"), $("detail-body")]) {
    for (const form of root.querySelectorAll("form")) {
      if (root === $("view") && ["data", "reports", "cardCheck"].includes(ui.section)) continue;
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
    $("consultation-notice").hidden = ui.snapshot?.capabilities?.consultation !== true;
    const teacher = ui.snapshot?.actor?.ruolo === "Docente";
    document.body.classList.toggle("teacher-screen", teacher);
    document.body.dataset.teacherTopic = teacher ? ui.section : "";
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
          ui.section === "overview"
            ? ["courses", "enrollments", "payments"]
            : ["courses", "enrollments", "attendance"]
        )[i % 3];
    }
    applyConsultationControls();
  }
}

export { applyConsultationControls, render };
