# Local Vendored Libraries (`packet-check/vendor/`)

To eliminate external CDN requests and switch to an offline-only `script-src 'self'` Content Security Policy, download these exact pinned builds into this folder from a machine with internet access:

| Local File | Package & Pinned Version | Source URL |
|---|---|---|
| `pdf.min.mjs` | `pdfjs-dist@6.5.438` (legacy build) | `https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/legacy/build/pdf.min.mjs` |
| `pdf.worker.min.mjs` | `pdfjs-dist@6.5.438` (legacy worker) | `https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/legacy/build/pdf.worker.min.mjs` |
| `pdf-lib.min.js` | `pdf-lib@1.17.1` | `https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js` |
| `mammoth.browser.min.js` | `mammoth@1.13.1` | `https://cdn.jsdelivr.net/npm/mammoth@1.13.1/mammoth.browser.min.js` |
| `purify.min.js` | `dompurify@3.5.2` | `https://cdn.jsdelivr.net/npm/dompurify@3.5.2/dist/purify.min.js` |
| `xlsx.full.min.js` | SheetJS CE `0.20.3` (`cdn.sheetjs.com` — never npm `xlsx`) | `https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js` |
| `exceljs.min.js` | `exceljs@4.4.0` | `https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js` |
| `tesseract.min.js` | `tesseract.js@7.0.0` (opt-in OCR only) | `https://cdn.jsdelivr.net/npm/tesseract.js@7.0.0/dist/tesseract.min.js` |

*(Note: This VM sandbox has no outbound network access, so these scripts could not be fetched here automatically.)*

## One-Step Download
- **macOS / Linux:** `bash packet-check/vendor/download-vendor.sh`
- **Windows PowerShell (e.g. `C:\Users\aiden\Desktop\Website in the making`):** `powershell -ExecutionPolicy Bypass -File packet-check\vendor\download-vendor.ps1`

## After Downloading
1. Set `USE_LOCAL_VENDOR = true;` in `packet-check/parsers/cdnLoader.js`.
2. Switch the `<meta http-equiv="Content-Security-Policy">` tag in `packet-check/index.html` to the ultra-strict offline-only line commented right beneath it:
   ```text
   default-src 'self'; script-src 'self'; worker-src 'self' blob:; connect-src 'none'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'self'; form-action 'none';
   ```
   *(If you want optional Browser OCR to fetch language data without vendoring `.traineddata` locally, host the `.traineddata` file locally in `vendor/` or allow only that specific static asset origin during OCR.)*
