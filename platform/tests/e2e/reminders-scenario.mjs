// Sicurezza dei promemoria di pagamento su un server di PROVA con database usa e getta (mai produzione).
// Prima eseguire links-scenario.mjs: crea docente, allievo, corso e iscrizione che qui si riusano.
//   BASE=http://localhost:4002 ADMIN_EMAIL=a@example.test PASSWORD=... node tests/e2e/reminders-scenario.mjs
// Il server di prova deve avere PAYMENT_REMINDERS_ENABLED spento e nessun provider email: lo scenario
// verifica che il default sia opt-in e che ogni invio resti una simulazione. Non invia email.
const BASE = process.env.BASE || "http://localhost:4002";
const PASSWORD = process.env.PASSWORD || "password-di-prova-123";
let failed = 0;
const check = (label, ok, extra = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "✔" : "✘"} ${label}${extra ? " · " + extra : ""}`);
};
let lastLogin = 0;
async function session(email) {
  const wait = lastLogin + 11000 - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastLogin = Date.now();
  const res = await fetch(BASE + "/api/auth/sign-in/email", {
    method: "POST",
    headers: { Origin: BASE, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  if (!res.ok) throw Error("login " + email + ": " + res.status);
  const cookie = (res.headers.getSetCookie?.() || []).map((c) => c.split(";")[0]).join("; ");
  return async (path, body) => {
    const r = await fetch(BASE + "/api/" + path, {
      method: body === undefined ? "GET" : "POST",
      headers: { Origin: BASE, Cookie: cookie, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: r.status, data: await r.json().catch(() => ({})) };
  };
}
const anonymous = async (path, body) => {
  const r = await fetch(BASE + "/api/" + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { Origin: BASE, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, data: await r.json().catch(() => ({})) };
};

const admin = await session(process.env.ADMIN_EMAIL || "a@example.test");
const { state } = (await admin("state")).data;
const student = [...state.users].reverse().find((u) => u.ruolo === "Membro" && u.email?.startsWith("all-"));
const teacher = [...state.users].reverse().find((u) => u.ruolo === "Docente" && u.email?.startsWith("doc-"));
const base = student && [...state.enrollments].reverse().find((e) => e.utente === student.id);
if (!student || !teacher || !base) throw Error("Eseguire prima links-scenario.mjs");
// Iscrizione dedicata con una quota registrata nel mese corrente (i piani stimati non generano promemoria).
const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
const tag = Date.now().toString(36);
const member = {
  ...student,
  id: "rem-" + tag,
  nome: "Socio Promemoria " + tag,
  email: `rem-${tag}@example.test`,
  telefono: "",
};
const user = await admin("records/users", { record: member });
check("Admin: crea socio di prova", user.status === 200, user.data.error);
const enrollment = {
  ...base,
  utente: member.id,
  id: "iscr-rem-" + tag,
  piano: "Mensile",
  scadenze: [{ data: today.slice(0, 7) + "-01", importo: 50 }],
};
const created = await admin("records/enrollments", { record: enrollment });
check("Admin: crea iscrizione di prova con quota del mese", created.status === 200, created.data.error);
const path = "payment-reminders/" + encodeURIComponent(enrollment.id);

// Senza sessione
check("Anonimo: GET promemoria rifiutato (401)", (await anonymous(path)).status === 401);
check(
  "Anonimo: invio rifiutato (401)",
  (await anonymous("payment-reminders/send", { enrollment: enrollment.id, requestId: "x".repeat(22) }))
    .status === 401,
);
check(
  "Anonimo: attivazione rifiutata (401)",
  (await anonymous("payment-reminders/auto", { enrollment: enrollment.id, enabled: true })).status === 401,
);

// Ruoli non amministratori
for (const [label, user] of [
  ["Docente", teacher],
  ["Allievo", student],
]) {
  const call = await session(user.email);
  check(`${label}: GET promemoria vietato (403)`, (await call(path)).status === 403);
  const send = await call("payment-reminders/send", { enrollment: enrollment.id, requestId: "y".repeat(22) });
  check(`${label}: invio vietato (403)`, send.status === 403, send.data.error);
  check(
    `${label}: attivazione vietata (403)`,
    (await call("payment-reminders/auto", { enrollment: enrollment.id, enabled: true })).status === 403,
  );
}

// Amministratore: default opt-in, simulazione, nessuna email
const before = (await admin(path)).data;
check(
  "Admin: GET promemoria ok, importo dovuto 50,00",
  before.amountDueCents === 5000 && before.paymentStatus === "Non pagata",
  JSON.stringify(before.system),
);
check(
  "Admin: automatici disattivati di default (opt-in)",
  before.autoEnabled === false && before.autoSetting?.explicit === false,
);
check("Admin: nessuna data di prossimo promemoria finché non attivato", before.nextReminderDate === null);
check(
  "Admin: interruttore globale spento e modalità prova",
  before.system.killSwitchOn === true && before.system.mode === "dry-run",
  JSON.stringify(before.system),
);
check("Admin: email del destinatario mascherata", !JSON.stringify(before).includes(member.email));
const requestId = "z".repeat(10) + Date.now().toString(36).padStart(12, "0");
const sent = await admin("payment-reminders/send", { enrollment: enrollment.id, requestId });
check(
  "Admin: invio manuale registrato come simulazione",
  sent.status === 200 && sent.data.result?.status === "dry_run",
  `${sent.status} ${sent.data.result?.status || sent.data.error}`,
);
const again = await admin("payment-reminders/send", { enrollment: enrollment.id, requestId });
check(
  "Admin: stesso requestId non duplica",
  again.status === 200 && again.data.result?.id === sent.data.result?.id,
);
const after = (await admin(path)).data;
check(
  "Admin: lo storico mostra la simulazione",
  after.history?.some((h) => h.status === "dry_run"),
);
check("Admin: nessun promemoria risulta inviato", !after.history?.some((h) => h.status === "sent"));
const on = await admin("payment-reminders/auto", { enrollment: enrollment.id, enabled: true });
check("Admin: attiva automatici per una iscrizione", on.status === 200);
const on2 = (await admin(path)).data;
check("Admin: la scelta esplicita è salvata", on2.autoEnabled === true && on2.autoSetting?.explicit === true);
await admin("payment-reminders/auto", { enrollment: enrollment.id, enabled: false });
check(
  "Admin: id iscrizione inesistente rifiutato",
  (await admin("payment-reminders/send", { enrollment: "nessuna", requestId: "q".repeat(22) })).status >= 400,
);

console.log(failed ? `\n${failed} controlli falliti` : "\nTutti i controlli superati");
process.exit(failed ? 1 : 0);
