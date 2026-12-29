/**
 * Client-side sensitive identifier guardrail.
 * Scans parsed text/cells locally for:
 *   1. Likely SSNs (strict hyphenated ###-##-#### or labeled SSN/Social Security + 9 digits) — ALWAYS hard-blocked.
 *   2. Likely payment card numbers (strict non-alphanumeric boundaries, realistic shapes,
 *      matching separators, valid Visa/Mastercard/Amex/Discover IIN/BIN prefix + length, AND Luhn check).
 *      Unlabeled card-pattern matches allow a human "Not sensitive — Check anyway (local only)" override.
 *
 * NEVER logs, returns, or renders raw matched values — returns masked shapes & counts only.
 * Automated pattern checks can miss unusual formats, scans, or handwriting.
 */

const HYPHENATED_SSN_RE = /(?<![A-Za-z0-9])\d{3}-\d{2}-\d{4}(?![A-Za-z0-9])/g;
const LABELED_SSN_RE =
  /(?<![A-Za-z0-9])(?:SSN|Social\s*Security(?:\s*(?:Number|Num|No\.?|#))?)\s*[:#\-]?\s*(\d{3}[-\s]?\d{2}[-\s]?\d{4})(?![A-Za-z0-9])/gi;

// Strict non-alphanumeric boundaries + realistic card groupings only (no 5-5-5, 8-5, or letter-prefixed METAR codes)
const CARD_CANDIDATE_RE =
  /(?<![A-Za-z0-9])(\d{13,19}|\d{4}[- ]\d{4}[- ]\d{4}[- ]\d{4}|\d{4}[- ]\d{6}[- ]\d{5}|\d{4}[- ]\d{4}[- ]\d{4}[- ]\d{4}[- ]\d{3})(?![A-Za-z0-9])/g;

/**
 * Verifies consistent separator usage inside grouped card candidates.
 * Allows contiguous digits, all hyphens, or all spaces — rejects mixed separators.
 */
function hasConsistentSeparators(raw) {
  const hasDash = raw.includes('-');
  const hasSpace = raw.includes(' ');
  return !(hasDash && hasSpace);
}

/**
 * Returns the card brand if digits match a valid IIN/BIN prefix and length, else null.
 */
export function detectCardBrand(rawDigits) {
  const digits = String(rawDigits || '').replace(/\D/g, '');
  const len = digits.length;

  // Visa: 4xxx, lengths 13, 16, 19
  if (/^4/.test(digits) && (len === 13 || len === 16 || len === 19)) {
    return 'Visa';
  }
  // Mastercard: 51-55 or 2221-2720, length 16
  if (/^(?:5[1-5]|222[1-9]|22[3-9]\d|2[3-6]\d{2}|27[01]\d|2720)/.test(digits) && len === 16) {
    return 'Mastercard';
  }
  // American Express: 34 or 37, length 15
  if (/^3[47]/.test(digits) && len === 15) {
    return 'Amex';
  }
  // Discover: 6011, 65, 644-649, or 622126-622925, lengths 16 or 19
  if (
    /^(?:6011|65|64[4-9]|622(?:12[6-9]|1[3-9]\d|[2-8]\d{2}|9[01]\d|92[0-5]))/.test(digits) &&
    (len === 16 || len === 19)
  ) {
    return 'Discover';
  }
  return null;
}

/**
 * Standard Luhn mod-10 checksum check for payment card validation.
 */
export function isValidLuhn(rawDigits) {
  const digits = String(rawDigits || '').replace(/\D/g, '');
  if (digits.length < 13 || digits.length > 19) return false;
  if (/^(\d)\1+$/.test(digits)) return false;

  let sum = 0;
  let shouldDouble = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let digit = digits.charCodeAt(i) - 48;
    if (shouldDouble) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
}

function maskCardShape(digits) {
  const last4 = digits.slice(-4);
  return `****-****-****-${last4}`;
}

/**
 * Scans arbitrary text for likely SSNs and strict Luhn-valid payment card numbers.
 * Options:
 *   - allowUnlabeledCardOverride: if true, ignores unlabeled card-pattern hits (still hard-blocks SSNs).
 */
export function scanTextForSensitiveData(text, options = {}) {
  const allowCardOverride = Boolean(options.allowUnlabeledCardOverride);
  const input = String(text ?? '');
  if (!input) {
    return {
      blocked: false,
      hardBlocked: false,
      softOverrideAllowed: false,
      ssnCount: 0,
      cardCount: 0,
      findings: [],
      maskedShapes: []
    };
  }

  // 1. Strict SSN checks (always hard-blocked)
  const matchedSsnKeys = new Set();
  for (const m of input.matchAll(HYPHENATED_SSN_RE)) {
    matchedSsnKeys.add(m[0].replace(/\D/g, ''));
  }
  for (const m of input.matchAll(LABELED_SSN_RE)) {
    const nine = String(m[1] || '').replace(/\D/g, '');
    if (nine.length === 9) matchedSsnKeys.add(nine);
  }

  // 2. Strict payment-card checks (boundary + shape + matching separator + IIN/BIN + Luhn)
  const matchedCards = new Map(); // digits -> { brand, len, masked }
  if (!allowCardOverride) {
    for (const m of input.matchAll(CARD_CANDIDATE_RE)) {
      const raw = m[1];
      if (!hasConsistentSeparators(raw)) continue;
      const digits = raw.replace(/\D/g, '');
      const brand = detectCardBrand(digits);
      if (!brand) continue;
      if (!isValidLuhn(digits)) continue;
      if (!matchedCards.has(digits)) {
        matchedCards.set(digits, {
          brand,
          len: digits.length,
          masked: maskCardShape(digits)
        });
      }
    }
  }

  const ssnCount = matchedSsnKeys.size;
  const cardCount = matchedCards.size;
  const findings = [];
  const maskedShapes = [];

  if (ssnCount > 0) {
    findings.push({
      type: 'ssn',
      count: ssnCount,
      masked: '***-**-****',
      label: `Likely Social Security number${ssnCount === 1 ? '' : 's'} (${ssnCount} masked match${ssnCount === 1 ? '' : 'es'})`
    });
    maskedShapes.push(`***-**-**** (9-digit SSN shape, count: ${ssnCount})`);
  }

  if (cardCount > 0) {
    findings.push({
      type: 'payment-card',
      count: cardCount,
      masked: '****-****-****-****',
      label: `Likely payment card number${cardCount === 1 ? '' : 's'} (${cardCount} masked match${cardCount === 1 ? '' : 'es'})`
    });
    for (const info of Array.from(matchedCards.values()).slice(0, 5)) {
      maskedShapes.push(`${info.masked} (${info.len}-digit ${info.brand} shape)`);
    }
    if (cardCount > 5) {
      maskedShapes.push(`...plus ${cardCount - 5} more masked match(es)`);
    }
  }

  const hardBlocked = ssnCount > 0;
  const softOverrideAllowed = cardCount > 0 && !hardBlocked;

  return {
    blocked: hardBlocked || cardCount > 0,
    hardBlocked,
    softOverrideAllowed,
    ssnCount,
    cardCount,
    findings,
    maskedShapes
  };
}

/**
 * Scans a matrix or array of row objects by flattening cell values cleanly.
 */
export function scanRowsForSensitiveData(rows, options = {}) {
  if (!Array.isArray(rows) || rows.length === 0) {
    return {
      blocked: false,
      hardBlocked: false,
      softOverrideAllowed: false,
      ssnCount: 0,
      cardCount: 0,
      findings: [],
      maskedShapes: []
    };
  }
  const combined = rows
    .map((r) => {
      if (Array.isArray(r)) return r.map((c) => String(c ?? '')).join(' | ');
      if (r && typeof r === 'object') return Object.values(r).map((v) => String(v ?? '')).join(' | ');
      return String(r ?? '');
    })
    .join('\n');
  return scanTextForSensitiveData(combined, options);
}

/**
 * Builds a halted, zero-raw-value DocumentCheckResult when sensitive IDs are spotted.
 * Raw file contents, snippets, crops, and rows are intentionally discarded.
 */
export function buildSensitiveBlockedResult(fileName, fileType, scanResult, originalFile = null) {
  const labels = (scanResult.findings || []).map((f) => f.label).join(' and ') || 'Likely sensitive ID';
  const shapesText =
    scanResult.maskedShapes && scanResult.maskedShapes.length > 0
      ? scanResult.maskedShapes.join('; ')
      : 'masked match';

  const summary = `Stopped checking "${fileName}" — ${labels}.`;

  return {
    fileName,
    fileType,
    detectedDocType: 'sensitive-blocked',
    detectedDocLabel: scanResult.hardBlocked ? 'Blocked — Possible SSN' : 'Blocked — Possible Card Pattern',
    pageCount: 0,
    extractionSource: 'deterministic',
    status: 'red',
    sensitiveBlocked: true,
    hardBlocked: Boolean(scanResult.hardBlocked),
    softOverrideAllowed: Boolean(scanResult.softOverrideAllowed),
    sensitiveFindings: scanResult.findings || [],
    maskedShapes: scanResult.maskedShapes || [],
    originalFileRef: scanResult.softOverrideAllowed ? originalFile : null,
    summary,
    flags: [
      {
        id: `sensitive-${fileName}`,
        severity: 'red',
        category: 'sensitive-data',
        title: scanResult.hardBlocked
          ? 'Possible Social Security number detected'
          : 'Possible payment card number detected',
        reason: `Stopped checking this file because it looks like it contains: ${labels}. Raw values were cleared and not displayed.`,
        page: 0,
        location: fileName,
        actionHint: scanResult.softOverrideAllowed
          ? 'If this is real payment data, remove the file and redact it. If it is a harmless code or ID, you can check it locally anyway. Automated pattern checks can miss unusual formats or handwriting.'
          : 'Please redact sensitive IDs before checking this file again. Automated pattern checks can miss unusual formats or handwriting.',
        technicalDetails: `Masked pattern shapes: ${shapesText}. Client-side guardrail cleared raw text, rows, and preview images before rendering.`
      }
    ],
    autoFixes: [],
    previewCrops: [],
    rows: [],
    rawSnippet: '',
    needsOcrOffer: false,
    ocrPageBuffers: []
  };
}
