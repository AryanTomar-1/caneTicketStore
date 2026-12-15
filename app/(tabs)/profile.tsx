// ─── app/(tabs)/profile.tsx ───────────────────────────────────────────────────
// Kisan Profile Screen matching Stitch design "kissan profile.png"

import React, { useState, useEffect, useCallback, useId } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  Switch,
  StatusBar,
  Modal,
  TextInput,
  Alert,
  Share,
} from 'react-native';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useIsFocused } from '@react-navigation/native';
import { useRouter } from 'expo-router';
import * as Haptics from 'expo-haptics';
import * as Speech from 'expo-speech';
import { ExpoSpeechRecognitionModule, useSpeechRecognitionEvent } from 'expo-speech-recognition';
import {
  VoiceMicButton,
  useVoiceLanguage,
  getVoiceLanguage,
  claimVoiceSession,
  isVoiceSessionOwner,
  releaseVoiceSession,
  stopVoiceSession,
} from '../../components/VoiceMicButton';
import { sanitizeFarmerCode } from '../../utils/inputSanitizers';
import Constants from 'expo-constants';
import { useBackup } from '../../context/BackupContext';
import {
  getFarmerProfile,
  saveFarmerProfile,
  formatDateTime,
} from '../../utils/storage';
import { getFarmerStats, ensureAppOwnerFarmerId } from '../../utils/farmerStorage';
import {
  getAudioGuideEnabled,
  setAudioGuideEnabled,
  speakIfEnabled,
} from '../../utils/audioGuide';
import { FarmerProfile } from '../../types';
import { Shadows } from '../../constants/theme';

export default function ProfileScreen(): React.ReactElement {
  const insets = useSafeAreaInsets();
  const isFocused = useIsFocused();
  const voiceSessionId = useId();
  const router = useRouter();
  const { settings, refreshSettings } = useBackup();

  // Farmer Profile State
  const [profile, setProfile] = useState<FarmerProfile>({
    name: '',
    fatherName: '',
    farmer_code: '',
  });
  const [showEditModal, setShowEditModal] = useState<boolean>(false);
  const [editName, setEditName] = useState<string>('');
  const [editFatherName, setEditFatherName] = useState<string>('');
  const [editCode, setEditCode] = useState<string>('');
  const [farmerCount, setFarmerCount] = useState<number>(0);

  // Voice State for Edit Modal
  const [isVoiceListening, setIsVoiceListening] = useState<boolean>(false);
  const [activeVoiceField, setActiveVoiceField] = useState<'name' | 'fatherName' | null>(null);

  // Audio Guide Switch State
  const [audioGuide, setAudioGuide] = useState<boolean>(true);
  const [voiceLang, updateVoiceLang] = useVoiceLanguage();

  // Modals for About & Privacy Policy
  const [showAboutModal, setShowAboutModal] = useState<boolean>(false);
  const [showPrivacyModal, setShowPrivacyModal] = useState<boolean>(false);

  const appVersion = Constants.expoConfig?.version || '2.4.0';

  const loadData = useCallback(async () => {
    try {
      const p = await getFarmerProfile();
      setProfile(p);
      const ag = await getAudioGuideEnabled();
      setAudioGuide(ag);
      const stats = await getFarmerStats();
      setFarmerCount(stats.total);
    } catch (e) {
      console.warn('Error loading profile:', e);
    }
  }, []);

  useEffect(() => {
    loadData();
    refreshSettings();
  }, [loadData, refreshSettings]);

  // Audio Guide Toggle
  const handleToggleAudio = async (val: boolean) => {
    try {
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      setAudioGuide(val);
      await setAudioGuideEnabled(val);
      if (val) {
        Speech.stop();
        Speech.speak('आवाज सहायता चालू कर दी गई है।', { language: 'hi-IN', rate: 0.95 });
      }
    } catch (e) {
      console.warn('Audio toggle error:', e);
    }
  };

  // Voice Recognition Listeners
  useEffect(() => {
    if (!isFocused && isVoiceSessionOwner(voiceSessionId)) {
      stopVoiceSession(voiceSessionId);
      setIsVoiceListening(false);
      setActiveVoiceField(null);
    }
  }, [isFocused, voiceSessionId]);

  useEffect(() => {
    return () => {
      if (isVoiceSessionOwner(voiceSessionId)) {
        stopVoiceSession(voiceSessionId);
      } else {
        releaseVoiceSession(voiceSessionId);
      }
    };
  }, [voiceSessionId]);

  useSpeechRecognitionEvent('start', () => {
    if (!isFocused || !isVoiceSessionOwner(voiceSessionId)) return;
    setIsVoiceListening(true);
  });
  useSpeechRecognitionEvent('end', () => {
    if (!isVoiceSessionOwner(voiceSessionId)) return;
    releaseVoiceSession(voiceSessionId);
    setIsVoiceListening(false);
    setActiveVoiceField(null);
  });
  useSpeechRecognitionEvent('result', event => {
    if (!isFocused || !isVoiceSessionOwner(voiceSessionId)) return;
    const text = event.results[0]?.transcript ?? '';
    if (!text) return;
    const clean = text.trim();
    if (activeVoiceField === 'name') {
      setEditName(clean);
    } else if (activeVoiceField === 'fatherName') {
      setEditFatherName(clean);
    }
  });
  useSpeechRecognitionEvent('error', () => {
    if (!isVoiceSessionOwner(voiceSessionId)) return;
    releaseVoiceSession(voiceSessionId);
    setIsVoiceListening(false);
    setActiveVoiceField(null);
  });

  const startVoiceInput = async (field: 'name' | 'fatherName') => {
    try {
      if (isVoiceSessionOwner(voiceSessionId) && isVoiceListening) {
        stopVoiceSession(voiceSessionId);
        setIsVoiceListening(false);
        setActiveVoiceField(null);
        return;
      }
      const { granted } = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      if (!granted) {
        Alert.alert('माइक्रोफ़ोन अनुमति आवश्यक है', 'बोलकर नाम भरने के लिए कृपया माइक्रोफ़ोन की अनुमति दें।');
        return;
      }
      claimVoiceSession(voiceSessionId, () => {
        setIsVoiceListening(false);
        setActiveVoiceField(null);
      });
      setActiveVoiceField(field);
      setIsVoiceListening(true);
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      ExpoSpeechRecognitionModule.start({ lang: getVoiceLanguage(), interimResults: true });
    } catch (e) {
      console.warn('Voice recognition error:', e);
      releaseVoiceSession(voiceSessionId);
      setIsVoiceListening(false);
      setActiveVoiceField(null);
    }
  };

  // TTS Read Farmer Info
  const speakFarmerInfo = () => {
    try {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      const text = `किसान का नाम: ${profile.name || 'दर्ज नहीं'}। ${profile.fatherName ? `पिता का नाम: ${profile.fatherName}।` : ''} किसान कोड: ${profile.farmer_code || 'दर्ज नहीं'}।`;
      speakIfEnabled(text, true);
    } catch (e) {
      console.warn('Speak error:', e);
    }
  };

  // Edit Profile Save
  const handleSaveProfile = async () => {
    if (!editName.trim()) {
      Alert.alert('त्रुटि', 'कृपया किसान का नाम दर्ज करें।');
      return;
    }
    const updated: FarmerProfile = {
      ...profile,
      name: editName.trim(),
      fatherName: editFatherName.trim(),
      farmer_code: editCode.trim() || profile.farmer_code,
    };
    await saveFarmerProfile(updated);
    const resolvedProfile = await ensureAppOwnerFarmerId(updated);
    setProfile(resolvedProfile);
    setShowEditModal(false);
    await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    Alert.alert('सफलता', 'किसान प्रोफाइल अपडेट हो गई।');
  };

  const openEditProfile = () => {
    setEditName(profile.name || '');
    setEditFatherName(profile.fatherName || '');
    setEditCode(profile.farmer_code || '');
    setShowEditModal(true);
  };

  // Share App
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

  // Format last sync time nicely for "आज, 10:15 AM"
  const getLastSyncDisplay = (): string => {
    if (!settings.lastBackupAt) return 'सुरक्षित';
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

  // Get first 1 or 2 Hindi letters for avatar
  const getAvatarLetter = (name: string): string => {
    if (!name) return 'कि';
    return name.slice(0, 2);
  };

  return (
    <View style={[styles.container, { paddingTop: Math.max(insets.top, 14) }]}>
      <StatusBar barStyle="light-content" backgroundColor="#1B5E20" />

      {/* Top App Header */}
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <View style={styles.tractorCircle}>
            <MaterialCommunityIcons name="tractor" size={24} color="#15803D" />
          </View>
          <View>
            <Text style={styles.headerSubtitle}>स्मार्ट किसान</Text>
            <Text style={styles.headerTitle}>Kisan Profile</Text>
          </View>
        </View>

        <View style={styles.headerRight}>
          <TouchableOpacity
            style={styles.headerSpeakerBtn}
            onPress={speakFarmerInfo}
            activeOpacity={0.8}
          >
            <Ionicons name="volume-high" size={20} color="#FFFFFF" />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.headerProfileBtn}
            onPress={openEditProfile}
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
        {/* 1. Farmer Identity Card */}
        <View style={[styles.card, styles.farmerCard]}>
          <View style={styles.farmerTopRow}>
            {/* Avatar Circle */}
            <View style={styles.avatarWrapper}>
              <View style={styles.avatarCircle}>
                <Text style={styles.avatarText}>{getAvatarLetter(profile.name)}</Text>
              </View>
              <View style={styles.avatarBadge}>
                <Ionicons name="checkmark-circle" size={18} color="#15803D" />
              </View>
            </View>

            {/* Farmer Details */}
            <View style={styles.farmerInfo}>
              <Text style={styles.farmerName}>{profile.name || 'किसान प्रोफाइल'}</Text>
              {profile.fatherName ? (
                <Text style={styles.farmerFather}>पिता: {profile.fatherName}</Text>
              ) : null}
              <Text style={styles.farmerCode}>कोड: {profile.farmer_code || 'दर्ज नहीं'}</Text>
            </View>

            {/* TTS Speaker Button & Edit Button */}
            <View style={styles.farmerActions}>
              <TouchableOpacity
                style={styles.farmerSpeakerBtn}
                onPress={speakFarmerInfo}
                activeOpacity={0.8}
              >
                <Ionicons name="volume-high" size={20} color="#0369A1" />
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.farmerEditBtn}
                onPress={openEditProfile}
                activeOpacity={0.8}
              >
                <Ionicons name="pencil-outline" size={16} color="#64748B" />
              </TouchableOpacity>
            </View>
          </View>

          {/* Connected Google Account Pill Box */}
          <View style={styles.googleAccountBox}>
            <View style={styles.googleAccountTop}>
              <View style={styles.googleAccountStatus}>
                <Ionicons
                  name={settings.enabled ? 'checkmark-circle' : 'alert-circle-outline'}
                  size={18}
                  color={settings.enabled ? '#16A34A' : '#94A3B8'}
                />
                <Text
                  style={[
                    styles.googleAccountStatusText,
                    { color: settings.enabled ? '#14532D' : '#475569' },
                  ]}
                >
                  {settings.enabled ? 'Google खाता जुड़ा हुआ है' : 'खाता नहीं जुड़ा है'}
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => router.push('/backup-setup' as any)}
                activeOpacity={0.7}
              >
                <Text style={styles.googleAccountChangeText}>
                  {settings.enabled ? 'खाता बदलें' : 'खाता जोड़ें'}
                </Text>
              </TouchableOpacity>
            </View>

            <View style={styles.googleAccountEmailRow}>
              <Ionicons name="mail-outline" size={16} color="#475569" />
              <Text style={styles.googleAccountEmail}>
                {settings.googleEmail || 'example@gmail.com'}
              </Text>
            </View>
          </View>
        </View>

        {/* 2. My Farmers / मेरे किसान Section */}
        <View style={styles.sectionHeaderRow}>
          <View style={styles.sectionTitleRow}>
            <Ionicons name="people" size={20} color="#15803D" />
            <Text style={styles.sectionTitle}>मेरे किसान (My Farmers)</Text>
          </View>
          <View style={[styles.cloudBadge, { backgroundColor: '#DCFCE7' }]}>
            <Text style={[styles.cloudBadgeText, { color: '#15803D' }]}>
              {farmerCount} किसान दर्ज
            </Text>
          </View>
        </View>

        <TouchableOpacity
          style={[styles.card, { borderColor: '#86EFAC' }]}
          onPress={() => {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            router.push('/farmers' as any);
          }}
          activeOpacity={0.85}
        >
          <View style={styles.backupCardTop}>
            <View style={[styles.backupIconBox, { backgroundColor: '#15803D' }]}>
              <Ionicons name="people-circle" size={26} color="#FFFFFF" />
            </View>
            <View style={styles.backupCardTexts}>
              <Text style={styles.backupCardTitle}>किसान डायरेक्टरी व प्रबंधन</Text>
              <Text style={styles.backupCardSubtitle}>
                सत्यापित, अधूरे व अनंतिम किसान, विलय और सुधार...
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={20} color="#94A3B8" />
          </View>

          <View style={[styles.backupStatusPill, { backgroundColor: '#F0FDF4' }]}>
            <View style={styles.backupStatusLeft}>
              <View style={[styles.statusDot, { backgroundColor: '#15803D' }]} />
              <Text style={[styles.backupStatusLabel, { color: '#15803D' }]}>केंद्रीय डायरेक्टरी:</Text>
            </View>
            <Text style={[styles.backupStatusTime, { color: '#166534', fontWeight: '700' }]}>
              किसान सूची देखें →
            </Text>
          </View>
        </TouchableOpacity>

        {/* 3. Backup & Restore Section */}
        <View style={styles.sectionHeaderRow}>
          <View style={styles.sectionTitleRow}>
            <MaterialCommunityIcons name="sync" size={20} color="#B45309" />
            <Text style={styles.sectionTitle}>बैकअप और रीस्टोर</Text>
          </View>
          <View style={styles.cloudBadge}>
            <Text style={styles.cloudBadgeText}>क्लाउड सुरक्षित</Text>
          </View>
        </View>

        <TouchableOpacity
          style={[styles.card, styles.backupCard]}
          onPress={() => router.push('/backup-restore' as any)}
          activeOpacity={0.85}
        >
          <View style={styles.backupCardTop}>
            <View style={styles.backupIconBox}>
              <Ionicons name="cloud-outline" size={24} color="#FFFFFF" />
            </View>
            <View style={styles.backupCardTexts}>
              <Text style={styles.backupCardTitle}>डेटा बैकअप एवं सुरक्षा</Text>
              <Text style={styles.backupCardSubtitle}>
                Google Drive और फोन मेमोरी में डेटा...
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={20} color="#94A3B8" />
          </View>

          <View style={styles.backupStatusPill}>
            <View style={styles.backupStatusLeft}>
              <View style={styles.statusDot} />
              <Text style={styles.backupStatusLabel}>सुरक्षित स्थिति:</Text>
            </View>
            <Text style={styles.backupStatusTime}>{getLastSyncDisplay()}</Text>
          </View>
        </TouchableOpacity>

        {/* 3. Settings Section */}
        <View style={styles.sectionHeaderRow}>
          <View style={styles.sectionTitleRow}>
            <Ionicons name="settings-sharp" size={18} color="#15803D" />
            <Text style={styles.sectionTitle}>सेटिंग्स</Text>
          </View>
        </View>

        <View style={[styles.card, styles.settingsCard]}>
          {/* Audio Guide Toggle */}
          <View style={styles.settingRow}>
            <View style={styles.settingIconBoxBlue}>
              <Ionicons name="chatbubble-ellipses-outline" size={20} color="#2563EB" />
            </View>
            <View style={styles.settingTexts}>
              <Text style={styles.settingTitle}>आवाज सहायता (Audio Guide)</Text>
              <Text
                style={[
                  styles.settingSubtitle,
                  { color: audioGuide ? '#15803D' : '#64748B' },
                ]}
              >
                {audioGuide ? 'चालू (Audio Assistance On)' : 'बंद (Audio Assistance Off)'}
              </Text>
            </View>
            <Switch
              value={audioGuide}
              onValueChange={handleToggleAudio}
              trackColor={{ false: '#D1D5DB', true: '#86EFAC' }}
              thumbColor={audioGuide ? '#15803D' : '#F4F4F5'}
            />
          </View>

          <View style={styles.settingDivider} />

          {/* Mic Language Setting (Hindi / English) */}
          <View style={styles.settingRow}>
            <View style={styles.settingIconBoxBlue}>
              <Ionicons name="mic-outline" size={20} color="#2563EB" />
            </View>
            <View style={styles.settingTexts}>
              <Text style={styles.settingTitle}>माइक की भाषा (Mic Language)</Text>
              <Text style={[styles.settingSubtitle, { color: '#15803D' }]}>
                {voiceLang === 'hi-IN'
                  ? 'हिंदी (बोलने पर हिंदी में लिखेगा)'
                  : 'English (बोलने पर English में लिखेगा)'}
              </Text>
            </View>
            <View style={{ flexDirection: 'row', backgroundColor: '#F1F5F9', borderRadius: 10, padding: 3, gap: 2 }}>
              <TouchableOpacity
                onPress={async () => {
                  await Haptics.selectionAsync();
                  await updateVoiceLang('hi-IN');
                }}
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 6,
                  borderRadius: 8,
                  backgroundColor: voiceLang === 'hi-IN' ? '#15803D' : 'transparent',
                }}
                activeOpacity={0.75}
              >
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: '700',
                    color: voiceLang === 'hi-IN' ? '#FFFFFF' : '#475569',
                  }}
                >
                  हिंदी
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={async () => {
                  await Haptics.selectionAsync();
                  await updateVoiceLang('en-IN');
                }}
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 6,
                  borderRadius: 8,
                  backgroundColor: voiceLang === 'en-IN' ? '#15803D' : 'transparent',
                }}
                activeOpacity={0.75}
              >
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: '700',
                    color: voiceLang === 'en-IN' ? '#FFFFFF' : '#475569',
                  }}
                >
                  EN
                </Text>
              </TouchableOpacity>
            </View>
          </View>

          <View style={styles.settingDivider} />

          {/* Rate & Payment Settings Navigation */}
          <TouchableOpacity
            style={styles.settingRow}
            onPress={() => router.push('/rate-payment-settings' as any)}
            activeOpacity={0.7}
          >
            <View style={styles.settingIconBoxGreen}>
              <Ionicons name="cash-outline" size={20} color="#15803D" />
            </View>
            <View style={styles.settingTexts}>
              <Text style={styles.settingTitle}>रेट और भुगतान सेटिंग्स</Text>
              <Text style={styles.settingSubtitle}>
                सीजन दर (₹/क्विंटल) और भुगतान कटऑफ तारीख
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color="#94A3B8" />
          </TouchableOpacity>

          <View style={styles.settingDivider} />

          <TouchableOpacity
            style={styles.settingRow}
            onPress={() => router.push('/cane-enquiry' as any)}
            activeOpacity={0.7}
          >
            <View style={styles.settingIconBoxGreen}>
              <Ionicons name="search-outline" size={20} color="#15803D" />
            </View>
            <View style={styles.settingTexts}>
              <Text style={styles.settingTitle}>CaneUP किसान पूछताछ</Text>
              <Text style={styles.settingSubtitle}>कैप्चा और UGC से सप्लाई विवरण देखें</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color="#94A3B8" />
          </TouchableOpacity>
        </View>

        {/* 4. Other Information Section */}
        <View style={styles.sectionHeaderRow}>
          <View style={styles.sectionTitleRow}>
            <Ionicons name="information-circle-outline" size={20} color="#B45309" />
            <Text style={styles.sectionTitle}>अन्य जानकारी</Text>
          </View>
        </View>

        <View style={[styles.card, styles.infoCard]}>
          {/* About Smart Kissan */}
          <TouchableOpacity
            style={styles.infoRow}
            onPress={() => setShowAboutModal(true)}
            activeOpacity={0.7}
          >
            <View style={styles.settingIconBoxBlue}>
              <Ionicons name="phone-portrait-outline" size={20} color="#2563EB" />
            </View>
            <View style={styles.settingTexts}>
              <Text style={styles.settingTitle}>Smart Kissan के बारे में</Text>
              <Text style={styles.settingSubtitle}>गन्ना किसान डिजिटल ई-पर्ची पोर्टल</Text>
            </View>
            <View style={styles.versionBadge}>
              <Text style={styles.versionBadgeText}>v{appVersion}</Text>
            </View>
          </TouchableOpacity>

          <View style={styles.settingDivider} />

          {/* Privacy Policy */}
          <TouchableOpacity
            style={styles.infoRow}
            onPress={() => setShowPrivacyModal(true)}
            activeOpacity={0.7}
          >
            <View style={styles.settingIconBoxBlue}>
              <Ionicons name="shield-checkmark-outline" size={20} color="#2563EB" />
            </View>
            <View style={styles.settingTexts}>
              <Text style={styles.settingTitle}>गोपनीयता नीति (Privacy Policy)</Text>
              <Text style={styles.settingSubtitle}>डेटा सुरक्षा, अधिकार एवं नियम</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color="#94A3B8" />
          </TouchableOpacity>

          <View style={styles.settingDivider} />

          {/* Share App */}
          <TouchableOpacity
            style={styles.infoRow}
            onPress={handleShareApp}
            activeOpacity={0.7}
          >
            <View style={styles.settingIconBoxGreen}>
              <Ionicons name="share-social-outline" size={20} color="#15803D" />
            </View>
            <View style={styles.settingTexts}>
              <Text style={styles.settingTitle}>किसान भाइयों को शेयर करें</Text>
              <Text style={styles.settingSubtitle}>व्हाट्सएप पर ऐप लिंक भेजें</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color="#94A3B8" />
          </TouchableOpacity>
        </View>
      </ScrollView>

      {/* Edit Profile Modal */}
      <Modal visible={showEditModal} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>किसान प्रोफाइल अपडेट करें</Text>
              <TouchableOpacity onPress={() => setShowEditModal(false)}>
                <Ionicons name="close" size={22} color="#64748B" />
              </TouchableOpacity>
            </View>

            {/* Name Input with Mic */}
            <View style={styles.inputGroup}>
              <View style={styles.labelMicRow}>
                <Text style={styles.inputLabel}>किसान का नाम</Text>
                <TouchableOpacity
                  style={[
                    styles.micBadgeBtn,
                    isVoiceListening && activeVoiceField === 'name' && styles.micBadgeBtnActive,
                  ]}
                  onPress={() => startVoiceInput('name')}
                  activeOpacity={0.7}
                >
                  <Ionicons
                    name={isVoiceListening && activeVoiceField === 'name' ? 'mic' : 'mic-outline'}
                    size={15}
                    color={isVoiceListening && activeVoiceField === 'name' ? '#FFFFFF' : '#15803D'}
                  />
                  <Text
                    style={[
                      styles.micBadgeText,
                      isVoiceListening && activeVoiceField === 'name' && styles.micBadgeTextActive,
                    ]}
                  >
                    बोलें
                  </Text>
                </TouchableOpacity>
              </View>
              <TextInput
                style={styles.modalInput}
                value={editName}
                onChangeText={setEditName}
                placeholder="उदा. राजेश चौधरी"
                placeholderTextColor="#94A3B8"
              />
            </View>

            {/* Father's Name Input with Mic */}
            <View style={styles.inputGroup}>
              <View style={styles.labelMicRow}>
                <Text style={styles.inputLabel}>पिता का नाम</Text>
                <TouchableOpacity
                  style={[
                    styles.micBadgeBtn,
                    isVoiceListening && activeVoiceField === 'fatherName' && styles.micBadgeBtnActive,
                  ]}
                  onPress={() => startVoiceInput('fatherName')}
                  activeOpacity={0.7}
                >
                  <Ionicons
                    name={isVoiceListening && activeVoiceField === 'fatherName' ? 'mic' : 'mic-outline'}
                    size={15}
                    color={isVoiceListening && activeVoiceField === 'fatherName' ? '#FFFFFF' : '#15803D'}
                  />
                  <Text
                    style={[
                      styles.micBadgeText,
                      isVoiceListening && activeVoiceField === 'fatherName' && styles.micBadgeTextActive,
                    ]}
                  >
                    बोलें
                  </Text>
                </TouchableOpacity>
              </View>
              <TextInput
                style={styles.modalInput}
                value={editFatherName}
                onChangeText={setEditFatherName}
                placeholder="उदा. श्री रामपाल सिंह"
                placeholderTextColor="#94A3B8"
              />
            </View>

            {/* Farmer Code */}
            <View style={styles.inputGroup}>
              <View style={styles.labelMicRow}>
                <Text style={styles.inputLabel}>किसान कोड / सट्टा क्र.</Text>
                <VoiceMicButton
                  variant="badge"
                  size={15}
                  onResult={t => setEditCode(sanitizeFarmerCode(t))}
                />
              </View>
              <TextInput
                style={styles.modalInput}
                value={editCode}
                onChangeText={setEditCode}
                placeholder="उदा. 48910"
                placeholderTextColor="#94A3B8"
              />
            </View>

            <View style={styles.modalBtnRow}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={() => setShowEditModal(false)}
              >
                <Text style={styles.modalCancelBtnText}>रद्द करें</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.modalSaveBtn}
                onPress={handleSaveProfile}
              >
                <Text style={styles.modalSaveBtnText}>सेव करें</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* About App Modal */}
      <Modal visible={showAboutModal} transparent animationType="slide">
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <MaterialCommunityIcons name="tractor" size={24} color="#15803D" />
                <Text style={styles.modalTitle}>Smart Kissan</Text>
              </View>
              <TouchableOpacity onPress={() => setShowAboutModal(false)}>
                <Ionicons name="close" size={22} color="#64748B" />
              </TouchableOpacity>
            </View>

            <ScrollView style={{ maxHeight: 340 }}>
              <Text style={styles.aboutText}>
                🌾 <Text style={{ fontWeight: '700' }}>Smart Kissan</Text> गन्ना किसानों के
                लिए बनाया गया संपूर्ण डिजिटल पर्ची एवं वजन रिकॉर्ड ऐप है।
              </Text>
              <Text style={styles.aboutBullet}>
                • प्रत्येक सीजन की पर्चियां सुरक्षित रूप से दर्ज करें।
              </Text>
              <Text style={styles.aboutBullet}>
                • माइक से बोलकर आवाज (Voice) में त्वरित पर्ची एंट्री करें।
              </Text>
              <Text style={styles.aboutBullet}>
                • Google Drive पर क्लाउड बैकअप और ऑफलाइन फोन बैकअप।
              </Text>
              <Text style={styles.aboutBullet}>
                • मिल भुगतान कटऑफ तिथि और सीजन दर के अनुसार लाइव भुगतान विश्लेषण।
              </Text>
              <Text style={styles.aboutBullet}>
                • बिना इंटरनेट के भी पूर्णतः कार्यशील।
              </Text>
              <View style={{ height: 12 }} />
              <Text style={styles.aboutVersion}>संस्करण: v{appVersion}</Text>
            </ScrollView>

            <TouchableOpacity
              style={styles.modalSingleBtn}
              onPress={() => setShowAboutModal(false)}
              activeOpacity={0.85}
            >
              <Text style={styles.modalSingleBtnText}>ठीक है</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Privacy Policy Modal */}
      <Modal visible={showPrivacyModal} transparent animationType="slide">
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Ionicons name="shield-checkmark" size={22} color="#15803D" />
                <Text style={styles.modalTitle}>गोपनीयता नीति</Text>
              </View>
              <TouchableOpacity onPress={() => setShowPrivacyModal(false)}>
                <Ionicons name="close" size={22} color="#64748B" />
              </TouchableOpacity>
            </View>

            <ScrollView style={{ maxHeight: 360 }}>
              <Text style={styles.privacyHeading}>1. आपका डेटा, आपकी सुरक्षा</Text>
              <Text style={styles.aboutText}>
                आपकी गन्ना पर्चियों और तुलाई का डेटा केवल आपके फोन मेमोरी और आपके निजी Google
                Drive खाते में सुरक्षित रहता है।
              </Text>

              <Text style={styles.privacyHeading}>2. कोई बाहरी सर्वर नहीं</Text>
              <Text style={styles.aboutText}>
                ऐप आपके स्थानीय पर्ची रिकॉर्ड को किसी बाहरी सर्वर पर अपलोड नहीं करता। CaneUP
                पूछताछ चुनने पर UGC और कैप्चा configured backend से CaneUP को भेजे जाते हैं;
                backend केवल सत्र को अस्थायी रूप से रखता है और खोज परिणाम ऐप में सेव नहीं होता।
              </Text>

              <Text style={styles.privacyHeading}>3. Google Drive अनुमतियां</Text>
              <Text style={styles.aboutText}>
                Google Drive का उपयोग केवल ऐप के अपने बैकअप फ़ोल्डर (SmartKissan_Backup) को
                बनाने और सिंक करने के लिए किया जाता है।
              </Text>

              <Text style={styles.privacyHeading}>4. ऑफलाइन सुरक्षा</Text>
              <Text style={styles.aboutText}>
                बिना इंटरनेट के भी आपकी पर्चियां सुरक्षित रहती हैं। इंटरनेट मिलते ही डेटा
                Google Drive पर सिंक हो जाता है।
              </Text>
            </ScrollView>

            <TouchableOpacity
              style={styles.modalSingleBtn}
              onPress={() => setShowPrivacyModal(false)}
              activeOpacity={0.85}
            >
              <Text style={styles.modalSingleBtnText}>स्वीकार है</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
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
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  tractorCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#DCFCE7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerSubtitle: {
    color: 'rgba(255, 255, 255, 0.85)',
    fontSize: 12,
    fontWeight: '500',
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
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 16,
    marginTop: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    ...Shadows.card,
  },
  // Farmer Card
  farmerCard: {
    paddingVertical: 18,
  },
  farmerTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  avatarWrapper: {
    position: 'relative',
  },
  avatarCircle: {
    width: 62,
    height: 62,
    borderRadius: 31,
    backgroundColor: '#86EFAC',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    color: '#14532D',
    fontSize: 24,
    fontWeight: '800',
  },
  avatarBadge: {
    position: 'absolute',
    bottom: -2,
    right: -2,
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
  },
  farmerInfo: {
    flex: 1,
  },
  farmerName: {
    color: '#0F172A',
    fontSize: 19,
    fontWeight: '800',
    marginBottom: 2,
  },
  farmerCode: {
    color: '#475569',
    fontSize: 13,
    fontWeight: '600',
    marginBottom: 2,
  },
  farmerSociety: {
    color: '#15803D',
    fontSize: 12,
    fontWeight: '700',
  },
  farmerActions: {
    alignItems: 'center',
    gap: 8,
  },
  farmerSpeakerBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#E0F2FE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  farmerEditBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  googleAccountBox: {
    backgroundColor: '#EFF6FF',
    borderRadius: 12,
    padding: 12,
    marginTop: 16,
    borderWidth: 1,
    borderColor: '#DBEAFE',
  },
  googleAccountTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  googleAccountStatus: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  googleAccountStatusText: {
    fontSize: 13,
    fontWeight: '700',
  },
  googleAccountChangeText: {
    color: '#166534',
    fontSize: 13,
    fontWeight: '700',
    textDecorationLine: 'underline',
  },
  googleAccountEmailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingLeft: 2,
  },
  googleAccountEmail: {
    color: '#334155',
    fontSize: 13,
    fontWeight: '600',
  },
  // Section Headers
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 20,
    marginBottom: 2,
    paddingHorizontal: 2,
  },
  sectionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sectionTitle: {
    color: '#0F172A',
    fontSize: 16,
    fontWeight: '800',
  },
  cloudBadge: {
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#BBF7D0',
  },
  cloudBadgeText: {
    color: '#15803D',
    fontSize: 12,
    fontWeight: '700',
  },
  // Backup Card
  backupCard: {
    padding: 16,
  },
  backupCardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  backupIconBox: {
    width: 48,
    height: 48,
    borderRadius: 12,
    backgroundColor: '#166534',
    alignItems: 'center',
    justifyContent: 'center',
  },
  backupCardTexts: {
    flex: 1,
  },
  backupCardTitle: {
    color: '#0F172A',
    fontSize: 16,
    fontWeight: '800',
    marginBottom: 2,
  },
  backupCardSubtitle: {
    color: '#64748B',
    fontSize: 13,
    fontWeight: '500',
  },
  backupStatusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F1F5F9',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginTop: 14,
  },
  backupStatusLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#16A34A',
  },
  backupStatusLabel: {
    color: '#334155',
    fontSize: 13,
    fontWeight: '600',
  },
  backupStatusTime: {
    color: '#15803D',
    fontSize: 13,
    fontWeight: '700',
  },
  // Settings Card
  settingsCard: {
    paddingVertical: 10,
    paddingHorizontal: 16,
  },
  settingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    gap: 12,
  },
  settingIconBoxBlue: {
    width: 42,
    height: 42,
    borderRadius: 12,
    backgroundColor: '#EFF6FF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  settingIconBoxGreen: {
    width: 42,
    height: 42,
    borderRadius: 12,
    backgroundColor: '#DCFCE7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  settingTexts: {
    flex: 1,
  },
  settingTitle: {
    color: '#0F172A',
    fontSize: 15,
    fontWeight: '700',
    marginBottom: 2,
  },
  settingSubtitle: {
    fontSize: 12,
    fontWeight: '500',
  },
  settingDivider: {
    height: 1,
    backgroundColor: '#F1F5F9',
    marginVertical: 4,
  },
  // Info Card
  infoCard: {
    paddingVertical: 8,
    paddingHorizontal: 16,
  },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    gap: 12,
  },
  versionBadge: {
    backgroundColor: '#EFF6FF',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
  },
  versionBadgeText: {
    color: '#1D4ED8',
    fontSize: 12,
    fontWeight: '700',
  },
  // Modal styles
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    paddingHorizontal: 20,
  },
  modalCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 20,
    ...Shadows.modal,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  modalTitle: {
    color: '#0F172A',
    fontSize: 18,
    fontWeight: '800',
  },
  inputGroup: {
    marginBottom: 12,
  },
  inputLabel: {
    color: '#334155',
    fontSize: 13,
    fontWeight: '600',
    marginBottom: 6,
  },
  modalInput: {
    backgroundColor: '#F8FAF6',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    color: '#0F172A',
  },
  modalBtnRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 16,
  },
  modalCancelBtn: {
    flex: 1,
    backgroundColor: '#F1F5F9',
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
  },
  modalCancelBtnText: {
    color: '#475569',
    fontSize: 14,
    fontWeight: '700',
  },
  modalSaveBtn: {
    flex: 1,
    backgroundColor: '#15803D',
    borderRadius: 10,
    paddingVertical: 12,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalSaveBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  modalSingleBtn: {
    backgroundColor: '#15803D',
    borderRadius: 12,
    paddingVertical: 14,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
    marginTop: 16,
  },
  modalSingleBtnText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
  },
  farmerFather: {
    color: '#475569',
    fontSize: 12,
    fontWeight: '600',
    marginTop: 1,
  },
  labelMicRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  micBadgeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 12,
  },
  micBadgeBtnActive: {
    backgroundColor: '#15803D',
  },
  micBadgeText: {
    color: '#15803D',
    fontSize: 11,
    fontWeight: '700',
  },
  micBadgeTextActive: {
    color: '#FFFFFF',
  },
  aboutText: {
    color: '#334155',
    fontSize: 14,
    lineHeight: 22,
    marginBottom: 8,
  },
  aboutBullet: {
    color: '#334155',
    fontSize: 13,
    lineHeight: 20,
    marginBottom: 6,
  },
  aboutVersion: {
    color: '#64748B',
    fontSize: 12,
    fontWeight: '600',
  },
  privacyHeading: {
    color: '#15803D',
    fontSize: 14,
    fontWeight: '700',
    marginTop: 10,
    marginBottom: 4,
  },
});
