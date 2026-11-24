import test from "node:test";
import assert from "node:assert/strict";
import { fetchSiteBookings, siteIntegrationConfig, sanitizeBookings } from "../lib/site-bookings.js";

const env = { ARTYOU_SITE_ORIGIN: "https://artyouroma.it", ARTYOU_INTEGRATION_SECRET: "x".repeat(40) };

test("configurazione: richiede https e chiave lunga", () => {
  assert.equal(siteIntegrationConfig({}), null);
  assert.equal(siteIntegrationConfig({ ...env, ARTYOU_INTEGRATION_SECRET: "corta" }), null);
  assert.equal(siteIntegrationConfig({ ...env, ARTYOU_SITE_ORIGIN: "http://artyouroma.it" }), null);
  assert.equal(siteIntegrationConfig(env).origin, "https://artyouroma.it");
});

test("senza configurazione non contatta il sito", async () => {
  let called = false;
  const r = await fetchSiteBookings("a@b.it", { env: {}, fetchImpl: async () => { called = true; } });
  assert.equal(r.available, false);
  assert.equal(called, false);
});

test("invia solo l'email normalizzata con la chiave", async () => {
  let seen;
  const fetchImpl = async (url, opts) => {
    seen = { url, opts };
    return { ok: true, json: async () => ({ ok: true, bookings: [{ id: "b1", event: "Show", status: "PAGATO", seats: 2, checkinCode: "ART-1" }] }) };
  };
  const r = await fetchSiteBookings("  Socio@Example.TEST ", { env, fetchImpl });
  assert.equal(seen.url, "https://artyouroma.it/api/integrazione-prenotazioni");
  assert.equal(seen.opts.headers.Authorization, "Bearer " + "x".repeat(40));
  assert.deepEqual(JSON.parse(seen.opts.body), { email: "socio@example.test" });
  assert.equal(r.available, true);
  assert.equal(r.bookings[0].seats, 2);
});

test("sito irraggiungibile o risposta non valida", async () => {
  const down = await fetchSiteBookings("a@b.it", { env, fetchImpl: async () => { throw new Error("rete"); } });
  assert.equal(down.available, false);
  const bad = await fetchSiteBookings("a@b.it", { env, fetchImpl: async () => ({ ok: false, json: async () => ({}) }) });
  assert.equal(bad.available, false);
});

test("pulizia dei dati ricevuti", () => {
  const [b] = sanitizeBookings([{ event: "x".repeat(999), status: "HOLD", seats: -3, startsAt: "ieri", checkedIn: "si" }]);
  assert.equal(b.event.length, 255);
  assert.equal(b.status, "");
  assert.equal(b.seats, 1);
  assert.equal(b.startsAt, "");
  assert.equal(b.checkedIn, false);
  assert.deepEqual(sanitizeBookings("no"), []);
});

test("conserva i dati economici verificati e marca i pagamenti senza prova", () => {
  const [verified, missing] = sanitizeBookings([
    { id: "paid", status: "PAGATO", amount: 30, currency: "EUR", paymentMethod: "Stripe (carta)", paymentProvider: "stripe", paymentReference: "cs_test_123", paymentDate: "2026-11-20T10:00:00.000Z", paymentStatus: "verified" },
    { id: "legacy", status: "PAGATO", amount: 15, currency: "EUR", paymentMethod: "PayPal (online)", paymentStatus: "missing" }
  ]);
  assert.equal(verified.amount, 30);
  assert.equal(verified.paymentProvider, "stripe");
  assert.equal(verified.paymentReference, "cs_test_123");
  assert.equal(verified.paymentStatus, "verified");
  assert.equal(missing.amount, 15);
  assert.equal(missing.paymentStatus, "missing");
});
