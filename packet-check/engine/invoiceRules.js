/**
 * Deterministic Vendor Invoice & Sheet cleanup + validation engine.
 * - Cleans harmless spacing/casing/date/currency formatting
 * - Flags duplicates, >15% price jumps vs. item median, and math mismatches (Amber)
 * - Holds back missing identifiers or unreadable totals like "TBD" (Red)
 * - Never silently guesses missing numbers or converts bad totals to $0.00
 */

import { INVOICE_SCHEMA } from '../config/checklists.js';
import { createLogEntry } from './auditLog.js';

export function formatCurrency(num) {
  if (typeof num !== 'number' || !Number.isFinite(num)) return '';
  return (
    '$' +
    num.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    })
  );
}

export function toTitleCaseClean(str) {
  const collapsed = String(str ?? '').trim().replace(/\s+/g, ' ');
  if (!collapsed) return '';
  return collapsed.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

export function cleanItemText(str) {
  const collapsed = String(str ?? '').trim().replace(/\s+/g, ' ');
  if (!collapsed) return '';
  if (collapsed === collapsed.toLowerCase()) {
    return collapsed.replace(/\b[a-z]/g, (c) => c.toUpperCase());
  }
  return collapsed;
}

/**
 * Normalizes common date inputs to YYYY-MM-DD without timezone drift.
 * Accepts Date objects (treated as UTC to align with SheetJS CE 0.20.x), ISO strings,
 * YYYY/MM/DD, MM/DD/YYYY, MM-DD-YY, and "Dec 3, 2026".
 */
export function normalizeDate(raw) {
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    const y = raw.getUTCFullYear();
    const mo = String(raw.getUTCMonth() + 1).padStart(2, '0');
    const da = String(raw.getUTCDate()).padStart(2, '0');
    return `${y}-${mo}-${da}`;
  }

  const s = String(raw ?? '').trim();
  if (!s) return '';

  // Already YYYY-MM-DD (or ISO timestamp prefix)
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/);
  if (m) {
    return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  }

  // YYYY/MM/DD
  m = s.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/);
  if (m) {
    return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  }

  // MM/DD/YYYY or MM-DD-YY
  m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
  if (m) {
    const year = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${year}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  }

  // Month name format e.g. "Dec 3, 2026"
  const parsed = Date.parse(s);
  if (!Number.isNaN(parsed)) {
    const d = new Date(parsed);
    const y = d.getFullYear();
    const mo = String(d.getMonth() + 1).padStart(2, '0');
    const da = String(d.getDate()).padStart(2, '0');
    return `${y}-${mo}-${da}`;
  }

  return s;
}

/**
 * Parses money strings such as "$ 8.50", "USD 14.50", "1,234.56", or "(42.00)".
 * Returns null for unreadable values like "TBD", "N/A", or blank strings.
 */
export function parseMoney(raw) {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null;
  }
  const s = String(raw ?? '').trim();
  if (!s) return null;

  // Reject obvious non-numeric placeholders politely
  if (/^(tbd|n\/?a|pending|unknown|\?+|-+)$/i.test(s)) return null;

  let negative = false;
  let working = s;
  if (/^\(.*\)$/.test(working)) {
    negative = true;
    working = working.slice(1, -1);
  }

  const cleaned = working.replace(/USD/gi, '').replace(/[$,\s]/g, '');
  if (!cleaned || !/^-?\d+(\.\d+)?$/.test(cleaned)) return null;
  const num = Number(cleaned);
  if (!Number.isFinite(num)) return null;
  return negative ? -Math.abs(num) : num;
}

export function parseQty(raw) {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null;
  }
  const s = String(raw ?? '').trim();
  if (!s) return null;
  const cleaned = s.replace(/,/g, '');
  if (!/^-?\d+(\.\d+)?$/.test(cleaned)) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

export function computeMedian(nums) {
  if (!Array.isArray(nums) || nums.length === 0) return null;
  const sorted = nums.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Cleans and validates an array of raw invoice rows.
 * Returns { rows, logs, summary } with deterministic Amber / Red / Green classification.
 */
export function processInvoiceRows(rawRows, options = {}) {
  const thresholdPct =
    typeof options.priceJumpThresholdPct === 'number'
      ? options.priceJumpThresholdPct
      : INVOICE_SCHEMA.priceJumpThresholdPct;
  const tolerance =
    typeof options.mathToleranceDollars === 'number'
      ? options.mathToleranceDollars
      : INVOICE_SCHEMA.mathToleranceDollars;

  const processed = [];
  const logs = [];

  // Pass 1: Normalize harmless formatting and record diffs
  rawRows.forEach((raw, idx) => {
    const rowNum = idx + 1;
    const diffs = [];

    const rawVendorStr = String(raw.vendor ?? '');
    const cleanVendor = toTitleCaseClean(rawVendorStr);
    if (cleanVendor && cleanVendor !== rawVendorStr) {
      diffs.push({ field: 'Vendor', before: rawVendorStr, after: cleanVendor });
    }

    const rawInvStr = String(raw.invoice ?? '');
    const cleanInvoice = rawInvStr.trim().toUpperCase();
    if (cleanInvoice && cleanInvoice !== rawInvStr) {
      diffs.push({ field: 'Invoice #', before: rawInvStr, after: cleanInvoice });
    }

    const rawDateDisplay = raw.date instanceof Date ? raw.date.toISOString().slice(0, 10) : String(raw.date ?? '');
    const cleanDate = normalizeDate(raw.date);
    if (cleanDate && cleanDate !== rawDateDisplay) {
      diffs.push({ field: 'Date', before: rawDateDisplay, after: cleanDate });
    }

    const rawItemStr = String(raw.item ?? '');
    const cleanItem = cleanItemText(rawItemStr);
    if (cleanItem && cleanItem !== rawItemStr) {
      diffs.push({ field: 'Item', before: rawItemStr, after: cleanItem });
    }

    const qtyVal = parseQty(raw.qty);

    const unitNum = parseMoney(raw.unitPrice);
    const rawUnitStr = String(raw.unitPrice ?? '').trim();
    const formattedUnit = unitNum !== null ? formatCurrency(unitNum) : '';
    if (unitNum !== null && rawUnitStr !== formattedUnit) {
      diffs.push({ field: 'Unit Price', before: rawUnitStr, after: formattedUnit });
    }

    const totalNum = parseMoney(raw.lineTotal);
    const rawTotalStr = String(raw.lineTotal ?? '').trim();
    const formattedTotal = totalNum !== null ? formatCurrency(totalNum) : '';
    if (totalNum !== null && rawTotalStr !== formattedTotal) {
      diffs.push({ field: 'Line Total', before: rawTotalStr, after: formattedTotal });
    }

    diffs.forEach((d) => {
      logs.push(
        createLogEntry({
          itemRef: `Row #${rowNum}`,
          who: 'Auto-Clean',
          field: d.field,
          before: d.before,
          after: d.after,
          note: 'Standardized formatting'
        })
      );
    });

    processed.push({
      id: `row-${rowNum}`,
      rowNum,
      source: raw.source || 'uploaded.csv',
      original: {
        source: raw.source || 'uploaded.csv',
        vendor: rawVendorStr,
        invoice: rawInvStr,
        date: rawDateDisplay,
        item: rawItemStr,
        qty: String(raw.qty ?? ''),
        unitPrice: rawUnitStr,
        lineTotal: rawTotalStr
      },
      vendor: cleanVendor,
      invoice: cleanInvoice,
      date: cleanDate,
      item: cleanItem,
      qty: qtyVal,
      unitPrice: unitNum,
      lineTotal: totalNum,
      diffs,
      status: 'green',
      flags: [],
      reason: ''
    });
  });

  // Collect unit prices per item for median price-jump comparison
  const itemPrices = new Map();
  processed.forEach((r) => {
    if (r.item && r.unitPrice !== null) {
      const key = r.item.toLowerCase();
      if (!itemPrices.has(key)) itemPrices.set(key, []);
      itemPrices.get(key).push(r.unitPrice);
    }
  });

  // Track seen Vendor + Invoice # pairs for duplicate detection
  const seenInvoices = new Map();

  // Pass 2: Deterministic Red and Amber checks
  processed.forEach((r) => {
    const redReasons = [];
    if (!r.vendor) redReasons.push('Missing Vendor');
    if (!r.invoice) redReasons.push('Missing Invoice #');
    if (!r.date) redReasons.push('Missing Date');
    if (r.qty === null) redReasons.push('Unreadable Qty');
    if (r.unitPrice === null) redReasons.push('Unreadable Unit Price');
    if (r.lineTotal === null) {
      const rawTotal = r.original.lineTotal;
      redReasons.push(rawTotal ? `Unreadable Total ("${rawTotal}")` : 'Missing Total');
    }

    if (redReasons.length > 0) {
      r.status = 'red';
      r.flags = redReasons;
      r.reason = `Held Back: ${redReasons.join(' and ')}`;
      return;
    }

    const amberReasons = [];

    // Duplicate invoice check (vendor + invoice #)
    const dupKey = `${r.vendor.toLowerCase()}|${r.invoice.toLowerCase()}`;
    if (seenInvoices.has(dupKey)) {
      amberReasons.push(`Possible Duplicate of Row #${seenInvoices.get(dupKey)} (${r.invoice})`);
    } else {
      seenInvoices.set(dupKey, r.rowNum);
    }

    // >15% price-jump check vs. item median
    const itemKey = r.item.toLowerCase();
    const prices = itemPrices.get(itemKey);
    if (prices && prices.length >= 2 && r.unitPrice !== null) {
      const med = computeMedian(prices);
      const ratioLimit = 1 + thresholdPct / 100;
      if (med && med > 0 && r.unitPrice > med * ratioLimit + 1e-9) {
        const pct = Math.round(((r.unitPrice - med) / med) * 100);
        amberReasons.push(`Price Jump (+${pct}% vs median ${formatCurrency(med)})`);
      }
    }

    // Math mismatch check (Qty × Unit Price vs Line Total)
    if (r.qty !== null && r.unitPrice !== null && r.lineTotal !== null) {
      const expected = Math.round(r.qty * r.unitPrice * 100) / 100;
      if (Math.abs(expected - r.lineTotal) > tolerance) {
        amberReasons.push(
          `Math Mismatch (${r.qty} × ${formatCurrency(r.unitPrice)} = ${formatCurrency(expected)}, billed ${formatCurrency(r.lineTotal)})`
        );
      }
    }

    if (amberReasons.length > 0) {
      r.status = 'amber';
      r.flags = amberReasons;
      r.reason = `Flagged: ${amberReasons.join(' • ')}`;
    }
  });

  const summary = {
    totalRows: processed.length,
    greenCount: processed.filter((r) => r.status === 'green').length,
    amberCount: processed.filter((r) => r.status === 'amber').length,
    redCount: processed.filter((r) => r.status === 'red').length,
    cleanTotal: processed
      .filter((r) => r.status === 'green' && typeof r.lineTotal === 'number')
      .reduce((acc, r) => acc + r.lineTotal, 0)
  };

  return { rows: processed, logs, summary };
}

/**
 * Re-validates a user-edited row payload before marking Ready.
 */
export function validateEditedInvoiceRow(input) {
  const vendor = String(input.vendor ?? '').trim();
  const invoice = String(input.invoice ?? '').trim().toUpperCase();
  const date = normalizeDate(input.date);
  const item = String(input.item ?? '').trim();
  const qty = parseQty(input.qty);
  const unitPrice = parseMoney(input.unitPrice);
  const lineTotal = parseMoney(input.lineTotal);

  const missing = [];
  if (!vendor) missing.push('Vendor');
  if (!invoice) missing.push('Invoice #');
  if (!date) missing.push('Date');
  if (!item) missing.push('Item');
  if (qty === null) missing.push('Qty');
  if (unitPrice === null) missing.push('Unit Price');
  if (lineTotal === null) missing.push('Line Total');

  if (missing.length > 0) {
    return {
      ok: false,
      error: `Please fill in valid values for: ${missing.join(', ')}`
    };
  }

  return {
    ok: true,
    value: { vendor, invoice, date, item, qty, unitPrice, lineTotal }
  };
}
