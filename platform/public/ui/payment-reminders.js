// Sezione «Promemoria di pagamento» nel dettaglio iscrizione. Solo amministratori: il server la rifiuta agli altri ruoli,
// qui si evita soltanto di mostrarla. Tutti i valori arrivano da GET /api/payment-reminders/:iscrizione.
import { ui } from "./state.js";
import { api, el, money } from "./core.js";

const dateLabel = (value) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value || "")
    ? new Date(value + "T12:00:00Z").toLocaleDateString("it-IT", {
        day: "2-digit",
        month: "long",
        year: "numeric",
        timeZone: "UTC",
      })
    : "—";
const monthLabel = (period) =>
  /^\d{4}-\d{2}$/.test(period || "")
    ? new Date(period + "-01T12:00:00Z").toLocaleDateString("it-IT", {
        month: "long",
        year: "numeric",
        timeZone: "UTC",
      })
    : "—";
const stamp = (iso) =>
  iso
    ? new Date(iso).toLocaleString("it-IT", {
        timeZone: "Europe/Rome",
        dateStyle: "short",
        timeStyle: "short",
      })
    : "—";
const SOURCES = {
  cron: "automatico",
  admin: "amministratore",
  webhook: "Stripe",
  payment: "pagamento registrato",
  reconcile: "controllo",
};
const EVENTS = {
  auto_enabled: "Promemoria automatici attivati",
  auto_disabled: "Promemoria automatici disattivati",
  manual_requested: "Invio manuale richiesto",
  cancelled: "Promemoria annullati",
};
const requestId = () =>
  globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2, 14);

export const canManageReminders = () => ui.snapshot?.actor?.ruolo === "Amministratore";

export function renderReminderSection(parent, enrollment) {
  if (!canManageReminders()) return null;
  const section = el("section", undefined, parent);
  section.className = "pay-reminders";
  section.dataset.testid = "payment-reminders";
  el("h4", "Promemoria di pagamento", section);
  const body = el("div", "Caricamento…", section);
  // Un identificativo per apertura della finestra: un doppio clic non può generare due invii.
  let pendingRequest = requestId();
  const draw = (overview, message) => {
    body.replaceChildren();
    if (message) {
      const m = el("p", message, body);
      m.className = "pay-reminders-message";
      m.setAttribute("role", "status");
    }
    if (overview.system.mode !== "live") {
      const banner = el(
        "p",
        overview.system.killSwitchOn
          ? "Promemoria spenti a livello globale: nessuna email viene inviata, le azioni vengono solo registrate come simulazione."
          : "Modalità prova: nessuna email viene inviata, le azioni vengono solo registrate come simulazione.",
        body,
      );
      banner.className = "pay-reminders-banner";
    }
    const facts = el("dl", undefined, body);
    facts.className = "pay-detail-facts";
    const fact = (label, value) => {
      const row = el("div", undefined, facts);
      el("dt", label, row);
      el("dd", value, row);
    };
    fact("Mese corrente", monthLabel(overview.period));
    fact("Importo dovuto", overview.amountDueCents ? money(overview.amountDueCents) : "Nessuno");
    fact("Stato del pagamento", overview.paymentStatus);
    fact("Destinatario", overview.recipient || "Email non valida");
    fact(
      "Promemoria automatici",
      overview.autoEnabled
        ? "Attivi"
        : overview.autoSetting?.explicit
          ? "Disattivati"
          : "Disattivati (da attivare)",
    );
    fact(
      "Prossimo promemoria",
      overview.nextReminderDate ? dateLabel(overview.nextReminderDate) : "Nessuno previsto",
    );
    if (overview.reasons.length) {
      const why = el("p", "Non inviabile: " + overview.reasons.map((r) => r.label).join("; "), body);
      why.className = "pay-detail-note";
    }
    const actions = el("div", undefined, body);
    actions.className = "pay-detail-actions";
    const send = el("button", "Invia promemoria ora", actions);
    send.type = "button";
    send.className = "pay-primary-button";
    send.disabled = !overview.eligibleManual;
    send.onclick = async () => {
      const real = overview.system.mode === "live";
      if (
        !confirm(
          (real ? "Inviare ora un’email di sollecito a " : "Registrare una simulazione di invio per ") +
            (overview.recipient || "il socio") +
            " per " +
            money(overview.amountDueCents) +
            "?" +
            (real ? "" : "\nNessuna email verrà spedita."),
        )
      )
        return;
      send.disabled = true;
      try {
        const out = await api("payment-reminders/send", {
          enrollment: enrollment.id,
          requestId: pendingRequest,
        });
        pendingRequest = requestId();
        const r = out.result;
        draw(
          out.overview,
          r.duplicate
            ? "Richiesta già elaborata."
            : r.status === "sent"
              ? "Email accettata dal servizio di invio."
              : r.status === "dry_run"
                ? "Simulazione registrata: nessuna email inviata."
                : r.status === "suppressed" || r.status === "cancelled"
                  ? "Non inviata: " + (r.reason || "non più idonea")
                  : "Invio non riuscito: " + (r.reason || r.status),
        );
      } catch (error) {
        send.disabled = false;
        const m = el("p", error.message, body);
        m.className = "pay-form-error";
        m.setAttribute("role", "alert");
      }
    };
    const toggle = el(
      "button",
      overview.autoEnabled ? "Disattiva promemoria automatici" : "Attiva promemoria automatici",
      actions,
    );
    toggle.type = "button";
    toggle.className = "pay-link-button";
    toggle.onclick = async () => {
      toggle.disabled = true;
      try {
        draw(
          await api("payment-reminders/auto", { enrollment: enrollment.id, enabled: !overview.autoEnabled }),
          overview.autoEnabled ? "Promemoria automatici disattivati." : "Promemoria automatici attivati.",
        );
      } catch (error) {
        toggle.disabled = false;
        const m = el("p", error.message, body);
        m.className = "pay-form-error";
        m.setAttribute("role", "alert");
      }
    };
    const history = el("div", undefined, body);
    history.className = "pay-reminders-history";
    el("h5", "Storico promemoria", history);
    if (!overview.history.length)
      el("p", "Nessun promemoria registrato.", history).className = "pay-detail-note";
    for (const h of overview.history) {
      const item = el("article", undefined, history);
      item.className = "pay-history-item";
      const text = el("div", undefined, item);
      if (h.kind === "event") {
        el("strong", EVENTS[h.event] || h.event, text);
        if (h.detail) el("span", h.detail, text);
      } else {
        el(
          "strong",
          h.label +
            (h.amountCents ? " · " + money(h.amountCents) : "") +
            (h.trigger === "manual"
              ? " · manuale"
              : " · " + (h.slot === "manual" ? "" : "giorno " + Number(h.slot))),
          text,
        );
        if (h.reason) el("span", h.reason, text);
        el(
          "small",
          (h.mode === "live" ? "Invio reale" : "Simulazione") + " · tentativi: " + h.attempts,
          text,
        );
      }
      el(
        "small",
        stamp(h.at) +
          " · " +
          (h.actor === "sistema" ? "sistema" : h.actor) +
          " (" +
          (SOURCES[h.source] || h.source) +
          ")",
        text,
      );
    }
  };
  api("payment-reminders/" + encodeURIComponent(enrollment.id))
    .then((overview) => draw(overview))
    .catch((error) => {
      body.textContent = "Promemoria non disponibili: " + error.message;
    });
  return section;
}
