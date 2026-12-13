// ─── utils/farmerStorage.ts ──────────────────────────────────────────────────
// Centralized Farmer Directory Service & Storage Layer for Smart Kissan.
//
// BUSINESS RULES:
//  1. Every farmer has a unique UUID (v4).
//  2. Farmer names can be duplicated (different farmers with the same name).
//  3. Father's name and mobile number are mandatory for NEW registrations.
//  4. Mobile numbers must be globally unique across different Farmer IDs.
//  5. One farmer can have at most one farmer code.
//  6. One farmer code can belong to multiple farmers (shared family/satta codes).
//  7. Village is optional.
//  8. Historical farmers may have missing father's name, mobile number, or code.
//  9. Changing an existing code requires explicit confirmation (never silent overwrite).
// 10. Indian mobile numbers are normalized to 10 digits before comparison.

import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';

import {
  Farmer,
  FarmerIdentityStatus,
  CreateFarmerInput,
  CreateHistoricalFarmerInput,
  UpdateFarmerInput,
  MobileUniquenessResult,
  FarmerDirectoryStats,
  FarmerTicketSummary,
  SeparateFarmerResult,
  MergeFarmersResult,
  Ticket,
  FarmerProfile,
} from '../types';
import { sanitizeFarmerCode, sanitizeName } from './inputSanitizers';
import { matchesSearchQuery } from './transliterate';
import { getAllSeasons } from './season';

// ─── Storage Key ─────────────────────────────────────────────────────────────

export const FARMERS_MASTER_KEY = '@cane_farmers_master';

// ─── In-Memory Cache & Indexes (PERF-01) ─────────────────────────────────────
// Keyed by exact raw JSON string from AsyncStorage so any external storage
// write or test reset automatically invalidates the cache without stale reads.
let _lastRawFarmersJson: string | null | undefined = undefined;
let _farmersCache: Farmer[] | null = null;
let _farmersById: Map<string, Farmer> = new Map();
let _farmersByCode: Map<string, Farmer[]> = new Map();

const buildFarmerIndexes = (farmers: Farmer[]): void => {
  const byId = new Map<string, Farmer>();
  const byCode = new Map<string, Farmer[]>();
  for (const f of farmers) {
    byId.set(f.id, f);
    if (f.farmerCode) {
      const codeKey = sanitizeFarmerCode(f.farmerCode).trim().toLowerCase();
      if (codeKey) {
        const list = byCode.get(codeKey);
        if (list) {
          list.push(f);
        } else {
          byCode.set(codeKey, [f]);
        }
      }
    }
  }
  _farmersById = byId;
  _farmersByCode = byCode;
};

/**
 * Clears the in-memory farmer directory cache and indexes.
 */
export const invalidateFarmersCache = (): void => {
  _lastRawFarmersJson = undefined;
  _farmersCache = null;
  _farmersById = new Map();
  _farmersByCode = new Map();
};

// ─── Error Classes ───────────────────────────────────────────────────────────

/**
 * Thrown when attempting to register or update a farmer with a mobile number
 * that is already registered to another farmer.
 */
export class DuplicateMobileError extends Error {
  readonly code = 'DUPLICATE_MOBILE' as const;
  readonly existingFarmer: Farmer;
  readonly normalizedMobile: string;

  constructor(existingFarmer: Farmer, normalizedMobile: string, message?: string) {
    super(
      message ||
        `मोबाइल नंबर ${formatMobileDisplay(normalizedMobile)} पहले से किसान "${existingFarmer.name}" (सट्टा: ${
          existingFarmer.farmerCode || 'N/A'
        }) के नाम दर्ज है।`
    );
    this.name = 'DuplicateMobileError';
    this.existingFarmer = existingFarmer;
    this.normalizedMobile = normalizedMobile;
  }
}

/**
 * Thrown when attempting to modify an existing farmer code without
 * explicit confirmation (`confirmed: true` or `confirmCodeChange: true`).
 */
export class FarmerCodeChangeConfirmationRequiredError extends Error {
  readonly code = 'CODE_CHANGE_CONFIRMATION_REQUIRED' as const;
  readonly currentCode: string;
  readonly newCode: string;
  readonly farmer: Farmer;

  constructor(farmer: Farmer, currentCode: string, newCode: string, message?: string) {
    super(
      message ||
        `किसान "${farmer.name}" का किसान कोड ${currentCode} से बदलकर ${newCode} करने के लिए स्पष्ट पुष्टि (Confirmation) आवश्यक है।`
    );
    this.name = 'FarmerCodeChangeConfirmationRequiredError';
    this.farmer = farmer;
    this.currentCode = currentCode;
    this.newCode = newCode;
  }
}

/**
 * Thrown for missing required fields or invalid formats.
 */
export class FarmerValidationError extends Error {
  readonly code = 'FARMER_VALIDATION_ERROR' as const;
  readonly field: string;

  constructor(field: string, message: string) {
    super(message);
    this.name = 'FarmerValidationError';
    this.field = field;
  }
}

/**
 * Thrown when attempting to merge two farmers that have conflicting farmer codes
 * or conflicting mobile numbers without an explicit resolution.
 */
export class FarmerMergeConflictError extends Error {
  readonly code = 'MERGE_CONFLICT' as const;
  readonly field: 'farmerCode' | 'mobileNumber';
  readonly sourceValue?: string;
  readonly targetValue?: string;

  constructor(
    field: 'farmerCode' | 'mobileNumber',
    message: string,
    sourceValue?: string,
    targetValue?: string
  ) {
    super(message);
    this.name = 'FarmerMergeConflictError';
    this.field = field;
    this.sourceValue = sourceValue;
    this.targetValue = targetValue;
  }
}

// ─── UUID Generator ──────────────────────────────────────────────────────────

/**
 * Generates an RFC4122-compliant UUIDv4 string.
 * Uses native expo-crypto when available, with a robust fallback.
 */
export const generateFarmerId = (): string => {
  try {
    if (typeof Crypto.randomUUID === 'function') {
      const id = Crypto.randomUUID();
      if (id && id.length === 36) return id;
    }
  } catch {
    /* Fall through to RFC4122 v4 generator */
  }

  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
};

// ─── Indian Mobile Number Normalization & Helpers ─────────────────────────────

/**
 * Normalizes an Indian mobile number into a clean 10-digit ASCII string:
 *  - Converts Devanagari numerals (०-९) to ASCII (0-9)
 *  - Strips spaces, dashes, dots, parentheses, and leading symbols
 *  - Strips '+91', '91', or leading '0'
 *  - Validates that the number has exactly 10 digits and starts with 6, 7, 8, or 9
 *
 * Returns exactly 10 digits (e.g. "9876543210") or `null` if invalid.
 */
export const normalizeIndianMobile = (raw?: string | null): string | null => {
  if (!raw) return null;
  let s = String(raw).trim();
  if (!s) return null;

  // 1. Convert Devanagari numerals to ASCII
  const devanagariDigits = ['०', '१', '२', '३', '४', '५', '६', '७', '८', '९'];
  for (let i = 0; i <= 9; i++) {
    s = s.replace(new RegExp(devanagariDigits[i], 'g'), String(i));
  }

  // 2. Remove all formatting punctuation (spaces, dashes, parentheses, dots, slashes)
  s = s.replace(/[\s\-\(\)\.\/\\]/g, '');

  // 3. Remove leading '+'
  if (s.startsWith('+')) {
    s = s.substring(1);
  }

  // 4. Handle leading '91' country code or '0' trunk prefix
  // Case A: 13 digits starting with 910 (e.g. +91 09876543210)
  if (s.startsWith('910') && s.length === 13) {
    s = s.substring(3);
  }
  // Case B: 12 digits starting with 91 (e.g. +919876543210 or 919876543210)
  else if (s.startsWith('91') && s.length === 12) {
    s = s.substring(2);
  }
  // Case C: 11 digits starting with 0 (e.g. 09876543210)
  else if (s.startsWith('0') && s.length === 11) {
    s = s.substring(1);
  }

  // 5. Must be exactly 10 digits starting with 6, 7, 8, or 9
  if (/^[6-9]\d{9}$/.test(s)) {
    return s;
  }

  return null;
};

/**
 * Checks whether the input string represents a valid Indian mobile number.
 */
export const isValidIndianMobile = (raw?: string | null): boolean => {
  return normalizeIndianMobile(raw) !== null;
};

/**
 * Formats a 10-digit mobile number for clean Hindi/English display.
 * e.g., "9876543210" -> "+91 98765 43210"
 */
export const formatMobileDisplay = (raw?: string | null): string => {
  const norm = normalizeIndianMobile(raw);
  if (!norm) return raw ? String(raw).trim() : '';
  return `+91 ${norm.slice(0, 5)} ${norm.slice(5)}`;
};

/**
 * Sanitizes village name (removes dangerous chars, max 80 chars).
 */
export const sanitizeVillage = (val?: string | null): string => {
  if (!val) return '';
  return val.replace(/[^a-zA-Z\u0900-\u097F0-9\s,\.-]/g, '').trim().slice(0, 80);
};

/**
 * Resolves an optional field value for `updateFarmer`:
 * - Non-empty `nextValue` -> trimmed value
 * - Empty `nextValue` when `previousValue` existed -> `''` (explicitly clear)
 * - Empty `nextValue` when `previousValue` was absent -> `undefined` (omitted / no-op)
 */
export const resolveOptionalFieldUpdate = (
  nextValue?: string | null,
  previousValue?: string | null
): string | undefined => {
  const next = nextValue ? nextValue.trim() : '';
  if (next) return next;
  const prev = previousValue ? previousValue.trim() : '';
  return prev ? '' : undefined;
};

// ─── Concurrency Lock for Atomic Writes ───────────────────────────────────────

let _writeLock: Promise<void> = Promise.resolve();

/**
 * Serializes top-level storage mutations in strict FIFO order.
 * Nested callers that already hold the lock must use `*Unlocked` helpers
 * instead of re-entering `withWriteLock`.
 */
const withWriteLock = <T>(fn: () => Promise<T>): Promise<T> => {
  const next = _writeLock.then(fn, fn);
  _writeLock = next.then(
    () => undefined,
    () => undefined
  );
  return next;
};

// ─── Core Storage Functions ──────────────────────────────────────────────────

/**
 * Compute the canonical `FarmerIdentityStatus` for a farmer record:
 *  - 'verified' (सत्यापित): `name` + `fatherName` + (`mobileNumber` OR non-duplicate `farmerCode`)
 *    - If `farmerCode` is shared with another mobile-less farmer and `mobileNumber` is missing,
 *      remains 'incomplete' until mobile or a distinct code is added.
 *  - 'incomplete' (अधूरा): `name` + at least one of (`fatherName`, `mobileNumber`, `farmerCode`),
 *    but does not meet the 'verified' requirement.
 *  - 'provisional' (अनंतिम): only `name` (`fatherName`, `mobileNumber`, and `farmerCode` all missing).
 */
export const computeFarmerIdentityStatus = (
  farmer: Pick<Farmer, 'id' | 'name' | 'fatherName' | 'mobileNumber' | 'farmerCode'>,
  allFarmers: Pick<Farmer, 'id' | 'farmerCode' | 'mobileNumber'>[] = []
): FarmerIdentityStatus => {
  const hasName = Boolean(sanitizeName(farmer.name || '').trim());
  if (!hasName) return 'provisional';

  const hasFather = Boolean(sanitizeName(farmer.fatherName || '').trim());
  const cleanCode = sanitizeFarmerCode(farmer.farmerCode || '').trim().toLowerCase();
  const hasCode = Boolean(cleanCode);
  const hasMobile = Boolean(
    normalizeIndianMobile(farmer.mobileNumber) || (farmer.mobileNumber || '').trim()
  );

  const hasOtherMobilelessFarmerWithSameCode =
    hasCode &&
    allFarmers.some(other => {
      if (other.id === farmer.id || !other.farmerCode) return false;
      const otherCode = sanitizeFarmerCode(other.farmerCode).trim().toLowerCase();
      if (otherCode !== cleanCode) return false;
      const otherHasMobile = Boolean(
        normalizeIndianMobile(other.mobileNumber) || (other.mobileNumber || '').trim()
      );
      return !otherHasMobile;
    });

  if (hasFather && (hasMobile || (hasCode && !hasOtherMobilelessFarmerWithSameCode))) {
    return 'verified';
  }

  if (hasFather || hasMobile || hasCode) {
    return 'incomplete';
  }

  return 'provisional';
};

/**
 * Re-evaluates all stored farmers' `identityStatus` using `computeFarmerIdentityStatus`
 * and persists only if any record's status changed.
 */
export const reconcileFarmerIdentityStatuses = async (): Promise<number> => {
  return withWriteLock(async () => {
    const farmers = await getAllFarmers();
    if (farmers.length === 0) return 0;

    // Build O(N) count of mobile-less farmers per normalized farmerCode so
    // status reconciliation runs in O(N) instead of O(N^2).
    const mobilelessCountByCode = new Map<string, number>();
    for (const f of farmers) {
      if (!f.farmerCode) continue;
      const codeKey = sanitizeFarmerCode(f.farmerCode).trim().toLowerCase();
      if (!codeKey) continue;
      const hasMobile = Boolean(
        normalizeIndianMobile(f.mobileNumber) || (f.mobileNumber || '').trim()
      );
      if (!hasMobile) {
        mobilelessCountByCode.set(codeKey, (mobilelessCountByCode.get(codeKey) || 0) + 1);
      }
    }

    let updatedCount = 0;
    const updated = farmers.map(f => {
      const hasName = Boolean(sanitizeName(f.name || '').trim());
      let nextStatus: FarmerIdentityStatus;
      if (!hasName) {
        nextStatus = 'provisional';
      } else {
        const hasFather = Boolean(sanitizeName(f.fatherName || '').trim());
        const cleanCode = sanitizeFarmerCode(f.farmerCode || '').trim().toLowerCase();
        const hasCode = Boolean(cleanCode);
        const hasMobile = Boolean(
          normalizeIndianMobile(f.mobileNumber) || (f.mobileNumber || '').trim()
        );
        const totalMobilelessWithCode = hasCode ? (mobilelessCountByCode.get(cleanCode) || 0) : 0;
        const hasOtherMobileless = hasCode && (totalMobilelessWithCode - (!hasMobile ? 1 : 0)) > 0;

        if (hasFather && (hasMobile || (hasCode && !hasOtherMobileless))) {
          nextStatus = 'verified';
        } else if (hasFather || hasMobile || hasCode) {
          nextStatus = 'incomplete';
        } else {
          nextStatus = 'provisional';
        }
      }

      if (f.identityStatus !== nextStatus) {
        updatedCount++;
        return { ...f, identityStatus: nextStatus };
      }
      return f;
    });

    if (updatedCount > 0) {
      await persistFarmers(updated);
    }
    return updatedCount;
  });
};

/**
 * Retrieve ALL farmers from the central directory.
 * Always returns an array (empty array if no farmers exist yet).
 */
export const getAllFarmers = async (): Promise<Farmer[]> => {
  try {
    const raw = await AsyncStorage.getItem(FARMERS_MASTER_KEY);
    if (raw === _lastRawFarmersJson && _farmersCache !== null) {
      return [..._farmersCache];
    }
    if (!raw) {
      _lastRawFarmersJson = raw;
      _farmersCache = [];
      _farmersById = new Map();
      _farmersByCode = new Map();
      return [];
    }
    const parsed = JSON.parse(raw);
    const list: Farmer[] = Array.isArray(parsed) ? parsed : [];
    _lastRawFarmersJson = raw;
    _farmersCache = list;
    buildFarmerIndexes(list);
    return [...list];
  } catch {
    return [];
  }
};

/**
 * Save the entire farmers array directly to AsyncStorage.
 * Internal helper wrapped in concurrency lock.
 */
const persistFarmers = async (farmers: Farmer[]): Promise<void> => {
  const json = JSON.stringify(farmers);
  await AsyncStorage.setItem(FARMERS_MASTER_KEY, json);
  _lastRawFarmersJson = json;
  _farmersCache = [...farmers];
  buildFarmerIndexes(_farmersCache);
};

/**
 * Retrieve a single farmer by their unique UUID.
 * Returns `null` if not found.
 */
export const getFarmerById = async (id: string): Promise<Farmer | null> => {
  if (!id) return null;
  await getAllFarmers();
  return _farmersById.get(id) || null;
};

/**
 * Normalizes a farmer name for similarity matching (lowercase, collapsed whitespace).
 */
const normalizeNameForSimilarity = (raw?: string | null): string => {
  if (!raw) return '';
  return String(raw)
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/[.,\-_/()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
};

const levenshteinDistance = (a: string, b: string): number => {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  const curr = new Array<number>(b.length + 1);

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
};

/**
 * Checks whether two farmer names are similar enough to be shown together
 * during parchi lookup (exact, prefix, token match, or small first-name typo).
 */
export const areFarmerNamesSimilar = (
  nameA?: string | null,
  nameB?: string | null
): boolean => {
  const a = normalizeNameForSimilarity(nameA);
  const b = normalizeNameForSimilarity(nameB);
  if (!a || !b) return false;

  if (a === b) return true;

  // Prefix match (e.g. "Ramesh" vs "Ramesh Kumar" or "Rameshwar")
  if (a.length >= 2 && b.length >= 2 && (a.startsWith(b) || b.startsWith(a))) {
    return true;
  }

  const tokensA = a.split(' ').filter(t => t.length >= 2);
  const tokensB = b.split(' ').filter(t => t.length >= 2);

  // Shorter single-word name matches a full token of the other (e.g. "Kumar" in "Ramesh Kumar")
  if (b.length >= 3 && !b.includes(' ') && tokensA.includes(b)) return true;
  if (a.length >= 3 && !a.includes(' ') && tokensB.includes(a)) return true;

  // First-token match, prefix, or minor typo (dist <= 1 for len>=4, dist <= 2 for len>=7)
  if (tokensA.length > 0 && tokensB.length > 0) {
    const firstA = tokensA[0];
    const firstB = tokensB[0];

    if (firstA === firstB) return true;
    if (
      firstA.length >= 3 &&
      firstB.length >= 3 &&
      (firstA.startsWith(firstB) || firstB.startsWith(firstA))
    ) {
      return true;
    }

    const minFirstLen = Math.min(firstA.length, firstB.length);
    const maxFirstDist = minFirstLen >= 7 ? 2 : minFirstLen >= 4 ? 1 : 0;
    if (maxFirstDist > 0 && levenshteinDistance(firstA, firstB) <= maxFirstDist) {
      return true;
    }
  }

  // Space-insensitive / full-name minor typo fallback (e.g. "RameshKumar" vs "Ramesh Kumar")
  const compactA = a.replace(/\s+/g, '');
  const compactB = b.replace(/\s+/g, '');
  if (compactA === compactB) return true;
  const minLen = Math.min(compactA.length, compactB.length);
  const maxDist = minLen >= 8 ? 2 : minLen >= 5 ? 1 : 0;
  if (maxDist > 0 && levenshteinDistance(compactA, compactB) <= maxDist) {
    return true;
  }

  return false;
};

/**
 * Parchi Farmer Lookup (Step 4 Section A):
 * Searches:
 *  1. All farmers already associated with the entered code.
 *  2. Farmers without a code whose name is similar to any farmer connected
 *     to the entered code, OR similar to the entered name.
 *  3. Exact normalized name matches across remaining farmers (when name is entered).
 */
export const lookupFarmersForParchi = async (criteria: {
  farmerCode?: string;
  name?: string;
}): Promise<Farmer[]> => {
  const allFarmers = await getAllFarmers();
  const cleanCode = criteria.farmerCode ? sanitizeFarmerCode(criteria.farmerCode).trim().toLowerCase() : '';
  const cleanName = normalizeNameForSimilarity(criteria.name);

  if (!cleanCode && !cleanName) return [];

  const matchedSet = new Map<string, Farmer>();
  const codeMatchedFarmers: Farmer[] = [];

  // 1. All farmers already associated with the entered code (O(1) via index)
  if (cleanCode) {
    const indexedMatches = _farmersByCode.get(cleanCode) || [];
    for (const f of indexedMatches) {
      matchedSet.set(f.id, f);
      codeMatchedFarmers.push(f);
    }
  }

  // 2. Farmers without a code whose name is similar to:
  //    (a) a farmer connected to the entered code, or (b) the entered name
  for (const f of allFarmers) {
    if (matchedSet.has(f.id)) continue;
    const hasNoCode = !f.farmerCode || !f.farmerCode.trim();
    if (!hasNoCode) continue;

    const matchesEnteredName = cleanName ? areFarmerNamesSimilar(f.name, cleanName) : false;
    const matchesCodeFarmerName = codeMatchedFarmers.some(cf =>
      areFarmerNamesSimilar(f.name, cf.name)
    );

    if (matchesEnteredName || matchesCodeFarmerName) {
      matchedSet.set(f.id, f);
    }
  }

  // 3. Exact normalized name matches across remaining farmers
  if (cleanName) {
    for (const f of allFarmers) {
      if (matchedSet.has(f.id)) continue;
      if (normalizeNameForSimilarity(f.name) === cleanName) {
        matchedSet.set(f.id, f);
      }
    }
  }

  return Array.from(matchedSet.values());
};

/**
 * Filter and rank an existing array of farmers by similarity to a typed name query.
 * Used for instant inline suggestions across all farmer & cane-owner inputs.
 */
export const filterSimilarFarmers = (farmers: Farmer[], query: string): Farmer[] => {
  const qNorm = normalizeNameForSimilarity(query);
  if (!qNorm) return [];

  const scored: { farmer: Farmer; score: number }[] = [];
  for (const f of farmers) {
    const fNameNorm = normalizeNameForSimilarity(f.name);
    const fFatherNorm = normalizeNameForSimilarity(f.fatherName);
    const fCodeNorm = f.farmerCode ? sanitizeFarmerCode(f.farmerCode).trim().toLowerCase() : '';

    if (fNameNorm === qNorm) {
      scored.push({ farmer: f, score: 100 });
    } else if (fNameNorm.startsWith(qNorm)) {
      scored.push({ farmer: f, score: 90 });
    } else if (fNameNorm.includes(qNorm)) {
      scored.push({ farmer: f, score: 80 });
    } else if (areFarmerNamesSimilar(f.name, query)) {
      scored.push({ farmer: f, score: 70 });
    } else if (matchesSearchQuery(f.name, query)) {
      scored.push({ farmer: f, score: 65 });
    } else if (fFatherNorm && fFatherNorm.includes(qNorm)) {
      scored.push({ farmer: f, score: 50 });
    } else if (matchesSearchQuery(f.fatherName, query)) {
      scored.push({ farmer: f, score: 45 });
    } else if (fCodeNorm && fCodeNorm.includes(qNorm)) {
      scored.push({ farmer: f, score: 40 });
    } else if (matchesSearchQuery(f.farmerCode, query)) {
      scored.push({ farmer: f, score: 35 });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.farmer.name.localeCompare(b.farmer.name));
  return scored.map(s => s.farmer);
};

export interface CodeOrMobileRequirementResult {
  valid: boolean;
  codeAlreadyExists: boolean;
  existingCodeFarmers: Farmer[];
  field?: 'farmerCode' | 'mobileNumber';
  error?: string;
}

/**
 * Business rule for farmer details & registration forms:
 *  - Either `farmerCode` OR `mobileNumber` is mandatory.
 *  - If `farmerCode` already exists on another farmer (excluding `excludeFarmerId`),
 *    then `mobileNumber` is mandatory.
 */
export const validateCodeOrMobileRequirement = async (
  farmerCode?: string,
  mobileNumber?: string,
  excludeFarmerId?: string
): Promise<CodeOrMobileRequirementResult> => {
  const cleanCode = farmerCode ? sanitizeFarmerCode(farmerCode).trim() : '';
  const cleanMobile = mobileNumber ? mobileNumber.trim() : '';

  const existingCodeFarmers = cleanCode
    ? (await getFarmersByCode(cleanCode)).filter(
        f => !excludeFarmerId || f.id !== excludeFarmerId
      )
    : [];
  const codeAlreadyExists = existingCodeFarmers.length > 0;

  if (!cleanCode && !cleanMobile) {
    return {
      valid: false,
      codeAlreadyExists: false,
      existingCodeFarmers: [],
      field: 'mobileNumber',
      error: 'किसान कोड या मोबाइल नंबर में से कम से कम एक भरना अनिवार्य है।',
    };
  }

  if (codeAlreadyExists && !cleanMobile) {
    return {
      valid: false,
      codeAlreadyExists: true,
      existingCodeFarmers,
      field: 'mobileNumber',
      error: `किसान कोड #${cleanCode} पहले से "${existingCodeFarmers[0].name}" के नाम दर्ज है, इसलिए मोबाइल नंबर भरना अनिवार्य है।`,
    };
  }

  return {
    valid: true,
    codeAlreadyExists,
    existingCodeFarmers,
  };
};

export interface ValidateFarmerForSaveResult {
  valid: boolean;
  farmer: Farmer | null;
  missingFields: ('name' | 'fatherName' | 'farmerCode' | 'mobileNumber')[];
  fieldErrors: {
    name?: string;
    fatherName?: string;
    farmerCode?: string;
    mobileNumber?: string;
  };
  message?: string;
}

/**
 * Validates that a selected Farmer record has all required, valid, and non-duplicate
 * details before saving a Parchi:
 *  - Name required
 *  - Father's name required
 *  - Either Farmer Code OR Mobile Number required
 *  - If Farmer Code already exists on another farmer, Mobile Number is mandatory
 *  - If Mobile Number is present, it must be valid 10-digit Indian mobile & globally unique
 */
export const validateFarmerForParchiSave = async (
  farmerId: string,
  overrides?: {
    name?: string;
    fatherName?: string;
    farmerCode?: string;
  }
): Promise<ValidateFarmerForSaveResult> => {
  const farmer = await getFarmerById(farmerId);
  if (!farmer) {
    return {
      valid: false,
      farmer: null,
      missingFields: ['name'],
      fieldErrors: { name: 'चयनित किसान डायरेक्टरी में नहीं मिला। कृपया पुनः चुनें।' },
      message: 'चयनित किसान डायरेक्टरी में नहीं मिला। कृपया पुनः चुनें।',
    };
  }

  const effectiveName = sanitizeName(overrides?.name ?? farmer.name ?? '').trim();
  const effectiveFather = sanitizeName(overrides?.fatherName ?? farmer.fatherName ?? '').trim();
  const effectiveCode = sanitizeFarmerCode(overrides?.farmerCode ?? farmer.farmerCode ?? '').trim();
  const effectiveMobile = (farmer.mobileNumber || '').trim();

  const missingFields: ('name' | 'fatherName' | 'farmerCode' | 'mobileNumber')[] = [];
  const fieldErrors: ValidateFarmerForSaveResult['fieldErrors'] = {};

  if (!effectiveName) {
    missingFields.push('name');
    fieldErrors.name = 'किसान का नाम आवश्यक है।';
  }

  if (!effectiveFather) {
    missingFields.push('fatherName');
    fieldErrors.fatherName = 'पिता का नाम आवश्यक है।';
  }

  const codeOrMobile = await validateCodeOrMobileRequirement(
    effectiveCode,
    effectiveMobile,
    farmer.id
  );
  if (!codeOrMobile.valid) {
    if (!effectiveCode && !effectiveMobile) {
      missingFields.push('farmerCode', 'mobileNumber');
      fieldErrors.farmerCode = 'कोड या मोबाइल आवश्यक है।';
      fieldErrors.mobileNumber = codeOrMobile.error;
    } else {
      missingFields.push('mobileNumber');
      fieldErrors.mobileNumber = codeOrMobile.error;
    }
  }

  if (effectiveMobile) {
    const mobRes = await validateMobileUniqueness(effectiveMobile, farmer.id);
    if (!mobRes.isUnique) {
      if (!missingFields.includes('mobileNumber')) missingFields.push('mobileNumber');
      fieldErrors.mobileNumber = mobRes.error || 'यह मोबाइल नंबर किसी अन्य किसान के नाम दर्ज है।';
    }
  }

  if (missingFields.length > 0) {
    const labels: string[] = [];
    if (fieldErrors.name) labels.push('किसान का नाम');
    if (fieldErrors.fatherName) labels.push('पिता का नाम');
    if (fieldErrors.farmerCode && fieldErrors.mobileNumber && !effectiveCode && !effectiveMobile) {
      labels.push('किसान कोड या मोबाइल नंबर');
    } else if (fieldErrors.mobileNumber) {
      labels.push('मोबाइल नंबर');
    }
    const firstErr =
      fieldErrors.mobileNumber ||
      fieldErrors.fatherName ||
      fieldErrors.name ||
      fieldErrors.farmerCode;

    return {
      valid: false,
      farmer,
      missingFields,
      fieldErrors,
      message: `किसान "${farmer.name}" के विवरण अधूरे/अमान्य हैं (${labels.join(', ')})।\n\n${firstErr}`,
    };
  }

  return {
    valid: true,
    farmer,
    missingFields: [],
    fieldErrors: {},
  };
};

/**
 * Search farmers by farmerCode (case-insensitive).
 *
 * NOTE: One farmer code can belong to MULTIPLE farmers.
 * Hence this function returns an array (`Farmer[]`).
 */
export const getFarmersByCode = async (farmerCode: string): Promise<Farmer[]> => {
  const cleanCode = sanitizeFarmerCode(farmerCode || '').trim().toLowerCase();
  if (!cleanCode) return [];

  const farmers = await getAllFarmers();
  return farmers.filter(
    f => f.farmerCode && sanitizeFarmerCode(f.farmerCode).trim().toLowerCase() === cleanCode
  );
};

/**
 * Find a farmer by mobile number (exact normalized match).
 * Since mobile numbers are globally unique across different Farmer IDs,
 * this returns at most one farmer (`Farmer | null`).
 */
export const getFarmerByMobile = async (mobileNumber: string): Promise<Farmer | null> => {
  const norm = normalizeIndianMobile(mobileNumber);
  if (!norm) return null;

  const farmers = await getAllFarmers();
  return farmers.find(f => f.mobileNumber === norm) || null;
};

/**
 * Validates mobile number uniqueness across the farmer database.
 * If `excludeFarmerId` is provided, that farmer's own record is excluded (used during edits).
 */
export const validateMobileUniqueness = async (
  mobileNumber: string,
  excludeFarmerId?: string
): Promise<MobileUniquenessResult> => {
  const trimmed = (mobileNumber || '').trim();
  if (!trimmed) {
    return { isUnique: true, normalizedMobile: null, existingFarmer: null };
  }

  const normalized = normalizeIndianMobile(trimmed);
  if (!normalized) {
    return {
      isUnique: false,
      normalizedMobile: null,
      existingFarmer: null,
      error: 'कृपया सही 10 अंकों का भारतीय मोबाइल नंबर दर्ज करें (उदा: 9876543210)।',
    };
  }

  const farmers = await getAllFarmers();
  const match = farmers.find(
    f => f.mobileNumber === normalized && (!excludeFarmerId || f.id !== excludeFarmerId)
  );

  if (match) {
    return {
      isUnique: false,
      normalizedMobile: normalized,
      existingFarmer: match,
      error: `मोबाइल नंबर ${formatMobileDisplay(normalized)} पहले से किसान "${match.name}" (सट्टा: ${
        match.farmerCode || 'N/A'
      }) के नाम दर्ज है।`,
    };
  }

  return {
    isUnique: true,
    normalizedMobile: normalized,
    existingFarmer: null,
  };
};

/**
 * Search farmers across multiple fields:
 *  - Name (case-insensitive substring)
 *  - Father's name (case-insensitive substring)
 *  - Village (case-insensitive substring)
 *  - Farmer Code (case-insensitive substring)
 *  - Mobile Number (digits match)
 */
export const searchFarmers = async (query: string): Promise<Farmer[]> => {
  const q = (query || '').trim().toLowerCase();
  const farmers = await getAllFarmers();
  if (!q) return farmers;

  const digitsQuery = q.replace(/\D/g, '');

  return farmers.filter(f => {
    const nameMatch = f.name.toLowerCase().includes(q);
    const fatherMatch = Boolean(f.fatherName && f.fatherName.toLowerCase().includes(q));
    const villageMatch = Boolean(f.village && f.village.toLowerCase().includes(q));
    const codeMatch = Boolean(f.farmerCode && f.farmerCode.toLowerCase().includes(q));
    const phoneMatch = Boolean(
      digitsQuery && f.mobileNumber && f.mobileNumber.includes(digitsQuery)
    );

    return nameMatch || fatherMatch || villageMatch || codeMatch || phoneMatch;
  });
};

// ─── Farmer Creation ─────────────────────────────────────────────────────────

export interface CreateFarmerOptions {
  /**
   * Set to `true` when migrating or restoring historical data where
   * fatherName or mobileNumber may be missing.
   * If `false` (default for new registrations), name, fatherName, and mobileNumber are strictly enforced.
   */
  isHistorical?: boolean;
}

/**
 * Register a new Farmer in the central directory.
 *
 * For NEW registrations (`isHistorical: false`):
 *  - `name`: REQUIRED
 *  - `fatherName`: REQUIRED
 *  - `mobileNumber`: REQUIRED and must be a valid, globally unique Indian mobile number
 *
 * For HISTORICAL records (`isHistorical: true`):
 *  - `name`: REQUIRED
 *  - `fatherName`: OPTIONAL
 *  - `mobileNumber`: OPTIONAL (if provided, must be unique)
 *
 * Throws `DuplicateMobileError` if the mobile number is already taken.
 * Throws `FarmerValidationError` if required fields are missing or invalid.
 */
/**
 * Unlocked implementation of farmer creation.
 * Caller MUST already hold `withWriteLock`.
 */
const createFarmerUnlocked = async (
  input: CreateFarmerInput | CreateHistoricalFarmerInput,
  options: CreateFarmerOptions = {}
): Promise<Farmer> => {
  const isHistorical = Boolean(options.isHistorical);

  // 1. Sanitize Inputs
  const cleanName = sanitizeName(input.name || '').trim();
  const cleanFather = input.fatherName ? sanitizeName(input.fatherName).trim() : '';
  const cleanVillage = input.village ? sanitizeVillage(input.village) : undefined;
  const cleanCode = input.farmerCode ? sanitizeFarmerCode(input.farmerCode).trim() : undefined;
  const cleanSociety = input.society ? input.society.trim().slice(0, 80) : undefined;

  // 2. Validate Name (always required)
  if (!cleanName) {
    throw new FarmerValidationError('name', 'किसान का नाम आवश्यक है।');
  }

  let normalizedMobile: string | undefined = undefined;

  if (!isHistorical) {
    // 3. New Registration validations:
    //    - fatherName is required
    //    - Either farmerCode OR mobileNumber is mandatory
    //    - If farmerCode already exists on another farmer, mobileNumber is mandatory
    if (!cleanFather) {
      throw new FarmerValidationError('fatherName', 'पिता का नाम आवश्यक है।');
    }

    const codeOrMobileRes = await validateCodeOrMobileRequirement(cleanCode, input.mobileNumber);
    if (!codeOrMobileRes.valid) {
      throw new FarmerValidationError(
        codeOrMobileRes.field || 'mobileNumber',
        codeOrMobileRes.error || 'किसान कोड या मोबाइल नंबर आवश्यक है।'
      );
    }

    if (input.mobileNumber && input.mobileNumber.trim()) {
      const mobileRes = await validateMobileUniqueness(input.mobileNumber);
      if (!mobileRes.isUnique) {
        if (mobileRes.existingFarmer && mobileRes.normalizedMobile) {
          throw new DuplicateMobileError(mobileRes.existingFarmer, mobileRes.normalizedMobile);
        }
        throw new FarmerValidationError(
          'mobileNumber',
          mobileRes.error || 'अमान्य मोबाइल नंबर दर्ज किया गया है।'
        );
      }
      normalizedMobile = mobileRes.normalizedMobile || undefined;
    }
  } else {
    // 4. Historical record: mobile is optional, but if provided must be unique
    if (input.mobileNumber && input.mobileNumber.trim()) {
      const mobileRes = await validateMobileUniqueness(input.mobileNumber);
      if (!mobileRes.isUnique && mobileRes.existingFarmer && mobileRes.normalizedMobile) {
        throw new DuplicateMobileError(mobileRes.existingFarmer, mobileRes.normalizedMobile);
      }
      normalizedMobile = mobileRes.normalizedMobile || undefined;
    }
  }

  // 5. Load existing farmers & Determine Identity Status
  const farmers = await getAllFarmers();
  const candidateId = (input as CreateHistoricalFarmerInput).id || generateFarmerId();
  const now = new Date().toISOString();
  const newFarmer: Farmer = {
    id: candidateId,
    name: cleanName,
    fatherName: cleanFather || undefined,
    mobileNumber: normalizedMobile,
    village: cleanVillage || undefined,
    farmerCode: cleanCode || undefined,
    society: cleanSociety || undefined,
    identityStatus:
      input.identityStatus ||
      computeFarmerIdentityStatus(
        {
          id: candidateId,
          name: cleanName,
          fatherName: cleanFather || undefined,
          mobileNumber: normalizedMobile,
          farmerCode: cleanCode || undefined,
        },
        farmers
      ),
    createdAt: (input as CreateHistoricalFarmerInput).createdAt || now,
    updatedAt: (input as CreateHistoricalFarmerInput).updatedAt || now,
  };

  // 6. Persist
  // In case of an ID collision (rare), update existing
  const existingIdx = farmers.findIndex(f => f.id === newFarmer.id);
  if (existingIdx >= 0) {
    farmers[existingIdx] = newFarmer;
  } else {
    farmers.unshift(newFarmer);
  }

  await persistFarmers(farmers);
  return newFarmer;
};

export const createFarmer = async (
  input: CreateFarmerInput | CreateHistoricalFarmerInput,
  options: CreateFarmerOptions = {}
): Promise<Farmer> => {
  return withWriteLock(() => createFarmerUnlocked(input, options));
};

// ─── Farmer Update ───────────────────────────────────────────────────────────

export interface UpdateFarmerOptions {
  /**
   * Must be set to `true` when changing an existing farmer's code from one
   * non-empty value to a different value. Prevents accidental/silent replacement.
   */
  confirmCodeChange?: boolean;
}

/**
 * Update an existing farmer by ID.
 *
 * Rules enforced:
 *  - Validates mobile uniqueness against other farmers (excluding this farmer's ID).
 *  - If farmerCode is being changed from an existing non-empty code to a different code,
 *    requires `options.confirmCodeChange === true`; otherwise throws `FarmerCodeChangeConfirmationRequiredError`.
 *  - Auto-updates `updatedAt`.
 *  - Auto-promotes status to 'verified' if all required fields (name, fatherName, mobile) are now present.
 */
export const updateFarmer = async (
  id: string,
  updates: UpdateFarmerInput,
  options: UpdateFarmerOptions = {}
): Promise<Farmer> => {
  return withWriteLock(async () => {
    const farmers = await getAllFarmers();
    const idx = farmers.findIndex(f => f.id === id);
    if (idx === -1) {
      throw new Error(`किसान (ID: ${id}) नहीं मिला।`);
    }

    const current = { ...farmers[idx] };

    // 1. Name update
    if (updates.name !== undefined) {
      const cleanName = sanitizeName(updates.name).trim();
      if (!cleanName) {
        throw new FarmerValidationError('name', 'किसान का नाम खाली नहीं हो सकता।');
      }
      current.name = cleanName;
    }

    // 2. Father Name update
    if (updates.fatherName !== undefined) {
      current.fatherName = updates.fatherName ? sanitizeName(updates.fatherName).trim() : undefined;
    }

    // 3. Village update
    if (updates.village !== undefined) {
      current.village = updates.village ? sanitizeVillage(updates.village) : undefined;
    }

    // 4. Society update
    if (updates.society !== undefined) {
      current.society = updates.society ? updates.society.trim().slice(0, 80) : undefined;
    }

    // 5. Mobile Number update
    if (updates.mobileNumber !== undefined) {
      const trimmedMobile = updates.mobileNumber ? updates.mobileNumber.trim() : '';
      if (!trimmedMobile) {
        current.mobileNumber = undefined;
      } else {
        const mobileRes = await validateMobileUniqueness(trimmedMobile, id);
        if (!mobileRes.isUnique) {
          if (mobileRes.existingFarmer && mobileRes.normalizedMobile) {
            throw new DuplicateMobileError(mobileRes.existingFarmer, mobileRes.normalizedMobile);
          }
          throw new FarmerValidationError(
            'mobileNumber',
            mobileRes.error || 'अमान्य मोबाइल नंबर दर्ज किया गया है।'
          );
        }
        current.mobileNumber = mobileRes.normalizedMobile || undefined;
      }
    }

    // 6. Farmer Code update & confirmation guard
    if (updates.farmerCode !== undefined) {
      const currentCode = (current.farmerCode || '').trim().toLowerCase();
      const newCleanCode = updates.farmerCode ? sanitizeFarmerCode(updates.farmerCode).trim() : '';
      const newCodeLower = newCleanCode.toLowerCase();

      // Check if changing an existing code to a different code
      if (currentCode && newCodeLower && currentCode !== newCodeLower) {
        if (!options.confirmCodeChange) {
          throw new FarmerCodeChangeConfirmationRequiredError(
            current,
            current.farmerCode || '',
            newCleanCode
          );
        }
      }

      current.farmerCode = newCleanCode || undefined;
    }

    // 7. Identity Status update / recalculation
    if (updates.identityStatus) {
      current.identityStatus = updates.identityStatus;
    } else {
      current.identityStatus = computeFarmerIdentityStatus(current, farmers);
    }

    current.updatedAt = new Date().toISOString();

    farmers[idx] = current;
    await persistFarmers(farmers);
    return current;
  });
};

// ─── Farmer Code Operations ──────────────────────────────────────────────────

/**
 * Associate a farmer code to a farmer.
 * If the farmer has no existing code, associates it directly.
 * If the farmer already has a code, delegates to `changeFarmerCode`
 * with confirmation check.
 */
export const associateFarmerCode = async (
  farmerId: string,
  farmerCode: string,
  options?: { confirmed?: boolean }
): Promise<Farmer> => {
  return updateFarmer(
    farmerId,
    { farmerCode },
    { confirmCodeChange: Boolean(options?.confirmed) }
  );
};

/**
 * Explicitly change a farmer's existing farmer code.
 * Requires `options.confirmed === true` when modifying an existing code.
 */
export const changeFarmerCode = async (
  farmerId: string,
  newFarmerCode: string,
  options?: { confirmed?: boolean }
): Promise<Farmer> => {
  return updateFarmer(
    farmerId,
    { farmerCode: newFarmerCode },
    { confirmCodeChange: Boolean(options?.confirmed) }
  );
};

// ─── Deletion & Batch Helpers ────────────────────────────────────────────────

/**
 * Delete a farmer by UUID.
 */
export const deleteFarmer = async (id: string): Promise<void> => {
  return withWriteLock(async () => {
    const farmers = await getAllFarmers();
    const filtered = farmers.filter(f => f.id !== id);
    await persistFarmers(filtered);
  });
};

/**
 * Batch create multiple historical farmer records atomically in a single write operation.
 * Used during Step 3 migration.
 */
export const batchCreateHistoricalFarmers = async (
  inputs: CreateHistoricalFarmerInput[]
): Promise<Farmer[]> => {
  if (!inputs.length) return [];

  return withWriteLock(async () => {
    const existingFarmers = await getAllFarmers();
    const existingById = new Map<string, Farmer>(existingFarmers.map(f => [f.id, f]));
    const existingMobiles = new Set<string>();

    existingFarmers.forEach(f => {
      if (f.mobileNumber) existingMobiles.add(f.mobileNumber);
    });

    const now = new Date().toISOString();
    const created: Farmer[] = [];
    const explicitStatusIds = new Set<string>();

    for (const input of inputs) {
      const cleanName = sanitizeName(input.name || '').trim();
      if (!cleanName) continue;

      const cleanFather = input.fatherName ? sanitizeName(input.fatherName).trim() : '';
      const cleanVillage = input.village ? sanitizeVillage(input.village) : undefined;
      const cleanCode = input.farmerCode ? sanitizeFarmerCode(input.farmerCode).trim() : undefined;
      const cleanSociety = input.society ? input.society.trim().slice(0, 80) : undefined;

      let normalizedMobile: string | undefined = undefined;
      if (input.mobileNumber) {
        const norm = normalizeIndianMobile(input.mobileNumber);
        if (norm && !existingMobiles.has(norm)) {
          normalizedMobile = norm;
          existingMobiles.add(norm);
        }
      }

      const farmerId = input.id || generateFarmerId();
      if (input.identityStatus) {
        explicitStatusIds.add(farmerId);
      }
      const farmer: Farmer = {
        id: farmerId,
        name: cleanName,
        fatherName: cleanFather || undefined,
        mobileNumber: normalizedMobile,
        village: cleanVillage || undefined,
        farmerCode: cleanCode || undefined,
        society: cleanSociety || undefined,
        identityStatus: input.identityStatus || 'incomplete',
        createdAt: input.createdAt || now,
        updatedAt: input.updatedAt || now,
      };

      existingById.set(farmer.id, farmer);
      created.push(farmer);
    }

    const mergedAll = Array.from(existingById.values());
    for (const farmer of created) {
      if (!explicitStatusIds.has(farmer.id)) {
        farmer.identityStatus = computeFarmerIdentityStatus(farmer, mergedAll);
      }
    }

    await persistFarmers(mergedAll);
    return created;
  });
};

/**
 * Clear all farmers from storage (strictly for unit tests).
 */
export const clearAllFarmersForTesting = async (): Promise<void> => {
  return withWriteLock(async () => {
    await AsyncStorage.removeItem(FARMERS_MASTER_KEY);
  });
};

// ─── Step 5: Directory Stats & Ticket Aggregations ───────────────────────────

/**
 * Compute counts of Total, Verified, Incomplete, and Provisional farmers.
 */
export const getFarmerStats = async (): Promise<FarmerDirectoryStats> => {
  const farmers = await getAllFarmers();
  let verified = 0;
  let incomplete = 0;
  let provisional = 0;

  for (const f of farmers) {
    if (f.identityStatus === 'verified') verified++;
    else if (f.identityStatus === 'incomplete') incomplete++;
    else provisional++;
  }

  return {
    total: farmers.length,
    verified,
    incomplete,
    provisional,
  };
};

/**
 * Scan all historical and current seasons to aggregate tickets and statistics
 * for a specific farmer UUID.
 */
export const getFarmerTicketSummary = async (farmerId: string): Promise<FarmerTicketSummary> => {
  const seasons = getAllSeasons();
  const parchiTickets: Ticket[] = [];
  const caneOwnerTickets: Ticket[] = [];
  let totalQuantity = 0;

  for (const season of seasons) {
    const key = `cane_tickets_${season.id}`;
    const raw = await AsyncStorage.getItem(key);
    if (!raw) continue;
    try {
      const tickets: Ticket[] = JSON.parse(raw);
      for (const t of tickets) {
        const isParchi = t.parchiFarmerId === farmerId || (!t.parchiFarmerId && t.farmerId === farmerId);
        const isCaneOwner = t.caneOwnerFarmerId === farmerId;
        const ticketWithSeason = t.seasonId ? t : { ...t, seasonId: season.id };

        if (isParchi) {
          parchiTickets.push(ticketWithSeason);
          totalQuantity += Number(t.quantity) || 0;
        }
        if (isCaneOwner) {
          caneOwnerTickets.push(ticketWithSeason);
        }
      }
    } catch {
      // Ignore parse error
    }
  }

  return {
    totalParchis: parchiTickets.length,
    totalQuantity: Math.round(totalQuantity * 100) / 100,
    historicalCaneOwnerRecords: caneOwnerTickets.length,
    parchiTickets,
    caneOwnerTickets,
  };
};

// ─── Step 5: Separate & Merge Operations ─────────────────────────────────────

/**
 * Separate incorrectly grouped records by detaching specified tickets to a new Farmer record.
 * Generates a new UUID for the new farmer and re-points the detached ticket references.
 */
export const separateFarmer = async (
  sourceFarmerId: string,
  ticketIdsToDetach: string[],
  newFarmerInput: CreateFarmerInput
): Promise<SeparateFarmerResult> => {
  return withWriteLock(async () => {
    const originalFarmer = await getFarmerById(sourceFarmerId);
    if (!originalFarmer) throw new Error('मूल किसान नहीं मिला।');

    // Create new separate farmer record using unlocked helper (already inside withWriteLock)
    const newFarmer = await createFarmerUnlocked(newFarmerInput);
    const targetTicketIds = new Set(ticketIdsToDetach);
    let detachedCount = 0;

    const seasons = getAllSeasons();
    for (const season of seasons) {
      const key = `cane_tickets_${season.id}`;
      const raw = await AsyncStorage.getItem(key);
      if (!raw) continue;
      let tickets: Ticket[] = [];
      try {
        tickets = JSON.parse(raw);
      } catch {
        continue;
      }
      let seasonModified = false;

      for (const t of tickets) {
        if (targetTicketIds.has(t.id)) {
          if (t.parchiFarmerId === sourceFarmerId || t.farmerId === sourceFarmerId) {
            t.parchiFarmerId = newFarmer.id;
            t.farmerId = newFarmer.id;
            t.name = newFarmer.name;
            if (newFarmer.fatherName) t.fatherName = newFarmer.fatherName;
            if (newFarmer.farmerCode) t.farmer_code = newFarmer.farmerCode;
            detachedCount++;
            seasonModified = true;
          }
          if (t.caneOwnerFarmerId === sourceFarmerId) {
            t.caneOwnerFarmerId = newFarmer.id;
            t.caneOwner = newFarmer.name;
            seasonModified = true;
          }
        }
      }

      if (seasonModified) {
        await AsyncStorage.setItem(key, JSON.stringify(tickets));
      }
    }

    return {
      originalFarmer,
      newFarmer,
      detachedCount,
    };
  });
};

/**
 * Merge two duplicate farmers into one target farmer after explicit confirmation.
 * Re-points all historical tickets from sourceFarmerId to targetFarmerId,
 * inherits missing fields, checks for code/mobile conflicts, and deletes the source record.
 */
export const mergeFarmers = async (
  sourceFarmerId: string,
  targetFarmerId: string,
  options?: { resolveCode?: string; resolveMobile?: string }
): Promise<MergeFarmersResult> => {
  return withWriteLock(async () => {
    if (sourceFarmerId === targetFarmerId) {
      throw new Error('एक ही किसान को खुद में मर्ज नहीं किया जा सकता।');
    }

    const farmers = await getAllFarmers();
    const sourceIdx = farmers.findIndex(f => f.id === sourceFarmerId);
    const targetIdx = farmers.findIndex(f => f.id === targetFarmerId);

    if (sourceIdx === -1 || targetIdx === -1) {
      throw new Error('मर्ज करने के लिए किसान नहीं मिला।');
    }

    const source = farmers[sourceIdx];
    const target = farmers[targetIdx];

    // 1. Check Farmer Code conflict
    let finalCode = target.farmerCode;
    if (
      source.farmerCode &&
      target.farmerCode &&
      source.farmerCode.trim().toLowerCase() !== target.farmerCode.trim().toLowerCase()
    ) {
      if (!options?.resolveCode) {
        throw new FarmerMergeConflictError(
          'farmerCode',
          `कोड का टकराव: स्रोत किसान का कोड (#${source.farmerCode}) और मुख्य किसान का कोड (#${target.farmerCode}) भिन्न हैं। कृपया तय करें कौन सा कोड रखना है।`,
          source.farmerCode,
          target.farmerCode
        );
      }
      finalCode = options.resolveCode;
    } else if (!target.farmerCode && source.farmerCode) {
      finalCode = source.farmerCode;
    }

    // 2. Check Mobile Number conflict
    let finalMobile = target.mobileNumber;
    if (source.mobileNumber && target.mobileNumber && source.mobileNumber !== target.mobileNumber) {
      if (!options?.resolveMobile) {
        throw new FarmerMergeConflictError(
          'mobileNumber',
          `मोबाइल नंबर का टकराव: स्रोत किसान (${source.mobileNumber}) और मुख्य किसान (${target.mobileNumber}) भिन्न हैं। कृपया तय करें कौन सा मोबाइल रखना है।`,
          source.mobileNumber,
          target.mobileNumber
        );
      }
      finalMobile = options.resolveMobile;
    } else if (!target.mobileNumber && source.mobileNumber) {
      finalMobile = source.mobileNumber;
    }

    // 3. Inherit missing details on target from source
    target.farmerCode = finalCode;
    target.mobileNumber = finalMobile;
    if (!target.fatherName && source.fatherName) {
      target.fatherName = source.fatherName;
    }
    if (!target.village && source.village) {
      target.village = source.village;
    }
    if (!target.society && source.society) {
      target.society = source.society;
    }

    // Recompute status after inheriting details (excluding source farmer being deleted)
    const remainingAfterMerge = farmers.filter(f => f.id !== sourceFarmerId);
    target.identityStatus = computeFarmerIdentityStatus(target, remainingAfterMerge);
    target.updatedAt = new Date().toISOString();

    // 4. Re-point all historical tickets from source to target
    let updatedTicketCount = 0;
    const seasons = getAllSeasons();
    for (const season of seasons) {
      const key = `cane_tickets_${season.id}`;
      const raw = await AsyncStorage.getItem(key);
      if (!raw) continue;
      let tickets: Ticket[] = [];
      try {
        tickets = JSON.parse(raw);
      } catch {
        continue;
      }
      let seasonModified = false;

      for (const t of tickets) {
        if (t.parchiFarmerId === sourceFarmerId || t.farmerId === sourceFarmerId) {
          t.parchiFarmerId = target.id;
          t.farmerId = target.id;
          updatedTicketCount++;
          seasonModified = true;
        }
        if (t.caneOwnerFarmerId === sourceFarmerId) {
          t.caneOwnerFarmerId = target.id;
          seasonModified = true;
        }
      }

      if (seasonModified) {
        await AsyncStorage.setItem(key, JSON.stringify(tickets));
      }
    }

    // 5. Update logged-in profile if pointing to source farmer
    try {
      const rawProfile = await AsyncStorage.getItem('@farmer_profile');
      if (rawProfile) {
        const prof = JSON.parse(rawProfile);
        if (prof.farmerId === sourceFarmerId) {
          prof.farmerId = target.id;
          await AsyncStorage.setItem('@farmer_profile', JSON.stringify(prof));
        }
      }
    } catch {
      // Ignore
    }

    // 6. Remove source farmer and save target
    const remainingFarmers = farmers.filter(f => f.id !== sourceFarmerId);
    const targetInRemaining = remainingFarmers.find(f => f.id === target.id);
    if (targetInRemaining) {
      Object.assign(targetInRemaining, target);
    }
    await persistFarmers(remainingFarmers);

    return {
      targetFarmer: target,
      updatedTicketCount,
    };
  });
};

// ─── Step 6: Logged-in App Owner Identity Helpers ─────────────────────────────

/**
 * Ensures the logged-in app owner's profile has a corresponding Farmer record
 * with a unique UUID in the Central Farmer Directory.
 * Matches an existing record by code or name/fatherName, or creates a new one.
 */
export const ensureAppOwnerFarmerId = async (
  profile: FarmerProfile
): Promise<FarmerProfile> => {
  let storedProfile: FarmerProfile | null = null;
  try {
    const raw = await AsyncStorage.getItem('@farmer_profile');
    if (raw) storedProfile = JSON.parse(raw);
  } catch {
    storedProfile = null;
  }

  const workingProfile: FarmerProfile = {
    ...(storedProfile || {}),
    ...profile,
    farmerId: profile.farmerId || storedProfile?.farmerId || undefined,
    fatherName:
      profile.fatherName !== undefined ? profile.fatherName : storedProfile?.fatherName,
    society: profile.society !== undefined ? profile.society : storedProfile?.society,
    phone: profile.phone !== undefined ? profile.phone : storedProfile?.phone,
  };

  if (workingProfile.farmerId) {
    const existing = await getFarmerById(workingProfile.farmerId);
    if (existing) {
      // Ensure @farmer_profile on disk retains the merged farmerId + metadata
      if (!storedProfile?.farmerId || storedProfile.farmerId !== workingProfile.farmerId) {
        try {
          await AsyncStorage.setItem('@farmer_profile', JSON.stringify(workingProfile));
        } catch {
          // Ignore
        }
      }
      return workingProfile;
    }
  }

  const cleanName = workingProfile.name?.trim();
  if (!cleanName) return workingProfile;

  const farmers = await getAllFarmers();
  const normName = cleanName.toLowerCase();
  const normFather = workingProfile.fatherName?.trim().toLowerCase() || '';
  const normCode = workingProfile.farmer_code?.trim().toLowerCase() || '';
  const normProfileMobile = normalizeIndianMobile(workingProfile.phone);

  // 1. Mobile number is globally unique across Farmer IDs (never use farmerCode alone)
  let found: Farmer | undefined = normProfileMobile
    ? farmers.find(f => f.mobileNumber === normProfileMobile)
    : undefined;

  // 2. Match by name (+ fatherName when available, using farmerCode only as a tie-breaker)
  if (!found) {
    const nameMatches = farmers.filter(f => {
      if (f.name.trim().toLowerCase() !== normName) return false;
      if (normFather && f.fatherName && f.fatherName.trim().toLowerCase() !== normFather) {
        return false;
      }
      if (normCode && f.farmerCode && f.farmerCode.trim().toLowerCase() !== normCode) {
        return false;
      }
      return true;
    });

    if (nameMatches.length === 1) {
      found = nameMatches[0];
    } else if (nameMatches.length > 1) {
      found =
        (normFather && normCode
          ? nameMatches.find(
              f =>
                f.fatherName?.trim().toLowerCase() === normFather &&
                f.farmerCode?.trim().toLowerCase() === normCode
            )
          : undefined) ||
        (normCode
          ? nameMatches.find(f => f.farmerCode?.trim().toLowerCase() === normCode)
          : undefined) ||
        (normFather
          ? nameMatches.find(f => f.fatherName?.trim().toLowerCase() === normFather)
          : undefined) ||
        nameMatches[0];
    }
  }

  if (found) {
    workingProfile.farmerId = found.id;
    try {
      await AsyncStorage.setItem('@farmer_profile', JSON.stringify(workingProfile));
    } catch {
      // Ignore
    }
    return workingProfile;
  }

  // Create a record for the app owner in the Central Farmer Directory
  try {
    const created = await createFarmer(
      {
        name: cleanName,
        fatherName: workingProfile.fatherName?.trim() || '',
        mobileNumber: normProfileMobile || undefined,
        farmerCode: workingProfile.farmer_code?.trim() || undefined,
        society: workingProfile.society?.trim() || undefined,
      },
      { isHistorical: true }
    );
    workingProfile.farmerId = created.id;
    try {
      await AsyncStorage.setItem('@farmer_profile', JSON.stringify(workingProfile));
    } catch {
      // Ignore
    }
  } catch (err) {
    console.warn('[ensureAppOwnerFarmerId] Failed to auto-create farmer record:', err);
  }

  return workingProfile;
};

// ─── Step 7: Backup & Restore Integration ─────────────────────────────────────

/**
 * Restore or merge farmers from a backup payload.
 *
 * Rules:
 *  - In 'replace' mode: validates and saves incoming farmers directly, ensuring mobile uniqueness.
 *  - In 'merge' mode:
 *      - Matches by UUID (`id`), does NOT create duplicate Farmer IDs.
 *      - Inherits missing fields on existing farmers.
 *      - Detects mobile number conflicts: if an incoming farmer's mobile is already taken
 *        by a different local farmer, clears/skips that mobile to prevent invariant violation.
 *      - Enforces one-code-per-farmer.
 *      - Does not drop historical records or farmer associations.
 */
export const restoreFarmersFromBackup = async (
  incomingFarmers: Farmer[],
  mode: 'merge' | 'replace'
): Promise<{ restoredCount: number; conflictCount: number }> => {
  if (!incomingFarmers || !Array.isArray(incomingFarmers)) {
    return { restoredCount: 0, conflictCount: 0 };
  }

  return withWriteLock(async () => {
    let conflictCount = 0;
    let restoredCount = 0;

    if (mode === 'replace') {
      const seenMobiles = new Set<string>();
      const sanitizedList: Farmer[] = [];

      for (const f of incomingFarmers) {
        if (!f.id || !f.name) continue;
        const copy = { ...f };
        if (copy.mobileNumber) {
          const norm = copy.mobileNumber.trim();
          if (seenMobiles.has(norm)) {
            copy.mobileNumber = undefined;
            conflictCount++;
          } else {
            seenMobiles.add(norm);
          }
        }
        sanitizedList.push(copy);
      }

      for (const f of sanitizedList) {
        f.identityStatus = computeFarmerIdentityStatus(f, sanitizedList);
      }

      await persistFarmers(sanitizedList);
      return { restoredCount: sanitizedList.length, conflictCount };
    }

    // Merge mode
    const localFarmers = await getAllFarmers();
    const localById = new Map<string, Farmer>(localFarmers.map(f => [f.id, f]));
    const localByMobile = new Map<string, Farmer>();

    localFarmers.forEach(f => {
      if (f.mobileNumber) localByMobile.set(f.mobileNumber, f);
    });

    const merged = [...localFarmers];

    for (const incoming of incomingFarmers) {
      if (!incoming.id || !incoming.name) continue;

      const existing = localById.get(incoming.id);
      if (!existing) {
        // Brand new farmer UUID
        const copy = { ...incoming };
        if (copy.mobileNumber) {
          const mob = copy.mobileNumber.trim();
          const conflictingFarmer = localByMobile.get(mob);
          if (conflictingFarmer && conflictingFarmer.id !== copy.id) {
            // Mobile conflict across distinct UUIDs!
            copy.mobileNumber = undefined;
            conflictCount++;
          } else {
            localByMobile.set(mob, copy);
          }
        }
        merged.push(copy);
        localById.set(copy.id, copy);
        restoredCount++;
      } else {
        // Existing farmer UUID: never duplicate UUID!
        let modified = false;
        if (!existing.fatherName && incoming.fatherName) {
          existing.fatherName = incoming.fatherName;
          modified = true;
        }
        if (!existing.farmerCode && incoming.farmerCode) {
          existing.farmerCode = incoming.farmerCode;
          modified = true;
        }
        if (!existing.village && incoming.village) {
          existing.village = incoming.village;
          modified = true;
        }
        if (!existing.society && incoming.society) {
          existing.society = incoming.society;
          modified = true;
        }
        if (!existing.mobileNumber && incoming.mobileNumber) {
          const mob = incoming.mobileNumber.trim();
          const conflictingFarmer = localByMobile.get(mob);
          if (conflictingFarmer && conflictingFarmer.id !== existing.id) {
            conflictCount++;
          } else {
            existing.mobileNumber = mob;
            localByMobile.set(mob, existing);
            modified = true;
          }
        }
        if (modified) {
          existing.updatedAt = new Date().toISOString();
          restoredCount++;
        }
      }
    }

    for (const f of merged) {
      f.identityStatus = computeFarmerIdentityStatus(f, merged);
    }

    await persistFarmers(merged);
    return { restoredCount, conflictCount };
  });
};


