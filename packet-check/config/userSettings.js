/**
 * Lightweight user-preference store (settings ONLY — zero file storage).
 * Strictly stores:
 *   1. Numeric price-jump threshold (5%–50%, default 15%)
 *   2. Non-sensitive packet checklist labels, required flags, and enabled state
 *
 * NEVER stores uploaded files, row contents, reviewer names, emails, or personal data.
 */

import { INVOICE_SCHEMA, TEXAS_PACKET_CHECKLIST } from './checklists.js';

export const PREFERENCES_STORAGE_KEY = 'packetCheck.preferences.v1';
export const DEFAULT_PRICE_JUMP_THRESHOLD = INVOICE_SCHEMA.priceJumpThresholdPct;
export const MIN_PRICE_JUMP_THRESHOLD = 5;
export const MAX_PRICE_JUMP_THRESHOLD = 50;

export function clampPriceJumpThreshold(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return DEFAULT_PRICE_JUMP_THRESHOLD;
  return Math.min(MAX_PRICE_JUMP_THRESHOLD, Math.max(MIN_PRICE_JUMP_THRESHOLD, Math.round(num)));
}

function slugifyChecklistId(label) {
  const base = String(label || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36);
  return base ? `custom-${base}` : `custom-item-${Date.now().toString(36)}`;
}

function deriveKeywords(label) {
  const stopWords = new Set(['the', 'and', 'for', 'with', 'style', 'form', 'copy', 'page', 'doc', 'document']);
  const tokens = String(label || '')
    .toLowerCase()
    .split(/[^a-z0-9-]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 3 && !stopWords.has(t));
  const full = String(label || '').trim().toLowerCase();
  const list = full ? [full, ...tokens] : tokens;
  return [...new Set(list)].slice(0, 8);
}

export function cloneDefaultChecklistItems() {
  return TEXAS_PACKET_CHECKLIST.items.map((item) => ({
    ...item,
    keywords: Array.isArray(item.keywords) ? item.keywords.slice() : [],
    expectedSignatures: Array.isArray(item.expectedSignatures) ? item.expectedSignatures.slice() : [],
    isCustom: false,
    enabled: true
  }));
}

export function getDefaultPreferences() {
  return {
    priceJumpThresholdPct: DEFAULT_PRICE_JUMP_THRESHOLD,
    packetChecklistItems: cloneDefaultChecklistItems()
  };
}

function sanitizeChecklistItem(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const label = String(raw.label || '').trim().slice(0, 120);
  if (!label) return null;
  const defaultMatch = TEXAS_PACKET_CHECKLIST.items.find((d) => d.id === raw.id);
  const id = String(raw.id || '').trim() || slugifyChecklistId(label);
  const shortLabel = String(raw.shortLabel || label).trim().slice(0, 60);
  const required = Boolean(raw.required);
  const enabled = raw.enabled === undefined ? true : Boolean(raw.enabled);
  const keywords =
    Array.isArray(raw.keywords) && raw.keywords.length > 0
      ? raw.keywords.map((k) => String(k || '').trim().toLowerCase()).filter(Boolean).slice(0, 12)
      : defaultMatch
      ? defaultMatch.keywords.slice()
      : deriveKeywords(label);

  return {
    id,
    label,
    shortLabel,
    required,
    enabled,
    isCustom: defaultMatch ? false : Boolean(raw.isCustom ?? true),
    keywords,
    expectedSignatures:
      Array.isArray(raw.expectedSignatures)
        ? raw.expectedSignatures.map((s) => String(s || '').trim()).filter(Boolean)
        : defaultMatch
        ? defaultMatch.expectedSignatures.slice()
        : ['Signature'],
    guidance:
      typeof raw.guidance === 'string' && raw.guidance.trim()
        ? raw.guidance.trim().slice(0, 240)
        : defaultMatch?.guidance || 'Confirm this document is uploaded, complete, and properly signed.'
  };
}

function getSafeLocalStorage() {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

export function loadUserPreferences() {
  const defaults = getDefaultPreferences();
  const storage = getSafeLocalStorage();
  if (!storage) return defaults;

  try {
    const rawText = storage.getItem(PREFERENCES_STORAGE_KEY);
    if (!rawText) return defaults;
    const parsed = JSON.parse(rawText);
    if (!parsed || typeof parsed !== 'object') return defaults;

    const priceJumpThresholdPct = clampPriceJumpThreshold(parsed.priceJumpThresholdPct);
    const items = Array.isArray(parsed.packetChecklistItems)
      ? parsed.packetChecklistItems.map(sanitizeChecklistItem).filter(Boolean)
      : [];

    return {
      priceJumpThresholdPct,
      packetChecklistItems: items.length > 0 ? items : defaults.packetChecklistItems
    };
  } catch {
    return defaults;
  }
}

export function saveUserPreferences(prefs) {
  const sanitized = {
    priceJumpThresholdPct: clampPriceJumpThreshold(prefs?.priceJumpThresholdPct),
    packetChecklistItems: Array.isArray(prefs?.packetChecklistItems)
      ? prefs.packetChecklistItems.map(sanitizeChecklistItem).filter(Boolean)
      : cloneDefaultChecklistItems()
  };

  // Strict allowlist: never serialize unexpected keys into localStorage
  const storage = getSafeLocalStorage();
  if (storage) {
    try {
      storage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify(sanitized));
    } catch {
      // Ignore quota/private-mode storage errors silently
    }
  }
  return sanitized;
}

export function resetUserPreferences() {
  const storage = getSafeLocalStorage();
  if (storage) {
    try {
      storage.removeItem(PREFERENCES_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }
  return getDefaultPreferences();
}

export function createCustomChecklistItem(label, required = true) {
  const cleanLabel = String(label || '').trim().slice(0, 120);
  if (!cleanLabel) return null;
  const baseId = slugifyChecklistId(cleanLabel);
  return {
    id: `${baseId}-${Math.random().toString(36).slice(2, 6)}`,
    label: cleanLabel,
    shortLabel: cleanLabel.length > 36 ? `${cleanLabel.slice(0, 33)}...` : cleanLabel,
    required: Boolean(required),
    enabled: true,
    isCustom: true,
    expectedSignatures: ['Signature'],
    keywords: deriveKeywords(cleanLabel),
    guidance: 'Confirm this document is uploaded, complete, and properly signed.'
  };
}

/**
 * Returns a checklist object compatible with evaluatePacket(),
 * containing only enabled items.
 */
export function buildEffectiveChecklist(packetChecklistItems) {
  const source =
    Array.isArray(packetChecklistItems) && packetChecklistItems.length > 0
      ? packetChecklistItems
      : cloneDefaultChecklistItems();
  return {
    ...TEXAS_PACKET_CHECKLIST,
    items: source.filter((item) => item.enabled !== false)
  };
}
