import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const server = readFileSync(new URL("../server.js", import.meta.url), "utf8");
const operationsUi = readFileSync(new URL("../public/ui/operations.js", import.meta.url), "utf8");

const routeBlock = (path) => {
  const marker = 'app.post("' + path + '"';
  const start = server.indexOf(marker);
  assert.notEqual(start, -1, path + " route must exist");
  const end = server.indexOf(String.fromCharCode(10) + "app.", start + marker.length);
  return server.slice(start, end < 0 ? server.length : end);
};

test("student test-account provisioning is unavailable outside isolated E2E mode", () => {
  const route = routeBlock("/api/student-test-access");
  const guard = route.indexOf('if (!betaMode() || process.env.ARTYOU_E2E_TEST_MODE !== "true")');
  const cleanup = route.indexOf("const cleanup =");
  assert.ok(guard >= 0, "route must require beta and explicit E2E mode");
  assert.ok(cleanup > guard, "guard must run before any test-account cleanup or creation");
  assert.ok(route.includes('new HttpError(404, "Fixture E2E non disponibile")'));
  assert.ok(
    server.includes('e2eTestMode: betaMode() && process.env.ARTYOU_E2E_TEST_MODE === "true"'),
    "the UI receives only the non-secret E2E-mode capability flag",
  );
  assert.ok(
    operationsUi.includes("if (ui.snapshot.capabilities?.e2eTestMode === true)"),
    "the temporary-account controls must be hidden outside isolated E2E mode",
  );
});
