import test from "node:test";
import assert from "node:assert/strict";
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
