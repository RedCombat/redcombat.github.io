/**
 * Packet checklist matching, missing-document detection, and Review Queue bucketing.
 * Works identically on built-in fictional samples, real browser-parsed PDFs/DOCX/images,
 * and future Phase 2 local Python/Ollama Vision results (same DocumentCheckResult shape).
 */

import { TEXAS_PACKET_CHECKLIST } from '../config/checklists.js';
import { createLogEntry } from './auditLog.js';

/**
 * Normalizes a file or parsed document against the configured checklist.
 */
export function matchChecklistItem(doc, checklist = TEXAS_PACKET_CHECKLIST) {
  if (doc.detectedDocType) {
    const direct = checklist.items.find((i) => i.id === doc.detectedDocType);
    if (direct) return direct;
  }

  const haystack = `${doc.fileName || ''} ${doc.detectedDocLabel || ''} ${doc.rawSnippet || ''}`.toLowerCase();
  for (const item of checklist.items) {
    const kws = Array.isArray(item.keywords) ? item.keywords : [];
    if (kws.some((kw) => haystack.includes(String(kw).toLowerCase()))) {
      return item;
    }
  }
  return null;
}

/**
 * Combines uploaded DocumentCheckResult objects with checklist missing-doc detection.
 * Produces review items sorted into Amber, Red, and Green buckets.
 */
export function evaluatePacket(documents, checklist = TEXAS_PACKET_CHECKLIST) {
  const matchedItemIds = new Set();
  const normalizedDocs = [];
  const logs = [];

  documents.forEach((doc, idx) => {
    const matched = matchChecklistItem(doc, checklist);
    if (matched) matchedItemIds.add(matched.id);

    const status = doc.status || (doc.flags && doc.flags.length > 0 ? deriveStatusFromFlags(doc.flags) : 'green');
    const docId = doc.id || `doc-${idx + 1}-${Date.now().toString(36).slice(-3)}`;

    (doc.autoFixes || []).forEach((fix) => {
      logs.push(
        createLogEntry({
          itemRef: doc.fileName,
          who: 'Auto-Clean',
          field: fix.field,
          before: fix.before,
          after: fix.after,
          note: fix.note || 'Checked automatically'
        })
      );
    });

    const normalized = {
      id: docId,
      isMissingChecklistDoc: false,
      checklistId: matched && !doc.sensitiveBlocked && !doc.fileError ? matched.id : null,
      checklistLabel: matched ? matched.shortLabel : doc.detectedDocLabel || 'Uploaded File',
      fileName: doc.fileName,
      fileType: doc.fileType || 'unknown',
      detectedDocType: doc.detectedDocType || (matched ? matched.id : 'general-document'),
      detectedDocLabel: doc.detectedDocLabel || (matched ? matched.label : 'General Document'),
      pageCount: doc.pageCount || 1,
      extractionSource: doc.extractionSource || 'deterministic',
      status,
      initialStatus: doc.initialStatus || status,
      humanDecision: doc.humanDecision || null, // 'verified' | 'needs-signature' | 'request-doc' | 'held-back' | 'not-needed' | null
      summary: doc.summary || buildDefaultSummary(status, doc.flags || []),
      flags: (doc.flags || []).map((f, fIdx) => ({
        ...f,
        id: f.id || `${docId}-flag-${fIdx + 1}`,
        resolution: f.resolution || null
      })),
      autoFixes: doc.autoFixes || [],
      previewCrops: doc.previewCrops || [],
      rows: doc.rows || [],
      rawMatrix: doc.rawMatrix || null,
      rawHeaders: doc.rawHeaders || [],
      looksLikeInvoices: doc.looksLikeInvoices,
      rawSnippet: doc.rawSnippet || '',
      errorMessage: doc.errorMessage || '',
      fileError: Boolean(doc.fileError),
      sensitiveBlocked: Boolean(doc.sensitiveBlocked),
      hardBlocked: Boolean(doc.hardBlocked),
      softOverrideAllowed: Boolean(doc.softOverrideAllowed),
      sensitiveFindings: doc.sensitiveFindings || [],
      maskedShapes: doc.maskedShapes || [],
      originalFileRef: doc.originalFileRef || null,
      needsOcrOffer: Boolean(doc.needsOcrOffer),
      ocrPageBuffers: doc.ocrPageBuffers || [],
      ocrCompleted: Boolean(doc.ocrCompleted)
    };

    if (normalized.sensitiveBlocked || normalized.fileError) {
      normalized.checklistId = null;
    } else if (matched) {
      matchedItemIds.add(matched.id);
    }

    normalizedDocs.push(normalized);
  });

  const usableDocs = normalizedDocs.filter((d) => !d.sensitiveBlocked && !d.fileError);
  const blockedCount = normalizedDocs.filter((d) => d.sensitiveBlocked).length;
  const errorCount = normalizedDocs.filter((d) => d.fileError && !d.sensitiveBlocked).length;

  // Add Red cards for missing REQUIRED checklist items ONLY when at least 1 usable file was checked
  const missingDocs = [];
  if (usableDocs.length > 0) {
    checklist.items.forEach((item) => {
      if (item.required && !matchedItemIds.has(item.id)) {
        const missingId = `missing-${item.id}`;
        const missingDoc = {
          id: missingId,
          isMissingChecklistDoc: true,
          checklistId: item.id,
          checklistLabel: item.shortLabel,
          fileName: `${item.shortLabel} (Not Uploaded)`,
          fileType: 'missing',
          detectedDocType: item.id,
          detectedDocLabel: item.label,
          pageCount: 0,
          extractionSource: 'deterministic',
          status: 'red',
          initialStatus: 'red',
          humanDecision: null,
          summary: 'Not found in your uploaded files yet.',
          flags: [
            {
              id: `${missingId}-flag`,
              severity: 'red',
              category: 'missing-doc',
              title: 'Not uploaded yet',
              reason: 'Not found in your uploaded files yet.',
              page: 0,
              location: 'Packet Checklist',
              actionHint: 'Upload or request a copy of this document.',
              cropDataUrl: '',
              technicalDetails: `Checklist rule "${item.id}" checked ${usableDocs.length} usable file(s) for keywords: ${(Array.isArray(item.keywords) ? item.keywords : []).join(', ')}.`
            }
          ],
          autoFixes: [],
          previewCrops: [],
          rows: [],
          rawSnippet: ''
        };
        missingDocs.push(missingDoc);
        logs.push(
          createLogEntry({
            itemRef: item.shortLabel,
            who: 'Auto-Check',
            field: 'Checklist',
            before: 'Expected',
            after: 'Missing',
            note: 'Required document not found in uploaded files'
          })
        );
      }
    });
  }

  const allItems = [...normalizedDocs, ...missingDocs];

  const checklistStatus = checklist.items.map((item) => {
    const matchedDoc = allItems.find((d) => d.checklistId === item.id);
    return {
      id: item.id,
      label: item.label,
      shortLabel: item.shortLabel,
      required: item.required,
      present: matchedDoc ? !matchedDoc.isMissingChecklistDoc : false,
      status:
        usableDocs.length === 0
          ? 'unchecked'
          : matchedDoc
          ? matchedDoc.status
          : item.required
          ? 'red'
          : 'optional',
      fileName: matchedDoc && !matchedDoc.isMissingChecklistDoc ? matchedDoc.fileName : 'Not uploaded'
    };
  });

  return {
    documents: allItems,
    logs,
    checklistStatus,
    counts: countPacketBuckets(allItems),
    fileStats: {
      usableCount: usableDocs.length,
      blockedCount,
      errorCount
    }
  };
}

export function deriveStatusFromFlags(flags = []) {
  if (flags.some((f) => f.severity === 'red')) return 'red';
  if (flags.some((f) => f.severity === 'amber')) return 'amber';
  return 'green';
}

export function countPacketBuckets(documents) {
  const amber = documents.filter((d) => d.status === 'amber').length;
  const red = documents.filter((d) => d.status === 'red').length;
  const green = documents.filter((d) => d.status === 'green').length;
  const notNeeded = documents.filter((d) => d.status === 'skipped').length;
  return { amber, red, green, notNeeded, total: documents.length };
}

function buildDefaultSummary(status, flags) {
  if (status === 'green') return 'Looks complete — ready for your final glance.';
  if (!flags.length) return status === 'red' ? 'Held back for review.' : 'Please verify visually.';
  return flags[0].title;
}

/**
 * Generates plain-English guidance explaining whether the packet is ready.
 */
export function getPacketReadinessLine(documents) {
  const { amber, red, green, notNeeded, total } = countPacketBuckets(documents);
  const remaining = amber + red;
  if (remaining === 0) {
    return {
      allClear: true,
      pct: 100,
      text: `All clear! All ${green + notNeeded} checklist item${green + notNeeded === 1 ? '' : 's'} have been reviewed by a human.`
    };
  }
  const resolved = green + notNeeded;
  const pct = total > 0 ? Math.round((resolved / total) * 100) : 0;
  return {
    allClear: false,
    pct,
    text: `${remaining} item${remaining === 1 ? '' : 's'} still need${remaining === 1 ? 's' : ''} a human look (${amber} Amber, ${red} Red).`
  };
}

/**
 * Computes the live "Time Saved Estimate" impact summary for Packet mode.
 * Uses a transparent ~4 min per unresolved flagged/missing item estimate.
 */
export function computePacketImpact(documents = [], minutesPerItem = 4) {
  const unresolved = documents.filter(
    (d) => (d.status === 'amber' || d.status === 'red') && !d.sensitiveBlocked && !d.fileError
  );
  const missingCount = unresolved.filter((d) => d.isMissingChecklistDoc).length;
  const flaggedCount = unresolved.length - missingCount;
  const totalItems = unresolved.length;
  const estimatedMinutes = totalItems * minutesPerItem;

  const breakdown = [];
  if (missingCount > 0) {
    breakdown.push(`${missingCount} missing doc${missingCount === 1 ? '' : 's'}`);
  }
  if (flaggedCount > 0) {
    breakdown.push(`${flaggedCount} flagged spot${flaggedCount === 1 ? '' : 's'}`);
  }

  return {
    totalItems,
    missingCount,
    flaggedCount,
    minutesPerItem,
    estimatedMinutes,
    allClear: totalItems === 0,
    headline:
      totalItems === 0
        ? 'All clear — packet items reviewed and ready for final brokerage check.'
        : `${totalItems} missing or flagged item${totalItems === 1 ? '' : 's'} caught before brokerage submission (~${estimatedMinutes} min saved)`,
    subline:
      totalItems === 0
        ? 'No unresolved Amber or Red items remain in the active queue.'
        : `${breakdown.join(' • ')} • Estimate: ~${minutesPerItem} min saved per caught item (avoids back-and-forth emails).`
  };
}
