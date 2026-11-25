export const PORTAL_ORIGIN = "https://gestionaleartyou-git-integration-fresh-install-ma-e7d2bd-weroad.vercel.app";
export const BACKEND_ORIGIN = "https://gestionale-clean-test.up.railway.app";
// Preserve all configured origins. Only this application's known backend has a default portal.
export function portalOriginFor(env) {
  return (
    env.CANONICAL_APP_ORIGIN ||
    ([PORTAL_ORIGIN, BACKEND_ORIGIN].includes(env.APP_ORIGIN) ||
    env.RAILWAY_PUBLIC_DOMAIN === new URL(BACKEND_ORIGIN).hostname
      ? PORTAL_ORIGIN
      : undefined)
  );
}
export function canonicalPortalUrl(href) {
  const url = new URL(href);
  return url.origin === BACKEND_ORIGIN ? PORTAL_ORIGIN + url.pathname + url.search + url.hash : null;
}
