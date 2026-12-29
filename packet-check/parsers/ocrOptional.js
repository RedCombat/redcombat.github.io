/**
 * Opt-in lazy-loaded Tesseract.js 7.0.0 runner.
 * NEVER downloads or initializes until the user explicitly clicks
 * "Run Browser OCR (Downloads ~8 MB)".
 * Always receives canvas/image data URLs (NOT raw PDF binaries).
 */

import { CDN_URLS, loadScript } from './cdnLoader.js';
import { analyzeDocxText } from './docxParser.js';
import { scanTextForSensitiveData } from '../engine/sensitiveGuard.js';

export async function runOptionalBrowserOcr(imageDataUrls, fileName, onProgress = () => {}) {
  if (!Array.isArray(imageDataUrls) || imageDataUrls.length === 0) {
    throw new Error('No preview image is available to run OCR on.');
  }

  onProgress('Loading optional OCR engine (~8 MB)...');
  let Tesseract;
  try {
    Tesseract = await loadScript(CDN_URLS.tesseract, 'Tesseract', 30000);
  } catch (err) {
    throw new Error(
      `Optional browser OCR could not load its external library (${err.message}). If strict offline mode is active, vendor tesseract.min.js and language data in packet-check/vendor/.`
    );
  }

  let worker;
  try {
    worker = await Tesseract.createWorker('eng', 1, {
      logger: (m) => {
        if (m.status === 'recognizing text' && typeof m.progress === 'number') {
          onProgress(`Reading text locally... ${Math.round(m.progress * 100)}%`);
        }
      }
    });
  } catch {
    throw new Error(
      'Our strict browser privacy policy (connect-src none) blocked downloading the OCR language pack so your files stay completely offline. Please inspect the image preview manually.'
    );
  }

  try {
    const chunks = [];
    for (let i = 0; i < imageDataUrls.length; i++) {
      onProgress(`Scanning page ${i + 1} of ${imageDataUrls.length}...`);
      const { data } = await worker.recognize(imageDataUrls[i]);
      chunks.push(String(data?.text || '').trim());
    }

    const combinedText = chunks.filter(Boolean).join('\n\n');
    const sensitiveScan = scanTextForSensitiveData(combinedText);
    if (sensitiveScan.blocked) {
      return {
        sensitiveBlocked: true,
        sensitiveScan,
        text: '',
        flags: []
      };
    }

    const placeholderFlags = analyzeDocxText(combinedText, fileName).map((f) => ({
      ...f,
      id: `ocr-${f.id}`,
      technicalDetails: `Extracted via opt-in local Tesseract.js 7.0.0 OCR. ${f.technicalDetails || ''}`
    }));

    return {
      sensitiveBlocked: false,
      text: combinedText,
      flags: placeholderFlags
    };
  } finally {
    await worker.terminate();
  }
}
