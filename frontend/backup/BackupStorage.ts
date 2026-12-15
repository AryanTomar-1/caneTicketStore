// ─── BackupStorage.ts ─────────────────────────────────────────────────────────
// AsyncStorage and SecureStore helpers for all backup-related persistence.

import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import {
  BackupSettings,
  DEFAULT_BACKUP_SETTINGS,
  SyncQueueItem,
  GoogleTokens,
} from './BackupTypes';

// ─── Storage Keys ─────────────────────────────────────────────────────────────

const BACKUP_SETTINGS_KEY = '@backup_settings';
const SYNC_QUEUE_KEY = '@backup_sync_queue';
const DELETED_IDS_KEY = '@backup_deleted_ids';
const SECURE_TOKENS_KEY = 'backup_google_tokens';

// ─── Backup Settings ──────────────────────────────────────────────────────────

export const getBackupSettings = async (): Promise<BackupSettings> => {
  try {
    const raw = await AsyncStorage.getItem(BACKUP_SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_BACKUP_SETTINGS };
    return { ...DEFAULT_BACKUP_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT_BACKUP_SETTINGS };
  }
};

export const saveBackupSettings = async (settings: Partial<BackupSettings>): Promise<void> => {
  try {
    const current = await getBackupSettings();
    const updated = { ...current, ...settings };
    await AsyncStorage.setItem(BACKUP_SETTINGS_KEY, JSON.stringify(updated));
  } catch (err) {
    console.warn('[BACKUP] Failed to save backup settings:', err);
  }
};

export const clearBackupSettings = async (): Promise<void> => {
  try {
    await AsyncStorage.removeItem(BACKUP_SETTINGS_KEY);
  } catch { /* silent */ }
};

// ─── Serialization Locks ──────────────────────────────────────────────────────
// Prevent lost read-modify-write updates when batch saves or active uploads
// mutate @backup_sync_queue or @backup_deleted_ids concurrently.

let _syncQueueLock: Promise<unknown> = Promise.resolve();
const withSyncQueueLock = <T>(fn: () => Promise<T>): Promise<T> => {
  const next = _syncQueueLock.then(fn, fn);
  _syncQueueLock = next.then(
    () => undefined,
    () => undefined
  );
  return next;
};

let _deletedIdsLock: Promise<unknown> = Promise.resolve();
const withDeletedIdsLock = <T>(fn: () => Promise<T>): Promise<T> => {
  const next = _deletedIdsLock.then(fn, fn);
  _deletedIdsLock = next.then(
    () => undefined,
    () => undefined
  );
  return next;
};

const generateQueueNonce = (): string =>
  `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;

const _readSyncQueue = async (): Promise<SyncQueueItem[]> => {
  try {
    const raw = await AsyncStorage.getItem(SYNC_QUEUE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

const _writeSyncQueue = async (queue: SyncQueueItem[]): Promise<void> => {
  try {
    await AsyncStorage.setItem(SYNC_QUEUE_KEY, JSON.stringify(queue));
  } catch (err) {
    console.warn('[BACKUP] Failed to save sync queue:', err);
  }
};

const _readDeletedIds = async (): Promise<string[]> => {
  try {
    const raw = await AsyncStorage.getItem(DELETED_IDS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

const _writeDeletedIds = async (ids: string[]): Promise<void> => {
  try {
    const unique = Array.from(new Set(ids.filter(id => typeof id === 'string' && id.length > 0)));
    await AsyncStorage.setItem(DELETED_IDS_KEY, JSON.stringify(unique));
  } catch (err) {
    console.warn('[BACKUP] Failed to save deleted IDs:', err);
  }
};

// ─── Sync Queue ────────────────────────────────────────────────────────────────

export const getSyncQueue = async (): Promise<SyncQueueItem[]> => {
  return _readSyncQueue();
};

export const saveSyncQueue = async (queue: SyncQueueItem[]): Promise<void> => {
  return withSyncQueueLock(async () => {
    await _writeSyncQueue(queue);
  });
};

export const addToSyncQueue = async (item: Omit<SyncQueueItem, 'enqueuedAt' | 'retryCount' | 'status'>): Promise<void> => {
  return withSyncQueueLock(async () => {
    try {
      const queue = await _readSyncQueue();
      // Deduplicate: if same ID already pending/failed, update it with a fresh nonce
      const existing = queue.findIndex(q => q.id === item.id);
      const newItem: SyncQueueItem = {
        ...item,
        enqueuedAt: new Date().toISOString(),
        queueNonce: item.queueNonce || generateQueueNonce(),
        retryCount: 0,
        status: 'pending',
      };
      if (existing >= 0) {
        queue[existing] = newItem;
      } else {
        queue.push(newItem);
      }
      await _writeSyncQueue(queue);
      if (item.operation === 'delete') {
        await addDeletedId(item.id);
      }
      console.log(`[BACKUP] Parchi ${item.id} added to sync queue (op: ${item.operation})`);
    } catch (err) {
      console.warn('[BACKUP] Failed to add to sync queue:', err);
    }
  });
};

export const removeFromSyncQueue = async (ids: string[]): Promise<void> => {
  return withSyncQueueLock(async () => {
    try {
      const idSet = new Set(ids);
      const queue = await _readSyncQueue();
      const filtered = queue.filter(q => !idSet.has(q.id));
      await _writeSyncQueue(filtered);
    } catch { /* silent */ }
  });
};

/**
 * Remove only the exact queue items captured in `snapshot` before an upload.
 * Any item added or updated while the upload was in progress (different nonce/timestamp/op)
 * is preserved so it will be synced in a subsequent run.
 */
export const removeSyncedSnapshotFromQueue = async (
  snapshot: SyncQueueItem[]
): Promise<SyncQueueItem[]> => {
  return withSyncQueueLock(async () => {
    const current = await _readSyncQueue();
    if (snapshot.length === 0) {
      return current;
    }

    const snapshotById = new Map<string, SyncQueueItem>(snapshot.map(item => [item.id, item]));
    const remaining = current.filter(currItem => {
      const snapItem = snapshotById.get(currItem.id);
      if (!snapItem) {
        // Enqueued after snapshot was taken -> keep
        return true;
      }
      if (snapItem.queueNonce || currItem.queueNonce) {
        return currItem.queueNonce !== snapItem.queueNonce;
      }
      return (
        currItem.enqueuedAt !== snapItem.enqueuedAt ||
        currItem.operation !== snapItem.operation
      );
    });

    await _writeSyncQueue(remaining);
    return remaining;
  });
};

export const updateSyncQueueItem = async (
  id: string,
  updates: Partial<SyncQueueItem>
): Promise<void> => {
  return withSyncQueueLock(async () => {
    try {
      const queue = await _readSyncQueue();
      const idx = queue.findIndex(q => q.id === id);
      if (idx >= 0) {
        queue[idx] = { ...queue[idx], ...updates };
        await _writeSyncQueue(queue);
      }
    } catch { /* silent */ }
  });
};

export const clearSyncQueue = async (): Promise<void> => {
  return withSyncQueueLock(async () => {
    try {
      await AsyncStorage.removeItem(SYNC_QUEUE_KEY);
    } catch { /* silent */ }
  });
};

// ─── Deleted IDs (Tombstones) ─────────────────────────────────────────────────

export const getDeletedIds = async (): Promise<string[]> => {
  return _readDeletedIds();
};

export const addDeletedId = async (id: string): Promise<void> => {
  if (!id) return;
  return withDeletedIdsLock(async () => {
    try {
      const ids = await _readDeletedIds();
      if (!ids.includes(id)) {
        ids.push(id);
        await _writeDeletedIds(ids);
      }
    } catch { /* silent */ }
  });
};

export const mergeDeletedIds = async (incomingIds: string[]): Promise<string[]> => {
  return withDeletedIdsLock(async () => {
    const existing = await _readDeletedIds();
    const merged = Array.from(
      new Set([
        ...existing,
        ...incomingIds.filter(id => typeof id === 'string' && id.length > 0),
      ])
    );
    await _writeDeletedIds(merged);
    return merged;
  });
};

export const saveDeletedIds = async (ids: string[]): Promise<void> => {
  return withDeletedIdsLock(async () => {
    await _writeDeletedIds(ids);
  });
};

export const clearDeletedIds = async (): Promise<void> => {
  return withDeletedIdsLock(async () => {
    try {
      await AsyncStorage.removeItem(DELETED_IDS_KEY);
    } catch { /* silent */ }
  });
};

// ─── Secure Token Storage ─────────────────────────────────────────────────────

export const saveTokens = async (tokens: GoogleTokens): Promise<void> => {
  try {
    await SecureStore.setItemAsync(SECURE_TOKENS_KEY, JSON.stringify(tokens));
    console.log('[BACKUP] Google tokens saved securely');
  } catch (err) {
    console.warn('[BACKUP] Failed to save tokens securely:', err);
  }
};

export const getTokens = async (): Promise<GoogleTokens | null> => {
  try {
    const raw = await SecureStore.getItemAsync(SECURE_TOKENS_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
};

export const clearTokens = async (): Promise<void> => {
  try {
    await SecureStore.deleteItemAsync(SECURE_TOKENS_KEY);
    console.log('[BACKUP] Google tokens cleared');
  } catch { /* silent */ }
};

export const isTokenExpired = (tokens: GoogleTokens): boolean => {
  // Consider expired if within 5 minutes of expiry
  return Date.now() >= tokens.expiresAt - 5 * 60 * 1000;
};
