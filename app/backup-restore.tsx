// ─── app/backup-restore.tsx ───────────────────────────────────────────────────
// Backup & Restore Screen matching Stitch design "Backup and restore setting.png"

import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  StatusBar,
  ActivityIndicator,
  Alert,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import * as Haptics from 'expo-haptics';
import NetInfo from '@react-native-community/netinfo';
import { useBackup } from '../context/BackupContext';
import { restoreFromDrive, getFriendlyBackupErrorMessage } from '../backup/BackupService';
import { isOnline } from '../backup/SyncManager';
import { exportBackupToFile, importBackupFromFile } from '../utils/backup';
import {
  getLastLocalBackupFilename,
  formatDateTime,
} from '../utils/storage';
import { speakIfEnabled } from '../utils/audioGuide';
import { RestoreResult } from '../backup/BackupTypes';
import { Shadows } from '../constants/theme';

export default function BackupRestoreScreen(): React.ReactElement {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { settings, syncState, syncNow, disconnect, refreshSettings } = useBackup();

  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [isRestoring, setIsRestoring] = useState<boolean>(false);
  const [syncFeedback, setSyncFeedback] = useState<string>('');
  const [networkOnline, setNetworkOnline] = useState<boolean>(true);
  const [lastLocalFilename, setLastLocalFilename] = useState<string>('SmartKissan_Backup_Recent.json');
  const [restoreMode, setRestoreMode] = useState<'merge' | 'replace'>('merge');

  const checkNetwork = useCallback(async () => {
    try {
      const online = await isOnline();
      setNetworkOnline(online);
      const filename = await getLastLocalBackupFilename();
      setLastLocalFilename(filename);
    } catch {
      setNetworkOnline(true);
    }
  }, []);

  useEffect(() => {
    checkNetwork();
    refreshSettings();
    const unsubscribe = NetInfo.addEventListener(state => {
      setNetworkOnline(Boolean(state.isConnected && state.isInternetReachable !== false));
    });
    return () => {
      unsubscribe();
    };
  }, [checkNetwork, refreshSettings]);

  // TTS Speech Guide
  const speakGuide = () => {
    try {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      const text = `बैकअप और रीस्टोर स्क्रीन। Google Drive बैकअप स्थिति: ${
        settings.enabled ? 'चालू है' : 'बंद है'
      }। आखिरी सिंक: ${getLastSyncDisplay()}।`;
      speakIfEnabled(text, true);
    } catch (e) {
      console.warn('TTS error:', e);
    }
  };

  // ── Sync Now ────────────────────────────────────────────────────────────────
  const handleSyncNow = async () => {
    if (!settings.enabled) {
      Alert.alert(
        'Google खाता जोड़ें',
        'Google Drive बैकअप चालू करने के लिए पहले अपना Google खाता कनेक्ट करें।',
        [
          { text: 'रद्द करें', style: 'cancel' },
          { text: 'खाता जोड़ें', onPress: () => router.push('/backup-setup' as any) },
        ]
      );
      return;
    }

    setIsSyncing(true);
    setSyncFeedback('सिंक हो रहा है...');
    try {
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      const result = await syncNow();
      if (result?.success) {
        await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        setSyncFeedback(`✅ सिंक सफल! ${result.syncedCount} पर्चियां सुरक्षित दर्ज हुईं।`);
        Alert.alert('सफलता', `बैकअप पूरा हो गया। ${result.syncedCount} रिकॉर्ड Google Drive में सुरक्षित हैं।`);
      } else if (result?.error === 'AUTH_REQUIRED') {
        setSyncFeedback('Google खाते को दोबारा कनेक्ट करें।');
        Alert.alert('लॉगिन जरूरी', 'Google खाते की अनुमति समाप्त हो गई है। कृपया दोबारा कनेक्ट करें।', [
          { text: 'कनेक्ट करें', onPress: () => router.push('/backup-setup' as any) },
        ]);
      } else if (result === null) {
        setSyncFeedback('✅ आपका डेटा पहले से पूर्णतः सुरक्षित और अपडेट है।');
        Alert.alert('अप-टू-डेट', 'सभी पर्चियां पहले से ही Google Drive में सुरक्षित हैं।');
      } else {
        setSyncFeedback('सिंक अभी नहीं हो पाया। इंटरनेट आने पर स्वतः होगा।');
        Alert.alert('सूचना', 'सिंक अभी पूरा नहीं हो सका। नेटवर्क जांचें।');
      }
    } catch (err: any) {
      console.error('[BACKUP] SyncNow error:', err);
      setSyncFeedback(getFriendlyBackupErrorMessage(err));
      Alert.alert('त्रुटि', getFriendlyBackupErrorMessage(err));
    } finally {
      setIsSyncing(false);
      refreshSettings();
      checkNetwork();
    }
  };

  // ── Drive Restore ───────────────────────────────────────────────────────────
  const handleDriveRestore = async () => {
    if (!settings.driveFileId) {
      Alert.alert('बैकअप नहीं मिला', 'Google Drive में कोई बैकअप उपलब्ध नहीं है।');
      return;
    }

    const title = restoreMode === 'merge' ? 'डेटा जोड़ें (Merge)' : 'डेटा बदलें (Replace)';
    const warning =
      restoreMode === 'merge'
        ? 'बैकअप का डेटा आपके वर्तमान डेटा के साथ जुड़ जाएगा। कोई पर्ची नहीं मिटेगी। क्या आप आगे बढ़ना चाहते हैं?'
        : '⚠️ चेतावनी: फोन में मौजूद पुराना डेटा हट जाएगा और बैकअप फ़ाइल का डेटा आ जाएगा। क्या आप वाकई बदलना चाहते हैं?';

    Alert.alert(title, warning, [
      { text: 'रद्द करें', style: 'cancel' },
      {
        text: 'आगे बढ़ें',
        style: restoreMode === 'replace' ? 'destructive' : 'default',
        onPress: async () => {
          setIsRestoring(true);
          try {
            await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
            const res: RestoreResult = await restoreFromDrive(settings.driveFileId!, restoreMode);
            await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            const farmersMsg = res.farmersRestored
              ? `\n👥 ${res.farmersRestored} किसान डायरेक्टरी में सुरक्षित जुड़े।`
              : res.migratedAfterRestore
              ? '\n👥 पुराने रिकॉर्ड्स का केंद्रीय किसान डायरेक्टरी में सुरक्षित माइग्रेशन हुआ।'
              : '';
            Alert.alert(
              'डेटा पुनर्स्थापना पूर्ण',
              `✅ ${res.addedCount} नई पर्चियां जोड़ी गईं।\n${res.updatedCount} अपडेट हुईं।\n${res.skippedCount} पहले से मौजूद थीं।${farmersMsg}`
            );
          } catch (err: any) {
            console.error('[BACKUP] Restore error:', err);
            Alert.alert('त्रुटि', getFriendlyBackupErrorMessage(err));
          } finally {
            setIsRestoring(false);
          }
        },
      },
    ]);
  };

  // ── Create Local Backup File ────────────────────────────────────────────────
  const handleCreateLocalFile = async () => {
    try {
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      const path = await exportBackupToFile();
      const fn = path.split('/').pop() || 'SmartKissan_Backup.json';
      setLastLocalFilename(fn);
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      Alert.alert(
        'फ़ाइल सुरक्षित',
        `बैकअप फ़ाइल सफलतापूर्वक तैयार हो गई है। आप इसे अपने फ़ोन के Downloads या फ़ाइल मैनेजर में सुरक्षित रख सकते हैं।`
      );
    } catch (e: any) {
      Alert.alert('बैकअप नहीं बन सका', e?.message || 'लोकल बैकअप फ़ाइल नहीं बन सकी।');
    }
  };

  // ── Restore from Local Backup File ──────────────────────────────────────────
  const executeLocalFileRestore = async () => {
    try {
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      const res = await importBackupFromFile(restoreMode);
      if (!res) return; // User cancelled
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      const farmersMsg = res.farmersRestored
        ? `\n👥 ${res.farmersRestored} किसान डायरेक्टरी में सुरक्षित जुड़े।`
        : res.migratedAfterRestore
        ? '\n👥 पुराने रिकॉर्ड्स का केंद्रीय किसान डायरेक्टरी में सुरक्षित माइग्रेशन हुआ।'
        : '';
      Alert.alert(
        'फ़ाइल से पुनर्स्थापना पूर्ण',
        `✅ ${res.addedCount} नई पर्चियां सुरक्षित दर्ज हुईं।\n${res.skippedCount} डुप्लिकेट पर्चियां छोड़ी गईं।${farmersMsg}`
      );
    } catch (e: any) {
      Alert.alert('पुनर्स्थापना त्रुटि', e?.message || 'फ़ाइल से डेटा नहीं लाया जा सका।');
    }
  };

  const handleRestoreLocalFile = () => {
    if (restoreMode === 'replace') {
      Alert.alert(
        'डेटा बदलें (Replace)',
        '⚠️ चेतावनी: फोन में मौजूद पुराना डेटा हट जाएगा और बैकअप फ़ाइल का डेटा आ जाएगा। क्या आप वाकई बदलना चाहते हैं?',
        [
          { text: 'रद्द करें', style: 'cancel' },
          {
            text: 'आगे बढ़ें',
            style: 'destructive',
            onPress: () => {
              executeLocalFileRestore();
            },
          },
        ]
      );
      return;
    }
    executeLocalFileRestore();
  };

  // ── Disconnect Google Account ───────────────────────────────────────────────
  const handleDisconnect = () => {
    Alert.alert(
      'Google खाता हटाएं?',
      'Google Drive बैकअप बंद हो जाएगा। आपका स्थानीय फ़ोन डेटा पूर्णतः सुरक्षित रहेगा।',
      [
        { text: 'रद्द करें', style: 'cancel' },
        {
          text: 'हटाएं',
          style: 'destructive',
          onPress: async () => {
            await disconnect();
            await refreshSettings();
            await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          },
        },
      ]
    );
  };

  // Format last sync time nicely for "आज, 10:15 AM"
  const getLastSyncDisplay = (): string => {
    if (!settings.lastBackupAt) return 'कोई सिंक नहीं हुआ';
    try {
      const d = new Date(settings.lastBackupAt);
      const now = new Date();
      const isToday =
        d.getDate() === now.getDate() &&
        d.getMonth() === now.getMonth() &&
        d.getFullYear() === now.getFullYear();

      const hrs = d.getHours();
      const mins = String(d.getMinutes()).padStart(2, '0');
      const ampm = hrs >= 12 ? 'PM' : 'AM';
      const formattedHrs = hrs % 12 || 12;

      if (isToday) {
        return `आज, ${formattedHrs}:${mins} ${ampm}`;
      }
      return formatDateTime(settings.lastBackupAt);
    } catch {
      return formatDateTime(settings.lastBackupAt);
    }
  };

  // Determine which sync state card is active
  const isSyncingActive = isSyncing || syncState.status === 'syncing';
  const isPendingActive = !isSyncingActive && syncState.pendingCount > 0;
  const isOfflineActive = !networkOnline;
  const isFailedActive = !isSyncingActive && (syncState.status === 'failed' || syncState.status === 'auth_required');
  const isSecureActive = settings.enabled && !isSyncingActive && !isPendingActive && !isFailedActive;

  return (
    <View style={[styles.container, { paddingTop: Math.max(insets.top, 14) }]}>
      <StatusBar barStyle="light-content" backgroundColor="#1B5E20" />

      {/* Top Header */}
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => router.back()}
          style={styles.headerBackBtn}
          activeOpacity={0.8}
        >
          <Ionicons name="arrow-back" size={24} color="#FFFFFF" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Backup And Restore</Text>
        <View style={styles.headerRight}>
          <TouchableOpacity
            style={styles.headerSpeakerBtn}
            onPress={speakGuide}
            activeOpacity={0.8}
          >
            <Ionicons name="volume-high" size={20} color="#FFFFFF" />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.headerProfileBtn}
            onPress={() => router.push('/profile' as any)}
            activeOpacity={0.8}
          >
            <Ionicons name="person" size={18} color="#FFFFFF" />
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView
        style={styles.scrollArea}
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 40 }}
        showsVerticalScrollIndicator={false}
      >
        {/* Top Green Banner */}
        <View style={styles.topGreenBanner}>
          <Ionicons name="shield-checkmark" size={22} color="#15803D" />
          <Text style={styles.topGreenBannerText}>
            आपकी सभी गन्ना पर्चियां और तुलाई रिकॉर्ड पूर्णतः सुरक्षित हैं।
          </Text>
        </View>

        {/* 1. Google Drive Backup Card */}
        <View style={[styles.card, styles.driveCard]}>
          <View style={styles.driveCardTop}>
            <View style={styles.driveIconCircle}>
              <Ionicons name="cloud-outline" size={26} color="#0F172A" />
            </View>
            <View style={styles.driveTexts}>
              <Text style={styles.driveTitle}>Google Drive बैकअप</Text>
              <Text style={styles.driveEmail} numberOfLines={1}>
                {settings.googleEmail || 'खाता कनेक्ट नहीं है'}
              </Text>
            </View>
            <View
              style={[
                styles.statusBadge,
                settings.enabled ? styles.statusBadgeActive : styles.statusBadgeInactive,
              ]}
            >
              <Ionicons
                name={settings.enabled ? 'checkmark-circle' : 'close-circle'}
                size={14}
                color={settings.enabled ? '#15803D' : '#64748B'}
              />
              <Text
                style={[
                  styles.statusBadgeText,
                  settings.enabled ? styles.statusBadgeTextActive : styles.statusBadgeTextInactive,
                ]}
              >
                {settings.enabled ? 'चालू है' : 'बंद है'}
              </Text>
            </View>
          </View>

          {/* Last Sync Row */}
          <View style={styles.lastSyncRow}>
            <Ionicons name="time-outline" size={18} color="#475569" />
            <Text style={styles.lastSyncLabel}>आखिरी सिंक:</Text>
            <Text style={styles.lastSyncValue}>{getLastSyncDisplay()}</Text>
          </View>

          {/* Action Buttons */}
          <View style={styles.driveButtonsRow}>
            <TouchableOpacity
              style={[styles.primarySyncBtn, isSyncing && styles.btnDisabled]}
              onPress={handleSyncNow}
              disabled={isSyncing}
              activeOpacity={0.85}
            >
              {isSyncing ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Ionicons name="sync" size={18} color="#FFFFFF" />
              )}
              <Text style={styles.primarySyncBtnText}>अभी सिंक करें</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.secondaryRestoreBtn, isRestoring && styles.btnDisabled]}
              onPress={handleDriveRestore}
              disabled={isRestoring}
              activeOpacity={0.85}
            >
              {isRestoring ? (
                <ActivityIndicator size="small" color="#1E3A8A" />
              ) : (
                <Ionicons name="download-outline" size={18} color="#1E3A8A" />
              )}
              <Text style={styles.secondaryRestoreBtnText}>डेटा वापस लाएं</Text>
            </TouchableOpacity>
          </View>

          {/* Feedback message */}
          {syncFeedback ? (
            <Text style={styles.syncFeedbackText}>{syncFeedback}</Text>
          ) : null}

          {/* Disconnect Google Account if connected */}
          {settings.enabled && (
            <TouchableOpacity
              style={styles.disconnectLink}
              onPress={handleDisconnect}
              activeOpacity={0.7}
            >
              <Text style={styles.disconnectLinkText}>Google खाता डिस्कनेक्ट करें</Text>
            </TouchableOpacity>
          )}
        </View>

        {/* 2. Sync Status Explanations Section */}
        <View style={styles.sectionHeader}>
          <Ionicons name="information-circle-outline" size={20} color="#0F172A" />
          <Text style={styles.sectionHeaderText}>सिंक स्थिति का मतलब समझें</Text>
        </View>

        {/* 2.1 State: Data is Secure */}
        <View style={[styles.statusInfoCard, styles.statusInfoGreen, isSecureActive && styles.statusInfoActiveBorder]}>
          <Ionicons name="checkmark-circle" size={24} color="#16A34A" />
          <View style={styles.statusInfoTexts}>
            <Text style={[styles.statusInfoTitle, { color: '#15803D' }]}>डेटा सुरक्षित है</Text>
            <Text style={styles.statusInfoSub}>
              सभी पर्चियां Google Drive में सुरक्षित दर्ज हो चुकी हैं।
            </Text>
          </View>
        </View>

        {/* 2.2 State: Sync in Progress */}
        <View style={[styles.statusInfoCard, styles.statusInfoBlue, isSyncingActive && styles.statusInfoActiveBorder]}>
          <Ionicons name="sync" size={24} color="#2563EB" />
          <View style={styles.statusInfoTexts}>
            <Text style={[styles.statusInfoTitle, { color: '#1D4ED8' }]}>डेटा सिंक हो रहा है...</Text>
            <Text style={styles.statusInfoSub}>
              नई पर्चियां क्लाउड पर भेजी जा रही हैं। कृपया प्रतीक्षा करें।
            </Text>
          </View>
        </View>

        {/* 2.3 State: Pending Sync */}
        <View style={[styles.statusInfoCard, styles.statusInfoAmber, isPendingActive && styles.statusInfoActiveBorder]}>
          <Ionicons name="time" size={24} color="#D97706" />
          <View style={styles.statusInfoTexts}>
            <Text style={[styles.statusInfoTitle, { color: '#B45309' }]}>कुछ डेटा सिंक होना बाकी है</Text>
            <Text style={styles.statusInfoSub}>
              {syncState.pendingCount || 1} नई पर्चियां स्थानीय रूप से सुरक्षित हैं और कतार में हैं।
            </Text>
          </View>
        </View>

        {/* 2.4 State: Offline */}
        <View style={[styles.statusInfoCard, styles.statusInfoSlate, isOfflineActive && styles.statusInfoActiveBorder]}>
          <Ionicons name="wifi-outline" size={24} color="#64748B" />
          <View style={styles.statusInfoTexts}>
            <Text style={[styles.statusInfoTitle, { color: '#334155' }]}>इंटरनेट उपलब्ध नहीं है</Text>
            <Text style={styles.statusInfoSub}>
              पर्ची फोन में सुरक्षित है। इंटरनेट आने पर सिंक हो जाएगी।
            </Text>
          </View>
        </View>

        {/* 2.5 State: Sync Failed */}
        <View style={[styles.statusInfoCard, styles.statusInfoRed, isFailedActive && styles.statusInfoActiveBorder]}>
          <Ionicons name="warning-outline" size={24} color="#DC2626" />
          <View style={styles.statusInfoTexts}>
            <Text style={[styles.statusInfoTitle, { color: '#B91C1C' }]}>सिंक नहीं हो पाया</Text>
            <Text style={styles.statusInfoSub}>सर्वर से संपर्क नहीं हुआ।</Text>
          </View>
          <TouchableOpacity
            style={styles.retryBtn}
            onPress={handleSyncNow}
            activeOpacity={0.8}
          >
            <Text style={styles.retryBtnText}>दोबारा कोशिश करें</Text>
          </TouchableOpacity>
        </View>

        {/* 3. Phone Offline Backup Section */}
        <View style={[styles.card, styles.phoneBackupCard]}>
          <View style={styles.phoneBackupHeader}>
            <Ionicons name="folder-outline" size={24} color="#15803D" />
            <View style={{ flex: 1 }}>
              <Text style={styles.phoneBackupTitle}>फोन में बैकअप</Text>
              <Text style={styles.phoneBackupSubtitle}>ऑफ़लाइन सुरक्षित फाइल बनाएं</Text>
            </View>
          </View>

          <View style={styles.phoneBackupInfoBox}>
            <Text style={styles.phoneBackupInfoText}>
              अगर Google Drive इस्तेमाल नहीं करना चाहते, तो अपनी पर्चियों की बैकअप फ़ाइल फोन
              में सुरक्षित रख सकते हैं।
            </Text>
          </View>

          <View style={styles.attachmentPill}>
            <Ionicons name="attach-outline" size={18} color="#475569" />
            <Text style={styles.attachmentText} numberOfLines={1}>
              अंतिम फ़ाइल: {lastLocalFilename}
            </Text>
          </View>

          {/* Action 1: Create Backup File */}
          <TouchableOpacity
            style={styles.localActionBtn}
            onPress={handleCreateLocalFile}
            activeOpacity={0.8}
          >
            <Ionicons name="download-outline" size={20} color="#1D4ED8" />
            <Text style={styles.localActionBtnText}>📁 बैकअप फ़ाइल बनाएं</Text>
          </TouchableOpacity>

          {/* Action 2: Restore from Backup File */}
          <TouchableOpacity
            style={styles.localActionBtn}
            onPress={handleRestoreLocalFile}
            activeOpacity={0.8}
          >
            <Ionicons name="document-text-outline" size={20} color="#1D4ED8" />
            <Text style={styles.localActionBtnText}>📥 बैकअप फ़ाइल से डेटा वापस लाएं</Text>
          </TouchableOpacity>
        </View>

        {/* 4. Restore Settings Section */}
        <View style={[styles.card, styles.restoreCard]}>
          <View style={styles.restoreHeader}>
            <Ionicons name="checkbox-outline" size={22} color="#DC2626" />
            <Text style={styles.restoreTitle}>डेटा सुरक्षित पुनर्स्थापना (Restore)</Text>
          </View>

          {/* Warning Banner */}
          <View style={styles.restoreWarningBox}>
            <Ionicons name="information-circle-outline" size={20} color="#C2410C" />
            <Text style={styles.restoreWarningText}>
              डेटा वापस लाते समय विकल्प का चयन ध्यानपूर्वक करें। सुरक्षित रहने के लिए &lsquo;डेटा
              जोड़ें&rsquo; सबसे बेहतर है।
            </Text>
          </View>

          {/* Radio Option 1: Merge */}
          <TouchableOpacity
            style={[
              styles.radioOption,
              styles.radioOptionGreen,
              restoreMode === 'merge' && styles.radioOptionSelectedGreen,
            ]}
            onPress={() => setRestoreMode('merge')}
            activeOpacity={0.8}
          >
            <View style={styles.radioCircle}>
              {restoreMode === 'merge' && <View style={styles.radioDotGreen} />}
            </View>
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Text style={styles.radioTitle}>डेटा जोड़ें (Merge)</Text>
                <View style={styles.safeBadge}>
                  <Text style={styles.safeBadgeText}>सुरक्षित</Text>
                </View>
              </View>
              <Text style={styles.radioSubtitle}>
                मौजूदा पर्चियों के साथ नया डेटा जोड़ेगा, कुछ नहीं मिटेगा।
              </Text>
            </View>
          </TouchableOpacity>

          {/* Radio Option 2: Replace */}
          <TouchableOpacity
            style={[
              styles.radioOption,
              styles.radioOptionRed,
              restoreMode === 'replace' && styles.radioOptionSelectedRed,
            ]}
            onPress={() => setRestoreMode('replace')}
            activeOpacity={0.8}
          >
            <View style={styles.radioCircle}>
              {restoreMode === 'replace' && <View style={styles.radioDotRed} />}
            </View>
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Text style={styles.radioTitle}>डेटा बदलें (Replace)</Text>
                <View style={styles.dangerBadge}>
                  <Text style={styles.dangerBadgeText}>चेतावनी</Text>
                </View>
              </View>
              <Text style={styles.radioSubtitle}>
                पुराना डेटा हटाकर केवल बैकअप फ़ाइल का डेटा रखा जाएगा।
              </Text>
            </View>
          </TouchableOpacity>

          {/* Primary Action Button */}
          <TouchableOpacity
            style={[
              styles.primaryRestoreConfirmBtn,
              restoreMode === 'replace' && styles.primaryRestoreConfirmBtnRed,
            ]}
            onPress={settings.driveFileId ? handleDriveRestore : handleRestoreLocalFile}
            activeOpacity={0.85}
          >
            <Ionicons name="checkmark-circle-outline" size={20} color="#FFFFFF" />
            <Text style={styles.primaryRestoreConfirmBtnText}>
              {restoreMode === 'merge' ? '✓ डेटा सुरक्षित जोड़ें' : '✓ डेटा बदलें'}
            </Text>
          </TouchableOpacity>

          {/* Cancel */}
          <TouchableOpacity
            style={styles.cancelLink}
            onPress={() => router.back()}
            activeOpacity={0.7}
          >
            <Text style={styles.cancelLinkText}>रद्द करें</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </View>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F8FAF6',
  },
  header: {
    backgroundColor: '#1B5E20',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  headerBackBtn: {
    padding: 4,
  },
  headerTitle: {
    color: '#FFFFFF',
    fontSize: 20,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  headerSpeakerBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#14532D',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerProfileBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#14532D',
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollArea: {
    flex: 1,
  },
  // Top Green Banner
  topGreenBanner: {
    backgroundColor: '#DCFCE7',
    borderWidth: 1,
    borderColor: '#86EFAC',
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 14,
  },
  topGreenBannerText: {
    color: '#14532D',
    fontSize: 13,
    fontWeight: '700',
    flex: 1,
    lineHeight: 18,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 16,
    marginTop: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    ...Shadows.card,
  },
  // Drive Card
  driveCard: {
    paddingVertical: 16,
  },
  driveCardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  driveIconCircle: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  driveTexts: {
    flex: 1,
  },
  driveTitle: {
    color: '#0F172A',
    fontSize: 16,
    fontWeight: '800',
    marginBottom: 2,
  },
  driveEmail: {
    color: '#475569',
    fontSize: 13,
    fontWeight: '600',
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 12,
  },
  statusBadgeActive: {
    backgroundColor: '#DCFCE7',
    borderWidth: 1,
    borderColor: '#BBF7D0',
  },
  statusBadgeInactive: {
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  statusBadgeText: {
    fontSize: 12,
    fontWeight: '700',
  },
  statusBadgeTextActive: {
    color: '#15803D',
  },
  statusBadgeTextInactive: {
    color: '#64748B',
  },
  lastSyncRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAF6',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginTop: 14,
    gap: 8,
  },
  lastSyncLabel: {
    color: '#334155',
    fontSize: 13,
    fontWeight: '600',
  },
  lastSyncValue: {
    color: '#0F172A',
    fontSize: 13,
    fontWeight: '700',
    marginLeft: 'auto',
  },
  driveButtonsRow: {
    gap: 10,
    marginTop: 14,
  },
  primarySyncBtn: {
    backgroundColor: '#14532D',
    borderRadius: 12,
    paddingVertical: 13,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  primarySyncBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  secondaryRestoreBtn: {
    backgroundColor: '#EFF6FF',
    borderRadius: 12,
    paddingVertical: 13,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: '#BFDBFE',
  },
  secondaryRestoreBtnText: {
    color: '#1E3A8A',
    fontSize: 15,
    fontWeight: '700',
  },
  btnDisabled: {
    opacity: 0.6,
  },
  syncFeedbackText: {
    color: '#15803D',
    fontSize: 13,
    fontWeight: '600',
    textAlign: 'center',
    marginTop: 10,
  },
  disconnectLink: {
    alignSelf: 'center',
    marginTop: 12,
    paddingVertical: 4,
  },
  disconnectLinkText: {
    color: '#DC2626',
    fontSize: 12,
    fontWeight: '600',
    textDecorationLine: 'underline',
  },
  // Status info section
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 22,
    marginBottom: 6,
    paddingHorizontal: 4,
  },
  sectionHeaderText: {
    color: '#0F172A',
    fontSize: 16,
    fontWeight: '800',
  },
  statusInfoCard: {
    borderRadius: 14,
    padding: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginTop: 8,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  statusInfoActiveBorder: {
    borderColor: '#15803D',
    borderWidth: 1.5,
  },
  statusInfoGreen: {
    backgroundColor: '#F0FDF4',
  },
  statusInfoBlue: {
    backgroundColor: '#EFF6FF',
  },
  statusInfoAmber: {
    backgroundColor: '#FFFBEB',
  },
  statusInfoSlate: {
    backgroundColor: '#F8FAFC',
  },
  statusInfoRed: {
    backgroundColor: '#FEF2F2',
  },
  statusInfoTexts: {
    flex: 1,
  },
  statusInfoTitle: {
    fontSize: 14,
    fontWeight: '700',
    marginBottom: 2,
  },
  statusInfoSub: {
    color: '#475569',
    fontSize: 12,
    lineHeight: 16,
  },
  retryBtn: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#DC2626',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  retryBtnText: {
    color: '#DC2626',
    fontSize: 11,
    fontWeight: '700',
  },
  // Phone Offline Backup
  phoneBackupCard: {
    padding: 16,
  },
  phoneBackupHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 12,
  },
  phoneBackupTitle: {
    color: '#0F172A',
    fontSize: 16,
    fontWeight: '800',
  },
  phoneBackupSubtitle: {
    color: '#64748B',
    fontSize: 12,
    fontWeight: '500',
  },
  phoneBackupInfoBox: {
    backgroundColor: '#EFF6FF',
    borderRadius: 10,
    padding: 12,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#DBEAFE',
  },
  phoneBackupInfoText: {
    color: '#1E3A8A',
    fontSize: 13,
    lineHeight: 18,
  },
  attachmentPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#F1F5F9',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginBottom: 12,
  },
  attachmentText: {
    color: '#334155',
    fontSize: 12,
    fontWeight: '600',
    flex: 1,
  },
  localActionBtn: {
    backgroundColor: '#EFF6FF',
    borderRadius: 12,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: '#BFDBFE',
    marginBottom: 8,
  },
  localActionBtnText: {
    color: '#1E3A8A',
    fontSize: 14,
    fontWeight: '700',
  },
  // Restore Settings Section
  restoreCard: {
    padding: 16,
  },
  restoreHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 12,
  },
  restoreTitle: {
    color: '#0F172A',
    fontSize: 16,
    fontWeight: '800',
  },
  restoreWarningBox: {
    backgroundColor: '#FFEDD5',
    borderWidth: 1,
    borderColor: '#FED7AA',
    borderRadius: 10,
    padding: 12,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    marginBottom: 14,
  },
  restoreWarningText: {
    color: '#9A3412',
    fontSize: 12,
    lineHeight: 17,
    flex: 1,
    fontWeight: '500',
  },
  radioOption: {
    borderRadius: 12,
    padding: 12,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    marginBottom: 10,
    borderWidth: 1.5,
  },
  radioOptionGreen: {
    backgroundColor: '#F0FDF4',
    borderColor: '#BBF7D0',
  },
  radioOptionSelectedGreen: {
    borderColor: '#15803D',
  },
  radioOptionRed: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
  },
  radioOptionSelectedRed: {
    borderColor: '#DC2626',
  },
  radioCircle: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: '#64748B',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  radioDotGreen: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#15803D',
  },
  radioDotRed: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#DC2626',
  },
  radioTitle: {
    color: '#0F172A',
    fontSize: 15,
    fontWeight: '700',
  },
  safeBadge: {
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  safeBadgeText: {
    color: '#15803D',
    fontSize: 11,
    fontWeight: '700',
  },
  dangerBadge: {
    backgroundColor: '#FEE2E2',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  dangerBadgeText: {
    color: '#DC2626',
    fontSize: 11,
    fontWeight: '700',
  },
  radioSubtitle: {
    color: '#475569',
    fontSize: 12,
    marginTop: 2,
    lineHeight: 16,
  },
  primaryRestoreConfirmBtn: {
    backgroundColor: '#14532D',
    borderRadius: 12,
    paddingVertical: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 8,
  },
  primaryRestoreConfirmBtnRed: {
    backgroundColor: '#B91C1C',
  },
  primaryRestoreConfirmBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
  cancelLink: {
    alignSelf: 'center',
    marginTop: 14,
    paddingVertical: 4,
  },
  cancelLinkText: {
    color: '#64748B',
    fontSize: 14,
    fontWeight: '600',
  },
});
