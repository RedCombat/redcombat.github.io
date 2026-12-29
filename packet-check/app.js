/**
 * Main orchestrator for PacketCheck & Sheet Helper (Phase 1 — 100% browser-side).
 * Connects state store, mode switcher, multi-file router, Review Queue,
 * dynamic Missing-Items Email draft, and optional lazy exports/OCR.
 */

import { TEXAS_PACKET_CHECKLIST } from './config/checklists.js';
import { SAMPLE_INVOICE_META, SAMPLE_RAW_INVOICES } from './data/sampleInvoices.js';
import { SAMPLE_PACKET_META, buildSamplePacketDocuments } from './data/samplePacket.js';
import { appendLog, createLogEntry } from './engine/auditLog.js';
import { buildMissingItemsEmail } from './engine/emailDraft.js';
import {
  formatCurrency,
  processInvoiceRows,
  validateEditedInvoiceRow
} from './engine/invoiceRules.js';
import {
  countPacketBuckets,
  evaluatePacket,
  getPacketReadinessLine
} from './engine/packetRules.js';
import {
  buildCleanCSV,
  buildCleanTSV,
  copyTextToClipboard,
  exportStyledInvoiceWorkbook,
  triggerDownload
} from './exporters/exportTables.js';
import { routeFiles } from './parsers/fileRouter.js';
import { runOptionalBrowserOcr } from './parsers/ocrOptional.js';
import { buildSensitiveBlockedResult } from './engine/sensitiveGuard.js';
import { buildInvoiceRowCard, buildPacketDocCard, clear, el } from './ui/components.js';

const state = {
  landingMode: 'packet', // 'packet' | 'invoice'
  activeMode: 'packet', // 'packet' | 'invoice'
  datasetTitle: '',
  datasetSub: '',
  // Strictly in-memory clickwrap confirmation (zero cookies / localStorage / sessionStorage)
  hasAcceptedGate: false,
  pendingGateFiles: null,
  pendingGateAppend: false,
  pendingGateOpenPicker: false,
  // Packet state
  packetDocs: [],
  packetLogs: [],
  checklistStatus: [],
  emailCustomEdited: false,
  emailMeta: {
    recipientName: 'Jordan & Taylor',
    propertyLabel: '412 Cedar Ridge Ln',
    senderName: 'Your Transaction Coordinator'
  },
  // Invoice state
  invoiceRows: [],
  invoiceLogs: [],
  editingRowId: null
};

const dom = {
  brandHomeBtn: document.getElementById('brandHomeBtn'),
  heroView: document.getElementById('heroView'),
  loadingView: document.getElementById('loadingView'),
  loadingText: document.getElementById('loadingText'),
  workspaceView: document.getElementById('workspaceView'),
  modePacketBtn: document.getElementById('modePacketBtn'),
  modeInvoiceBtn: document.getElementById('modeInvoiceBtn'),
  heroHeadline: document.getElementById('heroHeadline'),
  heroSubtitle: document.getElementById('heroSubtitle'),
  primarySampleBtn: document.getElementById('primarySampleBtn'),
  useOwnFilesBtn: document.getElementById('useOwnFilesBtn'),
  secondarySampleBtn: document.getElementById('secondarySampleBtn'),
  dropzone: document.getElementById('dropzone'),
  workspaceDropStrip: document.getElementById('workspaceDropStrip'),
  addFilesBtn: document.getElementById('addFilesBtn'),
  fileInput: document.getElementById('fileInput'),
  uploadNotice: document.getElementById('uploadNotice'),
  workspaceNotice: document.getElementById('workspaceNotice'),
  workspaceModeTag: document.getElementById('workspaceModeTag'),
  datasetTitle: document.getElementById('datasetTitle'),
  datasetSub: document.getElementById('datasetSub'),
  copyEmailTopBtn: document.getElementById('copyEmailTopBtn'),
  copyCleanBtn: document.getElementById('copyCleanBtn'),
  downloadCsvBtn: document.getElementById('downloadCsvBtn'),
  downloadXlsxBtn: document.getElementById('downloadXlsxBtn'),
  switchModeInWorkspaceBtn: document.getElementById('switchModeInWorkspaceBtn'),
  startOverBtn: document.getElementById('startOverBtn'),
  cardAmber: document.getElementById('cardAmber'),
  cardRed: document.getElementById('cardRed'),
  cardGreen: document.getElementById('cardGreen'),
  cardFourth: document.getElementById('cardFourth'),
  countAmber: document.getElementById('countAmber'),
  countRed: document.getElementById('countRed'),
  countGreen: document.getElementById('countGreen'),
  labelFourth: document.getElementById('labelFourth'),
  valueFourth: document.getElementById('valueFourth'),
  hintFourth: document.getElementById('hintFourth'),
  progressCard: document.getElementById('progressCard'),
  progressText: document.getElementById('progressText'),
  progressPct: document.getElementById('progressPct'),
  progressFill: document.getElementById('progressFill'),
  tabBtnQueue: document.getElementById('tabBtnQueue'),
  tabBtnClean: document.getElementById('tabBtnClean'),
  tabBtnThird: document.getElementById('tabBtnThird'),
  tabBtnOriginal: document.getElementById('tabBtnOriginal'),
  bucketAmber: document.getElementById('bucketAmber'),
  bucketRed: document.getElementById('bucketRed'),
  bucketGreen: document.getElementById('bucketGreen'),
  bucketSkipped: document.getElementById('bucketSkipped'),
  bucketCountAmber: document.getElementById('bucketCountAmber'),
  bucketCountRed: document.getElementById('bucketCountRed'),
  bucketCountGreen: document.getElementById('bucketCountGreen'),
  bucketCountSkipped: document.getElementById('bucketCountSkipped'),
  bucketDescAmber: document.getElementById('bucketDescAmber'),
  bucketDescRed: document.getElementById('bucketDescRed'),
  bucketDescGreen: document.getElementById('bucketDescGreen'),
  listAmber: document.getElementById('listAmber'),
  listRed: document.getElementById('listRed'),
  listGreen: document.getElementById('listGreen'),
  listSkipped: document.getElementById('listSkipped'),
  packetSummaryView: document.getElementById('packetSummaryView'),
  packetSummaryBody: document.getElementById('packetSummaryBody'),
  invoiceCleanTableView: document.getElementById('invoiceCleanTableView'),
  cleanTableBody: document.getElementById('cleanTableBody'),
  cleanTableFoot: document.getElementById('cleanTableFoot'),
  copyCleanTabBtn: document.getElementById('copyCleanTabBtn'),
  downloadCsvTabBtn: document.getElementById('downloadCsvTabBtn'),
  downloadXlsxTabBtn: document.getElementById('downloadXlsxTabBtn'),
  emailDraftView: document.getElementById('emailDraftView'),
  emailRecipientInput: document.getElementById('emailRecipientInput'),
  emailPropertyInput: document.getElementById('emailPropertyInput'),
  emailSenderInput: document.getElementById('emailSenderInput'),
  emailSubjectInput: document.getElementById('emailSubjectInput'),
  emailBodyTextarea: document.getElementById('emailBodyTextarea'),
  copyEmailTabBtn: document.getElementById('copyEmailTabBtn'),
  resetEmailDraftBtn: document.getElementById('resetEmailDraftBtn'),
  invoiceLogView: document.getElementById('invoiceLogView'),
  invoiceLogBody: document.getElementById('invoiceLogBody'),
  originalInvoiceView: document.getElementById('originalInvoiceView'),
  originalTableBody: document.getElementById('originalTableBody'),
  originalPacketView: document.getElementById('originalPacketView'),
  originalPacketBody: document.getElementById('originalPacketBody'),
  packetAuditLogCard: document.getElementById('packetAuditLogCard'),
  packetLogBody: document.getElementById('packetLogBody'),
  lightboxModal: document.getElementById('lightboxModal'),
  lightboxTitle: document.getElementById('lightboxTitle'),
  lightboxImg: document.getElementById('lightboxImg'),
  lightboxCloseBtn: document.getElementById('lightboxCloseBtn'),
  footerTermsBtn: document.getElementById('footerTermsBtn'),
  footerPrivacyBtn: document.getElementById('footerPrivacyBtn'),
  clickwrapGateModal: document.getElementById('clickwrapGateModal'),
  clickwrapCloseBtn: document.getElementById('clickwrapCloseBtn'),
  gateCheckNoPii: document.getElementById('gateCheckNoPii'),
  gateCheckTerms: document.getElementById('gateCheckTerms'),
  gateViewTermsBtn: document.getElementById('gateViewTermsBtn'),
  gateViewPrivacyBtn: document.getElementById('gateViewPrivacyBtn'),
  gateAcceptBtn: document.getElementById('gateAcceptBtn'),
  gateCancelBtn: document.getElementById('gateCancelBtn'),
  termsModal: document.getElementById('termsModal'),
  termsCloseBtn: document.getElementById('termsCloseBtn'),
  privacyModal: document.getElementById('privacyModal'),
  privacyCloseBtn: document.getElementById('privacyCloseBtn'),
  toast: document.getElementById('toast')
};

function showToast(msg) {
  dom.toast.textContent = msg;
  dom.toast.classList.add('show');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => dom.toast.classList.remove('show'), 3000);
}

function showNotice(targetEl, msg, isError = false) {
  if (!msg) {
    targetEl.textContent = '';
    targetEl.classList.remove('show', 'error');
    return;
  }
  targetEl.textContent = msg;
  targetEl.classList.toggle('error', isError);
  targetEl.classList.add('show');
}

function setLandingMode(mode) {
  state.landingMode = mode;
  const isPacket = mode === 'packet';
  dom.modePacketBtn.classList.toggle('active', isPacket);
  dom.modePacketBtn.setAttribute('aria-selected', String(isPacket));
  dom.modeInvoiceBtn.classList.toggle('active', !isPacket);
  dom.modeInvoiceBtn.setAttribute('aria-selected', String(!isPacket));

  if (isPacket) {
    dom.heroHeadline.textContent = 'Catch missing signatures & docs in 2 minutes—not 2 hours.';
    dom.heroSubtitle.textContent =
      'No logins, no downloads, and no blind AI guesswork. We spot blank signature areas, missing checklist pages, and unfinished blanks—then put every surprise right in front of you to decide.';
    dom.primarySampleBtn.textContent = 'Try It With Sample Real Estate Packet (1 Click)';
    dom.secondarySampleBtn.textContent = 'Or try Vendor Invoice & Sheet Helper (12-row sample)';
  } else {
    dom.heroHeadline.textContent = 'Turn messy vendor spreadsheets into clean, checked numbers.';
    dom.heroSubtitle.textContent =
      'Clean spacing, dates (YYYY-MM-DD), and currency automatically while flagging duplicate invoices, >15% price jumps, math mismatches, and unreadable totals like "TBD".';
    dom.primarySampleBtn.textContent = 'Try Sample Vendor Invoices (1 Click)';
    dom.secondarySampleBtn.textContent = 'Or try Real Estate Pre-Flight Packet Check (4-doc sample)';
  }
}

function switchTab(tabKey) {
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.getAttribute('data-tab') === tabKey);
  });
  document.querySelectorAll('.tab-panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === `tab-${tabKey}`);
  });
}

function jumpToBucket(bucketId) {
  switchTab('queue');
  const node = document.getElementById(bucketId);
  if (node) {
    node.classList.remove('collapsed');
    node.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

function resetBucketCollapseDefaults() {
  dom.bucketAmber.classList.remove('collapsed');
  dom.bucketRed.classList.remove('collapsed');
  dom.bucketGreen.classList.add('collapsed');
  dom.bucketSkipped.classList.add('collapsed');
}

function runWithBriefLoader(message, workFn) {
  dom.heroView.style.display = 'none';
  dom.workspaceView.classList.remove('show');
  showNotice(dom.uploadNotice, '');
  showNotice(dom.workspaceNotice, '');
  dom.loadingText.textContent = message;
  dom.loadingView.classList.add('show');

  setTimeout(() => {
    workFn();
    dom.loadingView.classList.remove('show');
    dom.workspaceView.classList.add('show');
    resetBucketCollapseDefaults();
    switchTab('queue');
    renderWorkspace();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, 360);
}

/* ---------------------------------------------------------------
   Sample Launchers
--------------------------------------------------------------- */
function loadSamplePacket() {
  runWithBriefLoader('Checking 4-document residential offer packet...', () => {
    const sampleDocs = buildSamplePacketDocuments();
    const evaluated = evaluatePacket(sampleDocs, TEXAS_PACKET_CHECKLIST);
    state.activeMode = 'packet';
    state.datasetTitle = SAMPLE_PACKET_META.title;
    state.datasetSub = SAMPLE_PACKET_META.subtitle;
    state.packetDocs = evaluated.documents;
    state.packetLogs = evaluated.logs;
    state.checklistStatus = evaluated.checklistStatus;
    state.emailCustomEdited = false;
    state.emailMeta = {
      recipientName: 'Jordan & Taylor',
      propertyLabel: '412 Cedar Ridge Ln',
      senderName: 'Your Transaction Coordinator'
    };
    syncEmailInputsFromState();
  });
}

function loadSampleInvoices(customRows = null, customTitle = null, customSub = null) {
  const rawRows = customRows || SAMPLE_RAW_INVOICES;
  runWithBriefLoader(`Checking ${rawRows.length} invoice rows...`, () => {
    const processed = processInvoiceRows(rawRows);
    state.activeMode = 'invoice';
    state.datasetTitle = customTitle || SAMPLE_INVOICE_META.title;
    state.datasetSub =
      customSub || `${rawRows.length} rows checked • Auto-fixes logged • Nothing changed without your say-so`;
    state.invoiceRows = processed.rows;
    state.invoiceLogs = processed.logs;
    state.editingRowId = null;
  });
}

/* ---------------------------------------------------------------
   Real Multi-File Drop & Upload Handler
--------------------------------------------------------------- */
async function handleFiles(fileList, appendToWorkspace = false) {
  const files = Array.from(fileList || []);
  if (files.length === 0) return;

  const targetNotice = appendToWorkspace ? dom.workspaceNotice : dom.uploadNotice;
  showNotice(targetNotice, '');

  dom.heroView.style.display = 'none';
  dom.workspaceView.classList.remove('show');
  dom.loadingText.textContent = `Inspecting ${files.length} file${files.length === 1 ? '' : 's'} locally...`;
  dom.loadingView.classList.add('show');

  try {
    const { results, notices, extractedInvoiceRows } = await routeFiles(files);
    const hasOnlySpreadsheets =
      results.length > 0 &&
      results.every((r) => ['csv', 'xlsx', 'xls', 'ods'].includes(r.fileType));

    const shouldOpenInvoiceMode =
      (appendToWorkspace && state.activeMode === 'invoice' && extractedInvoiceRows.length > 0) ||
      (!appendToWorkspace && (state.landingMode === 'invoice' || hasOnlySpreadsheets) && extractedInvoiceRows.length > 0);

    if (shouldOpenInvoiceMode) {
      const existingRaw = appendToWorkspace && state.activeMode === 'invoice'
        ? state.invoiceRows.map((r) => ({ ...r.original }))
        : [];
      const combined = [...existingRaw, ...extractedInvoiceRows];
      const processed = processInvoiceRows(combined);
      state.activeMode = 'invoice';
      state.datasetTitle = appendToWorkspace
        ? `${files.length} more file${files.length === 1 ? '' : 's'} added (${combined.length} rows total)`
        : `${files.map((f) => f.name).join(', ')}`;
      state.datasetSub = `${combined.length} rows checked • Processed 100% inside your browser`;
      state.invoiceRows = processed.rows;
      state.invoiceLogs = processed.logs;
      state.editingRowId = null;
    } else {
      const baseDocs =
        appendToWorkspace && state.activeMode === 'packet'
          ? state.packetDocs.filter((d) => !d.isMissingChecklistDoc)
          : [];
      const evaluated = evaluatePacket([...baseDocs, ...results], TEXAS_PACKET_CHECKLIST);
      state.activeMode = 'packet';
      state.datasetTitle = `Uploaded Packet (${baseDocs.length + results.length} file${baseDocs.length + results.length === 1 ? '' : 's'})`;
      state.datasetSub = 'Checked locally for missing checklist docs, blank signatures, and placeholders';
      state.packetDocs = evaluated.documents;
      state.packetLogs = evaluated.logs;
      state.checklistStatus = evaluated.checklistStatus;
      state.emailCustomEdited = false;
      state.emailMeta.propertyLabel = 'your uploaded packet';
      syncEmailInputsFromState();
    }

    dom.loadingView.classList.remove('show');
    dom.workspaceView.classList.add('show');
    if (!appendToWorkspace) resetBucketCollapseDefaults();
    switchTab('queue');
    renderWorkspace();

    if (notices.length > 0) {
      showNotice(dom.workspaceNotice, notices.join(' '));
    }
    showToast(`Checked ${files.length} file${files.length === 1 ? '' : 's'} privately in your browser.`);
  } catch (err) {
    dom.loadingView.classList.remove('show');
    if (appendToWorkspace) {
      dom.workspaceView.classList.add('show');
      showNotice(dom.workspaceNotice, `Could not finish reading those files: ${err.message}`, true);
    } else {
      dom.heroView.style.display = 'block';
      showNotice(dom.uploadNotice, `Could not finish reading those files: ${err.message}`, true);
    }
  } finally {
    dom.fileInput.value = '';
  }
}

/* ---------------------------------------------------------------
   Rendering
--------------------------------------------------------------- */
function renderWorkspace() {
  const isPacket = state.activeMode === 'packet';

  dom.datasetTitle.textContent = state.datasetTitle;
  dom.datasetSub.textContent = state.datasetSub;
  dom.workspaceModeTag.textContent = isPacket
    ? 'Real Estate Packet Check'
    : 'Vendor Invoice & Sheet Helper';

  // Header action buttons visibility
  dom.copyEmailTopBtn.style.display = isPacket ? 'inline-flex' : 'none';
  dom.copyCleanBtn.style.display = isPacket ? 'none' : 'inline-flex';
  dom.downloadCsvBtn.style.display = isPacket ? 'none' : 'inline-flex';
  dom.downloadXlsxBtn.style.display = isPacket ? 'none' : 'inline-flex';
  dom.switchModeInWorkspaceBtn.textContent = isPacket ? 'Try Invoice Sample' : 'Try Packet Sample';

  // Tab labels
  dom.tabBtnClean.textContent = isPacket ? '2. Clean Summary' : '2. Clean Final Table';
  dom.tabBtnThird.textContent = isPacket ? '3. Missing-Items Email' : '3. Change Log';
  dom.tabBtnOriginal.textContent = '4. Original Input & Log';

  // Toggle tab bodies
  dom.packetSummaryView.style.display = isPacket ? 'block' : 'none';
  dom.invoiceCleanTableView.style.display = isPacket ? 'none' : 'block';
  dom.emailDraftView.style.display = isPacket ? 'block' : 'none';
  dom.invoiceLogView.style.display = isPacket ? 'none' : 'block';
  dom.originalPacketView.style.display = isPacket ? 'block' : 'none';
  dom.packetAuditLogCard.style.display = isPacket ? 'block' : 'none';
  dom.originalInvoiceView.style.display = isPacket ? 'none' : 'block';

  if (isPacket) {
    renderPacketWorkspace();
  } else {
    renderInvoiceWorkspace();
  }
}

function renderPacketWorkspace() {
  const counts = countPacketBuckets(state.packetDocs);
  const readiness = getPacketReadinessLine(state.packetDocs);
  const presentReq = state.checklistStatus.filter((c) => c.required && c.present).length;
  const totalReq = state.checklistStatus.filter((c) => c.required).length;

  dom.countAmber.textContent = counts.amber;
  dom.countRed.textContent = counts.red;
  dom.countGreen.textContent = counts.green;
  dom.labelFourth.textContent = 'Required Docs Present';
  dom.valueFourth.textContent = `${presentReq} / ${totalReq}`;
  dom.hintFourth.textContent = 'Open Clean Summary';

  dom.bucketCountAmber.textContent = counts.amber;
  dom.bucketCountRed.textContent = counts.red;
  dom.bucketCountGreen.textContent = counts.green;
  dom.bucketCountSkipped.textContent = counts.notNeeded;
  dom.bucketDescAmber.textContent = 'Blank-looking initials, flattened PDF spots, or scans needing your eye';
  dom.bucketDescRed.textContent = 'Missing required checklist docs or unsigned signature boxes';
  dom.bucketDescGreen.textContent = 'Verified items and clean formatting checks (click to expand)';

  updateProgressBar(readiness.pct, readiness.text, readiness.allClear);

  const handlers = {
    onZoomCrop: (dataUrl, label) => openLightbox(dataUrl, label),
    onSetDocDecision: (doc, newStatus, decision, note) => {
      const prev = doc.status;
      doc.status = newStatus;
      doc.humanDecision = decision;
      state.packetLogs = appendLog(state.packetLogs, {
        itemRef: doc.isMissingChecklistDoc ? doc.checklistLabel : doc.fileName,
        who: 'Human Review',
        field: 'Decision',
        before: prev.toUpperCase(),
        after: newStatus === 'green' ? 'VERIFIED' : decision ? decision.replace('-', ' ').toUpperCase() : newStatus.toUpperCase(),
        note
      });
      state.emailCustomEdited = false;
      renderWorkspace();
      showToast(`${doc.checklistLabel} updated — email draft refreshed.`);
    },
    onRunOcr: async (doc) => {
      try {
        showNotice(dom.workspaceNotice, `Starting optional browser OCR for "${doc.fileName}"...`);
        const imgUrls = doc.ocrPageBuffers.map((b) => b.dataUrl);
        const ocrResult = await runOptionalBrowserOcr(imgUrls, doc.fileName, (msg) => {
          showNotice(dom.workspaceNotice, msg);
        });
        if (ocrResult.sensitiveBlocked) {
          const blocked = buildSensitiveBlockedResult(doc.fileName, doc.fileType, ocrResult.sensitiveScan);
          Object.assign(doc, blocked, { id: doc.id, checklistId: doc.checklistId, checklistLabel: doc.checklistLabel });
          state.packetLogs = appendLog(state.packetLogs, {
            itemRef: doc.fileName,
            who: 'Safety Guard',
            field: 'OCR Output',
            before: 'Scanned',
            after: 'Masked & Halted',
            note: 'Possible sensitive ID or card number detected (raw text discarded)'
          });
          showNotice(dom.workspaceNotice, `Safety check halted OCR display for "${doc.fileName}". Raw text was cleared — please redact and remove the file.`, true);
          renderWorkspace();
          return;
        }
        doc.ocrCompleted = true;
        doc.extractionSource = 'ocr';
        doc.rawSnippet = ocrResult.text.slice(0, 800) || '(No text recognized)';
        if (ocrResult.flags.length > 0) {
          doc.flags = [...doc.flags, ...ocrResult.flags];
        }
        state.packetLogs = appendLog(state.packetLogs, {
          itemRef: doc.fileName,
          who: 'Browser OCR',
          field: 'Text Scan',
          before: 'Image only',
          after: `${ocrResult.text.length} chars read`,
          note: 'Opt-in Tesseract.js 7.0.0 scan completed locally'
        });
        showNotice(dom.workspaceNotice, `OCR finished locally for "${doc.fileName}" (${ocrResult.text.length} characters read). Review the results below.`);
        renderWorkspace();
      } catch (err) {
        showNotice(dom.workspaceNotice, `Browser OCR could not run: ${err.message}`, true);
      }
    },
    onRemoveDoc: (doc) => {
      state.packetDocs = state.packetDocs.filter((d) => d.id !== doc.id);
      state.packetLogs = appendLog(state.packetLogs, {
        itemRef: doc.fileName,
        who: 'Human Review',
        field: 'File Removed',
        before: 'Flagged',
        after: 'Cleared from memory',
        note: 'Removed by user from active browser tab'
      });
      renderWorkspace();
      showToast(`Removed "${doc.fileName}" from this browser tab.`);
    },
    onSwitchToInvoicesWithRows: (rows, fileName) => {
      loadSampleInvoices(rows, `${fileName} (Invoice Review)`, `${rows.length} rows moved from Packet Check`);
    }
  };

  renderPacketBucket(dom.listAmber, state.packetDocs.filter((d) => d.status === 'amber'), 'amber', 'No Amber items left to check!', handlers);
  renderPacketBucket(dom.listRed, state.packetDocs.filter((d) => d.status === 'red'), 'red', 'No Red items held back!', handlers);
  renderPacketBucket(dom.listGreen, state.packetDocs.filter((d) => d.status === 'green'), 'green', 'No items marked Verified / Ready yet.', handlers);

  const skipped = state.packetDocs.filter((d) => d.status === 'skipped');
  if (skipped.length > 0) {
    dom.bucketSkipped.style.display = 'block';
    renderPacketBucket(dom.listSkipped, skipped, 'skipped', '', handlers);
  } else {
    dom.bucketSkipped.style.display = 'none';
  }

  // Tab 2: Clean Summary Table
  clear(dom.packetSummaryBody);
  state.checklistStatus.forEach((item) => {
    const matched = state.packetDocs.find((d) => d.checklistId === item.id);
    const effectiveStatus = matched ? matched.status : item.status;
    const pillClass = effectiveStatus === 'green' ? 'green' : effectiveStatus === 'amber' ? 'amber' : effectiveStatus === 'red' ? 'red' : '';
    const pillText = effectiveStatus === 'green' ? 'Ready' : effectiveStatus === 'amber' ? 'Needs Look' : effectiveStatus === 'red' ? 'Held Back / Missing' : effectiveStatus === 'skipped' ? 'Not Needed' : 'Optional';

    dom.packetSummaryBody.appendChild(
      el('tr', null, [
        el('td', null, item.label),
        el('td', null, item.required ? 'Yes' : 'Optional'),
        el('td', { className: 'source-tag' }, item.fileName),
        el('td', null, el('span', { className: `badge ${pillClass}` }, pillText)),
        el('td', null, matched?.sensitiveBlocked ? 'Masked — remove & redact' : matched?.humanDecision ? matched.humanDecision.replace('-', ' ') : matched?.summary || '—')
      ])
    );
  });

  // Any extra uploaded files not on checklist
  state.packetDocs
    .filter((d) => !d.checklistId && !d.isMissingChecklistDoc)
    .forEach((doc) => {
      dom.packetSummaryBody.appendChild(
        el('tr', null, [
          el('td', null, doc.detectedDocLabel || 'Additional Document'),
          el('td', null, 'Extra'),
          el('td', { className: 'source-tag' }, doc.fileName),
          el('td', null, el('span', { className: `badge ${doc.status === 'skipped' ? '' : doc.status}` }, doc.sensitiveBlocked ? 'Blocked (Masked)' : doc.status === 'green' ? 'Ready' : doc.status === 'amber' ? 'Needs Look' : doc.status === 'red' ? 'Held Back' : 'Skipped')),
          el('td', null, doc.sensitiveBlocked ? 'Masked — remove & redact' : doc.humanDecision ? doc.humanDecision.replace('-', ' ') : doc.summary)
        ])
      );
    });

  // Tab 3: Missing-Items Email Draft
  if (!state.emailCustomEdited) {
    refreshEmailDraftFromQueue();
  }

  // Tab 4: Original Uploaded Files & Audit Log
  clear(dom.originalPacketBody);
  state.packetDocs
    .filter((d) => !d.isMissingChecklistDoc)
    .forEach((doc) => {
      dom.originalPacketBody.appendChild(
        el('tr', null, [
          el('td', { className: 'source-tag' }, doc.fileName),
          el('td', null, doc.fileType.toUpperCase()),
          el('td', null, String(doc.pageCount || 1)),
          el('td', null, doc.extractionSource),
          el('td', null, doc.sensitiveBlocked ? '[Masked & cleared — sensitive ID detected]' : doc.rawSnippet ? `${doc.rawSnippet.slice(0, 140)}…` : '(Image or empty text layer)')
        ])
      );
    });

  renderLogRows(dom.packetLogBody, state.packetLogs);
}

function renderPacketBucket(container, docs, bucketType, emptyText, handlers) {
  clear(container);
  if (docs.length === 0) {
    container.appendChild(el('div', { className: 'bucket-empty' }, emptyText));
    return;
  }
  docs.forEach((doc) => container.appendChild(buildPacketDocCard(doc, bucketType, handlers)));
}

function renderInvoiceWorkspace() {
  const amberRows = state.invoiceRows.filter((r) => r.status === 'amber');
  const redRows = state.invoiceRows.filter((r) => r.status === 'red');
  const greenRows = state.invoiceRows.filter((r) => r.status === 'green');
  const skippedRows = state.invoiceRows.filter((r) => r.status === 'skipped');
  const cleanTotal = greenRows.reduce(
    (sum, r) => sum + (typeof r.lineTotal === 'number' && Number.isFinite(r.lineTotal) ? r.lineTotal : 0),
    0
  );

  dom.countAmber.textContent = amberRows.length;
  dom.countRed.textContent = redRows.length;
  dom.countGreen.textContent = greenRows.length;
  dom.labelFourth.textContent = 'Clean Total So Far';
  dom.valueFourth.textContent = formatCurrency(cleanTotal);
  dom.hintFourth.textContent = 'Updates live as you approve';

  dom.bucketCountAmber.textContent = amberRows.length;
  dom.bucketCountRed.textContent = redRows.length;
  dom.bucketCountGreen.textContent = greenRows.length;
  dom.bucketCountSkipped.textContent = skippedRows.length;
  dom.bucketDescAmber.textContent = 'Possible duplicates, >15% price jumps, or math mismatches';
  dom.bucketDescRed.textContent = 'Missing required identifiers or unreadable totals like "TBD"';
  dom.bucketDescGreen.textContent = 'Auto-cleaned formatting fixes (click to expand)';

  const total = state.invoiceRows.length || 1;
  const resolved = greenRows.length + skippedRows.length;
  const remaining = amberRows.length + redRows.length;
  const pct = Math.round((resolved / total) * 100);
  updateProgressBar(
    pct,
    remaining === 0
      ? 'All clear! Every invoice row has been reviewed by a human.'
      : `${remaining} row${remaining === 1 ? '' : 's'} still need${remaining === 1 ? 's' : ''} a human look (${amberRows.length} Amber, ${redRows.length} Red).`,
    remaining === 0
  );

  const handlers = {
    onStartEdit: (id) => {
      state.editingRowId = id;
      renderInvoiceWorkspace();
    },
    onCancelEdit: () => {
      state.editingRowId = null;
      renderInvoiceWorkspace();
    },
    onUpdateRowStatus: (r, newStatus, note) => {
      const oldStatus = r.status;
      r.status = newStatus;
      if (newStatus === 'red' && !r.reason) {
        r.reason = 'Held Back: Manually flagged for follow-up';
      }
      state.invoiceLogs = appendLog(state.invoiceLogs, {
        itemRef: `Row #${r.rowNum}`,
        who: 'Human Review',
        field: 'Status',
        before: oldStatus.toUpperCase(),
        after: newStatus === 'green' ? 'READY' : newStatus.toUpperCase(),
        note
      });
      renderInvoiceWorkspace();
      showToast(`Row #${r.rowNum} updated.`);
    },
    onSaveEdit: (r, payload) => {
      const check = validateEditedInvoiceRow(payload);
      if (!check.ok) return check.error;
      const v = check.value;

      const recordDiff = (field, oldVal, newVal) => {
        if (String(oldVal) !== String(newVal)) {
          const beforeStr = oldVal === '' || oldVal === null ? '(blank)' : String(oldVal);
          const afterStr = String(newVal);
          state.invoiceLogs = appendLog(state.invoiceLogs, {
            itemRef: `Row #${r.rowNum}`,
            who: 'Human Edit',
            field,
            before: beforeStr,
            after: afterStr,
            note: 'Saved & marked Ready'
          });
          r.diffs.push({ field, before: beforeStr, after: afterStr });
        }
      };

      recordDiff('Vendor', r.vendor, v.vendor);
      recordDiff('Invoice #', r.invoice, v.invoice);
      recordDiff('Date', r.date, v.date);
      recordDiff('Item', r.item, v.item);
      recordDiff('Qty', r.qty, v.qty);
      recordDiff('Unit Price', r.unitPrice !== null ? formatCurrency(r.unitPrice) : '', formatCurrency(v.unitPrice));
      recordDiff('Line Total', r.lineTotal !== null ? formatCurrency(r.lineTotal) : '', formatCurrency(v.lineTotal));

      Object.assign(r, v, { status: 'green', reason: '' });
      state.editingRowId = null;
      renderInvoiceWorkspace();
      showToast(`Row #${r.rowNum} saved and marked Ready!`);
      return null;
    }
  };

  renderInvoiceBucket(dom.listAmber, amberRows, 'amber', 'No Amber rows left to check!', handlers);
  renderInvoiceBucket(dom.listRed, redRows, 'red', 'No Red rows held back!', handlers);
  renderInvoiceBucket(dom.listGreen, greenRows, 'green', 'No rows marked Ready yet.', handlers);

  if (skippedRows.length > 0) {
    dom.bucketSkipped.style.display = 'block';
    renderInvoiceBucket(dom.listSkipped, skippedRows, 'skipped', '', handlers);
  } else {
    dom.bucketSkipped.style.display = 'none';
  }

  // Tab 2: Clean Final Table
  clear(dom.cleanTableBody);
  clear(dom.cleanTableFoot);
  greenRows.forEach((r) => {
    dom.cleanTableBody.appendChild(
      el('tr', null, [
        el('td', null, String(r.rowNum)),
        el('td', { className: 'source-tag' }, r.source),
        el('td', null, r.vendor),
        el('td', null, r.invoice),
        el('td', null, r.date),
        el('td', null, r.item),
        el('td', { className: 'num' }, String(r.qty)),
        el('td', { className: 'num' }, formatCurrency(r.unitPrice)),
        el('td', { className: 'num' }, formatCurrency(r.lineTotal))
      ])
    );
  });
  dom.cleanTableFoot.appendChild(
    el('tr', { className: 'tfoot-row' }, [
      el('td', { colspan: '8' }, `Clean Total (${greenRows.length} Ready rows)`),
      el('td', { className: 'num' }, formatCurrency(cleanTotal))
    ])
  );

  // Tab 3: Change Log
  renderLogRows(dom.invoiceLogBody, state.invoiceLogs);

  // Tab 4: Original Untouched Data
  clear(dom.originalTableBody);
  state.invoiceRows.forEach((r) => {
    const o = r.original;
    dom.originalTableBody.appendChild(
      el('tr', null, [
        el('td', null, String(r.rowNum)),
        el('td', { className: 'source-tag' }, o.source),
        el('td', null, o.vendor || '(blank)'),
        el('td', null, o.invoice || '(blank)'),
        el('td', null, o.date || '(blank)'),
        el('td', null, o.item || '(blank)'),
        el('td', { className: 'num' }, o.qty || '(blank)'),
        el('td', { className: 'num' }, o.unitPrice || '(blank)'),
        el('td', { className: 'num' }, o.lineTotal || '(blank)')
      ])
    );
  });
}

function renderInvoiceBucket(container, rows, bucketType, emptyText, handlers) {
  clear(container);
  if (rows.length === 0) {
    container.appendChild(el('div', { className: 'bucket-empty' }, emptyText));
    return;
  }
  rows.forEach((r) =>
    container.appendChild(buildInvoiceRowCard(r, bucketType, state.editingRowId === r.id, handlers))
  );
}

function renderLogRows(tbody, logs) {
  clear(tbody);
  if (!logs || logs.length === 0) {
    tbody.appendChild(
      el('tr', null, [
        el('td', { colspan: '7', style: 'text-align:center;color:var(--text-soft);' }, 'No changes recorded yet.')
      ])
    );
    return;
  }
  logs.forEach((entry) => {
    const pillCls = entry.who === 'Auto-Clean' ? 'green' : entry.who === 'Auto-Check' ? '' : 'amber';
    tbody.appendChild(
      el('tr', null, [
        el('td', null, entry.time),
        el('td', { className: 'source-tag' }, entry.itemRef),
        el('td', null, el('span', { className: `badge ${pillCls}` }, entry.who)),
        el('td', null, entry.field),
        el('td', null, entry.before),
        el('td', null, entry.after),
        el('td', null, entry.note)
      ])
    );
  });
}

function updateProgressBar(pct, text, allClear) {
  dom.progressFill.style.width = `${pct}%`;
  dom.progressPct.textContent = `${pct}% Reviewed`;
  dom.progressText.textContent = text;
  dom.progressCard.classList.toggle('all-clear', allClear);
}

function syncEmailInputsFromState() {
  dom.emailRecipientInput.value = state.emailMeta.recipientName;
  dom.emailPropertyInput.value = state.emailMeta.propertyLabel;
  dom.emailSenderInput.value = state.emailMeta.senderName;
}

function refreshEmailDraftFromQueue() {
  const draft = buildMissingItemsEmail({
    documents: state.packetDocs,
    recipientName: state.emailMeta.recipientName || 'there',
    propertyLabel: state.emailMeta.propertyLabel || 'the packet',
    senderName: state.emailMeta.senderName || 'Your Transaction Coordinator'
  });
  dom.emailSubjectInput.value = draft.subject;
  dom.emailBodyTextarea.value = draft.body;
}

/* ---------------------------------------------------------------
   Lightbox
--------------------------------------------------------------- */
function openLightbox(dataUrl, label) {
  dom.lightboxTitle.textContent = label || 'Document Preview';
  dom.lightboxImg.src = dataUrl;
  dom.lightboxModal.classList.add('open');
}

function closeLightbox() {
  dom.lightboxModal.classList.remove('open');
  dom.lightboxImg.src = '';
}

/* ---------------------------------------------------------------
   Exports
--------------------------------------------------------------- */
async function handleCopyEmail() {
  refreshEmailDraftFromQueueIfUnedited();
  const full = `Subject: ${dom.emailSubjectInput.value}\n\n${dom.emailBodyTextarea.value}`;
  const ok = await copyTextToClipboard(full);
  showToast(
    ok
      ? 'Missing-Items email draft copied! Paste into your own email app.'
      : 'Could not copy automatically — open Tab 3 to copy manually.'
  );
}

function refreshEmailDraftFromQueueIfUnedited() {
  if (!state.emailCustomEdited) refreshEmailDraftFromQueue();
}

async function handleCopyCleanTSV() {
  const greenRows = state.invoiceRows.filter((r) => r.status === 'green');
  const ok = await copyTextToClipboard(buildCleanTSV(greenRows));
  showToast(
    ok
      ? `Copied ${greenRows.length} clean rows! Ready to paste into Excel or Google Sheets.`
      : 'Could not copy automatically — try Download CSV instead.'
  );
}

function handleDownloadCSV() {
  const greenRows = state.invoiceRows.filter((r) => r.status === 'green');
  const csv = buildCleanCSV(greenRows);
  triggerDownload(new Blob([csv], { type: 'text/csv;charset=utf-8;' }), 'clean_invoices_ready.csv');
  showToast(`Downloaded clean_invoices_ready.csv (${greenRows.length} rows).`);
}

async function handleDownloadXlsx() {
  try {
    showToast('Building styled 3-tab Excel workbook...');
    await exportStyledInvoiceWorkbook(state.invoiceRows, state.invoiceLogs);
    showToast('Downloaded checked_vendor_invoices.xlsx (3 styled tabs).');
  } catch (err) {
    showNotice(dom.workspaceNotice, `Excel export needs the ExcelJS CDN: ${err.message} — use Download CSV instead.`, true);
  }
}

/* ---------------------------------------------------------------
   Event Wiring
--------------------------------------------------------------- */
function returnHome() {
  dom.workspaceView.classList.remove('show');
  dom.loadingView.classList.remove('show');
  dom.heroView.style.display = 'block';
  showNotice(dom.uploadNotice, '');
  showNotice(dom.workspaceNotice, '');
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

dom.brandHomeBtn.addEventListener('click', returnHome);
dom.startOverBtn.addEventListener('click', returnHome);

dom.modePacketBtn.addEventListener('click', () => setLandingMode('packet'));
dom.modeInvoiceBtn.addEventListener('click', () => setLandingMode('invoice'));

dom.primarySampleBtn.addEventListener('click', () => {
  if (state.landingMode === 'packet') loadSamplePacket();
  else loadSampleInvoices();
});

dom.secondarySampleBtn.addEventListener('click', () => {
  if (state.landingMode === 'packet') loadSampleInvoices();
  else loadSamplePacket();
});

dom.switchModeInWorkspaceBtn.addEventListener('click', () => {
  if (state.activeMode === 'packet') loadSampleInvoices();
  else loadSamplePacket();
});

dom.copyEmailTopBtn.addEventListener('click', handleCopyEmail);
dom.copyEmailTabBtn.addEventListener('click', handleCopyEmail);
dom.resetEmailDraftBtn.addEventListener('click', () => {
  state.emailCustomEdited = false;
  refreshEmailDraftFromQueue();
  showToast('Email draft refreshed from your current Review Queue.');
});

[dom.emailRecipientInput, dom.emailPropertyInput, dom.emailSenderInput].forEach((inp) => {
  inp.addEventListener('input', () => {
    state.emailMeta.recipientName = dom.emailRecipientInput.value;
    state.emailMeta.propertyLabel = dom.emailPropertyInput.value;
    state.emailMeta.senderName = dom.emailSenderInput.value;
    if (!state.emailCustomEdited) refreshEmailDraftFromQueue();
  });
});

dom.emailBodyTextarea.addEventListener('input', () => {
  state.emailCustomEdited = true;
});

dom.copyCleanBtn.addEventListener('click', handleCopyCleanTSV);
dom.copyCleanTabBtn.addEventListener('click', handleCopyCleanTSV);
dom.downloadCsvBtn.addEventListener('click', handleDownloadCSV);
dom.downloadCsvTabBtn.addEventListener('click', handleDownloadCSV);
dom.downloadXlsxBtn.addEventListener('click', handleDownloadXlsx);
dom.downloadXlsxTabBtn.addEventListener('click', handleDownloadXlsx);

dom.cardAmber.addEventListener('click', () => jumpToBucket('bucketAmber'));
dom.cardRed.addEventListener('click', () => jumpToBucket('bucketRed'));
dom.cardGreen.addEventListener('click', () => jumpToBucket('bucketGreen'));
dom.cardFourth.addEventListener('click', () => switchTab('clean'));

document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.getAttribute('data-tab')));
});

document.querySelectorAll('.bucket-header').forEach((header) => {
  header.addEventListener('click', () => {
    const target = document.getElementById(header.getAttribute('data-toggle'));
    if (target) target.classList.toggle('collapsed');
  });
});

/* ---------------------------------------------------------------
   Clickwrap Gate & Legal Modals (1-click demos remain unblocked)
--------------------------------------------------------------- */
function openModal(modalEl) {
  modalEl.classList.add('open');
}

function closeModal(modalEl) {
  modalEl.classList.remove('open');
}

function syncGateAcceptState() {
  dom.gateAcceptBtn.disabled = !(dom.gateCheckNoPii.checked && dom.gateCheckTerms.checked);
}

function openClickwrapGate({ appendMode = false, droppedFiles = null, openPicker = true } = {}) {
  state.pendingGateAppend = appendMode;
  state.pendingGateFiles = droppedFiles ? Array.from(droppedFiles) : null;
  state.pendingGateOpenPicker = openPicker;
  dom.gateCheckNoPii.checked = false;
  dom.gateCheckTerms.checked = false;
  syncGateAcceptState();
  openModal(dom.clickwrapGateModal);
}

function cancelClickwrapGate(trySampleInstead = false) {
  state.pendingGateFiles = null;
  state.pendingGateOpenPicker = false;
  closeModal(dom.clickwrapGateModal);
  if (trySampleInstead) {
    if (state.landingMode === 'packet') loadSamplePacket();
    else loadSampleInvoices();
  }
}

let pendingAppendMode = false;

function requestFilePicker(appendMode) {
  pendingAppendMode = appendMode;
  if (state.hasAcceptedGate) {
    dom.fileInput.click();
    return;
  }
  openClickwrapGate({ appendMode, droppedFiles: null, openPicker: true });
}

function requestDroppedFiles(fileList, appendMode) {
  if (state.hasAcceptedGate) {
    handleFiles(fileList, appendMode);
    return;
  }
  openClickwrapGate({ appendMode, droppedFiles: fileList, openPicker: false });
}

dom.useOwnFilesBtn.addEventListener('click', () => requestFilePicker(false));
dom.gateCheckNoPii.addEventListener('change', syncGateAcceptState);
dom.gateCheckTerms.addEventListener('change', syncGateAcceptState);

dom.gateAcceptBtn.addEventListener('click', () => {
  if (!(dom.gateCheckNoPii.checked && dom.gateCheckTerms.checked)) return;
  state.hasAcceptedGate = true;
  const queuedFiles = state.pendingGateFiles;
  const appendMode = state.pendingGateAppend;
  const shouldOpenPicker = state.pendingGateOpenPicker;
  state.pendingGateFiles = null;
  state.pendingGateOpenPicker = false;
  closeModal(dom.clickwrapGateModal);

  if (queuedFiles && queuedFiles.length > 0) {
    handleFiles(queuedFiles, appendMode);
  } else if (shouldOpenPicker) {
    pendingAppendMode = appendMode;
    dom.fileInput.click();
  }
});

dom.gateCancelBtn.addEventListener('click', () => cancelClickwrapGate(true));
dom.clickwrapCloseBtn.addEventListener('click', () => cancelClickwrapGate(false));
dom.clickwrapGateModal.addEventListener('click', (e) => {
  if (e.target === dom.clickwrapGateModal) cancelClickwrapGate(false);
});

// Terms & Privacy modals (accessible from Clickwrap and Footer)
dom.footerTermsBtn.addEventListener('click', () => openModal(dom.termsModal));
dom.gateViewTermsBtn.addEventListener('click', () => openModal(dom.termsModal));
dom.termsCloseBtn.addEventListener('click', () => closeModal(dom.termsModal));
dom.termsModal.addEventListener('click', (e) => {
  if (e.target === dom.termsModal) closeModal(dom.termsModal);
});

dom.footerPrivacyBtn.addEventListener('click', () => openModal(dom.privacyModal));
dom.gateViewPrivacyBtn.addEventListener('click', () => openModal(dom.privacyModal));
dom.privacyCloseBtn.addEventListener('click', () => closeModal(dom.privacyModal));
dom.privacyModal.addEventListener('click', (e) => {
  if (e.target === dom.privacyModal) closeModal(dom.privacyModal);
});

// Shared multi-file dropzone & workspace add-files strip
function wireDropTarget(elNode, appendMode) {
  elNode.addEventListener('dragover', (e) => {
    e.preventDefault();
    elNode.classList.add('dragover');
  });
  elNode.addEventListener('dragleave', () => elNode.classList.remove('dragover'));
  elNode.addEventListener('drop', (e) => {
    e.preventDefault();
    elNode.classList.remove('dragover');
    if (e.dataTransfer?.files?.length) {
      requestDroppedFiles(e.dataTransfer.files, appendMode);
    }
  });
}

wireDropTarget(dom.dropzone, false);
wireDropTarget(dom.workspaceDropStrip, true);

dom.dropzone.addEventListener('click', () => requestFilePicker(false));
dom.dropzone.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    requestFilePicker(false);
  }
});
dom.addFilesBtn.addEventListener('click', () => requestFilePicker(true));
dom.fileInput.addEventListener('change', (e) => {
  if (e.target.files?.length) {
    if (state.hasAcceptedGate) {
      handleFiles(e.target.files, pendingAppendMode);
    } else {
      openClickwrapGate({ appendMode: pendingAppendMode, droppedFiles: e.target.files, openPicker: false });
      dom.fileInput.value = '';
    }
  }
});

// Lightbox closing
dom.lightboxCloseBtn.addEventListener('click', closeLightbox);
dom.lightboxModal.addEventListener('click', (e) => {
  if (e.target === dom.lightboxModal) closeLightbox();
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (dom.termsModal.classList.contains('open')) {
    closeModal(dom.termsModal);
  } else if (dom.privacyModal.classList.contains('open')) {
    closeModal(dom.privacyModal);
  } else if (dom.clickwrapGateModal.classList.contains('open')) {
    cancelClickwrapGate(false);
  } else if (dom.lightboxModal.classList.contains('open')) {
    closeLightbox();
  }
});

// Initialize default landing state
setLandingMode('packet');
