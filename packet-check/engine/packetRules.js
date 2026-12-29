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
    if (item.keywords.some((kw) => haystack.includes(kw.toLowerCase()))) {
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
      checklistId: matched ? matched.id : null,
      checklistLabel: matched ? matched.shortLabel : doc.detectedDocLabel || 'Uploaded File',
      fileName: doc.fileName,
      fileType: doc.fileType || 'unknown',
      detectedDocType: doc.detectedDocType || (matched ? matched.id : 'general-document'),
      detectedDocLabel: doc.detectedDocLabel || (matched ? matched.label : 'General Document'),
      pageCount: doc.pageCount || 1,
      extractionSource: doc.extractionSource || 'deterministic',
      status,
      initialStatus: status,
      humanDecision: null, // 'verified' | 'needs-signature' | 'held-back' | 'not-needed' | null
      summary: doc.summary || buildDefaultSummary(status, doc.flags || []),
      flags: (doc.flags || []).map((f, fIdx) => ({
        ...f,
        id: f.id || `${docId}-flag-${fIdx + 1}`,
        resolution: f.resolution || null
      })),
      autoFixes: doc.autoFixes || [],
      previewCrops: doc.previewCrops || [],
      rows: doc.rows || [],
      rawSnippet: doc.rawSnippet || '',
      errorMessage: doc.errorMessage || '',
      sensitiveBlocked: Boolean(doc.sensitiveBlocked),
      sensitiveFindings: doc.sensitiveFindings || [],
      needsOcrOffer: Boolean(doc.needsOcrOffer),
      ocrPageBuffers: doc.ocrPageBuffers || [],
      ocrCompleted: Boolean(doc.ocrCompleted)
    };

    normalizedDocs.push(normalized);
  });

  // Add Red cards for missing REQUIRED checklist items
  const missingDocs = [];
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
        summary: `Required checklist document was not found in the uploaded packet.`,
        flags: [
          {
            id: `${missingId}-flag`,
            severity: 'red',
            category: 'missing-doc',
            title: `Missing Required Document: ${item.label}`,
            reason: `We checked the ${documents.length} uploaded file${documents.length === 1 ? '' : 's'} and could not find a match for ${item.label}.`,
            page: 0,
            location: 'Packet Checklist',
            actionHint: item.guidance,
            cropDataUrl: '',
            technicalDetails: `Checklist rule "${item.id}" expected one of these keywords: ${item.keywords.join(', ')}.`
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

  const allItems = [...normalizedDocs, ...missingDocs];

  const checklistStatus = checklist.items.map((item) => {
    const matchedDoc = allItems.find((d) => d.checklistId === item.id);
    return {
      id: item.id,
      label: item.label,
      shortLabel: item.shortLabel,
      required: item.required,
      present: matchedDoc ? !matchedDoc.isMissingChecklistDoc : false,
      status: matchedDoc ? matchedDoc.status : item.required ? 'red' : 'optional',
      fileName: matchedDoc && !matchedDoc.isMissingChecklistDoc ? matchedDoc.fileName : 'Not uploaded'
    };
  });

  return {
    documents: allItems,
    logs,
    checklistStatus,
    counts: countPacketBuckets(allItems)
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
