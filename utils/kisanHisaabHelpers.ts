// ─── utils/kisanHisaabHelpers.ts ─────────────────────────────────────────────
// Farmer-to-Farmer "किसान हिसाब" calculation engine for Smart Kissan.
// Step 6: Centralized Farmer Management & UUID-based Grouping.
//
// ACCOUNTING RULES:
//  1. My parchi + another farmer's cane = I owe that farmer (देय / give).
//  2. Another farmer's parchi + my cane = That farmer owes me (लेय / receive).
//  3. My parchi + my cane = Ignore.
//  4. Another farmer's parchi + another farmer's cane = Ignore in my personal Kisan Hisaab.
//
// GROUPING & IDENTITY RULES:
//  - Balances are grouped by Farmer UUID (never by farmer name or code alone).
//  - Two farmers with the same name have separate balances if they have different UUIDs.
//  - Farmer code is treated as an attribute, NOT an identity.
//  - Legacy/unresolved historical tickets without a UUID are preserved under legacy keys
//    marked with `isUnresolved: true` to prevent data loss or double counting.

import { Ticket, FarmerProfile, Farmer, FarmerIdentityStatus } from '../types';
import { MERA_GANNA } from './analyticsHelpers';

export interface FarmerHisaabItem {
  key: string;                          // Unique group key (e.g. "uuid:<farmerId>" or "legacy:caneOwner:<name>")
  farmerId?: string;                    // Central Farmer UUID (if associated)
  name: string;                         // Display name of the other farmer
  farmer_code: string;                  // Kisan Code (display attribute only, NOT identity)
  fatherName?: string;                  // Father's name if available
  village?: string;                     // Village if available
  identityStatus?: FarmerIdentityStatus;// 'verified' | 'incomplete' | 'provisional'
  isUnresolved?: boolean;               // True if awaiting farmer UUID association/verification
  giveQuintals: number;                 // Weight (Q) current user must give to this farmer
  giveAmount: number;                   // Amount (₹) current user must give to this farmer
  receiveQuintals: number;              // Weight (Q) current user must receive from this farmer
  receiveAmount: number;                // Amount (₹) current user must receive from this farmer
  netQuintals: number;                  // receiveQuintals - giveQuintals
  netAmount: number;                    // receiveAmount - giveAmount
  status: 'receive' | 'give' | 'settled'; // 'receive' (लेना है) | 'give' (देना है) | 'settled' (हिसाब बराबर)
  giveSlipsCount: number;               // Number of give slips
  receiveSlipsCount: number;            // Number of receive slips
  ticketIds: string[];                  // Associated ticket IDs for drill-down and verification
}

export interface KisanHisaabResult {
  hasProfile: boolean;
  userKisanId?: string;
  userKisanCode: string;
  userKisanName: string;
  totalGiveQuintals: number;
  totalGiveAmount: number;
  totalReceiveQuintals: number;
  totalReceiveAmount: number;
  overallNetQuintals: number;
  overallNetAmount: number;
  overallStatus: 'receive' | 'give' | 'settled';
  unresolvedCount: number;              // Number of farmer balances awaiting verification
  farmers: FarmerHisaabItem[];
}

export interface KnownFarmerRef {
  farmer_code: string;
  name: string;
  fatherName?: string;
}

export interface CalculateKisanHisaabOptions {
  tickets: Ticket[];
  profile: FarmerProfile | null;
  seasonRate?: number;
  ratesBySeason?: Record<string, number>;
  allFarmers?: Farmer[];                // Central Directory farmers for O(1) UUID lookup
  allKnownFarmers?: KnownFarmerRef[];   // Backward compatibility
}

/** Normalize strings for safe, case-insensitive comparison */
export const normalizeStr = (val?: string | null): string => {
  if (!val) return '';
  return val.trim().toLowerCase();
};

/** Check if caneOwner is "मेरा गन्ना" (self cane) */
export const isSelfCane = (caneOwner?: string | null): boolean => {
  if (!caneOwner) return false;
  const trimmed = caneOwner.trim();
  return trimmed === MERA_GANNA || trimmed.toLowerCase() === 'मेरा गन्ना';
};

/** Round number to 2 decimal places */
export const round2 = (val: number): number => {
  return Math.round(val * 100) / 100;
};

/**
 * Core calculation logic for Kisan Hisaab:
 *
 * Rule 1 (देना है - Give):
 *  - My parchi (parchiFarmerId === userFarmerId) + another farmer's cane (caneOwnerFarmerId !== userFarmerId && !isSelfCane)
 *  -> Current user owes that cane owner.
 *
 * Rule 2 (लेना है - Receive):
 *  - Another farmer's parchi (parchiFarmerId !== userFarmerId) + my cane (caneOwnerFarmerId === userFarmerId || isSelfCane)
 *  -> That parchi farmer owes current user.
 *
 * Rule 3 (Ignore):
 *  - My parchi + my cane -> Personal cane on personal parchi. Ignored.
 *
 * Rule 4 (Ignore):
 *  - Another farmer's parchi + another farmer's cane -> Ignored in personal Hisaab.
 */
export const calculateKisanHisaab = ({
  tickets,
  profile,
  seasonRate = 0,
  ratesBySeason = {},
  allFarmers = [],
  allKnownFarmers = [],
}: CalculateKisanHisaabOptions): KisanHisaabResult => {
  const profileName = profile?.name?.trim() || '';
  const profileCode = profile?.farmer_code?.trim() || '';
  const profileFarmerId = profile?.farmerId?.trim() || '';

  // 1. Identity Check: Require profile
  if (!profileName && !profileCode && !profileFarmerId) {
    return {
      hasProfile: false,
      userKisanId: undefined,
      userKisanCode: '',
      userKisanName: '',
      totalGiveQuintals: 0,
      totalGiveAmount: 0,
      totalReceiveQuintals: 0,
      totalReceiveAmount: 0,
      overallNetQuintals: 0,
      overallNetAmount: 0,
      overallStatus: 'settled',
      unresolvedCount: 0,
      farmers: [],
    };
  }

  const userCodeNorm = normalizeStr(profileCode);
  const userNameNorm = normalizeStr(profileName);
  const userFatherNorm = normalizeStr(profile?.fatherName);
  const userMobileDigits = (profile?.phone || '').replace(/\D/g, '').slice(-10);

  // 2. Index Central Directory farmers by UUID for O(1) resolution
  const farmersById = new Map<string, Farmer>();
  allFarmers.forEach(f => {
    if (f.id) farmersById.set(f.id, f);
  });

  // Resolve App Owner's Farmer UUID safely (UUID -> unique mobile -> name + father/code;
  // NEVER identify a farmer using farmerCode alone, because shared codes exist)
  let userFarmerId = profileFarmerId;
  if (!userFarmerId && allFarmers.length > 0) {
    let match: Farmer | undefined =
      userMobileDigits.length === 10
        ? allFarmers.find(
            f => f.mobileNumber && f.mobileNumber.slice(-10) === userMobileDigits
          )
        : undefined;

    if (!match && userNameNorm) {
      const nameMatches = allFarmers.filter(f => {
        if (normalizeStr(f.name) !== userNameNorm) return false;
        if (userFatherNorm && f.fatherName && normalizeStr(f.fatherName) !== userFatherNorm) {
          return false;
        }
        if (userCodeNorm && f.farmerCode && normalizeStr(f.farmerCode) !== userCodeNorm) {
          return false;
        }
        return true;
      });

      if (nameMatches.length === 1) {
        match = nameMatches[0];
      } else if (nameMatches.length > 1) {
        match =
          (userFatherNorm && userCodeNorm
            ? nameMatches.find(
                f =>
                  normalizeStr(f.fatherName) === userFatherNorm &&
                  normalizeStr(f.farmerCode) === userCodeNorm
              )
            : undefined) ||
          (userCodeNorm
            ? nameMatches.find(f => normalizeStr(f.farmerCode) === userCodeNorm)
            : undefined) ||
          (userFatherNorm
            ? nameMatches.find(f => normalizeStr(f.fatherName) === userFatherNorm)
            : undefined) ||
          nameMatches[0];
      }
    }

    if (match) {
      userFarmerId = match.id;
    }
  }

  // 3. Accumulator structure for farmer-wise transactions
  interface FarmerAccumulator {
    key: string;
    farmerId?: string;
    canonicalCode: string;
    canonicalName: string;
    fatherName?: string;
    village?: string;
    identityStatus?: FarmerIdentityStatus;
    isUnresolved: boolean;
    giveQ: number;
    giveAmt: number;
    receiveQ: number;
    receiveAmt: number;
    giveSlips: number;
    receiveSlips: number;
    ticketIds: string[];
  }

  // Map keyed strictly by "uuid:<farmerId>" or "legacy:<identifier>"
  const groupsMap = new Map<string, FarmerAccumulator>();

  const getOrCreateGroup = (
    key: string,
    farmerId?: string,
    initialDetails?: {
      name?: string;
      code?: string;
      fatherName?: string;
      village?: string;
      identityStatus?: FarmerIdentityStatus;
      isUnresolved?: boolean;
    }
  ): FarmerAccumulator => {
    let group = groupsMap.get(key);
    if (!group) {
      // If we have a central farmer record, use its canonical details
      const centralFarmer = farmerId ? farmersById.get(farmerId) : undefined;

      const name =
        centralFarmer?.name ||
        initialDetails?.name ||
        'अज्ञात किसान';
      const code =
        centralFarmer?.farmerCode ||
        initialDetails?.code ||
        '';
      const father =
        centralFarmer?.fatherName ||
        initialDetails?.fatherName;
      const village =
        centralFarmer?.village ||
        initialDetails?.village;
      const status =
        centralFarmer?.identityStatus ||
        initialDetails?.identityStatus ||
        (farmerId ? 'provisional' : undefined);
      const isUnresolved =
        initialDetails?.isUnresolved !== undefined
          ? initialDetails.isUnresolved
          : !farmerId || status === 'provisional';

      group = {
        key,
        farmerId,
        canonicalCode: code,
        canonicalName: name,
        fatherName: father,
        village,
        identityStatus: status,
        isUnresolved,
        giveQ: 0,
        giveAmt: 0,
        receiveQ: 0,
        receiveAmt: 0,
        giveSlips: 0,
        receiveSlips: 0,
        ticketIds: [],
      };
      groupsMap.set(key, group);
    }

    // Refresh details if central record or initial details have more info
    if (farmerId && !group.farmerId) group.farmerId = farmerId;
    if (initialDetails?.name && (!group.canonicalName || group.canonicalName === 'अज्ञात किसान')) {
      group.canonicalName = initialDetails.name;
    }
    if (initialDetails?.code && !group.canonicalCode) {
      group.canonicalCode = initialDetails.code;
    }
    if (initialDetails?.fatherName && !group.fatherName) {
      group.fatherName = initialDetails.fatherName;
    }
    if (initialDetails?.village && !group.village) {
      group.village = initialDetails.village;
    }

    return group;
  };

  // 4. Process all tickets through Accounting Rules
  for (const t of tickets) {
    const tParchiId = t.parchiFarmerId || t.farmerId;
    const tCaneOwnerId = t.caneOwnerFarmerId;
    const tCodeNorm = normalizeStr(t.farmer_code);
    const tNameNorm = normalizeStr(t.name);
    const caneOwnerRaw = (t.caneOwner || '').trim();

    // Check if cane belongs to current user
    const hasSelfString = isSelfCane(caneOwnerRaw);
    const isMyCaneUuid = Boolean(
      userFarmerId && tCaneOwnerId && tCaneOwnerId === userFarmerId
    );
    const isMyCaneLegacy = Boolean(
      !tCaneOwnerId && userNameNorm && normalizeStr(caneOwnerRaw) === userNameNorm
    );
    const isMyCane = hasSelfString || isMyCaneUuid || isMyCaneLegacy;

    // Check if parchi belongs to current user
    const isMyParchiUuid = Boolean(
      userFarmerId && tParchiId && tParchiId === userFarmerId
    );
    const tFatherNorm = normalizeStr(t.fatherName);
    const fatherCompatible =
      !userFatherNorm || !tFatherNorm || tFatherNorm === userFatherNorm;
    const isMyParchiLegacy = Boolean(
      !tParchiId &&
        fatherCompatible &&
        ((userNameNorm && tNameNorm === userNameNorm) ||
          (!tNameNorm && userCodeNorm && tCodeNorm === userCodeNorm) ||
          (!userNameNorm && userCodeNorm && tCodeNorm === userCodeNorm))
    );
    const isMyParchi = isMyParchiUuid || isMyParchiLegacy;

    // Weight and Rate calculation
    const weight = Math.max(0, parseFloat(String(t.quantity)) || 0);
    const rate =
      t.seasonId && ratesBySeason[t.seasonId] !== undefined
        ? ratesBySeason[t.seasonId]
        : seasonRate;
    const amount = weight * rate;

    // ── Rule 3: My parchi + My cane -> Ignore
    if (isMyParchi && isMyCane) {
      continue;
    }

    // ── Rule 4: Another farmer's parchi + Another farmer's cane -> Ignore in personal hisaab
    if (!isMyParchi && !isMyCane) {
      continue;
    }

    // ── Rule 1: My parchi + Another farmer's cane -> I owe (देना है / give)
    if (isMyParchi && !isMyCane) {
      let groupKey: string;
      let targetFarmerId: string | undefined = undefined;
      let initialDetails: {
        name?: string;
        code?: string;
        fatherName?: string;
        village?: string;
        identityStatus?: FarmerIdentityStatus;
        isUnresolved?: boolean;
      } = {};

      if (tCaneOwnerId) {
        // Modern ticket linked to Central Farmer UUID
        targetFarmerId = tCaneOwnerId;
        groupKey = `uuid:${targetFarmerId}`;
        const central = farmersById.get(targetFarmerId);
        initialDetails = {
          name: central?.name || caneOwnerRaw || 'अज्ञात किसान',
          code: central?.farmerCode || '',
          fatherName: central?.fatherName,
          village: central?.village,
          identityStatus: central?.identityStatus || 'provisional',
          isUnresolved: central?.identityStatus === 'provisional',
        };
      } else {
        // Legacy / unresolved historical ticket without caneOwnerFarmerId
        groupKey = `legacy:caneOwner:${normalizeStr(caneOwnerRaw) || 'unknown'}`;
        initialDetails = {
          name: caneOwnerRaw || 'अज्ञात किसान',
          code: '',
          isUnresolved: true,
        };
      }

      const group = getOrCreateGroup(groupKey, targetFarmerId, initialDetails);
      group.giveQ += weight;
      group.giveAmt += amount;
      group.giveSlips += 1;
      group.ticketIds.push(t.id);
      continue;
    }

    // ── Rule 2: Another farmer's parchi + My cane -> That farmer owes me (लेना है / receive)
    if (!isMyParchi && isMyCane) {
      let groupKey: string;
      let targetFarmerId: string | undefined = undefined;
      let initialDetails: {
        name?: string;
        code?: string;
        fatherName?: string;
        village?: string;
        identityStatus?: FarmerIdentityStatus;
        isUnresolved?: boolean;
      } = {};

      if (tParchiId) {
        // Modern ticket linked to Central Farmer UUID
        targetFarmerId = tParchiId;
        groupKey = `uuid:${targetFarmerId}`;
        const central = farmersById.get(targetFarmerId);
        initialDetails = {
          name: central?.name || t.name || 'अज्ञात किसान',
          code: central?.farmerCode || t.farmer_code || '',
          fatherName: central?.fatherName || t.fatherName,
          village: central?.village,
          identityStatus: central?.identityStatus || 'provisional',
          isUnresolved: central?.identityStatus === 'provisional',
        };
      } else {
        // Legacy / unresolved historical ticket without parchiFarmerId
        // Never key by farmerCode alone so shared-code legacy farmers remain distinct
        groupKey = tCodeNorm
          ? `legacy:code:${tCodeNorm}:name:${tNameNorm || 'unknown'}`
          : `legacy:name:${tNameNorm || 'unknown'}`;
        initialDetails = {
          name: t.name || 'अज्ञात किसान',
          code: t.farmer_code || '',
          fatherName: t.fatherName,
          isUnresolved: true,
        };
      }

      const group = getOrCreateGroup(groupKey, targetFarmerId, initialDetails);
      group.receiveQ += weight;
      group.receiveAmt += amount;
      group.receiveSlips += 1;
      group.ticketIds.push(t.id);
      continue;
    }
  }

  // 5. Convert accumulated groups to FarmerHisaabItem list
  const farmers: FarmerHisaabItem[] = [];
  let unresolvedCount = 0;

  for (const [key, acc] of groupsMap.entries()) {
    const giveQuintals = round2(acc.giveQ);
    const giveAmount = Math.round(acc.giveAmt);
    const receiveQuintals = round2(acc.receiveQ);
    const receiveAmount = Math.round(acc.receiveAmt);

    // Skip groups with 0 transactions
    if (
      giveQuintals === 0 &&
      receiveQuintals === 0 &&
      acc.giveSlips === 0 &&
      acc.receiveSlips === 0
    ) {
      continue;
    }

    const netQuintals = round2(receiveQuintals - giveQuintals);
    const netAmount = Math.round(receiveAmount - giveAmount);

    let status: 'receive' | 'give' | 'settled' = 'settled';
    if (netQuintals > 0 || (netQuintals === 0 && netAmount > 0)) {
      status = 'receive';
    } else if (netQuintals < 0 || (netQuintals === 0 && netAmount < 0)) {
      status = 'give';
    } else {
      status = 'settled';
    }

    if (acc.isUnresolved) {
      unresolvedCount++;
    }

    farmers.push({
      key,
      farmerId: acc.farmerId,
      name: acc.canonicalName || 'अज्ञात किसान',
      farmer_code: acc.canonicalCode || '',
      fatherName: acc.fatherName,
      village: acc.village,
      identityStatus: acc.identityStatus,
      isUnresolved: acc.isUnresolved,
      giveQuintals,
      giveAmount,
      receiveQuintals,
      receiveAmount,
      netQuintals,
      netAmount,
      status,
      giveSlipsCount: acc.giveSlips,
      receiveSlipsCount: acc.receiveSlips,
      ticketIds: acc.ticketIds,
    });
  }

  // Sort: Highest net financial magnitude first
  farmers.sort((a, b) => {
    const absA = Math.abs(a.netAmount) || Math.abs(a.netQuintals);
    const absB = Math.abs(b.netAmount) || Math.abs(b.netQuintals);
    return absB - absA;
  });

  // 6. Calculate overall totals
  let totalGiveQuintals = 0;
  let totalGiveAmount = 0;
  let totalReceiveQuintals = 0;
  let totalReceiveAmount = 0;

  for (const f of farmers) {
    totalGiveQuintals += f.giveQuintals;
    totalGiveAmount += f.giveAmount;
    totalReceiveQuintals += f.receiveQuintals;
    totalReceiveAmount += f.receiveAmount;
  }

  totalGiveQuintals = round2(totalGiveQuintals);
  totalGiveAmount = Math.round(totalGiveAmount);
  totalReceiveQuintals = round2(totalReceiveQuintals);
  totalReceiveAmount = Math.round(totalReceiveAmount);

  const overallNetQuintals = round2(totalReceiveQuintals - totalGiveQuintals);
  const overallNetAmount = Math.round(totalReceiveAmount - totalGiveAmount);

  let overallStatus: 'receive' | 'give' | 'settled' = 'settled';
  if (overallNetQuintals > 0 || (overallNetQuintals === 0 && overallNetAmount > 0)) {
    overallStatus = 'receive';
  } else if (overallNetQuintals < 0 || (overallNetQuintals === 0 && overallNetAmount < 0)) {
    overallStatus = 'give';
  } else {
    overallStatus = 'settled';
  }

  return {
    hasProfile: true,
    userKisanId: userFarmerId || undefined,
    userKisanCode: profileCode,
    userKisanName: profileName,
    totalGiveQuintals,
    totalGiveAmount,
    totalReceiveQuintals,
    totalReceiveAmount,
    overallNetQuintals,
    overallNetAmount,
    overallStatus,
    unresolvedCount,
    farmers,
  };
};
