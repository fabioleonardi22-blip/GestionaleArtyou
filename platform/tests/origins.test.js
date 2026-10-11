import { test } from "node:test";
import assert from "node:assert/strict";
import { applicationOrigins, checkOrigin } from "../lib/access.js";
test("Only explicitly configured exact origins may write through the Vercel portal", () => {
  const origins = applicationOrigins({
    APP_ORIGIN: "https://backend.example.test",
    ADDITIONAL_APP_ORIGINS: "https://portal.example.test",
  });
  for (const origin of origins)
    assert.doesNotThrow(() => checkOrigin({ method: "POST", headers: { origin } }, origins));
  for (const origin of [
    undefined,
    "null",
    "https://evil.test",
    "https://portal.example.test.evil.test",
    "https://portal.example.test:444",
    "http://portal.example.test",
  ])
    assert.throws(() => checkOrigin({ method: "POST", headers: { origin } }, origins));
});
test("Origin configuration rejects wildcard domains and URL credentials or paths", () => {
  for (const origin of [
    "https://*.vercel.app",
    "https://user:pass@portal.example.test",
    "https://portal.example.test/path",
    "https://portal.example.test?token=x",
    "http://public.example.test",
  ])
    assert.throws(() =>
      applicationOrigins({ APP_ORIGIN: "https://backend.example.test", ADDITIONAL_APP_ORIGINS: origin }),
    );
});
