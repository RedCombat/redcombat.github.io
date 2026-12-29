/**
 * Word .docx parser using Mammoth 1.13.1 + DOMPurify 3.5.2.
 * Detects blank fill-in underlines (_____), [TBD], [INSERT], [DATE],
 * unanswered signature/date blocks, and extracts embedded tables if present.
 */

import { DOCX_PLACEHOLDER_PATTERNS, FILE_LIMITS } from '../config/checklists.js';
import { CDN_URLS, loadScript } from './cdnLoader.js';
import { buildSensitiveBlockedResult, scanTextForSensitiveData } from '../engine/sensitiveGuard.js';

/**
 * Pure-JS text analyzer (Node-testable) for DOCX placeholder and signature-block flags.
 */
export function analyzeDocxText(rawText, fileName = 'document.docx') {
  const text = String(rawText ?? '');
  const flags = [];
  const seenKeys = new Set();

  DOCX_PLACEHOLDER_PATTERNS.forEach((pattern) => {
    const matches = text.match(pattern.regex);
    if (matches && matches.length > 0) {
      const uniqueSamples = Array.from(new Set(matches.map((m) => m.trim().slice(0, 32)))).slice(0, 3);
      const dedupeKey = `${pattern.id}`;
      if (!seenKeys.has(dedupeKey)) {
        seenKeys.add(dedupeKey);
        flags.push({
          id: `docx-${fileName}-${pattern.id}`,
          severity: pattern.id === 'underline' || pattern.id === 'tbd' ? 'amber' : 'amber',
          category: 'placeholder',
          title: `${pattern.label} found (${matches.length}×)`,
          reason: `We spotted unfinished placeholder text such as ${uniqueSamples.map((s) => `"${s}"`).join(', ')}.`,
          page: 1,
          location: 'Document body',
          actionHint: 'Double-check whether this field should be filled in before sending.',
          technicalDetails: `DOCX text scan matched regex ${pattern.regex.toString()} (${matches.length} occurrence${matches.length === 1 ? '' : 's'}).`
        });
      }
    }
  });

  // Check for signature or date lines followed immediately by blanks/underscores/newline
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  let blankSigCount = 0;
  lines.forEach((line) => {
    if (/(signature|signed by|buyer|seller|date signed)\s*:?\s*(_{3,}|\[[^\]]*\]|\s*)$/i.test(line)) {
      if (line.length <= 70) blankSigCount++;
    }
  });

  if (blankSigCount > 0) {
    flags.push({
      id: `docx-${fileName}-blank-sig-line`,
      severity: 'red',
      category: 'signature',
      title: `${blankSigCount} signature/date line${blankSigCount === 1 ? '' : 's'} look blank`,
      reason: `Found ${blankSigCount} label${blankSigCount === 1 ? '' : 's'} such as Signature or Date Signed with empty lines or blanks right after.`,
      page: 1,
      location: 'Signature block',
      actionHint: 'Confirm this document has been signed before submitting, or export a signed PDF.',
      technicalDetails: 'Line-level check detected signature/date keywords followed by empty space, underscores, or bracket placeholders.'
    });
  }

  return flags;
}

/**
 * Extracts table matrices from DOMPurify-sanitized Mammoth HTML.
 */
function extractTablesFromSanitizedHtml(sanitizedHtml) {
  if (typeof DOMParser === 'undefined' || !sanitizedHtml) return [];
  const doc = new DOMParser().parseFromString(sanitizedHtml, 'text/html');
  const tables = Array.from(doc.querySelectorAll('table'));
  return tables
    .map((table) => {
      const trs = Array.from(table.querySelectorAll('tr'));
      return trs
        .map((tr) => Array.from(tr.querySelectorAll('th, td')).map((cell) => cell.textContent.trim()))
        .filter((row) => row.some((c) => c !== ''));
    })
    .filter((matrix) => matrix.length >= 2);
}

/**
 * Parses a browser File (.docx) into a normalized DocumentCheckResult.
 */
export async function parseDocxFile(file, options = {}) {
  const name = file.name;

  if (file.size > FILE_LIMITS.docxMaxBytes) {
    return buildDocxError(
      name,
      `This Word file is ${(file.size / (1024 * 1024)).toFixed(1)} MB, over our 10 MB browser limit. Please shrink embedded images or save a smaller copy.`
    );
  }

  try {
    const [mammoth, DOMPurify] = await Promise.all([
      loadScript(CDN_URLS.mammoth, 'mammoth'),
      loadScript(CDN_URLS.dompurify, 'DOMPurify')
    ]);

    const buffer = await file.arrayBuffer();
    const [rawResult, htmlResult] = await Promise.all([
      mammoth.extractRawText({ arrayBuffer: buffer }),
      mammoth.convertToHtml({ arrayBuffer: buffer })
    ]);

    const rawText = String(rawResult?.value || '');
    const sensitiveScan = scanTextForSensitiveData(rawText, {
      allowUnlabeledCardOverride: Boolean(options.allowUnlabeledCardOverride)
    });
    if (sensitiveScan.blocked) {
      return buildSensitiveBlockedResult(name, 'docx', sensitiveScan, file);
    }

    const cleanHtml = DOMPurify.sanitize(String(htmlResult?.value || ''), {
      USE_PROFILES: { html: true }
    });

    const flags = analyzeDocxText(rawText, name);
    const tables = extractTablesFromSanitizedHtml(cleanHtml);
    const autoFixes = [];

    if (tables.length > 0) {
      autoFixes.push({
        field: 'Embedded Tables',
        before: name,
        after: `${tables.length} table${tables.length === 1 ? '' : 's'} detected`,
        note: 'Extracted safely after sanitizing Word HTML'
      });
    }

    const status = flags.some((f) => f.severity === 'red')
      ? 'red'
      : flags.length > 0
      ? 'amber'
      : 'green';

    return {
      fileName: name,
      fileType: 'docx',
      detectedDocType: null,
      detectedDocLabel: 'Word Document (.docx)',
      pageCount: Math.max(1, Math.round(rawText.length / 2600) || 1),
      extractionSource: 'deterministic',
      status,
      summary:
        status === 'green'
          ? 'No blank placeholders or unfinished signature lines spotted.'
          : `${flags.length} item${flags.length === 1 ? '' : 's'} worth checking inside this Word document.`,
      flags,
      autoFixes,
      previewCrops: [],
      rows: tables.length > 0 ? tables[0] : [],
      rawSnippet: rawText.slice(0, 600),
      sanitizedHtmlSnippet: cleanHtml.slice(0, 1200)
    };
  } catch (err) {
    const msg = String(err?.message || err);
    if (/encrypted|password|zip/i.test(msg)) {
      return buildDocxError(
        name,
        `We could not open "${name}". It may be password-protected, corrupted, or an older .doc file renamed to .docx. Please re-save it as a fresh .docx or .pdf.`
      );
    }
    return buildDocxError(name, `We could not read "${name}". ${msg}`);
  }
}

function buildDocxError(fileName, message) {
  return {
    fileName,
    fileType: 'docx',
    detectedDocType: 'unreadable',
    detectedDocLabel: 'Could Not Read Word File',
    pageCount: 0,
    extractionSource: 'deterministic',
    status: 'red',
    fileError: true,
    summary: message,
    errorMessage: message,
    flags: [
      {
        id: `docx-err-${fileName}`,
        severity: 'red',
        category: 'file-error',
        title: 'Word file could not be read',
        reason: message,
        page: 0,
        location: fileName,
        actionHint: 'Re-save from Word or Google Docs as .docx or .pdf and drop it back in.'
      }
    ],
    autoFixes: [],
    previewCrops: [],
    rows: [],
    rawSnippet: ''
  };
}
