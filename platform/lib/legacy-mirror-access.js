import { HttpError } from "./access.js";

export const legacyMirrorEnabled = (env = process.env) =>
  env.LEGACY_MIRROR_IMPORT_ENABLED === "true";

export function requireLegacyMirrorEnabled(env = process.env) {
  if (!legacyMirrorEnabled(env))
    throw new HttpError(410, "Importazione e riconciliazione InfinityMundi disattivate: Artyou opera in autonomia.");
}
