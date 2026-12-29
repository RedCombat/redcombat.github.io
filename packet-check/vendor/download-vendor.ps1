$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

$files = @{
  "pdf.min.mjs" = "https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/legacy/build/pdf.min.mjs"
  "pdf.worker.min.mjs" = "https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/legacy/build/pdf.worker.min.mjs"
  "pdf-lib.min.js" = "https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js"
  "mammoth.browser.min.js" = "https://cdn.jsdelivr.net/npm/mammoth@1.13.1/mammoth.browser.min.js"
  "purify.min.js" = "https://cdn.jsdelivr.net/npm/dompurify@3.5.2/dist/purify.min.js"
  "xlsx.full.min.js" = "https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js"
  "exceljs.min.js" = "https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js"
  "tesseract.min.js" = "https://cdn.jsdelivr.net/npm/tesseract.js@7.0.0/dist/tesseract.min.js"
}

foreach ($entry in $files.GetEnumerator()) {
  Write-Host "Downloading $($entry.Key)..."
  Invoke-WebRequest -Uri $entry.Value -OutFile $entry.Key -UseBasicParsing
}

Write-Host "Done! All pinned libraries downloaded into packet-check\vendor\."
Write-Host "Next: set USE_LOCAL_VENDOR = true in packet-check/parsers/cdnLoader.js."
