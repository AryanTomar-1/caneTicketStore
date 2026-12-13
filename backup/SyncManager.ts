// ─── SyncManager.ts ───────────────────────────────────────────────────────────
// Network-aware sync manager with exponential backoff retry logic.
// Detects connectivity changes and automatically triggers pending syncs.

import NetInfo from '@react-native-community/netinfo';
import { AppState, AppStateStatus } from 'react-native';
import {
  getSyncQueue, saveSyncQueue, getBackupSettings,
} from './BackupStorage';
import { performFullBackup } from './BackupService';
import {
  SyncQueueItem, SyncResult, BackupOverallStatus,
  MAX_RETRY_COUNT, RETRY_DELAYS_MS,
} from './BackupTypes';

// ─── Internal state ───────────────────────────────────────────────────────────

export type SyncStateUpdate = Partial<SyncResult> & { status?: BackupOverallStatus };

let _isSyncing = false;
let _resyncRequested = false;
let _followUpDepth = 0;
let _netInfoUnsubscribe: (() => void) | null = null;
let _appStateSubscription: { remove: () => void } | null = null;
let _retryTimeout: ReturnType<typeof setTimeout> | null = null;
let _debounceTimeout: ReturnType<typeof setTimeout> | null = null;

const DEFAULT_SYNC_DEBOUNCE_MS = 2500;

let _onStateChange: ((result: SyncStateUpdate) => void) | null = null;

const MAX_FOLLOW_UP_SYNCS = 5;

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Register a callback to receive sync state updates.
 * Used by BackupContext to update UI.
 */
export const setOnSyncStateChange = (cb: (result: SyncStateUpdate) => void): void => {
  _onStateChange = cb;
};

/** Returns true if a sync cycle is currently executing. */
export const isSyncInProgress = (): boolean => _isSyncing;

/**
 * Start listening for network changes and app state changes.
 * Call once on app start (inside BackupContext).
 */
export const startNetworkListener = (): void => {
  if (_netInfoUnsubscribe || _appStateSubscription) {
    stopNetworkListener();
  }
  console.log('[BACKUP] Network listener started');

  // Listen for network connectivity changes
  _netInfoUnsubscribe = NetInfo.addEventListener(state => {
    if (state.isConnected && state.isInternetReachable !== false) {
      console.log('[BACKUP] Network available — checking pending sync queue...');
      trySyncNow(false);
    }
  });

  // Listen for app returning to foreground
  _appStateSubscription = AppState.addEventListener('change', (nextState: AppStateStatus) => {
    if (nextState === 'active') {
      console.log('[BACKUP] App came to foreground — checking pending sync queue...');
      trySyncNow(false);
    }
  });
};

/**
 * Stop all listeners (call on cleanup).
 */
export const stopNetworkListener = (): void => {
  _netInfoUnsubscribe?.();
  _netInfoUnsubscribe = null;
  _appStateSubscription?.remove();
  _appStateSubscription = null;
  if (_retryTimeout) {
    clearTimeout(_retryTimeout);
    _retryTimeout = null;
  }
  if (_debounceTimeout) {
    clearTimeout(_debounceTimeout);
    _debounceTimeout = null;
  }
  console.log('[BACKUP] Network listener stopped');
};

/**
 * Coalesce rapid consecutive save/delete events into a single background sync.
 * Pending items are already persisted in AsyncStorage before calling this, so
 * debouncing only batches the full-database Drive upload without risking data loss.
 */
export const scheduleDebouncedSync = (delayMs = DEFAULT_SYNC_DEBOUNCE_MS): void => {
  if (_debounceTimeout) {
    clearTimeout(_debounceTimeout);
  }
  _debounceTimeout = setTimeout(() => {
    _debounceTimeout = null;
    void trySyncNow(false).catch(() => {});
  }, delayMs);
};

/**
 * Check if device is currently online.
 */
export const isOnline = async (): Promise<boolean> => {
  try {
    const state = await NetInfo.fetch();
    return !!(state.isConnected && state.isInternetReachable !== false);
  } catch { return false; }
};

/**
 * Attempt to sync now. If already syncing, skip.
 * @param force — if true, sync even if queue is empty (manual "Sync Now")
 */
export const trySyncNow = async (force = false): Promise<SyncResult | null> => {
  if (_debounceTimeout) {
    clearTimeout(_debounceTimeout);
    _debounceTimeout = null;
  }
  if (_isSyncing) {
    _resyncRequested = true;
    console.log('[BACKUP] Sync already in progress, queuing follow-up check');
    return null;
  }

  let pendingItems: SyncQueueItem[] = [];
  try {
    const settings = await getBackupSettings();
    if (!settings.enabled) {
      _onStateChange?.({ status: 'disabled', pendingCount: 0 });
      return null;
    }

    const queue = await getSyncQueue();
    pendingItems = queue.filter(q => q.status === 'pending' || q.status === 'failed');

    if (!force && pendingItems.length === 0) {
      _onStateChange?.({ status: 'idle', pendingCount: 0 });
      return null;
    }

    const online = await isOnline();
    if (!online) {
      console.log('[BACKUP] Device offline — sync deferred');
      _onStateChange?.({
        status: pendingItems.length > 0 ? 'pending' : 'idle',
        pendingCount: pendingItems.length,
      });
      return null;
    }
  } catch (preErr: any) {
    const errorMsg = preErr?.message || 'SYNC_PRECHECK_ERROR';
    console.warn('[BACKUP] Sync pre-check error:', errorMsg);
    _onStateChange?.({
      status: 'failed',
      success: false,
      failedCount: 1,
      pendingCount: pendingItems.length,
      error: errorMsg,
    });
    return {
      success: false,
      syncedCount: 0,
      failedCount: 1,
      pendingCount: pendingItems.length,
      error: errorMsg,
    };
  }

  _isSyncing = true;
  _resyncRequested = false;
  console.log('[BACKUP] Sync started');
  _onStateChange?.({ status: 'syncing', pendingCount: pendingItems.length });

  let shouldFollowUp = false;
  let syncResult: SyncResult | null = null;

  try {
    const result = await performFullBackup();
    syncResult = result;

    if (result.success) {
      if (_retryTimeout) {
        clearTimeout(_retryTimeout);
        _retryTimeout = null;
      }
      console.log('[BACKUP] Sync completed successfully');
      _onStateChange?.(result);

      if (result.pendingCount > 0 || _resyncRequested) {
        const latestQueue = await getSyncQueue();
        const remainingPending = latestQueue.filter(
          q => q.status === 'pending' || q.status === 'failed'
        );
        if (remainingPending.length > 0) {
          _onStateChange?.({ status: 'pending', pendingCount: remainingPending.length });
          if (_followUpDepth < MAX_FOLLOW_UP_SYNCS) {
            shouldFollowUp = true;
          }
        }
      }
    } else if (result.error === 'AUTH_REQUIRED') {
      console.log('[BACKUP] Auth required for sync');
      _onStateChange?.({ ...result, status: 'auth_required' });
    } else {
      console.log('[BACKUP] Sync failed, scheduling retry');
      _onStateChange?.({ ...result, status: 'failed' });
      scheduleRetry(pendingItems);
    }
  } catch (err: any) {
    const errorMsg = err?.message || 'SYNC_ERROR';
    console.warn('[BACKUP] Sync error:', errorMsg);
    const failedResult: SyncResult = {
      success: false,
      syncedCount: 0,
      failedCount: 1,
      pendingCount: pendingItems.length,
      error: errorMsg,
    };
    _onStateChange?.({ ...failedResult, status: 'failed' });
    scheduleRetry(pendingItems);
    syncResult = failedResult;
  } finally {
    _isSyncing = false;
  }

  if (shouldFollowUp && syncResult?.success) {
    _followUpDepth += 1;
    try {
      const followUpResult = await trySyncNow(false);
      if (followUpResult) {
        return followUpResult;
      }
    } finally {
      _followUpDepth -= 1;
    }
  }

  return syncResult;
};

/**
 * Schedule a retry with exponential backoff based on max retry count
 * in the pending queue items.
 */
const scheduleRetry = (items: SyncQueueItem[]): void => {
  if (_retryTimeout) {
    clearTimeout(_retryTimeout);
  }

  // Increment retry counts
  const maxRetries = Math.max(...items.map(i => i.retryCount), 0);

  if (maxRetries >= MAX_RETRY_COUNT) {
    console.log('[BACKUP] Max retries reached — marking as failed');
    markAllAsFailed(items);
    return;
  }

  const delayMs = RETRY_DELAYS_MS[Math.min(maxRetries, RETRY_DELAYS_MS.length - 1)];
  console.log(`[BACKUP] Retry scheduled in ${delayMs / 1000}s (attempt ${maxRetries + 2})`);

  _retryTimeout = setTimeout(async () => {
    _retryTimeout = null;
    try {
      // Increment retry count for all pending items
      const currentQueue = await getSyncQueue();
      const updated = currentQueue.map(item => {
        if (item.status === 'pending' || item.status === 'failed') {
          return {
            ...item,
            retryCount: item.retryCount + 1,
            lastAttemptAt: new Date().toISOString(),
          };
        }
        return item;
      });
      await saveSyncQueue(updated);
      await trySyncNow(false);
    } catch (retryErr: any) {
      console.warn('[BACKUP] Scheduled retry error:', retryErr?.message || retryErr);
    }
  }, delayMs);
};

/**
 * Mark all items as permanently failed.
 */
const markAllAsFailed = async (items: SyncQueueItem[]): Promise<void> => {
  const currentQueue = await getSyncQueue();
  const updated = currentQueue.map(item => {
    if (items.find(i => i.id === item.id)) {
      return { ...item, status: 'failed' as const };
    }
    return item;
  });
  await saveSyncQueue(updated);
  _onStateChange?.({ success: false, failedCount: items.length, pendingCount: 0 });
};

/**
 * Get count of pending items.
 */
export const getPendingCount = async (): Promise<number> => {
  const queue = await getSyncQueue();
  return queue.filter(q => q.status === 'pending').length;
};

/**
 * Get count of failed items.
 */
export const getFailedCount = async (): Promise<number> => {
  const queue = await getSyncQueue();
  return queue.filter(q => q.status === 'failed').length;
};
