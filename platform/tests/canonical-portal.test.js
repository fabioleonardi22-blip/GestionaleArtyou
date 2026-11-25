import { test } from "node:test";
import assert from "node:assert/strict";
import {
  PORTAL_ORIGIN,
  BACKEND_ORIGIN,
  portalOriginFor,
  canonicalPortalUrl,
} from "../public/portal-origin.js";
import { applicationOrigins, checkOrigin } from "../lib/access.js";
test("Known Railway backend trusts the canonical portal while preserving configured origins", () => {
  const origins = applicationOrigins({
    APP_ORIGIN: BACKEND_ORIGIN,
    ADDITIONAL_APP_ORIGINS: "https://extra.example.test",
  });
  assert.deepEqual(origins, [BACKEND_ORIGIN, PORTAL_ORIGIN, "https://extra.example.test"]);
  assert.doesNotThrow(() => checkOrigin({ method: "POST", headers: { origin: PORTAL_ORIGIN } }, origins));
  for (const origin of [
    "https://gestionaleartyou.vercel.app.evil.test",
    "https://evil.vercel.app",
    "http://gestionaleartyou.vercel.app",
  ])
    assert.throws(() => checkOrigin({ method: "POST", headers: { origin } }, origins));
});
test("Backend deep links move to one portal without a proxy redirect loop", () => {
  assert.equal(canonicalPortalUrl(BACKEND_ORIGIN + "/?view=1#courses"), PORTAL_ORIGIN + "/?view=1#courses");
  assert.equal(canonicalPortalUrl(PORTAL_ORIGIN + "/#courses"), null);
  assert.equal(canonicalPortalUrl("http://localhost:3000/"), null);
  assert.equal(canonicalPortalUrl("https://unrelated.up.railway.app/"), null);
});
test("Unrelated environments never inherit the production portal without explicit configuration", () => {
  assert.equal(portalOriginFor({ APP_ORIGIN: "https://isolated.example.test" }), undefined);
  assert.deepEqual(applicationOrigins({ APP_ORIGIN: "https://isolated.example.test" }), [
    "https://isolated.example.test",
  ]);
  assert.equal(portalOriginFor({ APP_ORIGIN: BACKEND_ORIGIN }), PORTAL_ORIGIN);
  assert.throws(() =>
    applicationOrigins({ APP_ORIGIN: BACKEND_ORIGIN, CANONICAL_APP_ORIGIN: "https://*.vercel.app" }),
  );
});

test("The known Railway public domain also fixes a legacy APP_ORIGIN without removing it", () => {
  const origins = applicationOrigins({
    APP_ORIGIN: "https://legacy.example.test",
    RAILWAY_PUBLIC_DOMAIN: new URL(BACKEND_ORIGIN).hostname,
  });
  assert.deepEqual(origins, ["https://legacy.example.test", PORTAL_ORIGIN]);
});
