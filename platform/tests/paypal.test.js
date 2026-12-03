import { test } from "node:test";
import assert from "node:assert/strict";
import {
  paypalConfiguration,
  createPayPalOrder,
  capturePayPalOrder,
  verifyPayPalWebhook,
} from "../lib/paypal.js";

const env = {
  PAYPAL_MODE: "sandbox",
  PAYPAL_CLIENT_ID: "client-id",
  PAYPAL_CLIENT_SECRET: "client-secret",
  PAYPAL_WEBHOOK_ID: "webhook-id",
};

function mockFetch(orderResponse) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    if (url.endsWith("/v1/oauth2/token"))
      return { ok: true, json: async () => ({ access_token: "token" }) };
    return { ok: true, json: async () => orderResponse };
  };
  return { fetchImpl, calls };
}

test("PayPal accepts sandbox configuration without requiring an unused webhook id for checkout", () => {
  assert.equal(paypalConfiguration(env).baseUrl, "https://api-m.sandbox.paypal.com");
  assert.equal(paypalConfiguration({ ...env, PAYPAL_MODE: "live" }).baseUrl, "https://api-m.paypal.com");
  assert.equal(paypalConfiguration({ ...env, PAYPAL_MODE: "production" }), null);
  assert.equal(paypalConfiguration({ ...env, PAYPAL_CLIENT_SECRET: "" }), null);
  assert.equal(paypalConfiguration({ ...env, PAYPAL_WEBHOOK_ID: "" }).mode, "sandbox");
});

test("PayPal order uses server amount, EUR and an idempotency key", async () => {
  const { fetchImpl, calls } = mockFetch({
    id: "ORDER-1", status: "CREATED",
    links: [{ rel: "approve", href: "https://paypal.test/approve" }],
  });
  const order = await createPayPalOrder({
    amountCents: 7250, reference: "checkout-1", description: "Quota corso",
    requestId: "checkout-1", env, fetchImpl,
  });
  assert.equal(order.id, "ORDER-1");
  assert.equal(order.approvalUrl, "https://paypal.test/approve");
  const request = calls[1];
  assert.equal(request.options.headers["PayPal-Request-Id"], "checkout-1");
  const body = JSON.parse(request.options.body);
  assert.equal(body.purchase_units[0].amount.currency_code, "EUR");
  assert.equal(body.purchase_units[0].amount.value, "72.50");
  assert.equal(body.purchase_units[0].custom_id, "checkout-1");
});

test("PayPal capture accepts only completed EUR capture with exact amount and reference", async () => {
  const good = {
    status: "COMPLETED",
    purchase_units: [{
      reference_id: "checkout-1",
      custom_id: "checkout-1",
      payments: { captures: [{ id: "CAPTURE-1", status: "COMPLETED", amount: { currency_code: "EUR", value: "72.50" } }] },
    }],
  };
  const { fetchImpl } = mockFetch(good);
  const result = await capturePayPalOrder({
    orderId: "ORDER-1", amountCents: 7250, reference: "checkout-1",
    requestId: "capture-1", env, fetchImpl,
  });
  assert.equal(result.captureId, "CAPTURE-1");
  assert.equal(result.orderId, "ORDER-1");
  const { fetchImpl: wrongFetch } = mockFetch({
    ...good,
    purchase_units: [{ ...good.purchase_units[0], payments: { captures: [{ ...good.purchase_units[0].payments.captures[0], amount: { currency_code: "EUR", value: "1.00" } }] } }],
  });
  await assert.rejects(() => capturePayPalOrder({
    orderId: "ORDER-1", amountCents: 7250, reference: "checkout-1",
    requestId: "capture-2", env, fetchImpl: wrongFetch,
  }), /non riconciliata/);
});

test("PayPal webhook verification requires a configured webhook id", async () => {
  const { fetchImpl } = mockFetch({ verification_status: "SUCCESS" });
  assert.equal(await verifyPayPalWebhook({ headers: {}, event: { id: "evt" }, env, fetchImpl }), true);
  assert.equal(await verifyPayPalWebhook({ headers: {}, event: { id: "evt" }, env: { ...env, PAYPAL_WEBHOOK_ID: "" }, fetchImpl }), false);
});
