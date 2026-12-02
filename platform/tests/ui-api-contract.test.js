import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

const read = (relative) => readFileSync(new URL(relative, import.meta.url), "utf8");

test("active UI API calls map to registered server endpoints", () => {
  const uiFiles = readdirSync(new URL("../public/ui/", import.meta.url))
    .filter((name) => name.endsWith(".js") && name !== "sync.js");
  const sources = [
    read("../public/app.js"),
    read("../public/member-portal.js"),
    ...uiFiles.map((name) => read("../public/ui/" + name)),
  ].join("\n");
  const server = read("../server.js");
  const routes = new Set(
    [...server.matchAll(/\bapp\.(?:get|post|put|patch|delete|all)\s*\(\s*["'](\/api\/[^"']+)["']/g)]
      .map((match) => match[1]),
  );

  const generatedStart = server.indexOf("for (const [path, fn] of [");
  const generatedEnd = server.indexOf('app.get("/api/payment-reminders/:enrollment"', generatedStart);
  assert.notEqual(generatedStart, -1, "generated action routes must remain discoverable");
  assert.notEqual(generatedEnd, -1, "generated action route block must have a clear end");
  const generatedRoutes = server.slice(generatedStart, generatedEnd);
  for (const match of generatedRoutes.matchAll(/\["([^"]+)",\s*[A-Za-z_$][\w$]*\]/g))
    routes.add("/api/" + match[1]);

  const calls = [...sources.matchAll(/\b(?:api|write)\s*\(\s*["']([^"']+)["']/g)]
    .map((match) => match[1]);
  const missing = [...new Set(calls)].filter((path) => {
    // These endpoints exist only in the isolated demo engine, never on the live server.
    if (path.startsWith("offline-")) return false;
    if (path.startsWith("auth/")) return !routes.has("/api/auth/*splat");
    const endpoint = "/api/" + path;
    if (routes.has(endpoint)) return false;
    if ([...routes].some((route) => route.includes("/:") && new RegExp("^" + route.replace(/:[^/]+/g, "[^/]+") + "$").test(endpoint))) return false;
    if (path.endsWith("/") && [...routes].some((route) => route.startsWith(endpoint))) return false;
    return true;
  });
  assert.deepEqual(missing, [], "UI endpoints without a matching server route");
  assert.doesNotMatch(sources, /\b(?:api|write)\s*\(\s*["']mirror-/);
});
