/**
 * Exporters: Copy-to-clipboard TSV, RFC-4180 CSV with formula-injection protection,
 * and styled 3-tab Excel (.xlsx) workbook via lazy-loaded ExcelJS 4.4.0.
 */

import { CDN_URLS, loadScript } from '../parsers/cdnLoader.js';

const FORMULA_START_REGEX = /^[=+\-@\t\r]/;

/**
 * Escapes cells starting with =, +, -, @, tab, or CR using a leading apostrophe
 * to prevent spreadsheet formula injection (CWE-1236).
 */
export function escapeSpreadsheetFormula(val) {
  if (val === null || val === undefined) return '';
  if (typeof val === 'number') return val;
  const s = String(val);
  if (FORMULA_START_REGEX.test(s)) {
    return "'" + s;
  }
  return s;
}

export function csvEscape(val) {
  const safe = escapeSpreadsheetFormula(val);
  const s = String(safe ?? '');
  if (/[",\n\r]/.test(s)) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

export function buildCleanTSV(greenRows) {
  const header = [
    'Row #',
    'Source File',
    'Vendor',
    'Invoice #',
    'Date',
    'Item',
    'Qty',
    'Unit Price',
    'Line Total'
  ].join('\t');

  const lines = greenRows.map((r) =>
    [
      r.rowNum,
      escapeSpreadsheetFormula(r.source),
      escapeSpreadsheetFormula(r.vendor),
      escapeSpreadsheetFormula(r.invoice),
      escapeSpreadsheetFormula(r.date),
      escapeSpreadsheetFormula(r.item),
      r.qty,
      r.unitPrice.toFixed(2),
      r.lineTotal.toFixed(2)
    ].join('\t')
  );

  return [header, ...lines].join('\n');
}

export function buildCleanCSV(greenRows) {
  const header = [
    'Row #',
    'Source File',
    'Vendor',
    'Invoice #',
    'Date',
    'Item',
    'Qty',
    'Unit Price',
    'Line Total'
  ]
    .map(csvEscape)
    .join(',');

  const lines = greenRows.map((r) =>
    [
      r.rowNum,
      r.source,
      r.vendor,
      r.invoice,
      r.date,
      r.item,
      r.qty,
      r.unitPrice.toFixed(2),
      r.lineTotal.toFixed(2)
    ]
      .map(csvEscape)
      .join(',')
  );

  return [header, ...lines].join('\n');
}

export async function copyTextToClipboard(text) {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback
    }
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  document.body.removeChild(ta);
  return ok;
}

export function triggerDownload(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Exports a styled 3-tab .xlsx staging workbook using ExcelJS 4.4.0:
 *   Tab 1: Clean Ready Rows
 *   Tab 2: Needs Review & Held Back
 *   Tab 3: Change Log
 */
export async function exportStyledInvoiceWorkbook(rows, changeLog, fileName = 'checked_vendor_invoices.xlsx') {
  const ExcelJS = await loadScript(CDN_URLS.exceljs, 'ExcelJS');
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Packet Check & Sheet Helper';
  wb.created = new Date();

  const headerStyle = {
    font: { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 },
    fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } },
    alignment: { vertical: 'middle', horizontal: 'left' }
  };

  // Tab 1: Clean Ready Rows
  const wsClean = wb.addWorksheet('Clean Ready Rows');
  wsClean.columns = [
    { header: 'Row #', key: 'rowNum', width: 8 },
    { header: 'Source File', key: 'source', width: 22 },
    { header: 'Vendor', key: 'vendor', width: 26 },
    { header: 'Invoice #', key: 'invoice', width: 14 },
    { header: 'Date', key: 'date', width: 13 },
    { header: 'Item', key: 'item', width: 30 },
    { header: 'Qty', key: 'qty', width: 8 },
    { header: 'Unit Price', key: 'unitPrice', width: 14 },
    { header: 'Line Total', key: 'lineTotal', width: 14 }
  ];
  wsClean.getRow(1).eachCell((c) => Object.assign(c, headerStyle));

  const greenRows = rows.filter((r) => r.status === 'green');
  greenRows.forEach((r) => {
    const row = wsClean.addRow({
      rowNum: r.rowNum,
      source: escapeSpreadsheetFormula(r.source),
      vendor: escapeSpreadsheetFormula(r.vendor),
      invoice: escapeSpreadsheetFormula(r.invoice),
      date: escapeSpreadsheetFormula(r.date),
      item: escapeSpreadsheetFormula(r.item),
      qty: r.qty,
      unitPrice: r.unitPrice,
      lineTotal: r.lineTotal
    });
    row.getCell('unitPrice').numFmt = '$#,##0.00';
    row.getCell('lineTotal').numFmt = '$#,##0.00';
  });

  // Total summary row
  const totalSum = greenRows.reduce((acc, r) => acc + (Number.isFinite(r.lineTotal) ? r.lineTotal : 0), 0);
  const sumRow = wsClean.addRow({
    item: `Clean Total (${greenRows.length} Ready rows)`,
    lineTotal: totalSum
  });
  sumRow.font = { bold: true };
  sumRow.getCell('lineTotal').numFmt = '$#,##0.00';
  sumRow.eachCell((c) => {
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEFF6FF' } };
  });

  // Tab 2: Needs Review & Held Back
  const wsReview = wb.addWorksheet('Needs Review & Held Back');
  wsReview.columns = [
    { header: 'Status', key: 'status', width: 12 },
    { header: 'Row #', key: 'rowNum', width: 8 },
    { header: 'Source File', key: 'source', width: 22 },
    { header: 'Vendor', key: 'vendor', width: 24 },
    { header: 'Invoice #', key: 'invoice', width: 14 },
    { header: 'Reason Flagged', key: 'reason', width: 46 }
  ];
  wsReview.getRow(1).eachCell((c) => Object.assign(c, headerStyle));

  rows
    .filter((r) => r.status !== 'green')
    .forEach((r) => {
      const added = wsReview.addRow({
        status: r.status.toUpperCase(),
        rowNum: r.rowNum,
        source: escapeSpreadsheetFormula(r.source),
        vendor: escapeSpreadsheetFormula(r.vendor),
        invoice: escapeSpreadsheetFormula(r.invoice),
        reason: escapeSpreadsheetFormula(r.reason || 'Excluded / Skipped')
      });
      const tint = r.status === 'red' ? 'FFFEE2E2' : r.status === 'amber' ? 'FFFEF3C7' : 'FFF1F5F9';
      added.getCell('status').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: tint } };
      added.getCell('status').font = { bold: true };
    });

  // Tab 3: Change Log
  const wsLog = wb.addWorksheet('Change Log');
  wsLog.columns = [
    { header: 'Time', key: 'time', width: 14 },
    { header: 'Item', key: 'itemRef', width: 12 },
    { header: 'Who', key: 'who', width: 16 },
    { header: 'Field', key: 'field', width: 16 },
    { header: 'Before', key: 'before', width: 24 },
    { header: 'After', key: 'after', width: 24 },
    { header: 'Note', key: 'note', width: 32 }
  ];
  wsLog.getRow(1).eachCell((c) => Object.assign(c, headerStyle));

  changeLog.forEach((entry) => {
    wsLog.addRow({
      time: escapeSpreadsheetFormula(entry.time),
      itemRef: escapeSpreadsheetFormula(entry.itemRef || `Row #${entry.rowNum || ''}`),
      who: escapeSpreadsheetFormula(entry.who),
      field: escapeSpreadsheetFormula(entry.field),
      before: escapeSpreadsheetFormula(entry.before),
      after: escapeSpreadsheetFormula(entry.after),
      note: escapeSpreadsheetFormula(entry.note)
    });
  });

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  });
  triggerDownload(blob, fileName);
}
