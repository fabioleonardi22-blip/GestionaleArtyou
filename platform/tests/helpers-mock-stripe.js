// Mock minimale dell'API Stripe (solo POST /v1/checkout/sessions) su loopback. Nessuna rete esterna.
import http from "node:http";

export async function startMockStripe({ failNext = 0 } = {}) {
  const requests = [];
  const byKey = new Map();
  let fail = failNext;
  let n = 0;
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const form = Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString()));
      const record = {
        method: req.method,
        path: req.url,
        auth: req.headers.authorization,
        idem: req.headers["idempotency-key"],
        form,
      };
      requests.push(record);
      const send = (code, body) => {
        res.writeHead(code, { "content-type": "application/json" });
        res.end(JSON.stringify(body));
      };
      if (req.method !== "POST" || req.url !== "/v1/checkout/sessions")
        return send(404, { error: { message: "mock: non supportato" } });
      if (fail > 0) {
        fail--;
        return send(500, { error: { type: "api_error", message: "mock failure" } });
      }
      const key = record.idem;
      if (key && byKey.has(key)) return send(200, byKey.get(key));
      n++;
      const session = {
        id: "cs_test_mock_" + n,
        object: "checkout.session",
        url: "https://checkout.stripe.test/c/pay/cs_test_mock_" + n,
        amount_total: Number(form["line_items[0][price_data][unit_amount]"]),
        currency: form["line_items[0][price_data][currency]"],
        payment_status: "unpaid",
        client_reference_id: form.client_reference_id,
        metadata: { enrollment: form["metadata[enrollment]"], membership: form["metadata[membership]"] },
        livemode: false,
      };
      if (key) byKey.set(key, session);
      send(200, session);
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return {
    url: "http://127.0.0.1:" + server.address().port,
    requests,
    failNext: (k) => (fail = k),
    close: () => new Promise((r) => server.close(r)),
  };
}
