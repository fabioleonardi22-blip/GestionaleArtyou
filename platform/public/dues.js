// Shared by the server and UI. All calculations use integer euro cents.
export function validDate(value) {
  return (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value + "T12:00:00Z")) &&
    new Date(value + "T12:00:00Z").toISOString().slice(0, 10) === value
  );
}
export function euroCents(value) {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null;
  const scaled = value * 100,
    result = Math.round(scaled);
  return Number.isSafeInteger(result) &&
    result > 0 &&
    result <= 1e12 &&
    Math.abs(scaled - result) <= 1e-7
    ? result
    : null;
}
const unavailable = (reason) => ({ available: false, reason, rows: [] });
// Pagamenti conservati in archivi storici: non alterano i saldi operativi.
// Riconosce anche i marcatori dei record già salvati nel database prima della rimozione
// dell'importazione legacy (id "im-pay-…" e dicitura nella fonte): senza questi controlli i
// vecchi pagamenti verrebbero contati nei saldi e nel flusso di cassa insieme ai nuovi.
const LEGACY_ARCHIVE_ID = /^im-pay-/;
const LEGACY_ARCHIVE_SOURCE = /infinity\s*mundi/i;
export function isReferencePayment(p) {
  const tag = String(p?.fonte || "") + " " + String(p?.origin || "");
  return (
    p?.readOnly === true ||
    p?.archived === true ||
    /archivio\s*storico/i.test(tag) ||
    LEGACY_ARCHIVE_ID.test(String(p?.id || "")) ||
    LEGACY_ARCHIVE_SOURCE.test(tag)
  );
}
// Le scadenze dipendono esclusivamente dai dati operativi del gestionale.
export function installmentSchedule(state, enrollment) {
  if (enrollment.sospesa)
    return unavailable("Iscrizione sospesa: verificare le quote prima di calcolare il saldo.");
  if (enrollment.scadenze !== undefined) {
    if (
      !Array.isArray(enrollment.scadenze) ||
      !enrollment.scadenze.length ||
      enrollment.scadenze.length > 120
    )
      return unavailable("Piano registrato non valido.");
    const seen = new Set(),
      rows = [];
    for (const r of enrollment.scadenze) {
      if (!r || !validDate(r.data) || euroCents(r.importo) === null || seen.has(r.data))
        return unavailable("Piano registrato non valido.");
      seen.add(r.data);
      rows.push({ data: r.data, amount: euroCents(r.importo) });
    }
    rows.sort((a, b) => a.data.localeCompare(b.data));
    return { available: true, source: "Registrato", rows };
  }
  const c = state.courses.find((c) => c.id === enrollment.corso),
    plan = {
      Mensile: ["mensile", 1, 120],
      "Annuale (3 rate)": ["treRate", 3, 3],
      "Annuale (1 rata)": ["annuale", 12, 1],
    }[enrollment.piano];
  if (
    !c ||
    !plan ||
    !validDate(enrollment.inizio) ||
    !validDate(c.inizio) ||
    !validDate(c.fine) ||
    enrollment.inizio < c.inizio ||
    enrollment.inizio > c.fine
  )
    return unavailable("Date o piano di pagamento da verificare.");
  const amount = euroCents(c[plan[0]]);
  if (amount === null) return unavailable("Prezzo del piano da verificare.");
  const origin = new Date(enrollment.inizio + "T12:00:00Z"),
    rows = [];
  for (let i = 0; i < plan[2]; i++) {
    const d = new Date(Date.UTC(origin.getUTCFullYear(), origin.getUTCMonth() + i * plan[1], 1, 12));
    d.setUTCDate(
      Math.min(
        origin.getUTCDate(),
        new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate(),
      ),
    );
    const data = d.toISOString().slice(0, 10);
    if (data > c.fine) break;
    rows.push({ data, amount });
  }
  return rows.length
    ? { available: true, source: "Stimato", rows }
    : unavailable("Nessuna quota calcolabile.");
}
export function enrollmentDues(state, enrollment, asOf) {
  if (!validDate(asOf)) return unavailable("Data di riferimento non valida.");
  const schedule = installmentSchedule(state, enrollment);
  if (!schedule.available) return schedule;
  const payments = (state.payments || []).filter(
    (p) => p.iscrizione === enrollment.id && !isReferencePayment(p),
  );
  if (payments.some((p) => !validDate(p.data) || euroCents(p.importo) === null))
    return unavailable("Pagamenti con data o importo da verificare.");
  const totalPaid = payments.filter((p) => p.data <= asOf).reduce((n, p) => n + euroCents(p.importo), 0);
  let budget = totalPaid;
  const rows = schedule.rows.map((r, index) => {
    const paid = Math.min(r.amount, budget);
    budget -= paid;
    const remaining = r.amount - paid,
      late = remaining > 0 && r.data < asOf;
    return {
      ...r,
      number: index + 1,
      paid,
      remaining,
      late,
      status:
        remaining === 0
          ? "Saldata"
          : late
            ? paid
              ? "Parziale · scaduta"
              : "Scaduta"
            : paid
              ? "Parziale"
              : r.data === asOf
                ? "In scadenza"
                : "Da pagare",
    };
  });
  const expected = rows.reduce((n, r) => n + r.amount, 0),
    remaining = rows.reduce((n, r) => n + r.remaining, 0),
    overdue = rows.filter((r) => r.late).reduce((n, r) => n + r.remaining, 0),
    due = rows.filter((r) => r.data <= asOf).reduce((n, r) => n + r.amount, 0);
  return {
    available: true,
    source: schedule.source,
    rows,
    expected,
    totalPaid,
    remaining,
    overdue,
    due,
    credit: budget,
    next: rows.find((r) => r.remaining > 0) || null,
  };
}
