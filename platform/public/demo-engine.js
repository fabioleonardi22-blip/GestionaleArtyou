import Model from "./demo-model.js";
import { visibleState, allowed, checkTeacherCourse } from "./demo-access.js";
import { enrollmentDues, installmentSchedule } from "./dues.js";
import { outgoingProblem } from "./money-sources.js";
import { applyRendicontoAction } from "./rendiconto.js";
import {
  calendarAction,
  composeCommunication,
  documentAction,
  documentContext,
  registerPlan,
} from "./actions.js";

import { membershipAction, verifyMembership, checkMembershipEdit } from "./memberships.js";
import { operationalReport } from "./reports.js";
import { archiveQuality } from "./quality.js";
import { offlineFinance, offlineFinanceAction } from "./offline-finance.js";
import { offlineBackup, readOfflineBackup } from "./offline-backup.js";
import { membershipSummary } from "./memberships.js";

// Promemoria di pagamento nella preview: solo simulazione, nessuna email e nessun database.
const demoReminderLog = new Map();
const demoReminderAuto = new Map();
function nextDemoSlot(date) {
  const day = ["05", "12", "20"].find((d) => d >= date.slice(8));
  if (day) return date.slice(0, 8) + day;
  const next = new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)), 5));
  return next.toISOString().slice(0, 10);
}
function demoReminders(state, actor, path, body) {
  allowed(actor, ["Amministratore"]);
  const target = body?.enrollment || decodeURIComponent(path.slice("payment-reminders/".length));
  const current = state.enrollments.find((e) => e.id === target);
  if (!current) throw Error("Iscrizione non trovata");
  const date = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
  if (path === "payment-reminders/auto") demoReminderAuto.set(target, body.enabled);
  const dues = enrollmentDues(state, current, date);
  const rows = dues.available ? dues.rows.filter((r) => r.data.slice(0, 7) === date.slice(0, 7)) : [];
  const due = rows.reduce((n, r) => n + r.remaining, 0);
  const user = state.users.find((u) => u.id === current.utente);
  const log = demoReminderLog.get(target) || [];
  let result;
  if (path === "payment-reminders/send") {
    if (!due) throw Error("Promemoria non inviabile: quota del mese già saldata");
    result = { status: "dry_run", mode: "dry-run" };
    log.unshift({
      kind: "reminder", at: new Date().toISOString(), status: "dry_run", label: "Simulato (nessuna email)",
      reason: "Simulazione: nessuna email inviata", period: date.slice(0, 7), slot: "manual", trigger: "manual",
      mode: "dry-run", amountCents: due, attempts: 1, actor: actor.id, source: "admin",
    });
    demoReminderLog.set(target, log);
  }
  const auto = demoReminderAuto.get(target) ?? false;
  const overview = {
    today: date, period: date.slice(0, 7), amountDueCents: due, totalCents: due, dueDate: rows.find((r) => r.remaining > 0)?.data || null,
    paymentStatus: !rows.length ? "Nessuna quota questo mese" : due === 0 ? "Pagata" : "Non pagata",
    eligibleAuto: due > 0 && auto, eligibleManual: due > 0 && Boolean(user?.email), reasons: due > 0 ? [] : [{ code: "already_paid", label: "Quota del mese già saldata" }],
    autoEnabled: auto, autoSetting: { explicit: false }, nextReminderDate: auto && due > 0 ? nextDemoSlot(date) : null,
    recipient: user?.email ? user.email.slice(0, 2) + "***@" + user.email.split("@")[1] : null,
    system: { killSwitchOn: true, mode: "dry-run", note: "Preview: nessuna email" }, history: log,
  };
  return path === "payment-reminders/send" ? { result, overview } : overview;
}
export const demoRoles = { Amministratore: "a", Docente: "t1", Membro: "m1" };
export const today = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
export function demoSeed() {
  const date = today(),
    year = Number(date.slice(0, 4)) - (Number(date.slice(5, 7)) < 9 ? 1 : 0),
    start = year + "-09-01",
    end = year + 1 + "-08-31";
  const user = (id, nome, ruolo) => ({
    id,
    nome,
    email: id + "@example.test",
    ruolo,
    telefono: "",
    taglia: "M",
    anno: ruolo === "Membro" ? "1" : "",
  });
  const course = (id, nome, sede, docente, orario, monthly) => ({
    id,
    nome,
    sede,
    docente,
    orario,
    mensile: monthly,
    treRate: monthly * 2.6,
    annuale: monthly * 7.6,
    posti: 15,
    tessera: true,
    anno: "1",
    descrizione: "Corso dimostrativo. Dati interamente fittizi.",
    inizio: start,
    fine: end,
    giorni: "Mar",
    stato: "Pubblicato",
  });
  const sample = {
    users: [
      user("a", "Amministratore Demo", "Amministratore"),
      user("t1", "Elena Demo", "Docente"),
      user("t2", "Luca Demo", "Docente"),
      user("m1", "Anna Demo", "Membro"),
      user("m2", "Marco Demo", "Membro"),
      user("m3", "Sara Demo", "Membro"),
    ],
    courses: [
      course("c1", "Improvvisazione · Primo anno", "Sede San Giovanni", "t1", "21:00", 75),
      course("c2", "Teatro di testo · Open", "Sede Boccea", "t1", "19:00", 75),
      course("c3", "Stand-up · Laboratorio", "Sede Ionio", "t2", "20:00", 90),
    ],
    campaigns: [
      {
        id: "ca1",
        nome: "Tesseramento Demo " + year + "/" + (year + 1),
        descrizione: "Campagna dimostrativa attuale",
        importo: 30,
        valuta: "EUR",
        inizio: start,
        fine: end,
        stato: "Pubblicata",
      },
      {
        id: "ca2",
        nome: "Prossima stagione · Demo",
        descrizione: "Esempio di campagna futura",
        importo: 30,
        valuta: "EUR",
        inizio: year + 1 + "-09-01",
        fine: year + 2 + "-08-31",
        stato: "Pubblicata",
      },
    ],
    memberships: ["m1", "m2", "m3"].map((utente, i) => ({
      id: "card" + i,
      utente,
      campagna: "ca1",
      numero: "DEMO-" + (100 + i),
      stato: "Attiva",
    })),
    enrollments: [
      { id: "e1", utente: "m1", corso: "c1", piano: "Mensile", inizio: start, sospesa: false },
      { id: "e2", utente: "m2", corso: "c1", piano: "Mensile", inizio: start, sospesa: false },
      { id: "e3", utente: "m3", corso: "c3", piano: "Mensile", inizio: start, sospesa: false },
    ],
    lessons: [
      { id: "l1", corso: "c1", data: date },
      { id: "l2", corso: "c2", data: date },
      { id: "l3", corso: "c3", data: date },
    ],
    attendance: [{ id: "att1", lezione: "l1", iscrizione: "e2", presente: true }],
    payments: [
      {
        id: "p1",
        iscrizione: "e1",
        importo: 35,
        data: date,
        metodo: "Contanti",
        registratoDa: "t1",
        note: "Pagamento parziale dimostrativo",
      },
      {
        id: "p2",
        iscrizione: "e2",
        importo: 75,
        data: date,
        metodo: "Bonifico",
        registratoDa: "a",
        note: "",
      },
      {
        id: "p3",
        iscrizione: "e3",
        importo: 90,
        data: date,
        metodo: "Contanti",
        registratoDa: "t2",
        note: "",
      },
    ],
    ledger: [
      {
        id: "mov1",
        data: date,
        utente: "m1",
        corso: "c1",
        importo: 35,
        metodo: "Contanti",
        tipo: "Quota corso · Demo",
      },
      {
        id: "mov2",
        data: date,
        utente: "m2",
        corso: "c1",
        importo: 75,
        metodo: "Bonifico",
        tipo: "Quota corso · Demo",
      },
      {
        id: "mov3",
        data: date,
        utente: "m3",
        corso: "c3",
        importo: 90,
        metodo: "Contanti",
        tipo: "Quota corso · Demo",
      },
    ],
    teacherReports: [
      { id: "report1", docente: "t1", corso: "c1", iscritti: 2, incassi: 110 },
      { id: "report2", docente: "t2", corso: "c3", iscritti: 1, incassi: 90 },
    ],
    outbox: [
      {
        id: "mail1",
        utente: "m1",
        email: "m1@example.test",
        tipo: "promemoria",
        testo: "Esempio di promemoria: consulta le tue quote nell’area riservata.",
        stato: "Bozza",
      },
    ],
    documentRequirements: [
      { id: "req1", nome: "Modulo iscrizione · Demo", obbligatorio: true, attivo: true },
    ],
    documents: [
      {
        id: "doc1",
        utente: "m1",
        requisito: "req1",
        nome: "modulo-demo.pdf",
        mime: "application/pdf",
        dimensione: 1200,
        stato: "In verifica",
        creazione: new Date().toISOString(),
        demo: true,
      },
    ],
    expenses: [],
    refunds: [],
    transfers: [],
    otherMovements: [],
    drafts: [],
    archives: [],
    audit: [],
  };
  sample.campaigns.push({
    id: "ca3",
    nome: "Campagna di prova · nuova richiesta",
    descrizione: "Esempio fittizio per provare pagamento e attivazione",
    importo: 30,
    valuta: "EUR",
    inizio: start,
    fine: end,
    stato: "Pubblicata",
  });
  sample.memberships.push({
    id: "card-pending",
    utente: "m1",
    campagna: "ca3",
    numero: "",
    stato: "In attesa",
    quota: 30,
  });
  sample.membershipPayments = [];
  sample.ledgerDecisions = sample.ledger.map((row, i) => ({
    id: row.id,
    mode: "linked",
    collection: "payments",
    target: sample.payments[i].id,
  }));
  for (const e of sample.enrollments)
    e.scadenze = installmentSchedule(sample, e).rows.map((r) => ({ data: r.data, importo: r.amount / 100 }));
  return sample;
}

export function createDemoEngine(initial = demoSeed(), initialRevision = 1) {
  let state = structuredClone(initial),
    revision = initialRevision;
  const backups = new Map();
  const exportState = () => ({ state: structuredClone(state), revision });
  function perform(path, body, role) {
    const actor = state.users.find((u) => u.id === demoRoles[role]);
    if (!actor) throw Error("Account dimostrativo assente. Ripristina la preview.");
    if (path === "state") {
      const visible = visibleState(state, actor);
      return {
        demo: true,
        actor: { id: actor.id, nome: actor.nome, ruolo: actor.ruolo },
        revision,
        capabilities: { newEnrollments: true, registryEdit: true },
        dues: visible.enrollments.map((e) => ({ id: e.id, ...enrollmentDues(state, e, today()) })),
        state: structuredClone(visible),
      };
    }
    if (path === "access-settings") return { emailEnabled: false };
    if (path.startsWith("payment-reminders")) return demoReminders(state, actor, path, body);
    if (path === "offline-finance") return offlineFinance(state, actor, body);
    if (path === "offline-backup") {
      allowed(actor, ["Amministratore"]);
      return { backup: offlineBackup(state) };
    }
    if (path === "offline-restore-preview") {
      allowed(actor, ["Amministratore"]);
      const parsed = readOfflineBackup(body.backup);
      return {
        counts: Object.fromEntries(
          ["users", "courses", "enrollments", "payments", "expenses", "refunds", "transfers"].map((k) => [
            k,
            parsed[k].length,
          ]),
        ),
      };
    }
    if (path === "auth/sign-out") return { ok: true };
    if (path === "card-check") return verifyMembership(state, actor, body.query, today());
    if (path === "reports") return operationalReport(state, actor, body, today());
    if (path === "quality") return archiveQuality(state, actor);
    if (path === "operations") {
      allowed(actor, ["Amministratore"]);
      return {
        services: [
          "Database",
          "Accesso",
          "Email",
          "Documenti privati",
          "Pagamenti di prova",
          "Backup cifrati",
        ].map((nome) => ({
          nome,
          configurato: false,
          nota: "Preview locale: servizio simulato, nessuna connessione reale.",
        })),
      };
    }
    if (path === "recovery-backup") {
      allowed(actor, ["Amministratore"]);
      if (!state.recoveryBackup) throw Error("Nessuna copia di recupero disponibile");
      return { backup: structuredClone(state.recoveryBackup) };
    }
    if (path === "backup") {
      allowed(actor, ["Amministratore"]);
      if (body?.revision !== revision) throw Error("Aggiorna prima del backup");
      const id = Model.uid();
      const saved = structuredClone(state);
      delete saved.recoveryBackup;
      backups.set(id, saved);
      return { backup: { format: "artyou-demo-session", id, createdAt: new Date().toISOString() } };
    }
    if (path === "restore-preview") {
      allowed(actor, ["Amministratore"]);
      const saved = body.backup?.format === "artyou-demo-session" && backups.get(body.backup.id);
      if (!saved) throw Error("Backup di prova assente: usa un file creato nella sessione corrente");
      return {
        token: body.backup.id,
        createdAt: body.backup.createdAt,
        counts: Object.fromEntries(
          ["users", "courses", "enrollments", "lessons", "attendance", "payments"].map((k) => [
            k,
            saved[k].length,
          ]),
        ),
      };
    }
    if (path.startsWith("auth/"))
      throw Error("Questa preview non gestisce password o accessi reali. Usa il selettore dei ruoli.");
    if (body?.revision !== revision) throw Error("Dati modificati. Ricarica prima di salvare.");
    const next = structuredClone(state);
    let result;
    const queue = (type, text) => {
      next.outbox.push({
        id: Model.uid(),
        utente: actor.id,
        email: actor.email,
        tipo: type,
        testo: text,
        stato: "Bozza",
      });
    };
    if (path === "import")
      throw Error(
        "La preview non importa dati riservati. L’importazione è disponibile nella piattaforma privata.",
      );
    if (path === "offline-finance-action") result = offlineFinanceAction(next, actor, body);
    else if (path === "offline-restore") {
      allowed(actor, ["Amministratore"]);
      const parsed = readOfflineBackup(body.backup);
      for (const k of Object.keys(next)) delete next[k];
      Object.assign(next, parsed);
      result = { ok: true };
    } else if (path === "offline-payment") {
      if (actor.ruolo !== "Membro") throw Error("Simulazione riservata al proprio account allievo");
      if (body.tessera) {
        const card = next.memberships.find(
          (m) => m.id === body.tessera && m.utente === actor.id && m.stato === "In attesa",
        );
        if (!card) throw Error("Richiesta tessera non accessibile");
        const r = membershipSummary(next, card, today());
        if (!r.available || r.remaining <= 0) throw Error("Quota già saldata o da verificare");
        result = {
          id: Model.uid(),
          tessera: card.id,
          importo: r.remaining / 100,
          data: today(),
          metodo: "Offline demo",
        };
        next.membershipPayments ??= [];
        next.membershipPayments.push(result);
      } else {
        const e = next.enrollments.find(
          (e) => e.id === body.iscrizione && e.utente === actor.id && !e.sospesa,
        );
        if (!e) throw Error("Iscrizione non accessibile");
        const r = enrollmentDues(next, e, today());
        if (!r.available || r.source !== "Registrato" || !r.next)
          throw Error("Piano da verificare o già saldato");
        result = Model.save(next, "payments", {
          iscrizione: e.id,
          importo: r.next.remaining / 100,
          data: today(),
          metodo: "Offline demo",
          registratoDa: actor.id,
          note: "Pagamento simulato senza addebito",
        });
      }
    } else if (path === "card-action") result = membershipAction(next, actor, body, today());
    else if (path === "restore") {
      allowed(actor, ["Amministratore"]);
      const saved = body.backup?.format === "artyou-demo-session" && backups.get(body.backup.id);
      if (!saved || body.token !== body.backup.id) throw Error("Verifica il backup di prova");
      for (const k of ["payments", "membershipPayments", "expenses", "refunds", "transfers", "ledger"])
        if (JSON.stringify(state[k] || []) !== JSON.stringify(saved[k] || []))
          throw Error("Movimenti cambiati: ripristino bloccato");
      const checkpoint = Model.uid(),
        prior = structuredClone(state);
      delete prior.recoveryBackup;
      backups.set(checkpoint, prior);
      Object.assign(next, structuredClone(saved), {
        outbox: structuredClone(state.outbox),
        documents: structuredClone(state.documents),
        documentRequirements: structuredClone(state.documentRequirements),
        audit: structuredClone(state.audit),
        recoveryBackup: {
          format: "artyou-demo-session",
          id: checkpoint,
          createdAt: new Date().toISOString(),
        },
      });
      result = { ok: true };
    } else if (path === "plan") result = registerPlan(next, actor, body);
    else if (path === "rendiconto") {
      allowed(actor, ["Amministratore"]);
      result = applyRendicontoAction(next, actor, body, () => crypto.randomUUID());
    }
    else if (path === "calendar") result = calendarAction(next, actor, body);
    else if (path === "compose") result = composeCommunication(next, actor, body);
    else if (path === "documents") result = documentAction(next, actor, body);
    else if (path === "documents/upload") {
      const { owner, requirement } = documentContext(next, actor, body);
      next.documents ??= [];
      result = {
        id: Model.uid(),
        utente: owner,
        requisito: requirement.id,
        nome: "documento-fittizio.pdf",
        mime: "application/pdf",
        dimensione: 1200,
        stato: "In verifica",
        creazione: new Date().toISOString(),
        demo: true,
      };
      next.documents.push(result);
    } else if (path.startsWith("records/")) {
      const kind = path.slice(8),
        row = body.record;
      if (
        ![
          "users",
          "courses",
          "campaigns",
          "memberships",
          "enrollments",
          "lessons",
          "expenses",
          "refunds",
          "transfers",
        ].includes(kind)
      )
        throw Error("Sezione non modificabile");
      if (["expenses", "refunds", "transfers"].includes(kind)) {
        const problem = outgoingProblem(next, kind, row);
        if (problem) throw Error(problem);
      }
      if (kind === "lessons") {
        checkTeacherCourse(next, actor, row.corso);
        const old = next.lessons.find((l) => l.id === row.id);
        if (old) {
          checkTeacherCourse(next, actor, old.corso);
          if (
            next.attendance.some((a) => a.lezione === old.id) &&
            (old.data !== row.data || old.corso !== row.corso || old.stato !== row.stato)
          )
            throw Error("Lezione con presenze registrate: preservare lo storico");
        }
      } else allowed(actor, ["Amministratore"]);
      if (kind === "memberships") checkMembershipEdit(next, row);
      result = Model.save(next, kind, row);
      if (kind === "enrollments" && !result.scadenze) {
        const plan = installmentSchedule(next, result);
        if (!plan.available) throw Error(plan.reason);
        result.scadenze = plan.rows.map((r) => ({ data: r.data, importo: r.amount / 100 }));
      }
    } else if (path === "profile") {
      const telefono = String(body.telefono || "").trim(),
        taglia = String(body.taglia || "");
      if (telefono.length > 40 || !["", "XS", "S", "M", "L", "XL", "XXL"].includes(taglia))
        throw Error("Telefono o taglia non validi");
      Object.assign(
        next.users.find((u) => u.id === actor.id),
        { telefono, taglia },
      );
      result = { ok: true };
    } else if (path === "enroll") {
      const c = next.courses.find((c) => c.id === body.corso && c.stato === "Pubblicato");
      if (!c) throw Error("Corso non disponibile");
      if (!["Mensile", "Annuale (3 rate)", "Annuale (1 rata)"].includes(body.piano))
        throw Error("Piano non valido");
      const proposed = {
          utente: actor.id,
          corso: c.id,
          piano: body.piano,
          inizio: today() < c.inizio ? c.inizio : today(),
          sospesa: false,
        },
        schedule = installmentSchedule(next, proposed);
      if (!schedule.available) throw Error(schedule.reason);
      proposed.scadenze = schedule.rows.map((r) => ({ data: r.data, importo: r.amount / 100 }));
      result = Model.save(next, "enrollments", proposed);
      queue("iscrizione", "Conferma dimostrativa di iscrizione a " + c.nome);
    } else if (path === "membership") {
      const c = next.campaigns.find((c) => c.id === body.campagna && c.stato === "Pubblicata");
      if (!c || today() < c.inizio || today() > c.fine || c.importo == null)
        throw Error("Campagna non disponibile");
      result = Model.save(next, "memberships", {
        utente: actor.id,
        campagna: c.id,
        numero: "",
        stato: "In attesa",
        quota: Number(c.importo),
      });
      queue("tesseramento", "Richiesta tessera dimostrativa registrata.");
    } else if (path === "attendance") {
      const l = next.lessons.find((l) => l.id === body.lezione);
      if (!l || l.stato === "Annullata") throw Error("Lezione assente o annullata");
      checkTeacherCourse(next, actor, l.corso);
      const e = next.enrollments.find((e) => e.id === body.iscrizione && e.corso === l.corso && !e.sospesa);
      if (!e) throw Error("Iscrizione non valida");
      const old = next.attendance.find((a) => a.lezione === l.id && a.iscrizione === e.id);
      result = {
        id: old?.id || Model.uid(),
        lezione: l.id,
        iscrizione: e.id,
        presente: body.presente === true,
      };
      if (old) Object.assign(old, result);
      else next.attendance.push(result);
    } else if (path === "payment") {
      const e = next.enrollments.find((e) => e.id === body.iscrizione);
      if (!e) throw Error("Iscrizione assente");
      checkTeacherCourse(next, actor, e.corso);
      if (!["Contanti", "Carta", "Bonifico"].includes(body.metodo)) throw Error("Metodo non consentito");
      result = Model.save(next, "payments", {
        iscrizione: e.id,
        importo: Number(body.importo),
        data: today(),
        metodo: body.metodo,
        registratoDa: actor.id,
        note: String(body.note || "").slice(0, 2000) || "Simulazione locale",
      });
    } else if (path === "checkout" || path === "membership-checkout")
      throw Error(
        "Pagamento online non eseguito: questa preview non raccoglie carte e non effettua addebiti. Prova la registrazione manuale dal ruolo docente.",
      );
    else if (path === "reminders") {
      allowed(actor, ["Amministratore"]);
      let count = 0;
      for (const e of next.enrollments.filter((e) => !e.sospesa)) {
        const report = enrollmentDues(next, e, today()),
          key = e.id + ":" + today();
        if (
          report.available &&
          report.source === "Registrato" &&
          report.overdue > 0 &&
          !next.outbox.some((r) => r.key === key)
        ) {
          const u = next.users.find((u) => u.id === e.utente);
          next.outbox.push({
            id: Model.uid(),
            key,
            utente: u.id,
            email: u.email,
            tipo: "promemoria",
            testo: "Promemoria dimostrativo: residuo scaduto " + (report.overdue / 100).toFixed(2) + " EUR.",
            stato: "Bozza",
          });
          count++;
        }
      }
      result = { bozze: count };
    } else if (path === "send-draft") {
      allowed(actor, ["Amministratore"]);
      const row = next.outbox.find((r) => r.id === body.id && r.stato === "Bozza");
      if (!row) throw Error("Bozza assente");
      row.stato = "Simulata · nessuna email inviata";
      row.tentativi ??= [];
      row.tentativi.push({ data: new Date().toISOString(), stato: row.stato, nota: "Simulazione locale" });
      result = { ok: true };
    } else throw Error("Funzione non disponibile nella preview");
    next.audit ??= [];
    next.audit.push({ data: new Date().toISOString(), azione: path, utente: actor.id });
    state = next;
    revision++;
    return { result, revision };
  }
  return { perform, exportState };
}
