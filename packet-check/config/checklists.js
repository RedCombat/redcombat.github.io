/**
 * Declarative checklist and schema configurations.
 * Keeping rules declarative lets future industries (HOA, clinic admin, HR)
 * plug into the same Review Queue with zero UI rewrites.
 */

export const FILE_LIMITS = {
  pdfMaxBytes: 10 * 1024 * 1024, // 10 MB
  docxMaxBytes: 10 * 1024 * 1024, // 10 MB
  imageMaxBytes: 10 * 1024 * 1024, // 10 MB
  spreadsheetMaxBytes: 5 * 1024 * 1024, // 5 MB
  spreadsheetMaxRows: 5000,
  pdfMaxPagesForCanvas: 25
};

export const ACCEPTED_EXTENSIONS = [
  '.pdf',
  '.docx',
  '.csv',
  '.xlsx',
  '.xls',
  '.ods',
  '.png',
  '.jpg',
  '.jpeg'
];

export const TEXAS_PACKET_CHECKLIST = {
  id: 'tx-residential-packet',
  title: 'Texas Residential Offer Packet (Pre-Flight Checklist)',
  description:
    'Checks common residential offer forms for missing documents, blank signature spots, and unfinished placeholders before uploading to your brokerage system.',
  items: [
    {
      id: 'contract-20-19',
      label: 'Residential Purchase Contract (20-19 style)',
      shortLabel: 'Purchase Contract (20-19)',
      required: true,
      expectedSignatures: ['Buyer Initials', 'Seller Initials', 'Buyer Signature', 'Seller Signature'],
      keywords: ['20-19', 'contract', 'purchase', 'one to four', 'residential contract', 'offer'],
      guidance: 'Confirm buyer and seller initials appear on every page and final signatures are dated.'
    },
    {
      id: 'sellers-disclosure-55-1',
      label: "Seller's Disclosure Notice (55-1 style)",
      shortLabel: "Seller's Disclosure (55-1)",
      required: true,
      expectedSignatures: ['Seller Signature', 'Buyer Signature'],
      keywords: ['55-1', "seller's disclosure", 'sellers disclosure', 'disclosure notice', 'property condition'],
      guidance: "Verify Seller's Disclosure is uploaded, completed, and signed/acknowledged by both parties."
    },
    {
      id: 'water-disclosure-61-0',
      label: "Seller's Water Rights Disclosure (61-0 style)",
      shortLabel: "Water Rights Disclosure (61-0)",
      required: true,
      expectedSignatures: ['Seller Signature', 'Buyer Signature'],
      keywords: ['61-0', 'water rights', 'groundwater', 'surface water', 'water disclosure', 'water'],
      guidance: 'Confirm the seller signed before delivery and buyer acknowledges receipt.'
    },
    {
      id: 'amendment',
      label: 'Signed Contract Amendment',
      shortLabel: 'Amendment',
      required: false,
      expectedSignatures: ['Buyer Signature', 'Seller Signature'],
      keywords: ['amendment', 'addendum', 'extension', 'repair'],
      guidance: 'Check that all amendment terms, dates, and party signatures match the contract.'
    }
  ]
};

export const INVOICE_SCHEMA = {
  id: 'auto-shop-invoices',
  title: 'Vendor Invoice & Sheet Cleanup',
  description:
    'Standardizes vendor names, dates (YYYY-MM-DD), and currency while flagging duplicates, >15% price jumps, math mismatches, and unreadable totals.',
  priceJumpThresholdPct: 15,
  mathToleranceDollars: 0.01,
  requiredFields: ['vendor', 'invoice', 'date', 'item', 'qty', 'unitPrice', 'lineTotal'],
  columns: [
    { key: 'rowNum', label: 'Row #' },
    { key: 'source', label: 'Source File' },
    { key: 'vendor', label: 'Vendor' },
    { key: 'invoice', label: 'Invoice #' },
    { key: 'date', label: 'Date' },
    { key: 'item', label: 'Item' },
    { key: 'qty', label: 'Qty' },
    { key: 'unitPrice', label: 'Unit Price' },
    { key: 'lineTotal', label: 'Line Total' }
  ]
};

export const SIGNATURE_ANCHOR_TERMS = [
  'signature',
  'buyer',
  'seller',
  'initials',
  'initial',
  'date signed',
  'signed by',
  'acknowledged by',
  'authorized signer',
  'tenant',
  'landlord',
  'witness'
];

export const DOCX_PLACEHOLDER_PATTERNS = [
  { id: 'underline', regex: /_{4,}/g, label: 'Blank fill-in line (_____)' },
  { id: 'tbd', regex: /\[\s*TBD\s*\]/gi, label: '[TBD] placeholder' },
  { id: 'insert', regex: /\[\s*INSERT[^\]]*\]/gi, label: '[INSERT ...] placeholder' },
  { id: 'date-placeholder', regex: /\[\s*DATE[^\]]*\]/gi, label: '[DATE] placeholder' },
  { id: 'name-placeholder', regex: /\[\s*(?:NAME|SIGN(?:ATURE)?|INITIALS?|ADDRESS|AMOUNT|PRICE)\s*\]/gi, label: 'Bracketed blank placeholder' },
  { id: 'unfilled-angle', regex: /<\s*(?:TBD|INSERT|DATE|SIGNATURE|NAME)\s*>/gi, label: '<...> placeholder' }
];
