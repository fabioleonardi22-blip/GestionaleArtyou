export function stripeWebhookErrorStatus(error) {
  // Stripe retries 5xx responses. A rejected signature is a permanent client error.
  return error?.name === "StripeSignatureVerificationError" ? 400 : null;
}
