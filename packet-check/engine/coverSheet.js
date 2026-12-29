/**
 * Pure builder for the printable / copyable One-Page Cover Sheet summary.
 * Reviewer name stays strictly in memory (never written to storage).
 */

import { computeInvoiceImpact, formatCurrency } from './invoiceRules.js';
import { countPacketBuckets, computePacketImpact } from './packetRules.js';

export function buildCoverSheetData({
  mode = 'packet',
  datasetTitle = '',
  reviewerName = '',
  timestamp = new Date(),
  packetDocs = [],
  checklistStatus = [],
  invoiceRows = [],
  priceJumpThresholdPct = 15
} = {}) {
  const formattedTime =
    timestamp instanceof Date && !Number.isNaN(timestamp.getTime())
      ? timestamp.toLocaleString('en-US', {
          year: 'numeric',
          month: 'short',
          day: 'numeric',
          hour: 'numeric',
          minute: '2-digit'
        })
      : String(timestamp || '');

  const cleanReviewer = String(reviewerName || '').trim();
  const disclaimer =
    'Pre-flight helper only — flags missing fields, formatting issues, and potential blank signature spots. Not legal, tax, accounting, or brokerage compliance advice. Designed to sit upstream of mandated systems like Dotloop or SkySlope.';

  if (mode === 'invoice') {
    const green = invoiceRows.filter((r) => r.status === 'green');
    const amber = invoiceRows.filter((r) => r.status === 'amber');
    const red = invoiceRows.filter((r) => r.status === 'red');
    const skipped = invoiceRows.filter((r) => r.status === 'skipped');
    const cleanTotal = green.reduce(
      (sum, r) => sum + (typeof r.lineTotal === 'number' && Number.isFinite(r.lineTotal) ? r.lineTotal : 0),
      0
    );
    const impact = computeInvoiceImpact(invoiceRows);

    const statusItems = [
      {
        label: `Ready to Use (${green.length} rows)`,
        status: 'green',
        detail: `Clean Total: ${formatCurrency(cleanTotal)}`
      },
      {
        label: `Needs Your Look (${amber.length} rows)`,
        status: 'amber',
        detail:
          amber.length > 0
            ? amber.map((r) => `Row #${r.rowNum} ${r.vendor || 'Unknown'}: ${r.reason}`).join(' | ')
            : 'None'
      },
      {
        label: `Held Back Safely (${red.length} rows)`,
        status: 'red',
        detail:
          red.length > 0
            ? red.map((r) => `Row #${r.rowNum} ${r.vendor || 'Unknown'}: ${r.reason}`).join(' | ')
            : 'None'
      }
    ];

    if (skipped.length > 0) {
      statusItems.push({
        label: `Skipped (${skipped.length} rows)`,
        status: 'skipped',
        detail: 'Excluded from Clean Final Table'
      });
    }

    return {
      title: datasetTitle || 'Vendor Invoice & Sheet Pre-Flight Summary',
      modeLabel: `Vendor Invoice & Sheet Helper (Price-jump threshold: ${priceJumpThresholdPct}%)`,
      timestamp: formattedTime,
      reviewerName: cleanReviewer,
      totalLabel: 'Rows Checked',
      totalCount: invoiceRows.length,
      counts: {
        green: green.length,
        amber: amber.length,
        red: red.length,
        skipped: skipped.length
      },
      impactLine: impact.headline,
      impactSubline: impact.subline,
      rows: invoiceRows
        .filter((r) => r.status === 'amber' || r.status === 'red')
        .map((r) => ({
          name: `Row #${r.rowNum} — ${r.vendor || '(No Vendor)'} / ${r.invoice || '(No Invoice #)'}`,
          required: 'Yes',
          status: r.status,
          statusLabel: r.status === 'amber' ? 'Needs Look' : 'Held Back',
          detail: r.reason || 'Flagged for review'
        })),
      statusSummary: statusItems,
      disclaimer
    };
  }

  // Packet mode
  const counts = countPacketBuckets(packetDocs);
  const impact = computePacketImpact(packetDocs);
  const uploadedCount = packetDocs.filter((d) => !d.isMissingChecklistDoc).length;

  const rows = checklistStatus.map((item) => {
    const matched = packetDocs.find((d) => d.checklistId === item.id);
    const effective = matched ? matched.status : item.status;
    const statusLabel =
      effective === 'green'
        ? 'Ready'
        : effective === 'amber'
        ? 'Needs Look'
        : effective === 'red'
        ? matched?.isMissingChecklistDoc
          ? 'Missing'
          : 'Held Back'
        : effective === 'skipped'
        ? 'Not Needed'
        : 'Optional';
    return {
      name: item.label,
      required: item.required ? 'Required' : 'Optional',
      status: effective,
      statusLabel,
      detail: matched?.sensitiveBlocked
        ? 'Blocked — sensitive pattern masked'
        : matched?.humanDecision
        ? matched.humanDecision.replace('-', ' ')
        : item.fileName
    };
  });

  // Include extra non-checklist uploaded files
  packetDocs
    .filter((d) => !d.checklistId && !d.isMissingChecklistDoc)
    .forEach((doc) => {
      rows.push({
        name: doc.fileName,
        required: 'Extra',
        status: doc.status,
        statusLabel: doc.sensitiveBlocked
          ? 'Blocked'
          : doc.status === 'green'
          ? 'Ready'
          : doc.status === 'amber'
          ? 'Needs Look'
          : doc.status === 'red'
          ? 'Held Back'
          : 'Skipped',
        detail: doc.sensitiveBlocked ? 'Masked & halted' : doc.summary || ''
      });
    });

  return {
    title: datasetTitle || 'Real Estate Offer Packet Pre-Flight Summary',
    modeLabel: 'Real Estate Packet Check',
    timestamp: formattedTime,
    reviewerName: cleanReviewer,
    totalLabel: 'Files / Checklist Items',
    totalCount: uploadedCount,
    counts: {
      green: counts.green,
      amber: counts.amber,
      red: counts.red,
      skipped: counts.notNeeded
    },
    impactLine: impact.headline,
    impactSubline: impact.subline,
    rows,
    statusSummary: [],
    disclaimer
  };
}

export function buildCoverSheetText(data) {
  const lines = [
    data.title,
    `Mode: ${data.modeLabel}`,
    `Generated: ${data.timestamp}`
  ];
  if (data.reviewerName) {
    lines.push(`Reviewer: ${data.reviewerName}`);
  }
  lines.push(
    '',
    `${data.totalLabel}: ${data.totalCount}`,
    `Counts — Green (Ready): ${data.counts.green} | Amber (Needs Look): ${data.counts.amber} | Red (Held Back): ${data.counts.red}${data.counts.skipped ? ` | Skipped: ${data.counts.skipped}` : ''}`,
    `Summary: ${data.impactLine}`,
    ''
  );

  if (data.rows && data.rows.length > 0) {
    lines.push('Checklist / Flagged Items:');
    data.rows.forEach((r) => {
      lines.push(`- [${r.statusLabel}] ${r.name} (${r.required})${r.detail ? ` — ${r.detail}` : ''}`);
    });
  } else {
    lines.push('All items clear — no unresolved flags or missing documents.');
  }

  lines.push('', `Disclaimer: ${data.disclaimer}`);
  return lines.join('\n');
}
