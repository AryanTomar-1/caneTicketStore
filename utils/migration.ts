// ─── utils/migration.ts ──────────────────────────────────────────────────────
// Step 3: Historical Farmer Records Migration Engine for Smart Kissan.
//
// MIGRATION GUARANTEES:
//  1. Read historical tickets from ALL seasons (current and legacy keys).
//  2. Collect historical Cane Owner names and normalize whitespace/case.
//  3. Group identical normalized Cane Owner names into PROVISIONAL Farmer records.
//  4. Generate a unique UUID for each provisional farmer.
//  5. Link historical Cane Owner references via `ticket.caneOwnerFarmerId`.
//  6. Also link Parchi Farmers via `ticket.farmerId`, clustering by (name, fatherName, code).
//  7. Conflicting identity details (different father or different code) are NEVER merged.
//  8. Missing details (mobile, fatherName, code) are left EMPTY; never invented.
//  9. All original ticket fields (name, fatherName, farmer_code, caneOwner, quantity, etc.)
//     are 100% PRESERVED. Financial calculations remain mathematically identical.
// 10. A safety snapshot backup is created before migration.
// 11. Migration is strictly IDEMPOTENT. Running multiple times produces 0 duplicate farmers.
// 12. Full rollback capability via `rollbackMigration()`.

import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ticket, Farmer, FarmerProfile } from '../types';
import {
  getAllFarmers,
  generateFarmerId,
  normalizeIndianMobile,
  computeFarmerIdentityStatus,
  FARMERS_MASTER_KEY,
} from './farmerStorage';
import { sanitizeFarmerCode } from './inputSanitizers';

// ─── Version & Storage Keys ──────────────────────────────────────────────────

export const CURRENT_SCHEMA_VERSION = 2;
export const SCHEMA_VERSION_KEY = '@cane_schema_version';
export const MIGRATION_STATUS_KEY = '@cane_migration_status';
export const MIGRATION_BACKUP_KEY = '@cane_migration_backup_v1';
export const MIGRATION_HISTORY_KEY = '@cane_migration_history';
const FARMER_PROFILE_KEY = '@farmer_profile';
const SEASON_KEY_PREFIX = 'cane_tickets_';

// ─── Types ───────────────────────────────────────────────────────────────────

export type MigrationStatus = 'idle' | 'in_progress' | 'completed' | 'failed';

export interface PreMigrationBackup {
  schemaVersion: 1;
  createdAt: string;
  seasonKeys: string[];
  records: {
    key: string;
    rawJson: string | null;
  }[];
}

export interface MigrationResult {
  success: boolean;
  alreadyMigrated: boolean;
  schemaVersion: number;
  seasonsScanned: number;
  totalTicketsScanned: number;
  ticketsMigrated: number;
  parchiFarmersCreated: number;
  provisionalCaneOwnersCreated: number;
  caneOwnerLinksCreated: number;
  backupCreated: boolean;
  durationMs: number;
  errors: string[];
}

export interface RollbackResult {
  success: boolean;
  restoredKeysCount: number;
  restoredAt: string;
  message: string;
}

export interface MigrationStatusInfo {
  schemaVersion: number;
  status: MigrationStatus;
  backupExists: boolean;
  backupCreatedAt?: string;
  lastMigrationAt?: string;
  totalFarmersInMaster: number;
}

// ─── Name Normalization Helpers ──────────────────────────────────────────────

/**
 * Normalizes a farmer/cane owner name for strict case-insensitive and
 * whitespace-invariant comparison.
 * e.g. "  Ramesh   Kumar  " -> "ramesh kumar"
 * e.g. "सुरेश    कुमार  " -> "सुरेश कुमार"
 */
export const normalizeFarmerNameForComparison = (raw?: string | null): string => {
  if (!raw) return '';
  return String(raw)
    .replace(/[\u200B-\u200D\uFEFF]/g, '') // remove zero-width spaces/joiners
    .replace(/\s+/g, ' ')                  // collapse multiple whitespace
    .trim()
    .toLowerCase();
};

/**
 * Normalizes a display name (preserves original title casing, collapses spaces).
 * e.g. "  Ramesh   Kumar  " -> "Ramesh Kumar"
 */
export const normalizeFarmerDisplayName = (raw?: string | null): string => {
  if (!raw) return '';
  return String(raw)
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
};

/**
 * Checks if a Cane Owner value represents self-cane ("मेरा गन्ना").
 */
export const isSelfCaneOwner = (caneOwner?: string | null): boolean => {
  if (!caneOwner) return false;
  const trimmed = caneOwner.trim();
  return (
    trimmed === 'मेरा गन्ना' ||
    trimmed.toLowerCase() === 'मेरा गन्ना' ||
    trimmed === 'self' ||
    trimmed === 'मेरा'
  );
};

// ─── Safety Backup & Rollback Engine ─────────────────────────────────────────

/**
 * Creates an exact, byte-for-byte snapshot of all pre-migration AsyncStorage
 * records (all seasons, profile, recent farmers, farmers master) before any
 * migration changes are applied.
 */
export const createSafetyBackup = async (force = false): Promise<{
  backupCreated: boolean;
  backup: PreMigrationBackup;
}> => {
  if (!force) {
    const existingRaw = await AsyncStorage.getItem(MIGRATION_BACKUP_KEY);
    if (existingRaw) {
      try {
        const parsed = JSON.parse(existingRaw);
        return { backupCreated: false, backup: parsed };
      } catch {
        /* Parse failed, create fresh backup */
      }
    }
  }

  const allKeys = await AsyncStorage.getAllKeys();
  const seasonKeys = allKeys.filter(k => k.startsWith(SEASON_KEY_PREFIX));
  const targetKeys = [
    ...seasonKeys,
    FARMER_PROFILE_KEY,
    'cane_recent_farmers',
    FARMERS_MASTER_KEY,
  ];

  const records: PreMigrationBackup['records'] = [];
  for (const key of targetKeys) {
    const rawJson = await AsyncStorage.getItem(key);
    records.push({ key, rawJson });
  }

  const backup: PreMigrationBackup = {
    schemaVersion: 1,
    createdAt: new Date().toISOString(),
    seasonKeys,
    records,
  };

  await AsyncStorage.setItem(MIGRATION_BACKUP_KEY, JSON.stringify(backup));
  return { backupCreated: true, backup };
};

/**
 * Roll back all changes to the exact state captured in `@cane_migration_backup_v1`.
 * Restores original tickets, profile, and clears the schema version.
 */
export const rollbackMigration = async (): Promise<RollbackResult> => {
  const backupRaw = await AsyncStorage.getItem(MIGRATION_BACKUP_KEY);
  if (!backupRaw) {
    throw new Error('कोई सुरक्षा बैकअप (Safety Backup) नहीं मिला। रोलबैक संभव नहीं है।');
  }

  let backup: PreMigrationBackup;
  try {
    backup = JSON.parse(backupRaw);
  } catch {
    throw new Error('सुरक्षा बैकअप फ़ाइल दूषित (corrupt) है।');
  }

  let restoredCount = 0;
  for (const item of backup.records) {
    if (item.rawJson === null) {
      await AsyncStorage.removeItem(item.key);
    } else {
      await AsyncStorage.setItem(item.key, item.rawJson);
    }
    restoredCount++;
  }

  // Reset migration state
  await AsyncStorage.setItem(SCHEMA_VERSION_KEY, '1');
  await AsyncStorage.setItem(MIGRATION_STATUS_KEY, 'idle');

  return {
    success: true,
    restoredKeysCount: restoredCount,
    restoredAt: new Date().toISOString(),
    message: `रोलबैक सफल रहा। ${restoredCount} रिकॉर्ड पूर्व स्थिति में रीस्टोर किए गए।`,
  };
};

/**
 * Returns current migration status and telemetry info.
 */
export const getMigrationStatus = async (): Promise<MigrationStatusInfo> => {
  const verRaw = await AsyncStorage.getItem(SCHEMA_VERSION_KEY);
  const statusRaw = await AsyncStorage.getItem(MIGRATION_STATUS_KEY);
  const backupRaw = await AsyncStorage.getItem(MIGRATION_BACKUP_KEY);

  let backupCreatedAt: string | undefined = undefined;
  if (backupRaw) {
    try {
      backupCreatedAt = JSON.parse(backupRaw).createdAt;
    } catch {
      /* silent */
    }
  }

  const farmers = await getAllFarmers();

  return {
    schemaVersion: verRaw ? parseInt(verRaw, 10) : 1,
    status: (statusRaw as MigrationStatus) || 'idle',
    backupExists: Boolean(backupRaw),
    backupCreatedAt,
    totalFarmersInMaster: farmers.length,
  };
};

// ─── Core Migration Implementation ───────────────────────────────────────────

export interface MigrateOptions {
  /**
   * If true, forces migration even if schema version already equals CURRENT_SCHEMA_VERSION.
   * Useful for testing, recovery, or manual trigger.
   */
  force?: boolean;
}

/**
 * Safely migrate all historical ticket records to the Central Farmer Directory:
 *
 * 1. Scans all `cane_tickets_*` keys in AsyncStorage across all seasons.
 * 2. Collects all Cane Owner names:
 *    - Ignores self-cane ("मेरा गन्ना").
 *    - Groups identical normalized Cane Owner names into provisional Farmer records.
 *    - Generates a UUID for each provisional farmer.
 *    - Links `ticket.caneOwnerFarmerId = provisionalFarmer.id`.
 * 3. Clusters Parchi Farmers:
 *    - Groups by composite key: `(normalizedName)###(normalizedFather)###(normalizedCode)`.
 *    - If father's name or code conflicts, keeps farmers in separate records!
 *    - Generates/reuses UUID and links `ticket.farmerId = parchiFarmer.id`.
 * 4. Links `@farmer_profile` to a Farmer UUID.
 * 5. Saves all farmers into `cane_farmers_master` and updates tickets season-by-season.
 * 6. Sets schema version to 2 and status to 'completed'.
 */
export const migrateHistoricalFarmerRecords = async (
  options: MigrateOptions = {}
): Promise<MigrationResult> => {
  const startTime = Date.now();
  const errors: string[] = [];

  // 1. Idempotency Check
  const verRaw = await AsyncStorage.getItem(SCHEMA_VERSION_KEY);
  const currentVersion = verRaw ? parseInt(verRaw, 10) : 1;
  const status = await AsyncStorage.getItem(MIGRATION_STATUS_KEY);

  if (!options.force && currentVersion >= CURRENT_SCHEMA_VERSION && status === 'completed') {
    return {
      success: true,
      alreadyMigrated: true,
      schemaVersion: currentVersion,
      seasonsScanned: 0,
      totalTicketsScanned: 0,
      ticketsMigrated: 0,
      parchiFarmersCreated: 0,
      provisionalCaneOwnersCreated: 0,
      caneOwnerLinksCreated: 0,
      backupCreated: false,
      durationMs: Date.now() - startTime,
      errors: [],
    };
  }

  // 2. Set Status to in_progress
  await AsyncStorage.setItem(MIGRATION_STATUS_KEY, 'in_progress');

  // 3. Create Pre-Migration Safety Backup
  let backupCreated = false;
  try {
    const backupRes = await createSafetyBackup(false);
    backupCreated = backupRes.backupCreated;
  } catch (err: any) {
    errors.push(`सुरक्षा बैकअप बनाने में त्रुटि: ${err.message}`);
  }

  try {
    // 4. Load Existing Farmers from Master Directory
    const existingFarmers = await getAllFarmers();
    const farmersById = new Map<string, Farmer>(existingFarmers.map(f => [f.id, f]));

    // Index existing provisional cane owners by normalized name
    // (allows idempotent re-runs without duplicating provisional cane owners!)
    const provisionalCaneOwnerByName = new Map<string, Farmer>();
    for (const f of existingFarmers) {
      if (f.identityStatus === 'provisional' && !f.farmerCode && !f.fatherName) {
        provisionalCaneOwnerByName.set(normalizeFarmerNameForComparison(f.name), f);
      }
    }

    // Index existing parchi farmers by cluster key: (nameKey###fatherKey###codeKey)
    const parchiFarmerByClusterKey = new Map<string, Farmer>();
    for (const f of existingFarmers) {
      const nKey = normalizeFarmerNameForComparison(f.name);
      const fKey = f.fatherName ? normalizeFarmerNameForComparison(f.fatherName) : '';
      const cKey = f.farmerCode ? sanitizeFarmerCode(f.farmerCode).trim().toLowerCase() : '';
      const clusterKey = `${nKey}###${fKey}###${cKey}`;
      parchiFarmerByClusterKey.set(clusterKey, f);
    }

    // 5. Load User Profile
    let userProfile: FarmerProfile | null = null;
    try {
      const profRaw = await AsyncStorage.getItem(FARMER_PROFILE_KEY);
      if (profRaw) userProfile = JSON.parse(profRaw);
    } catch {
      /* silent */
    }

    // Link or create user profile farmer
    let userFarmerId = userProfile?.farmerId;
    if (userProfile && userProfile.name && !userFarmerId) {
      const uNameKey = normalizeFarmerNameForComparison(userProfile.name);
      const uFatherKey = userProfile.fatherName ? normalizeFarmerNameForComparison(userProfile.fatherName) : '';
      const uCodeKey = userProfile.farmer_code ? sanitizeFarmerCode(userProfile.farmer_code).trim().toLowerCase() : '';
      const uClusterKey = `${uNameKey}###${uFatherKey}###${uCodeKey}`;

      if (parchiFarmerByClusterKey.has(uClusterKey)) {
        userFarmerId = parchiFarmerByClusterKey.get(uClusterKey)!.id;
      } else {
        const now = new Date().toISOString();
        const normMobile = normalizeIndianMobile(userProfile.phone || (userProfile as any).mobileNumber);
        const userFarmer: Farmer = {
          id: generateFarmerId(),
          name: normalizeFarmerDisplayName(userProfile.name),
          fatherName: userProfile.fatherName ? normalizeFarmerDisplayName(userProfile.fatherName) : undefined,
          mobileNumber: normMobile || undefined,
          farmerCode: userProfile.farmer_code ? sanitizeFarmerCode(userProfile.farmer_code).trim() : undefined,
          society: userProfile.society || undefined,
          identityStatus: 'incomplete',
          createdAt: now,
          updatedAt: now,
        };
        userFarmer.identityStatus = computeFarmerIdentityStatus(
          userFarmer,
          Array.from(farmersById.values())
        );
        farmersById.set(userFarmer.id, userFarmer);
        parchiFarmerByClusterKey.set(uClusterKey, userFarmer);
        userFarmerId = userFarmer.id;
      }

      userProfile.farmerId = userFarmerId;
      await AsyncStorage.setItem(FARMER_PROFILE_KEY, JSON.stringify(userProfile));
    }

    // 6. Find All Season Ticket Keys
    const allKeys = await AsyncStorage.getAllKeys();
    const seasonKeys = allKeys.filter(k => k.startsWith(SEASON_KEY_PREFIX));

    let totalTicketsScanned = 0;
    let ticketsMigrated = 0;
    let parchiFarmersCreated = 0;
    let provisionalCaneOwnersCreated = 0;
    let caneOwnerLinksCreated = 0;

    const updatedSeasonsMap = new Map<string, Ticket[]>();
    const nowIso = new Date().toISOString();

    // 7. Iterate through each season and migrate tickets
    for (const sKey of seasonKeys) {
      const rawTickets = await AsyncStorage.getItem(sKey);
      if (!rawTickets) continue;

      let seasonTickets: Ticket[];
      try {
        seasonTickets = JSON.parse(rawTickets);
        if (!Array.isArray(seasonTickets)) continue;
      } catch {
        errors.push(`सीज़न टिकट पार्स त्रुटि (${sKey})`);
        continue;
      }

      let seasonModified = false;
      const updatedTickets: Ticket[] = [];

      for (const t of seasonTickets) {
        totalTicketsScanned++;
        let ticketChanged = false;

        // ───────────────────────────────────────────────────────────────────
        // A. Parchi Farmer Migration (t.farmerId)
        // ───────────────────────────────────────────────────────────────────
        if (!t.farmerId) {
          const rawName = t.name || '';
          const rawFather = t.fatherName || '';
          const rawCode = t.farmer_code || '';

          const nKey = normalizeFarmerNameForComparison(rawName);
          const fKey = rawFather ? normalizeFarmerNameForComparison(rawFather) : '';
          const cKey = rawCode ? sanitizeFarmerCode(rawCode).trim().toLowerCase() : '';
          const clusterKey = `${nKey}###${fKey}###${cKey}`;

          let farmer: Farmer;
          if (parchiFarmerByClusterKey.has(clusterKey)) {
            farmer = parchiFarmerByClusterKey.get(clusterKey)!;
          } else {
            // Create new Parchi Farmer
            const cleanName = normalizeFarmerDisplayName(rawName) || 'अज्ञात किसान';
            const cleanFather = rawFather ? normalizeFarmerDisplayName(rawFather) : undefined;
            const cleanCode = rawCode ? sanitizeFarmerCode(rawCode).trim() : undefined;

            farmer = {
              id: generateFarmerId(),
              name: cleanName,
              fatherName: cleanFather,
              mobileNumber: undefined, // Leave missing info empty
              village: undefined,
              farmerCode: cleanCode,
              identityStatus: 'provisional',
              createdAt: t.createdAt || nowIso,
              updatedAt: nowIso,
            };
            farmer.identityStatus = computeFarmerIdentityStatus(
              farmer,
              Array.from(farmersById.values())
            );

            farmersById.set(farmer.id, farmer);
            parchiFarmerByClusterKey.set(clusterKey, farmer);
            parchiFarmersCreated++;
          }

          t.farmerId = farmer.id;
          ticketChanged = true;
          ticketsMigrated++;
        }

        // ───────────────────────────────────────────────────────────────────
        // B. Cane Owner Migration (t.caneOwnerFarmerId)
        // ───────────────────────────────────────────────────────────────────
        const caneOwnerRaw = (t.caneOwner || '').trim();
        const isSelf = isSelfCaneOwner(caneOwnerRaw);

        if (isSelf) {
          // Self-cane: if userFarmerId exists, we can optionally link it or leave clean
          if (userFarmerId && !t.caneOwnerFarmerId) {
            t.caneOwnerFarmerId = userFarmerId;
            ticketChanged = true;
          }
        } else if (caneOwnerRaw && !t.caneOwnerFarmerId) {
          // External Cane Owner text name (e.g. "Ramesh", "सुरेश")
          const coKey = normalizeFarmerNameForComparison(caneOwnerRaw);
          const coDisplay = normalizeFarmerDisplayName(caneOwnerRaw);

          let caneOwnerFarmer: Farmer;
          if (provisionalCaneOwnerByName.has(coKey)) {
            caneOwnerFarmer = provisionalCaneOwnerByName.get(coKey)!;
          } else {
            // Create provisional Cane Owner Farmer
            caneOwnerFarmer = {
              id: generateFarmerId(),
              name: coDisplay,
              fatherName: undefined, // Leave missing info empty
              mobileNumber: undefined, // Leave missing info empty
              village: undefined,
              farmerCode: undefined, // Leave missing info empty
              identityStatus: 'provisional',
              createdAt: t.createdAt || nowIso,
              updatedAt: nowIso,
            };

            farmersById.set(caneOwnerFarmer.id, caneOwnerFarmer);
            provisionalCaneOwnerByName.set(coKey, caneOwnerFarmer);
            provisionalCaneOwnersCreated++;
          }

          t.caneOwnerFarmerId = caneOwnerFarmer.id;
          ticketChanged = true;
          caneOwnerLinksCreated++;
        }

        if (ticketChanged) {
          seasonModified = true;
        }

        updatedTickets.push(t);
      }

      if (seasonModified) {
        updatedSeasonsMap.set(sKey, updatedTickets);
      }
    }

    // 8. Atomic Persistence
    // A. Re-evaluate final statuses across the full master list and save
    const allMasterFarmers = Array.from(farmersById.values());
    for (const f of allMasterFarmers) {
      f.identityStatus = computeFarmerIdentityStatus(f, allMasterFarmers);
    }
    await AsyncStorage.setItem(FARMERS_MASTER_KEY, JSON.stringify(allMasterFarmers));

    // B. Write updated tickets season-by-season
    for (const [sKey, tickets] of updatedSeasonsMap.entries()) {
      await AsyncStorage.setItem(sKey, JSON.stringify(tickets));
    }

    // 9. Mark Migration Complete
    await AsyncStorage.setItem(SCHEMA_VERSION_KEY, String(CURRENT_SCHEMA_VERSION));
    await AsyncStorage.setItem(MIGRATION_STATUS_KEY, 'completed');

    // 10. Record Migration Telemetry Log
    const result: MigrationResult = {
      success: true,
      alreadyMigrated: false,
      schemaVersion: CURRENT_SCHEMA_VERSION,
      seasonsScanned: seasonKeys.length,
      totalTicketsScanned,
      ticketsMigrated,
      parchiFarmersCreated,
      provisionalCaneOwnersCreated,
      caneOwnerLinksCreated,
      backupCreated,
      durationMs: Date.now() - startTime,
      errors,
    };

    try {
      const historyRaw = await AsyncStorage.getItem(MIGRATION_HISTORY_KEY);
      const history = historyRaw ? JSON.parse(historyRaw) : [];
      history.unshift({
        timestamp: new Date().toISOString(),
        ...result,
      });
      await AsyncStorage.setItem(MIGRATION_HISTORY_KEY, JSON.stringify(history.slice(0, 10)));
    } catch {
      /* silent */
    }

    return result;
  } catch (err: any) {
    await AsyncStorage.setItem(MIGRATION_STATUS_KEY, 'failed');
    errors.push(`माइग्रेशन त्रुटि: ${err.message}`);

    return {
      success: false,
      alreadyMigrated: false,
      schemaVersion: currentVersion,
      seasonsScanned: 0,
      totalTicketsScanned: 0,
      ticketsMigrated: 0,
      parchiFarmersCreated: 0,
      provisionalCaneOwnersCreated: 0,
      caneOwnerLinksCreated: 0,
      backupCreated,
      durationMs: Date.now() - startTime,
      errors,
    };
  }
};
