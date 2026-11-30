import { test } from "node:test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import {
  evaluateReminder,
  nextReminderDate,
  reminderConfig,
  reminderEmail,
  romeClock,
  scheduledSlot,
} from "../lib/payment-reminder-rules.js";
import { actorFor, allowed } from "../lib/access.js";

const fixture = (patch = {}) => {
  const state = {
    users: [
      { id: "adm", email: "adm@example.test", ruolo: "Amministratore" },
      { id: "m1", nome: "Socio Uno", email: "m1@example.test", ruolo: "Membro" },
      { id: "t1", email: "t1@example.test", ruolo: "Docente" },
    ],
    courses: [
      {
        id: "c1",
        nome: "Teatro",
        docente: "t1",
        stato: "Pubblicato",
        inizio: "2026-10-01",
        fine: "2027-06-30",
      },
    ],
    enrollments: [
      {
        id: "e1",
        utente: "m1",
        corso: "c1",
        piano: "Mensile",
        inizio: "2026-10-01",
        scadenze: [
          { data: "2026-10-01", importo: 50 },
          { data: "2026-11-01", importo: 50 },
          { data: "2026-12-01", importo: 50 },
        ],
      },
    ],
    payments: [],
  };
  for (const [k, v] of Object.entries(patch)) state[k] = typeof v === "function" ? v(state[k]) : v;
  return state;
};
const today = "2026-12-05";
const check = (state, extra = {}) => evaluateReminder(state, "e1", { today, ...extra });
const codes = (r) => r.reasons.map((x) => x.code);

test("Rome clock follows DST and the send window opens at 09:00 Rome", () => {
  // Estate (CEST, UTC+2): 07:30 UTC = 09:30 Roma
  assert.deepEqual(scheduledSlot(romeClock(new Date("2026-07-05T07:30:00Z"))), {
    slot: "05",
    date: "2026-07-05",
    period: "2026-07",
  });
  assert.equal(scheduledSlot(romeClock(new Date("2026-07-05T06:30:00Z"))), null); // 08:30 Roma
  // Inverno (CET, UTC+1): 07:30 UTC = 08:30 Roma (troppo presto), 08:30 UTC = 09:30 Roma
  assert.equal(scheduledSlot(romeClock(new Date("2026-12-05T07:30:00Z"))), null);
  assert.equal(scheduledSlot(romeClock(new Date("2026-12-05T08:30:00Z"))).slot, "05");
});
test("Only the 5th, 12th and 20th in Rome are reminder days, wherever UTC is", () => {
  const slot = (iso) => scheduledSlot(romeClock(new Date(iso)))?.slot ?? null;
  assert.equal(slot("2026-12-12T10:00:00Z"), "12");
  assert.equal(slot("2026-12-20T10:00:00Z"), "20");
  for (const d of ["06", "11", "13", "19", "21", "01", "31"])
    assert.equal(slot(`2026-12-${d}T10:00:00Z`), null);
  // 4 dicembre 23:30 UTC è già il 5 a Roma ma è notte: fuori fascia
  assert.equal(romeClock(new Date("2026-12-04T23:30:00Z")).date, "2026-12-05");
  assert.equal(slot("2026-12-04T23:30:00Z"), null);
  // 20 dicembre 21:30 Roma: fascia chiusa
  assert.equal(slot("2026-12-20T20:30:00Z"), null);
  // cambio ora legale (29 marzo 2026) e fine mese
  assert.equal(romeClock(new Date("2026-03-31T22:30:00Z")).date, "2026-04-01");
  assert.equal(romeClock(new Date("2026-12-31T23:30:00Z")).date, "2027-01-01");
});
test("Next reminder date rolls over the month and year", () => {
  const next = (iso) => nextReminderDate(romeClock(new Date(iso)));
  assert.equal(next("2026-12-04T10:00:00Z"), "2026-12-05");
  assert.equal(next("2026-12-05T10:00:00Z"), "2026-12-05");
  assert.equal(next("2026-12-05T21:00:00Z"), "2026-12-12");
  assert.equal(next("2026-12-13T10:00:00Z"), "2026-12-20");
  assert.equal(next("2026-12-21T10:00:00Z"), "2027-01-05");
  assert.equal(next("2026-04-25T10:00:00Z"), "2026-05-05");
});

test("Only this month's unpaid amount is due, not earlier arrears", () => {
  const r = check(fixture());
  assert.equal(r.eligible, true);
  assert.equal(r.amountCents, 5000);
  assert.equal(r.paymentStatus, "Non pagata");
  assert.equal(r.dueDate, "2026-12-01");
});
test("A partial payment leaves only the genuine remainder", () => {
  // 120 EUR: copre ottobre e novembre (100) e 20 di dicembre
  const r = check(
    fixture({
      payments: [{ id: "p", iscrizione: "e1", importo: 120, data: "2026-11-20", metodo: "Contanti" }],
    }),
  );
  assert.equal(r.amountCents, 3000);
  assert.equal(r.paymentStatus, "Parziale");
});
test("Paid month is never eligible", () => {
  const r = check(
    fixture({
      payments: [{ id: "p", iscrizione: "e1", importo: 150, data: "2026-12-02", metodo: "Stripe test" }],
    }),
  );
  assert.equal(r.eligible, false);
  assert.deepEqual(codes(r), ["already_paid"]);
  assert.equal(r.paymentStatus, "Pagata");
});
test("Reference (InfinityMundi) payments do not count as paid", () => {
  const r = check(
    fixture({ payments: [{ id: "im-pay-1", iscrizione: "e1", importo: 150, data: "2026-12-02" }] }),
  );
  assert.equal(r.amountCents, 5000);
});
test("Waived or cancelled fee is excluded and absorbs no payments", () => {
  const waivedMonth = fixture();
  waivedMonth.enrollments[0].scadenze[2].stato = "Condonata";
  const r = check(waivedMonth);
  assert.equal(r.eligible, false);
  assert.deepEqual(codes(r), ["fee_waived"]);
  // tutte le quote annullate
  const all = fixture();
  all.enrollments[0].scadenze.forEach((s) => (s.annullata = true));
  assert.deepEqual(codes(check(all)), ["fee_waived"]);
  // una quota passata condonata non assorbe il pagamento destinato a dicembre
  const past = fixture({
    payments: [{ id: "p", iscrizione: "e1", importo: 50, data: "2026-11-20", metodo: "Contanti" }],
  });
  past.enrollments[0].scadenze[0].condonata = true; // ottobre condonato: 50 coprono novembre
  assert.equal(check(past).amountCents, 5000);
});
test("Cancelled or suspended enrollment, closed course", () => {
  const cancelled = fixture();
  cancelled.enrollments[0].stato = "Annullata";
  assert.ok(codes(check(cancelled)).includes("enrollment_inactive"));
  const suspended = fixture();
  suspended.enrollments[0].sospesa = true;
  assert.ok(codes(check(suspended)).includes("enrollment_inactive"));
  const closed = fixture();
  closed.courses[0].stato = "Chiuso";
  assert.ok(codes(check(closed)).includes("course_closed"));
});
test("Inactive members are ineligible", () => {
  for (const patch of [
    { attivo: false },
    { active: false },
    { stato: "Sospeso" },
    { stato: "Inattivo" },
    { anonimizzato: true },
  ]) {
    const s = fixture();
    Object.assign(s.users[1], patch);
    assert.ok(codes(check(s)).includes("member_inactive"), JSON.stringify(patch));
    assert.equal(check(s).eligible, false);
  }
});
test("Missing, malformed or shared email is ineligible", () => {
  for (const email of [
    "",
    "   ",
    "senza-chiocciola",
    "a@b",
    "due@@example.test",
    "x y@example.test",
    undefined,
  ]) {
    const s = fixture();
    s.users[1].email = email;
    assert.deepEqual(codes(check(s)), ["invalid_email"], String(email));
  }
  const shared = fixture();
  shared.users.push({ id: "m2", email: "M1@example.test", ruolo: "Membro" });
  assert.deepEqual(codes(check(shared)), ["ambiguous_email"]);
});
test("Estimated plans never produce reminders", () => {
  const s = fixture();
  delete s.enrollments[0].scadenze;
  s.courses[0].mensile = 50;
  const r = check(s);
  assert.equal(r.eligible, false);
  assert.deepEqual(codes(r), ["plan_estimated"]);
});
test("Disabled automatic reminders block auto but not a manual request", () => {
  assert.deepEqual(codes(check(fixture(), { autoEnabled: false })), ["reminders_disabled"]);
  assert.equal(check(fixture(), { autoEnabled: false, trigger: "manual" }).eligible, true);
});
test("Unknown enrollment is ineligible", () => {
  assert.equal(evaluateReminder(fixture(), "nope", { today }).eligible, false);
});

test("Global switches default to OFF and dry-run", () => {
  const off = reminderConfig({});
  assert.equal(off.enabled, false);
  assert.equal(off.mode, "dry-run");
  assert.equal(off.defaultAutoEnabled, false);
  // abilitato ma senza modalità live: sempre simulazione
  assert.equal(reminderConfig({ PAYMENT_REMINDERS_ENABLED: "true" }).mode, "dry-run");
  // live senza email attive: simulazione
  assert.equal(
    reminderConfig({ PAYMENT_REMINDERS_ENABLED: "true", PAYMENT_REMINDERS_MODE: "live" }).mode,
    "dry-run",
  );
  // valori ambigui non accendono nulla
  for (const v of ["1", "TRUE", "yes", " true"])
    assert.equal(reminderConfig({ PAYMENT_REMINDERS_ENABLED: v }).enabled, false);
  const live = {
    PAYMENT_REMINDERS_ENABLED: "true",
    PAYMENT_REMINDERS_MODE: "live",
    EMAIL_DELIVERY_ENABLED: "true",
    RESEND_API_KEY: "x",
    EMAIL_FROM: "a@example.test",
  };
  assert.equal(reminderConfig(live).mode, "live");
  // kill switch spegne tutto anche con il resto acceso
  assert.equal(reminderConfig({ ...live, PAYMENT_REMINDERS_ENABLED: "false" }).mode, "dry-run");
  // beta: l'invio reale esige un elenco di destinatari
  assert.equal(reminderConfig({ ...live, ARTYOU_ENV: "beta" }).mode, "dry-run");
  assert.equal(
    reminderConfig({ ...live, ARTYOU_ENV: "beta", PAYMENT_REMINDERS_ALLOWLIST: "a@example.test" }).mode,
    "live",
  );
});

test("Email text states the amount and carries no payment secrets", () => {
  const mail = reminderEmail({
    name: "Socio",
    courseName: "Teatro",
    amountCents: 5000,
    period: "2026-12",
    dueDate: "2026-12-01",
    link: "https://app.example.test",
  });
  assert.match(mail.subject, /dicembre 2026/);
  assert.match(mail.text, /50,00/);
  assert.match(mail.text, /https:\/\/app\.example\.test/);
});

test("Only administrators pass the role check used by the reminder routes", () => {
  const state = fixture();
  const act = (email) => actorFor(state, { user: { email, emailVerified: true } });
  assert.doesNotThrow(() => allowed(act("adm@example.test"), ["Amministratore"]));
  assert.throws(() => allowed(act("m1@example.test"), ["Amministratore"]), { status: 403 });
  assert.throws(() => allowed(act("t1@example.test"), ["Amministratore"]), { status: 403 });
  assert.throws(() => actorFor(state, null), { status: 401 });
});

test("Automatic reminders are opt-in unless the default is exactly true", () => {
  assert.equal(reminderConfig({}).defaultAutoEnabled, false);
  for (const v of ["", "false", "TRUE", "1", "yes", undefined])
    assert.equal(reminderConfig({ PAYMENT_REMINDERS_DEFAULT_ENABLED: v }).defaultAutoEnabled, false);
  assert.equal(reminderConfig({ PAYMENT_REMINDERS_DEFAULT_ENABLED: "true" }).defaultAutoEnabled, true);
  const env = readFileSync(new URL("../.env.example", import.meta.url), "utf8");
  assert.match(env, /^PAYMENT_REMINDERS_DEFAULT_ENABLED=false$/m);
});
