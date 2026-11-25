import { test } from "node:test";
import assert from "node:assert/strict";
import { actorFor, visibleState, checkOrigin } from "../lib/access.js";
import { attendance, enroll, cashPayment, saveRecord, updateProfile, membership } from "../lib/workflows.js";
const state = () => ({
  users: [
    { id: "a", email: "a@test.test", ruolo: "Amministratore" },
    { id: "t", email: "t@test.test", ruolo: "Docente" },
    { id: "m", email: "m@test.test", ruolo: "Membro" },
    { id: "other", email: "private@test.test", ruolo: "Membro" },
  ],
  courses: [
    {
      id: "c",
      docente: "t",
      nome: "Corso",
      stato: "Pubblicato",
      mensile: 75,
      posti: 2,
      tessera: false,
      inizio: "2026-01-01",
      fine: "2027-12-31",
    },
    { id: "foreign", docente: "else" },
  ],
  enrollments: [{ id: "e", utente: "m", corso: "c", sospesa: false }],
  lessons: [
    { id: "l", corso: "c" },
    { id: "foreign-l", corso: "foreign" },
  ],
  attendance: [],
  payments: [],
  memberships: [],
  campaigns: [],
  ledger: [{ emailUtente: "private@test.test" }],
  sourceExports: { private: 1 },
  audit: [],
});
test("Email verification and whitelist required", () => {
  assert.throws(() => actorFor(state(), { user: { email: "a@test.test", emailVerified: false } }));
  assert.throws(() => actorFor(state(), { user: { email: "unknown@test.test", emailVerified: true } }));
});
test("Member and teacher receive no ledger or raw exports", () => {
  for (const id of ["m", "t"]) {
    const s = state();
    const visible = visibleState(
      s,
      s.users.find((u) => u.id === id),
    );
    assert.equal(visible.ledger, undefined);
    assert.equal(visible.sourceExports, undefined);
    assert(!visible.users.some((u) => u.id === "other"));
    // L'allievo non vede l'email di nessun altro; il docente solo quella degli allievi dei suoi corsi.
    const allowedEmails = id === "t" ? new Set(["m"]) : new Set();
    assert(!visible.users.some((u) => u.id !== id && "email" in u && !allowedEmails.has(u.id)));
    if (id === "t") assert.equal(visible.users.find((u) => u.id === "m").email, "m@test.test");
    assert.equal(visible.users.find((u) => u.id === id).email, s.users.find((u) => u.id === id).email);
  }
});
test("Teacher cannot mark another course or invent enrollment", () => {
  const s = state();
  assert.throws(() => attendance(s, s.users[1], { lezione: "foreign-l", iscrizione: "e", presente: true }));
  assert.throws(() => attendance(s, s.users[1], { lezione: "l", iscrizione: "bad", presente: true }));
  attendance(s, s.users[1], { lezione: "l", iscrizione: "e", presente: true });
  assert.equal(s.attendance.length, 1);
});
test("CSRF requests denied", () =>
  assert.throws(() =>
    checkOrigin({ method: "POST", headers: { origin: "https://evil.test" } }, "https://app.test"),
  ));
test("InfinityMundi import state does not block enrollments in the gestionale", () => {
  const s = state();
  s.importMetadata = { iscrizioniComplete: false };
  // Supera il vecchio blocco e arriva ai controlli normali (l'allievo del fixture è già iscritto).
  assert.throws(() => enroll(s, s.users[2], { corso: "c", piano: "Mensile" }), /già presente/);
});
test("Payments must refer to managed enrollment and valid amount", () => {
  const s = state();
  assert.throws(() => cashPayment(s, s.users[1], { iscrizione: "e", metodo: "Contanti", importo: -1 }));
  assert.throws(() => cashPayment(s, s.users[2], { iscrizione: "e", metodo: "Contanti", importo: 75 }));
});

test("Profile changes cannot change role, email or another user", () => {
  const s = state();
  updateProfile(s, s.users[2], {
    id: "a",
    ruolo: "Amministratore",
    email: "evil@test.test",
    telefono: "123",
    taglia: "M",
  });
  assert.equal(s.users[2].ruolo, "Membro");
  assert.equal(s.users[2].email, "m@test.test");
  assert.equal(s.users[0].telefono, undefined);
  assert.equal(s.users[2].telefono, "123");
  assert.throws(() => updateProfile(s, s.users[2], { telefono: "x".repeat(41) }));
  assert.throws(() => updateProfile(s, s.users[2], { taglia: "invalid" }));
});
test("Teacher can add own lessons but cannot take another teacher lesson", () => {
  const s = state();
  saveRecord(s, s.users[1], "lessons", { corso: "c", data: "2026-10-10" });
  assert.equal(s.lessons.length, 3);
  assert.throws(() =>
    saveRecord(s, s.users[1], "lessons", { id: "foreign-l", corso: "c", data: "2026-10-11" }),
  );
  assert.throws(() => saveRecord(s, s.users[2], "lessons", { corso: "c", data: "2026-10-11" }));
});
test("Member calendar excludes other catalog courses", () => {
  const s = state();
  s.courses[1].stato = "Pubblicato";
  assert.deepEqual(
    visibleState(s, s.users[2]).lessons.map((l) => l.id),
    ["l"],
  );
});
test("Membership request rejects expired, future and unpriced campaigns", () => {
  const s = state();
  for (const c of [
    { inizio: "2000-01-01", fine: "2001-01-01", importo: 30 },
    { inizio: "2099-01-01", fine: "2100-01-01", importo: 30 },
    { inizio: "2000-01-01", fine: "2100-01-01", importo: null },
  ]) {
    s.campaigns = [{ id: "ca", stato: "Pubblicata", ...c }];
    assert.throws(() => membership(s, s.users[2], { campagna: "ca" }));
  }
});
test("Generic lesson edits cannot bypass history preservation or calendar validation", () => {
  const s = state();
  s.lessons[0].data = "2026-10-01";
  s.attendance = [{ lezione: "l", iscrizione: "e", presente: true }];
  assert.throws(
    () => saveRecord(s, s.users[1], "lessons", { id: "l", corso: "c", data: "2026-10-02" }),
    /storico/,
  );
  assert.throws(
    () => saveRecord(s, s.users[1], "lessons", { corso: "c", data: "2026-02-30" }),
    /Data non valida/,
  );
});
test("Document scope excludes other owners and private storage pointers", () => {
  const s = state();
  s.documents = [
    { id: "own", utente: "m", blobPath: "private-blob-path" },
    { id: "other", utente: "other", blobPath: "other-path" },
  ];
  const visible = visibleState(s, s.users[2]);
  assert.equal(visible.documents.length, 1);
  assert.equal(visible.documents[0].blobPath, undefined);
  assert.equal(visibleState(s, s.users[1]).documents.length, 0);
});

test("Admin user edits keep email unique and preserve administrator access", () => {
  const s = state();
  s.users[0].nome = "Fabio Leonardi";
  assert.throws(
    () => saveRecord(s, s.users[0], "users", { ...s.users[2], email: "A@Test.Test" }),
    /Email già/,
  );
  assert.throws(
    () => saveRecord(s, s.users[0], "users", { ...s.users[0], ruolo: "Membro" }),
    /almeno un amministratore|tua email o il tuo ruolo/,
  );
  assert.throws(
    () => saveRecord(s, s.users[0], "users", { ...s.users[0], email: "new-admin@test.test" }),
    /tua email o il tuo ruolo/,
  );
});

test("Enrollment validation errors remain actionable client errors", () => {
  const x = state();
  x.courses[0].posti = 1;
  assert.throws(
    () => enroll(x, x.users[3], { corso: "c", piano: "Mensile" }),
    (err) => err?.status === 409 && /Corso completo/.test(err.message),
  );
});

test("Attendance can distinguish unmarked, present and absent states", () => {
  const x = state();
  attendance(x, x.users[1], { lezione: "l", iscrizione: "e", presente: false });
  assert.equal(x.attendance[0].presente, false);
  attendance(x, x.users[1], { lezione: "l", iscrizione: "e", presente: true });
  assert.equal(x.attendance[0].presente, true);
  attendance(x, x.users[1], { lezione: "l", iscrizione: "e", presente: null });
  assert.equal(x.attendance.length, 0);
  assert.throws(() => attendance(x, x.users[1], { lezione: "l", iscrizione: "e", presente: "yes" }));
});

test("Admin record validation rejects malformed core data", () => {
  const x = state(),
    admin = x.users[0];
  assert.throws(() => saveRecord(x, admin, "courses", { ...x.courses[0], stato: "Live" }), /Stato corso/);
  assert.throws(() => saveRecord(x, admin, "courses", { ...x.courses[0], mensile: -1 }), /Prezzo corso/);
  assert.throws(() => saveRecord(x, admin, "courses", { ...x.courses[0], docente: "missing" }), /Docente/);
  x.campaigns = [
    {
      id: "ca",
      nome: "Campagna",
      descrizione: "",
      importo: 30,
      valuta: "EUR",
      inizio: "2026-01-01",
      fine: "2026-12-31",
      stato: "Pubblicata",
    },
  ];
  assert.throws(
    () => saveRecord(x, admin, "campaigns", { ...x.campaigns[0], importo: -1 }),
    /Periodo o importo/,
  );
  assert.throws(
    () =>
      saveRecord(x, admin, "enrollments", { ...x.enrollments[0], piano: "Inventato", inizio: "2026-10-01" }),
    /Piano iscrizione/,
  );
});

test("Uscite: data, metodo e motivo di annullamento sono controllati dal server", async () => {
  const { saveRecord } = await import("../lib/workflows.js");
  const s = { ...state(), expenses: [], audit: [] };
  const admin = s.users.find((u) => u.ruolo === "Amministratore");
  const base = { tipo: "Generale", nome: "Affitto", importo: 100, data: "2026-10-05", metodo: "Bonifico" };
  assert.throws(() => saveRecord(s, admin, "expenses", { ...base, data: "2026-13-01" }), /Data/);
  assert.throws(() => saveRecord(s, admin, "expenses", { ...base, metodo: "Bitcoin" }), /Metodo/);
  assert.throws(() => saveRecord(s, admin, "expenses", { ...base, annullata: true }), /motivo/);
  const saved = saveRecord(s, admin, "expenses", base);
  assert.ok(saved.id);
});

test("Cash payments reject zero, non-finite and sub-cent amounts without changing the ledger", () => {
  const s = state();
  const teacher = s.users.find((u) => u.id === "t");
  for (const importo of [0, -1, NaN, Infinity, "abc", 1.001, 0.009]) {
    assert.throws(
      () => cashPayment(s, teacher, { iscrizione: "e", metodo: "Contanti", importo }),
      /Importo non valido/,
    );
  }
  assert.equal(s.payments.length, 0);
});

test("Cash payments preserve exact cents and accept valid decimal amounts", () => {
  const s = state();
  const teacher = s.users.find((u) => u.id === "t");
  const row = cashPayment(s, teacher, { iscrizione: "e", metodo: "Bonifico", importo: "12.34" });
  assert.equal(row.importo, 12.34);
  assert.equal(s.payments.length, 1);
});



test("All outgoing categories reject sub-cent amounts without changing financial records", async () => {
  const { saveRecord } = await import("../lib/workflows.js");
  const s = { ...state(), expenses: [], refunds: [], transfers: [], audit: [] };
  const admin = s.users.find((u) => u.ruolo === "Amministratore");
  const base = { nome: "Test", importo: 12.341, data: "2026-10-05", metodo: "Bonifico" };
  const cases = [
    ["expenses", { ...base, tipo: "Generale" }],
    ["refunds", { ...base, docente: "t" }],
    ["transfers", { ...base, docente: "t", direzione: "Associazione → Docente" }],
  ];
  for (const [kind, record] of cases) {
    assert.throws(
      () => saveRecord(s, admin, kind, record),
      /massimo due decimali/,
      kind,
    );
    assert.equal(s[kind].length, 0, kind);
  }
  const saved = saveRecord(s, admin, "expenses", { ...base, importo: "12.34", tipo: "Generale" });
  assert.equal(saved.importo, "12.34");
  assert.equal(s.expenses.length, 1);
});


test("Course and campaign prices reject sub-cent amounts", async () => {
  const { saveRecord } = await import("../lib/workflows.js");
  const s = state(), admin = s.users[0];
  assert.throws(
    () => saveRecord(s, admin, "courses", { ...s.courses[0], mensile: 75.001 }),
    /Prezzo corso non valido/,
  );
  const campaign = {
    id: "ca", nome: "Campagna", importo: 30, valuta: "EUR",
    inizio: "2026-01-01", fine: "2027-12-31", stato: "Pubblicata",
  };
  assert.throws(
    () => saveRecord(s, admin, "campaigns", { ...campaign, importo: 30.001 }),
    /Periodo o importo campagna non validi/,
  );
});


test("Course and campaign records require valid start and end dates", async () => {
  const { saveRecord } = await import("../lib/workflows.js");
  const s = state(), admin = s.users[0];
  assert.throws(
    () => saveRecord(s, admin, "courses", { ...s.courses[0], inizio: "" }),
    /Date del corso obbligatorie/,
  );
  assert.throws(
    () => saveRecord(s, admin, "campaigns", {
      id: "ca", nome: "Campagna", importo: 30, valuta: "EUR",
      inizio: "", fine: "2027-12-31", stato: "Pubblicata",
    }),
    /Date della campagna obbligatorie/,
  );
});


test("Attendance cannot be recorded before the enrollment start date", () => {
  const s = state();
  s.enrollments[0].inizio = "2026-11-01";
  s.lessons[0].data = "2026-10-31";
  assert.throws(
    () => attendance(s, s.users[1], { lezione: "l", iscrizione: "e", presente: true }),
    /prima dell'inizio dell'iscrizione/,
  );
  assert.equal(s.attendance.length, 0);
});
