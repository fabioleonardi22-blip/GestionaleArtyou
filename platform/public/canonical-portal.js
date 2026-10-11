import { canonicalPortalUrl } from "./portal-origin.js";
const canonical = canonicalPortalUrl(location.href);
if (canonical) location.replace(canonical);
