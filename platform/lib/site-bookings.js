// Collegamento gestionale → sito Artyou: prenotazioni a spettacoli ed eventi di un'email.
// Il sito risponde solo con la chiave condivisa ARTYOU_INTEGRATION_SECRET; il gestionale
// chiede soltanto l'email dell'account collegato, già autorizzato dal login.
const TIMEOUT_MS = 8000;

export function siteIntegrationConfig(env = process.env) {
  const origin = String(env.ARTYOU_SITE_ORIGIN || "").trim().replace(/\/+$/, "");
  const secret = String(env.ARTYOU_INTEGRATION_SECRET || "");
  let valid = false;
  try {
    const url = new URL(origin);
    valid = url.protocol === "https:" && url.origin === origin && secret.length >= 32;
  } catch {
    valid = false;
  }
  return valid ? { origin, secret } : null;
}

const text = (v, max = 255) => String(v ?? "").slice(0, max);

export function sanitizeBookings(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 200).map((b) => ({
    id: text(b?.id, 190),
    event: text(b?.event),
    venue: text(b?.venue),
    address: text(b?.address, 500),
    startsAt: /^\d{4}-\d{2}-\d{2}T/.test(String(b?.startsAt || "")) ? text(b.startsAt, 40) : "",
    dateLabel: text(b?.dateLabel),
    seats: Number.isInteger(b?.seats) && b.seats > 0 ? b.seats : 1,
    status: ["RISERVATO", "PAGATO", "ANNULLATO"].includes(b?.status) ? b.status : "",
    statusLabel: text(b?.statusLabel, 40),
    checkinCode: text(b?.checkinCode, 64),
    checkedIn: b?.checkedIn === true,
    amount: Number.isFinite(Number(b?.amount)) && b?.amount != null && Number(b.amount) >= 0 ? Number(Number(b.amount).toFixed(2)) : null,
    currency: ["EUR"].includes(b?.currency) ? b.currency : "",
    paymentMethod: text(b?.paymentMethod, 80),
    paymentProvider: ["stripe", "paypal", "cash"].includes(b?.paymentProvider) ? b.paymentProvider : "",
    paymentReference: text(b?.paymentReference, 255),
    paymentDate: /^\\d{4}-\\d{2}-\\d{2}T/.test(String(b?.paymentDate || "")) ? text(b.paymentDate, 40) : "",
    paymentStatus: ["verified", "manual_confirmed", "missing", "not_paid"].includes(b?.paymentStatus) ? b.paymentStatus : "missing",
  }));
}

export async function fetchSiteBookings(email, { env = process.env, fetchImpl = fetch } = {}) {
  const config = siteIntegrationConfig(env);
  const normalized = String(email || "").trim().toLowerCase();
  if (!config) return { available: false, reason: "Collegamento con il sito non configurato", bookings: [] };
  if (!normalized) return { available: false, reason: "Email dell'account mancante", bookings: [] };
  let response;
  try {
    response = await fetchImpl(config.origin + "/api/integrazione-prenotazioni", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { Authorization: "Bearer " + config.secret, "Content-Type": "application/json" },
      body: JSON.stringify({ email: normalized }),
    });
  } catch {
    return { available: false, reason: "Il sito non risponde in questo momento", bookings: [] };
  }
  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  if (!response.ok || !data?.ok)
    return { available: false, reason: "Prenotazioni del sito non disponibili", bookings: [] };
  return { available: true, reason: "", bookings: sanitizeBookings(data.bookings) };
}


// Feed finanziario aggregato: nessun dato personale e nessuna dipendenza dall'email del socio.
export function sanitizeShowReceipts(raw) {
  if (!raw || raw.source !== "artyou-show-bookings" || !Array.isArray(raw.receipts)) return [];
  const seen = new Set();
  return raw.receipts.slice(0, 5000).flatMap((r) => {
    const id = text(r?.id, 220);
    const amount = Number(r?.amount);
    const date = /^\\d{4}-\\d{2}-\\d{2}$/.test(String(r?.date || "")) ? String(r.date) : "";
    if (!id.startsWith("show-booking:") || seen.has(id) || !date || !Number.isFinite(amount) || amount <= 0 ||
        r?.currency !== "EUR" || !["verified", "manual_confirmed"].includes(r?.status) ||
        !["stripe", "paypal", "cash"].includes(r?.provider)) return [];
    seen.add(id);
    return [{
      id, event: text(r.event, 255), date, amount: Number(amount.toFixed(2)), currency: "EUR",
      method: text(r.method, 80), provider: r.provider, reference: text(r.reference, 255), status: r.status
    }];
  });
}

export async function fetchSiteShowReceipts({ from = "", to = "", env = process.env, fetchImpl = fetch } = {}) {
  const config = siteIntegrationConfig(env);
  if (!config) return { available: false, reason: "Collegamento con il sito non configurato", receipts: [] };
  let response;
  try {
    response = await fetchImpl(config.origin + "/api/integrazione-incassi", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { Authorization: "Bearer " + config.secret, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to })
    });
  } catch {
    return { available: false, reason: "Fonte incassi spettacoli non raggiungibile", receipts: [] };
  }
  let data = null;
  try { data = await response.json(); } catch { data = null; }
  if (!response.ok || !data?.ok)
    return { available: false, reason: "Incassi spettacoli non disponibili", receipts: [] };
  const receipts = sanitizeShowReceipts(data);
  return { available: true, reason: "", receipts, count: receipts.length };
}
