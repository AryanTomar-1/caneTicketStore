import * as WebBrowser from 'expo-web-browser';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import 'react-native-reanimated';

WebBrowser.maybeCompleteAuthSession();
import { SeasonProvider } from '../context/SeasonContext';
import { BackupProvider, useBackup } from '../context/BackupContext';
import { cleanupOldSeasons } from '../utils/storage';
import { migrateHistoricalFarmerRecords } from '../utils/migration';
import { reconcileFarmerIdentityStatuses } from '../utils/farmerStorage';
import { trySyncNow } from '../backup/SyncManager';
import { addToSyncQueue } from '../backup/BackupStorage';
import { useEffect, useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Animated,
  Easing,
  Platform,
  ActivityIndicator,
  StatusBar as StatusBarRN,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Colors, Typography, Radii, Shadows } from '../constants/theme';
import { useOTAUpdates } from '../hooks/useOTAUpdates';
import { usePlayStoreUpdate } from '../hooks/usePlayStoreUpdate';
import PlayStoreUpdateModal from '../components/PlayStoreUpdateModal';
import { useRef } from 'react';
import BackupSetupScreen from './backup-setup';
import FarmerProfileSetupScreen from '../components/FarmerProfileSetupScreen';

export const unstable_settings = { anchor: '(tabs)' };

// ─── Minimal OTA Update Notification Banner ─────────────────────────────────

function OTABanner({
  status,
  onApply,
}: {
  status: string;
  onApply: () => Promise<void> | void;
  onCheck?: () => void;
}) {
  const insets = useSafeAreaInsets();
  const topInset = Math.max(
    insets.top,
    Platform.OS === 'android' ? (StatusBarRN.currentHeight || 0) : 0
  );

  const [isDismissed, setIsDismissed] = useState(false);
  const [isApplying, setIsApplying] = useState(false);

  // STRICT REQUIREMENT: Only show when update is completely downloaded and ready to apply.
  // Never show intermediate statuses (checking, downloading, error, up-to-date, idle).
  const visible = status === 'ready' && !isDismissed;
  const [shouldRender, setShouldRender] = useState(visible);

  const initialHiddenOffset = -(topInset + 90);
  const slideAnim = useRef(new Animated.Value(initialHiddenOffset)).current;

  useEffect(() => {
    if (visible) {
      setShouldRender(true);
      Animated.timing(slideAnim, {
        toValue: 0,
        duration: 320,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start();
    } else {
      Animated.timing(slideAnim, {
        toValue: -(topInset + 90),
        duration: 250,
        easing: Easing.in(Easing.cubic),
        useNativeDriver: true,
      }).start(() => {
        setShouldRender(false);
      });
    }
  }, [visible, topInset]);

  // Fallback safety timeout if reload takes too long or fails silently
  useEffect(() => {
    if (!isApplying) return;
    const timer = setTimeout(() => {
      setIsApplying(false);
    }, 8000);
    return () => clearTimeout(timer);
  }, [isApplying]);

  const handleApply = async () => {
    if (isApplying) return;
    setIsApplying(true);
    try {
      await onApply();
    } catch (err) {
      console.warn('[OTA] Failed to apply update:', err);
      setIsApplying(false);
    }
  };

  const handleDismiss = () => {
    setIsDismissed(true);
  };

  if (!shouldRender) return null;

  return (
    <Animated.View
      style={[
        bannerStyles.wrapper,
        {
          top: topInset + 6,
          transform: [{ translateY: slideAnim }],
        },
      ]}
      pointerEvents="box-none"
    >
      <View style={bannerStyles.card}>
        {/* Left Side: Icon badge + Text */}
        <View style={bannerStyles.infoSection}>
          <View style={bannerStyles.iconBadge}>
            <Ionicons name="sparkles" size={17} color="#15803D" />
          </View>
          <Text style={bannerStyles.title}>
            नया अपडेट उपलब्ध है
          </Text>
        </View>

        {/* Right Side: Apply Action Button + Dismiss */}
        <View style={bannerStyles.actionSection}>
          <TouchableOpacity
            style={[
              bannerStyles.applyButton,
              isApplying && bannerStyles.applyButtonDisabled,
            ]}
            onPress={handleApply}
            disabled={isApplying}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityLabel="अभी लागू करें"
          >
            {isApplying ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Text style={bannerStyles.applyButtonText}>अभी लागू करें</Text>
            )}
          </TouchableOpacity>

          <TouchableOpacity
            style={bannerStyles.dismissButton}
            onPress={handleDismiss}
            hitSlop={{ top: 10, bottom: 10, left: 8, right: 8 }}
            accessibilityRole="button"
            accessibilityLabel="हटाएं"
          >
            <Ionicons name="close" size={17} color="#64748B" />
          </TouchableOpacity>
        </View>
      </View>
    </Animated.View>
  );
}

const bannerStyles = StyleSheet.create({
  wrapper: {
    position: 'absolute',
    left: 12,
    right: 12,
    zIndex: 999999,
    elevation: 999,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: Radii.md,
    borderWidth: 1.5,
    borderColor: '#86EFAC', // subtle green accent border
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 8,
    paddingHorizontal: 12,
    shadowColor: '#15803D',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15,
    shadowRadius: 10,
    elevation: 8,
  },
  infoSection: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginRight: 6,
  },
  iconBadge: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: '#DCFCE7', // soft green badge background
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: 13,
    fontWeight: '700',
    color: '#14532D',
    flex: 1,
    flexWrap: 'wrap',
  },
  actionSection: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  applyButton: {
    backgroundColor: '#15803D',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: Radii.sm,
    minHeight: 36,
    minWidth: 84,
    alignItems: 'center',
    justifyContent: 'center',
  },
  applyButtonDisabled: {
    backgroundColor: '#86EFAC',
  },
  applyButtonText: {
    color: '#FFFFFF',
    fontSize: Typography.sm,
    fontWeight: '800',
  },
  dismissButton: {
    padding: 4,
    marginLeft: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

// ─── First-Time Setup Gate ────────────────────────────────────────────────────

function AppWithSetupGate() {
  const { settings } = useBackup();
  const { otaStatus, checkAndDownload, applyUpdate } = useOTAUpdates();
  const {
    isUpdateAvailable,
    isForceUpdate,
    currentVersion,
    latestVersion,
    releaseNotes,
    openPlayStore,
    dismissModal,
    dismissed,
  } = usePlayStoreUpdate();

  // null = loading, true = show setup, false = show main app
  const [showSetup, setShowSetup] = useState<boolean | null>(null);
  // setupStep: 'profile' | 'backup'
  const [setupStep, setSetupStep] = useState<'profile' | 'backup'>('profile');

  useEffect(() => {
    cleanupOldSeasons();
    migrateHistoricalFarmerRecords()
      .then(async result => {
        await reconcileFarmerIdentityStatuses().catch(() => {});
        if (result && !result.alreadyMigrated && result.success) {
          console.log('[MIGRATION] Migration succeeded, queueing and triggering auto-backup to Google Drive...');
          try {
            await addToSyncQueue({
              id: 'migration_v2_sync',
              seasonId: 'global',
              operation: 'upsert',
            });
            await trySyncNow(true);
          } catch (syncErr) {
            console.warn('[MIGRATION] Auto-sync after migration warning:', syncErr);
          }
        }
      })
      .catch(err => {
        console.warn('[MIGRATION] Background migration warning:', err);
      });
  }, []);

  useEffect(() => {
    // Once settings are loaded from AsyncStorage, decide what to show
    if (settings !== undefined) {
      setShowSetup(!settings.setupCompleted);
    }
  }, [settings?.setupCompleted]);

  return (
    <View style={{ flex: 1, backgroundColor: '#F8FAF6' }}>
      <StatusBar style="dark" backgroundColor="#1B5E20" />

      {/* Screen Content: Loading, Farmer Profile -> Google Account Setup, or Main App */}
      {showSetup === null ? (
        <View style={{ flex: 1, backgroundColor: '#F8FAF6' }} />
      ) : showSetup ? (
        setupStep === 'profile' ? (
          <FarmerProfileSetupScreen
            onComplete={() => setSetupStep('backup')}
            onSkip={() => setSetupStep('backup')}
          />
        ) : (
          <BackupSetupScreen
            onComplete={() => setShowSetup(false)}
            showSkip={true}
          />
        )
      ) : (
        <Stack>
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="new-parchi" options={{ headerShown: false }} />
          <Stack.Screen name="parchi-detail" options={{ headerShown: false }} />
          <Stack.Screen name="edit-parchi" options={{ headerShown: false }} />
          <Stack.Screen name="backup-setup" options={{ headerShown: false }} />
          <Stack.Screen name="backup-restore" options={{ headerShown: false }} />
          <Stack.Screen name="expo-auth-session" options={{ headerShown: false }} />
          <Stack.Screen name="rate-payment-settings" options={{ headerShown: false }} />
          <Stack.Screen name="session-settings" options={{ headerShown: false }} />
          <Stack.Screen name="cane-enquiry" options={{ headerShown: false }} />
          <Stack.Screen name="profile" options={{ headerShown: false }} />
          <Stack.Screen name="farmers" options={{ headerShown: false }} />
          <Stack.Screen name="farmer-detail" options={{ headerShown: false }} />
        </Stack>
      )}

      {/* OTA update banner — ALWAYS rendered on top, visible first on app launch */}
      <OTABanner
        status={otaStatus}
        onApply={applyUpdate}
        onCheck={checkAndDownload}
      />

      {/* Google Play Store In-App Update Modal */}
      <PlayStoreUpdateModal
        visible={isUpdateAvailable && !dismissed}
        currentVersion={currentVersion}
        latestVersion={latestVersion}
        releaseNotes={releaseNotes}
        isForceUpdate={isForceUpdate}
        onUpdate={openPlayStore}
        onDismiss={dismissModal}
      />
    </View>
  );
}

// ─── Root Layout ─────────────────────────────────────────────────────────────

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <SeasonProvider>
        <BackupProvider>
          <AppWithSetupGate />
        </BackupProvider>
      </SeasonProvider>
    </SafeAreaProvider>
  );
}
