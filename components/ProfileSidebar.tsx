// ─── components/ProfileSidebar.tsx ───────────────────────────────────────────
// Slide-in sidebar matching Smart Kissan nature-inspired green design system:
//  - Backup status (enabled/disabled/syncing/failed/auth_required)
//  - Clean Hindi messages & status indicators
//  - Start Backup / Backup Settings
//  - Sync Now
//  - Restore Backup
//  - Disconnect Google Account
//  - Rate & Payment Settings

import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Modal,
  Animated,
  ScrollView,
  ActivityIndicator,
  Alert,
  Share,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { useBackup } from '../context/BackupContext';
import BackupSetupScreen from '../app/backup-setup';
import { restoreFromDrive, getFriendlyBackupErrorMessage } from '../backup/BackupService';
import { formatDateTime } from '../utils/storage';
import { RestoreResult } from '../backup/BackupTypes';

interface Props {
  visible: boolean;
  onClose: () => void;
  onDataRestored?: () => void;
}

export default function ProfileSidebar({ visible, onClose, onDataRestored }: Props) {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { settings, syncState, syncNow, disconnect, refreshSettings } = useBackup();
  const slideAnim = useRef(new Animated.Value(350)).current;
  const [showSetupScreen, setShowSetupScreen] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState('');
  const [isRestoring, setIsRestoring] = useState(false);

  useEffect(() => {
    if (visible) {
      Animated.spring(slideAnim, {
        toValue: 0,
        useNativeDriver: true,
        tension: 80,
        friction: 12,
      }).start();
    } else {
      Animated.timing(slideAnim, {
        toValue: 350,
        duration: 250,
        useNativeDriver: true,
      }).start();
    }
  }, [visible]);

  // ── Sync Now ──────────────────────────────────────────────────────────────
  const handleSyncNow = async () => {
    setIsSyncing(true);
    setSyncMsg('सिंक हो रहा है...');
    try {
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      const result = await syncNow();
      if (result?.success) {
        await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        setSyncMsg(`✅ बैकअप पूरा हुआ। ${result.syncedCount} रिकॉर्ड सुरक्षित हुए।`);
      } else if (result?.error === 'AUTH_REQUIRED') {
        setSyncMsg('Google खाता दोबारा कनेक्ट करें।');
      } else if (result === null) {
        setSyncMsg('✅ आपका डेटा पूर्णतः सुरक्षित और अपडेट है।');
      } else {
        setSyncMsg('सिंक अभी नहीं हो पाया। इंटरनेट आने पर पुनः प्रयास होगा।');
      }
    } catch (err: any) {
      console.error('[BACKUP] SyncNow error:', err);
      setSyncMsg(getFriendlyBackupErrorMessage(err));
    } finally {
      setIsSyncing(false);
      setTimeout(() => setSyncMsg(''), 4000);
    }
  };

  // ── Restore ────────────────────────────────────────────────────────────────
  const handleRestore = () => {
    if (!settings.driveFileId) {
      Alert.alert('बैकअप नहीं मिला', 'Google Drive में कोई बैकअप उपलब्ध नहीं है।');
      return;
    }
    Alert.alert(
      'बैकअप रीस्टोर करें',
      'रीस्टोर करने पर बैकअप का डेटा आपके ऐप में सुरक्षित जुड़ जाएगा। कोई रिकॉर्ड नहीं मिटेगा। क्या आप जारी रखना चाहते हैं?',
      [
        { text: 'रद्द करें', style: 'cancel' },
        {
          text: 'रीस्टोर करें',
          onPress: async () => {
            setIsRestoring(true);
            try {
              await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
              const result: RestoreResult = await restoreFromDrive(settings.driveFileId!, 'merge');
              await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
              Alert.alert(
                'रीस्टोर पूरा हुआ',
                `✅ ${result.addedCount} नई पर्चियां जोड़ी गईं।\n${result.updatedCount} अपडेट हुईं।\n${result.skippedCount} पहले से मौजूद थीं।`
              );
              onDataRestored?.();
            } catch (err: any) {
              console.error('[BACKUP] Restore error:', err);
              Alert.alert('रीस्टोर त्रुटि', getFriendlyBackupErrorMessage(err));
            } finally {
              setIsRestoring(false);
            }
          },
        },
      ]
    );
  };

  // ── Disconnect ─────────────────────────────────────────────────────────────
  const handleDisconnect = () => {
    Alert.alert(
      'Google खाता हटाएं?',
      'Google Drive बैकअप बंद हो जाएगा। आपका स्थानीय फ़ोन डेटा सुरक्षित रहेगा। क्या आप वाकई हटाना चाहते हैं?',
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

  // ── Status Display ─────────────────────────────────────────────────────────
  const getStatusConfig = () => {
    if (!settings.enabled) {
      return {
        icon: 'cloud-offline-outline',
        color: '#64748B',
        label: 'बैकअप: बंद',
        sublabel: 'डेटा केवल फोन में सुरक्षित है',
      };
    }
    switch (syncState.status) {
      case 'syncing':
        return {
          icon: 'cloud-upload-outline',
          color: '#D97706',
          label: 'सिंक हो रहा है...',
          sublabel: `${syncState.pendingCount} रिकॉर्ड अपलोड हो रहे हैं`,
        };
      case 'pending':
        return {
          icon: 'cloud-outline',
          color: '#0284C7',
          label: 'सिंक बाकी है',
          sublabel: `${syncState.pendingCount} पर्चियां बैकअप के लिए बाकी हैं`,
        };
      case 'failed':
        return {
          icon: 'cloud-offline-outline',
          color: '#DC2626',
          label: 'सिंक विफल',
          sublabel: 'बैकअप नहीं हो सका। पुनः प्रयास करें।',
        };
      case 'auth_required':
        return {
          icon: 'key-outline',
          color: '#D97706',
          label: 'लॉगिन आवश्यक',
          sublabel: 'Google खाता दोबारा कनेक्ट करें',
        };
      case 'idle':
        return {
          icon: 'cloud-done-outline',
          color: '#16A34A',
          label: 'डेटा सुरक्षित ✅',
          sublabel: settings.lastBackupAt
            ? `अंतिम सिंक: ${formatDateTime(settings.lastBackupAt)}`
            : 'सक्रिय',
        };
      default:
        return {
          icon: 'cloud-outline',
          color: '#94A3B8',
          label: 'जांच जारी है...',
          sublabel: '',
        };
    }
  };

  // ── Share App ─────────────────────────────────────────────────────────────
  const handleShareApp = async () => {
    const PLAY_STORE_URL = 'https://play.google.com/store/apps/details?id=com.aryan_tomar.SmartKissan';
    try {
      await Share.share({
        message:
          `🌾 *Smart Kissan - गन्ना पर्ची और वजन रिकॉर्ड ऐप*\n\n` +
          `गन्ना किसानों के लिए पर्ची और वजन का सटीक हिसाब रखने का सबसे आसान ऐप।\n\n` +
          `✅ पर्ची रिकॉर्ड करें\n` +
          `✅ बोलकर (Voice) तुरंत एंट्री करें\n` +
          `✅ Google Drive पर सुरक्षित बैकअप रखें\n\n` +
          `📲 किसान भाई अभी डाउनलोड करें:\n` +
          `👉 ${PLAY_STORE_URL}`,
      });
    } catch (e) {
      console.warn('Share error:', e);
    }
  };

  const statusConfig = getStatusConfig();

  if (!visible) return null;

  return (
    <Modal visible={visible} transparent animationType="none" onRequestClose={onClose}>
      {showSetupScreen ? (
        <View style={styles.setupOverlay}>
          <View style={[styles.setupHeader, { paddingTop: Math.max(insets.top, 16) }]}>
            <TouchableOpacity
              onPress={() => {
                setShowSetupScreen(false);
                onClose();
              }}
              style={styles.backBtn}
            >
              <Ionicons name="arrow-back" size={22} color="#FFFFFF" />
              <Text style={styles.backBtnText}>वापस जाएं</Text>
            </TouchableOpacity>
          </View>
          <BackupSetupScreen
            onComplete={() => {
              setShowSetupScreen(false);
              refreshSettings();
              onClose();
            }}
            onDismiss={() => {
              setShowSetupScreen(false);
              onClose();
            }}
            showSkip={false}
          />
        </View>
      ) : (
        <>
          {/* Backdrop */}
          <TouchableOpacity style={styles.backdrop} activeOpacity={1} onPress={onClose} />

          {/* Sidebar */}
          <Animated.View
            style={[
              styles.sidebar,
              { paddingTop: Math.max(insets.top, 20), transform: [{ translateX: slideAnim }] },
            ]}
          >
            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.sidebarContent}>
              {/* Close + Title */}
              <View style={styles.sidebarHeader}>
                <View style={styles.sidebarTitleRow}>
                  <View style={styles.sidebarTitleIconCircle}>
                    <Ionicons name="person" size={16} color="#FFFFFF" />
                  </View>
                  <Text style={styles.sidebarTitle}>किसान प्रोफाइल</Text>
                </View>
                <TouchableOpacity
                  onPress={onClose}
                  style={styles.closeBtn}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <Ionicons name="close" size={20} color="#64748B" />
                </TouchableOpacity>
              </View>

              {/* View Full Profile Card */}
              <TouchableOpacity
                style={styles.fullProfileBtn}
                onPress={() => {
                  onClose();
                  router.push('/(tabs)/profile' as any);
                }}
                activeOpacity={0.8}
              >
                <View style={styles.accountAvatarCircle}>
                  <Text style={styles.accountAvatarText}>
                    {settings.googleEmail ? settings.googleEmail.charAt(0).toUpperCase() : 'कि'}
                  </Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.accountEmail} numberOfLines={1}>
                    {settings.googleEmail || 'किसान प्रोफाइल देखें'}
                  </Text>
                  <Text style={styles.accountSubtext}>प्रोफाइल व सेटिंग्स खोलें ›</Text>
                </View>
              </TouchableOpacity>

              {/* Divider */}
              <View style={styles.divider} />

              {/* Backup Section */}
              <Text style={styles.sectionLabel}>☁️ बैकअप और रीस्टोर</Text>

              {/* Status Card */}
              <View style={styles.statusCard}>
                <View style={styles.statusRow}>
                  <Ionicons name={statusConfig.icon as any} size={22} color={statusConfig.color} />
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.statusLabel, { color: statusConfig.color }]}>
                      {statusConfig.label}
                    </Text>
                    {statusConfig.sublabel ? (
                      <Text style={styles.statusSublabel}>{statusConfig.sublabel}</Text>
                    ) : null}
                  </View>
                </View>
                {syncState.failedCount > 0 && (
                  <Text style={styles.failedHint}>
                    ⚠️ {syncState.failedCount} रिकॉर्ड सुरक्षित नहीं हुए
                  </Text>
                )}
                {syncMsg ? <Text style={styles.syncMsgText}>{syncMsg}</Text> : null}
              </View>

              {/* Open Dedicated Backup & Restore Screen */}
              <TouchableOpacity
                style={styles.actionBtnHighlight}
                onPress={() => {
                  onClose();
                  router.push('/backup-restore' as any);
                }}
                activeOpacity={0.8}
              >
                <Ionicons name="cloud-done-outline" size={18} color="#15803D" />
                <Text style={styles.actionBtnHighlightText}>बैकअप और रीस्टोर स्क्रीन</Text>
                <Ionicons name="chevron-forward" size={16} color="#15803D" />
              </TouchableOpacity>

              {/* Action Buttons */}
              {!settings.enabled ? (
                <TouchableOpacity
                  style={styles.actionBtn}
                  onPress={() => {
                    onClose();
                    router.push('/backup-setup' as any);
                  }}
                  activeOpacity={0.8}
                >
                  <Ionicons name="cloud-upload-outline" size={18} color="#15803D" />
                  <Text style={styles.actionBtnText}>बैकअप चालू करें</Text>
                  <Ionicons name="chevron-forward" size={16} color="#94A3B8" />
                </TouchableOpacity>
              ) : (
                <>
                  <TouchableOpacity
                    style={styles.actionBtn}
                    onPress={() => {
                      onClose();
                      router.push('/backup-setup' as any);
                    }}
                    activeOpacity={0.8}
                  >
                    <Ionicons name="settings-outline" size={18} color="#15803D" />
                    <Text style={styles.actionBtnText}>बैकअप सेटिंग्स</Text>
                    <Ionicons name="chevron-forward" size={16} color="#94A3B8" />
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[styles.actionBtn, isSyncing && styles.actionBtnDisabled]}
                    onPress={handleSyncNow}
                    activeOpacity={0.8}
                    disabled={isSyncing}
                  >
                    {isSyncing ? (
                      <ActivityIndicator size="small" color="#15803D" />
                    ) : (
                      <Ionicons name="sync-outline" size={18} color="#15803D" />
                    )}
                    <Text style={styles.actionBtnText}>अभी सिंक करें</Text>
                    <Ionicons name="chevron-forward" size={16} color="#94A3B8" />
                  </TouchableOpacity>
                </>
              )}

              {/* Restore */}
              <TouchableOpacity
                style={[styles.actionBtn, isRestoring && styles.actionBtnDisabled]}
                onPress={handleRestore}
                activeOpacity={0.8}
                disabled={isRestoring}
              >
                {isRestoring ? (
                  <ActivityIndicator size="small" color="#15803D" />
                ) : (
                  <Ionicons name="download-outline" size={18} color="#15803D" />
                )}
                <Text style={styles.actionBtnText}>बैकअप रीस्टोर करें</Text>
                <Ionicons name="chevron-forward" size={16} color="#94A3B8" />
              </TouchableOpacity>

              {/* Disconnect */}
              {settings.enabled && (
                <>
                  <View style={styles.divider} />
                  <TouchableOpacity
                    style={styles.disconnectBtn}
                    onPress={handleDisconnect}
                    activeOpacity={0.7}
                  >
                    <Ionicons name="log-out-outline" size={18} color="#DC2626" />
                    <Text style={styles.disconnectText}>Google खाता हटाएं</Text>
                  </TouchableOpacity>
                </>
              )}

              {/* Share App with other farmers */}
              <View style={styles.divider} />
              <TouchableOpacity style={styles.actionBtn} onPress={handleShareApp} activeOpacity={0.8}>
                <Ionicons name="share-social-outline" size={18} color="#15803D" />
                <Text style={styles.actionBtnText}>किसान भाइयों को शेयर करें</Text>
                <Ionicons name="chevron-forward" size={16} color="#94A3B8" />
              </TouchableOpacity>

              {/* Settings Section */}
              <View style={styles.divider} />
              <Text style={styles.sectionLabel}>⚙️ सेटिंग्स</Text>
              <TouchableOpacity
                style={styles.actionBtn}
                onPress={() => {
                  onClose();
                  router.push('/rate-payment-settings' as any);
                }}
                activeOpacity={0.8}
              >
                <Ionicons name="cash-outline" size={18} color="#15803D" />
                <Text style={styles.actionBtnText}>रेट और भुगतान सेटिंग्स</Text>
                <Ionicons name="chevron-forward" size={16} color="#94A3B8" />
              </TouchableOpacity>
            </ScrollView>
          </Animated.View>
        </>
      )}
    </Modal>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.5)',
  },
  sidebar: {
    position: 'absolute',
    right: 0,
    top: 0,
    bottom: 0,
    width: 310,
    backgroundColor: '#FFFFFF',
    borderLeftWidth: 1,
    borderLeftColor: '#E2E8F0',
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 16,
    elevation: 20,
  },
  sidebarContent: {
    paddingHorizontal: 18,
    paddingBottom: 40,
  },
  sidebarHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  sidebarTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sidebarTitleIconCircle: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#15803D',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sidebarTitle: {
    color: '#0F172A',
    fontSize: 18,
    fontWeight: '800',
  },
  closeBtn: {
    padding: 4,
    borderRadius: 8,
    backgroundColor: '#F1F5F9',
  },
  fullProfileBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#F8FAF6',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 4,
  },
  accountAvatarCircle: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#DCFCE7',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#BBF7D0',
  },
  accountAvatarText: {
    color: '#15803D',
    fontSize: 17,
    fontWeight: '800',
  },
  accountEmail: {
    color: '#0F172A',
    fontSize: 13,
    fontWeight: '700',
  },
  accountSubtext: {
    color: '#64748B',
    fontSize: 12,
    marginTop: 2,
  },
  divider: {
    height: 1,
    backgroundColor: '#E2E8F0',
    marginVertical: 14,
  },
  sectionLabel: {
    color: '#64748B',
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.8,
    textTransform: 'uppercase',
    marginBottom: 8,
  },
  statusCard: {
    backgroundColor: '#F8FAF6',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 13,
    marginBottom: 10,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  statusLabel: {
    fontSize: 13,
    fontWeight: '700',
  },
  statusSublabel: {
    color: '#64748B',
    fontSize: 11,
    marginTop: 2,
  },
  failedHint: {
    color: '#DC2626',
    fontSize: 11,
    marginTop: 6,
    fontWeight: '600',
  },
  syncMsgText: {
    color: '#16A34A',
    fontSize: 11,
    marginTop: 6,
    fontWeight: '600',
  },
  actionBtnHighlight: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#F0FDF4',
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: '#86EFAC',
    paddingVertical: 12,
    paddingHorizontal: 12,
    marginBottom: 8,
  },
  actionBtnHighlightText: {
    flex: 1,
    color: '#15803D',
    fontSize: 13,
    fontWeight: '700',
  },
  actionBtn: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingVertical: 12,
    paddingHorizontal: 12,
    marginBottom: 8,
  },
  actionBtnDisabled: {
    opacity: 0.6,
  },
  actionBtnText: {
    flex: 1,
    color: '#1E293B',
    fontSize: 13,
    fontWeight: '600',
  },
  disconnectBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 10,
    paddingHorizontal: 4,
  },
  disconnectText: {
    color: '#DC2626',
    fontSize: 13,
    fontWeight: '600',
  },
  setupOverlay: {
    flex: 1,
    backgroundColor: '#F8FAF6',
  },
  setupHeader: {
    backgroundColor: '#1B5E20',
    paddingHorizontal: 16,
    paddingBottom: 12,
  },
  backBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  backBtnText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '600',
  },
});
