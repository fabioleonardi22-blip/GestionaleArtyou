export function stripeWebhookErrorStatus(error, phase) {
  // Any non-HTTP error from constructEvent is a rejected/malformed webhook request.
  // Configuration HttpErrors keep their explicit 503 status in the final handler.
  return phase === "signature_verification" && !Number.isInteger(error?.status) ? 400 : null;
}
