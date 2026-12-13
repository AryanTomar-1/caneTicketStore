import AsyncStorage from '@react-native-async-storage/async-storage';

const SELECTED_SEASON_KEY = 'cane_selected_season';

import { Season } from '../types';

// ─── Core helpers ─────────────────────────────────────────────────────────────

/** Season starts October(10), ends September(9) */
export const getCurrentStartYear = (): number => {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  return month >= 10 ? year : year - 1;
};

export const makeSeasonId = (startYear: number): string =>
  `${startYear}-${startYear + 1}`;

export const getCurrentSeasonId = (): string =>
  makeSeasonId(getCurrentStartYear());

const makeSeason = (startYear: number): Season => {
  const id = makeSeasonId(startYear);
  return {
    id,
    label: id,
    startYear,
    endYear: startYear + 1,
    isCurrent: id === getCurrentSeasonId(),
  };
};

// ─── Get last 4 seasons only ──────────────────────────────────────────────────

export const getAllSeasons = (): Season[] => {
  const currentStartYear = getCurrentStartYear();
  const seasons: Season[] = [];
  // current + 3 previous = 4 total
  for (let y = currentStartYear; y >= currentStartYear - 3; y--) {
    seasons.push(makeSeason(y));
  }
  return seasons; // newest first
};

/**
 * Returns true if `seasonId` is strictly older than the 4-year default window.
 */
export const isArchivedSeason = (seasonId: string): boolean => {
  if (!/^\d{4}-\d{4}$/.test(seasonId)) return false;
  const [startStr, endStr] = seasonId.split('-');
  const startYear = parseInt(startStr, 10);
  const endYear = parseInt(endStr, 10);
  if (isNaN(startYear) || endYear !== startYear + 1) return false;
  return startYear < getCurrentStartYear() - 3;
};

/**
 * Scans AsyncStorage for seasons older than the 4-year default window that
 * still contain at least one saved ticket, sorted newest first.
 */
export const getArchivedSeasonsWithData = async (): Promise<Season[]> => {
  try {
    const allKeys = await AsyncStorage.getAllKeys();
    const prefix = 'cane_tickets_';
    const archived: Season[] = [];

    for (const key of allKeys) {
      if (!key.startsWith(prefix)) continue;
      const id = key.slice(prefix.length);
      if (!isArchivedSeason(id)) continue;

      const raw = await AsyncStorage.getItem(key);
      if (!raw) continue;
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const startYear = parseInt(id.split('-')[0], 10);
          archived.push(makeSeason(startYear));
        }
      } catch {
        // Skip corrupt/unparseable keys
      }
    }

    archived.sort((a, b) => b.startYear - a.startYear);
    return archived;
  } catch {
    return [];
  }
};

// ─── Selected season ──────────────────────────────────────────────────────────

export const getSelectedSeason = async (): Promise<string> => {
  try {
    const stored = await AsyncStorage.getItem(SELECTED_SEASON_KEY);
    if (stored) return stored;
  } catch {}
  return getCurrentSeasonId();
};

export const setSelectedSeason = async (seasonId: string): Promise<void> => {
  await AsyncStorage.setItem(SELECTED_SEASON_KEY, seasonId);
};

export const resetToCurrentSeason = async (): Promise<void> => {
  await AsyncStorage.removeItem(SELECTED_SEASON_KEY);
};