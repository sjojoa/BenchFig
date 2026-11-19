export { sanitizeSvg, containsActiveSvgContent, isSafePaint } from "./strictSvg";
export type { SanitizeResult } from "./strictSvg";
import { sanitizeSvg, type SanitizeResult } from "./strictSvg";
import { normalizeLibrarySvg } from "../../../../scripts/normalize-library-svg.mjs";

/** User SVG imports get the library's authoring cleanup first; sanitizeSvg still decides what is allowed. */
export function sanitizeImportedSvg(raw: string): SanitizeResult {
  let normalized: { svg: string; changes: string[] };
  // A file the cleanup refuses gets the strict sanitizer's specific error message instead.
  try { normalized = normalizeLibrarySvg(raw); } catch { return sanitizeSvg(raw); }
  const result = sanitizeSvg(normalized.svg);
  return { ...result, changed: result.changed || normalized.changes.length > 0 };
}
