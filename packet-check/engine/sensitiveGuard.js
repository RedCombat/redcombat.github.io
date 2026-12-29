/**
 * Client-side sensitive identifier guardrail.
 * Scans parsed text/cells locally for likely SSNs and Luhn-valid payment card numbers.
 * NEVER logs, returns, or renders raw matched values — returns masked summaries only.
 * Automated checks can miss unusual formats, scans, or handwriting.
 */

const HYPHENATED_SSN_RE = /(?<!\d)\b\d{3}-\d{2}-\d{4}\b(?!\d)/g;
const LABELED_SSN_RE = /\b(?:SSN|Social\s*Security(?:\s*(?:Number|Num|No\.?|#))?)\s*[:#\-]?\s*(\d{3}[-\s]?\d{2}[-\s]?\d{4})\b/gi;
const CARD_CANDIDATE_RE = /(?<!\d)(?:\d[ -]?){12,18}\d(?!\d)/g;

/**
 * Standard Luhn mod-10 checksum check for payment card validation.
 */
export function isValidLuhn(rawDigits) {
  const digits = String(rawDigits || '').replace(/\D/g, '');
  if (digits.length < 13 || digits.length > 19) return false;
  // Reject repeated single-digit placeholders like 0000000000000000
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

/**
 * Scans arbitrary text for likely SSNs and Luhn-valid payment card numbers.
 * Returns { blocked, ssnCount, cardCount, findings } with ZERO raw sensitive digits.
 */
export function scanTextForSensitiveData(text) {
  const input = String(text ?? '');
  if (!input) {
    return { blocked: false, ssnCount: 0, cardCount: 0, findings: [] };
  }

  const matchedSsnNormalized = new Set();

  // 1. Hyphenated SSN pattern: ###-##-#### (distinct from 3-3-4 phone or 4-2-2 date)
  for (const m of input.matchAll(HYPHENATED_SSN_RE)) {
    matchedSsnNormalized.add(m[0].replace(/\D/g, ''));
  }

  // 2. Labeled SSN pattern: "SSN" / "Social Security" + 9 digits
  for (const m of input.matchAll(LABELED_SSN_RE)) {
    const nine = String(m[1] || '').replace(/\D/g, '');
    if (nine.length === 9) {
      matchedSsnNormalized.add(nine);
    }
  }

  // 3. Luhn-checked payment card numbers (13–19 digits with optional spaces/hyphens)
  const matchedCards = new Set();
  for (const m of input.matchAll(CARD_CANDIDATE_RE)) {
    const raw = m[0];
    // Skip clearly separated hyphenated SSNs or mixed long phone/ID noise with double separators
    const digits = raw.replace(/\D/g, '');
    if (digits.length < 13 || digits.length > 19) continue;
    if (isValidLuhn(digits)) {
      matchedCards.add(digits);
    }
  }

  const ssnCount = matchedSsnNormalized.size;
  const cardCount = matchedCards.size;
  const findings = [];

  if (ssnCount > 0) {
    findings.push({
      type: 'ssn',
      count: ssnCount,
      masked: '***-**-****',
      label: `Likely Social Security number${ssnCount === 1 ? '' : 's'} (${ssnCount} masked match${ssnCount === 1 ? '' : 'es'})`
    });
  }

  if (cardCount > 0) {
    findings.push({
      type: 'payment-card',
      count: cardCount,
      masked: '****-****-****-****',
      label: `Likely payment card number${cardCount === 1 ? '' : 's'} (${cardCount} masked match${cardCount === 1 ? '' : 'es'})`
    });
  }

  return {
    blocked: ssnCount > 0 || cardCount > 0,
    ssnCount,
    cardCount,
    findings
  };
}

/**
 * Scans a matrix or array of row objects by flattening cell values cleanly.
 */
export function scanRowsForSensitiveData(rows) {
  if (!Array.isArray(rows) || rows.length === 0) {
    return { blocked: false, ssnCount: 0, cardCount: 0, findings: [] };
  }
  const combined = rows
    .map((r) => {
      if (Array.isArray(r)) return r.map((c) => String(c ?? '')).join(' | ');
      if (r && typeof r === 'object') return Object.values(r).map((v) => String(v ?? '')).join(' | ');
      return String(r ?? '');
    })
    .join('\n');
  return scanTextForSensitiveData(combined);
}

/**
 * Builds a halted, zero-raw-value DocumentCheckResult when sensitive IDs are spotted.
 * Raw file contents, snippets, crops, and rows are intentionally discarded.
 */
export function buildSensitiveBlockedResult(fileName, fileType, scanResult) {
  const labels = (scanResult.findings || []).map((f) => f.label).join(' and ') || 'Likely sensitive ID';
  const summary = `Processing halted safely — ${labels}. Raw values were masked and NOT displayed.`;

  return {
    fileName,
    fileType,
    detectedDocType: 'sensitive-blocked',
    detectedDocLabel: 'Blocked — Sensitive ID Detected',
    pageCount: 0,
    extractionSource: 'deterministic',
    status: 'red',
    sensitiveBlocked: true,
    sensitiveFindings: scanResult.findings || [],
    summary,
    flags: [
      {
        id: `sensitive-${fileName}`,
        severity: 'red',
        category: 'sensitive-data',
        title: 'Possible sensitive ID or card number detected (masked)',
        reason: `We stopped displaying "${fileName}" because we spotted: ${labels}. Please redact or black out Social Security numbers, Tax IDs, bank numbers, and card numbers before checking a file here.`,
        page: 0,
        location: fileName,
        actionHint: 'Click "Remove File" below to clear it from this tab immediately, then upload a redacted copy if needed.',
        technicalDetails: 'Client-side sensitive-data guardrail matched pattern rules and cleared raw text, table rows, and preview images from memory before rendering. Automated checks can miss unusual formats or handwriting.'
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
