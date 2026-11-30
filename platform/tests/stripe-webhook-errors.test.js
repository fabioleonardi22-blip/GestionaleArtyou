import { test } from "node:test";
import assert from "node:assert/strict";
import { stripeWebhookErrorStatus } from "../lib/stripe-webhook-errors.js";

test("signature verification failures return a permanent 400 response", () => {
  assert.equal(stripeWebhookErrorStatus(new Error("No signatures found"), "signature_verification"), 400);
});

test("configuration and infrastructure failures retain retryable handling", () => {
  assert.equal(stripeWebhookErrorStatus(new Error("database unavailable"), "database_mutation"), null);
  assert.equal(stripeWebhookErrorStatus({ status: 503 }, "signature_verification"), null);
});
