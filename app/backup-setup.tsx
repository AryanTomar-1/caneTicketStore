// ─── app/backup-setup.tsx ─────────────────────────────────────────────────────
// First-time backup setup screen matching Stitch design "first time backup setup.png"
// Preserves all existing: email validation, Google OAuth, Drive folder setup,
// existing backup detection, restore mode, skip flow, and error handling.

import React, { useState, useCallback } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Modal,
  ScrollView,
  Alert,
  KeyboardAvoidingView,
  Platform,
  StatusBar,
} from 'react-native';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { useBackup } from '../context/BackupContext';
import { useSeason } from '../context/SeasonContext';
import {
  connectGoogleAccount,
  initializeBackup,
  restoreFromDrive,
  getFriendlyBackupErrorMessage,
} from '../backup/BackupService';
import { isOnline } from '../backup/SyncManager';
import { getTokens } from '../backup/BackupStorage';
import { DriveBackupPayload, DriveMetadata } from '../backup/BackupTypes';
import { formatDateTime } from '../utils/storage';
import { speakIfEnabled } from '../utils/audioGuide';
import { VoiceMicButton } from '../components/VoiceMicButton';
import { Shadows } from '../constants/theme';

// ─── Types ────────────────────────────────────────────────────────────────────

type SetupStep =
  | 'email_entry'
  | 'validating'
  | 'google_auth'
  | 'checking_drive'
  | 'existing_found'
  | 'creating'
  | 'done'
  | 'error';

interface ExistingBackupInfo {
  googleEmail?: string;
  googleAccountId?: string;
  driveFileId: string;
  driveMetadataFileId: string;
  driveFolderId: string;
  driveDataFolderId: string;
  metadata?: DriveMetadata;
  payload?: DriveBackupPayload;
}

interface Props {
  onComplete: () => void;
  onDismiss?: () => void;
  showSkip?: boolean;
}

// ─── Email Validator ──────────────────────────────────────────────────────────

const isValidEmail = (email: string): boolean => {
  const regex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return regex.test(email.trim());
};

export default function BackupSetupScreen({
  onComplete,
  onDismiss,
  showSkip = true,
}: Props): React.ReactElement {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { settings, skipSetup, completeSetup } = useBackup();
  const { selectedSeason } = useSeason();

  const handleDone = useCallback(() => {
    if (onComplete) {
      onComplete();
    } else if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(tabs)');
    }
  }, [onComplete, router]);

  const handleDismiss = useCallback(() => {
    if (onDismiss) {
      onDismiss();
    } else if (onComplete) {
      onComplete();
    } else if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(tabs)');
    }
  }, [onDismiss, onComplete, router]);

  const [step, setStep] = useState<SetupStep>('email_entry');
  const [email, setEmail] = useState<string>('');
  const [emailError, setEmailError] = useState<string>('');
  const [errorMessage, setErrorMessage] = useState<string>('');
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [existingInfo, setExistingInfo] = useState<ExistingBackupInfo | null>(null);
  const [showSkipWarning, setShowSkipWarning] = useState<boolean>(false);

  // Audio Guide Speech
  const speakGuide = () => {
    try {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      const text =
        'अपनी पर्चियां सुरक्षित रखें। Google Drive बैकअप चालू करने से आपकी पर्चियां सुरक्षित रहेंगी और फोन बदलने या खोने पर भी वापस मिल जाएंगी।';
      speakIfEnabled(text, true);
    } catch (e) {
      console.warn('TTS error:', e);
    }
  };

  // ── Email validation ────────────────────────────────────────────────────────
  const validateEmail = (val: string): boolean => {
    const trimmed = val.trim();
    if (!trimmed) {
      // Email is optional in direct Google Sign-in flow, but if entered it must be valid
      return true;
    }
    if (!isValidEmail(trimmed)) {
      setEmailError('कृपया सही ईमेल पता दर्ज करें।');
      return false;
    }
    setEmailError('');
    return true;
  };

  // ── Main Continue handler ───────────────────────────────────────────────────
  const handleContinue = useCallback(async () => {
    if (!validateEmail(email)) return;

    setStep('validating');
    setStatusMessage('इंटरनेट कनेक्शन जांचा जा रहा है...');

    // Step 1: Check internet
    const online = await isOnline();
    if (!online) {
      Alert.alert(
        'इंटरनेट उपलब्ध नहीं है',
        'Google Drive बैकअप सेटअप के लिए इंटरनेट कनेक्शन आवश्यक है। कृपया डेटा या वाई-फ़ाई चालू करें।',
        [
          { text: 'पुनः प्रयास करें', onPress: () => { setStep('email_entry'); handleContinue(); } },
          { text: 'रद्द करें', onPress: () => setStep('email_entry'), style: 'cancel' },
        ]
      );
      setStep('email_entry');
      return;
    }

    // Step 2: Google OAuth
    setStep('google_auth');
    setStatusMessage('Google खाते से लॉगिन हो रहा है...');
    let tokens;
    try {
      tokens = await connectGoogleAccount();
    } catch (err: any) {
      if (err.message === 'USER_CANCELLED') {
        Alert.alert('सेटअप अधूरा', 'Google साइन-इन पूरा नहीं हुआ।', [
          { text: 'दोबारा प्रयास करें', onPress: () => setStep('email_entry') },
          { text: 'रद्द करें', onPress: () => setStep('email_entry'), style: 'cancel' },
        ]);
        setStep('email_entry');
        return;
      }
      console.error('[BACKUP] Google login error:', err);
      setStep('error');
      setErrorMessage(getFriendlyBackupErrorMessage(err));
      return;
    }

    // Check account match if email was manually entered
    if (email.trim() && tokens.email && email.trim().toLowerCase() !== tokens.email.toLowerCase()) {
      Alert.alert(
        'खाता मिलान',
        `आपने ${email.trim()} लिखा था लेकिन आपने ${tokens.email} से लॉगिन किया है। क्या आप ${tokens.email} का उपयोग करना चाहते हैं?`,
        [
          {
            text: `हां, ${tokens.email} उपयोग करें`,
            onPress: async () => {
              setEmail(tokens.email || email);
              try {
                await continueWithTokens(tokens);
              } catch (err: any) {
                console.error('[BACKUP] continueWithTokens error:', err);
                setStep('error');
                setErrorMessage(getFriendlyBackupErrorMessage(err));
              }
            },
          },
          { text: 'नहीं, वापस जाएं', onPress: () => setStep('email_entry'), style: 'cancel' },
        ]
      );
      return;
    }

    try {
      await continueWithTokens(tokens);
    } catch (err: any) {
      console.error('[BACKUP] continueWithTokens error:', err);
      setStep('error');
      setErrorMessage(getFriendlyBackupErrorMessage(err));
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [email]);

  const resolveAuthenticatedIdentity = async (tokens?: { email?: string; sub?: string }) => {
    const storedTokens = !tokens?.email || !tokens?.sub ? await getTokens() : null;
    const resolvedEmail =
      tokens?.email?.trim() ||
      storedTokens?.email?.trim() ||
      settings.googleEmail?.trim() ||
      email.trim();
    const resolvedAccountId =
      tokens?.sub || storedTokens?.sub || settings.googleAccountId;
    return { resolvedEmail, resolvedAccountId };
  };

  const continueWithTokens = async (tokens: any) => {
    // Step 3: Check for existing backup in Drive
    setStep('checking_drive');
    setStatusMessage('Google Drive में पिछला बैकअप खोजा जा रहा है...');

    try {
      const driveInfo = await initializeBackup();
      const { resolvedEmail, resolvedAccountId } = await resolveAuthenticatedIdentity(tokens);

      if (driveInfo.existingBackupFound && driveInfo.existingPayload) {
        setExistingInfo({
          googleEmail: resolvedEmail,
          googleAccountId: resolvedAccountId,
          driveFileId: driveInfo.driveFileId,
          driveMetadataFileId: driveInfo.driveMetadataFileId,
          driveFolderId: driveInfo.driveFolderId,
          driveDataFolderId: driveInfo.driveDataFolderId,
          payload: driveInfo.existingPayload,
        });
        setStep('existing_found');
      } else {
        await createFreshBackup(tokens, driveInfo);
      }
    } catch (err: any) {
      console.error('[BACKUP] initializeBackup error:', err);
      setStep('error');
      setErrorMessage(getFriendlyBackupErrorMessage(err));
    }
  };

  const createFreshBackup = async (tokens: any, driveInfo: any) => {
    setStep('creating');
    setStatusMessage('सुरक्षित बैकअप फ़ोल्डर तैयार किया जा रहा है...');

    try {
      const { resolvedEmail, resolvedAccountId } = await resolveAuthenticatedIdentity(tokens);
      await completeSetup({
        googleEmail: resolvedEmail,
        googleAccountId: resolvedAccountId,
        driveFileId: driveInfo.driveFileId,
        driveMetadataFileId: driveInfo.driveMetadataFileId,
        driveFolderId: driveInfo.driveFolderId,
        driveDataFolderId: driveInfo.driveDataFolderId,
      });

      setStep('done');
      setStatusMessage('Google Drive बैकअप सफलतापूर्वक चालू हो गया!');
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setTimeout(() => handleDone(), 1500);
    } catch (err: any) {
      console.error('[BACKUP] createFreshBackup error:', err);
      setStep('error');
      setErrorMessage(getFriendlyBackupErrorMessage(err));
    }
  };

  const handleRestoreExisting = async () => {
    if (!existingInfo) return;
    setStep('creating');
    setStatusMessage('Google Drive से डेटा वापस लाया जा रहा है...');
    try {
      await restoreFromDrive(existingInfo.driveFileId, 'merge');
      const { resolvedEmail, resolvedAccountId } = await resolveAuthenticatedIdentity({
        email: existingInfo.googleEmail,
        sub: existingInfo.googleAccountId,
      });
      await completeSetup({
        googleEmail: resolvedEmail,
        googleAccountId: resolvedAccountId,
        driveFileId: existingInfo.driveFileId,
        driveMetadataFileId: existingInfo.driveMetadataFileId,
        driveFolderId: existingInfo.driveFolderId,
        driveDataFolderId: existingInfo.driveDataFolderId,
      });
      setStep('done');
      setStatusMessage('डेटा सफलतापूर्वक पुनर्स्थापित हो गया!');
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setTimeout(() => handleDone(), 2000);
    } catch (err: any) {
      console.error('[BACKUP] handleRestoreExisting error:', err);
      setStep('error');
      setErrorMessage(getFriendlyBackupErrorMessage(err));
    }
  };

  const handleSkipRestore = async () => {
    if (!existingInfo) return;
    setStep('creating');
    setStatusMessage('बैकअप सक्रिय किया जा रहा है...');
    try {
      const { resolvedEmail, resolvedAccountId } = await resolveAuthenticatedIdentity({
        email: existingInfo.googleEmail,
        sub: existingInfo.googleAccountId,
      });
      await completeSetup({
        googleEmail: resolvedEmail,
        googleAccountId: resolvedAccountId,
        driveFileId: existingInfo.driveFileId,
        driveMetadataFileId: existingInfo.driveMetadataFileId,
        driveFolderId: existingInfo.driveFolderId,
        driveDataFolderId: existingInfo.driveDataFolderId,
      });
      setStep('done');
      setStatusMessage('बैकअप सक्षम हो गया!');
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setTimeout(() => handleDone(), 1500);
    } catch (err: any) {
      console.error('[BACKUP] handleSkipRestore error:', err);
      setStep('error');
      setErrorMessage(getFriendlyBackupErrorMessage(err));
    }
  };

  // ── Skip Flow ───────────────────────────────────────────────────────────────
  const handleSkipPress = () => {
    setShowSkipWarning(true);
  };

  const handleSkipConfirm = async () => {
    setShowSkipWarning(false);
    await skipSetup();
    handleDone();
  };

  const isProcessing = ['validating', 'google_auth', 'checking_drive', 'creating'].includes(step);
  const totalRecords = existingInfo?.payload?.seasons.reduce((s, x) => s + x.tickets.length, 0) ?? 0;
  const lastBackup = existingInfo?.payload?.exportedAt
    ? formatDateTime(existingInfo.payload.exportedAt)
    : null;

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: '#F8FAF6' }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <StatusBar barStyle="light-content" backgroundColor="#1B5E20" />

      {/* Top Header */}
      <View style={[styles.header, { paddingTop: Math.max(insets.top, 14) }]}>
        <TouchableOpacity
          onPress={handleDismiss}
          style={styles.headerBackBtn}
          activeOpacity={0.8}
        >
          <Ionicons name="arrow-back" size={24} color="#FFFFFF" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>बैकअप सेटअप</Text>
        <View style={styles.headerRight}>
          <TouchableOpacity
            style={styles.headerSpeakerBtn}
            onPress={speakGuide}
            activeOpacity={0.8}
          >
            <Ionicons name="volume-high" size={20} color="#FFFFFF" />
          </TouchableOpacity>
          <View style={styles.headerProfileBtn}>
            <Ionicons name="person" size={18} color="#FFFFFF" />
          </View>
        </View>
      </View>

      <ScrollView
        style={styles.scrollArea}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {/* 1. Hero Card */}
        <View style={styles.heroCard}>
          <View style={styles.illustrationWrapper}>
            <View style={styles.illustrationCircle}>
              <Ionicons name="cloud-upload-outline" size={44} color="#FFFFFF" />
            </View>
            <View style={styles.shieldBadge}>
              <Ionicons name="shield-checkmark-outline" size={18} color="#7C2D12" />
            </View>
          </View>

          <Text style={styles.heroTitle}>अपनी पर्चियां सुरक्षित रखें</Text>
          <Text style={styles.heroSubtitle}>
            अपने Google खाते से जुड़कर अपनी पर्चियों का बैकअप सुरक्षित रखें।
          </Text>
        </View>

        {/* 2. Active Season Security Pill */}
        <View style={styles.seasonSecurityPill}>
          <View style={styles.syncCircle}>
            <MaterialCommunityIcons name="sync" size={20} color="#15803D" />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.seasonSecurityTitle}>
              सत्र {selectedSeason || '2025-26'} सुरक्षा
            </Text>
            <Text style={styles.seasonSecuritySubtitle}>स्वचालित सुरक्षित स्टोरेज</Text>
          </View>
          <View style={styles.safeBadge}>
            <Ionicons name="lock-closed" size={12} color="#15803D" />
            <Text style={styles.safeBadgeText}>सुरक्षित</Text>
          </View>
        </View>

        {/* 3. Section: Benefits */}
        <View style={styles.benefitsSection}>
          <View style={styles.benefitsHeader}>
            <Ionicons name="checkmark-circle-outline" size={20} color="#15803D" />
            <Text style={styles.benefitsHeaderText}>बैकअप के मुख्य लाभ</Text>
          </View>

          {/* Benefit 1 */}
          <View style={styles.benefitCard}>
            <View style={styles.benefitIconBox}>
              <Ionicons name="phone-portrait-outline" size={22} color="#15803D" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.benefitTitle}>फोन खोने या बदलने पर भी</Text>
              <Text style={styles.benefitSubtitle}>
                नया फोन लेने पर बस अपना खाता खोलें, सारी पर्चियां तुरंत वापस मिलेंगी।
              </Text>
            </View>
          </View>

          {/* Benefit 2 */}
          <View style={styles.benefitCard}>
            <View style={styles.benefitIconBox}>
              <Ionicons name="sync" size={22} color="#15803D" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.benefitTitle}>इंटरनेट आते ही अपने आप सिंक</Text>
              <Text style={styles.benefitSubtitle}>
                खेत में बिना नेटवर्क के पर्ची देखें, नेटवर्क मिलते ही डेटा स्वतः सुरक्षित हो
                जाएगा।
              </Text>
            </View>
          </View>

          {/* Benefit 3 */}
          <View style={styles.benefitCard}>
            <View style={styles.benefitIconBox}>
              <Ionicons name="lock-closed-outline" size={22} color="#15803D" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.benefitTitle}>पूर्ण गोपनीयता व नियंत्रण</Text>
              <Text style={styles.benefitSubtitle}>
                आपका डेटा केवल आपके निजी Google खाते में रहेगा, कोई तीसरा व्यक्ति नहीं देख
                सकता।
              </Text>
            </View>
          </View>
        </View>

        {/* 4. Critical Advice Warning Callout */}
        <View style={styles.adviceCard}>
          <View style={styles.adviceIconCircle}>
            <Ionicons name="information-circle" size={22} color="#9A3412" />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.adviceTitle}>एक जरूरी सलाह</Text>
            <Text style={styles.adviceText}>
              बैकअप बंद होने पर फोन से ऐप हटाने या स्थानीय डेटा मिटने पर पर्चियां वापस नहीं
              मिल सकतीं। इसे चालू रखना हमेशा सुरक्षित है।
            </Text>
          </View>
        </View>

        {/* 5. Dynamic Steps View */}

        {/* 5.1 Email Entry & Continue */}
        {step === 'email_entry' && (
          <View style={styles.formSection}>
            <View style={[styles.inputWrapper, emailError ? styles.inputWrapperError : null]}>
              <Ionicons name="mail-outline" size={18} color="#64748B" style={{ marginRight: 8 }} />
              <TextInput
                style={styles.input}
                value={email}
                onChangeText={(v) => {
                  setEmail(v);
                  if (emailError) setEmailError('');
                }}
                placeholder="Google Account Email (वैकल्पिक)"
                placeholderTextColor="#94A3B8"
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
              />
              <VoiceMicButton
                variant="compact"
                onResult={t => {
                  setEmail(t.replace(/\s+/g, '').toLowerCase());
                  if (emailError) setEmailError('');
                }}
              />
            </View>
            {emailError ? <Text style={styles.errorText}>⚠️ {emailError}</Text> : null}

            {/* Big Green Primary CTA */}
            <TouchableOpacity
              style={styles.primaryGoogleBtn}
              onPress={handleContinue}
              activeOpacity={0.85}
            >
              <Ionicons name="logo-google" size={20} color="#FFFFFF" />
              <Text style={styles.primaryGoogleBtnText}>
                Google खाते से जुड़ें
              </Text>
            </TouchableOpacity>

            {/* Skip for Now */}
            {showSkip && (
              <TouchableOpacity
                style={styles.skipBtn}
                onPress={handleSkipPress}
                activeOpacity={0.7}
              >
                <Text style={styles.skipBtnText}>अभी नहीं</Text>
              </TouchableOpacity>
            )}
          </View>
        )}

        {/* 5.2 Processing State */}
        {isProcessing && (
          <View style={styles.processingSection}>
            <ActivityIndicator size="large" color="#15803D" />
            <Text style={styles.processingText}>{statusMessage}</Text>
            {step === 'google_auth' && (
              <Text style={styles.processingSubtext}>
                Google लॉगिन विंडो बंद न करें...
              </Text>
            )}
          </View>
        )}

        {/* 5.3 Existing Backup Detected */}
        {step === 'existing_found' && existingInfo && (
          <View style={styles.existingSection}>
            <View style={styles.backupFoundBadge}>
              <Ionicons name="checkmark-circle" size={22} color="#15803D" />
              <Text style={styles.backupFoundText}>पुराना बैकअप मिल गया! ✅</Text>
            </View>

            <View style={styles.backupInfoCard}>
              {lastBackup && (
                <Text style={styles.backupInfoRow}>📅 अंतिम बैकअप: {lastBackup}</Text>
              )}
              <Text style={styles.backupInfoRow}>📋 कुल रिकॉर्ड्स: {totalRecords} पर्चियां</Text>
              {existingInfo.payload?.appVersion && (
                <Text style={styles.backupInfoRow}>
                  📱 ऐप संस्करण: v{existingInfo.payload.appVersion}
                </Text>
              )}
            </View>

            <Text style={styles.restoreWarning}>
              पुनर्स्थापना करने पर बैकअप का डेटा वर्तमान पर्चियों के साथ सुरक्षित रूप से जुड़ जाएगा।
            </Text>

            <TouchableOpacity
              style={styles.primaryGoogleBtn}
              onPress={handleRestoreExisting}
              activeOpacity={0.85}
            >
              <Ionicons name="download-outline" size={20} color="#FFFFFF" />
              <Text style={styles.primaryGoogleBtnText}>डेटा पुनर्स्थापित करें (Restore)</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.secondaryBtn}
              onPress={handleSkipRestore}
              activeOpacity={0.7}
            >
              <Text style={styles.secondaryBtnText}>नया बैकअप शुरू करें (पुनर्स्थापना नहीं)</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* 5.4 Success State */}
        {step === 'done' && (
          <View style={styles.successSection}>
            <Ionicons name="checkmark-circle" size={64} color="#15803D" />
            <Text style={styles.successTitle}>बैकअप सक्षम हो गया!</Text>
            <Text style={styles.successSubtitle}>{statusMessage}</Text>
          </View>
        )}

        {/* 5.5 Error State */}
        {step === 'error' && (
          <View style={styles.errorSection}>
            <Ionicons name="alert-circle-outline" size={52} color="#DC2626" />
            <Text style={styles.errorTitle}>बैकअप चालू नहीं हो सका</Text>
            <Text style={styles.errorMsg}>{errorMessage}</Text>
            <TouchableOpacity
              style={styles.primaryGoogleBtn}
              onPress={() => setStep('email_entry')}
              activeOpacity={0.85}
            >
              <Text style={styles.primaryGoogleBtnText}>दोबारा कोशिश करें</Text>
            </TouchableOpacity>
          </View>
        )}
      </ScrollView>

      {/* Skip Warning Modal */}
      <Modal visible={showSkipWarning} transparent animationType="fade">
        <View style={styles.modalBackdrop}>
          <View style={styles.warningCard}>
            <View style={styles.warningIconRow}>
              <Ionicons name="warning-outline" size={26} color="#DC2626" />
              <Text style={styles.warningTitle}>डेटा नुकसान की चेतावनी</Text>
            </View>

            <Text style={styles.warningText}>
              बिना बैकअप के, यदि आपका फोन खो जाता है, टूट जाता है या ऐप अनइंस्टॉल हो जाती है,
              तो आपका पर्ची और वजन डेटा हमेशा के लिए मिट सकता है।
            </Text>

            <Text style={styles.warningHint}>
              Google Drive बैकअप पूरी तरह मुफ़्त और सुरक्षित है।
            </Text>

            <View style={styles.warningBtnRow}>
              <TouchableOpacity
                style={styles.warningCancelBtn}
                onPress={() => setShowSkipWarning(false)}
                activeOpacity={0.8}
              >
                <Text style={styles.warningCancelText}>वापस जाएं (सुरक्षित)</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.warningOkBtn}
                onPress={handleSkipConfirm}
                activeOpacity={0.8}
              >
                <Text style={styles.warningOkText}>हां, अभी छोड़ें</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </KeyboardAvoidingView>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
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
    fontSize: 18,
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
  scrollContent: {
    paddingHorizontal: 16,
    paddingBottom: 40,
  },
  // Hero Card
  heroCard: {
    backgroundColor: '#F0FDF4',
    borderRadius: 20,
    padding: 20,
    marginTop: 14,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#DCFCE7',
    ...Shadows.card,
  },
  illustrationWrapper: {
    position: 'relative',
    marginBottom: 16,
  },
  illustrationCircle: {
    width: 84,
    height: 84,
    borderRadius: 42,
    backgroundColor: '#14532D',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 4,
    borderColor: '#86EFAC',
  },
  shieldBadge: {
    position: 'absolute',
    bottom: -2,
    right: -4,
    backgroundColor: '#FED7AA',
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: '#FFFFFF',
  },
  heroTitle: {
    color: '#0F172A',
    fontSize: 22,
    fontWeight: '800',
    textAlign: 'center',
    marginBottom: 8,
  },
  heroSubtitle: {
    color: '#475569',
    fontSize: 14,
    textAlign: 'center',
    lineHeight: 21,
  },
  // Season Security Pill
  seasonSecurityPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#DBEAFE',
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginTop: 14,
  },
  syncCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#DCFCE7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  seasonSecurityTitle: {
    color: '#0F172A',
    fontSize: 14,
    fontWeight: '700',
  },
  seasonSecuritySubtitle: {
    color: '#64748B',
    fontSize: 12,
    marginTop: 2,
  },
  safeBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 10,
  },
  safeBadgeText: {
    color: '#15803D',
    fontSize: 11,
    fontWeight: '700',
  },
  // Benefits Section
  benefitsSection: {
    marginTop: 18,
  },
  benefitsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 10,
    paddingHorizontal: 2,
  },
  benefitsHeaderText: {
    color: '#0F172A',
    fontSize: 16,
    fontWeight: '800',
  },
  benefitCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 14,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    ...Shadows.card,
  },
  benefitIconBox: {
    width: 42,
    height: 42,
    borderRadius: 12,
    backgroundColor: '#EFF6FF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  benefitTitle: {
    color: '#0F172A',
    fontSize: 15,
    fontWeight: '700',
    marginBottom: 4,
  },
  benefitSubtitle: {
    color: '#475569',
    fontSize: 13,
    lineHeight: 18,
  },
  // Advice Callout
  adviceCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    backgroundColor: '#FFF7ED',
    borderWidth: 1,
    borderColor: '#FED7AA',
    borderRadius: 14,
    padding: 14,
    marginTop: 6,
    marginBottom: 16,
  },
  adviceIconCircle: {
    marginTop: 2,
  },
  adviceTitle: {
    color: '#9A3412',
    fontSize: 14,
    fontWeight: '800',
    marginBottom: 4,
  },
  adviceText: {
    color: '#7C2D12',
    fontSize: 13,
    lineHeight: 18,
  },
  // Form Section
  formSection: {
    width: '100%',
    marginTop: 4,
  },
  inputWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 12,
    marginBottom: 6,
  },
  inputWrapperError: {
    borderColor: '#DC2626',
  },
  input: {
    flex: 1,
    fontSize: 14,
    color: '#0F172A',
  },
  errorText: {
    color: '#DC2626',
    fontSize: 12,
    marginBottom: 10,
    marginLeft: 4,
  },
  primaryGoogleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    backgroundColor: '#14532D',
    borderRadius: 14,
    paddingVertical: 15,
    marginTop: 10,
    ...Shadows.md,
  },
  primaryGoogleBtnText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
  },
  skipBtn: {
    alignItems: 'center',
    paddingVertical: 16,
  },
  skipBtnText: {
    color: '#15803D',
    fontSize: 15,
    fontWeight: '700',
  },
  // Processing
  processingSection: {
    alignItems: 'center',
    paddingVertical: 30,
    gap: 14,
  },
  processingText: {
    color: '#0F172A',
    fontSize: 15,
    fontWeight: '700',
    textAlign: 'center',
  },
  processingSubtext: {
    color: '#64748B',
    fontSize: 13,
  },
  // Existing Section
  existingSection: {
    width: '100%',
    alignItems: 'center',
    marginTop: 10,
  },
  backupFoundBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#DCFCE7',
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 8,
    marginBottom: 14,
  },
  backupFoundText: {
    color: '#15803D',
    fontSize: 15,
    fontWeight: '700',
  },
  backupInfoCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    padding: 16,
    width: '100%',
    marginBottom: 14,
    gap: 6,
  },
  backupInfoRow: {
    color: '#334155',
    fontSize: 14,
  },
  restoreWarning: {
    color: '#64748B',
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 18,
    marginBottom: 14,
  },
  secondaryBtn: {
    alignItems: 'center',
    paddingVertical: 14,
    width: '100%',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    marginTop: 10,
  },
  secondaryBtnText: {
    color: '#475569',
    fontSize: 14,
    fontWeight: '700',
  },
  // Success
  successSection: {
    alignItems: 'center',
    paddingVertical: 30,
    gap: 12,
  },
  successTitle: {
    color: '#15803D',
    fontSize: 20,
    fontWeight: '800',
  },
  successSubtitle: {
    color: '#475569',
    fontSize: 14,
    textAlign: 'center',
  },
  // Error
  errorSection: {
    alignItems: 'center',
    paddingVertical: 20,
    gap: 12,
    width: '100%',
  },
  errorTitle: {
    color: '#DC2626',
    fontSize: 18,
    fontWeight: '800',
  },
  errorMsg: {
    color: '#475569',
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 18,
  },
  // Warning Modal
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  warningCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 22,
    width: '100%',
    ...Shadows.modal,
  },
  warningIconRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 14,
  },
  warningTitle: {
    color: '#DC2626',
    fontSize: 17,
    fontWeight: '800',
  },
  warningText: {
    color: '#334155',
    fontSize: 14,
    lineHeight: 21,
    marginBottom: 10,
  },
  warningHint: {
    color: '#15803D',
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600',
    marginBottom: 20,
  },
  warningBtnRow: {
    flexDirection: 'row',
    gap: 10,
  },
  warningCancelBtn: {
    flex: 1,
    backgroundColor: '#DCFCE7',
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  warningCancelText: {
    color: '#15803D',
    fontSize: 13,
    fontWeight: '700',
  },
  warningOkBtn: {
    flex: 1,
    backgroundColor: '#FEE2E2',
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  warningOkText: {
    color: '#DC2626',
    fontSize: 13,
    fontWeight: '700',
  },
});
