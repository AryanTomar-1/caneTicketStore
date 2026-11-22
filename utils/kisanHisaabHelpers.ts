// ─── utils/kisanHisaabHelpers.ts ─────────────────────────────────────────────
// Farmer-to-Farmer "किसान हिसाब" calculation engine for Smart Kissan.
// Implements core give/receive calculations based on:
//  - Current user's Kisan Code & Name from FarmerProfile
//  - Parchi farmer's Kisan Code vs User's Kisan Code
//  - Cane ownership selection ('मेरा गन्ना' vs another farmer's name)
//  - Season-specific cane rate (₹/Quintal)

import { Ticket, FarmerProfile } from '../types';
import { MERA_GANNA } from './analyticsHelpers';

export interface FarmerHisaabItem {
  key: string;              // Unique identifier (e.g. "code:K002" or "name:श्याम")
  name: string;             // Display name of the other farmer
  farmer_code: string;      // Kisan Code of the other farmer (if available)
  fatherName?: string;      // Father's name if available
  giveQuintals: number;     // Weight (Q) current user must give to this farmer
  giveAmount: number;       // Amount (₹) current user must give to this farmer
  receiveQuintals: number;  // Weight (Q) current user must receive from this farmer
  receiveAmount: number;    // Amount (₹) current user must receive from this farmer
  netQuintals: number;      // receiveQuintals - giveQuintals
  netAmount: number;        // receiveAmount - giveAmount
  status: 'receive' | 'give' | 'settled'; // 'receive' (लेना है) | 'give' (देना है) | 'settled' (हिसाब बराबर)
  giveSlipsCount: number;   // Number of give slips
  receiveSlipsCount: number;// Number of receive slips
}

export interface KisanHisaabResult {
  hasProfile: boolean;
  userKisanCode: string;
  userKisanName: string;
  totalGiveQuintals: number;
  totalGiveAmount: number;
  totalReceiveQuintals: number;
  totalReceiveAmount: number;
  overallNetQuintals: number;
  overallNetAmount: number;
  overallStatus: 'receive' | 'give' | 'settled';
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
  allKnownFarmers?: KnownFarmerRef[];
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
 * Rule A (देना है):
 *  - Parchi farmer's Kisan Code matches user's Kisan Code.
 *  - Cane owner is another farmer (NOT "मेरा गन्ना").
 *  -> Current user must give money to that cane owner.
 *
 * Rule B (लेना है):
 *  - Parchi farmer's Kisan Code does NOT match user's Kisan Code.
 *  - Cane owner is "मेरा गन्ना".
 *  -> Current user must receive money from that parchi farmer.
 *
 * Rule C (Ignore):
 *  - Parchi farmer's Kisan Code matches user's Kisan Code AND cane owner is "मेरा गन्ना".
 *  -> Self cane on self parchi. Ignored.
 *
 * Rule D (Ignore):
 *  - Parchi farmer's Kisan Code does NOT match user's Kisan Code AND cane owner is another farmer.
 *  -> Other farmer's cane on other farmer's parchi. Ignored.
 */
export const calculateKisanHisaab = ({
  tickets,
  profile,
  seasonRate = 0,
  ratesBySeason = {},
  allKnownFarmers = [],
}: CalculateKisanHisaabOptions): KisanHisaabResult => {
  const profileName = profile?.name?.trim() || '';
  const profileCode = profile?.farmer_code?.trim() || '';

  // 1. Identity Check: Require both Kisan Name and Kisan Code
  if (!profileName || !profileCode) {
    return {
      hasProfile: false,
      userKisanCode: profileCode,
      userKisanName: profileName,
      totalGiveQuintals: 0,
      totalGiveAmount: 0,
      totalReceiveQuintals: 0,
      totalReceiveAmount: 0,
      overallNetQuintals: 0,
      overallNetAmount: 0,
      overallStatus: 'settled',
      farmers: [],
    };
  }

  const userCodeNorm = normalizeStr(profileCode);
  const userNameNorm = normalizeStr(profileName);

  // 2. Build index of known farmers for smart cross-referencing
  const codeToFarmerMap = new Map<string, KnownFarmerRef>();
  const nameToFarmerMap = new Map<string, KnownFarmerRef>();

  // Add passed known farmers
  allKnownFarmers.forEach(f => {
    if (f.farmer_code) codeToFarmerMap.set(normalizeStr(f.farmer_code), f);
    if (f.name) nameToFarmerMap.set(normalizeStr(f.name), f);
  });

  // Also collect known farmers from tickets
  tickets.forEach(t => {
    const code = normalizeStr(t.farmer_code);
    const name = normalizeStr(t.name);
    if (code && !codeToFarmerMap.has(code)) {
      const ref: KnownFarmerRef = {
        farmer_code: t.farmer_code,
        name: t.name,
        fatherName: t.fatherName,
      };
      codeToFarmerMap.set(code, ref);
      if (name && !nameToFarmerMap.has(name)) {
        nameToFarmerMap.set(name, ref);
      }
    }
  });

  // Helper to resolve canonical identity for a farmer by name or code
  const resolveFarmerIdentity = (
    codeCandidate?: string,
    nameCandidate?: string
  ): { code: string; name: string; fatherName?: string } => {
    const cNorm = normalizeStr(codeCandidate);
    const nNorm = normalizeStr(nameCandidate);

    if (cNorm && codeToFarmerMap.has(cNorm)) {
      const match = codeToFarmerMap.get(cNorm)!;
      return {
        code: match.farmer_code,
        name: nameCandidate?.trim() || match.name,
        fatherName: match.fatherName,
      };
    }

    if (nNorm && nameToFarmerMap.has(nNorm)) {
      const match = nameToFarmerMap.get(nNorm)!;
      return {
        code: match.farmer_code || codeCandidate?.trim() || '',
        name: match.name,
        fatherName: match.fatherName,
      };
    }

    return {
      code: codeCandidate?.trim() || '',
      name: nameCandidate?.trim() || codeCandidate?.trim() || 'अज्ञात किसान',
    };
  };

  // 3. Temporary accumulator for farmer-wise transactions
  interface FarmerAccumulator {
    canonicalCode: string;
    canonicalName: string;
    fatherName?: string;
    giveQ: number;
    giveAmt: number;
    receiveQ: number;
    receiveAmt: number;
    giveSlips: number;
    receiveSlips: number;
  }

  // Key can be normalized code (e.g. "code:k002") or normalized name ("name:श्याम")
  const groupsMap = new Map<string, FarmerAccumulator>();

  const getOrCreateGroup = (
    code: string,
    name: string,
    fatherName?: string
  ): FarmerAccumulator => {
    const codeNorm = normalizeStr(code);
    const nameNorm = normalizeStr(name);

    // Prefer matching by code if available
    let key = codeNorm ? `code:${codeNorm}` : `name:${nameNorm}`;

    // If matching by name, check if a group with this name already exists under a code
    if (!codeNorm && nameNorm) {
      for (const [existingKey, acc] of groupsMap.entries()) {
        if (normalizeStr(acc.canonicalName) === nameNorm) {
          return acc;
        }
      }
    }

    // If code exists, check if any name-only group was created earlier for this name
    if (codeNorm && nameNorm) {
      const nameKey = `name:${nameNorm}`;
      if (groupsMap.has(nameKey)) {
        const oldAcc = groupsMap.get(nameKey)!;
        groupsMap.delete(nameKey);
        oldAcc.canonicalCode = code;
        if (!oldAcc.canonicalName && name) oldAcc.canonicalName = name;
        if (!oldAcc.fatherName && fatherName) oldAcc.fatherName = fatherName;
        groupsMap.set(key, oldAcc);
        return oldAcc;
      }
    }

    if (!groupsMap.has(key)) {
      groupsMap.set(key, {
        canonicalCode: code,
        canonicalName: name,
        fatherName,
        giveQ: 0,
        giveAmt: 0,
        receiveQ: 0,
        receiveAmt: 0,
        giveSlips: 0,
        receiveSlips: 0,
      });
    }

    const acc = groupsMap.get(key)!;
    if (!acc.canonicalCode && code) acc.canonicalCode = code;
    if (!acc.canonicalName && name) acc.canonicalName = name;
    if (!acc.fatherName && fatherName) acc.fatherName = fatherName;
    return acc;
  };

  // 4. Process all tickets
  for (const t of tickets) {
    const tCodeNorm = normalizeStr(t.farmer_code);
    const caneOwnerRaw = (t.caneOwner || '').trim();
    const isSelf = isSelfCane(caneOwnerRaw);

    // Is this ticket's farmer the current user?
    const isCurrentUserParchi = tCodeNorm === userCodeNorm;

    // Weight and Rate
    const weight = Math.max(0, parseFloat(String(t.quantity)) || 0);
    const rate =
      t.seasonId && ratesBySeason[t.seasonId] !== undefined
        ? ratesBySeason[t.seasonId]
        : seasonRate;
    const amount = weight * rate;

    if (isCurrentUserParchi) {
      if (isSelf) {
        // Rule C: Own cane on own parchi -> IGNORE
        continue;
      } else {
        // Rule A: Current user's parchi has another farmer's cane
        // -> Current user must GIVE money to that cane owner!
        const resolved = resolveFarmerIdentity(undefined, caneOwnerRaw);
        const group = getOrCreateGroup(resolved.code, resolved.name, resolved.fatherName);
        group.giveQ += weight;
        group.giveAmt += amount;
        group.giveSlips += 1;
      }
    } else {
      if (isSelf) {
        // Rule B: Other farmer's parchi has current user's cane ("मेरा गन्ना")
        // -> Current user must RECEIVE money from that parchi farmer!
        const resolved = resolveFarmerIdentity(t.farmer_code, t.name);
        const group = getOrCreateGroup(
          resolved.code || t.farmer_code,
          resolved.name || t.name,
          resolved.fatherName || t.fatherName
        );
        group.receiveQ += weight;
        group.receiveAmt += amount;
        group.receiveSlips += 1;
      } else {
        // Rule D: Other farmer's cane on other farmer's parchi -> IGNORE
        continue;
      }
    }
  }

  // 5. Convert accumulated groups to FarmerHisaabItem list
  const farmers: FarmerHisaabItem[] = [];

  for (const [key, acc] of groupsMap.entries()) {
    const giveQuintals = round2(acc.giveQ);
    const giveAmount = Math.round(acc.giveAmt);
    const receiveQuintals = round2(acc.receiveQ);
    const receiveAmount = Math.round(acc.receiveAmt);

    // Only include if there is at least one transaction
    if (giveQuintals === 0 && receiveQuintals === 0 && acc.giveSlips === 0 && acc.receiveSlips === 0) {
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

    farmers.push({
      key,
      name: acc.canonicalName || 'अज्ञात किसान',
      farmer_code: acc.canonicalCode || '',
      fatherName: acc.fatherName,
      giveQuintals,
      giveAmount,
      receiveQuintals,
      receiveAmount,
      netQuintals,
      netAmount,
      status,
      giveSlipsCount: acc.giveSlips,
      receiveSlipsCount: acc.receiveSlips,
    });
  }

  // Sort: Farmers with highest net amount magnitude first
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
    userKisanCode: profileCode,
    userKisanName: profileName,
    totalGiveQuintals,
    totalGiveAmount,
    totalReceiveQuintals,
    totalReceiveAmount,
    overallNetQuintals,
    overallNetAmount,
    overallStatus,
    farmers,
  };
};
