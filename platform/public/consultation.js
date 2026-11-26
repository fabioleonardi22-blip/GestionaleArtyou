import { PORTAL_ORIGIN } from "./portal-origin.js";

const serverWritable =
  typeof process !== "undefined" &&
  ["beta", "production"].includes(process?.env?.ARTYOU_ENV);
const browserBeta =
  typeof window !== "undefined" &&
  (window.location.origin === PORTAL_ORIGIN ||
    /beta-operativa/.test(window.location.hostname) ||
    /^gestionaleartyou-beta(?:-|\\.)/.test(window.location.hostname));
export const consultationMode = !(serverWritable || browserBeta);
export const consultationMessage =
  "Modalità consultazione: i dati si aggiornano tramite importazione. Modifiche, pagamenti e invio email sono disattivati.";
const permittedPosts = new Set([
  "/api/access-role",
  "/api/auth/sign-in/email",
  "/api/auth/sign-up/email",
  "/api/register",
  "/api/auth/sign-out",
  "/api/import",
  "/api/mirror-import",
  "/api/mirror-reconcile",
  "/api/mirror-roster",
  "/api/student-test-access",
  "/api/activate-access",
  "/api/redeem-activation",
  "/api/backup",
  "/api/restore-preview",
  "/api/card-check",
  "/api/reports",
  "/api/relational-rebuild",
]);
export function consultationRequestAllowed(method, path) {
  const verb = String(method).toUpperCase();
  if (!path.startsWith("/api/")) return true;
  if (path.startsWith("/api/auth/"))
    return (
      (verb === "GET" && path === "/api/auth/get-session") ||
      (verb === "POST" && permittedPosts.has(path))
    );
  return (
    ["GET", "HEAD", "OPTIONS"].includes(verb) ||
    (verb === "POST" && permittedPosts.has(path))
  );
}
