const API = {
  sandbox: "https://api-m.sandbox.paypal.com",
  live: "https://api-m.paypal.com",
};

export function paypalConfiguration(env = process.env) {
  const mode = String(env.PAYPAL_MODE || "").trim().toLowerCase();
  const clientId = String(env.PAYPAL_CLIENT_ID || "").trim();
  const clientSecret = String(env.PAYPAL_CLIENT_SECRET || "").trim();
  const webhookId = String(env.PAYPAL_WEBHOOK_ID || "").trim();
  if (!["sandbox", "live"].includes(mode) || !clientId || !clientSecret) return null;
  return { mode, clientId, clientSecret, webhookId, baseUrl: API[mode] };
}

async function accessToken(config, fetchImpl) {
  const auth = Buffer.from(config.clientId + ":" + config.clientSecret).toString("base64");
  const response = await fetchImpl(config.baseUrl + "/v1/oauth2/token", {
    method: "POST",
    headers: { Authorization: "Basic " + auth, "Content-Type": "application/x-www-form-urlencoded" },
    body: "grant_type=client_credentials",
    signal: AbortSignal.timeout(10000),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.access_token) throw new Error("Autenticazione PayPal non riuscita");
  return data.access_token;
}

async function paypalCall(config, path, { method = "GET", body, requestId, fetchImpl = fetch } = {}) {
  const token = await accessToken(config, fetchImpl);
  const response = await fetchImpl(config.baseUrl + path, {
    method,
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
      ...(requestId ? { "PayPal-Request-Id": requestId } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(15000),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error("Operazione PayPal non riuscita");
  return data;
}

export async function createPayPalOrder({ amountCents, reference, description, requestId, returnUrl, cancelUrl, env = process.env, fetchImpl = fetch }) {
  const config = paypalConfiguration(env);
  if (!config) throw new Error("Configurazione PayPal non valida");
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0 || !reference || !requestId)
    throw new Error("Dati ordine PayPal non validi");
  const order = await paypalCall(config, "/v2/checkout/orders", {
    method: "POST",
    requestId,
    fetchImpl,
    body: {
      intent: "CAPTURE",
      purchase_units: [{
        reference_id: reference,
        custom_id: reference,
        description: String(description || "Pagamento Artyou").slice(0, 127),
        amount: { currency_code: "EUR", value: (amountCents / 100).toFixed(2) },
      }],
      payment_source: { paypal: { experience_context: { user_action: "PAY_NOW", ...(returnUrl ? { return_url: returnUrl } : {}), ...(cancelUrl ? { cancel_url: cancelUrl } : {}) } } },
    },
  });
  const approvalUrl = order?.links?.find((link) => link.rel === "approve")?.href;
  if (order?.status !== "CREATED" || !order?.id || !approvalUrl)
    throw new Error("Ordine PayPal privo di link di approvazione");
  return { id: order.id, approvalUrl, status: order.status };
}

export async function capturePayPalOrder({ orderId, amountCents, reference, requestId, env = process.env, fetchImpl = fetch }) {
  const config = paypalConfiguration(env);
  if (!config || !orderId || !reference || !requestId || !Number.isSafeInteger(amountCents) || amountCents <= 0)
    throw new Error("Dati cattura PayPal non validi");
  const capture = await paypalCall(config, "/v2/checkout/orders/" + encodeURIComponent(orderId) + "/capture", {
    method: "POST", requestId, fetchImpl, body: {},
  });
  const unit = capture?.purchase_units?.[0];
  const payment = unit?.payments?.captures?.[0];
  if (
    capture?.status !== "COMPLETED" ||
    unit?.reference_id !== reference ||
    unit?.custom_id !== reference ||
    payment?.status !== "COMPLETED" ||
    payment?.amount?.currency_code !== "EUR" ||
    Math.round(Number(payment?.amount?.value) * 100) !== amountCents ||
    !payment?.id
  ) throw new Error("Cattura PayPal non riconciliata");
  return { orderId, captureId: payment.id, amountCents, status: "COMPLETED" };
}

export async function verifyPayPalWebhook({ headers, event, env = process.env, fetchImpl = fetch }) {
  const config = paypalConfiguration(env);
  if (!config || !config.webhookId) return false;
  const verification = await paypalCall(config, "/v1/notifications/verify-webhook-signature", {
    method: "POST", fetchImpl,
    body: {
      auth_algo: headers?.auth_algo,
      cert_url: headers?.cert_url,
      transmission_id: headers?.transmission_id,
      transmission_sig: headers?.transmission_sig,
      transmission_time: headers?.transmission_time,
      webhook_id: config.webhookId,
      webhook_event: event,
    },
  });
  return verification?.verification_status === "SUCCESS";
}
