/**
 * Lazy library loader supporting local vendored copies in packet-check/vendor/
 * (zero external requests once populated) with pinned CDN URLs as documented fallback.
 * Note: CSP `connect-src 'none'` prevents fetch/XHR/WebSocket exfiltration regardless of mode.
 */

export const USE_LOCAL_VENDOR = false;

const LOCAL_URLS = {
  pdfjs: './vendor/pdf.min.mjs',
  pdfjsWorker: './vendor/pdf.worker.min.mjs',
  pdfLib: './vendor/pdf-lib.min.js',
  mammoth: './vendor/mammoth.browser.min.js',
  dompurify: './vendor/purify.min.js',
  sheetjs: './vendor/xlsx.full.min.js',
  exceljs: './vendor/exceljs.min.js',
  tesseract: './vendor/tesseract.min.js'
};

const REMOTE_CDN_URLS = {
  pdfjs: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/legacy/build/pdf.min.mjs',
  pdfjsWorker: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/legacy/build/pdf.worker.min.mjs',
  pdfLib: 'https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js',
  mammoth: 'https://cdn.jsdelivr.net/npm/mammoth@1.13.1/mammoth.browser.min.js',
  dompurify: 'https://cdn.jsdelivr.net/npm/dompurify@3.5.2/dist/purify.min.js',
  sheetjs: 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js',
  exceljs: 'https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js',
  tesseract: 'https://cdn.jsdelivr.net/npm/tesseract.js@7.0.0/dist/tesseract.min.js'
};

export const CDN_URLS = USE_LOCAL_VENDOR ? LOCAL_URLS : REMOTE_CDN_URLS;

const scriptPromises = new Map();
const modulePromises = new Map();

export function loadScript(url, globalName, timeoutMs = 15000) {
  if (globalName && typeof window !== 'undefined' && window[globalName]) {
    return Promise.resolve(window[globalName]);
  }
  if (scriptPromises.has(url)) {
    return scriptPromises.get(url);
  }

  const promise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = url;
    script.async = true;
    script.crossOrigin = 'anonymous';

    const timer = setTimeout(() => {
      scriptPromises.delete(url);
      script.remove();
      reject(new Error(`Timed out loading ${globalName || url}. Please check your internet connection.`));
    }, timeoutMs);

    script.onload = () => {
      clearTimeout(timer);
      if (globalName && !window[globalName]) {
        scriptPromises.delete(url);
        reject(new Error(`Library loaded from ${url} but "${globalName}" was not available.`));
        return;
      }
      resolve(globalName ? window[globalName] : true);
    };

    script.onerror = () => {
      clearTimeout(timer);
      scriptPromises.delete(url);
      script.remove();
      reject(new Error(`Could not load ${globalName || 'helper library'}. Your browser or strict privacy policy may be blocking the external script.`));
    };

    document.head.appendChild(script);
  });

  scriptPromises.set(url, promise);
  return promise;
}

export function loadEsModule(url) {
  if (modulePromises.has(url)) {
    return modulePromises.get(url);
  }
  const promise = import(url).catch((err) => {
    modulePromises.delete(url);
    throw err;
  });
  modulePromises.set(url, promise);
  return promise;
}
