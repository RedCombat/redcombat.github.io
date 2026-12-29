/**
 * Pure-JS RFC-4180 CSV parser fallback + SheetJS CE 0.20.3 reader (.xlsx, .xls, .ods).
 * Never uses the outdated npm `xlsx` package. Handles UTC Date values cleanly.
 */

import { FILE_LIMITS } from '../config/checklists.js';
import { CDN_URLS, loadScript } from './cdnLoader.js';
import { normalizeDate } from '../engine/invoiceRules.js';
import { buildSensitiveBlockedResult, scanRowsForSensitiveData } from '../engine/sensitiveGuard.js';

/**
 * Pure-JS RFC-4180 CSV parser supporting quoted commas, escaped quotes (""),
 * embedded newlines inside quotes, and UTF-8 BOM stripping.
 * Returns string[][] rows.
 */
export function parseCsvMatrix(text) {
  const input = String(text ?? '').replace(/^\uFEFF/, '');
  if (!input.trim()) return [];

  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    const next = input[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }

  return rows.filter((r) => r.some((c) => String(c).trim() !== ''));
}

/**
 * Converts a header + data matrix (from CSV or SheetJS) into invoice row objects.
 * Uses array indexing rather than assigning untrusted object keys (prototype-pollution safe).
 */
export function matrixToInvoiceRows(matrix, fileName = 'uploaded.csv') {
  if (!Array.isArray(matrix) || matrix.length < 2) {
    return [];
  }

  const headers = matrix[0].map((h) => String(h ?? '').trim().toLowerCase());

  const findCol = (patterns, fallbackIdx) => {
    for (let i = 0; i < headers.length; i++) {
      for (const p of patterns) {
        if (headers[i].includes(p)) return i;
      }
    }
    return fallbackIdx;
  };

  const idxVendor = findCol(['vendor', 'supplier', 'company', 'payee'], 0);
  const idxInv = findCol(['invoice', 'inv', 'bill', 'ref', 'number', '#'], 1);
  const idxDate = findCol(['date', 'issued'], 2);
  const idxItem = findCol(['item', 'desc', 'part', 'product', 'service'], 3);
  const idxQty = findCol(['qty', 'quantity', 'count', 'units'], 4);
  const idxPrice = findCol(['unit price', 'unit', 'price', 'rate', 'cost'], 5);
  const idxTotal = findCol(['line total', 'total', 'amount', 'extended'], 6);

  const cellText = (arr, idx) => {
    if (idx < 0 || idx >= arr.length) return '';
    const v = arr[idx];
    if (v === null || v === undefined) return '';
    if (v instanceof Date) return normalizeDate(v);
    return String(v);
  };

  const dataRows = matrix.slice(1);
  if (dataRows.length > FILE_LIMITS.spreadsheetMaxRows) {
    throw new Error(
      `"${fileName}" has ${dataRows.length.toLocaleString()} rows, which is over the safe browser limit of ${FILE_LIMITS.spreadsheetMaxRows.toLocaleString()} rows.`
    );
  }

  const rows = [];
  for (let i = 0; i < dataRows.length; i++) {
    const r = dataRows[i];
    if (!Array.isArray(r) || r.every((c) => String(c ?? '').trim() === '')) continue;
    rows.push({
      source: fileName,
      vendor: cellText(r, idxVendor),
      invoice: cellText(r, idxInv),
      date: cellText(r, idxDate),
      item: cellText(r, idxItem),
      qty: cellText(r, idxQty),
      unitPrice: cellText(r, idxPrice),
      lineTotal: cellText(r, idxTotal)
    });
  }
  return rows;
}

export function parseCsvTextToInvoices(text, fileName = 'uploaded.csv') {
  const matrix = parseCsvMatrix(text);
  return matrixToInvoiceRows(matrix, fileName);
}

/**
 * Parses a browser File object (.csv, .xlsx, .xls, .ods) and returns a normalized DocumentCheckResult.
 */
export async function parseSpreadsheetFile(file, options = {}) {
  const name = file.name;
  const lower = name.toLowerCase();
  const ext = lower.slice(lower.lastIndexOf('.') + 1);

  if (file.size > FILE_LIMITS.spreadsheetMaxBytes) {
    return buildErrorResult(
      name,
      ext,
      `This spreadsheet is ${(file.size / (1024 * 1024)).toFixed(1)} MB, over our 5 MB browser limit. Please split it into smaller files.`
    );
  }

  try {
    let matrix = [];
    let extractionNote = 'Parsed locally using pure-JS CSV reader';

    if (ext === 'csv') {
      const text = await file.text();
      matrix = parseCsvMatrix(text);
    } else {
      // Load SheetJS CE 0.20.3 from cdn.sheetjs.com (NOT npm xlsx 0.18.5)
      const XLSX = await loadScript(CDN_URLS.sheetjs, 'XLSX');
      const buffer = await file.arrayBuffer();
      const workbook = XLSX.read(buffer, {
        type: 'array',
        cellDates: true,
        UTC: true
      });
      if (!workbook.SheetNames || workbook.SheetNames.length === 0) {
        return buildErrorResult(name, ext, 'No sheets were found inside this spreadsheet.');
      }
      const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
      matrix = XLSX.utils.sheet_to_json(firstSheet, {
        header: 1,
        defval: '',
        blankrows: false
      });
      extractionNote = `Parsed sheet "${workbook.SheetNames[0]}" using SheetJS CE 0.20.3 (UTC date mode)`;
    }

    if (matrix.length < 2) {
      return {
        fileName: name,
        fileType: ext,
        detectedDocType: 'spreadsheet',
        detectedDocLabel: 'Spreadsheet / Table',
        pageCount: 1,
        extractionSource: 'deterministic',
        status: 'red',
        fileError: true,
        summary: 'No data rows found — make sure there is a header row and at least one row below it.',
        flags: [
          {
            id: `empty-${name}`,
            severity: 'red',
            category: 'empty-sheet',
            title: 'No data rows found',
            reason: `"${name}" did not contain a header row plus data rows.`,
            page: 1,
            location: 'Sheet 1',
            actionHint: 'Check the first sheet and make sure column headers are in Row 1.',
            technicalDetails: extractionNote
          }
        ],
        autoFixes: [],
        previewCrops: [],
        rows: [],
        rawMatrix: matrix,
        rawSnippet: ''
      };
    }

    const sensitiveScan = scanRowsForSensitiveData(matrix, {
      allowUnlabeledCardOverride: Boolean(options.allowUnlabeledCardOverride)
    });
    if (sensitiveScan.blocked) {
      return buildSensitiveBlockedResult(name, ext, sensitiveScan, file);
    }

    const rows = matrixToInvoiceRows(matrix, name);
    const headerRow = matrix[0].map((h) => String(h ?? '').trim());
    const looksLikeInvoices = headerRow.some((h) =>
      /(vendor|supplier|payee|invoice|inv|bill|price|total|amount|qty|quantity)/i.test(h)
    );
    const hasMissingHeaderGuess = rows.some((r) => !r.invoice || !r.lineTotal);

    return {
      fileName: name,
      fileType: ext,
      detectedDocType: 'spreadsheet',
      detectedDocLabel: `Spreadsheet (${rows.length} rows)`,
      pageCount: 1,
      extractionSource: 'deterministic',
      status: hasMissingHeaderGuess || !looksLikeInvoices ? 'amber' : 'green',
      looksLikeInvoices,
      summary: !looksLikeInvoices
        ? `Extracted ${rows.length} rows — headers do not look like vendor invoices. Use the column mapper or inspect as a generic table.`
        : hasMissingHeaderGuess
        ? `Extracted ${rows.length} rows — some rows may have missing invoice # or totals.`
        : `Extracted ${rows.length} rows cleanly.`,
      flags: !looksLikeInvoices
        ? [
            {
              id: `sheet-noninvoice-${name}`,
              severity: 'amber',
              category: 'column-mapping',
              title: `Non-invoice spreadsheet headers detected (${rows.length} rows)`,
              reason: `Columns found: ${headerRow.slice(0, 6).join(', ')}${headerRow.length > 6 ? '…' : ''}. Map columns manually or review the rows as-is.`,
              page: 1,
              location: 'Sheet 1',
              actionHint: 'Use the manual column mapper inside Vendor Invoice & Sheet Helper mode to pick which columns represent Vendor, Date, Item, Qty, Price, and Total.',
              technicalDetails: extractionNote
            }
          ]
        : hasMissingHeaderGuess
        ? [
            {
              id: `sheet-check-${name}`,
              severity: 'amber',
              category: 'spreadsheet-review',
              title: `${rows.length} spreadsheet rows ready for line-by-line review`,
              reason: 'One or more rows appear to be missing an invoice number or readable total.',
              page: 1,
              location: 'Sheet 1',
              actionHint: 'Open Vendor Invoice & Sheet Helper mode to clean, edit, and verify each row.',
              technicalDetails: extractionNote
            }
          ]
        : [],
      autoFixes: [
        {
          field: 'Rows Loaded',
          before: name,
          after: `${rows.length} rows`,
          note: extractionNote
        }
      ],
      previewCrops: [],
      rows,
      rawMatrix: matrix,
      rawHeaders: headerRow,
      rawSnippet: matrix
        .slice(0, 4)
        .map((r) => r.join(' | '))
        .join('\n')
    };
  } catch (err) {
    const msg = String(err?.message || err);
    if (/password|encrypted/i.test(msg)) {
      return buildErrorResult(
        name,
        ext,
        'This spreadsheet appears to be password-protected. Please remove the password or export an unlocked copy, then try again.'
      );
    }
    return buildErrorResult(name, ext, `We could not read "${name}". ${msg}`);
  }
}

function buildErrorResult(fileName, fileType, message) {
  return {
    fileName,
    fileType,
    detectedDocType: 'unreadable',
    detectedDocLabel: 'Could Not Read File',
    pageCount: 0,
    extractionSource: 'deterministic',
    status: 'red',
    fileError: true,
    summary: message,
    errorMessage: message,
    flags: [
      {
        id: `err-${fileName}`,
        severity: 'red',
        category: 'file-error',
        title: 'File could not be read',
        reason: message,
        page: 0,
        location: fileName,
        actionHint: 'Try re-saving the file as a standard .csv or .xlsx and drop it in again.'
      }
    ],
    autoFixes: [],
    previewCrops: [],
    rows: [],
    rawSnippet: ''
  };
}
