/**
 * Text & metadata sanitization utilities for QuoteGuard (AlphaRail Studio).
 * Strips Unicode BiDi/RTL override characters, zero-width spoofing chars,
 * and ASCII control characters from untrusted on-chain token metadata.
 */

const BIDI_AND_INVISIBLE_RE = /[\u202A-\u202E\u2066-\u2069\u200E\u200F\u061C\u200B-\u200D\uFEFF\u00AD\u034F]/g;
const CONTROL_CHARS_RE = /[\x00-\x1F\x7F]/g;

/**
 * Strip BiDi overrides, zero-width joiners/spaces, and control chars.
 * @param {unknown} input
 * @param {string} fallback
 * @returns {string}
 */
export function sanitizeText(input, fallback = "") {
  if (typeof input !== "string") return fallback;
  const cleaned = input
    .replace(BIDI_AND_INVISIBLE_RE, "")
    .replace(CONTROL_CHARS_RE, "")
    .trim();
  return cleaned || fallback;
}

/**
 * Detect whether a string contained suspicious BiDi/invisible spoofing chars.
 * @param {unknown} input
 * @returns {boolean}
 */
export function hasSpoofingChars(input) {
  if (typeof input !== "string") return false;
  return BIDI_AND_INVISIBLE_RE.test(input) || CONTROL_CHARS_RE.test(input);
}

/**
 * Sanitize a normalized pool record's display fields in place / shallow clone.
 * @param {Record<string, any>} pool
 * @returns {Record<string, any>}
 */
export function sanitizePoolRecord(pool) {
  const rawName = pool.name ?? "";
  const rawSymbol = pool.baseSymbol ?? "";
  const rawQuoteSymbol = pool.quoteSymbol ?? "";
  const rawTokenName = pool.baseName ?? rawSymbol;

  const spoofDetected =
    hasSpoofingChars(rawName) ||
    hasSpoofingChars(rawSymbol) ||
    hasSpoofingChars(rawQuoteSymbol) ||
    hasSpoofingChars(rawTokenName);

  return {
    ...pool,
    name: sanitizeText(rawName, "UNKNOWN / UNKNOWN"),
    baseSymbol: sanitizeText(rawSymbol, "UNKNOWN"),
    baseName: sanitizeText(rawTokenName, "Unknown Token"),
    quoteSymbol: sanitizeText(rawQuoteSymbol, "UNKNOWN"),
    dexName: sanitizeText(pool.dexName, "solana-dex"),
    metadataSanitized: spoofDetected,
  };
}
