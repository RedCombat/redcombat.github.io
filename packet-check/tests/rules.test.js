import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { SAMPLE_RAW_INVOICES } from '../data/sampleInvoices.js';
import { buildSamplePacketDocuments } from '../data/samplePacket.js';
import {
  buildEffectiveChecklist,
  clampPriceJumpThreshold,
  cloneDefaultChecklistItems,
  createCustomChecklistItem,
  saveUserPreferences
} from '../config/userSettings.js';
import {
  computeInvoiceImpact,
  normalizeDate,
  parseMoney,
  processInvoiceRows,
  validateEditedInvoiceRow
} from '../engine/invoiceRules.js';
import {
  computePacketImpact,
  evaluatePacket,
  getPacketReadinessLine
} from '../engine/packetRules.js';
import { buildMissingItemsEmail, buildMissingItemsSms } from '../engine/emailDraft.js';
import { buildCoverSheetData, buildCoverSheetText } from '../engine/coverSheet.js';
import {
  matrixToInvoiceRows,
  parseCsvMatrix,
  parseCsvTextToInvoices
} from '../parsers/csvSpreadsheetParser.js';
import { analyzeDocxText } from '../parsers/docxParser.js';
import { computeInkDensity } from '../parsers/pdfParser.js';
import {
  buildCleanCSV,
  buildCleanTSV,
  csvEscape,
  escapeSpreadsheetFormula
} from '../exporters/exportTables.js';
import {
  buildSensitiveBlockedResult,
  detectCardBrand,
  isValidLuhn,
  scanRowsForSensitiveData,
  scanTextForSensitiveData
} from '../engine/sensitiveGuard.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

test('RFC-4180 CSV parser handles BOM, quoted commas, escaped quotes, and malformed inputs', () => {
  const csv = [
    '\uFEFFVendor,Invoice #,Date,Item,Qty,Unit Price,Line Total',
    '"Alamo ""North"", LLC",AF-100,12/01/2026,"Brake Pad, Ceramic",2,$50.00,$100.00',
    '"Lone Star\nAuto",LS-200,2026/12/02,Oil Filter,1,10.00,10.00'
  ].join('\r\n');

  const rows = parseCsvTextToInvoices(csv, 'test.csv');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].vendor, 'Alamo "North", LLC');
  assert.equal(rows[0].item, 'Brake Pad, Ceramic');
  assert.equal(rows[1].vendor, 'Lone Star\nAuto');

  // Empty & header-only inputs fail gracefully to []
  assert.deepEqual(parseCsvMatrix(''), []);
  assert.deepEqual(parseCsvTextToInvoices('Vendor,Invoice #,Date\n'), []);
});

test('Spreadsheet row cap (>5,000 rows) throws polite error', () => {
  const huge = [['Vendor', 'Invoice', 'Date', 'Item', 'Qty', 'Price', 'Total']];
  for (let i = 0; i < 5001; i++) {
    huge.push(['V', `I-${i}`, '2026-12-01', 'Item', '1', '1', '1']);
  }
  assert.throws(() => matrixToInvoiceRows(huge, 'huge.csv'), /5,000/);
});

test('Date normalization handles UTC Date objects and messy formats', () => {
  assert.equal(normalizeDate(new Date(Date.UTC(2026, 11, 3, 0, 0, 0))), '2026-12-03');
  assert.equal(normalizeDate('12/02/2026'), '2026-12-02');
  assert.equal(normalizeDate('12-4-26'), '2026-12-04');
  assert.equal(normalizeDate('2026/12/03'), '2026-12-03');
  assert.equal(normalizeDate('Dec 3, 2026'), '2026-12-03');
  assert.equal(normalizeDate(''), '');
});

test('Currency parser rejects TBD and non-numeric strings safely (never $0.00)', () => {
  assert.equal(parseMoney('$ 8.50'), 8.5);
  assert.equal(parseMoney('USD 14.50'), 14.5);
  assert.equal(parseMoney('$1,234.56'), 1234.56);
  assert.equal(parseMoney('(42.00)'), -42);
  assert.equal(parseMoney('TBD'), null);
  assert.equal(parseMoney('N/A'), null);
  assert.equal(parseMoney(''), null);
  assert.equal(parseMoney('abc'), null);
});

test('12-row fictional auto-shop sample produces exact 7 Green ($533.00), 3 Amber, 2 Red', () => {
  const { rows, summary } = processInvoiceRows(SAMPLE_RAW_INVOICES);
  assert.equal(rows.length, 12);
  assert.equal(summary.greenCount, 7);
  assert.equal(summary.amberCount, 3);
  assert.equal(summary.redCount, 2);
  assert.equal(summary.cleanTotal, 533);

  // Confirm specific flags
  assert.match(rows[7].reason, /Duplicate/i);
  assert.match(rows[8].reason, /Price Jump \(\+27%/i);
  assert.match(rows[9].reason, /Math Mismatch/i);
  assert.match(rows[10].reason, /TBD/i);
  assert.match(rows[11].reason, /Missing Invoice #.*Missing Date/i);
});

test('Price-jump threshold triggers strictly above 15% vs. item median', () => {
  const dataset = [
    { source: 'a.csv', vendor: 'Vendor A', invoice: '1', date: '2026-12-01', item: 'Widget', qty: '1', unitPrice: '100', lineTotal: '100' },
    { source: 'a.csv', vendor: 'Vendor A', invoice: '2', date: '2026-12-02', item: 'Widget', qty: '1', unitPrice: '100', lineTotal: '100' },
    { source: 'a.csv', vendor: 'Vendor A', invoice: '3', date: '2026-12-03', item: 'Widget', qty: '1', unitPrice: '100', lineTotal: '100' },
    { source: 'a.csv', vendor: 'Vendor A', invoice: '4', date: '2026-12-04', item: 'Widget', qty: '1', unitPrice: '114', lineTotal: '114' },
    { source: 'a.csv', vendor: 'Vendor A', invoice: '5', date: '2026-12-05', item: 'Widget', qty: '1', unitPrice: '116', lineTotal: '116' }
  ];
  const { rows } = processInvoiceRows(dataset);
  assert.equal(rows[3].status, 'green');
  assert.equal(rows[4].status, 'amber');
  assert.match(rows[4].reason, /Price Jump \(\+16%/i);
});

test('Inline invoice row editor validation enforces required fields and numeric totals', () => {
  const bad = validateEditedInvoiceRow({
    vendor: 'Alamo Fleet Supply',
    invoice: 'AF-893',
    date: '2026-12-11',
    item: 'Coolant Flush Kit',
    qty: '2',
    unitPrice: '29.00',
    lineTotal: 'TBD'
  });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /Line Total/);

  const good = validateEditedInvoiceRow({
    vendor: 'Alamo Fleet Supply',
    invoice: 'af-893',
    date: '12/11/2026',
    item: 'Coolant Flush Kit',
    qty: '2',
    unitPrice: '$29.00',
    lineTotal: '58.00'
  });
  assert.equal(good.ok, true);
  assert.equal(good.value.invoice, 'AF-893');
  assert.equal(good.value.date, '2026-12-11');
  assert.equal(good.value.lineTotal, 58);
});

test('4-document fictional TX packet matches checklist, flags missing 55-1, and updates email draft', () => {
  const docs = buildSamplePacketDocuments();
  const result = evaluatePacket(docs);

  assert.equal(result.counts.green, 1);
  assert.equal(result.counts.amber, 1);
  assert.equal(result.counts.red, 2); // unsigned 61-0 + missing 55-1

  const missingDoc = result.documents.find((d) => d.isMissingChecklistDoc);
  assert.ok(missingDoc);
  assert.equal(missingDoc.checklistId, 'sellers-disclosure-55-1');

  const email1 = buildMissingItemsEmail({
    documents: result.documents,
    propertyLabel: '412 Cedar Ridge Ln',
    recipientName: 'Jordan'
  });
  assert.equal(email1.itemCount, 3);
  assert.match(email1.body, /Seller's Disclosure/);
  assert.match(email1.body, /sample_contract_20-19\.pdf/);
  assert.match(email1.body, /sample_water_disclosure_61-0\.pdf/);

  // Mark the 20-19 item Verified and confirm email draft shrinks dynamically
  const contractDoc = result.documents.find((d) => d.checklistId === 'contract-20-19');
  contractDoc.status = 'green';
  contractDoc.humanDecision = 'verified';

  const email2 = buildMissingItemsEmail({
    documents: result.documents,
    propertyLabel: '412 Cedar Ridge Ln'
  });
  assert.equal(email2.itemCount, 2);
  assert.doesNotMatch(email2.body, /sample_contract_20-19\.pdf/);

  // Mark remaining items resolved -> All clear!
  result.documents.forEach((d) => {
    d.status = 'green';
  });
  const readiness = getPacketReadinessLine(result.documents);
  assert.equal(readiness.allClear, true);
  assert.equal(readiness.pct, 100);
  const emailAllClear = buildMissingItemsEmail({ documents: result.documents });
  assert.equal(emailAllClear.itemCount, 0);
  assert.match(emailAllClear.body, /looks complete/i);
});

test('DOCX placeholder analyzer catches blanks, [TBD], [INSERT], [DATE], and blank signature lines', () => {
  const dirtyText = [
    'Agreement for Property: _____________',
    'Closing Date: [DATE]',
    'Special Terms: [INSERT repair note] — amount [TBD]',
    'Buyer Signature: ___________',
    'Date Signed:'
  ].join('\n');

  const flags = analyzeDocxText(dirtyText, 'offer.docx');
  assert.ok(flags.some((f) => /Blank fill-in line/i.test(f.title)));
  assert.ok(flags.some((f) => /\[TBD\]/i.test(f.title)));
  assert.ok(flags.some((f) => /\[INSERT/i.test(f.title)));
  assert.ok(flags.some((f) => /\[DATE\]/i.test(f.title)));
  assert.ok(flags.some((f) => f.category === 'signature' && f.severity === 'red'));

  const cleanText = 'This sample agreement is fully completed and signed by Jordan Sample on 2026-12-28.';
  assert.equal(analyzeDocxText(cleanText, 'clean.docx').length, 0);
});

test('CSV and Excel formula-injection protection escapes dangerous leading characters', () => {
  assert.equal(escapeSpreadsheetFormula('=SUM(A1:A2)'), "'=SUM(A1:A2)");
  assert.equal(escapeSpreadsheetFormula('+cmd|calc'), "'+cmd|calc");
  assert.equal(escapeSpreadsheetFormula('-1+1'), "'-1+1");
  assert.equal(escapeSpreadsheetFormula('@SUM(1,2)'), "'@SUM(1,2)");
  assert.equal(escapeSpreadsheetFormula('\t=1+1'), "'\t=1+1");
  assert.equal(escapeSpreadsheetFormula('\r=1+1'), "'\r=1+1");
  assert.equal(escapeSpreadsheetFormula(42), 42);
  assert.equal(escapeSpreadsheetFormula('Normal Vendor'), 'Normal Vendor');

  assert.equal(csvEscape('=1+1'), "'=1+1");
  assert.equal(csvEscape('=1,2'), "\"'=1,2\"");

  const sampleGreen = [
    {
      rowNum: 1,
      source: '=evil.csv',
      vendor: '+BadVendor',
      invoice: 'INV-1',
      date: '2026-12-01',
      item: 'Filter',
      qty: 2,
      unitPrice: 10,
      lineTotal: 20
    }
  ];
  const csvOut = buildCleanCSV(sampleGreen);
  assert.match(csvOut, /'=evil\.csv/);
  assert.match(csvOut, /'\+BadVendor/);
  const tsvOut = buildCleanTSV(sampleGreen);
  assert.match(tsvOut, /'=evil\.csv/);
});

test('Ink-density helper distinguishes blank white vs. dark ink pixels', () => {
  // 4 pure white pixels
  const white = new Uint8ClampedArray([255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255]);
  assert.equal(computeInkDensity(white), 0);

  // 1 dark pixel + 3 white pixels = 0.25
  const mixed = new Uint8ClampedArray([20, 20, 60, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255]);
  assert.equal(computeInkDensity(mixed), 0.25);
});

test('Every DOM ID referenced in app.js exists in index.html', () => {
  const html = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  const appJs = fs.readFileSync(path.join(rootDir, 'app.js'), 'utf8');

  const htmlIds = new Set([...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]));
  const referencedIds = [...appJs.matchAll(/getElementById\('([^']+)'\)/g)].map((m) => m[1]);

  assert.ok(referencedIds.length > 30, 'Expected app.js to reference DOM IDs');
  const missing = referencedIds.filter((id) => !htmlIds.has(id));
  assert.deepEqual(missing, [], `Missing DOM IDs in index.html: ${missing.join(', ')}`);
});

test('sensitiveGuard catches hyphenated and labeled SSNs and hard-blocks even with card override', () => {
  const s1 = scanTextForSensitiveData('Applicant ID: 123-45-6789');
  assert.equal(s1.blocked, true);
  assert.equal(s1.hardBlocked, true);
  assert.equal(s1.softOverrideAllowed, false);
  assert.equal(s1.ssnCount, 1);

  const blocked = buildSensitiveBlockedResult('bad.pdf', 'pdf', s1);
  assert.equal(blocked.sensitiveBlocked, true);
  assert.equal(blocked.hardBlocked, true);
  assert.equal(blocked.rawSnippet, '');
  assert.deepEqual(blocked.rows, []);
  assert.doesNotMatch(JSON.stringify(blocked), /123-45-6789|123456789/);

  // Override flag MUST NOT bypass SSN hard block
  const s1Override = scanTextForSensitiveData('Applicant ID: 123-45-6789', {
    allowUnlabeledCardOverride: true
  });
  assert.equal(s1Override.blocked, true);
  assert.equal(s1Override.hardBlocked, true);

  const s2 = scanTextForSensitiveData('Social Security Number: 987654321');
  assert.equal(s2.blocked, true);
  assert.equal(s2.ssnCount, 1);

  const s3 = scanTextForSensitiveData('SSN# 456 78 9012');
  assert.equal(s3.blocked, true);
  assert.equal(s3.ssnCount, 1);
});

test('sensitiveGuard returns 0 hits for METAR weather strings, phones, dates, invoice IDs, and bad card shapes', () => {
  const benignText = [
    'METAR KATT 291953Z 18008KT 10SM FEW050 22/10 A3012 RMK AO2 SLP198 T00061033 52008',
    '10150 20089 51018',
    'T00940006 402220094',
    'Arbitrary 5-5-5: 41111 11111 11111',
    'Arbitrary 8-5: 41111111 11111',
    'Mixed separators: 4111-1111 1111-1111',
    'Vendor: Lone Star Auto Parts',
    'Invoice #: LS-1041, AF-881, HC-309, INV-2026-0042',
    'Phone: 210-555-0199 or (210) 555-0199 or 2105550199',
    'Date: 2026-12-03, 12/04/2026',
    'Non-Luhn 16 digits: 1234 5678 9012 3456',
    'All zeros placeholder: 0000-0000-0000-0000',
    'Total: $1,234.56'
  ].join('\n');

  const scan = scanTextForSensitiveData(benignText);
  assert.equal(scan.blocked, false);
  assert.equal(scan.ssnCount, 0);
  assert.equal(scan.cardCount, 0);

  // Confirm built-in 12-row fictional sample dataset passes cleanly
  assert.equal(scanRowsForSensitiveData(SAMPLE_RAW_INVOICES).blocked, false);
});

test('sensitiveGuard catches synthetic Luhn-valid Visa/Mastercard/Amex shapes with masked technical details and soft override', () => {
  // Verify brand/length IIN detection
  assert.equal(detectCardBrand('4111111111111111'), 'Visa');
  assert.equal(detectCardBrand('5500000000000004'), 'Mastercard');
  assert.equal(detectCardBrand('378282246310005'), 'Amex');
  assert.equal(detectCardBrand('1234567890123456'), null);

  // Visa 16-digit (4-4-4-4)
  const visaScan = scanTextForSensitiveData('Paid via 4111-1111-1111-1111 on Tuesday');
  assert.equal(visaScan.blocked, true);
  assert.equal(visaScan.hardBlocked, false);
  assert.equal(visaScan.softOverrideAllowed, true);
  assert.equal(visaScan.cardCount, 1);
  assert.ok(visaScan.maskedShapes[0].includes('****-****-****-1111'));
  assert.doesNotMatch(JSON.stringify(visaScan), /4111/);

  // Mastercard 16-digit (contiguous)
  assert.equal(isValidLuhn('5500000000000004'), true);
  const mcScan = scanTextForSensitiveData('MC 5500000000000004');
  assert.equal(mcScan.blocked, true);
  assert.equal(mcScan.softOverrideAllowed, true);

  // Amex 15-digit (4-6-5 shape)
  assert.equal(isValidLuhn('378282246310005'), true);
  const amexScan = scanTextForSensitiveData('Amex 3782 822463 10005');
  assert.equal(amexScan.blocked, true);
  assert.equal(amexScan.cardCount, 1);

  // Soft override lets unlabeled card patterns pass locally
  const overridden = scanTextForSensitiveData('Paid via 4111-1111-1111-1111 on Tuesday', {
    allowUnlabeledCardOverride: true
  });
  assert.equal(overridden.blocked, false);

  // Invalid Luhn fails cleanly
  const badCardScan = scanTextForSensitiveData('Ref: 4111-1111-1111-1112');
  assert.equal(badCardScan.blocked, false);
});

test('Blocked files never trigger fake missing-checklist errors, and 61-0 uses Seller Water Rights label', () => {
  const blockedDoc = buildSensitiveBlockedResult('weather.csv', 'csv', {
    blocked: true,
    hardBlocked: false,
    softOverrideAllowed: true,
    ssnCount: 0,
    cardCount: 1,
    findings: [{ type: 'payment-card', count: 1, masked: '****-****-****-****', label: 'Likely payment card number (1 masked match)' }],
    maskedShapes: ['****-****-****-1111 (16-digit Visa shape)']
  });
  const evalBlockedOnly = evaluatePacket([blockedDoc]);
  assert.equal(evalBlockedOnly.fileStats.usableCount, 0);
  assert.equal(evalBlockedOnly.fileStats.blockedCount, 1);
  assert.equal(evalBlockedOnly.documents.filter((d) => d.isMissingChecklistDoc).length, 0);

  // Sample packet uses Seller's Water Rights Disclosure (61-0 style)
  const sampleEval = evaluatePacket(buildSamplePacketDocuments());
  const doc61 = sampleEval.documents.find((d) => d.checklistId === 'water-disclosure-61-0');
  assert.ok(doc61);
  assert.equal(doc61.detectedDocLabel, "Seller's Water Rights Disclosure (61-0 style)");

  // Missing doc marked Request Missing Doc shows requested wording in email draft
  const missing55 = sampleEval.documents.find((d) => d.isMissingChecklistDoc);
  assert.ok(missing55);
  assert.equal(missing55.flags[0].reason, 'Not found in your uploaded files yet.');
  missing55.humanDecision = 'request-doc';
  const draft = buildMissingItemsEmail({ documents: sampleEval.documents });
  assert.match(draft.body, /requested — please send a copy/i);
});

test('Safe sample download files exist inside packet-check/samples/', () => {
  const samplesDir = path.join(rootDir, 'samples');
  for (const name of [
    'safe_clean_invoices.csv',
    'safe_messy_invoices.csv',
    'safe_offer_notes_blanks.docx',
    'safe_water_rights_61-0_unsigned.pdf'
  ]) {
    const stat = fs.statSync(path.join(samplesDir, name));
    assert.ok(stat.size > 100, `Expected non-empty sample file: ${name}`);
  }
});

test('Impact banner computes exact duplicate + math mismatch + price-jump delta and updates live', () => {
  const { rows } = processInvoiceRows(SAMPLE_RAW_INVOICES);
  const impact = computeInvoiceImpact(rows);

  // Sample dataset math:
  // Row 8 (dup LS-1042): $136.00
  // Row 9 (price jump HC-309: ($40.50 - $32.00) * 4): $34.00
  // Row 10 (math mismatch AF-890: |$155.00 - 3*$45.00|): $20.00
  // Total Amber flagged = $190.00; 2 Red rows held back safely (TBD never turned into $0.00)
  assert.equal(impact.duplicateCount, 1);
  assert.equal(impact.duplicateAmount, 136);
  assert.equal(impact.priceJumpCount, 1);
  assert.equal(impact.priceJumpAmount, 34);
  assert.equal(impact.mathMismatchCount, 1);
  assert.equal(impact.mathMismatchAmount, 20);
  assert.equal(impact.totalFlaggedAmount, 190);
  assert.equal(impact.redCount, 2);
  assert.match(impact.headline, /1 potential duplicate \(\$136\.00\)/);
  assert.match(impact.headline, /\$20\.00 math mismatch/);
  assert.match(impact.headline, /\$34\.00 price jump/);
  assert.match(impact.headline, /\$190\.00 flagged before payment/);
  assert.match(impact.subline, /2 rows held back safely/i);

  // Approving duplicate row shrinks impact live
  rows[7].status = 'green';
  const afterApprove = computeInvoiceImpact(rows);
  assert.equal(afterApprove.duplicateCount, 0);
  assert.equal(afterApprove.totalFlaggedAmount, 54);

  // Resolving all rows reports all clear
  rows.forEach((r) => {
    r.status = 'green';
  });
  const clearImpact = computeInvoiceImpact(rows);
  assert.equal(clearImpact.allClear, true);
  assert.equal(clearImpact.totalFlaggedAmount, 0);
  assert.match(clearImpact.headline, /all clear/i);
});

test('Packet impact banner estimates ~4 min per unresolved missing/flagged item', () => {
  const { documents } = evaluatePacket(buildSamplePacketDocuments());
  const impact = computePacketImpact(documents, 4);
  assert.equal(impact.totalItems, 3);
  assert.equal(impact.missingCount, 1);
  assert.equal(impact.flaggedCount, 2);
  assert.equal(impact.estimatedMinutes, 12);
  assert.match(impact.headline, /~12 min saved/);

  // Resolve 1 item -> drops to 2 items (~8 min saved)
  documents.find((d) => d.status === 'amber').status = 'green';
  const updated = computePacketImpact(documents, 4);
  assert.equal(updated.totalItems, 2);
  assert.equal(updated.estimatedMinutes, 8);
});

test('SMS follow-up draft stays concise, lists only unresolved items, and updates live', () => {
  const { documents } = evaluatePacket(buildSamplePacketDocuments());
  const sms1 = buildMissingItemsSms({ documents, propertyLabel: '412 Cedar Ridge Ln' });
  assert.equal(sms1.itemCount, 3);
  assert.match(sms1.text, /412 Cedar Ridge Ln/);
  assert.match(sms1.text, /Seller's Disclosure/i);
  assert.match(sms1.text, /sample_contract_20-19\.pdf/);
  assert.match(sms1.text, /sample_water_disclosure_61-0\.pdf/);
  assert.doesNotMatch(sms1.text, /sample_amendment_signed\.pdf/);

  // Mark contract verified -> removed from SMS
  const contractDoc = documents.find((d) => d.checklistId === 'contract-20-19');
  contractDoc.status = 'green';
  contractDoc.humanDecision = 'verified';
  const sms2 = buildMissingItemsSms({ documents, propertyLabel: '412 Cedar Ridge Ln' });
  assert.equal(sms2.itemCount, 2);
  assert.doesNotMatch(sms2.text, /sample_contract_20-19\.pdf/);

  // All resolved -> concise all-clear SMS
  documents.forEach((d) => {
    d.status = 'green';
  });
  const smsClear = buildMissingItemsSms({ documents, propertyLabel: '412 Cedar Ridge Ln' });
  assert.equal(smsClear.itemCount, 0);
  assert.match(smsClear.text, /looks complete/i);
});

test('Custom price-jump threshold re-evaluates invoice rows dynamically', () => {
  const dataset = [
    { source: 'a.csv', vendor: 'Vendor A', invoice: '1', date: '2026-12-01', item: 'Widget', qty: '1', unitPrice: '100', lineTotal: '100' },
    { source: 'a.csv', vendor: 'Vendor A', invoice: '2', date: '2026-12-02', item: 'Widget', qty: '1', unitPrice: '100', lineTotal: '100' },
    { source: 'a.csv', vendor: 'Vendor A', invoice: '3', date: '2026-12-03', item: 'Widget', qty: '1', unitPrice: '120', lineTotal: '120' }
  ];

  // At 15%, +20% jump is flagged Amber ($20.00 delta)
  const res15 = processInvoiceRows(dataset, { priceJumpThresholdPct: 15 });
  assert.equal(res15.rows[2].status, 'amber');
  assert.equal(computeInvoiceImpact(res15.rows).priceJumpAmount, 20);

  // Raise threshold to 25% -> +20% is now Green
  const res25 = processInvoiceRows(dataset, { priceJumpThresholdPct: 25 });
  assert.equal(res25.rows[2].status, 'green');
  assert.equal(computeInvoiceImpact(res25.rows).priceJumpCount, 0);

  // Clamping enforces safe 5%–50% bounds
  assert.equal(clampPriceJumpThreshold(1), 5);
  assert.equal(clampPriceJumpThreshold(90), 50);
  assert.equal(clampPriceJumpThreshold('22'), 22);
  assert.equal(clampPriceJumpThreshold('bad'), 15);
});

test('Custom checklist items add/toggle/remove cleanly and Cover Sheet formats both modes', () => {
  const items = cloneDefaultChecklistItems();
  const custom = createCustomChecklistItem('Lead-Based Paint Addendum', true);
  assert.ok(custom);
  items.push(custom);

  // Round-trip through saveUserPreferences sanitizer to guarantee keywords are preserved
  const saved = saveUserPreferences({ priceJumpThresholdPct: 15, packetChecklistItems: items });
  const savedCustom = saved.packetChecklistItems.find((i) => i.id === custom.id);
  assert.ok(savedCustom);
  assert.ok(Array.isArray(savedCustom.keywords) && savedCustom.keywords.length > 0);

  const checklist = buildEffectiveChecklist(saved.packetChecklistItems);
  const packetEval = evaluatePacket(buildSamplePacketDocuments(), checklist);
  assert.ok(packetEval.documents.some((d) => d.isMissingChecklistDoc && d.checklistId === custom.id));

  // Disable custom item -> no longer flagged missing
  savedCustom.enabled = false;
  const evalDisabled = evaluatePacket(buildSamplePacketDocuments(), buildEffectiveChecklist(saved.packetChecklistItems));
  assert.equal(evalDisabled.documents.some((d) => d.checklistId === custom.id), false);

  // Cover sheet plain text includes reviewer name, counts, checklist, and disclaimer
  const coverData = buildCoverSheetData({
    mode: 'packet',
    datasetTitle: 'Test Packet',
    reviewerName: 'Alex Reviewer',
    timestamp: new Date('2026-12-29T16:30:00Z'),
    packetDocs: packetEval.documents,
    checklistStatus: packetEval.checklistStatus
  });
  const coverText = buildCoverSheetText(coverData);
  assert.match(coverText, /Reviewer: Alex Reviewer/);
  assert.match(coverText, /Not legal, tax, accounting, or brokerage compliance advice/i);
  assert.match(coverText, /Lead-Based Paint Addendum/);
});

test('CSP enforces connect-src none and localStorage is confined strictly to config/userSettings.js', () => {
  const html = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  assert.match(html, /http-equiv="Content-Security-Policy"/i);
  assert.match(html, /connect-src 'none'/i);

  const dirsToScan = ['config', 'data', 'engine', 'exporters', 'parsers', 'ui'];
  const files = [path.join(rootDir, 'app.js')];
  dirsToScan.forEach((d) => {
    const dirPath = path.join(rootDir, d);
    for (const entry of fs.readdirSync(dirPath)) {
      if (entry.endsWith('.js')) files.push(path.join(dirPath, entry));
    }
  });

  const alwaysForbidden = /\b(sessionStorage|indexedDB|document\.cookie|gtag|mixpanel|posthog|hotjar)\b/;
  const localStoragePattern = /\blocalStorage\b/;

  files.forEach((filePath) => {
    const content = fs.readFileSync(filePath, 'utf8');
    // Strip single-line and block comments so explanatory notes don't false-trigger
    const codeOnly = content.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    const base = path.basename(filePath);

    assert.equal(
      alwaysForbidden.test(codeOnly),
      false,
      `Forbidden storage/tracking API found in ${base}`
    );

    if (base !== 'userSettings.js') {
      assert.equal(
        localStoragePattern.test(codeOnly),
        false,
        `localStorage is allowed ONLY in config/userSettings.js (found in ${base})`
      );
    }
  });

  // Verify userSettings.js only uses the single preferences key and preserves keywords
  const settingsSrc = fs.readFileSync(path.join(rootDir, 'config', 'userSettings.js'), 'utf8');
  assert.match(settingsSrc, /packetCheck\.preferences\.v1/);
  assert.match(settingsSrc, /\bkeywords,/);
});
