// Promemoria di pagamento delle quote corso scadute.
//
// Archivio: tabelle MySQL dedicate (ag_payment_reminder*), fuori dal JSON `ag_state`, perché l'idempotenza
// e l'assegnazione esclusiva dell'invio richiedono vincoli UNIQUE e UPDATE condizionati, non una revisione globale.
// Le quote restano quelle già calcolate dal gestionale (public/dues.js): qui non si crea nessuna quota,
// nessun pagamento e nessuna sessione Stripe. Il testo punta all'area riservata, dove vale il checkout esistente.
//
// Ciclo di un promemoria (colonna `status`):
//   claimed -> sending -> sent | failed | not_attempted | unknown
//   claimed -> dry_run | suppressed | cancelled
// `sent` significa "accettato dal provider", mai consegnato in casella. Un errore del provider non diventa mai `sent`.
// `failed` (rifiuto 4xx) e `not_attempted` (provider non contattato) possono ripartire in automatico, al massimo
// MAX_AUTOMATIC_ATTEMPTS volte. `unknown` (timeout/5xx/risposta non verificabile) non viene mai reinviato da solo.
import { randomUUID } from "node:crypto";
import { HttpError } from "./access.js";
import { table } from "./store.js";
import { recordStripeEvent } from "./payments.js";
import {
  MAX_AUTOMATIC_ATTEMPTS,
  NOT_DUE_REASONS,
  evaluateReminder,
  maskEmail,
  nextReminderDate,
  reminderConfig,
  reminderEmail,
  romeClock,
  scheduledSlot,
} from "./payment-reminder-rules.js";

import { REMINDER_TABLES, REMINDER_DDL } from "./payment-reminder-tables.js";
export { REMINDER_TABLES, REMINDER_DDL };

const T = {
  settings: () => table("ag_payment_reminder_settings"),
  reminders: () => table("ag_payment_reminders"),
  attempts: () => table("ag_payment_reminder_attempts"),
  audit: () => table("ag_payment_reminder_audit"),
};
const STALE_MINUTES = 15;
const OPEN = ["claimed", "failed", "not_attempted"];

export const actorLabel = (actor) => String(actor?.id || actor?.email || "sistema").slice(0, 190);

export async function auditEvent(exec, { enrollmentId, event, detail, actor, source }) {
  await exec.execute(
    `INSERT INTO ${T.audit()} (id,enrollment_id,event,detail,actor,source,created_at) VALUES (?,?,?,?,?,?,NOW(3))`,
    [randomUUID(), enrollmentId, event, detail ? String(detail).slice(0, 255) : null, actor, source],
  );
}

// ---- Impostazione per socio -------------------------------------------------------------------------------
export async function autoEnabledFor(exec, enrollmentId, cfg = reminderConfig()) {
  const [rows] = await exec.execute(
    `SELECT auto_enabled,updated_by,updated_source,updated_at FROM ${T.settings()} WHERE enrollment_id=?`,
    [enrollmentId],
  );
  return rows.length
    ? {
        enabled: Boolean(rows[0].auto_enabled),
        explicit: true,
        by: rows[0].updated_by,
        source: rows[0].updated_source,
        at: rows[0].updated_at,
      }
    : { enabled: cfg.defaultAutoEnabled, explicit: false };
}
export async function setAutoEnabled(exec, enrollmentId, enabled, { actor, source }) {
  await exec.execute(
    `INSERT INTO ${T.settings()} (enrollment_id,auto_enabled,updated_by,updated_source,updated_at) VALUES (?,?,?,?,NOW(3))
     ON DUPLICATE KEY UPDATE auto_enabled=VALUES(auto_enabled),updated_by=VALUES(updated_by),updated_source=VALUES(updated_source),updated_at=VALUES(updated_at)`,
    [enrollmentId, enabled ? 1 : 0, actor, source],
  );
  await auditEvent(exec, {
    enrollmentId,
    event: enabled ? "auto_enabled" : "auto_disabled",
    actor,
    source,
  });
  if (!enabled)
    await cancelReminders(exec, enrollmentId, {
      reason: "Promemoria automatici disattivati",
      actor,
      source,
      onlyTrigger: "auto",
    });
}

// ---- Assegnazione esclusiva (claim) ------------------------------------------------------------------------
// Il record si crea con INSERT: la chiave UNIQUE decide chi vince quando due processi partono insieme.
// Chi perde non invia. Un record `failed`/`not_attempted` (o `claimed` rimasto fermo) si riassegna con un
// UPDATE condizionato allo stato: solo un processo ottiene affectedRows=1.
export async function claimReminder(exec, spec) {
  const id = randomUUID(),
    token = randomUUID();
  try {
    await exec.execute(
      `INSERT INTO ${T.reminders()}
       (id,idempotency_key,enrollment_id,user_id,period,slot,trigger_kind,delivery_mode,status,amount_cents,recipient_masked,
        claim_token,claimed_at,attempt_count,actor,source,scheduled_for,created_at,updated_at)
       VALUES (?,?,?,?,?,?,?,?,'claimed',?,?,?,NOW(3),0,?,?,?,NOW(3),NOW(3))`,
      [
        id,
        spec.key,
        spec.enrollmentId,
        spec.userId || null,
        spec.period,
        spec.slot,
        spec.trigger,
        spec.mode,
        spec.amountCents ?? null,
        spec.recipientMasked || null,
        token,
        spec.actor,
        spec.source,
        spec.scheduledFor || null,
      ],
    );
    return { claimed: true, id, token };
  } catch (error) {
    if (error?.code !== "ER_DUP_ENTRY") throw error;
  }
  const [rows] = await exec.execute(
    `SELECT id,status,attempt_count,provider_id,status_reason FROM ${T.reminders()} WHERE idempotency_key=?`,
    [spec.key],
  );
  const existing = rows[0];
  if (!existing) return { claimed: false, existing: null };
  const retryable =
    spec.trigger === "auto" &&
    ["failed", "not_attempted"].includes(existing.status) &&
    existing.attempt_count < MAX_AUTOMATIC_ATTEMPTS;
  const [update] = await exec.execute(
    `UPDATE ${T.reminders()} SET status='claimed',claim_token=?,claimed_at=NOW(3),updated_at=NOW(3),completed_at=NULL,status_reason=NULL
     WHERE id=? AND attempt_count<? AND (
       (?=1 AND status IN ('failed','not_attempted'))
       OR (status='claimed' AND claimed_at < NOW(3) - INTERVAL ${STALE_MINUTES} MINUTE))`,
    [token, existing.id, MAX_AUTOMATIC_ATTEMPTS, retryable ? 1 : 0],
  );
  if (update.affectedRows === 1) return { claimed: true, id: existing.id, token, reclaimed: true };
  return { claimed: false, existing };
}

// Un invio fermo in `sending` da troppo tempo ha forse raggiunto il provider: da verificare, mai reinviato.
export async function expireStaleSending(exec) {
  const [r] = await exec.execute(
    `UPDATE ${T.reminders()} SET status='unknown',status_reason='Esito non confermato: verifica nel provider prima di reinviare',
       completed_at=NOW(3),updated_at=NOW(3)
     WHERE status='sending' AND updated_at < NOW(3) - INTERVAL ${STALE_MINUTES} MINUTE`,
  );
  return r.affectedRows;
}

async function transition(exec, claim, from, to, fields = {}) {
  const sets = ["status=?", "updated_at=NOW(3)"],
    values = [to];
  const terminal = !["claimed", "sending"].includes(to);
  if (terminal) sets.push("completed_at=NOW(3)");
  for (const [column, value] of Object.entries(fields)) {
    sets.push(column + "=?");
    values.push(value ?? null);
  }
  const [r] = await exec.execute(
    `UPDATE ${T.reminders()} SET ${sets.join(",")} WHERE id=? AND claim_token=? AND status=?`,
    [...values, claim.id, claim.token, from],
  );
  return r.affectedRows === 1;
}

async function finishAttempt(exec, attemptId, outcome, extra = {}) {
  await exec.execute(
    `UPDATE ${T.attempts()} SET outcome=?,provider_id=?,provider_http_status=?,note=?,finished_at=NOW(3) WHERE id=?`,
    [
      outcome,
      extra.providerId || null,
      extra.httpStatus ?? null,
      extra.note ? String(extra.note).slice(0, 255) : null,
      attemptId,
    ],
  );
}

// ---- Invio ----------------------------------------------------------------------------------------------
// Dopo il claim: ricontrollo dei dati su stato fresco, passaggio atomico a `sending`, chiamata al provider,
// esito registrato. Nessun errore del provider produce `sent`.
export async function deliverReminder(deps, claim, spec) {
  const { exec, readState, send, cfg } = deps;
  const actor = spec.actor,
    source = spec.source;
  const [bump] = await exec.execute(
    `UPDATE ${T.reminders()} SET attempt_count=attempt_count+1,updated_at=NOW(3) WHERE id=? AND claim_token=? AND status='claimed'`,
    [claim.id, claim.token],
  );
  if (bump.affectedRows !== 1) return { status: "aborted", reason: "Promemoria non più disponibile" };
  const [[{ attempt_count: attemptNo }]] = await exec.execute(
    `SELECT attempt_count FROM ${T.reminders()} WHERE id=?`,
    [claim.id],
  );
  const attemptId = randomUUID();
  await exec.execute(
    `INSERT INTO ${T.attempts()} (id,reminder_id,attempt_no,delivery_mode,outcome,actor,source,started_at)
     VALUES (?,?,?,?, 'started',?,?,NOW(3))`,
    [attemptId, claim.id, attemptNo, spec.mode, actor, source],
  );
  const suppress = async (reason, outcome = "suppressed") => {
    await transition(exec, claim, "claimed", outcome, { status_reason: reason });
    await finishAttempt(exec, attemptId, outcome, { note: reason });
    return { status: outcome, reason };
  };
  try {
    // 1) Ricontrollo su stato fresco: socio, email, importo, quota, interruttore del socio.
    const { state } = await readState();
    const now = deps.now ? deps.now() : new Date();
    const clock = romeClock(now);
    const setting = await autoEnabledFor(exec, spec.enrollmentId, cfg);
    const check = evaluateReminder(state, spec.enrollmentId, {
      today: clock.date,
      autoEnabled: setting.enabled,
      trigger: spec.trigger,
    });
    if (spec.period !== clock.period) return await suppress("Periodo scaduto: il mese è cambiato");
    if (!check.eligible) return await suppress(check.reasons.map((r) => r.label).join("; ") || "Non idoneo");
    if (cfg.mode === "live" && spec.mode === "live") {
      if (cfg.allowlist.length && !cfg.allowlist.includes(check.email.toLowerCase()))
        return await suppress("Destinatario fuori dall'elenco consentito (PAYMENT_REMINDERS_ALLOWLIST)");
    } else if (spec.mode === "live")
      return await suppress(
        "Invio reale non più attivo: " + (cfg.liveBlockedReason || "configurazione cambiata"),
      );
    // 2) Simulazione: registra l'esito, nessun contatto con il provider.
    if (spec.mode !== "live") {
      await transition(exec, claim, "claimed", "dry_run", {
        amount_cents: check.amountCents,
        status_reason: "Simulazione: nessuna email inviata",
      });
      await finishAttempt(exec, attemptId, "dry_run", { note: "Simulazione: nessuna email inviata" });
      return { status: "dry_run", amountCents: check.amountCents };
    }
    // 3) Passaggio atomico: se un pagamento ha annullato il promemoria nel frattempo, lo si perde qui.
    const moved = await transition(exec, claim, "claimed", "sending", { amount_cents: check.amountCents });
    if (!moved) {
      await finishAttempt(exec, attemptId, "cancelled", { note: "Annullato prima dell'invio" });
      return { status: "cancelled", reason: "Annullato prima dell'invio" };
    }
    const mail = reminderEmail({
      name: check.user.nome,
      courseName: check.course?.nome,
      amountCents: check.amountCents,
      period: check.period,
      dueDate: check.dueDate,
      link: deps.link || process.env.APP_ORIGIN || "",
    });
    let delivery;
    try {
      delivery = await send({ to: check.email, subject: mail.subject, text: mail.text, id: claim.id });
      if (!delivery?.id) throw Object.assign(new Error("Esito non verificabile"), { unverifiable: true });
    } catch (error) {
      const http = Number.isInteger(error?.providerStatus) ? error.providerStatus : null;
      const outcome = error?.notAttempted
        ? "not_attempted"
        : http !== null && http >= 400 && http < 500
          ? "failed"
          : "unknown";
      const note =
        outcome === "not_attempted"
          ? "Invio non tentato: configurazione email incompleta"
          : outcome === "failed"
            ? "Rifiutato dal provider (HTTP " + http + ")"
            : "Esito non confermato: verifica nel provider prima di reinviare";
      await transition(exec, claim, "sending", outcome, { status_reason: note });
      await finishAttempt(exec, attemptId, outcome, { note, httpStatus: http });
      return { status: outcome, reason: note };
    }
    await transition(exec, claim, "sending", "sent", {
      provider_id: delivery.id,
      status_reason: "Accettata dal provider; consegna non certificata",
    });
    await finishAttempt(exec, attemptId, "sent", { providerId: delivery.id });
    return { status: "sent", providerId: delivery.id, amountCents: check.amountCents };
  } catch (error) {
    // Errore interno prima dell'invio (database, stato illeggibile): nulla è partito, il record resta riprovabile.
    const note = "Errore interno prima dell'invio";
    await transition(exec, claim, "claimed", "not_attempted", { status_reason: note }).catch(() => {});
    await finishAttempt(exec, attemptId, "not_attempted", { note }).catch(() => {});
    console.error("[payment-reminders] errore interno", { code: error?.code, name: error?.name });
    return { status: "not_attempted", reason: note };
  }
}

// ---- Annullamento --------------------------------------------------------------------------------------
// Richiamato dal webhook Stripe (nella stessa transazione del pagamento) e dopo ogni registrazione di pagamento.
// Non tocca i record già in `sending`: quelli sono dal provider e restano tracciati.
export async function cancelReminders(exec, enrollmentId, { reason, actor, source, onlyTrigger }) {
  const [r] = await exec.execute(
    `UPDATE ${T.reminders()} SET status='cancelled',status_reason=?,completed_at=NOW(3),updated_at=NOW(3)
     WHERE enrollment_id=? AND status IN ('claimed','failed','not_attempted') ${onlyTrigger ? "AND trigger_kind=?" : ""}`,
    [String(reason).slice(0, 255), enrollmentId, ...(onlyTrigger ? [onlyTrigger] : [])],
  );
  if (r.affectedRows)
    await auditEvent(exec, {
      enrollmentId,
      event: "cancelled",
      detail: `${r.affectedRows} promemoria annullati: ${reason}`,
      actor,
      source,
    });
  return r.affectedRows;
}

// Webhook Stripe: registra il pagamento (idempotente, lib/payments.js) e, solo se è stato davvero registrato,
// annulla i promemoria aperti dell'iscrizione. Con `connection` di mutate() i due passaggi sono una sola transazione.
export async function recordStripeEventAndCancelReminders(state, event, exec, hooks = {}) {
  const recorded = recordStripeEvent(state, event, process.env, hooks);
  if (recorded) {
    const checkout = (state.checkouts || []).find((c) => c.stripeSession === event.data.object.id);
    if (checkout?.enrollment)
      await cancelReminders(exec, checkout.enrollment, {
        reason: "Pagamento confermato da Stripe",
        actor: "stripe",
        source: "webhook",
      });
  }
  return recorded;
}

// Riconciliazione: annulla i promemoria aperti di iscrizioni non più idonee (pagate, condonate, socio disattivato...).
export async function reconcileOpenReminders(
  exec,
  state,
  { today, actor = "sistema", source = "reconcile", cfg },
) {
  const [open] = await exec.execute(
    `SELECT DISTINCT enrollment_id FROM ${T.reminders()} WHERE status IN ('claimed','failed','not_attempted')`,
  );
  let cancelled = 0;
  for (const { enrollment_id: id } of open) {
    const setting = await autoEnabledFor(exec, id, cfg);
    const check = evaluateReminder(state, id, { today, autoEnabled: true, trigger: "manual" });
    if (!check.eligible)
      cancelled += await cancelReminders(exec, id, {
        reason: check.reasons.map((r) => r.label).join("; ") || "Non idoneo",
        actor,
        source,
      });
    else if (!setting.enabled)
      cancelled += await cancelReminders(exec, id, {
        reason: "Promemoria automatici disattivati",
        actor,
        source,
        onlyTrigger: "auto",
      });
  }
  return cancelled;
}

// ---- Scheduler ------------------------------------------------------------------------------------------
// Pensato per un cron esterno (Railway cron) ogni giorno: decide da solo se oggi, a Roma, è un giorno di promemoria.
// Più esecuzioni nello stesso giorno, anche sovrapposte, sono sicure: vince il vincolo UNIQUE.
export async function runScheduledReminders(deps) {
  const { exec, readState, now = () => new Date() } = deps;
  const cfg = deps.cfg || reminderConfig();
  const summary = {
    mode: cfg.mode,
    skipped: null,
    eligible: 0,
    sent: 0,
    dry_run: 0,
    suppressed: 0,
    failed: 0,
    other: 0,
    duplicates: 0,
    ineligible: {},
  };
  if (!cfg.enabled) return { ...summary, skipped: "kill_switch" };
  const clock = romeClock(now());
  const slot = scheduledSlot(clock);
  const { state } = await readState();
  await expireStaleSending(exec);
  summary.cancelled = await reconcileOpenReminders(exec, state, { today: clock.date, source: "cron", cfg });
  if (!slot) return { ...summary, skipped: "not_a_reminder_day", clock };
  const settings = new Map();
  const [rows] = await exec.execute(`SELECT enrollment_id,auto_enabled FROM ${T.settings()}`);
  for (const r of rows) settings.set(r.enrollment_id, Boolean(r.auto_enabled));
  for (const enrollment of state.enrollments || []) {
    const autoEnabled = settings.has(enrollment.id) ? settings.get(enrollment.id) : cfg.defaultAutoEnabled;
    const check = evaluateReminder(state, enrollment.id, { today: clock.date, autoEnabled, trigger: "auto" });
    if (!check.eligible) {
      const code = check.reasons[0]?.code || "unknown";
      summary.ineligible[code] = (summary.ineligible[code] || 0) + 1;
      continue;
    }
    if (cfg.mode === "live" && cfg.allowlist.length && !cfg.allowlist.includes(check.email.toLowerCase())) {
      summary.ineligible.not_allowlisted = (summary.ineligible.not_allowlisted || 0) + 1;
      continue;
    }
    summary.eligible++;
    const spec = {
      key: `auto:${enrollment.id}:${slot.period}:${slot.slot}:${cfg.mode}`,
      enrollmentId: enrollment.id,
      userId: check.user.id,
      period: slot.period,
      slot: slot.slot,
      trigger: "auto",
      mode: cfg.mode,
      amountCents: check.amountCents,
      recipientMasked: maskEmail(check.email),
      actor: "sistema",
      source: "cron",
      scheduledFor: slot.date,
    };
    const claim = await claimReminder(exec, spec);
    if (!claim.claimed) {
      summary.duplicates++;
      continue;
    }
    const result = await deliverReminder({ ...deps, cfg, now }, claim, spec);
    const bucket = ["sent", "dry_run", "suppressed", "failed"].includes(result.status)
      ? result.status
      : "other";
    summary[bucket]++;
  }
  return { ...summary, clock };
}

// ---- Invio manuale (amministratore) --------------------------------------------------------------------
const REQUEST_ID = /^[A-Za-z0-9-]{16,64}$/;
export async function requestManualReminder(deps, { enrollmentId, requestId, actor }) {
  const { exec, readState } = deps;
  const cfg = deps.cfg || reminderConfig();
  if (!REQUEST_ID.test(String(requestId || "")))
    throw new HttpError(400, "Richiesta non valida: ricarica la pagina");
  const { state } = await readState();
  const clock = romeClock(deps.now ? deps.now() : new Date());
  const check = evaluateReminder(state, enrollmentId, { today: clock.date, trigger: "manual" });
  if (!check.eligible)
    throw new HttpError(
      409,
      "Promemoria non inviabile: " + (check.reasons.map((r) => r.label).join("; ") || "dati da verificare"),
    );
  const [recent] = await exec.execute(
    `SELECT id FROM ${T.reminders()} WHERE enrollment_id=? AND period=? AND trigger_kind='manual' AND delivery_mode=?
       AND status IN ('claimed','sending','sent','unknown') AND created_at > NOW(3) - INTERVAL 12 HOUR LIMIT 1`,
    [enrollmentId, clock.period, cfg.mode],
  );
  const spec = {
    key: `manual:${enrollmentId}:${requestId}:${cfg.mode}`,
    enrollmentId,
    userId: check.user.id,
    period: clock.period,
    slot: "manual",
    trigger: "manual",
    mode: cfg.mode,
    amountCents: check.amountCents,
    recipientMasked: maskEmail(check.email),
    actor: actorLabel(actor),
    source: "admin",
    scheduledFor: clock.date,
  };
  const [existing] = await exec.execute(
    `SELECT status,status_reason FROM ${T.reminders()} WHERE idempotency_key=?`,
    [spec.key],
  );
  if (existing.length)
    return { status: existing[0].status, reason: existing[0].status_reason, duplicate: true, mode: cfg.mode };
  if (recent.length)
    throw new HttpError(409, "Un promemoria manuale è già stato richiesto nelle ultime 12 ore");
  await auditEvent(exec, {
    enrollmentId,
    event: "manual_requested",
    detail: "modalità " + cfg.mode,
    actor: spec.actor,
    source: "admin",
  });
  const claim = await claimReminder(exec, spec);
  if (!claim.claimed)
    return { status: claim.existing?.status || "duplicate", duplicate: true, mode: cfg.mode };
  const result = await deliverReminder({ ...deps, cfg }, claim, spec);
  return { ...result, mode: cfg.mode };
}

// ---- Vista amministratore -------------------------------------------------------------------------------
const STATUS_LABELS = {
  claimed: "In coda",
  sending: "In invio",
  sent: "Inviato al provider",
  failed: "Rifiutato dal provider",
  not_attempted: "Non tentato",
  unknown: "Esito da verificare",
  dry_run: "Simulato (nessuna email)",
  suppressed: "Non inviato (non idoneo)",
  cancelled: "Annullato",
};
const iso = (d) => (d instanceof Date ? d.toISOString() : d ? String(d) : null);

export async function reminderOverview(deps, enrollmentId) {
  const { exec, readState } = deps;
  const cfg = deps.cfg || reminderConfig();
  const clock = romeClock(deps.now ? deps.now() : new Date());
  const { state } = await readState();
  const setting = await autoEnabledFor(exec, enrollmentId, cfg);
  const check = evaluateReminder(state, enrollmentId, {
    today: clock.date,
    autoEnabled: setting.enabled,
    trigger: "auto",
  });
  const manual = evaluateReminder(state, enrollmentId, { today: clock.date, trigger: "manual" });
  const [reminders] = await exec.execute(
    `SELECT id,period,slot,trigger_kind,delivery_mode,status,status_reason,amount_cents,recipient_masked,attempt_count,provider_id,actor,source,created_at,completed_at
     FROM ${T.reminders()} WHERE enrollment_id=? ORDER BY created_at DESC LIMIT 30`,
    [enrollmentId],
  );
  const [events] = await exec.execute(
    `SELECT event,detail,actor,source,created_at FROM ${T.audit()} WHERE enrollment_id=? ORDER BY created_at DESC LIMIT 30`,
    [enrollmentId],
  );
  const history = [
    ...reminders.map((r) => ({
      kind: "reminder",
      id: r.id,
      at: iso(r.created_at),
      completedAt: iso(r.completed_at),
      status: r.status,
      label: STATUS_LABELS[r.status] || r.status,
      reason: r.status_reason,
      period: r.period,
      slot: r.slot,
      trigger: r.trigger_kind,
      mode: r.delivery_mode,
      amountCents: r.amount_cents,
      recipient: r.recipient_masked,
      attempts: r.attempt_count,
      actor: r.actor,
      source: r.source,
    })),
    ...events.map((e) => ({
      kind: "event",
      at: iso(e.created_at),
      event: e.event,
      detail: e.detail,
      actor: e.actor,
      source: e.source,
    })),
  ]
    .sort((a, b) => String(b.at).localeCompare(String(a.at)))
    .slice(0, 40);
  const [handled] = await exec.execute(
    `SELECT 1 FROM ${T.reminders()} WHERE enrollment_id=? AND period=? AND slot=? AND trigger_kind='auto'
       AND status NOT IN ('cancelled','failed','not_attempted') LIMIT 1`,
    [enrollmentId, clock.period, String(clock.day).padStart(2, "0")],
  );
  const nextDate =
    cfg.enabled && setting.enabled && check.eligible ? nextReminderDate(clock, handled.length > 0) : null;
  return {
    today: clock.date,
    period: check.period,
    amountDueCents: check.amountCents,
    totalCents: check.totalCents,
    dueDate: check.dueDate,
    paymentStatus: check.paymentStatus,
    eligibleAuto: check.eligible,
    eligibleManual: manual.eligible,
    reasons: manual.eligible ? check.reasons : manual.reasons,
    autoEnabled: setting.enabled,
    autoSetting: { explicit: setting.explicit, by: setting.by || null, at: iso(setting.at) },
    nextReminderDate: nextDate,
    recipient: check.email ? maskEmail(check.email) : null,
    system: {
      killSwitchOn: !cfg.enabled,
      mode: cfg.mode,
      note: cfg.liveBlockedReason,
    },
    history,
  };
}
