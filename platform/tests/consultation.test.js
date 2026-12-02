import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { consultationMode, consultationRequestAllowed } from "../public/consultation.js";

test("Consultation mode stays read-only outside writable beta/production environments", () => {
  assert.equal(consultationMode, !["beta", "production"].includes(process.env.ARTYOU_ENV));
  const production = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", 'const m = await import("./public/consultation.js"); if (m.consultationMode) process.exit(1);'],
    { cwd: new URL("..", import.meta.url), env: { ...process.env, ARTYOU_ENV: "production" } },
  );
  assert.equal(production.status, 0, production.stderr.toString());
  const beta = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", 'const m = await import("./public/consultation.js"); if (m.consultationMode) process.exit(1);'],
    { cwd: new URL("..", import.meta.url), env: { ...process.env, ARTYOU_ENV: "beta" } },
  );
  assert.equal(beta.status, 0, beta.stderr.toString());
});

test("Consultation blocks all operational writes, webhook ingestion and unknown actions", () => {
  assert.equal(consultationMode, !["beta", "production"].includes(process.env.ARTYOU_ENV));
  for (const path of [
    "records/users", "records/courses", "enroll", "attendance", "payment",
    "membership", "profile", "calendar", "compose", "documents",
    "documents/upload", "plan", "card-action", "finance-action", "restore",
    "reminders", "send-draft", "checkout", "membership-checkout",
    "stripe-webhook", "unknown-new-action", "auth/request-password-reset",
    "auth/reset-password",
  ])
    assert.equal(consultationRequestAllowed("POST", "/api/" + path), false, path);
  assert.equal(consultationRequestAllowed("GET", "/api/auth/verify-email"), false);
  assert.equal(consultationRequestAllowed("DELETE", "/api/records/users"), false);
});

test("Consultation preserves sign in, read operations, reports and backup verification", () => {
  for (const path of [
    "auth/sign-in/email", "auth/sign-up/email", "activate-access",
    "auth/sign-out", "backup", "database-backup", "database-backup-verify", "restore-preview", "card-check", "reports",
  ])
    assert.equal(consultationRequestAllowed("POST", "/api/" + path), true, path);
  for (const path of [
    "state", "operations", "quality", "access-settings",
    "documents/id/content", "auth/get-session",
  ])
    assert.equal(consultationRequestAllowed("GET", "/api/" + path), true, path);
  assert.equal(consultationRequestAllowed("POST", "/api/import"), false);
  assert.equal(consultationRequestAllowed("POST", "/api/import/extra"), false);
  assert.equal(consultationRequestAllowed("POST", "/api/clean-start"), false);
});
