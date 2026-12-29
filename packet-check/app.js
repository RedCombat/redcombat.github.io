/**
 * Main orchestrator for PacketCheck & Sheet Helper (Phase 1 — 100% browser-side).
 * Connects state store, mode switcher, multi-file router, Review Queue,
 * dynamic Missing-Items Email draft, and optional lazy exports/OCR.
 */

import {
  buildEffectiveChecklist,
  clampPriceJumpThreshold,
  createCustomChecklistItem,
  loadUserPreferences,
  resetUserPreferences,
  saveUserPreferences
} from './config/userSettings.js';
import { SAMPLE_INVOICE_META, SAMPLE_RAW_INVOICES } from './data/sampleInvoices.js';
import { SAMPLE_PACKET_META, buildSamplePacketDocuments } from './data/samplePacket.js';
import { appendLog, createLogEntry } from './engine/auditLog.js';
import { buildCoverSheetData, buildCoverSheetText } from './engine/coverSheet.js';
import { buildMissingItemsEmail, buildMissingItemsSms } from './engine/emailDraft.js';
import {
  computeInvoiceImpact,
  formatCurrency,
  processInvoiceRows,
  validateEditedInvoiceRow
} from './engine/invoiceRules.js';
import {
  computePacketImpact,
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
import {
  buildColumnMapperCard,
  buildInvoiceRowCard,
  buildPacketDocCard,
  clear,
  el
} from './ui/components.js';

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
  pendingGateMode: 'packet',
  // Packet state
  packetDocs: [],
  packetLogs: [],
  checklistStatus: [],
  packetFileStats: { usableCount: 0, blockedCount: 0, errorCount: 0 },
  emailCustomEdited: false,
  smsCustomEdited: false,
  followUpChannel: 'email', // 'email' | 'sms'
  emailMeta: {
    recipientName: 'Jordan & Taylor',
    propertyLabel: '412 Cedar Ridge Ln',
    senderName: 'Your Transaction Coordinator'
  },
  // Invoice / Sheet Helper state
  invoiceBaseRows: [],
  invoiceRows: [],
  invoiceLogs: [],
  invoiceGuardrailDocs: [],
  invoiceMapperSheets: [],
  editingRowId: null,
  // User-configurable non-sensitive rule settings ONLY (never uploaded files)
  prefs: loadUserPreferences(),
  // Optional in-memory reviewer name for printable Cover Sheet
  coverReviewerName: '',
  // Full-page crop lightbox navigation state
  lightboxItems: [],
  lightboxIndex: 0,
  lightboxViewMode: 'both' // 'both' | 'crop' | 'page'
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
  addFilesTopBtn: document.getElementById('addFilesTopBtn'),
  customizeRulesBtn: document.getElementById('customizeRulesBtn'),
  switchModeStartOverBtn: document.getElementById('switchModeStartOverBtn'),
  activeModeSummary: document.getElementById('activeModeSummary'),
  fileInput: document.getElementById('fileInput'),
  uploadNotice: document.getElementById('uploadNotice'),
  workspaceNotice: document.getElementById('workspaceNotice'),
  impactBanner: document.getElementById('impactBanner'),
  impactBannerTitle: document.getElementById('impactBannerTitle'),
  impactBannerSub: document.getElementById('impactBannerSub'),
  impactBannerActionBtn: document.getElementById('impactBannerActionBtn'),
  workspaceModeTag: document.getElementById('workspaceModeTag'),
  datasetTitle: document.getElementById('datasetTitle'),
  datasetSub: document.getElementById('datasetSub'),
  invoiceGuardrailContainer: document.getElementById('invoiceGuardrailContainer'),
  invoiceMapperContainer: document.getElementById('invoiceMapperContainer'),
  copyEmailTopBtn: document.getElementById('copyEmailTopBtn'),
  copyCleanBtn: document.getElementById('copyCleanBtn'),
  downloadCsvBtn: document.getElementById('downloadCsvBtn'),
  downloadXlsxBtn: document.getElementById('downloadXlsxBtn'),
  coverSheetBtn: document.getElementById('coverSheetBtn'),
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
  followUpEmailBtn: document.getElementById('followUpEmailBtn'),
  followUpSmsBtn: document.getElementById('followUpSmsBtn'),
  emailComposerPane: document.getElementById('emailComposerPane'),
  smsComposerPane: document.getElementById('smsComposerPane'),
  emailRecipientInput: document.getElementById('emailRecipientInput'),
  emailPropertyInput: document.getElementById('emailPropertyInput'),
  emailSenderInput: document.getElementById('emailSenderInput'),
  emailSubjectInput: document.getElementById('emailSubjectInput'),
  emailBodyTextarea: document.getElementById('emailBodyTextarea'),
  copyEmailTabBtn: document.getElementById('copyEmailTabBtn'),
  resetEmailDraftBtn: document.getElementById('resetEmailDraftBtn'),
  smsBodyTextarea: document.getElementById('smsBodyTextarea'),
  smsCharCount: document.getElementById('smsCharCount'),
  copySmsBtn: document.getElementById('copySmsBtn'),
  resetSmsDraftBtn: document.getElementById('resetSmsDraftBtn'),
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
  lightboxCounter: document.getElementById('lightboxCounter'),
  lightboxToggleBar: document.getElementById('lightboxToggleBar'),
  lightboxViewBothBtn: document.getElementById('lightboxViewBothBtn'),
  lightboxViewCropBtn: document.getElementById('lightboxViewCropBtn'),
  lightboxViewPageBtn: document.getElementById('lightboxViewPageBtn'),
  lightboxGrid: document.getElementById('lightboxGrid'),
  lightboxCropPane: document.getElementById('lightboxCropPane'),
  lightboxImg: document.getElementById('lightboxImg'),
  lightboxCropCaption: document.getElementById('lightboxCropCaption'),
  lightboxPagePane: document.getElementById('lightboxPagePane'),
  lightboxPageImg: document.getElementById('lightboxPageImg'),
  lightboxHighlightRect: document.getElementById('lightboxHighlightRect'),
  lightboxHighlightTag: document.getElementById('lightboxHighlightTag'),
  lightboxFooter: document.getElementById('lightboxFooter'),
  lightboxPrevBtn: document.getElementById('lightboxPrevBtn'),
  lightboxNextBtn: document.getElementById('lightboxNextBtn'),
  lightboxCloseBtn: document.getElementById('lightboxCloseBtn'),
  coverSheetModal: document.getElementById('coverSheetModal'),
  coverSheetCloseBtn: document.getElementById('coverSheetCloseBtn'),
  coverReviewerInput: document.getElementById('coverReviewerInput'),
  copyCoverTextBtn: document.getElementById('copyCoverTextBtn'),
  printCoverBtn: document.getElementById('printCoverBtn'),
  coverSheetContent: document.getElementById('coverSheetContent'),
  rulesModal: document.getElementById('rulesModal'),
  rulesModalTitle: document.getElementById('rulesModalTitle'),
  rulesCloseBtn: document.getElementById('rulesCloseBtn'),
  rulesInvoiceSection: document.getElementById('rulesInvoiceSection'),
  rulesPacketSection: document.getElementById('rulesPacketSection'),
  priceJumpRange: document.getElementById('priceJumpRange'),
  priceJumpNumber: document.getElementById('priceJumpNumber'),
  priceJumpDisplay: document.getElementById('priceJumpDisplay'),
  checklistEditorList: document.getElementById('checklistEditorList'),
  newChecklistItemInput: document.getElementById('newChecklistItemInput'),
  newChecklistRequiredCheck: document.getElementById('newChecklistRequiredCheck'),
  addChecklistItemBtn: document.getElementById('addChecklistItemBtn'),
  resetRulesBtn: document.getElementById('resetRulesBtn'),
  rulesDoneBtn: document.getElementById('rulesDoneBtn'),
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

function setLandingMode(mode, updateUrl = true) {
  state.landingMode = mode === 'invoice' ? 'invoice' : 'packet';
  const isPacket = state.landingMode === 'packet';
  dom.modePacketBtn.classList.toggle('active', isPacket);
  dom.modePacketBtn.setAttribute('aria-selected', String(isPacket));
  dom.modeInvoiceBtn.classList.toggle('active', !isPacket);
  dom.modeInvoiceBtn.setAttribute('aria-selected', String(!isPacket));

  if (updateUrl && typeof window !== 'undefined' && window.history?.replaceState) {
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('mode', isPacket ? 'packet' : 'invoices');
      window.history.replaceState({}, '', url.toString());
    } catch {
      // Ignore on restricted origins (e.g. file://)
    }
  }

  if (isPacket) {
    dom.heroHeadline.textContent = 'Catch missing signatures & docs in 2 minutes—not 2 hours.';
    dom.heroSubtitle.textContent =
      'No logins, no downloads, and no blind AI guesswork. We spot blank signature areas, missing checklist pages, and unfinished blanks—then put every surprise right in front of you to decide.';
    dom.primarySampleBtn.textContent = 'Try It With Sample Real Estate Packet (1 Click)';
    dom.secondarySampleBtn.textContent = 'Or try Vendor Invoice & Sheet Helper (12-row sample)';
  } else {
    const t = state.prefs.priceJumpThresholdPct;
    dom.heroHeadline.textContent = 'Turn messy vendor spreadsheets into clean, checked numbers.';
    dom.heroSubtitle.textContent =
      `Clean spacing, dates (YYYY-MM-DD), and currency automatically while flagging duplicate invoices, >${t}% price jumps, math mismatches, and unreadable totals like "TBD".`;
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
function formatUsableStatusText(stats) {
  const parts = [];
  const u = stats.usableCount || 0;
  const b = stats.blockedCount || 0;
  const e = stats.errorCount || 0;
  if (b > 0) parts.push(`${b} blocked`);
  if (e > 0) parts.push(`${e} unreadable`);
  const suffix = parts.length > 0 ? ` (${parts.join(', ')})` : '';
  return `${u} usable file${u === 1 ? '' : 's'} checked${suffix}`;
}

function loadSamplePacket() {
  runWithBriefLoader('Checking 4-document residential offer packet...', () => {
    const sampleDocs = buildSamplePacketDocuments();
    const checklist = buildEffectiveChecklist(state.prefs.packetChecklistItems);
    const evaluated = evaluatePacket(sampleDocs, checklist);
    state.activeMode = 'packet';
    state.datasetTitle = SAMPLE_PACKET_META.title;
    state.datasetSub = SAMPLE_PACKET_META.subtitle;
    state.packetDocs = evaluated.documents;
    state.packetLogs = evaluated.logs;
    state.checklistStatus = evaluated.checklistStatus;
    state.packetFileStats = evaluated.fileStats;
    state.emailCustomEdited = false;
    state.smsCustomEdited = false;
    state.emailMeta = {
      recipientName: 'Jordan & Taylor',
      propertyLabel: '412 Cedar Ridge Ln',
      senderName: 'Your Transaction Coordinator'
    };
    syncEmailInputsFromState();
  });
}

function loadSampleInvoices(customRows = null, customTitle = null, customSub = null) {
  const rawRows = (customRows || SAMPLE_RAW_INVOICES).map((r) => ({ ...r }));
  runWithBriefLoader(`Checking ${rawRows.length} invoice rows...`, () => {
    const processed = processInvoiceRows(rawRows, {
      priceJumpThresholdPct: state.prefs.priceJumpThresholdPct
    });
    state.activeMode = 'invoice';
    state.datasetTitle = customTitle || SAMPLE_INVOICE_META.title;
    state.datasetSub =
      customSub || `${rawRows.length} rows checked • Auto-fixes logged • Nothing changed without your say-so`;
    state.invoiceBaseRows = rawRows;
    state.invoiceRows = processed.rows;
    state.invoiceLogs = processed.logs;
    state.invoiceGuardrailDocs = [];
    state.invoiceMapperSheets = [];
    state.editingRowId = null;
  });
}

function applyEvaluatedPacketState(rawUploadedDocs, titlePrefix = 'Uploaded Packet') {
  const checklist = buildEffectiveChecklist(state.prefs.packetChecklistItems);
  const evaluated = evaluatePacket(rawUploadedDocs, checklist);
  state.activeMode = 'packet';
  state.packetDocs = evaluated.documents;
  state.packetLogs = evaluated.logs;
  state.checklistStatus = evaluated.checklistStatus;
  state.packetFileStats = evaluated.fileStats;
  state.datasetTitle =
    rawUploadedDocs.length > 0
      ? `${titlePrefix} (${formatUsableStatusText(evaluated.fileStats)})`
      : 'No files in packet yet';
  state.datasetSub =
    evaluated.fileStats.usableCount === 0 && rawUploadedDocs.length > 0
      ? 'No usable documents were checked — remove blocked files or upload a redacted copy.'
      : 'Checked locally for missing checklist docs, blank signatures, and placeholders';
}

/* ---------------------------------------------------------------
   Real Multi-File Drop & Upload Handler
--------------------------------------------------------------- */
async function handleFiles(fileList, appendToWorkspace = false, explicitMode = null, parseOptions = {}) {
  const files = Array.from(fileList || []);
  if (files.length === 0) return;

  const targetMode = explicitMode || (appendToWorkspace ? state.activeMode : state.landingMode);
  const targetNotice = appendToWorkspace ? dom.workspaceNotice : dom.uploadNotice;
  showNotice(targetNotice, '');

  dom.heroView.style.display = 'none';
  dom.workspaceView.classList.remove('show');
  dom.loadingText.textContent = `Inspecting ${files.length} file${files.length === 1 ? '' : 's'} locally...`;
  dom.loadingView.classList.add('show');

  try {
    const { results, notices, extractedInvoiceRows } = await routeFiles(files, parseOptions);

    // STRICT MODE ROUTING: Sheet Helper mode NEVER falls back to Real Estate checklist rules!
    if (targetMode === 'invoice') {
      const existingRaw =
        appendToWorkspace && state.activeMode === 'invoice'
          ? state.invoiceBaseRows.map((r) => ({ ...r }))
          : [];
      const existingGuardrails =
        appendToWorkspace && state.activeMode === 'invoice'
          ? state.invoiceGuardrailDocs.filter((d) => !parseOptions.replacingFileName || d.fileName !== parseOptions.replacingFileName)
          : [];
      const existingMappers =
        appendToWorkspace && state.activeMode === 'invoice'
          ? state.invoiceMapperSheets.filter((s) => !parseOptions.replacingFileName || s.fileName !== parseOptions.replacingFileName)
          : [];

      const blockedOrErrored = results.filter((r) => r.sensitiveBlocked || r.fileError);
      const nonInvoiceSheets = results.filter(
        (r) =>
          !r.sensitiveBlocked &&
          !r.fileError &&
          ['csv', 'xlsx', 'xls', 'ods'].includes(r.fileType) &&
          r.looksLikeInvoices === false
      );
      const standardInvoiceResults = results.filter(
        (r) =>
          !r.sensitiveBlocked &&
          !r.fileError &&
          ['csv', 'xlsx', 'xls', 'ods'].includes(r.fileType) &&
          r.looksLikeInvoices !== false
      );

      const newInvoiceRows = standardInvoiceResults.flatMap((r) => r.rows || []);
      const combined = [...existingRaw, ...newInvoiceRows];
      const processed = processInvoiceRows(combined, {
        priceJumpThresholdPct: state.prefs.priceJumpThresholdPct
      });

      state.activeMode = 'invoice';
      state.invoiceBaseRows = combined;
      state.invoiceRows = processed.rows;
      state.invoiceLogs = processed.logs;
      state.invoiceGuardrailDocs = [...existingGuardrails, ...blockedOrErrored];
      state.invoiceMapperSheets = [...existingMappers, ...nonInvoiceSheets];
      state.editingRowId = null;

      const usableCount = standardInvoiceResults.length + nonInvoiceSheets.length;
      const blockedCount = state.invoiceGuardrailDocs.filter((d) => d.sensitiveBlocked).length;
      const errorCount = state.invoiceGuardrailDocs.filter((d) => !d.sensitiveBlocked && d.fileError).length;
      state.datasetTitle = appendToWorkspace
        ? `Sheet Helper — ${formatUsableStatusText({ usableCount, blockedCount, errorCount })}`
        : `${files.map((f) => f.name).join(', ')}`;
      state.datasetSub =
        combined.length > 0
          ? `${combined.length} invoice row${combined.length === 1 ? '' : 's'} checked • Processed 100% inside your browser`
          : blockedCount > 0 && usableCount === 0
          ? `${formatUsableStatusText({ usableCount: 0, blockedCount, errorCount })} • No spreadsheet rows displayed`
          : nonInvoiceSheets.length > 0
          ? 'Custom column headers detected — map columns below or review raw rows'
          : 'No invoice rows loaded — check file format or notices above';

      // Warn politely if someone dropped a PDF/DOCX into Sheet Helper mode
      const nonSheetDocs = results.filter(
        (r) => !r.sensitiveBlocked && !r.fileError && !['csv', 'xlsx', 'xls', 'ods'].includes(r.fileType)
      );
      if (nonSheetDocs.length > 0) {
        notices.push(
          `Heads up: ${nonSheetDocs.map((d) => d.fileName).join(', ')} is a document file (not a spreadsheet). Switch to Real Estate Packet Check mode to inspect PDFs, Word docs, or images.`
        );
      }
    } else {
      const baseDocs =
        appendToWorkspace && state.activeMode === 'packet'
          ? state.packetDocs.filter(
              (d) =>
                !d.isMissingChecklistDoc &&
                (!parseOptions.replacingFileName || d.fileName !== parseOptions.replacingFileName)
            )
          : [];
      applyEvaluatedPacketState([...baseDocs, ...results]);
      state.emailCustomEdited = false;
      state.smsCustomEdited = false;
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
  dom.activeModeSummary.textContent = isPacket
    ? formatUsableStatusText(state.packetFileStats)
    : state.invoiceRows.length > 0
    ? `${state.invoiceRows.length} row${state.invoiceRows.length === 1 ? '' : 's'} loaded`
    : state.invoiceMapperSheets.length > 0
    ? `${state.invoiceMapperSheets.length} sheet${state.invoiceMapperSheets.length === 1 ? '' : 's'} waiting for column map`
    : state.invoiceGuardrailDocs.length > 0
    ? `${state.invoiceGuardrailDocs.filter((d) => d.sensitiveBlocked).length} blocked`
    : 'Ready';

  // Header action buttons visibility
  dom.copyEmailTopBtn.style.display = isPacket ? 'inline-flex' : 'none';
  dom.copyCleanBtn.style.display = isPacket ? 'none' : 'inline-flex';
  dom.downloadCsvBtn.style.display = isPacket ? 'none' : 'inline-flex';
  dom.downloadXlsxBtn.style.display = isPacket ? 'none' : 'inline-flex';
  dom.switchModeInWorkspaceBtn.textContent = isPacket ? 'Try Invoice Sample' : 'Try Packet Sample';

  // Clear/toggle Sheet Helper-only containers
  dom.invoiceGuardrailContainer.style.display = isPacket ? 'none' : 'block';
  dom.invoiceMapperContainer.style.display = isPacket ? 'none' : 'block';

  // Tab labels
  dom.tabBtnClean.textContent = isPacket ? '2. Clean Summary' : '2. Clean Final Table';
  dom.tabBtnThird.textContent = isPacket ? '3. Follow-Up (Email / SMS)' : '3. Change Log';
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
  dom.labelFourth.textContent =
    state.packetFileStats.usableCount === 0 && state.packetDocs.length > 0
      ? 'Usable Files'
      : 'Required Docs Present';
  dom.valueFourth.textContent =
    state.packetFileStats.usableCount === 0 && state.packetDocs.length > 0
      ? '0'
      : `${presentReq} / ${totalReq}`;
  dom.hintFourth.textContent =
    state.packetFileStats.usableCount === 0 && state.packetDocs.length > 0
      ? `${state.packetFileStats.blockedCount} blocked`
      : 'Open Clean Summary';

  dom.bucketCountAmber.textContent = counts.amber;
  dom.bucketCountRed.textContent = counts.red;
  dom.bucketCountGreen.textContent = counts.green;
  dom.bucketCountSkipped.textContent = counts.notNeeded;
  dom.bucketDescAmber.textContent = 'Blank-looking initials, flattened PDF spots, or scans needing your eye';
  dom.bucketDescRed.textContent = 'Missing required checklist docs, blocked IDs, or unsigned signature boxes';
  dom.bucketDescGreen.textContent = 'Verified items and clean formatting checks (click to expand)';

  updateProgressBar(
    state.packetFileStats.usableCount === 0 && state.packetDocs.length > 0 ? 0 : readiness.pct,
    state.packetFileStats.usableCount === 0 && state.packetDocs.length > 0
      ? `${formatUsableStatusText(state.packetFileStats)} — remove blocked files or upload a redacted copy.`
      : readiness.text,
    state.packetFileStats.usableCount > 0 && readiness.allClear
  );

  const impact = computePacketImpact(state.packetDocs, 4);
  dom.impactBanner.classList.toggle('all-clear', impact.allClear);
  dom.impactBannerTitle.textContent = impact.headline;
  dom.impactBannerSub.textContent = impact.subline;
  dom.impactBannerActionBtn.style.display = 'inline-flex';
  dom.impactBannerActionBtn.textContent = 'Copy Follow-Up (Email / SMS)';

  const handlers = {
    onZoomCrop: (dataUrl, label, meta) => openLightbox(dataUrl, label, meta),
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
      state.smsCustomEdited = false;
      renderWorkspace();
      showToast(`${doc.checklistLabel} updated — follow-up drafts refreshed.`);
    },
    onRunOcr: async (doc) => {
      try {
        showNotice(dom.workspaceNotice, `Starting optional browser OCR for "${doc.fileName}"...`);
        const imgUrls = doc.ocrPageBuffers.map((b) => b.dataUrl);
        const ocrResult = await runOptionalBrowserOcr(imgUrls, doc.fileName, (msg) => {
          showNotice(dom.workspaceNotice, msg);
        });
        if (ocrResult.sensitiveBlocked) {
          const blocked = buildSensitiveBlockedResult(doc.fileName, doc.fileType, ocrResult.sensitiveScan, null);
          Object.assign(doc, blocked, { id: doc.id, checklistId: null, checklistLabel: 'Blocked — Sensitive ID' });
          state.packetLogs = appendLog(state.packetLogs, {
            itemRef: doc.fileName,
            who: 'Safety Guard',
            field: 'OCR Output',
            before: 'Scanned',
            after: 'Masked & Halted',
            note: 'Possible sensitive ID or card number detected (raw text discarded)'
          });
          showNotice(dom.workspaceNotice, `Safety check halted OCR display for "${doc.fileName}". Raw text was cleared.`, true);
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
      const remainingUploaded = state.packetDocs.filter((d) => !d.isMissingChecklistDoc && d.id !== doc.id);
      applyEvaluatedPacketState(remainingUploaded);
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
    onOverrideCardCheck: (doc) => {
      if (!doc.softOverrideAllowed || !doc.originalFileRef) return;
      handleFiles([doc.originalFileRef], true, 'packet', {
        allowUnlabeledCardOverride: true,
        replacingFileName: doc.fileName
      });
    },
    onSwitchToInvoicesWithRows: (doc) => {
      if (doc.looksLikeInvoices === false && doc.rawMatrix) {
        state.activeMode = 'invoice';
        state.invoiceRows = [];
        state.invoiceLogs = [];
        state.invoiceGuardrailDocs = [];
        state.invoiceMapperSheets = [doc];
        state.datasetTitle = doc.fileName;
        state.datasetSub = 'Custom column headers detected — map columns below or review raw rows';
        renderWorkspace();
        switchTab('queue');
        return;
      }
      loadSampleInvoices(doc.rows, `${doc.fileName} (Spreadsheet Check)`, `${doc.rows.length} rows moved from Packet Check`);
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

  // Tab 3: Missing-Items Email & Quick Text (SMS) Draft
  syncFollowUpChannelUi();
  if (!state.emailCustomEdited) {
    refreshEmailDraftFromQueue();
  }
  if (!state.smsCustomEdited) {
    refreshSmsDraftFromQueue();
  }
  updateSmsCharCount();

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
  // Render blocked/errored files & manual column mappers strictly inside Sheet Helper mode
  clear(dom.invoiceGuardrailContainer);
  state.invoiceGuardrailDocs.forEach((doc) => {
    dom.invoiceGuardrailContainer.appendChild(
      buildPacketDocCard(doc, doc.status || 'red', {
        onRemoveDoc: (target) => {
          state.invoiceGuardrailDocs = state.invoiceGuardrailDocs.filter((d) => d.fileName !== target.fileName);
          renderWorkspace();
          showToast(`Removed "${target.fileName}" from this browser tab.`);
        },
        onOverrideCardCheck: (target) => {
          if (!target.softOverrideAllowed || !target.originalFileRef) return;
          handleFiles([target.originalFileRef], true, 'invoice', {
            allowUnlabeledCardOverride: true,
            replacingFileName: target.fileName
          });
        }
      })
    );
  });

  clear(dom.invoiceMapperContainer);
  state.invoiceMapperSheets.forEach((sheet) => {
    dom.invoiceMapperContainer.appendChild(
      buildColumnMapperCard(
        sheet,
        (mapping) => {
          const matrix = sheet.rawMatrix || [];
          const mappedRows = matrix.slice(1).map((r) => ({
            source: sheet.fileName,
            vendor: mapping.vendor >= 0 ? String(r[mapping.vendor] ?? '') : '',
            invoice: mapping.invoice >= 0 ? String(r[mapping.invoice] ?? '') : '',
            date: mapping.date >= 0 ? String(r[mapping.date] ?? '') : '',
            item: mapping.item >= 0 ? String(r[mapping.item] ?? '') : '',
            qty: mapping.qty >= 0 ? String(r[mapping.qty] ?? '') : '',
            unitPrice: mapping.unitPrice >= 0 ? String(r[mapping.unitPrice] ?? '') : '',
            lineTotal: mapping.lineTotal >= 0 ? String(r[mapping.lineTotal] ?? '') : ''
          }));
          const existingRaw = state.invoiceBaseRows.map((r) => ({ ...r }));
          const combined = [...existingRaw, ...mappedRows];
          const processed = processInvoiceRows(combined, {
            priceJumpThresholdPct: state.prefs.priceJumpThresholdPct
          });
          state.invoiceBaseRows = combined;
          state.invoiceRows = processed.rows;
          state.invoiceLogs = processed.logs;
          state.invoiceMapperSheets = state.invoiceMapperSheets.filter((s) => s.fileName !== sheet.fileName);
          state.datasetSub = `${combined.length} mapped row${combined.length === 1 ? '' : 's'} checked in Sheet Helper mode`;
          renderWorkspace();
          showToast(`Mapped ${mappedRows.length} rows from "${sheet.fileName}".`);
        },
        (fileName) => {
          state.invoiceMapperSheets = state.invoiceMapperSheets.filter((s) => s.fileName !== fileName);
          renderWorkspace();
          showToast(`Removed "${fileName}" from this browser tab.`);
        }
      )
    );
  });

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

  const impact = computeInvoiceImpact(state.invoiceRows);
  dom.impactBanner.classList.toggle('all-clear', impact.allClear);
  dom.impactBannerTitle.textContent = impact.headline;
  dom.impactBannerSub.textContent = impact.subline;
  dom.impactBannerActionBtn.style.display = 'none';

  dom.bucketCountAmber.textContent = amberRows.length;
  dom.bucketCountRed.textContent = redRows.length;
  dom.bucketCountGreen.textContent = greenRows.length;
  dom.bucketCountSkipped.textContent = skippedRows.length;
  dom.bucketDescAmber.textContent = `Possible duplicates, >${state.prefs.priceJumpThresholdPct}% price jumps, or math mismatches`;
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

      Object.assign(r, v, { status: 'green', reason: '', flagDetails: [] });
      if (state.invoiceBaseRows[r.rowNum - 1]) {
        state.invoiceBaseRows[r.rowNum - 1] = {
          ...state.invoiceBaseRows[r.rowNum - 1],
          vendor: v.vendor,
          invoice: v.invoice,
          date: v.date,
          item: v.item,
          qty: String(v.qty),
          unitPrice: v.unitPrice.toFixed(2),
          lineTotal: v.lineTotal.toFixed(2)
        };
      }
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

function refreshSmsDraftFromQueue() {
  const sms = buildMissingItemsSms({
    documents: state.packetDocs,
    propertyLabel: state.emailMeta.propertyLabel || 'the packet'
  });
  dom.smsBodyTextarea.value = sms.text;
  updateSmsCharCount();
}

function updateSmsCharCount() {
  const len = (dom.smsBodyTextarea.value || '').length;
  const segs = Math.max(1, Math.ceil(len / 160));
  dom.smsCharCount.textContent = `${len} character${len === 1 ? '' : 's'} • ~${segs} SMS segment${segs === 1 ? '' : 's'} • Never auto-sent`;
}

function syncFollowUpChannelUi() {
  const isEmail = state.followUpChannel === 'email';
  dom.followUpEmailBtn.classList.toggle('active', isEmail);
  dom.followUpEmailBtn.setAttribute('aria-selected', String(isEmail));
  dom.followUpSmsBtn.classList.toggle('active', !isEmail);
  dom.followUpSmsBtn.setAttribute('aria-selected', String(!isEmail));
  dom.emailComposerPane.style.display = isEmail ? 'block' : 'none';
  dom.smsComposerPane.style.display = isEmail ? 'none' : 'block';
}

/* ---------------------------------------------------------------
   Click-to-Jump Full-Page Highlight & Crop Lightbox
--------------------------------------------------------------- */
function collectAllPacketCrops() {
  const ordered = [
    ...state.packetDocs.filter((d) => d.status === 'amber'),
    ...state.packetDocs.filter((d) => d.status === 'red'),
    ...state.packetDocs.filter((d) => d.status === 'green')
  ];
  const items = [];
  ordered.forEach((doc) => {
    (doc.previewCrops || []).forEach((crop, idx) => {
      if (!crop || !crop.dataUrl) return;
      items.push({
        docId: doc.id,
        fileName: doc.fileName,
        docStatus: doc.status,
        cropIndex: idx,
        label: crop.label || doc.fileName,
        note: crop.note || '',
        dataUrl: crop.dataUrl,
        fullPageDataUrl: crop.fullPageDataUrl || '',
        highlightRect: crop.highlightRect || null
      });
    });
  });
  return items;
}

function applyLightboxViewMode(mode) {
  const current = state.lightboxItems[state.lightboxIndex];
  const hasFullPage = Boolean(current && current.fullPageDataUrl);
  const effectiveMode = hasFullPage ? mode : 'crop';
  state.lightboxViewMode = mode;

  dom.lightboxGrid.classList.remove('view-both', 'view-crop', 'view-page');
  dom.lightboxGrid.classList.add(`view-${effectiveMode}`);

  dom.lightboxViewBothBtn.classList.toggle('active', effectiveMode === 'both');
  dom.lightboxViewBothBtn.setAttribute('aria-selected', String(effectiveMode === 'both'));
  dom.lightboxViewCropBtn.classList.toggle('active', effectiveMode === 'crop');
  dom.lightboxViewCropBtn.setAttribute('aria-selected', String(effectiveMode === 'crop'));
  dom.lightboxViewPageBtn.classList.toggle('active', effectiveMode === 'page');
  dom.lightboxViewPageBtn.setAttribute('aria-selected', String(effectiveMode === 'page'));

  dom.lightboxCropPane.style.display = effectiveMode === 'page' ? 'none' : 'block';
  dom.lightboxPagePane.style.display = hasFullPage && effectiveMode !== 'crop' ? 'block' : 'none';
}

function renderActiveLightboxItem() {
  const item = state.lightboxItems[state.lightboxIndex];
  if (!item) return;

  dom.lightboxTitle.textContent = `${item.fileName} — ${item.label}`;
  dom.lightboxImg.src = item.dataUrl;
  dom.lightboxCropCaption.textContent = item.note || 'Zoomed region preview';

  const hasMulti = state.lightboxItems.length > 1;
  dom.lightboxCounter.style.display = hasMulti ? 'inline-block' : 'none';
  dom.lightboxCounter.textContent = `${state.lightboxIndex + 1} / ${state.lightboxItems.length}`;
  dom.lightboxFooter.style.display = hasMulti ? 'flex' : 'none';
  dom.lightboxPrevBtn.disabled = state.lightboxIndex <= 0;
  dom.lightboxNextBtn.disabled = state.lightboxIndex >= state.lightboxItems.length - 1;

  const hasFullPage = Boolean(item.fullPageDataUrl);
  dom.lightboxToggleBar.style.display = hasFullPage ? 'flex' : 'none';

  if (hasFullPage) {
    dom.lightboxPageImg.src = item.fullPageDataUrl;
    const rect = item.highlightRect;
    if (rect) {
      const sev = rect.severity || item.docStatus || 'amber';
      dom.lightboxHighlightRect.className = `highlight-rect ${sev}`;
      dom.lightboxHighlightRect.style.left = `${rect.leftPct}%`;
      dom.lightboxHighlightRect.style.top = `${rect.topPct}%`;
      dom.lightboxHighlightRect.style.width = `${rect.widthPct}%`;
      dom.lightboxHighlightRect.style.height = `${rect.heightPct}%`;
      dom.lightboxHighlightRect.style.display = 'block';
      dom.lightboxHighlightTag.textContent = rect.label || 'Flagged spot';
    } else {
      dom.lightboxHighlightRect.style.display = 'none';
    }
  } else {
    dom.lightboxPageImg.src = '';
    dom.lightboxHighlightRect.style.display = 'none';
  }

  const defaultMode = hasFullPage
    ? typeof window !== 'undefined' && window.innerWidth < 720
      ? 'page'
      : 'both'
    : 'crop';
  applyLightboxViewMode(state.lightboxViewMode || defaultMode);
}

function openLightbox(dataUrl, label, meta = null) {
  const all = collectAllPacketCrops();
  let startIdx = -1;
  if (meta && meta.docId !== undefined) {
    startIdx = all.findIndex((it) => it.docId === meta.docId && it.cropIndex === meta.cropIndex);
  }
  if (startIdx >= 0) {
    state.lightboxItems = all;
    state.lightboxIndex = startIdx;
  } else {
    state.lightboxItems = [
      {
        fileName: 'Document Preview',
        docStatus: 'amber',
        label: label || 'Preview',
        note: meta?.crop?.note || '',
        dataUrl,
        fullPageDataUrl: meta?.crop?.fullPageDataUrl || '',
        highlightRect: meta?.crop?.highlightRect || null
      }
    ];
    state.lightboxIndex = 0;
  }
  const hasFullPage = Boolean(state.lightboxItems[state.lightboxIndex]?.fullPageDataUrl);
  state.lightboxViewMode = hasFullPage
    ? typeof window !== 'undefined' && window.innerWidth < 720
      ? 'page'
      : 'both'
    : 'crop';
  renderActiveLightboxItem();
  dom.lightboxModal.classList.add('open');
}

function closeLightbox() {
  dom.lightboxModal.classList.remove('open');
  dom.lightboxImg.src = '';
  dom.lightboxPageImg.src = '';
}

/* ---------------------------------------------------------------
   One-Page Cover Sheet Modal (Printable & Copyable)
--------------------------------------------------------------- */
function getCurrentCoverSheetData() {
  return buildCoverSheetData({
    mode: state.activeMode,
    datasetTitle: state.datasetTitle,
    reviewerName: state.coverReviewerName,
    timestamp: new Date(),
    packetDocs: state.packetDocs,
    checklistStatus: state.checklistStatus,
    invoiceRows: state.invoiceRows,
    priceJumpThresholdPct: state.prefs.priceJumpThresholdPct
  });
}

function renderCoverSheet() {
  const data = getCurrentCoverSheetData();
  const root = dom.coverSheetContent;
  clear(root);

  root.appendChild(
    el('div', { className: 'cover-sheet-header' }, [
      el('div', null, [
        el('h3', { className: 'cover-sheet-title' }, data.title),
        el('div', { className: 'cover-sheet-meta' }, `${data.modeLabel} • Generated ${data.timestamp}`),
        data.reviewerName
          ? el('div', { className: 'cover-sheet-meta' }, `Reviewer: ${data.reviewerName}`)
          : null
      ]),
      el('span', { className: 'badge' }, 'Pre-Flight Cover Sheet')
    ])
  );

  root.appendChild(
    el('div', { className: 'cover-kpi-grid' }, [
      el('div', { className: 'cover-kpi' }, [
        el('div', { className: 'cover-kpi-label' }, data.totalLabel),
        el('div', { className: 'cover-kpi-val' }, String(data.totalCount))
      ]),
      el('div', { className: 'cover-kpi green' }, [
        el('div', { className: 'cover-kpi-label' }, 'Ready (Green)'),
        el('div', { className: 'cover-kpi-val' }, String(data.counts.green))
      ]),
      el('div', { className: 'cover-kpi amber' }, [
        el('div', { className: 'cover-kpi-label' }, 'Needs Look (Amber)'),
        el('div', { className: 'cover-kpi-val' }, String(data.counts.amber))
      ]),
      el('div', { className: 'cover-kpi red' }, [
        el('div', { className: 'cover-kpi-label' }, 'Held Back (Red)'),
        el('div', { className: 'cover-kpi-val' }, String(data.counts.red))
      ])
    ])
  );

  root.appendChild(
    el('div', { className: 'cover-impact-box' }, [
      el('div', null, data.impactLine),
      data.impactSubline
        ? el('div', { style: 'font-size:0.78rem;font-weight:500;color:#475569;margin-top:2px;' }, data.impactSubline)
        : null
    ])
  );

  if (data.rows && data.rows.length > 0) {
    const tbl = el('table', { className: 'cover-table' });
    tbl.appendChild(
      el('thead', null, [
        el('tr', null, [
          el('th', null, state.activeMode === 'packet' ? 'Checklist / Document' : 'Flagged Row'),
          el('th', null, 'Type'),
          el('th', null, 'Status'),
          el('th', null, 'Details / File')
        ])
      ])
    );
    const tbody = el('tbody');
    data.rows.forEach((r) => {
      const badgeCls = r.status === 'green' ? 'green' : r.status === 'amber' ? 'amber' : r.status === 'red' ? 'red' : '';
      tbody.appendChild(
        el('tr', null, [
          el('td', null, r.name),
          el('td', null, r.required),
          el('td', null, el('span', { className: `badge ${badgeCls}` }, r.statusLabel)),
          el('td', null, r.detail || '—')
        ])
      );
    });
    tbl.appendChild(tbody);
    root.appendChild(el('div', { className: 'table-scroll' }, [tbl]));
  } else {
    root.appendChild(
      el('p', { style: 'font-size:0.86rem;color:#15803d;font-weight:700;' }, 'All clear — no unresolved Amber or Red items remaining.')
    );
  }

  root.appendChild(el('p', { className: 'cover-disclaimer' }, data.disclaimer));
}

function openCoverSheetModal() {
  dom.coverReviewerInput.value = state.coverReviewerName;
  renderCoverSheet();
  openModal(dom.coverSheetModal);
}

/* ---------------------------------------------------------------
   Customize Rules Modal (Settings Only — Zero File Storage)
--------------------------------------------------------------- */
function rerunInvoicesWithCurrentThreshold() {
  if (state.invoiceBaseRows.length === 0) return;
  const processed = processInvoiceRows(state.invoiceBaseRows, {
    priceJumpThresholdPct: state.prefs.priceJumpThresholdPct
  });
  state.invoiceRows = processed.rows;
  state.invoiceLogs = processed.logs;
  state.editingRowId = null;
  if (state.activeMode === 'invoice') renderWorkspace();
}

function rerunPacketWithCurrentChecklist() {
  if (state.packetDocs.length === 0) return;
  const uploadedOnly = state.packetDocs
    .filter((d) => !d.isMissingChecklistDoc)
    .map((d) => ({ ...d }));
  applyEvaluatedPacketState(uploadedOnly, 'Packet Check');
  state.emailCustomEdited = false;
  state.smsCustomEdited = false;
  if (state.activeMode === 'packet') renderWorkspace();
}

function renderRulesModal() {
  const isPacket = state.activeMode === 'packet';
  dom.rulesModalTitle.textContent = isPacket
    ? 'Customize Packet Checklist Rules'
    : 'Customize Invoice Rules';
  dom.rulesInvoiceSection.style.display = isPacket ? 'none' : 'block';
  dom.rulesPacketSection.style.display = isPacket ? 'block' : 'none';

  const t = state.prefs.priceJumpThresholdPct;
  dom.priceJumpRange.value = String(t);
  dom.priceJumpNumber.value = String(t);
  dom.priceJumpDisplay.textContent = `> ${t}%`;

  clear(dom.checklistEditorList);
  state.prefs.packetChecklistItems.forEach((item, idx) => {
    const enabledCheck = el('input', {
      type: 'checkbox',
      checked: item.enabled !== false,
      'aria-label': `Enable ${item.label}`
    });
    enabledCheck.addEventListener('change', () => {
      state.prefs.packetChecklistItems[idx].enabled = enabledCheck.checked;
      state.prefs = saveUserPreferences(state.prefs);
      renderRulesModal();
      rerunPacketWithCurrentChecklist();
    });

    const reqToggleBtn = el(
      'button',
      {
        type: 'button',
        className: `btn btn-sm ${item.required ? 'btn-amber-soft' : 'btn-secondary'}`,
        onClick: () => {
          state.prefs.packetChecklistItems[idx].required = !item.required;
          state.prefs = saveUserPreferences(state.prefs);
          renderRulesModal();
          rerunPacketWithCurrentChecklist();
        }
      },
      item.required ? 'Required' : 'Optional'
    );

    const removeBtn = el(
      'button',
      {
        type: 'button',
        className: 'btn btn-secondary btn-sm',
        'aria-label': `Remove ${item.label}`,
        onClick: () => {
          state.prefs.packetChecklistItems.splice(idx, 1);
          state.prefs = saveUserPreferences(state.prefs);
          renderRulesModal();
          rerunPacketWithCurrentChecklist();
          showToast(`Removed "${item.shortLabel}" from checklist.`);
        }
      },
      'Remove'
    );

    dom.checklistEditorList.appendChild(
      el('div', { className: `checklist-editor-row${item.enabled === false ? ' disabled' : ''}` }, [
        el('label', { className: 'checklist-editor-label' }, [
          enabledCheck,
          el('span', null, item.label)
        ]),
        el('div', { className: 'checklist-editor-controls' }, [reqToggleBtn, removeBtn])
      ])
    );
  });
}

function applyPriceJumpThreshold(rawVal) {
  const next = clampPriceJumpThreshold(rawVal);
  state.prefs.priceJumpThresholdPct = next;
  state.prefs = saveUserPreferences(state.prefs);
  dom.priceJumpRange.value = String(next);
  dom.priceJumpNumber.value = String(next);
  dom.priceJumpDisplay.textContent = `> ${next}%`;
  setLandingMode(state.landingMode, false);
  rerunInvoicesWithCurrentThreshold();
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

async function handleCopySms() {
  if (!state.smsCustomEdited) refreshSmsDraftFromQueue();
  const ok = await copyTextToClipboard(dom.smsBodyTextarea.value);
  showToast(
    ok
      ? 'Text message copied! Paste into your messaging app.'
      : 'Could not copy automatically — select the text in Tab 3 to copy.'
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
dom.impactBannerActionBtn.addEventListener('click', () => {
  switchTab('third');
  dom.emailDraftView.scrollIntoView({ behavior: 'smooth', block: 'start' });
});
dom.followUpEmailBtn.addEventListener('click', () => {
  state.followUpChannel = 'email';
  syncFollowUpChannelUi();
});
dom.followUpSmsBtn.addEventListener('click', () => {
  state.followUpChannel = 'sms';
  if (!state.smsCustomEdited) refreshSmsDraftFromQueue();
  syncFollowUpChannelUi();
});
dom.copySmsBtn.addEventListener('click', handleCopySms);
dom.resetSmsDraftBtn.addEventListener('click', () => {
  state.smsCustomEdited = false;
  refreshSmsDraftFromQueue();
  showToast('Quick Text (SMS) refreshed from your current Review Queue.');
});
dom.smsBodyTextarea.addEventListener('input', () => {
  state.smsCustomEdited = true;
  updateSmsCharCount();
});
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
    if (!state.smsCustomEdited) refreshSmsDraftFromQueue();
  });
});

dom.emailBodyTextarea.addEventListener('input', () => {
  state.emailCustomEdited = true;
});

// Cover Sheet & Print Summary wiring
dom.coverSheetBtn.addEventListener('click', openCoverSheetModal);
dom.coverSheetCloseBtn.addEventListener('click', () => closeModal(dom.coverSheetModal));
dom.coverSheetModal.addEventListener('click', (e) => {
  if (e.target === dom.coverSheetModal) closeModal(dom.coverSheetModal);
});
dom.coverReviewerInput.addEventListener('input', () => {
  state.coverReviewerName = dom.coverReviewerInput.value;
  renderCoverSheet();
});
dom.copyCoverTextBtn.addEventListener('click', async () => {
  const txt = buildCoverSheetText(getCurrentCoverSheetData());
  const ok = await copyTextToClipboard(txt);
  showToast(ok ? 'Cover sheet summary copied as plain text!' : 'Could not copy automatically.');
});
dom.printCoverBtn.addEventListener('click', () => {
  renderCoverSheet();
  window.print();
});

// Customize Rules modal wiring
dom.customizeRulesBtn.addEventListener('click', () => {
  renderRulesModal();
  openModal(dom.rulesModal);
});
dom.rulesCloseBtn.addEventListener('click', () => closeModal(dom.rulesModal));
dom.rulesDoneBtn.addEventListener('click', () => closeModal(dom.rulesModal));
dom.rulesModal.addEventListener('click', (e) => {
  if (e.target === dom.rulesModal) closeModal(dom.rulesModal);
});
dom.priceJumpRange.addEventListener('input', () => applyPriceJumpThreshold(dom.priceJumpRange.value));
dom.priceJumpNumber.addEventListener('change', () => applyPriceJumpThreshold(dom.priceJumpNumber.value));
dom.addChecklistItemBtn.addEventListener('click', () => {
  const newItem = createCustomChecklistItem(
    dom.newChecklistItemInput.value,
    dom.newChecklistRequiredCheck.checked
  );
  if (!newItem) {
    showToast('Enter a document name first.');
    return;
  }
  state.prefs.packetChecklistItems.push(newItem);
  state.prefs = saveUserPreferences(state.prefs);
  dom.newChecklistItemInput.value = '';
  renderRulesModal();
  rerunPacketWithCurrentChecklist();
  showToast(`Added "${newItem.shortLabel}" to checklist.`);
});
dom.newChecklistItemInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    dom.addChecklistItemBtn.click();
  }
});
dom.resetRulesBtn.addEventListener('click', () => {
  state.prefs = resetUserPreferences();
  renderRulesModal();
  setLandingMode(state.landingMode, false);
  if (state.activeMode === 'invoice') rerunInvoicesWithCurrentThreshold();
  else rerunPacketWithCurrentChecklist();
  showToast('Rules reset to default settings.');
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

function openClickwrapGate({ appendMode = false, droppedFiles = null, openPicker = true, mode = null } = {}) {
  state.pendingGateAppend = appendMode;
  state.pendingGateMode = mode || (appendMode ? state.activeMode : state.landingMode);
  state.pendingGateFiles = droppedFiles ? Array.from(droppedFiles) : null;
  state.pendingGateOpenPicker = openPicker;
  dom.gateCheckNoPii.checked = false;
  dom.gateCheckTerms.checked = false;
  syncGateAcceptState();
  openModal(dom.clickwrapGateModal);
}

function cancelClickwrapGate(trySampleInstead = false) {
  const intendedMode = state.pendingGateMode || state.landingMode;
  state.pendingGateFiles = null;
  state.pendingGateOpenPicker = false;
  closeModal(dom.clickwrapGateModal);
  if (trySampleInstead) {
    if (intendedMode === 'packet') loadSamplePacket();
    else loadSampleInvoices();
  }
}

let pendingAppendMode = false;
let pendingExplicitMode = null;

function requestFilePicker(appendMode) {
  pendingAppendMode = appendMode;
  pendingExplicitMode = appendMode ? state.activeMode : state.landingMode;
  if (state.hasAcceptedGate) {
    dom.fileInput.click();
    return;
  }
  openClickwrapGate({ appendMode, droppedFiles: null, openPicker: true, mode: pendingExplicitMode });
}

function requestDroppedFiles(fileList, appendMode) {
  const targetMode = appendMode ? state.activeMode : state.landingMode;
  if (state.hasAcceptedGate) {
    handleFiles(fileList, appendMode, targetMode);
    return;
  }
  openClickwrapGate({ appendMode, droppedFiles: fileList, openPicker: false, mode: targetMode });
}

dom.useOwnFilesBtn.addEventListener('click', () => requestFilePicker(false));
dom.addFilesTopBtn.addEventListener('click', () => requestFilePicker(true));
dom.switchModeStartOverBtn.addEventListener('click', () => {
  const nextMode = state.activeMode === 'packet' ? 'invoice' : 'packet';
  setLandingMode(nextMode);
  returnHome();
});
dom.gateCheckNoPii.addEventListener('change', syncGateAcceptState);
dom.gateCheckTerms.addEventListener('change', syncGateAcceptState);

dom.gateAcceptBtn.addEventListener('click', () => {
  if (!(dom.gateCheckNoPii.checked && dom.gateCheckTerms.checked)) return;
  state.hasAcceptedGate = true;
  const queuedFiles = state.pendingGateFiles;
  const appendMode = state.pendingGateAppend;
  const targetMode = state.pendingGateMode || (appendMode ? state.activeMode : state.landingMode);
  const shouldOpenPicker = state.pendingGateOpenPicker;
  state.pendingGateFiles = null;
  state.pendingGateOpenPicker = false;
  closeModal(dom.clickwrapGateModal);

  if (queuedFiles && queuedFiles.length > 0) {
    handleFiles(queuedFiles, appendMode, targetMode);
  } else if (shouldOpenPicker) {
    pendingAppendMode = appendMode;
    pendingExplicitMode = targetMode;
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
    const mode = pendingExplicitMode || (pendingAppendMode ? state.activeMode : state.landingMode);
    if (state.hasAcceptedGate) {
      handleFiles(e.target.files, pendingAppendMode, mode);
    } else {
      openClickwrapGate({ appendMode: pendingAppendMode, droppedFiles: e.target.files, openPicker: false, mode });
      dom.fileInput.value = '';
    }
  }
});

// Lightbox view toggles, navigation & closing
dom.lightboxViewBothBtn.addEventListener('click', () => applyLightboxViewMode('both'));
dom.lightboxViewCropBtn.addEventListener('click', () => applyLightboxViewMode('crop'));
dom.lightboxViewPageBtn.addEventListener('click', () => applyLightboxViewMode('page'));
dom.lightboxPrevBtn.addEventListener('click', () => {
  if (state.lightboxIndex > 0) {
    state.lightboxIndex--;
    renderActiveLightboxItem();
  }
});
dom.lightboxNextBtn.addEventListener('click', () => {
  if (state.lightboxIndex < state.lightboxItems.length - 1) {
    state.lightboxIndex++;
    renderActiveLightboxItem();
  }
});
dom.lightboxCloseBtn.addEventListener('click', closeLightbox);
dom.lightboxModal.addEventListener('click', (e) => {
  if (e.target === dom.lightboxModal) closeLightbox();
});
document.addEventListener('keydown', (e) => {
  if (dom.lightboxModal.classList.contains('open')) {
    if (e.key === 'ArrowLeft' && state.lightboxIndex > 0) {
      state.lightboxIndex--;
      renderActiveLightboxItem();
      return;
    }
    if (e.key === 'ArrowRight' && state.lightboxIndex < state.lightboxItems.length - 1) {
      state.lightboxIndex++;
      renderActiveLightboxItem();
      return;
    }
  }
  if (e.key !== 'Escape') return;
  if (dom.termsModal.classList.contains('open')) {
    closeModal(dom.termsModal);
  } else if (dom.privacyModal.classList.contains('open')) {
    closeModal(dom.privacyModal);
  } else if (dom.coverSheetModal.classList.contains('open')) {
    closeModal(dom.coverSheetModal);
  } else if (dom.rulesModal.classList.contains('open')) {
    closeModal(dom.rulesModal);
  } else if (dom.clickwrapGateModal.classList.contains('open')) {
    cancelClickwrapGate(false);
  } else if (dom.lightboxModal.classList.contains('open')) {
    closeLightbox();
  }
});

// Initialize landing mode from URL query parameter (?mode=packet | ?mode=invoices)
function initModeFromUrl() {
  try {
    const params = new URLSearchParams(window.location.search);
    const m = (params.get('mode') || '').toLowerCase();
    if (m === 'invoices' || m === 'invoice' || m === 'sheets') {
      setLandingMode('invoice', false);
      return;
    }
  } catch {
    // Fallback to default packet mode
  }
  setLandingMode('packet', false);
}

initModeFromUrl();
