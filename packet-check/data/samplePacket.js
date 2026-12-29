/**
 * Fictional 4-document residential offer packet modeled after Texas form names.
 * Strictly fictional content — NO real PII, NO real signatures, NO verbatim TREC text.
 * Generates realistic synthetic <canvas> thumbnail crops in browser environments
 * so agents can visually verify blank initials/signature boxes in 2 seconds.
 */

export const SAMPLE_PACKET_META = {
  title: 'Sample Residential Offer Packet — 412 Cedar Ridge Ln (Fictional)',
  subtitle: '3 files uploaded • 1 required document missing • Human review always required',
  propertyLabel: '412 Cedar Ridge Ln, Fictional Hills, TX 78000',
  clientName: 'Jordan & Taylor Sample'
};

/**
 * Generates a realistic paper-like synthetic canvas thumbnail crop showing a
 * document snippet with Buyer/Seller initials or signature box.
 * Safely returns empty string when running in Node (no DOM canvas).
 */
export function buildSyntheticCrop(kind) {
  if (typeof document === 'undefined') return '';
  const canvas = document.createElement('canvas');
  canvas.width = 560;
  canvas.height = 178;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  // Subtle off-white paper surface
  ctx.fillStyle = '#fcfcfd';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Subtle scanned page border & shadow band
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, canvas.width - 2, canvas.height - 2);

  // Faint horizontal paper header bar
  ctx.fillStyle = '#f1f5f9';
  ctx.fillRect(2, 2, canvas.width - 4, 28);
  ctx.fillStyle = '#64748b';
  ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';

  if (kind === 'blank-initials-p2') {
    ctx.fillText('SAMPLE FORM 20-19 (FICTIONAL DEMO)  •  PAGE 2 OF 9  •  CROP REGION', 14, 20);

    // Faux printed contract paragraph lines (completely fictional placeholder words)
    ctx.fillStyle = '#334155';
    ctx.font = '12px Georgia, serif';
    ctx.fillText('Section 4. Fictional Financing Note — Sample offer terms only; not legal text.', 18, 52);
    ctx.fillText('Review both initials boxes below before sending to your compliance folder.', 18, 70);

    // Highlighted Buyer Initials box (EMPTY -> Amber)
    ctx.fillStyle = '#fffbeb';
    ctx.fillRect(18, 92, 182, 56);
    ctx.strokeStyle = '#d97706';
    ctx.lineWidth = 2.2;
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(18, 92, 182, 56);
    ctx.setLineDash([]);

    ctx.fillStyle = '#92400e';
    ctx.font = 'bold 10px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillText('INITIALED BY BUYER', 28, 107);
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(28, 134);
    ctx.lineTo(106, 134);
    ctx.stroke();
    ctx.fillStyle = '#b45309';
    ctx.font = 'italic 11px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillText('(looks empty)', 114, 134);

    // Comparison Seller Initials box (has faint ink mark)
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(220, 92, 166, 56);
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(220, 92, 166, 56);
    ctx.fillStyle = '#475569';
    ctx.font = 'bold 10px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillText('INITIALED BY SELLER', 230, 107);
    ctx.strokeStyle = '#64748b';
    ctx.beginPath();
    ctx.moveTo(232, 134);
    ctx.lineTo(318, 134);
    ctx.stroke();

    // Synthetic cursive initials "M.D." (fictional demo squiggle)
    ctx.strokeStyle = '#1e3a8a';
    ctx.lineWidth = 2.3;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(244, 130);
    ctx.lineTo(249, 115);
    ctx.lineTo(255, 127);
    ctx.lineTo(262, 115);
    ctx.lineTo(266, 130);
    ctx.moveTo(275, 115);
    ctx.lineTo(275, 130);
    ctx.bezierCurveTo(290, 114, 291, 131, 275, 130);
    ctx.stroke();

    // Date stub
    ctx.fillStyle = '#475569';
    ctx.font = 'bold 10px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillText('DATE', 410, 107);
    ctx.fillStyle = '#0f172a';
    ctx.font = '13px ui-monospace, monospace';
    ctx.fillText('2026-12-28', 410, 133);
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(408, 138);
    ctx.lineTo(525, 138);
    ctx.stroke();
  } else if (kind === 'unsigned-seller-61-0') {
    ctx.fillText('SAMPLE FORM 61-0 (FICTIONAL DEMO)  •  PAGE 1 OF 1  •  SIGNATURE FIELD', 14, 20);

    ctx.fillStyle = '#334155';
    ctx.font = '12px Georgia, serif';
    ctx.fillText("Seller's Water Rights Disclosure (Fictional Demo Only — Zero Real Data).", 18, 52);
    ctx.fillText('Seller must sign below before delivery. Interactive field is currently empty.', 18, 70);

    // Unsigned Seller Signature widget box (RED)
    ctx.fillStyle = '#fef2f2';
    ctx.fillRect(18, 92, 320, 62);
    ctx.strokeStyle = '#dc2626';
    ctx.lineWidth = 2.2;
    ctx.strokeRect(18, 92, 320, 62);

    ctx.fillStyle = '#991b1b';
    ctx.font = 'bold 11px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillText('SELLER SIGNATURE  •  UNSIGNED', 30, 111);
    ctx.strokeStyle = '#ef4444';
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(30, 140);
    ctx.lineTo(318, 140);
    ctx.stroke();
    ctx.fillStyle = '#b91c1c';
    ctx.font = 'italic 11px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillText('Blank fillable signature box', 30, 134);

    // Date blank
    ctx.fillStyle = '#fef2f2';
    ctx.fillRect(356, 92, 186, 62);
    ctx.strokeStyle = '#fca5a5';
    ctx.lineWidth = 1.4;
    ctx.strokeRect(356, 92, 186, 62);
    ctx.fillStyle = '#991b1b';
    ctx.font = 'bold 11px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillText('DATE SIGNED', 368, 111);
    ctx.fillStyle = '#b91c1c';
    ctx.font = 'italic 12px ui-monospace, monospace';
    ctx.fillText('__ / __ / ____', 368, 137);
  } else if (kind === 'signed-amendment') {
    ctx.fillText('SAMPLE AMENDMENT (FICTIONAL DEMO)  •  PAGE 1 OF 1  •  VERIFIED', 14, 20);

    ctx.fillStyle = '#334155';
    ctx.font = '12px Georgia, serif';
    ctx.fillText('Option Period Extension Note (Fictional Sample). Both signature blocks show ink.', 18, 52);

    ctx.fillStyle = '#f0fdf4';
    ctx.fillRect(18, 76, 250, 74);
    ctx.strokeStyle = '#16a34a';
    ctx.lineWidth = 1.6;
    ctx.strokeRect(18, 76, 250, 74);
    ctx.fillStyle = '#166534';
    ctx.font = 'bold 10px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillText('BUYER SIGNATURE  •  SIGNED', 28, 95);
    ctx.strokeStyle = '#1e3a8a';
    ctx.lineWidth = 2.1;
    ctx.beginPath();
    ctx.moveTo(32, 128);
    ctx.bezierCurveTo(50, 102, 65, 138, 86, 116);
    ctx.bezierCurveTo(100, 106, 112, 134, 145, 122);
    ctx.stroke();
    ctx.fillStyle = '#475569';
    ctx.font = '10px ui-monospace, monospace';
    ctx.fillText('2026-12-28', 186, 136);

    ctx.fillStyle = '#f0fdf4';
    ctx.fillRect(288, 76, 254, 74);
    ctx.strokeStyle = '#16a34a';
    ctx.lineWidth = 1.6;
    ctx.strokeRect(288, 76, 254, 74);
    ctx.fillStyle = '#166534';
    ctx.font = 'bold 10px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillText('SELLER SIGNATURE  •  SIGNED', 298, 95);
    ctx.strokeStyle = '#1e3a8a';
    ctx.lineWidth = 2.1;
    ctx.beginPath();
    ctx.moveTo(304, 126);
    ctx.bezierCurveTo(322, 108, 338, 136, 358, 118);
    ctx.bezierCurveTo(372, 106, 390, 134, 424, 120);
    ctx.stroke();
    ctx.fillStyle = '#475569';
    ctx.font = '10px ui-monospace, monospace';
    ctx.fillText('2026-12-28', 458, 136);
  }

  return canvas.toDataURL('image/png');
}

/**
 * Returns normalized DocumentCheckResult[] for the 1-click sample packet.
 */
export function buildSamplePacketDocuments() {
  const amendmentCrop = buildSyntheticCrop('signed-amendment');
  const initialsCrop = buildSyntheticCrop('blank-initials-p2');
  const unsignedCrop = buildSyntheticCrop('unsigned-seller-61-0');

  return [
    {
      fileName: 'sample_amendment_signed.pdf',
      fileType: 'pdf',
      detectedDocType: 'amendment',
      detectedDocLabel: 'Signed Contract Amendment',
      pageCount: 1,
      extractionSource: 'deterministic',
      status: 'green',
      summary: 'All required fields filled and both party signatures show ink.',
      flags: [],
      autoFixes: [
        {
          field: 'Effective Date',
          before: '12/28/2026',
          after: '2026-12-28',
          note: 'Standardized date format for checklist summary'
        },
        {
          field: 'Property Label',
          before: '  412 cedar ridge ln ',
          after: '412 Cedar Ridge Ln',
          note: 'Cleaned extra spaces and capitalization'
        }
      ],
      previewCrops: amendmentCrop
        ? [
            {
              label: 'Buyer & Seller Signatures (Page 1)',
              page: 1,
              dataUrl: amendmentCrop,
              inkDensity: 0.046,
              note: 'Both signature boxes show clear ink marks.'
            }
          ]
        : [],
      rows: [],
      rawSnippet: 'Fictional Amendment Summary — 412 Cedar Ridge Ln. Option extension: +3 days. Buyer Signed: 12/28/2026. Seller Signed: 12/28/2026.'
    },
    {
      fileName: 'sample_contract_20-19.pdf',
      fileType: 'pdf',
      detectedDocType: 'contract-20-19',
      detectedDocLabel: 'Purchase Contract (20-19 style)',
      pageCount: 9,
      extractionSource: 'deterministic',
      status: 'amber',
      summary: 'Buyer Initials box on Page 2 looks blank — please confirm visually.',
      flags: [
        {
          id: 'flag-20-19-p2-initials',
          severity: 'amber',
          category: 'initials',
          title: 'Buyer Initials on Page 2 look blank',
          reason: 'This PDF was saved flat (no clickable form boxes). Our visual check found almost no dark ink inside the Buyer Initials area on Page 2.',
          page: 2,
          location: 'Page 2 • Bottom Left (Buyer Initials)',
          actionHint: 'Look at the cropped preview below. If initials are actually present or faint, click "Verified". Otherwise mark "Needs Client Signature" to include it in your email draft.',
          cropDataUrl: initialsCrop,
          inkDensity: 0.002,
          technicalDetails: 'Static PDF text-anchor scan matched "Initialed by Buyer" on page 2. Measured dark-pixel density inside adjacent ROI box: 0.2% (below 1.2% review threshold). Human confirmation required.'
        }
      ],
      autoFixes: [
        {
          field: 'File Checklist Match',
          before: 'sample_contract_20-19.pdf',
          after: 'Purchase Contract (20-19)',
          note: 'Matched automatically from filename and page text'
        }
      ],
      previewCrops: initialsCrop
        ? [
            {
              label: 'Page 2 — Buyer Initials Box',
              page: 2,
              dataUrl: initialsCrop,
              inkDensity: 0.002,
              note: 'Almost no ink detected inside Buyer Initials box.'
            }
          ]
        : [],
      rows: [],
      rawSnippet: 'Fictional Residential Purchase Offer (modeled on TX 20-19 naming). 9 pages. Buyer Initials appear on pages 1, 3–9; Page 2 Buyer Initials box looks blank.'
    },
    {
      fileName: 'sample_water_disclosure_61-0.pdf',
      fileType: 'pdf',
      detectedDocType: 'water-disclosure-61-0',
      detectedDocLabel: "Seller's Water Rights Disclosure (61-0 style)",
      pageCount: 1,
      extractionSource: 'deterministic',
      status: 'red',
      summary: 'Seller Signature box is unsigned inside this fillable PDF.',
      flags: [
        {
          id: 'flag-61-0-seller-sig',
          severity: 'red',
          category: 'signature',
          title: 'Unsigned Seller Signature field',
          reason: 'This fillable PDF has a Seller Signature spot that is still completely blank, along with its Date Signed box.',
          page: 1,
          location: 'Page 1 • Seller Signature Block',
          actionHint: 'Hold this form back from submission and send it for Seller signature.',
          cropDataUrl: unsignedCrop,
          inkDensity: 0,
          technicalDetails: 'Fillable form inspection (pdf-lib) found empty signature widget "Seller_Signature_1" and empty text field "Seller_Date_Signed_1". Document was NOT flattened so interactive fields stay intact.'
        }
      ],
      autoFixes: [],
      previewCrops: unsignedCrop
        ? [
            {
              label: 'Page 1 — Seller Signature Block',
              page: 1,
              dataUrl: unsignedCrop,
              inkDensity: 0,
              note: 'Unsigned fillable Seller Signature field.'
            }
          ]
        : [],
      rows: [],
      rawSnippet: "Fictional Seller's Water Rights Disclosure (modeled on TX 61-0 groundwater/surface water notice). Fillable fields detected: Water_Rights_Info (filled), Seller_Signature_1 (BLANK), Seller_Date_Signed_1 (BLANK)."
    }
  ];
}
