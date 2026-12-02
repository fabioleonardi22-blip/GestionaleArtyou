import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { legacyMirrorEnabled, requireLegacyMirrorEnabled } from "../lib/legacy-mirror-access.js";

test("legacy InfinityMundi routes remain permanently disabled, even with a stale enable flag", () => {
  for (const env of [
    {},
    { LEGACY_MIRROR_IMPORT_ENABLED: "false" },
    { LEGACY_MIRROR_IMPORT_ENABLED: "true" },
  ]) {
    assert.equal(legacyMirrorEnabled(env), false);
    assert.throws(
      () => requireLegacyMirrorEnabled(env),
      (error) => error.status === 410 && /definitivamente disattivate/.test(error.message),
    );
  }
});

test("all InfinityMundi HTTP routes fail closed at the route handler", () => {
  const server = readFileSync(new URL("../server.js", import.meta.url), "utf8");
  for (const route of ["mirror-roster", "mirror-reconcile", "mirror-import"]) {
    const marker = 'app.post("/api/' + route + '"';
    const start = server.indexOf(marker);
    assert.notEqual(start, -1, "route " + route + " must remain explicitly registered and blocked");
    const next = server.indexOf("\napp.", start + marker.length);
    const handler = server.slice(start, next < 0 ? server.length : next);
    assert.match(handler, /requireLegacyMirrorEnabled\(\)/, "route " + route + " must call the permanent blocker");
  }
});

test("retired InfinityMundi UI is not imported or exposed in the active navigation", () => {
  const nav = readFileSync(new URL("../public/ui/nav.js", import.meta.url), "utf8");
  const content = readFileSync(new URL("../public/ui/content.js", import.meta.url), "utf8");
  assert.doesNotMatch(nav, /Confronto InfinityMundi|Da riconciliare|Sincronizzazione/);
  assert.doesNotMatch(content, /from ["']\.\/sync\.js["']/);
  assert.doesNotMatch(content, /renderSyncDashboard|renderMirrorReconciliation|renderMirrorImport/);
  assert.match(content, /ui\.section === ["']sync["'] \|\| ui\.section === ["']reconcile["']/);
});
