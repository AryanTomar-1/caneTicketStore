// ─── context/BackupContext.tsx ────────────────────────────────────────────────
// React Context for backup state — wraps all backup operations for the UI.

import React, { createContext, useContext, useEffect, useState, useCallback, ReactNode } from 'react';
import {
  BackupSettings, BackupSyncState, SyncResult,
  DEFAULT_BACKUP_SETTINGS,
} from '../backup/BackupTypes';
import { getBackupSettings, addToSyncQueue, addDeletedId, getSyncQueue } from '../backup/BackupStorage';
import { trySyncNow, scheduleDebouncedSync, startNetworkListener, stopNetworkListener, setOnSyncStateChange, isOnline, isSyncInProgress } from '../backup/SyncManager';
import { skipBackupSetup, enableBackup, disconnectGoogleAccount } from '../backup/BackupService';

// ─── Context Type ─────────────────────────────────────────────────────────────

interface BackupContextType {
  settings: BackupSettings;
  syncState: BackupSyncState;
  isLoading: boolean;
  /** Reload settings from storage */
  refreshSettings: () => Promise<void>;
  /** Enqueue a ticket ID for backup after it was saved locally */
  enqueueSave: (ticketId: string, seasonId: string) => Promise<void>;
  /** Enqueue a ticket ID for deletion backup */
  enqueueDelete: (ticketId: string, seasonId: string) => Promise<void>;
  /** Manually trigger sync now */
  syncNow: () => Promise<SyncResult | null>;
  /** Skip backup setup */
  skipSetup: () => Promise<void>;
  /** Complete first-time setup after OAuth */
  completeSetup: (params: {
    googleEmail: string;
    googleAccountId?: string;
    driveFileId: string;
    driveMetadataFileId: string;
    driveFolderId: string;
    driveDataFolderId: string;
  }) => Promise<void>;
  /** Disconnect Google account and disable backup */
  disconnect: () => Promise<void>;
}

// ─── Defaults ─────────────────────────────────────────────────────────────────

const defaultSyncState: BackupSyncState = {
  status: 'disabled',
  pendingCount: 0,
  failedCount: 0,
  syncedCount: 0,
};

const BackupContext = createContext<BackupContextType>({
  settings: DEFAULT_BACKUP_SETTINGS,
  syncState: defaultSyncState,
  isLoading: false,
  refreshSettings: async () => {},
  enqueueSave: async () => {},
  enqueueDelete: async () => {},
  syncNow: async () => null,
  skipSetup: async () => {},
  completeSetup: async () => {},
  disconnect: async () => {},
});

// ─── Provider ─────────────────────────────────────────────────────────────────

export function BackupProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<BackupSettings>(DEFAULT_BACKUP_SETTINGS);
  const [syncState, setSyncState] = useState<BackupSyncState>(defaultSyncState);
  const [isLoading, setIsLoading] = useState(false);

  // Load settings on mount
  const refreshSettings = useCallback(async () => {
    const s = await getBackupSettings();
    setSettings(s);
    if (!s.enabled) {
      setSyncState(prev => ({ ...prev, status: 'disabled' }));
    }
  }, []);

  useEffect(() => {
    refreshSettings();
  }, [refreshSettings]);

  // Set up network listener and sync state callback
  useEffect(() => {
    setOnSyncStateChange((partial) => {
      setSyncState(prev => {
        const next = { ...prev, ...partial };
        if (partial.status) {
          next.status = partial.status;
        } else if (partial.success === true) {
          next.status = (partial.pendingCount ?? 0) > 0 ? 'pending' : 'idle';
        } else if (partial.error === 'AUTH_REQUIRED') {
          next.status = 'auth_required';
        } else if (partial.success === false) {
          next.status = 'failed';
        } else if (partial.pendingCount && partial.pendingCount > 0) {
          next.status = 'pending';
        } else if (prev.status === 'syncing') {
          next.status = 'idle';
        }
        return next;
      });
    });

    startNetworkListener();

    return () => {
      stopNetworkListener();
    };
  }, []);

  // After settings load, try sync if backup is enabled
  useEffect(() => {
    if (settings.enabled) {
      setSyncState(prev => ({ ...prev, status: 'idle' }));
      trySyncNow(false).catch(() => {});
    }
  }, [settings.enabled]);

  const enqueueSave = useCallback(async (ticketId: string, seasonId: string) => {
    if (!settings.enabled) return;
    await addToSyncQueue({ id: ticketId, seasonId, operation: 'upsert' });
    const queue = await getSyncQueue();
    const pendingCount = queue.filter(q => q.status === 'pending' || q.status === 'failed').length;
    setSyncState(prev => ({ ...prev, pendingCount, status: pendingCount > 0 ? 'pending' : prev.status }));
    // Coalesce rapid consecutive saves into one background upload
    const online = await isOnline();
    if (online) {
      scheduleDebouncedSync();
    }
  }, [settings.enabled]);

  const enqueueDelete = useCallback(async (ticketId: string, seasonId: string) => {
    // Always record deletion tombstone locally so a deleted ticket is not
    // resurrected on a subsequent restore even if backup was temporarily disabled/offline.
    await addDeletedId(ticketId);
    if (!settings.enabled) return;
    await addToSyncQueue({ id: ticketId, seasonId, operation: 'delete' });
    const queue = await getSyncQueue();
    const pendingCount = queue.filter(q => q.status === 'pending' || q.status === 'failed').length;
    setSyncState(prev => ({ ...prev, pendingCount, status: pendingCount > 0 ? 'pending' : prev.status }));
    const online = await isOnline();
    if (online) {
      scheduleDebouncedSync();
    }
  }, [settings.enabled]);

  const syncNow = useCallback(async (): Promise<SyncResult | null> => {
    setIsLoading(true);
    setSyncState(prev => ({ ...prev, status: 'syncing' }));
    try {
      const result = await trySyncNow(true);
      if (result?.success) {
        setSyncState({
          status: result.pendingCount > 0 ? 'pending' : 'idle',
          pendingCount: result.pendingCount,
          failedCount: 0,
          syncedCount: result.syncedCount,
          lastSyncAt: result.lastSyncAt,
        });
        await refreshSettings().catch(() => {});
      } else if (result && !result.success) {
        setSyncState(prev => ({
          ...prev,
          status: result.error === 'AUTH_REQUIRED' ? 'auth_required' : 'failed',
          failedCount: Math.max(result.failedCount || 0, 1),
          pendingCount: result.pendingCount ?? prev.pendingCount,
        }));
      } else if (!isSyncInProgress()) {
        // Offline, disabled, cancelled, or empty non-forced skip: never stay stuck in 'syncing'
        const [latestSettings, latestQueue] = await Promise.all([
          getBackupSettings().catch(() => settings),
          getSyncQueue().catch(() => []),
        ]);
        const pendingCount = latestQueue.filter(
          q => q.status === 'pending' || q.status === 'failed'
        ).length;
        setSyncState(prev => ({
          ...prev,
          pendingCount,
          status: !latestSettings.enabled
            ? 'disabled'
            : pendingCount > 0
            ? 'pending'
            : 'idle',
        }));
      }
      return result;
    } catch (err: any) {
      console.warn('[BACKUP] syncNow error:', err?.message || err);
      const latestQueue = await getSyncQueue().catch(() => []);
      const pendingCount = latestQueue.filter(
        q => q.status === 'pending' || q.status === 'failed'
      ).length;
      const failedResult: SyncResult = {
        success: false,
        syncedCount: 0,
        failedCount: 1,
        pendingCount,
        error: err?.message || 'SYNC_ERROR',
      };
      setSyncState(prev => ({
        ...prev,
        status: err?.message === 'AUTH_REQUIRED' ? 'auth_required' : 'failed',
        failedCount: 1,
        pendingCount,
      }));
      return failedResult;
    } finally {
      setIsLoading(false);
    }
  }, [refreshSettings, settings]);

  const skipSetup = useCallback(async () => {
    await skipBackupSetup();
    await refreshSettings();
  }, [refreshSettings]);

  const completeSetup = useCallback(async (params: {
    googleEmail: string;
    googleAccountId?: string;
    driveFileId: string;
    driveMetadataFileId: string;
    driveFolderId: string;
    driveDataFolderId: string;
  }) => {
    await enableBackup(params);
    await refreshSettings();
    setSyncState(prev => ({ ...prev, status: 'idle' }));
    // Trigger initial backup
    trySyncNow(true).catch(() => {});
  }, [refreshSettings]);

  const disconnect = useCallback(async () => {
    await disconnectGoogleAccount();
    await refreshSettings();
    setSyncState(defaultSyncState);
  }, [refreshSettings]);

  return (
    <BackupContext.Provider value={{
      settings,
      syncState,
      isLoading,
      refreshSettings,
      enqueueSave,
      enqueueDelete,
      syncNow,
      skipSetup,
      completeSetup,
      disconnect,
    }}>
      {children}
    </BackupContext.Provider>
  );
}

// ─── Hook ─────────────────────────────────────────────────────────────────────

export const useBackup = () => useContext(BackupContext);
