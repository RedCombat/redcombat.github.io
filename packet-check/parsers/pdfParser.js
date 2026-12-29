/**
 * 3-Tier Honest PDF Pre-Flight Checker:
 *   Tier 1: Fillable form inspection via pdf-lib 1.17.1 (with XFA guard before getForm()).
 *   Tier 2: Static/flattened PDF anchor + ink-density crop check via pdfjs-dist 6.5.438 (legacy build).
 *   Tier 3: Sparse/scanned page detection -> Amber "Needs Visual Check" + opt-in OCR canvas buffers.
 * Never calls form.flatten(). Never guesses signatures silently.
 */

import { FILE_LIMITS, SIGNATURE_ANCHOR_TERMS } from '../config/checklists.js';
import { CDN_URLS, loadEsModule, loadScript } from './cdnLoader.js';
import { buildSensitiveBlockedResult, scanTextForSensitiveData } from '../engine/sensitiveGuard.js';

/**
 * Pure helper measuring dark-pixel ratio in an RGBA ImageData-like buffer.
 * Node-testable without DOM canvas.
 */
export function computeInkDensity(rgbaData, luminanceThreshold = 195) {
  if (!rgbaData || rgbaData.length < 4) return 0;
  let darkPixels = 0;
  const totalPixels = Math.floor(rgbaData.length / 4);
  for (let i = 0; i < rgbaData.length; i += 4) {
    const r = rgbaData[i];
    const g = rgbaData[i + 1];
    const b = rgbaData[i + 2];
    const a = rgbaData[i + 3];
    if (a < 25) continue;
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    if (lum < luminanceThreshold) {
      darkPixels++;
    }
  }
  return totalPixels > 0 ? darkPixels / totalPixels : 0;
}

/**
 * Safe check for dynamic XFA metadata inside a pdf-lib PDFDocument catalog
 * BEFORE calling getForm(). Avoids silently stripping interactive XFA forms.
 */
function inspectAcroFormSafely(pdfDoc, PDFLib) {
  const result = {
    hasAcroForm: false,
    hasXfa: false,
    unsignedSignatures: [],
    blankRequiredLikeFields: []
  };

  try {
    const catalog = pdfDoc.catalog;
    const PDFName = PDFLib.PDFName;
    const PDFDict = PDFLib.PDFDict;

    const acroFormDict =
      typeof catalog.AcroForm === 'function'
        ? catalog.AcroForm()
        : catalog.lookupMaybe(PDFName.of('AcroForm'), PDFDict);

    if (!acroFormDict) return result;
    result.hasAcroForm = true;

    // Guard against XFA before touching getForm()
    const xfaEntry =
      typeof acroFormDict.has === 'function' ? acroFormDict.has(PDFName.of('XFA')) : false;
    if (xfaEntry) {
      result.hasXfa = true;
      return result;
    }

    const form = pdfDoc.getForm();
    const fields = form.getFields();

    fields.forEach((field) => {
      const name = field.getName() || 'Unnamed field';
      const typeName = field.constructor?.name || '';
      const isSigField =
        typeName === 'PDFSignature' || /sig(nature)?/i.test(name);

      if (isSigField) {
        const widgets = field.acroField?.getWidgets?.() || [];
        const hasAppearance = widgets.some((w) => {
          const ap = w.dict?.get?.(PDFName.of('AP'));
          return Boolean(ap);
        });
        const hasValue = Boolean(field.acroField?.dict?.get?.(PDFName.of('V')));
        if (!hasValue && !hasAppearance) {
          result.unsignedSignatures.push(name);
        }
        return;
      }

      // Check blank text fields that look like signature/initials/date/required items
      if (typeName === 'PDFTextField') {
        let val = '';
        try {
          val = String(field.getText?.() || '').trim();
        } catch {
          val = '';
        }
        const looksCritical = /(initial|date\s*signed|buyer|seller|name|address)/i.test(name);
        if (!val && looksCritical) {
          result.blankRequiredLikeFields.push(name);
        }
      }
    });
  } catch (err) {
    result.inspectionNote = String(err?.message || err);
  }

  return result;
}

/**
 * Parses a browser PDF File into a normalized DocumentCheckResult.
 */
export async function parsePdfFile(file, options = {}) {
  const name = file.name;

  if (file.size > FILE_LIMITS.pdfMaxBytes) {
    return buildPdfError(
      name,
      `This PDF is ${(file.size / (1024 * 1024)).toFixed(1)} MB, over our 10 MB browser limit. Please split or compress it and try again.`
    );
  }

  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);

  // Quick magic-header sanity check before heavy parsing
  const header = new TextDecoder().decode(bytes.slice(0, 8));
  if (!header.includes('%PDF-')) {
    return buildPdfError(
      name,
      `"${name}" does not look like a valid PDF file. Please confirm it opens properly on your computer.`
    );
  }

  const flags = [];
  const autoFixes = [];
  const previewCrops = [];
  const ocrPageBuffers = [];
  let pageCount = 0;
  let totalChars = 0;
  let needsOcrOffer = false;
  let rawSnippet = '';

  // TIER 1: Fillable form inspection with pdf-lib 1.17.1 (XFA-guarded)
  let acroInfo = { hasAcroForm: false, hasXfa: false, unsignedSignatures: [], blankRequiredLikeFields: [] };
  try {
    const PDFLib = await loadScript(CDN_URLS.pdfLib, 'PDFLib');
    const pdfDoc = await PDFLib.PDFDocument.load(bytes, { ignoreEncryption: false });
    pageCount = pdfDoc.getPageCount();
    acroInfo = inspectAcroFormSafely(pdfDoc, PDFLib);

    if (acroInfo.hasXfa) {
      flags.push({
        id: `pdf-xfa-${name}`,
        severity: 'amber',
        category: 'xfa-form',
        title: 'Special dynamic form detected — please check visually',
        reason: 'This PDF uses a special interactive format that browsers cannot verify reliably. Open it in your PDF reader to double-check signatures and blank boxes.',
        page: 1,
        location: 'Whole document',
        actionHint: 'Print to PDF or verify directly in Adobe Reader / Preview before submitting.',
        technicalDetails: 'Catalog AcroForm dictionary contained /XFA entry. Skipped getForm() to avoid stripping dynamic metadata.'
      });
    } else if (acroInfo.hasAcroForm) {
      if (acroInfo.unsignedSignatures.length > 0) {
        flags.push({
          id: `pdf-unsigned-sig-${name}`,
          severity: 'red',
          category: 'signature',
          title: `${acroInfo.unsignedSignatures.length} unsigned signature box${acroInfo.unsignedSignatures.length === 1 ? '' : 'es'}`,
          reason: `This fillable PDF still has empty signature box${acroInfo.unsignedSignatures.length === 1 ? '' : 'es'}: ${acroInfo.unsignedSignatures.slice(0, 4).join(', ')}.`,
          page: 1,
          location: 'Fillable Signature Field',
          actionHint: 'Hold this document back and send it for signature before submitting.',
          technicalDetails: `pdf-lib inspected fillable fields without flattening. Empty signature fields: ${acroInfo.unsignedSignatures.join(', ')}.`
        });
      }
      if (acroInfo.blankRequiredLikeFields.length > 0) {
        flags.push({
          id: `pdf-blank-fields-${name}`,
          severity: 'amber',
          category: 'blank-field',
          title: `${acroInfo.blankRequiredLikeFields.length} blank key field${acroInfo.blankRequiredLikeFields.length === 1 ? '' : 's'}`,
          reason: `These fillable fields look empty: ${acroInfo.blankRequiredLikeFields.slice(0, 5).join(', ')}.`,
          page: 1,
          location: 'Fillable Form Fields',
          actionHint: 'Open the PDF and confirm whether these need to be filled in.',
          technicalDetails: `pdf-lib text fields empty: ${acroInfo.blankRequiredLikeFields.join(', ')}.`
        });
      }
      if (acroInfo.unsignedSignatures.length === 0 && acroInfo.blankRequiredLikeFields.length === 0) {
        autoFixes.push({
          field: 'Fillable Fields',
          before: name,
          after: 'No empty signature boxes found',
          note: 'Inspected without altering or flattening the original PDF'
        });
      }
    }
  } catch (err) {
    const msg = String(err?.message || err);
    if (/encrypted|password/i.test(msg)) {
      return buildPdfError(
        name,
        `"${name}" is password-protected. Please unlock it or save an unencrypted copy before dropping it here.`
      );
    }
    // Non-fatal fallback: continue to PDF.js tier
  }

  // TIER 2 & 3: pdfjs-dist 6.5.438 (legacy module build) text anchors + ink-density crops + scan detection
  try {
    const pdfjs = await loadEsModule(CDN_URLS.pdfjs);
    if (pdfjs.GlobalWorkerOptions) {
      pdfjs.GlobalWorkerOptions.workerSrc = CDN_URLS.pdfjsWorker;
    }

    // pdfjs-dist 6.5.438 requires options object { data } (never bare URL string)
    const loadingTask = pdfjs.getDocument({ data: bytes.slice(), verbosity: 0 });
    const doc = await loadingTask.promise;
    pageCount = doc.numPages;

    const pagesToScan = Math.min(pageCount, FILE_LIMITS.pdfMaxPagesForCanvas);
    let sparsePages = 0;

    for (let p = 1; p <= pagesToScan; p++) {
      const page = await doc.getPage(p);
      const textContent = await page.getTextContent();
      const items = textContent.items || [];
      const pageText = items.map((it) => it.str || '').join(' ').trim();
      const sensitiveScan = scanTextForSensitiveData(pageText, {
        allowUnlabeledCardOverride: Boolean(options.allowUnlabeledCardOverride)
      });
      if (sensitiveScan.blocked) {
        await doc.destroy();
        return buildSensitiveBlockedResult(name, 'pdf', sensitiveScan, file);
      }
      totalChars += pageText.length;

      if (p === 1 && pageText) {
        rawSnippet = pageText.slice(0, 600);
      }

      const isSparsePage = pageText.replace(/\s+/g, '').length < 35;
      if (isSparsePage) {
        sparsePages++;
      }

      // Render page to offscreen canvas for ink-density crops OR scanned-page preview
      const shouldRender = isSparsePage || (!acroInfo.hasAcroForm && items.some((it) => matchesAnchor(it.str)));
      if (!shouldRender || typeof document === 'undefined') continue;

      const scale = 1.5;
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.min(1800, Math.max(1, Math.round(viewport.width)));
      canvas.height = Math.min(2400, Math.max(1, Math.round(viewport.height)));
      const ctx = canvas.getContext('2d');
      if (!ctx) continue;

      await page.render({ canvasContext: ctx, viewport }).promise;

      if (isSparsePage && ocrPageBuffers.length < 3) {
        const previewDataUrl = createScaledPreview(canvas, 560);
        const fullPageUrl = createScaledPreview(canvas, 920);
        ocrPageBuffers.push({ page: p, dataUrl: canvas.toDataURL('image/png') });
        if (previewCrops.length < 3) {
          previewCrops.push({
            label: `Page ${p} — Scanned / Image Preview`,
            page: p,
            dataUrl: previewDataUrl,
            fullPageDataUrl: fullPageUrl,
            highlightRect: {
              leftPct: 2,
              topPct: 2,
              widthPct: 96,
              heightPct: 96,
              severity: 'amber',
              label: `Scanned page ${p}`
            },
            inkDensity: null,
            note: 'No readable text layer found on this page.'
          });
        }
        continue;
      }

      // Check anchor boxes on flattened PDF (limit to 3 crops per PDF to stay fast & calm)
      if (!acroInfo.hasAcroForm && previewCrops.length < 3) {
        let cachedFullPageUrl = '';
        for (const item of items) {
          if (previewCrops.length >= 3) break;
          if (!matchesAnchor(item.str)) continue;

          const tx = pdfjs.Util
            ? pdfjs.Util.transform(viewport.transform, item.transform)
            : [1, 0, 0, 1, item.transform[4] * scale, viewport.height - item.transform[5] * scale];
          const x = tx[4];
          const y = tx[5];

          // Crop adjacent signature/initials region to the right & slightly above baseline
          const cropX = Math.max(0, Math.round(x - 16));
          const cropY = Math.max(0, Math.round(y - 38));
          const cropW = Math.min(canvas.width - cropX, 340);
          const cropH = Math.min(canvas.height - cropY, 86);
          if (cropW < 40 || cropH < 24) continue;

          const imgData = ctx.getImageData(cropX, cropY, cropW, cropH);
          const density = computeInkDensity(imgData.data);

          // Low ink density (only label text, little/no handwriting/signature mark)
          if (density < 0.045) {
            const cropCanvas = document.createElement('canvas');
            cropCanvas.width = cropW;
            cropCanvas.height = cropH;
            const cCtx = cropCanvas.getContext('2d');
            cCtx.putImageData(imgData, 0, 0);
            const cropUrl = cropCanvas.toDataURL('image/png');
            if (!cachedFullPageUrl) {
              cachedFullPageUrl = createScaledPreview(canvas, 920);
            }

            previewCrops.push({
              label: `Page ${p} — "${String(item.str).trim().slice(0, 28)}"`,
              page: p,
              dataUrl: cropUrl,
              fullPageDataUrl: cachedFullPageUrl,
              highlightRect: {
                leftPct: Number(((cropX / canvas.width) * 100).toFixed(2)),
                topPct: Number(((cropY / canvas.height) * 100).toFixed(2)),
                widthPct: Number(((cropW / canvas.width) * 100).toFixed(2)),
                heightPct: Number(((cropH / canvas.height) * 100).toFixed(2)),
                severity: 'amber',
                label: 'Low-ink spot'
              },
              inkDensity: Number(density.toFixed(4)),
              note: `Ink density ${(density * 100).toFixed(1)}% — please confirm visually.`
            });

            flags.push({
              id: `pdf-roi-${name}-p${p}-${previewCrops.length}`,
              severity: 'amber',
              category: 'flattened-signature-check',
              title: `Check signature/initials near "${String(item.str).trim().slice(0, 32)}" (Page ${p})`,
              reason: 'This looks like a flat PDF with very little dark ink in the adjacent signature/initials area.',
              page: p,
              location: `Page ${p}`,
              actionHint: 'Inspect the cropped preview below. Click "Verified" if signed, or "Needs Client Signature" if blank.',
              cropDataUrl: cropUrl,
              inkDensity: density,
              technicalDetails: `Static PDF heuristic (pdfjs-dist 6.5.438 legacy) found anchor "${String(item.str).trim()}" on page ${p}. Adjacent crop dark-pixel ratio: ${(density * 100).toFixed(2)}%.`
            });
          }
        }
      }
    }

    if (sparsePages > 0) {
      needsOcrOffer = true;
      flags.push({
        id: `pdf-scanned-${name}`,
        severity: 'amber',
        category: 'scanned-pdf',
        title: `Scanned / image page${sparsePages === 1 ? '' : 's'} need visual check (${sparsePages} of ${pagesToScan})`,
        reason: 'We could not read selectable text on these pages. They may be scanned paper forms or photos saved as PDF.',
        page: 1,
        location: `${sparsePages} page${sparsePages === 1 ? '' : 's'}`,
        actionHint: 'Look at the preview image directly, or click the optional "Run Browser OCR (Downloads ~8 MB)" button to read text locally.',
        cropDataUrl: previewCrops[0]?.dataUrl || '',
        technicalDetails: `pdfjs-dist extracted ${totalChars} characters across ${pagesToScan} page(s); ${sparsePages} page(s) fell below the 35-character sparse-text threshold.`
      });
    }

    await doc.destroy();
  } catch (err) {
    const msg = String(err?.message || err);
    if (/password/i.test(msg)) {
      return buildPdfError(
        name,
        `"${name}" is password-protected. Please remove the password and drop it back in.`
      );
    }
    if (flags.length === 0) {
      return buildPdfError(name, `We could not inspect the pages of "${name}". ${msg}`);
    }
  }

  const status = flags.some((f) => f.severity === 'red')
    ? 'red'
    : flags.length > 0
    ? 'amber'
    : 'green';

  return {
    fileName: name,
    fileType: 'pdf',
    detectedDocType: null,
    detectedDocLabel: acroInfo.hasAcroForm ? 'Fillable PDF Form' : needsOcrOffer ? 'Scanned / Image PDF' : 'Static PDF Document',
    pageCount: pageCount || 1,
    extractionSource: 'deterministic',
    status,
    summary:
      status === 'green'
        ? `Checked ${pageCount || 1} page${pageCount === 1 ? '' : 's'} — no blank fillable signature boxes or low-ink spots flagged.`
        : `${flags.length} item${flags.length === 1 ? '' : 's'} flagged across ${pageCount || 1} page${pageCount === 1 ? '' : 's'}.`,
    flags,
    autoFixes,
    previewCrops,
    rows: [],
    rawSnippet,
    needsOcrOffer,
    ocrPageBuffers
  };
}

function matchesAnchor(str) {
  const s = String(str || '').trim().toLowerCase();
  if (!s || s.length < 4 || s.length > 48) return false;
  return SIGNATURE_ANCHOR_TERMS.some((term) => s.includes(term));
}

function createScaledPreview(sourceCanvas, maxWidth) {
  const scale = Math.min(1, maxWidth / sourceCanvas.width);
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(sourceCanvas.width * scale));
  c.height = Math.max(1, Math.round(sourceCanvas.height * scale));
  const ctx = c.getContext('2d');
  ctx.drawImage(sourceCanvas, 0, 0, c.width, c.height);
  return c.toDataURL('image/png');
}

function buildPdfError(fileName, message) {
  return {
    fileName,
    fileType: 'pdf',
    detectedDocType: 'unreadable',
    detectedDocLabel: 'Could Not Read PDF',
    pageCount: 0,
    extractionSource: 'deterministic',
    status: 'red',
    fileError: true,
    summary: message,
    errorMessage: message,
    flags: [
      {
        id: `pdf-err-${fileName}`,
        severity: 'red',
        category: 'file-error',
        title: 'PDF could not be read',
        reason: message,
        page: 0,
        location: fileName,
        actionHint: 'Confirm the PDF is unlocked and not corrupted, then try again.'
      }
    ],
    autoFixes: [],
    previewCrops: [],
    rows: [],
    rawSnippet: ''
  };
}
