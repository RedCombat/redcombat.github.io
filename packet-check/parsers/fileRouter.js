/**
 * Routes uploaded files by extension/MIME to the appropriate browser-only parser.
 * Fails loudly and politely on legacy .doc, unsupported types, oversized files,
 * corrupted archives, or password-protected files.
 */

import { FILE_LIMITS } from '../config/checklists.js';
import { parseSpreadsheetFile } from './csvSpreadsheetParser.js';
import { parseDocxFile } from './docxParser.js';
import { parsePdfFile } from './pdfParser.js';

export function getFileExtension(fileName) {
  const s = String(fileName || '').toLowerCase();
  const idx = s.lastIndexOf('.');
  return idx >= 0 ? s.slice(idx + 1) : '';
}

export async function routeFiles(fileList, options = {}) {
  const files = Array.from(fileList || []);
  const results = [];
  const notices = [];
  const extractedInvoiceRows = [];

  for (const file of files) {
    const ext = getFileExtension(file.name);

    if (ext === 'doc') {
      const msg =
        `"${file.name}" is an older Word 97–2003 (.doc) file. To keep this page fast and private without downloading a huge converter, please open it in Microsoft Word or Google Docs, choose "Save As" → .docx or .pdf, and drop it back in.`;
      notices.push(msg);
      results.push({
        fileName: file.name,
        fileType: 'doc',
        detectedDocType: 'legacy-doc',
        detectedDocLabel: 'Legacy Word (.doc)',
        pageCount: 0,
        extractionSource: 'deterministic',
        status: 'amber',
        fileError: true,
        summary: 'Please Save As .docx or .pdf and re-upload.',
        flags: [
          {
            id: `legacy-doc-${file.name}`,
            severity: 'amber',
            category: 'unsupported-legacy',
            title: 'Older .doc format needs quick Save As',
            reason: msg,
            page: 0,
            location: file.name,
            actionHint: 'Save As .docx or .pdf in Word or Google Docs, then drop it back in.'
          }
        ],
        autoFixes: [],
        previewCrops: [],
        rows: [],
        rawSnippet: ''
      });
      continue;
    }

    if (ext === 'pdf') {
      results.push(await parsePdfFile(file, options));
      continue;
    }

    if (ext === 'docx') {
      results.push(await parseDocxFile(file, options));
      continue;
    }

    if (ext === 'csv' || ext === 'xlsx' || ext === 'xls' || ext === 'ods') {
      const sheetRes = await parseSpreadsheetFile(file, options);
      results.push(sheetRes);
      if (Array.isArray(sheetRes.rows) && sheetRes.rows.length > 0) {
        extractedInvoiceRows.push(...sheetRes.rows);
      }
      continue;
    }

    if (ext === 'png' || ext === 'jpg' || ext === 'jpeg') {
      results.push(await parseImageFile(file, ext));
      continue;
    }

    const msg = `"${file.name}" (.${ext || 'unknown'}) isn't supported yet. Supported files: .pdf, .docx, .csv, .xlsx, .xls, .ods, .png, .jpg.`;
    notices.push(msg);
    results.push({
      fileName: file.name,
      fileType: ext || 'unknown',
      detectedDocType: 'unsupported',
      detectedDocLabel: 'Unsupported File Type',
      pageCount: 0,
      extractionSource: 'deterministic',
      status: 'red',
      fileError: true,
      summary: msg,
      errorMessage: msg,
      flags: [
        {
          id: `unsupported-${file.name}`,
          severity: 'red',
          category: 'unsupported-type',
          title: 'Unsupported file type',
          reason: msg,
          page: 0,
          location: file.name,
          actionHint: 'Convert to PDF, DOCX, CSV, XLSX, PNG, or JPG and try again.'
        }
      ],
      autoFixes: [],
      previewCrops: [],
      rows: [],
      rawSnippet: ''
    });
  }

  return { results, notices, extractedInvoiceRows };
}

async function parseImageFile(file, ext) {
  if (file.size > FILE_LIMITS.imageMaxBytes) {
    return {
      fileName: file.name,
      fileType: ext,
      detectedDocType: 'image',
      detectedDocLabel: 'Image File',
      pageCount: 1,
      extractionSource: 'deterministic',
      status: 'red',
      summary: `Image is ${(file.size / (1024 * 1024)).toFixed(1)} MB, over our 10 MB limit.`,
      flags: [
        {
          id: `img-size-${file.name}`,
          severity: 'red',
          category: 'file-error',
          title: 'Image file is too large',
          reason: `Please resize "${file.name}" under 10 MB and try again.`,
          page: 1,
          location: file.name
        }
      ],
      autoFixes: [],
      previewCrops: [],
      rows: [],
      rawSnippet: ''
    };
  }

  const dataUrl = await readAsDataUrl(file);
  return {
    fileName: file.name,
    fileType: ext,
    detectedDocType: 'image',
    detectedDocLabel: 'Photo / Scan Image',
    pageCount: 1,
    extractionSource: 'deterministic',
    status: 'amber',
    summary: 'Image uploaded — please check visually (or click optional Browser OCR).',
    flags: [
      {
        id: `img-manual-${file.name}`,
        severity: 'amber',
        category: 'scanned-image',
        title: 'Image needs manual visual check',
        reason: 'Photos and image files do not contain selectable text. Please inspect the preview below or run optional Browser OCR to look for blank spots.',
        page: 1,
        location: file.name,
        actionHint: 'Verify signatures and totals directly in the preview below.',
        cropDataUrl: dataUrl
      }
    ],
    autoFixes: [],
    previewCrops: [
      {
        label: file.name,
        page: 1,
        dataUrl,
        inkDensity: null,
        note: 'Uploaded image preview — click to zoom.'
      }
    ],
    rows: [],
    rawSnippet: '',
    needsOcrOffer: true,
    ocrPageBuffers: [{ page: 1, dataUrl }]
  };
}

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error(`Could not read image "${file.name}".`));
    reader.readAsDataURL(file);
  });
}
