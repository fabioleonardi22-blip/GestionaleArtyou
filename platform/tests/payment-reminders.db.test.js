// Test su MySQL vero dei promemoria di pagamento: idempotenza, claim concorrenti, annullamento, esiti del provider.
// Si esegue solo con TEST_DATABASE_URL verso un database VUOTO e usa e getta (vedi tests/relational.db.test.js).
// Non invia email: il provider è sempre un finto `send`.
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const url = process.env.TEST_DATABASE_URL;
const skip = url ? false : "TEST_DATABASE_URL non impostata";
let store, R, rules, tables;
const NOW = new Date("2026-12-05T09:30:00Z"); // 5 dicembre, 10:30 a Roma
const liveEnv = {
  PAYMENT_REMINDERS_ENABLED: "true",
  PAYMENT_REMINDERS_DEFAULT_ENABLED: "true",
  PAYMENT_REMINDERS_MODE: "live",
  EMAIL_DELIVERY_ENABLED: "true",
  RESEND_API_KEY: "test-not-a-key",
  EMAIL_FROM: "noreply@example.test",
};
// Le suite esistenti provano l'invio: includono le iscrizioni esplicitamente. Il default opt-in ha test dedicati.
const dryEnv = { PAYMENT_REMINDERS_ENABLED: "true", PAYMENT_REMINDERS_DEFAULT_ENABLED: "true" };

const baseState = (mutateState) => {
  const state = {
    users: [
      { id: "m1", nome: "Socio Uno", email: "m1@example.test", ruolo: "Membro" },
      { id: "m2", nome: "Socio Due", email: "m2@example.test", ruolo: "Membro" },
    ],
    courses: [
      {
        id: "c1",
        nome: "Teatro",
        docente: "t",
        stato: "Pubblicato",
        inizio: "2026-10-01",
        fine: "2027-06-30",
      },
    ],
    enrollments: ["e1", "e2"].map((id, i) => ({
      id,
      utente: "m" + (i + 1),
      corso: "c1",
      piano: "Mensile",
      inizio: "2026-10-01",
      scadenze: [
        { data: "2026-11-01", importo: 50 },
        { data: "2026-12-01", importo: 50 },
      ],
    })),
    payments: [],
    checkouts: [],
    memberships: [],
    webhookEvents: [],
  };
  mutateState?.(state);
  return state;
};
const deps = (state, { send, env = dryEnv, now = NOW } = {}) => ({
  exec: store.db(),
  readState: async () => ({ state: structuredClone(state), revision: 1 }),
  send: send || (async () => assert.fail("nessuna email deve partire")),
  cfg: rules.reminderConfig(env),
  now: () => now,
});
const okSender = () => {
  const calls = [];
  const send = async (mail) => {
    calls.push(mail);
    return { id: "re_" + calls.length };
  };
  return { send, calls };
};
const rows = async (where = "1=1", params = []) =>
  (
    await store.db().query(`SELECT * FROM ag_payment_reminders WHERE ${where} ORDER BY created_at`, params)
  )[0];

before(async () => {
  if (skip) return;
  process.env.DATABASE_URL = url;
  delete process.env.AUTOMATIC_BACKUPS_ENABLED;
  delete process.env.BACKUP_ENCRYPTION_KEY;
  store = await import("../lib/store.js");
  R = await import("../lib/payment-reminders.js");
  rules = await import("../lib/payment-reminder-rules.js");
  tables = await import("../lib/payment-reminder-tables.js");
  const db = store.db();
  for (const t of tables.REMINDER_TABLES) await db.query("DROP TABLE IF EXISTS " + t);
  for (const sql of tables.REMINDER_DDL) await db.query(sql);
  // migrazione idempotente
  for (const sql of tables.REMINDER_DDL) await db.query(sql);
  await db.query("DROP TABLE IF EXISTS ag_state");
  await db.query(
    "CREATE TABLE ag_state (id INT PRIMARY KEY, revision BIGINT NOT NULL, payload JSON NOT NULL)",
  );
});
beforeEach(async () => {
  if (skip) return;
  for (const t of tables.REMINDER_TABLES) await store.db().query("TRUNCATE TABLE " + t);
});
after(async () => {
  if (!skip) await store.db().end();
});

test("Kill switch OFF: the scheduler does nothing and writes nothing", { skip }, async () => {
  const result = await R.runScheduledReminders(deps(baseState(), { env: {} }));
  assert.equal(result.skipped, "kill_switch");
  assert.equal((await rows()).length, 0);
});

test(
  "Default mode is dry-run: attempts are recorded, nothing is sent, reruns add nothing",
  { skip },
  async () => {
    const state = baseState();
    const first = await R.runScheduledReminders(deps(state));
    assert.equal(first.mode, "dry-run");
    assert.equal(first.dry_run, 2);
    const second = await R.runScheduledReminders(deps(state));
    assert.equal(second.duplicates, 2);
    assert.equal(second.dry_run, 0);
    const all = await rows();
    assert.equal(all.length, 2);
    assert.ok(
      all.every(
        (r) =>
          r.status === "dry_run" && r.provider_id === null && r.source === "cron" && r.actor === "sistema",
      ),
    );
    const [attempts] = await store.db().query("SELECT * FROM ag_payment_reminder_attempts");
    assert.equal(attempts.length, 2);
    assert.ok(attempts.every((a) => a.outcome === "dry_run" && a.finished_at));
  },
);

test(
  "Live: one email per member per slot; reruns and a dry-run history do not duplicate",
  { skip },
  async () => {
    const state = baseState();
    await R.runScheduledReminders(deps(state)); // simulazione precedente: non consuma la chiave live
    const { send, calls } = okSender();
    const first = await R.runScheduledReminders(deps(state, { send, env: liveEnv }));
    assert.equal(first.sent, 2);
    await R.runScheduledReminders(deps(state, { send, env: liveEnv }));
    await R.runScheduledReminders(deps(state, { send, env: liveEnv }));
    assert.equal(calls.length, 2);
    assert.deepEqual(calls.map((c) => c.to).sort(), ["m1@example.test", "m2@example.test"]);
    assert.match(calls[0].text, /50,00/);
    const live = await rows("delivery_mode='live'");
    assert.deepEqual(
      live.map((r) => r.status),
      ["sent", "sent"],
    );
    assert.ok(
      live.every((r) => r.provider_id?.startsWith("re_") && r.amount_cents === 5000 && r.slot === "05"),
    );
    assert.equal(calls[0].id.length, 36); // chiave di idempotenza del provider = id del promemoria
  },
);

test("Overlapping scheduler runs cannot send duplicates", { skip }, async () => {
  const state = baseState();
  const { send, calls } = okSender();
  const slowSend = async (mail) => {
    await new Promise((r) => setTimeout(r, 25));
    return send(mail);
  };
  const results = await Promise.all(
    Array.from({ length: 6 }, () => R.runScheduledReminders(deps(state, { send: slowSend, env: liveEnv }))),
  );
  assert.equal(calls.length, 2);
  assert.equal(
    results.reduce((n, r) => n + r.sent, 0),
    2,
  );
  assert.equal((await rows()).length, 2);
});

test("Concurrent claims on one key: exactly one winner", { skip }, async () => {
  const spec = {
    key: "auto:e1:2026-12:05:live",
    enrollmentId: "e1",
    userId: "m1",
    period: "2026-12",
    slot: "05",
    trigger: "auto",
    mode: "live",
    amountCents: 5000,
    actor: "sistema",
    source: "cron",
  };
  const claims = await Promise.all(Array.from({ length: 25 }, () => R.claimReminder(store.db(), spec)));
  assert.equal(claims.filter((c) => c.claimed).length, 1);
  assert.equal((await rows()).length, 1);
});

test("Concurrent re-claims of a failed reminder: exactly one winner", { skip }, async () => {
  const spec = {
    key: "auto:e1:2026-12:05:live",
    enrollmentId: "e1",
    period: "2026-12",
    slot: "05",
    trigger: "auto",
    mode: "live",
    actor: "sistema",
    source: "cron",
  };
  const first = await R.claimReminder(store.db(), spec);
  await store
    .db()
    .query("UPDATE ag_payment_reminders SET status='failed',attempt_count=1 WHERE id=?", [first.id]);
  const claims = await Promise.all(Array.from({ length: 25 }, () => R.claimReminder(store.db(), spec)));
  assert.equal(claims.filter((c) => c.claimed).length, 1);
});

test(
  "Provider rejection is recorded as failed, never delivered; retried up to the limit",
  { skip },
  async () => {
    const state = baseState((s) => s.enrollments.pop());
    let calls = 0;
    const send = async () => {
      calls++;
      throw Object.assign(new Error("Invio email fallito"), { providerStatus: 422 });
    };
    for (let i = 0; i < 5; i++) await R.runScheduledReminders(deps(state, { send, env: liveEnv }));
    assert.equal(calls, 3); // MAX_AUTOMATIC_ATTEMPTS
    const [row] = await rows();
    assert.equal(row.status, "failed");
    assert.equal(row.provider_id, null);
    assert.equal(row.attempt_count, 3);
    const [attempts] = await store
      .db()
      .query("SELECT outcome,provider_http_status FROM ag_payment_reminder_attempts ORDER BY attempt_no");
    assert.deepEqual(
      attempts.map((a) => [a.outcome, a.provider_http_status]),
      [
        ["failed", 422],
        ["failed", 422],
        ["failed", 422],
      ],
    );
  },
);

test("A failure followed by a success ends as sent with two attempts", { skip }, async () => {
  const state = baseState((s) => s.enrollments.pop());
  let n = 0;
  const send = async () => {
    if (++n === 1) throw Object.assign(new Error("x"), { providerStatus: 429 });
    return { id: "re_ok" };
  };
  await R.runScheduledReminders(deps(state, { send, env: liveEnv }));
  await R.runScheduledReminders(deps(state, { send, env: liveEnv }));
  await R.runScheduledReminders(deps(state, { send, env: liveEnv }));
  const [row] = await rows();
  assert.equal(row.status, "sent");
  assert.equal(row.attempt_count, 2);
  assert.equal(n, 2);
});

test("Timeouts and 5xx are unverifiable: never resent automatically", { skip }, async () => {
  const state = baseState((s) => s.enrollments.pop());
  let calls = 0;
  const send = async () => {
    calls++;
    throw Object.assign(new Error("timeout"), { providerStatus: 503 });
  };
  for (let i = 0; i < 3; i++) await R.runScheduledReminders(deps(state, { send, env: liveEnv }));
  assert.equal(calls, 1);
  assert.equal((await rows())[0].status, "unknown");
  // errore di rete senza stato HTTP
  await store.db().query("TRUNCATE TABLE ag_payment_reminders");
  const net = async () => {
    calls++;
    throw new Error("network");
  };
  await R.runScheduledReminders(deps(state, { send: net, env: liveEnv }));
  assert.equal((await rows())[0].status, "unknown");
});

test("A send that returns no provider id is not recorded as sent", { skip }, async () => {
  const state = baseState((s) => s.enrollments.pop());
  await R.runScheduledReminders(deps(state, { send: async () => ({}), env: liveEnv }));
  assert.equal((await rows())[0].status, "unknown");
});

test("Provider not configured: not attempted and retryable", { skip }, async () => {
  const state = baseState((s) => s.enrollments.pop());
  const send = async () => {
    throw Object.assign(new Error("config"), { notAttempted: true });
  };
  await R.runScheduledReminders(deps(state, { send, env: liveEnv }));
  assert.equal((await rows())[0].status, "not_attempted");
});

test("Paid month: no reminder, and open reminders are cancelled by reconciliation", { skip }, async () => {
  const state = baseState();
  state.payments.push({ id: "p1", iscrizione: "e1", importo: 100, data: "2026-12-03", metodo: "Contanti" }); // salda novembre+dicembre
  const { send, calls } = okSender();
  // un promemoria rimasto aperto per e1 (fallito in precedenza)
  const claim = await R.claimReminder(store.db(), {
    key: "auto:e1:2026-12:05:live",
    enrollmentId: "e1",
    period: "2026-12",
    slot: "05",
    trigger: "auto",
    mode: "live",
    actor: "sistema",
    source: "cron",
  });
  await store
    .db()
    .query("UPDATE ag_payment_reminders SET status='failed',attempt_count=1 WHERE id=?", [claim.id]);
  const result = await R.runScheduledReminders(deps(state, { send, env: liveEnv }));
  assert.equal(result.ineligible.already_paid, 1);
  assert.equal(calls.length, 1); // solo e2
  assert.equal(calls[0].to, "m2@example.test");
  const [e1] = await rows("enrollment_id='e1'");
  assert.equal(e1.status, "cancelled");
  assert.match(e1.status_reason, /saldata/);
});

test(
  "Ineligible records never send: disabled, inactive, invalid email, waived, cancelled",
  { skip },
  async () => {
    const state = baseState((s) => {
      s.users[0].attivo = false; // e1: socio inattivo
      s.users[1].email = "non-valida"; // e2: email non valida
      s.users.push(
        { id: "m3", email: "m3@example.test", ruolo: "Membro" },
        { id: "m4", email: "m4@example.test", ruolo: "Membro" },
        { id: "m5", email: "m5@example.test", ruolo: "Membro" },
      );
      const mk = (id, user, patch) => ({ ...structuredClone(s.enrollments[0]), id, utente: user, ...patch });
      s.enrollments.push(
        mk("e3", "m3", {}), // disattivata dall'amministratore
        mk("e4", "m4", { scadenze: [{ data: "2026-12-01", importo: 50, stato: "Condonata" }] }), // condonata
        mk("e5", "m5", { stato: "Annullata" }), // annullata
      );
    });
    await R.setAutoEnabled(store.db(), "e3", false, { actor: "adm", source: "admin" });
    const result = await R.runScheduledReminders(deps(state, { send: okSender().send, env: liveEnv }));
    assert.equal(result.sent, 0);
    assert.equal(result.eligible, 0);
    assert.equal((await rows()).length, 0);
    assert.deepEqual(
      Object.keys(result.ineligible).sort(),
      ["enrollment_inactive", "fee_waived", "invalid_email", "member_inactive", "reminders_disabled"].sort(),
    );
  },
);

test("Disabling a member cancels queued automatic reminders and is audited", { skip }, async () => {
  const claim = await R.claimReminder(store.db(), {
    key: "auto:e1:2026-12:05:live",
    enrollmentId: "e1",
    period: "2026-12",
    slot: "05",
    trigger: "auto",
    mode: "live",
    actor: "sistema",
    source: "cron",
  });
  await R.setAutoEnabled(store.db(), "e1", false, { actor: "adm1", source: "admin" });
  assert.equal((await rows("id=?", [claim.id]))[0].status, "cancelled");
  const setting = await R.autoEnabledFor(store.db(), "e1");
  assert.equal(setting.enabled, false);
  const [audit] = await store
    .db()
    .query("SELECT event,actor,source FROM ag_payment_reminder_audit ORDER BY created_at");
  assert.deepEqual(
    audit.map((a) => a.event),
    ["auto_disabled", "cancelled"],
  );
  assert.equal(audit[0].actor, "adm1");
  await R.setAutoEnabled(store.db(), "e1", true, { actor: "adm1", source: "admin" });
  assert.equal((await R.autoEnabledFor(store.db(), "e1")).enabled, true);
});

test("Not a reminder day or outside the window: nothing is sent", { skip }, async () => {
  const state = baseState();
  for (const iso of ["2026-12-06T09:30:00Z", "2026-12-05T06:30:00Z", "2026-12-20T21:30:00Z"]) {
    const r = await R.runScheduledReminders(
      deps(state, { send: okSender().send, env: liveEnv, now: new Date(iso) }),
    );
    assert.equal(r.skipped, "not_a_reminder_day", iso);
  }
  assert.equal((await rows()).length, 0);
});

test("Each slot (5, 12, 20) sends once, in the same month", { skip }, async () => {
  const state = baseState();
  const { send, calls } = okSender();
  const day = (d) => new Date(`2026-12-${d}T10:00:00Z`);
  const st12 = baseState((s) => (s.enrollments = [s.enrollments[0]]));
  for (const d of ["05", "05", "12", "12", "20", "20"])
    await R.runScheduledReminders(deps(st12, { send, env: liveEnv, now: day(d) }));
  assert.equal(calls.length, 3);
  assert.deepEqual(
    (await rows()).map((r) => r.slot),
    ["05", "12", "20"],
  );
  void state;
});

test("Allowlist: live delivery only to listed addresses", { skip }, async () => {
  const { send, calls } = okSender();
  const env = { ...liveEnv, ARTYOU_ENV: "beta", PAYMENT_REMINDERS_ALLOWLIST: "m2@example.test" };
  await R.runScheduledReminders(deps(baseState(), { send, env }));
  assert.deepEqual(
    calls.map((c) => c.to),
    ["m2@example.test"],
  );
});

test("Payment confirmed between claim and send suppresses the email", { skip }, async () => {
  const state = baseState((s) => s.enrollments.pop());
  const spec = {
    key: "auto:e1:2026-12:05:live",
    enrollmentId: "e1",
    userId: "m1",
    period: "2026-12",
    slot: "05",
    trigger: "auto",
    mode: "live",
    actor: "sistema",
    source: "cron",
  };
  const claim = await R.claimReminder(store.db(), spec);
  state.payments.push({ id: "p", iscrizione: "e1", importo: 100, data: "2026-12-05", metodo: "Stripe test" });
  const result = await R.deliverReminder(deps(state, { env: liveEnv }), claim, spec);
  assert.equal(result.status, "suppressed");
  assert.equal((await rows())[0].status, "suppressed");
});

test("Webhook payment cancels pending reminders atomically and is idempotent", { skip }, async () => {
  const state = baseState((s) => {
    s.enrollments.pop();
    s.checkouts.push({
      id: "co1",
      enrollment: "e1",
      amount: 5000,
      paid: false,
      stripeSession: "cs_test_1",
      creating: false,
    });
    for (const k of ["attendance", "lessons", "campaigns", "ledger", "outbox", "documents", "audit"])
      s[k] = [];
  });
  await store.db().query("DELETE FROM ag_state");
  await store.db().query("INSERT INTO ag_state(id,revision,payload) VALUES(1,0,?)", [JSON.stringify(state)]);
  const claim = await R.claimReminder(store.db(), {
    key: "auto:e1:2026-12:05:live",
    enrollmentId: "e1",
    period: "2026-12",
    slot: "05",
    trigger: "auto",
    mode: "live",
    actor: "sistema",
    source: "cron",
  });
  await store
    .db()
    .query("UPDATE ag_payment_reminders SET status='failed',attempt_count=1 WHERE id=?", [claim.id]);
  const event = {
    id: "evt_1",
    type: "checkout.session.completed",
    data: {
      object: {
        id: "cs_test_1",
        payment_status: "paid",
        currency: "eur",
        amount_total: 5000,
        payment_intent: "pi_1",
        metadata: { enrollment: "e1" },
        client_reference_id: "e1",
      },
    },
  };
  const apply = () =>
    store.mutate(undefined, (s, { connection }) =>
      R.recordStripeEventAndCancelReminders(s, event, connection),
    );
  const first = await apply();
  assert.equal(first.result, true);
  assert.equal((await rows())[0].status, "cancelled");
  assert.match((await rows())[0].status_reason, /Stripe/);
  const [[{ payload }]] = await store.db().query("SELECT payload FROM ag_state");
  const saved = typeof payload === "string" ? JSON.parse(payload) : payload;
  assert.equal(saved.payments.length, 1);
  // replay: nessun secondo pagamento, nessuna nuova modifica
  const second = await apply();
  assert.equal(second.result, false);
  const [[{ payload: again }]] = await store.db().query("SELECT payload FROM ag_state");
  assert.equal((typeof again === "string" ? JSON.parse(again) : again).payments.length, 1);
  // un evento che non registra pagamento (sessione scaduta) non annulla nulla
  await store.db().query("UPDATE ag_payment_reminders SET status='failed',completed_at=NULL");
  const expired = {
    id: "evt_2",
    type: "checkout.session.expired",
    data: { object: { id: "cs_other", metadata: {} } },
  };
  await store.mutate(undefined, (s, { connection }) =>
    R.recordStripeEventAndCancelReminders(s, expired, connection),
  );
  assert.equal((await rows())[0].status, "failed");
});

test("Cancellation during the claim window stops the send (no email)", { skip }, async () => {
  const state = baseState((s) => s.enrollments.pop());
  const spec = {
    key: "auto:e1:2026-12:05:live",
    enrollmentId: "e1",
    userId: "m1",
    period: "2026-12",
    slot: "05",
    trigger: "auto",
    mode: "live",
    actor: "sistema",
    source: "cron",
  };
  const claim = await R.claimReminder(store.db(), spec);
  await R.cancelReminders(store.db(), "e1", { reason: "pagamento", actor: "stripe", source: "webhook" });
  const result = await R.deliverReminder(deps(state, { env: liveEnv }), claim, spec);
  assert.equal(result.status, "aborted");
  assert.equal((await rows())[0].status, "cancelled");
});

test(
  "Manual reminder: dry-run by default, idempotent per request, refuses duplicates and ineligible members",
  { skip },
  async () => {
    const state = baseState();
    const rid = "11111111-2222-3333-4444-555555555555";
    const admin = { id: "adm", ruolo: "Amministratore" };
    const first = await R.requestManualReminder(deps(state), {
      enrollmentId: "e1",
      requestId: rid,
      actor: admin,
    });
    assert.equal(first.status, "dry_run");
    assert.equal(first.mode, "dry-run");
    const same = await R.requestManualReminder(deps(state), {
      enrollmentId: "e1",
      requestId: rid,
      actor: admin,
    });
    assert.equal(same.duplicate, true);
    // le simulazioni si possono ripetere: non consumano l'invio reale
    const again = await R.requestManualReminder(deps(state), {
      enrollmentId: "e1",
      requestId: "99999999-2222-3333-4444-555555555555",
      actor: admin,
    });
    assert.equal(again.status, "dry_run");
    await assert.rejects(
      R.requestManualReminder(deps(state), { enrollmentId: "e1", requestId: "x", actor: admin }),
      { status: 400 },
    );
    const paid = baseState((s) =>
      s.payments.push({ id: "p", iscrizione: "e2", importo: 100, data: "2026-12-01", metodo: "Contanti" }),
    );
    await assert.rejects(
      R.requestManualReminder(deps(paid), {
        enrollmentId: "e2",
        requestId: "aaaaaaaa-2222-3333-4444-555555555555",
        actor: admin,
      }),
      { status: 409 },
    );
    const [manual] = await rows("trigger_kind='manual'");
    assert.equal(manual.actor, "adm");
    assert.equal(manual.source, "admin");
  },
);

test("Manual live send goes out once even with concurrent double-clicks", { skip }, async () => {
  const state = baseState();
  const { send, calls } = okSender();
  const admin = { id: "adm", ruolo: "Amministratore" };
  const rid = "abcdefabcdefabcdefabcd";
  const results = await Promise.allSettled(
    Array.from({ length: 5 }, () =>
      R.requestManualReminder(deps(state, { send, env: liveEnv }), {
        enrollmentId: "e1",
        requestId: rid,
        actor: admin,
      }),
    ),
  );
  assert.equal(calls.length, 1);
  assert.ok(results.every((r) => r.status === "fulfilled"));
  assert.equal((await rows())[0].status, "sent");
  // un secondo invio manuale reale entro 12 ore con un'altra richiesta è rifiutato
  await assert.rejects(
    R.requestManualReminder(deps(state, { send, env: liveEnv }), {
      enrollmentId: "e1",
      requestId: "cccccccccccccccccccccc",
      actor: admin,
    }),
    { status: 409 },
  );
  assert.equal(calls.length, 1);
  // il manuale ignora l'interruttore del socio ma non quello globale
  await R.setAutoEnabled(store.db(), "e2", false, { actor: "adm", source: "admin" });
  const off = await R.requestManualReminder(deps(state, { env: {} }), {
    enrollmentId: "e2",
    requestId: "bbbbbbbbbbbbbbbbbbbbbb",
    actor: admin,
  });
  assert.equal(off.status, "dry_run");
});

test("Overview reports status, next date, recipient mask and history", { skip }, async () => {
  const state = baseState();
  await R.runScheduledReminders(deps(state));
  const overview = await R.reminderOverview(deps(state), "e1");
  assert.equal(overview.amountDueCents, 5000);
  assert.equal(overview.paymentStatus, "Non pagata");
  assert.equal(overview.autoEnabled, true);
  assert.equal(overview.nextReminderDate, "2026-12-12");
  assert.equal(overview.recipient, "m1***@example.test");
  assert.equal(overview.history[0].status, "dry_run");
  assert.equal(overview.system.mode, "dry-run");
  assert.ok(!JSON.stringify(overview).includes("m1@example.test"));
});

test("Reminder routes check the administrator role on the server", { skip: false }, () => {
  const source = readFileSync(new URL("../server.js", import.meta.url), "utf8");
  const routes = [
    ...source.matchAll(
      /app\.(get|post)\("\/api\/payment-reminders[^"]*", async \(req, res, next\) => \{\s*try \{\s*(\S+)/g,
    ),
  ];
  assert.equal(routes.length, 3);
  for (const [, , first] of routes) assert.equal(first, "adminOnly(req);");
  assert.match(source, /const adminOnly = \(req\) => allowed\(req\.actor, \["Amministratore"\]\)/);
  // le rotte stanno dopo il middleware di autenticazione di /api
  assert.ok(source.indexOf('app.use("/api", async') < source.indexOf('"/api/payment-reminders/'));
});

test(
  "Opt-in by default: an enrollment with no saved choice gets no automatic reminder",
  { skip },
  async () => {
    const state = baseState();
    const env = { PAYMENT_REMINDERS_ENABLED: "true" }; // nessun DEFAULT_ENABLED
    const summary = await R.runScheduledReminders(deps(state, { env }));
    assert.equal(summary.ineligible.reminders_disabled, 2);
    assert.equal((await rows()).length, 0);
    const overview = await R.reminderOverview(deps(state, { env }), "e1");
    assert.equal(overview.autoEnabled, false);
    assert.equal(overview.autoSetting.explicit, false);
    assert.equal(overview.nextReminderDate, null);
  },
);

test(
  "Opt-in: an explicit admin choice enables one enrollment only, and saved choices ignore the default",
  { skip },
  async () => {
    const state = baseState();
    const env = { PAYMENT_REMINDERS_ENABLED: "true" };
    await R.setAutoEnabled(store.db(), "e1", true, { actor: "adm", source: "admin" });
    const summary = await R.runScheduledReminders(deps(state, { env }));
    assert.equal(summary.ineligible.reminders_disabled, 1);
    const created = await rows();
    assert.equal(created.length, 1);
    assert.equal(created[0].enrollment_id, "e1");
    // una scelta già salvata resta com'è anche con il default acceso
    await R.setAutoEnabled(store.db(), "e2", false, { actor: "adm", source: "admin" });
    const on = { PAYMENT_REMINDERS_ENABLED: "true", PAYMENT_REMINDERS_DEFAULT_ENABLED: "true" };
    assert.equal((await R.autoEnabledFor(store.db(), "e2", rules.reminderConfig(on))).enabled, false);
    assert.equal((await R.autoEnabledFor(store.db(), "e1", rules.reminderConfig({}))).enabled, true);
  },
);

test("Manual send does not depend on the automatic opt-in", { skip }, async () => {
  const state = baseState();
  const admin = { id: "adm", ruolo: "Amministratore" };
  const result = await R.requestManualReminder(deps(state, { env: { PAYMENT_REMINDERS_ENABLED: "true" } }), {
    enrollmentId: "e1",
    requestId: "dddddddddddddddddddddd",
    actor: admin,
  });
  assert.equal(result.status, "dry_run");
});
