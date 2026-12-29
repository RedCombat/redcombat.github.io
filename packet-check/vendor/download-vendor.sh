#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

curl -fsSL -o pdf.min.mjs "https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/legacy/build/pdf.min.mjs"
curl -fsSL -o pdf.worker.min.mjs "https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/legacy/build/pdf.worker.min.mjs"
curl -fsSL -o pdf-lib.min.js "https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js"
curl -fsSL -o mammoth.browser.min.js "https://cdn.jsdelivr.net/npm/mammoth@1.13.1/mammoth.browser.min.js"
curl -fsSL -o purify.min.js "https://cdn.jsdelivr.net/npm/dompurify@3.5.2/dist/purify.min.js"
curl -fsSL -o xlsx.full.min.js "https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js"
curl -fsSL -o exceljs.min.js "https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js"
curl -fsSL -o tesseract.min.js "https://cdn.jsdelivr.net/npm/tesseract.js@7.0.0/dist/tesseract.min.js"

echo "Done! All pinned libraries downloaded into packet-check/vendor/."
echo "Next: set USE_LOCAL_VENDOR = true in packet-check/parsers/cdnLoader.js."
