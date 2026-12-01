import {createHash} from "node:crypto";
import {rolesFor} from "../public/access-roles.js";
const months = {
  gen: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  mag: 5,
  giu: 6,
  lug: 7,
  ago: 8,
  set: 9,
  ott: 10,
  nov: 11,
  dic: 12,
};
const norm = (v) =>
  String(v ?? "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
const personKey = (v) => norm(v).split(" ").filter(Boolean).sort().join(" ");
const strongStable = (prefix, value) => prefix + createHash("sha256").update(String(value)).digest("hex").slice(0, 32);
const stable = (prefix, value) => {
  let h = 2166136261;
  for (const ch of String(value)) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  return prefix + (h >>> 0).toString(36);
};
const number = (v) => {
  const n = Number(
    String(v ?? "")
      .replace(/[^0-9,.-]/g, "")
      .replace(",", "."),
  );
  return Number.isFinite(n) ? n : null;
};
const yes = (v) => /^(si|sì|yes|true|1)$/i.test(String(v ?? "").trim());
function dateIT(value) {
  const s = String(value ?? "")
    .trim()
    .toLowerCase();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const m = s.match(/^(\d{1,2})-([a-z]{3})-(\d{2}|\d{4})$/);
  if (!m || !months[m[2]]) return "";
  const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  return (
    String(y).padStart(4, "0") + "-" + String(months[m[2]]).padStart(2, "0") + "-" + m[1].padStart(2, "0")
  );
}
function planFor(course, amount) {
  const a = Number(amount);
  if (Number(course.annuale) === a) return "Annuale (1 rata)";
  if (Number(course.treRate) === a) return "Annuale (3 rate)";
  return "Mensile";
}
function uniqueById(rows) {
  const map = new Map();
  for (const r of rows) map.set(r.id, r);
  return [...map.values()];
}
function mirrorSnapshot(state) {
  const courses = (state.courses || []).filter(
    (c) => String(c.fonte || "").includes("InfinityMundi") || c.sourceId,
  );
  const ids = new Set(courses.map((c) => c.id));
  const enrollments = (state.enrollments || []).filter((e) => ids.has(e.corso) && !e.sospesa);
  const enrollmentIds = new Set(enrollments.map((e) => e.id));
  const payments = (state.payments || []).filter((p) => enrollmentIds.has(p.iscrizione));
  const ledger = (state.ledger || []).filter((r) => r.origin === "InfinityMundi");
  const aligned = courses.filter(
    (c) =>
      Number.isInteger(c.postiOccupatiFonte) &&
      enrollments.filter((e) => e.corso === c.id).length === c.postiOccupatiFonte,
  ).length;
  const ambiguous = ledger.filter((r) => !/tesseramento/i.test(String(r.tipo || "")) && !r.corso).length;
  return {
    courses: courses.length,
    enrollments: enrollments.length,
    payments: payments.length,
    ledger: ledger.length,
    aligned,
    unaligned: Math.max(0, courses.length - aligned),
    ambiguous,
  };
}
function diffSnapshot(before, after) {
  const out = {};
  for (const k of Object.keys(after)) out[k] = (after[k] || 0) - (before[k] || 0);
  return out;
}
function sourceValue(row, ...keys) {
  for (const k of keys) {
    const v = String(row?.[k] ?? "").trim();
    if (v) return v;
  }
  return "";
}

export function mirrorImport(state, coursesRows = [], financeRows = [], options = {}) {
  const before = mirrorSnapshot(state),
    next = structuredClone(state),
    issues = [],
    stats = {
      coursesCreated: 0,
      coursesUpdated: 0,
      usersCreated: 0,
      enrollmentsCreated: 0,
      paymentsImported: 0,
      ledgerImported: 0,
      ambiguousCoursePayments: 0,
      reconciliationsReused: 0,
    };
  next.ledger = Array.isArray(next.ledger) ? next.ledger : [];
  next.payments = Array.isArray(next.payments) ? next.payments : [];
  next.enrollments = Array.isArray(next.enrollments) ? next.enrollments : [];
  next.users = Array.isArray(next.users) ? next.users : [];
  next.courses = Array.isArray(next.courses) ? next.courses : [];
  const teachers = new Map(
    next.users.filter((u) => rolesFor(u).includes("Docente")).map((u) => [personKey(u.nome), u]),
  );
  for (const row of coursesRows) {
    const sourceId = String(row.ID || "").trim(),
      name = String(row["Nome Corso"] || "").trim(),
      sede = String(row.Sede || "").trim();
    if (!sourceId || !name) {
      issues.push("Corso senza ID o nome");
      continue;
    }
    const existing =
      next.courses.find((c) => c.sourceId === sourceId) ||
      next.courses.find(
        (c) =>
          norm(c.nome) === norm(name) &&
          norm(c.sede) === norm(sede) &&
          norm(c.giorni) === norm(row["Giorni Settimana"]),
      );
    const teacherName = String(row.Docente || "").trim(),
      teacher = /da assegnare/i.test(teacherName) ? null : teachers.get(personKey(teacherName));
    const data = {
      ...(existing || {}),
      id: existing?.id || "im-course-" + sourceId,
      sourceId,
      nome: name,
      descrizione: String(row.Descrizione || ""),
      sede,
      posti: Number(row["Posti Disponibili"]) || 1,
      postiOccupatiFonte: Number(row["Posti Occupati"]) || 0,
      postiRimanentiFonte: Number(row["Posti Rimanenti"]) || 0,
      inizio: dateIT(row["Data Inizio"]),
      fine: dateIT(row["Data Fine"]),
      orario: String(row.Orario || ""),
      stato: String(row.Stato || "Pubblicato"),
      docente: teacher?.id || existing?.docente || "",
      docenteFonte: teacherName,
      giorni: String(row["Giorni Settimana"] || ""),
      anno: String(row["Anno Minimo"] || "").replace(/[^0-9]/g, "") || existing?.anno || "",
      tessera: yes(row["Tessera Richiesta"]),
      mensile: number(row["Prezzo Mensile (€)"]),
      annuale: number(row["Prezzo Annuale 1 Pagamento (€)"]),
      treRate: number(row["Prezzo Annuale 3 Pagamenti (€)"]),
      fonte: "InfinityMundi · mirror",
      readOnly: true,
    };
    if (existing) {
      Object.assign(existing, data);
      stats.coursesUpdated++;
    } else {
      next.courses.push(data);
      stats.coursesCreated++;
    }
  }
  next.mirrorDecisions = Array.isArray(next.mirrorDecisions) ? next.mirrorDecisions : [];
  const usersByEmail = new Map(
    next.users.filter((u) => u.email).map((u) => [String(u.email).trim().toLowerCase(), u]),
  );
  const coursesByName = () => {
    const m = new Map();
    for (const c of next.courses) {
      const k = norm(c.nome);
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(c);
    }
    return m;
  };
  const byName = coursesByName();
  const sourceFilename = String(options.sourceFilename || "").trim();
  const sourceBatchId = options.sourceBatchId || stable(
    "im-batch-",
    sourceFilename || "unnamed-source",
  );
  const sourceRowOccurrences = new Map();
  const claimedLegacyLedgerIds = new Set();
  const claimedLegacyPaymentIds = new Set();
  for (const [sourceRowIndex, row] of financeRows.entries()) {
    if (
      String(row["Email Utente"] || "")
        .trim()
        .toLowerCase() === "giggioz@gmail.com"
    )
      continue;
    const canonicalRow = Object.keys(row || {}).sort().map((key) => [key, String(row[key] ?? "").trim()]);
    const rowSignature = JSON.stringify(canonicalRow);
    const occurrence = (sourceRowOccurrences.get(rowSignature) || 0) + 1;
    sourceRowOccurrences.set(rowSignature, occurrence);
    const tipo = String(row.Tipo || "").trim(),
      courseName = String(row.Nome || "").trim(),
      email = String(row["Email Utente"] || "")
        .trim()
        .toLowerCase(),
      first = String(row["Nome Utente"] || "").trim(),
      last = String(row["Cognome Utente"] || "").trim(),
      full = [first, last].filter(Boolean).join(" ").trim(),
      amount = number(row.Importo),
      data = dateIT(row.Data),
      stripe = String(row["Stripe ID"] || "").trim(),
      method = String(row.Metodo || "").trim();
    if (amount === 0)
      issues.push(
        "Movimento con importo zero (" +
          tipo +
          " · " +
          courseName +
          " · " +
          data +
          "): conservato nel mirror ma da verificare manualmente",
      );
    const sourceUserId = sourceValue(row, "ID Utente", "Utente ID", "User ID", "user_id");
    let user = email ? usersByEmail.get(email) : null;
    if (email && !user) {
      user = {
        id: stable("im-user-", sourceUserId || email),
        sourceUserId,
        nome: full || email,
        email,
        ruolo: "Membro",
        anno: "",
        telefono: "",
        taglia: "",
        fonte: "InfinityMundi · mirror",
        readOnly: true,
      };
      next.users.push(user);
      usersByEmail.set(email, user);
      stats.usersCreated++;
    } else if (user && sourceUserId && !user.sourceUserId) user.sourceUserId = sourceUserId;
    const candidates = /tesseramento/i.test(tipo) ? [] : byName.get(norm(courseName)) || [];
    const sourceMovementId = sourceValue(row, "ID Movimento", "Movimento ID", "Payment ID", "ID Pagamento");
    const legacyLedgerId = stable("im-ledger-", tipo + "|" + courseName + "|" + data + "|" + email + "|" + amount);
    const rowLedgerId = strongStable("im-ledger-row-", sourceBatchId + "|" + rowSignature + "|" + occurrence);
    const sameBatchMovement = next.ledger.find(
      (r) =>
        r.sourceBatchId === sourceBatchId &&
        r.sourceRowSignature === rowSignature &&
        Number(r.sourceRowOccurrence) === occurrence,
    );
    const legacyMovement = next.ledger.find((r) => r.id === legacyLedgerId);
    const movementMatchesSourceRow = (candidate) =>
      String(candidate.tipo || "") === tipo &&
      String(candidate.nome || "") === courseName &&
      String(candidate.data || "") === data &&
      String(candidate.emailUtente || "").trim().toLowerCase() === email &&
      Number(candidate.importo) === Number(amount ?? 0) &&
      String(candidate.metodo || "") === method;
    const legacyMatches = legacyMovement && movementMatchesSourceRow(legacyMovement);
    const externalMovementKey = stripe || sourceMovementId;
    const legacyExternalById = externalMovementKey
      ? next.ledger.find(
          (candidate) =>
            !candidate.sourceBatchId &&
            !candidate.sourceRowSignature &&
            !claimedLegacyLedgerIds.has(candidate.id) &&
            (stripe
              ? String(candidate.stripeID || candidate.stripeId || "") === stripe
              : String(candidate.sourceMovementId || "") === sourceMovementId),
        )
      : null;
    const legacyExternalMovement =
      legacyExternalById ||
      next.ledger.find(
        (candidate) =>
          !candidate.sourceBatchId &&
          !candidate.sourceRowSignature &&
          !claimedLegacyLedgerIds.has(candidate.id) &&
          (stripe
            ? String(candidate.stripeID || candidate.stripeId || "") === stripe
            : sourceMovementId
              ? String(candidate.sourceMovementId || "") === sourceMovementId
              : true) &&
          movementMatchesSourceRow(candidate),
      );
    const legacyExternalConflict = Boolean(
      legacyExternalById && !movementMatchesSourceRow(legacyExternalById),
    );
    const discrepancyFields = legacyExternalConflict
      ? Object.entries({
          tipo,
          nome: courseName,
          data,
          metodo: method,
          importo: amount ?? 0,
          emailUtente: email,
        })
          .filter(([key, value]) => String(legacyExternalById[key] ?? "") !== String(value ?? ""))
          .map(([key]) => key)
      : [];
    const sourceDiscrepancy = legacyExternalConflict
      ? {
          fields: discrepancyFields,
          existing: {
            tipo: legacyExternalById.tipo || "",
            nome: legacyExternalById.nome || "",
            data: legacyExternalById.data || "",
            metodo: legacyExternalById.metodo || "",
            importo: Number(legacyExternalById.importo ?? 0),
            emailUtente: String(legacyExternalById.emailUtente || ""),
          },
          incoming: {
            tipo,
            nome: courseName,
            data,
            metodo: method,
            importo: Number(amount ?? 0),
            emailUtente: email,
          },
        }
      : sameBatchMovement?.sourceDiscrepancy || undefined;
    if (sourceDiscrepancy)
      issues.push(
        "Movimento già presente con lo stesso identificativo esterno ma metadati discordanti (" +
          (sourceDiscrepancy.fields || []).join(", ") +
          "): collegato al record esistente, nessun duplicato creato",
      );
    const externalMovementId = stripe
      ? "im-ledger-" + stripe
      : sourceMovementId
        ? "im-ledger-src-" + sourceMovementId
        : "";
    const externalMovement = externalMovementId
      ? next.ledger.find((r) => r.id === externalMovementId)
      : null;
    const externalIdConflict = Boolean(
      externalMovement &&
      externalMovement.sourceRowSignature &&
      externalMovement.sourceRowSignature !== rowSignature,
    );
    if (externalIdConflict)
      issues.push(
        "Identificativo sorgente ripetuto con dati diversi (" +
          (stripe ? "Stripe ID" : "ID Movimento") +
          "): movimento conservato separatamente per verifica manuale",
      );
    const ledgerId = externalIdConflict
      ? rowLedgerId
      : externalMovement?.id || legacyExternalMovement?.id || sameBatchMovement?.id || externalMovementId ||
        (occurrence === 1 && legacyMovement && !legacyMovement.sourceBatchId && legacyMatches
          ? legacyLedgerId
          : rowLedgerId);
    const crossBatchMatches = next.ledger.filter(
      (r) =>
        r.origin === "InfinityMundi" &&
        r.sourceRowSignature === rowSignature &&
        r.sourceBatchId &&
        r.sourceBatchId !== sourceBatchId &&
        r.id !== ledgerId,
    );
    if (crossBatchMatches.length)
      issues.push(
        "Possibile movimento già presente in un altro export (" +
          courseName +
          ", " +
          data +
          ", " +
          (amount ?? 0) +
          " €): conservato senza accorpamento automatico",
      );
    const remembered = next.mirrorDecisions.find((d) => d.id === "course:" + ledgerId);
    let course =
      candidates.length === 1
        ? candidates[0]
        : remembered
          ? candidates.find((c) => c.id === remembered.courseId) || null
          : null;
    if (course && remembered && candidates.length > 1) stats.reconciliationsReused++;
    const ledger = {
      id: ledgerId,
      sourceMovementId,
      sourceBatchId,
      sourceRowIndex,
      sourceRowSignature: rowSignature,
      sourceRowOccurrence: occurrence,
      tipo,
      nome: courseName,
      data,
      metodo: method,
      importo: amount ?? 0,
      nomeUtente: full,
      utente: user?.id || "",
      emailUtente: email,
      stripeID: stripe,
      registratoDa: String(row["Registrato Da (Nome Cognome Ruolo)"] || ""),
      corso: course?.id || "",
      ...(sourceDiscrepancy ? { sourceDiscrepancy } : {}),
      collegamentoCorso: /tesseramento/i.test(tipo)
        ? "Non applicabile"
        : course
          ? remembered && candidates.length > 1
            ? "Riconciliazione precedente riapplicata"
            : "Verificato"
          : candidates.length > 1
            ? "Ambiguo: " + candidates.length + " corsi con lo stesso nome"
            : "Da riconciliare",
      origin: "InfinityMundi",
      readOnly: true,
    };
    if (legacyExternalMovement && ledger.id === legacyExternalMovement.id)
      claimedLegacyLedgerIds.add(legacyExternalMovement.id);
    const li = next.ledger.findIndex((r) => r.id === ledger.id);
    if (li >= 0) next.ledger[li] = ledger;
    else {
      next.ledger.push(ledger);
      stats.ledgerImported++;
    }
    if (!/tesseramento/i.test(tipo) && !course) {
      if (candidates.length > 1) stats.ambiguousCoursePayments++;
      continue;
    }
    if (!course || !user || amount === null || amount <= 0 || !data) continue;
    let enrollment = next.enrollments.find((e) => e.utente === user.id && e.corso === course.id);
    if (!enrollment) {
      enrollment = {
        id: stable("im-enroll-", user.id + "|" + course.id),
        utente: user.id,
        corso: course.id,
        piano: planFor(course, amount),
        inizio: course.inizio || data,
        sospesa: false,
        fonte: "InfinityMundi · ricostruito da finanze",
        confidence: "certa",
        readOnly: true,
      };
      next.enrollments.push(enrollment);
      stats.enrollmentsCreated++;
    }
    const legacyPaymentId = stable("im-pay-", enrollment.id + "|" + data + "|" + amount + "|" + method);
    const legacyPayment = next.payments.find((p) => p.id === legacyPaymentId);
    const sameBatchPayment = next.payments.find(
      (p) =>
        p.sourceBatchId === sourceBatchId &&
        p.sourceRowSignature === rowSignature &&
        Number(p.sourceRowOccurrence) === occurrence,
    );
    const legacyExternalPayment = next.payments.find(
      (candidate) =>
        !candidate.sourceBatchId &&
        !candidate.sourceRowSignature &&
        !claimedLegacyPaymentIds.has(candidate.id) &&
        candidate.iscrizione === enrollment.id &&
        (stripe
          ? String(candidate.stripeID || candidate.stripeId || "") === stripe
          : sourceMovementId
            ? String(candidate.sourceMovementId || "") === sourceMovementId
            : true) &&
        Number(candidate.importo) === Number(amount) &&
        String(candidate.data || "") === data &&
        String(candidate.metodo || "") === (method || "Importato"),
    );
    const paymentId = externalIdConflict
      ? strongStable("im-pay-ledger-", ledgerId)
      : sameBatchPayment?.id ||
        (stripe
          ? legacyExternalPayment?.id || "im-pay-" + stripe
          : sourceMovementId
            ? legacyExternalPayment?.id || stable("im-pay-src-", sourceMovementId)
            : legacyExternalPayment?.id ||
              (ledgerId === legacyLedgerId && legacyPayment
                ? legacyPaymentId
                : strongStable("im-pay-ledger-", ledgerId)));
    const payment = {
      id: paymentId,
      iscrizione: enrollment.id,
      importo: amount,
      metodo: method || "Importato",
      data,
      stripeID: stripe,
      sourceBatchId,
      sourceRowIndex,
      sourceRowSignature: rowSignature,
      sourceRowOccurrence: occurrence,
      fonte: "InfinityMundi · mirror",
      readOnly: true,
    };
    if (legacyExternalPayment && payment.id === legacyExternalPayment.id)
      claimedLegacyPaymentIds.add(legacyExternalPayment.id);
    const pi = next.payments.findIndex((p) => p.id === payment.id);
    if (pi >= 0) next.payments[pi] = payment;
    else {
      next.payments.push(payment);
      stats.paymentsImported++;
    }
  }
  next.users = uniqueById(next.users);
  next.courses = uniqueById(next.courses);
  next.enrollments = uniqueById(next.enrollments);
  next.payments = uniqueById(next.payments);
  next.ledger = uniqueById(next.ledger);
  const updatedAt = new Date().toISOString();
  next.importMetadata = {
    ...(next.importMetadata || {}),
    origine: "InfinityMundi · mirror",
    ultimoAggiornamento: updatedAt,
    mirrorReadOnly: true,
    iscrizioniComplete: false,
    presenzeComplete: false,
    corsiImportati: coursesRows.length,
    movimentiImportati: financeRows.length,
  };
  for (const c of next.courses.filter((c) => Number.isInteger(c.postiOccupatiFonte))) {
    const actual = next.enrollments.filter((e) => e.corso === c.id && !e.sospesa).length;
    if (actual !== c.postiOccupatiFonte)
      issues.push(
        c.nome +
          " · " +
          c.sede +
          ": " +
          actual +
          " iscritti ricostruiti / " +
          c.postiOccupatiFonte +
          " dichiarati",
      );
  }
  const after = mirrorSnapshot(next),
    delta = diffSnapshot(before, after);
  if (options.recordRun) {
    next.syncRuns = Array.isArray(next.syncRuns) ? next.syncRuns : [];
    next.syncRuns.unshift({
      id: stable("sync-", updatedAt + "|" + coursesRows.length + "|" + financeRows.length),
      createdAt: updatedAt,
      source: "InfinityMundi",
      coursesRows: coursesRows.length,
      financeRows: financeRows.length,
      before,
      after,
      delta,
      issues: issues.length,
      reconciliationsReused: stats.reconciliationsReused,
    });
    next.syncRuns = next.syncRuns.slice(0, 50);
  }
  return { state: next, stats, issues, before, after, delta };
}

export function reconcileMirrorMovement(state, input) {
  const movement = (state.ledger || []).find((r) => r.id === input.ledgerId);
  if (!movement || movement.origin !== "InfinityMundi") throw Error("Movimento InfinityMundi non trovato");
  const course = (state.courses || []).find((c) => c.id === input.courseId);
  if (!course) throw Error("Corso non trovato");
  if (norm(course.nome) !== norm(movement.nome))
    throw Error("Il corso selezionato non corrisponde alla causale del movimento");
  const user = (state.users || []).find((u) => u.id === movement.utente);
  if (!user) throw Error("Utente del movimento non trovato");
  movement.corso = course.id;
  movement.collegamentoCorso = "Riconciliato manualmente";
  movement.reconciledAt = new Date().toISOString();
  movement.reconciledBy = input.actorId || "";
  let enrollment = (state.enrollments || []).find((e) => e.utente === user.id && e.corso === course.id);
  if (!enrollment) {
    enrollment = {
      id: stable("im-enroll-", user.id + "|" + course.id),
      utente: user.id,
      corso: course.id,
      piano: planFor(course, movement.importo),
      inizio: course.inizio || movement.data,
      sospesa: false,
      fonte: "InfinityMundi · riconciliazione manuale",
      confidence: "manuale",
      readOnly: true,
    };
    state.enrollments.push(enrollment);
  }
  if (Number(movement.importo) > 0 && movement.data) {
    const legacyPaymentId = stable(
      "im-pay-",
      enrollment.id + "|" + movement.data + "|" + movement.importo + "|" + movement.metodo,
    );
    const pid = movement.stripeID
      ? "im-pay-" + movement.stripeID
      : movement.sourceMovementId
        ? stable("im-pay-src-", movement.sourceMovementId)
        : state.payments?.some((p) => p.id === legacyPaymentId)
          ? legacyPaymentId
          : stable("im-pay-ledger-", movement.id);
    const payment = {
      id: pid,
      iscrizione: enrollment.id,
      importo: Number(movement.importo),
      metodo: movement.metodo || "Importato",
      data: movement.data,
      stripeID: movement.stripeID || "",
      fonte: "InfinityMundi · mirror",
      readOnly: true,
    };
    const i = (state.payments || []).findIndex((p) => p.id === pid);
    if (i >= 0) state.payments[i] = payment;
    else state.payments.push(payment);
  }
  state.mirrorDecisions = Array.isArray(state.mirrorDecisions) ? state.mirrorDecisions : [];
  const decision = {
    id: "course:" + movement.id,
    ledgerId: movement.id,
    courseId: course.id,
    userId: user.id,
    data: new Date().toISOString(),
    actor: input.actorId || "",
    source: "manual",
  };
  const di = state.mirrorDecisions.findIndex((d) => d.id === decision.id);
  if (di >= 0) state.mirrorDecisions[di] = decision;
  else state.mirrorDecisions.push(decision);
  return { movementId: movement.id, courseId: course.id, enrollmentId: enrollment.id };
}

export function reconcileMirrorRoster(state, input) {
  const course = (state.courses || []).find((c) => c.id === input.courseId);
  if (!course) throw Error("Corso non trovato");
  const names = Array.isArray(input.names)
    ? input.names.map((v) => String(v || "").trim()).filter(Boolean)
    : [];
  if (!names.length) throw Error("Inserisci almeno un nominativo");
  state.users = Array.isArray(state.users) ? state.users : [];
  state.enrollments = Array.isArray(state.enrollments) ? state.enrollments : [];
  state.mirrorDecisions = Array.isArray(state.mirrorDecisions) ? state.mirrorDecisions : [];
  const created = [],
    linked = [],
    duplicates = [];
  for (const full of names) {
    const key = personKey(full);
    let user = (state.users || []).find((u) => personKey(u.nome) === key);
    if (!user) {
      user = {
        id: stable("im-user-name-", key),
        nome: full,
        email: "",
        ruolo: "Membro",
        anno: course.anno || "",
        telefono: "",
        taglia: "",
        fonte: "InfinityMundi · roster manuale",
        readOnly: true,
        contattoDaVerificare: true,
      };
      state.users.push(user);
      created.push(user.id);
    }
    const existing = state.enrollments.find((e) => e.utente === user.id && e.corso === course.id);
    if (existing) {
      duplicates.push(full);
      continue;
    }
    const enrollment = {
      id: stable("im-enroll-", user.id + "|" + course.id),
      utente: user.id,
      corso: course.id,
      piano: "Da verificare",
      inizio: course.inizio || "",
      sospesa: false,
      fonte: "InfinityMundi · roster manuale",
      confidence: "manuale",
      readOnly: true,
      scadenze: [],
    };
    state.enrollments.push(enrollment);
    linked.push(enrollment.id);
    state.mirrorDecisions.push({
      id: "roster:" + course.id + ":" + user.id,
      courseId: course.id,
      userId: user.id,
      nome: full,
      data: new Date().toISOString(),
      actor: input.actorId || "",
      source: "manual-roster",
    });
  }
  return { courseId: course.id, createdUsers: created.length, linked: linked.length, duplicates };
}

