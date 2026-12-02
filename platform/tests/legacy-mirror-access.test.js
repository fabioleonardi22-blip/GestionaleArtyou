import test from "node:test";
import assert from "node:assert/strict";
import { legacyMirrorEnabled, requireLegacyMirrorEnabled } from "../lib/legacy-mirror-access.js";

test("legacy InfinityMundi routes are disabled unless explicitly enabled for a one-time migration", () => {
  assert.equal(legacyMirrorEnabled({}), false);
  assert.equal(legacyMirrorEnabled({ LEGACY_MIRROR_IMPORT_ENABLED: "false" }), false);
  assert.equal(legacyMirrorEnabled({ LEGACY_MIRROR_IMPORT_ENABLED: "true" }), true);
  assert.throws(
    () => requireLegacyMirrorEnabled({}),
    (error) => error.status === 410 && /Artyou opera in autonomia/.test(error.message),
  );
  assert.doesNotThrow(() => requireLegacyMirrorEnabled({ LEGACY_MIRROR_IMPORT_ENABLED: "true" }));
});
