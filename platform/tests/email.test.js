import { test } from "node:test";
import assert from "node:assert/strict";
import { sendEmail, emailEnabled } from "../lib/auth.js";
import { readiness } from "../lib/operations.js";

test("Consultation prevents email delivery even with opt in and provider credentials", async () => {
  const previous = {
    key: process.env.RESEND_API_KEY,
    from: process.env.EMAIL_FROM,
    enabled: process.env.EMAIL_DELIVERY_ENABLED,
    fetch: globalThis.fetch,
  };
  let calls = 0;
  try {
    process.env.RESEND_API_KEY = "test-not-a-real-key";
    process.env.EMAIL_FROM = "test@example.test";
    delete process.env.EMAIL_DELIVERY_ENABLED;
    globalThis.fetch = async () => {
      calls++;
      throw Error("Network must not be called");
    };
    await assert.rejects(
      sendEmail({ to: "recipient@example.test", subject: "Disabled", text: "Disabled" }),
      (error) => error.notAttempted === true,
    );
    process.env.EMAIL_DELIVERY_ENABLED = "false";
    await assert.rejects(
      sendEmail({ to: "recipient@example.test", subject: "Disabled", text: "Disabled" }),
      /sospeso/,
    );
    assert.equal(calls, 0);
    assert.equal(emailEnabled({ EMAIL_DELIVERY_ENABLED: "TRUE" }), false);
    process.env.EMAIL_DELIVERY_ENABLED = "true";
    await assert.rejects(
      sendEmail({ to: "recipient@example.test", subject: "Disabled", text: "Disabled" }),
      (error) => error.notAttempted === true,
    );
    assert.equal(calls, 0);
    assert.equal(emailEnabled({ EMAIL_DELIVERY_ENABLED: "true" }), false);
    assert.equal(readiness(process.env).find((s) => s.nome === "Email").configurato, false);
  } finally {
    globalThis.fetch = previous.fetch;
    for (const [name, value] of [
      ["RESEND_API_KEY", previous.key],
      ["EMAIL_FROM", previous.from],
      ["EMAIL_DELIVERY_ENABLED", previous.enabled],
    ])
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
  }
});
