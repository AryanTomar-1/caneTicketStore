import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import { getSelectedSeason, getCurrentStartYear, makeSeasonId, getAllSeasons, isArchivedSeason } from './season';
import { Ticket, TicketInput, Season, RecentFarmer, MillPaymentSettings, BackupPayload, FarmerProfile } from '../types';

// Re-export Central Farmer Directory storage & services
export * from './farmerStorage';
export * from './migration';

// ─── Storage keys ─────────────────────────────────────────────────────────────

const seasonKey = (seasonId: string) => `cane_tickets_${seasonId}`;
const RECENT_FARMERS_KEY = 'cane_recent_farmers';
const millPaymentKey = (seasonId: string) => `cane_mill_payment_${seasonId}`;
const caneRateKey = (seasonId: string) => `cane_rate_${seasonId}`;
const FARMER_PROFILE_KEY = '@farmer_profile';
const LAST_LOCAL_BACKUP_KEY = '@last_local_backup_filename';

// ─── ID generator ─────────────────────────────────────────────────────────────

let _fallbackIdCounter = 0;

export const generateId = (): string => {
  try {
    if (typeof Crypto.randomUUID === 'function') {
      const id = Crypto.randomUUID();
      if (id && id.length === 36) return id;
    }
  } catch {
    /* Fall through to Web Crypto or monotonic RFC4122 v4 fallback */
  }

  try {
    if (typeof globalThis !== 'undefined' && typeof globalThis.crypto?.randomUUID === 'function') {
      const id = globalThis.crypto.randomUUID();
      if (id && id.length === 36) return id;
    }
  } catch {
    /* Fall through to monotonic RFC4122 v4 fallback */
  }

  _fallbackIdCounter = (_fallbackIdCounter + 1) & 0xfff;
  const tsHex = Date.now().toString(16).slice(-8).padStart(8, '0');
  const cntHex = _fallbackIdCounter.toString(16).padStart(3, '0');
  return `${tsHex}-xxxx-4xxx-yxxx-xxxxxxxxx${cntHex}`.replace(/[xy]/g, c => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
};

const generateUniqueTicketId = (usedIds: Set<string>): string => {
  let candidate = generateId();
  while (usedIds.has(candidate)) {
    candidate = generateId();
  }
  usedIds.add(candidate);
  return candidate;
};

// ─── Format helper ────────────────────────────────────────────────────────────

export const formatDateTime = (isoString?: string): string => {
  if (!isoString) return '';
  try {
    const d = new Date(isoString);
    const day = String(d.getDate()).padStart(2, '0');
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
      'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const month = months[d.getMonth()];
    const year = d.getFullYear();
    const hrs = String(d.getHours()).padStart(2, '0');
    const min = String(d.getMinutes()).padStart(2, '0');
    return `${day} ${month} ${year}, ${hrs}:${min}`;
  } catch { return isoString; }
};

// ─── Read ─────────────────────────────────────────────────────────────────────

/** Get all tickets for a specific season by seasonId */
export const getTicketsBySeason = async (seasonId: string): Promise<Ticket[]> => {
  try {
    const data = await AsyncStorage.getItem(seasonKey(seasonId));
    return data ? JSON.parse(data) : [];
  } catch { return []; }
};

/** Get tickets for the currently SELECTED season */
export const getAllTickets = async (): Promise<Ticket[]> => {
  const seasonId = await getSelectedSeason();
  return getTicketsBySeason(seasonId);
};

/** Get tickets by farmer code across all seasons */
export const getTicketByFarmer_code = async (farmer_code: string): Promise<Ticket[]> => {
  const allSeasons: Season[] = getAllSeasons();
  const tickets: Ticket[] = [];
  for (const season of allSeasons) {
    const seasonId = makeSeasonId(season.startYear);
    const seasonTickets = await getTicketsBySeason(seasonId);
    tickets.push(...seasonTickets);
  }
  return tickets.filter(t =>
    t.farmer_code?.toLowerCase() === farmer_code.toLowerCase()
  );
};

/** Get unique names in selected season */
export const getUniqueNames = async (): Promise<string[]> => {
  const tickets = await getAllTickets();
  return [...new Set(tickets.map(t => t.name))].sort();
};

// ─── Recent Farmers ───────────────────────────────────────────────────────────

/** Return up to `limit` most recently used unique farmers */
export const getRecentFarmers = async (limit = 5): Promise<RecentFarmer[]> => {
  try {
    const raw = await AsyncStorage.getItem(RECENT_FARMERS_KEY);
    const farmers: RecentFarmer[] = raw ? JSON.parse(raw) : [];
    return farmers.slice(0, limit);
  } catch { return []; }
};

/** Upsert a farmer in the recent list — keeps list deduped and newest-first */
const upsertRecentFarmer = async (farmer: RecentFarmer): Promise<void> => {
  try {
    const raw = await AsyncStorage.getItem(RECENT_FARMERS_KEY);
    let farmers: RecentFarmer[] = raw ? JSON.parse(raw) : [];
    // Remove existing entry for same code
    farmers = farmers.filter(f => f.farmer_code !== farmer.farmer_code);
    // Add to front
    farmers.unshift(farmer);
    // Keep max 10 in storage (we return 5 to UI, keep 10 as buffer)
    await AsyncStorage.setItem(RECENT_FARMERS_KEY, JSON.stringify(farmers.slice(0, 10)));
  } catch { /* silent */ }
};

// ─── Duplicate check ──────────────────────────────────────────────────────────

export const checkDuplicate = async (
  name: string,
  date: string,
  excludeId?: string,
  farmerId?: string,
  seasonId?: string
): Promise<Ticket | null> => {
  const targetSeasonId = seasonId || (await getSelectedSeason());
  const tickets = await getTicketsBySeason(targetSeasonId);
  return tickets.find(t => {
    if (t.id === excludeId || t.date !== date) return false;
    const tFid = t.parchiFarmerId || t.farmerId;
    if (farmerId && tFid) {
      return tFid === farmerId;
    }
    return t.name.trim().toLowerCase() === name.trim().toLowerCase();
  }) ?? null;
};

// ─── Create (single) ──────────────────────────────────────────────────────────

/** Save ticket → stored under selected season key, also updates recent farmers */
export const saveTicket = async (ticket: TicketInput): Promise<Ticket> => {
  const seasonId = await getSelectedSeason();
  const existing = await getTicketsBySeason(seasonId);
  const usedIds = new Set(existing.map(t => t.id));

  const fid = ticket.parchiFarmerId || ticket.farmerId;

  const newTicket: Ticket = {
    ...ticket,
    id: generateUniqueTicketId(usedIds),
    farmerId: fid,
    parchiFarmerId: fid,
    caneOwnerFarmerId: ticket.caneOwnerFarmerId,
    seasonId,
    createdAt: new Date().toISOString(),
  };

  await AsyncStorage.setItem(
    seasonKey(seasonId),
    JSON.stringify([newTicket, ...existing])
  );

  // Update recent farmers
  await upsertRecentFarmer({
    farmer_code: ticket.farmer_code,
    name: ticket.name,
    fatherName: ticket.fatherName,
    lastUsedAt: new Date().toISOString(),
  });

  return newTicket;
};

// ─── Create (batch) ───────────────────────────────────────────────────────────

export interface BatchSaveInput {
  farmer_code: string;
  farmerId?: string;
  parchiFarmerId?: string;
  name: string;
  fatherName: string;
  slips: {
    date: string;
    caneOwner: string;
    caneOwnerFarmerId?: string;
    quantity: number;
    comment: string;
  }[];
}

/**
 * Save multiple slips for a single farmer atomically.
 * Returns array of saved Ticket objects.
 * Throws on storage error so caller can show a proper message.
 */
export const saveBatchTickets = async (input: BatchSaveInput): Promise<Ticket[]> => {
  if (!input.slips.length) throw new Error('कोई पर्ची नहीं जोड़ी गई।');

  const seasonId = await getSelectedSeason();
  const existing = await getTicketsBySeason(seasonId);
  const usedIds = new Set(existing.map(t => t.id));
  const now = new Date().toISOString();

  const fid = input.parchiFarmerId || input.farmerId;

  const newTickets: Ticket[] = input.slips.map(slip => ({
    id: generateUniqueTicketId(usedIds),
    farmer_code: input.farmer_code,
    farmerId: fid,
    parchiFarmerId: fid,
    caneOwnerFarmerId: slip.caneOwnerFarmerId,
    name: input.name,
    fatherName: input.fatherName,
    caneOwner: slip.caneOwner,
    date: slip.date,
    quantity: slip.quantity,
    comment: slip.comment,
    seasonId,
    createdAt: now,
  }));

  // Atomic write — prepend all new tickets at once
  await AsyncStorage.setItem(
    seasonKey(seasonId),
    JSON.stringify([...newTickets, ...existing])
  );

  // Update recent farmers once (latest slip's timestamp)
  await upsertRecentFarmer({
    farmer_code: input.farmer_code,
    name: input.name,
    fatherName: input.fatherName,
    lastUsedAt: now,
  });

  return newTickets;
};

// ─── Update ───────────────────────────────────────────────────────────────────

/** Update ticket in the specified season (defaults to selected season, with cross-season lookup fallback) */
export const updateTicket = async (
  id: string,
  updates: Partial<TicketInput>,
  seasonId?: string
): Promise<Ticket> => {
  let targetSeasonId = seasonId || (await getSelectedSeason());
  let existing = await getTicketsBySeason(targetSeasonId);
  let idx = existing.findIndex(t => t.id === id);

  if (idx === -1 && !seasonId) {
    const allSeasons = getAllSeasons();
    for (const s of allSeasons) {
      if (s.id === targetSeasonId) continue;
      const candidate = await getTicketsBySeason(s.id);
      const foundIdx = candidate.findIndex(t => t.id === id);
      if (foundIdx !== -1) {
        targetSeasonId = s.id;
        existing = candidate;
        idx = foundIdx;
        break;
      }
    }
  }

  if (idx === -1) throw new Error('टिकट नहीं मिला। कृपया पुनः प्रयास करें।');

  const updated: Ticket = {
    ...existing[idx],
    ...updates,
    seasonId: existing[idx].seasonId || targetSeasonId,
    updatedAt: new Date().toISOString(),
  };
  existing[idx] = updated;
  await AsyncStorage.setItem(seasonKey(targetSeasonId), JSON.stringify(existing));
  return updated;
};

// ─── Delete ───────────────────────────────────────────────────────────────────

/** Delete ticket from the specified season (defaults to selected season, with cross-season lookup fallback) */
export const deleteTicket = async (id: string, seasonId?: string): Promise<void> => {
  let targetSeasonId = seasonId || (await getSelectedSeason());
  let existing = await getTicketsBySeason(targetSeasonId);
  let hasTicket = existing.some(t => t.id === id);

  if (!hasTicket && !seasonId) {
    const allSeasons = getAllSeasons();
    for (const s of allSeasons) {
      if (s.id === targetSeasonId) continue;
      const candidate = await getTicketsBySeason(s.id);
      if (candidate.some(t => t.id === id)) {
        targetSeasonId = s.id;
        existing = candidate;
        hasTicket = true;
        break;
      }
    }
  }

  if (!hasTicket) return;

  await AsyncStorage.setItem(
    seasonKey(targetSeasonId),
    JSON.stringify(existing.filter(t => t.id !== id))
  );
};

// ─── Stats ────────────────────────────────────────────────────────────────────

export const getSeasonStats = async (seasonId: string) => {
  const tickets = await getTicketsBySeason(seasonId);
  return {
    totalTickets: tickets.length,
    totalQuantity: tickets.reduce((s, t) => s + (t.quantity || 0), 0),
    uniqueFarmers: new Set(tickets.map(t => t.farmer_code)).size,
  };
};

// ─── Mill Payment Date ─────────────────────────────────────────────────────────

/** Get the mill payment cutoff date for a season (returns null if not set) */
export const getMillPaymentSettings = async (seasonId: string): Promise<MillPaymentSettings | null> => {
  try {
    const raw = await AsyncStorage.getItem(millPaymentKey(seasonId));
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
};

/** Persist the mill payment cutoff date for a season */
export const setMillPaymentSettings = async (
  seasonId: string,
  settings: MillPaymentSettings
): Promise<void> => {
  await AsyncStorage.setItem(millPaymentKey(seasonId), JSON.stringify(settings));
};

/** Remove the mill payment date for a season */
export const clearMillPaymentSettings = async (seasonId: string): Promise<void> => {
  await AsyncStorage.removeItem(millPaymentKey(seasonId));
};

// ─── Cane Rate ───────────────────────────────────────────────────────────────

/** Get the configured cane rate for a season */
export const getCaneRate = async (seasonId: string): Promise<string> => {
  try {
    const raw = await AsyncStorage.getItem(caneRateKey(seasonId));
    return raw || '';
  } catch { return ''; }
};

/** Persist the configured cane rate for a season */
export const setCaneRate = async (seasonId: string, rate: string): Promise<void> => {
  try {
    if (!rate || !rate.trim()) {
      await AsyncStorage.removeItem(caneRateKey(seasonId));
    } else {
      await AsyncStorage.setItem(caneRateKey(seasonId), rate.trim());
    }
  } catch { /* silent */ }
};

import { getAllFarmers, restoreFarmersFromBackup } from './farmerStorage';
import { migrateHistoricalFarmerRecords } from './migration';

// ─── Backup & Restore ─────────────────────────────────────────────────────────

/** Export ALL seasons' data + Central Farmer Directory + profile + rates + schema version */
export const exportFullDatabase = async (): Promise<BackupPayload> => {
  const seasons = getAllSeasons();
  const farmers = await getAllFarmers();
  const profile = await getFarmerProfile();
  const verRaw = await AsyncStorage.getItem('@cane_schema_version');
  const schemaVersion = verRaw ? parseInt(verRaw, 10) : 2;

  const payload: BackupPayload = {
    version: 2,
    exportedAt: new Date().toISOString(),
    appName: 'SmartKissan',
    seasons: [],
    millPaymentSettings: {},
    caneRates: {},
    farmers,
    profile,
    schemaVersion,
  };

  for (const season of seasons) {
    const tickets = await getTicketsBySeason(season.id);
    payload.seasons.push({ seasonId: season.id, tickets });
    payload.millPaymentSettings[season.id] = await getMillPaymentSettings(season.id);
    const rate = await getCaneRate(season.id);
    if (rate) payload.caneRates![season.id] = rate;
  }

  return payload;
};

/** Validate and restore a backup JSON payload */
export type RestoreMode = 'merge' | 'replace';

export interface RestoreResult {
  addedCount: number;
  skippedCount: number;
  seasonCount: number;
  farmersRestored?: number;
  migratedAfterRestore?: boolean;
  conflictCount?: number;
}

export const importDatabase = async (
  raw: string,
  mode: RestoreMode
): Promise<RestoreResult> => {
  let payload: BackupPayload;
  try {
    payload = JSON.parse(raw);
  } catch {
    throw new Error('बैकअप फ़ाइल पढ़ने में त्रुटि। कृपया सही JSON फ़ाइल चुनें।');
  }

  // Basic schema validation: accept both legacy v1 and modern v2 backups
  if (
    payload.appName !== 'SmartKissan' ||
    (payload.version !== 1 && payload.version !== 2) ||
    !Array.isArray(payload.seasons)
  ) {
    throw new Error('यह SmartKissan बैकअप फ़ाइल नहीं है या फ़ाइल खराब है।');
  }

  let addedCount = 0;
  let skippedCount = 0;

  if (mode === 'replace') {
    const restoredSeasonIds = new Set(
      payload.seasons.map(s => s?.seasonId).filter((id): id is string => Boolean(id))
    );
    const allKeys = await AsyncStorage.getAllKeys();
    const staleKeys = allKeys.filter(key => {
      if (key.startsWith('cane_tickets_')) {
        return !restoredSeasonIds.has(key.slice('cane_tickets_'.length));
      }
      if (key.startsWith('cane_mill_payment_')) {
        return !restoredSeasonIds.has(key.slice('cane_mill_payment_'.length));
      }
      if (key.startsWith('cane_rate_')) {
        return !restoredSeasonIds.has(key.slice('cane_rate_'.length));
      }
      return false;
    });
    if (staleKeys.length > 0) {
      await AsyncStorage.multiRemove(staleKeys);
    }
  }

  for (const seasonData of payload.seasons) {
    const { seasonId, tickets } = seasonData;
    if (!seasonId || !Array.isArray(tickets)) continue;

    let existing: Ticket[] = [];
    if (mode === 'merge') {
      existing = await getTicketsBySeason(seasonId);
    }

    const existingIds = new Set(existing.map(t => t.id));
    const toAdd: Ticket[] = [];

    for (const ticket of tickets) {
      // Validate essential fields
      if (!ticket.id || !ticket.name || !ticket.date || !ticket.farmer_code) {
        skippedCount++;
        continue;
      }
      if (mode === 'merge' && existingIds.has(ticket.id)) {
        skippedCount++;
        continue;
      }
      toAdd.push(ticket);
    }

    const merged = mode === 'merge' ? [...toAdd, ...existing] : toAdd;
    await AsyncStorage.setItem(seasonKey(seasonId), JSON.stringify(merged));
    addedCount += toAdd.length;

    if (mode === 'replace') {
      const incomingMill = payload.millPaymentSettings?.[seasonId];
      if (incomingMill && incomingMill.paidUntilDate) {
        await setMillPaymentSettings(seasonId, incomingMill);
      } else {
        await clearMillPaymentSettings(seasonId);
      }

      const incomingRate = payload.caneRates?.[seasonId];
      await setCaneRate(seasonId, incomingRate || '');
    }
  }

  // Restore mill payment settings (in merge mode, preserve existing local settings unless unset)
  if (mode === 'merge' && payload.millPaymentSettings && typeof payload.millPaymentSettings === 'object') {
    for (const [seasonId, settings] of Object.entries(payload.millPaymentSettings)) {
      if (settings && settings.paidUntilDate) {
        const localMill = await getMillPaymentSettings(seasonId);
        if (!localMill) {
          await setMillPaymentSettings(seasonId, settings);
        }
      }
    }
  }

  // Restore cane rates (in merge mode, preserve existing local rates unless unset)
  if (mode === 'merge' && payload.caneRates && typeof payload.caneRates === 'object') {
    for (const [seasonId, rate] of Object.entries(payload.caneRates)) {
      if (rate) {
        const localRate = await getCaneRate(seasonId);
        if (!localRate) {
          await setCaneRate(seasonId, rate);
        }
      }
    }
  }

  // Restore or migrate Farmer Directory
  let farmersRestored = 0;
  let conflictCount = 0;
  let migratedAfterRestore = false;

  if (payload.farmers && Array.isArray(payload.farmers) && payload.farmers.length > 0) {
    // Modern v2 backup with Farmer Directory
    const res = await restoreFarmersFromBackup(payload.farmers, mode);
    farmersRestored = res.restoredCount;
    conflictCount = res.conflictCount;
  } else {
    if (mode === 'replace') {
      await AsyncStorage.removeItem('@cane_farmers_master');
    }
    // Legacy v1 backup without Farmer Directory: automatically migrate historical records!
    await migrateHistoricalFarmerRecords({ force: true });
    migratedAfterRestore = true;
  }

  // Restore profile if available
  if (payload.profile) {
    const currentProf = await getFarmerProfile();
    if (!currentProf.name || mode === 'replace') {
      await saveFarmerProfile(payload.profile, { replace: mode === 'replace' });
    }
  }

  // Restore schema version
  if (payload.schemaVersion) {
    await AsyncStorage.setItem('@cane_schema_version', String(payload.schemaVersion));
  }

  return {
    addedCount,
    skippedCount,
    seasonCount: payload.seasons.length,
    farmersRestored,
    migratedAfterRestore,
    conflictCount,
  };
};

// ─── Auto cleanup: remove empty expired season keys (> 4 years old) ──────────

export const cleanupOldSeasons = async (): Promise<void> => {
  try {
    const currentStart = getCurrentStartYear();
    const oldestAllowedStart = currentStart - 3;

    const allKeys = await AsyncStorage.getAllKeys();
    const seasonPrefix = 'cane_tickets_';
    const keysToDelete: string[] = [];

    for (const key of allKeys) {
      if (!key.startsWith(seasonPrefix)) continue;
      const id = key.slice(seasonPrefix.length);
      if (!/^\d{4}-\d{4}$/.test(id)) continue;

      const [startStr, endStr] = id.split('-');
      const startYear = parseInt(startStr, 10);
      const endYear = parseInt(endStr, 10);
      if (isNaN(startYear) || endYear !== startYear + 1 || startYear >= oldestAllowedStart) {
        continue;
      }

      // Never accidentally delete historical seasons that still contain tickets
      const raw = await AsyncStorage.getItem(key);
      if (!raw) {
        keysToDelete.push(key);
        continue;
      }
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length === 0) {
          keysToDelete.push(key);
        }
      } catch {
        // Leave unparseable data untouched rather than risking data loss
      }
    }

    if (keysToDelete.length > 0) {
      await AsyncStorage.multiRemove(keysToDelete);
    }
  } catch (err) {
    console.error('Cleanup error:', err);
  }
};

/**
 * Permanently deletes an archived season (>4 years old) from local storage
 * and returns the IDs of all deleted tickets so callers can record tombstones
 * and sync the deletion to Google Drive.
 * Refuses to delete any season within the current 4-year window.
 */
export const deleteArchivedSeason = async (
  seasonId: string
): Promise<{ deletedTicketIds: string[] }> => {
  if (!isArchivedSeason(seasonId)) {
    throw new Error('केवल 4 साल से पुराने (Archive) सत्र ही हटाए जा सकते हैं।');
  }

  const ticketsKey = seasonKey(seasonId);
  const rateKey = caneRateKey(seasonId);
  const millKey = millPaymentKey(seasonId);

  let deletedTicketIds: string[] = [];
  try {
    const raw = await AsyncStorage.getItem(ticketsKey);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        deletedTicketIds = parsed
          .map((t: any) => t?.id)
          .filter((id: any): id is string => typeof id === 'string' && id.length > 0);
      }
    }
  } catch {
    deletedTicketIds = [];
  }

  await AsyncStorage.multiRemove([ticketsKey, rateKey, millKey]);
  return { deletedTicketIds };
};

// ─── Farmer Profile Helpers ──────────────────────────────────────────────────

export const getFarmerProfile = async (): Promise<FarmerProfile> => {
  try {
    const raw = await AsyncStorage.getItem(FARMER_PROFILE_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    /* silent */
  }

  return {
    name: '',
    fatherName: '',
    farmer_code: '',
  };
};

export const saveFarmerProfile = async (
  profile: FarmerProfile,
  options?: { replace?: boolean }
): Promise<void> => {
  try {
    if (options?.replace) {
      await AsyncStorage.setItem(FARMER_PROFILE_KEY, JSON.stringify(profile));
      return;
    }

    const existing = await getFarmerProfile();
    const merged: FarmerProfile = {
      ...existing,
      ...profile,
      farmerId: profile.farmerId || existing.farmerId || undefined,
      fatherName:
        profile.fatherName !== undefined ? profile.fatherName : existing.fatherName,
      society: profile.society !== undefined ? profile.society : existing.society,
      phone: profile.phone !== undefined ? profile.phone : existing.phone,
    };
    await AsyncStorage.setItem(FARMER_PROFILE_KEY, JSON.stringify(merged));
  } catch {
    /* silent */
  }
};

// ─── Local Backup Helpers ────────────────────────────────────────────────────

export const getLastLocalBackupFilename = async (): Promise<string> => {
  try {
    const val = await AsyncStorage.getItem(LAST_LOCAL_BACKUP_KEY);
    return val || 'SmartKissan_Backup_Recent.json';
  } catch {
    return 'SmartKissan_Backup_Recent.json';
  }
};

export const setLastLocalBackupFilename = async (filename: string): Promise<void> => {
  try {
    await AsyncStorage.setItem(LAST_LOCAL_BACKUP_KEY, filename);
  } catch {
    /* silent */
  }
};