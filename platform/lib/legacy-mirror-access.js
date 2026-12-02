import { HttpError } from "./access.js";

export const legacyMirrorEnabled = () => false;

export function requireLegacyMirrorEnabled() {
  throw new HttpError(
    410,
    "Importazione e riconciliazione InfinityMundi definitivamente disattivate: Artyou opera in autonomia.",
  );
}
