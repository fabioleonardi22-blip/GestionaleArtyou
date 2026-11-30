import { test } from "node:test";
import assert from "node:assert/strict";
import { stripeWebhookErrorStatus } from "../lib/stripe-webhook-errors.js";

test("invalid Stripe signatures return a permanent 400 response", () => {
  assert.equal(stripeWebhookErrorStatus({ name: "StripeSignatureVerificationError" }), 400);
});

test("configuration and infrastructure failures retain retryable handling", () => {
  assert.equal(stripeWebhookErrorStatus(new Error("database unavailable")), null);
  assert.equal(stripeWebhookErrorStatus({ name: "StripeAuthenticationError" }), null);
});
