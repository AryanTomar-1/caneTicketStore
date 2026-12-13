// ─── components/KisanHisaabSection.tsx ──────────────────────────────────────────
// Farmer-to-Farmer "किसान हिसाब" UI component for Home Screen.
// Displays:
//  1. Missing profile prompt if Kisan Name / Code is missing
//  2. Empty transactions state if no give/receive parchis found
//  3. Overall Summary Card (कुल देना, कुल लेना, अंतिम हिसाब)
//  4. Farmer-wise compact calculation cards directly on Home Screen

import React, { useState, useMemo, useId, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Modal,
  TextInput,
  ActivityIndicator,
  Alert,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useIsFocused } from '@react-navigation/native';
import { useRouter } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { ExpoSpeechRecognitionModule, useSpeechRecognitionEvent } from 'expo-speech-recognition';
import { Ticket, FarmerProfile, Farmer } from '../types';
import { calculateKisanHisaab, FarmerHisaabItem } from '../utils/kisanHisaabHelpers';
import { saveFarmerProfile } from '../utils/storage';
import { getAllFarmers, ensureAppOwnerFarmerId } from '../utils/farmerStorage';
import { sanitizeName, sanitizeFarmerCode } from '../utils/inputSanitizers';
import { Shadows } from '../constants/theme';
import {
  VoiceMicButton,
  getVoiceLanguage,
  claimVoiceSession,
  isVoiceSessionOwner,
  releaseVoiceSession,
  stopVoiceSession,
} from './VoiceMicButton';

interface Props {
  seasonId: string;
  seasonRate: number;
  tickets: Ticket[];
  profile: FarmerProfile | null;
  onProfileUpdated?: () => void;
}

export default function KisanHisaabSection({
  seasonId,
  seasonRate,
  tickets,
  profile,
  onProfileUpdated,
}: Props): React.ReactElement {
  const router = useRouter();

  // Central Directory Farmers State
  const [allFarmers, setAllFarmers] = useState<Farmer[]>([]);

  // Profile Edit Modal State
  const [showProfileModal, setShowProfileModal] = useState<boolean>(false);
  const [inputName, setInputName] = useState<string>('');
  const [inputFatherName, setInputFatherName] = useState<string>('');
  const [inputCode, setInputCode] = useState<string>('');
  const [validationError, setValidationError] = useState<string>('');
  const [isSaving, setIsSaving] = useState<boolean>(false);

  // Voice speech-to-text state
  const voiceSessionId = useId();
  const isFocused = useIsFocused();
  const [isListening, setIsListening] = useState<boolean>(false);
  const [activeVoiceField, setActiveVoiceField] = useState<'name' | 'fatherName' | null>(null);

  useEffect(() => {
    if (!isFocused && isVoiceSessionOwner(voiceSessionId)) {
      stopVoiceSession(voiceSessionId);
      setIsListening(false);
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
    setIsListening(true);
  });
  useSpeechRecognitionEvent('end', () => {
    if (!isVoiceSessionOwner(voiceSessionId)) return;
    releaseVoiceSession(voiceSessionId);
    setIsListening(false);
    setActiveVoiceField(null);
  });
  useSpeechRecognitionEvent('result', event => {
    if (!isFocused || !isVoiceSessionOwner(voiceSessionId)) return;
    const text = event.results[0]?.transcript ?? '';
    if (!text) return;
    const sanitized = sanitizeName(text);
    if (activeVoiceField === 'name') {
      setInputName(sanitized);
    } else if (activeVoiceField === 'fatherName') {
      setInputFatherName(sanitized);
    }
  });
  useSpeechRecognitionEvent('error', () => {
    if (!isVoiceSessionOwner(voiceSessionId)) return;
    releaseVoiceSession(voiceSessionId);
    setIsListening(false);
    setActiveVoiceField(null);
  });

  const handleStartVoice = async (field: 'name' | 'fatherName') => {
    if (isVoiceSessionOwner(voiceSessionId) && isListening && activeVoiceField === field) {
      stopVoiceSession(voiceSessionId);
      setIsListening(false);
      setActiveVoiceField(null);
      return;
    }

    try {
      const { granted } = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      if (!granted) {
        Alert.alert('अनुमति आवश्यक', 'माइक उपयोग करने के लिए माइक्रोफ़ोन अनुमति दें।');
        return;
      }
      claimVoiceSession(voiceSessionId, () => {
        setIsListening(false);
        setActiveVoiceField(null);
      });
      setActiveVoiceField(field);
      setIsListening(true);
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      ExpoSpeechRecognitionModule.start({ lang: getVoiceLanguage(), interimResults: true });
    } catch (e) {
      console.warn('Voice error:', e);
      releaseVoiceSession(voiceSessionId);
      setIsListening(false);
      setActiveVoiceField(null);
    }
  };

  // Open Add/Edit Profile Modal
  const handleOpenProfileModal = () => {
    setInputName(profile?.name || '');
    setInputFatherName(profile?.fatherName || '');
    setInputCode(profile?.farmer_code || '');
    setValidationError('');
    setShowProfileModal(true);
  };

  // Save profile and refresh
  const handleSaveProfile = async () => {
    const trimmedName = inputName.trim();
    const trimmedCode = inputCode.trim();

    if (!trimmedName) {
      setValidationError('कृपया किसान का नाम दर्ज करें।');
      return;
    }
    if (!trimmedCode) {
      setValidationError('कृपया किसान कोड दर्ज करें।');
      return;
    }

    try {
      setIsSaving(true);
      const updatedProfile: FarmerProfile = {
        ...(profile || {}),
        name: trimmedName,
        fatherName: inputFatherName.trim(),
        farmer_code: trimmedCode,
        society: profile?.society,
        phone: profile?.phone,
      };
      await saveFarmerProfile(updatedProfile);
      await ensureAppOwnerFarmerId(updatedProfile);
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setShowProfileModal(false);
      onProfileUpdated?.();
    } catch {
      Alert.alert('त्रुटि', 'प्रोफाइल सहेजने में विफल।');
    } finally {
      setIsSaving(false);
    }
  };

  // Sync directory farmers and ensure logged-in user has a central Farmer UUID
  React.useEffect(() => {
    getAllFarmers().then(setAllFarmers).catch(() => {});
    if (profile && !profile.farmerId && profile.name) {
      ensureAppOwnerFarmerId(profile)
        .then(updated => {
          if (updated.farmerId && updated.farmerId !== profile.farmerId) {
            onProfileUpdated?.();
          }
        })
        .catch(() => {});
    }
  }, [profile, onProfileUpdated]);

  // ── Calculation ─────────────────────────────────────────────────────────────
  const hisaab = useMemo(() => {
    return calculateKisanHisaab({
      tickets,
      profile,
      seasonRate,
      allFarmers,
    });
  }, [tickets, profile, seasonRate, allFarmers]);

  return (
    <View style={styles.container}>
      {/* ── 1. SECTION HEADER ── */}
      <View style={styles.headerRow}>
        <View style={{ flex: 1 }}>
          <View style={styles.titleWithIcon}>
            <Ionicons name="swap-horizontal" size={20} color="#15803D" />
            <Text style={styles.sectionTitle}>किसान हिसाब</Text>
          </View>
          <Text style={styles.sectionSubtitle}>आपका दूसरे किसानों के साथ लेन-देन</Text>
        </View>
        <View style={styles.seasonBadge}>
          <Text style={styles.seasonBadgeText}>{seasonId}</Text>
        </View>
      </View>

      {/* ── 2. STATE A: MISSING PROFILE INFORMATION ── */}
      {!hisaab.hasProfile ? (
        <View style={styles.missingProfileCard}>
          <View style={styles.missingIconCircle}>
            <Ionicons name="person-circle-outline" size={38} color="#D97706" />
          </View>
          <Text style={styles.missingTitle}>किसान की जानकारी आवश्यक है</Text>
          <Text style={styles.missingSubtitle}>
            अपना किसान हिसाब देखने के लिए अपना किसान नाम और कोड जोड़ें।
          </Text>
          <TouchableOpacity
            style={styles.addProfileBtn}
            onPress={handleOpenProfileModal}
            activeOpacity={0.8}
          >
            <Ionicons name="add-circle-outline" size={18} color="#FFFFFF" />
            <Text style={styles.addProfileBtnText}>+ किसान की जानकारी जोड़ें</Text>
          </TouchableOpacity>
        </View>
      ) : hisaab.farmers.length === 0 ? (
        /* ── 3. STATE B: NO MATCHING TRANSACTIONS ── */
        <View style={styles.emptyCard}>
          <View style={styles.emptyIconCircle}>
            <Ionicons name="leaf-outline" size={32} color="#15803D" />
          </View>
          <Text style={styles.emptyTitle}>कोई लेन-देन नहीं मिला</Text>
          <Text style={styles.emptySubtitle}>
            सीज़न {seasonId} में अभी किसी दूसरे किसान के साथ कोई लेन-देन नहीं मिला।
          </Text>
        </View>
      ) : (
        /* ── 4. STATE C: COMPLETED KISAN HISAAB WITH DATA ── */
        <View style={styles.contentWrap}>
          {/* Overall Summary Card */}
          <View style={styles.overallSummaryCard}>
            <View style={styles.summaryTopHeader}>
              <View style={styles.summaryHeaderLeft}>
                <Ionicons name="calculator-outline" size={17} color="#15803D" />
                <Text style={styles.summaryCardTitle}>कुल हिसाब सारांश</Text>
              </View>
              {seasonRate > 0 && (
                <Text style={styles.rateNoteText}>दर: ₹{seasonRate}/Q</Text>
              )}
            </View>

            {/* 2-Column Give / Receive */}
            <View style={styles.overallColumnsRow}>
              {/* देना Column */}
              <View style={styles.overallCol}>
                <View style={styles.colLabelRow}>
                  <Ionicons name="arrow-up-circle" size={15} color="#B45309" />
                  <Text style={styles.colLabelGive}>कुल देना</Text>
                </View>
                <Text style={styles.colQuintals}>
                  {hisaab.totalGiveQuintals.toFixed(2)}{' '}
                  <Text style={styles.colUnit}>क्विंटल</Text>
                </Text>
                <Text style={styles.colAmountGive}>
                  ₹{hisaab.totalGiveAmount.toLocaleString('en-IN')}
                </Text>
              </View>

              <View style={styles.colDivider} />

              {/* लेना Column */}
              <View style={styles.overallCol}>
                <View style={styles.colLabelRow}>
                  <Ionicons name="arrow-down-circle" size={15} color="#15803D" />
                  <Text style={styles.colLabelReceive}>कुल लेना</Text>
                </View>
                <Text style={styles.colQuintals}>
                  {hisaab.totalReceiveQuintals.toFixed(2)}{' '}
                  <Text style={styles.colUnit}>क्विंटल</Text>
                </Text>
                <Text style={styles.colAmountReceive}>
                  ₹{hisaab.totalReceiveAmount.toLocaleString('en-IN')}
                </Text>
              </View>
            </View>

            {/* Divider */}
            <View style={styles.summaryHorizontalDivider} />

            {/* Net Hisaab Final Footer */}
            <View style={styles.finalHisaabRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.finalHisaabLabel}>अंतिम हिसाब</Text>
                {hisaab.overallStatus === 'receive' ? (
                  <Text style={styles.finalHisaabDescGreen}>
                    {hisaab.overallNetQuintals.toFixed(2)} क्विंटल का पैसा लेना है
                  </Text>
                ) : hisaab.overallStatus === 'give' ? (
                  <Text style={styles.finalHisaabDescAmber}>
                    {Math.abs(hisaab.overallNetQuintals).toFixed(2)} क्विंटल का पैसा देना है
                  </Text>
                ) : (
                  <Text style={styles.finalHisaabDescMuted}>हिसाब बराबर है</Text>
                )}
              </View>

              <View
                style={[
                  styles.finalBadge,
                  hisaab.overallStatus === 'receive'
                    ? styles.finalBadgeReceive
                    : hisaab.overallStatus === 'give'
                    ? styles.finalBadgeGive
                    : styles.finalBadgeSettled,
                ]}
              >
                <Text
                  style={[
                    styles.finalBadgeText,
                    hisaab.overallStatus === 'receive'
                      ? styles.finalBadgeTextReceive
                      : hisaab.overallStatus === 'give'
                      ? styles.finalBadgeTextGive
                      : styles.finalBadgeTextSettled,
                  ]}
                >
                  {hisaab.overallStatus === 'receive'
                    ? `₹${hisaab.overallNetAmount.toLocaleString('en-IN')} लेना है`
                    : hisaab.overallStatus === 'give'
                    ? `₹${Math.abs(hisaab.overallNetAmount).toLocaleString('en-IN')} देना है`
                    : '₹0 (हिसाब बराबर)'}
                </Text>
              </View>
            </View>
          </View>

          {/* Farmer-Wise Cards List */}
          <View style={styles.farmersListSection}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
              <Text style={styles.farmersListHeader}>
                किसान-वार लेन-देन ({hisaab.farmers.length})
              </Text>
              {hisaab.unresolvedCount > 0 && (
                <View style={styles.unresolvedAlertPill}>
                  <Ionicons name="time" size={12} color="#D97706" />
                  <Text style={styles.unresolvedAlertPillText}>
                    {hisaab.unresolvedCount} अनंतिम रिकॉर्ड
                  </Text>
                </View>
              )}
            </View>

            {hisaab.farmers.map(farmer => (
              <FarmerCardItem
                key={farmer.key}
                item={farmer}
                onPress={() => {
                  if (farmer.farmerId) {
                    router.push({
                      pathname: '/farmer-detail',
                      params: { id: farmer.farmerId },
                    } as any);
                  } else {
                    Alert.alert(
                      'अनसुलझा रिकॉर्ड (Unresolved Record)',
                      `यह लेन-देन "${farmer.name}" के नाम दर्ज है, परंतु केंद्रीय किसान आईडी से संबद्ध नहीं है।\n\nकृपया किसान डायरेक्टरी में जाकर इसे जोड़ें या सत्यापित करें।`
                    );
                  }
                }}
              />
            ))}
          </View>
        </View>
      )}

      {/* ── 5. QUICK PROFILE EDIT MODAL ── */}
      <Modal
        visible={showProfileModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowProfileModal(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Ionicons name="person-circle" size={24} color="#15803D" />
                <Text style={styles.modalTitle}>किसान प्रोफ़ाइल जोड़ें</Text>
              </View>
              <TouchableOpacity
                onPress={() => setShowProfileModal(false)}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              >
                <Ionicons name="close" size={22} color="#6B7280" />
              </TouchableOpacity>
            </View>

            <Text style={styles.modalInstruction}>
              सटीक हिसाब के लिए अपना नाम और किसान कोड दर्ज करें:
            </Text>

            {/* Field 1: Kisan Name */}
            <View style={styles.inputGroup}>
              <Text style={styles.fieldLabel}>किसान का नाम *</Text>
              <View style={styles.inputRow}>
                <TextInput
                  style={styles.textInput}
                  value={inputName}
                  onChangeText={v => {
                    setInputName(sanitizeName(v));
                    setValidationError('');
                  }}
                  placeholder="उदा. राम सिंह"
                  placeholderTextColor="#9CA3AF"
                />
                <TouchableOpacity
                  style={[
                    styles.micButton,
                    isListening && activeVoiceField === 'name' && styles.micButtonActive,
                  ]}
                  onPress={() => handleStartVoice('name')}
                  activeOpacity={0.7}
                >
                  <Ionicons
                    name={isListening && activeVoiceField === 'name' ? 'mic' : 'mic-outline'}
                    size={18}
                    color={isListening && activeVoiceField === 'name' ? '#FFFFFF' : '#15803D'}
                  />
                </TouchableOpacity>
              </View>
            </View>

            {/* Field 2: Father Name */}
            <View style={styles.inputGroup}>
              <Text style={styles.fieldLabel}>पिता का नाम</Text>
              <View style={styles.inputRow}>
                <TextInput
                  style={styles.textInput}
                  value={inputFatherName}
                  onChangeText={v => setInputFatherName(sanitizeName(v))}
                  placeholder="उदा. श्याम लाल"
                  placeholderTextColor="#9CA3AF"
                />
                <TouchableOpacity
                  style={[
                    styles.micButton,
                    isListening && activeVoiceField === 'fatherName' && styles.micButtonActive,
                  ]}
                  onPress={() => handleStartVoice('fatherName')}
                  activeOpacity={0.7}
                >
                  <Ionicons
                    name={isListening && activeVoiceField === 'fatherName' ? 'mic' : 'mic-outline'}
                    size={18}
                    color={isListening && activeVoiceField === 'fatherName' ? '#FFFFFF' : '#15803D'}
                  />
                </TouchableOpacity>
              </View>
            </View>

            {/* Field 3: Kisan Code */}
            <View style={styles.inputGroup}>
              <Text style={styles.fieldLabel}>किसान कोड *</Text>
              <View style={styles.inputRow}>
                <TextInput
                  style={styles.textInput}
                  value={inputCode}
                  onChangeText={v => {
                    setInputCode(sanitizeFarmerCode(v));
                    setValidationError('');
                  }}
                  placeholder="उदा. K001 या 12345"
                  placeholderTextColor="#9CA3AF"
                  autoCapitalize="characters"
                />
                <VoiceMicButton
                  style={styles.micButton}
                  size={18}
                  onResult={t => {
                    setInputCode(sanitizeFarmerCode(t));
                    setValidationError('');
                  }}
                />
              </View>
            </View>

            {Boolean(validationError) && (
              <Text style={styles.errorText}>{validationError}</Text>
            )}

            {/* Action Buttons */}
            <View style={styles.modalButtonsRow}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={() => setShowProfileModal(false)}
                activeOpacity={0.7}
              >
                <Text style={styles.modalCancelBtnText}>रद्द करें</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.modalSaveBtn}
                onPress={handleSaveProfile}
                disabled={isSaving}
                activeOpacity={0.8}
              >
                {isSaving ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.modalSaveBtnText}>सहेजें (Save)</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

// ── Farmer Card Item (Interactive summary) ──────────────────────────────────
function FarmerCardItem({
  item,
  onPress,
}: {
  item: FarmerHisaabItem;
  onPress?: () => void;
}): React.ReactElement {
  const isReceive = item.status === 'receive';
  const isGive = item.status === 'give';

  return (
    <TouchableOpacity
      style={styles.farmerCard}
      onPress={onPress}
      activeOpacity={0.75}
    >
      {/* Top Identity Row */}
      <View style={styles.farmerCardHeader}>
        <View style={{ flex: 1, marginRight: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Text style={styles.farmerCardName} numberOfLines={1}>
              {item.name}
            </Text>
            {item.isUnresolved && (
              <View style={styles.unresolvedBadge}>
                <Ionicons name="time-outline" size={10} color="#B45309" />
                <Text style={styles.unresolvedBadgeText}>अनंतिम</Text>
              </View>
            )}
          </View>
          <View style={styles.farmerCardSubRow}>
            {Boolean(item.farmer_code) && (
              <Text style={styles.farmerCardCode}>कोड: {item.farmer_code}</Text>
            )}
            {Boolean(item.fatherName) && (
              <Text style={styles.farmerCardFather} numberOfLines={1}>
                {item.farmer_code ? ' • ' : ''}पिता: {item.fatherName}
              </Text>
            )}
            {Boolean(item.village) && (
              <Text style={styles.farmerCardFather} numberOfLines={1}>
                {' • '}गाँव: {item.village}
              </Text>
            )}
          </View>
        </View>

        {/* Status Badge & Arrow */}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <View
            style={[
              styles.statusPill,
              isReceive
                ? styles.statusPillReceive
                : isGive
                ? styles.statusPillGive
                : styles.statusPillSettled,
            ]}
          >
            <Ionicons
              name={
                isReceive
                  ? 'arrow-down-circle'
                  : isGive
                  ? 'arrow-up-circle'
                  : 'checkmark-circle'
              }
              size={13}
              color={isReceive ? '#15803D' : isGive ? '#B45309' : '#475569'}
            />
            <Text
              style={[
                styles.statusPillText,
                isReceive
                  ? styles.statusPillTextReceive
                  : isGive
                  ? styles.statusPillTextGive
                  : styles.statusPillTextSettled,
              ]}
            >
              {isReceive ? 'लेना है' : isGive ? 'देना है' : 'बराबर'}
            </Text>
          </View>
          {Boolean(item.farmerId) && (
            <Ionicons name="chevron-forward" size={16} color="#94A3B8" />
          )}
        </View>
      </View>

      {/* Give & Receive 2 Columns */}
      <View style={styles.farmerGridRow}>
        <View style={styles.farmerGridCol}>
          <Text style={styles.farmerGridLabel}>देना (Give)</Text>
          <Text style={styles.farmerGridValAmber}>
            {item.giveQuintals.toFixed(2)} Q • ₹{item.giveAmount.toLocaleString('en-IN')}
          </Text>
          {item.giveSlipsCount > 0 && (
            <Text style={styles.farmerGridSlips}>({item.giveSlipsCount} पर्ची)</Text>
          )}
        </View>

        <View style={styles.farmerGridDivider} />

        <View style={styles.farmerGridCol}>
          <Text style={styles.farmerGridLabel}>लेना (Receive)</Text>
          <Text style={styles.farmerGridValGreen}>
            {item.receiveQuintals.toFixed(2)} Q • ₹{item.receiveAmount.toLocaleString('en-IN')}
          </Text>
          {item.receiveSlipsCount > 0 && (
            <Text style={styles.farmerGridSlips}>({item.receiveSlipsCount} पर्ची)</Text>
          )}
        </View>
      </View>

      {/* Divider */}
      <View style={styles.farmerCardDivider} />

      {/* Bottom Net Row */}
      <View style={styles.farmerNetRow}>
        <Text style={styles.farmerNetLabel}>Net हिसाब:</Text>
        <Text
          style={[
            styles.farmerNetValue,
            isReceive
              ? styles.farmerNetValGreen
              : isGive
              ? styles.farmerNetValAmber
              : styles.farmerNetValMuted,
          ]}
        >
          {isReceive
            ? `${item.netQuintals.toFixed(2)} Q • ₹${item.netAmount.toLocaleString('en-IN')} लेना`
            : isGive
            ? `${Math.abs(item.netQuintals).toFixed(2)} Q • ₹${Math.abs(item.netAmount).toLocaleString('en-IN')} देना`
            : '0 Q • ₹0 (हिसाब बराबर)'}
        </Text>
      </View>
    </TouchableOpacity>
  );
}

// ── Styles ──────────────────────────────────────────────────────────────────
const styles = StyleSheet.create({
  container: {
    marginTop: 20,
    marginBottom: 16,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  titleWithIcon: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  sectionTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#111827',
  },
  sectionSubtitle: {
    fontSize: 12,
    color: '#6B7280',
    marginTop: 2,
  },
  seasonBadge: {
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#BBF7D0',
  },
  seasonBadgeText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#15803D',
  },
  contentWrap: {
    gap: 14,
  },

  // Missing Profile State
  missingProfileCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 22,
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: '#FDE68A',
    borderStyle: 'dashed',
    ...Shadows.sm,
  },
  missingIconCircle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: '#FEF3C7',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
  },
  missingTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#92400E',
    marginBottom: 4,
    textAlign: 'center',
  },
  missingSubtitle: {
    fontSize: 13,
    color: '#4B5563',
    textAlign: 'center',
    marginBottom: 16,
    lineHeight: 19,
  },
  addProfileBtn: {
    backgroundColor: '#15803D',
    borderRadius: 22,
    paddingHorizontal: 20,
    paddingVertical: 11,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    ...Shadows.sm,
  },
  addProfileBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },

  // Empty State
  emptyCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 24,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    ...Shadows.sm,
  },
  emptyIconCircle: {
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: '#F0FDF4',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#1F2937',
    marginBottom: 4,
  },
  emptySubtitle: {
    fontSize: 13,
    color: '#6B7280',
    textAlign: 'center',
    lineHeight: 18,
  },

  // Overall Summary Card
  overallSummaryCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    ...Shadows.sm,
  },
  summaryTopHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  summaryHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  summaryCardTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#15803D',
  },
  rateNoteText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#6B7280',
    backgroundColor: '#F3F4F6',
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
  },
  overallColumnsRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  overallCol: {
    flex: 1,
  },
  colDivider: {
    width: 1,
    backgroundColor: '#E5E7EB',
    alignSelf: 'stretch',
    marginHorizontal: 12,
  },
  colLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginBottom: 4,
  },
  colLabelGive: {
    fontSize: 12,
    fontWeight: '700',
    color: '#B45309',
  },
  colLabelReceive: {
    fontSize: 12,
    fontWeight: '700',
    color: '#15803D',
  },
  colQuintals: {
    fontSize: 17,
    fontWeight: '800',
    color: '#111827',
  },
  colUnit: {
    fontSize: 12,
    fontWeight: '600',
    color: '#6B7280',
  },
  colAmountGive: {
    fontSize: 14,
    fontWeight: '800',
    color: '#B45309',
    marginTop: 2,
  },
  colAmountReceive: {
    fontSize: 14,
    fontWeight: '800',
    color: '#15803D',
    marginTop: 2,
  },
  summaryHorizontalDivider: {
    height: 1,
    backgroundColor: '#F3F4F6',
    marginVertical: 14,
  },
  finalHisaabRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  finalHisaabLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: '#6B7280',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  finalHisaabDescGreen: {
    fontSize: 13,
    fontWeight: '700',
    color: '#15803D',
    marginTop: 2,
  },
  finalHisaabDescAmber: {
    fontSize: 13,
    fontWeight: '700',
    color: '#B45309',
    marginTop: 2,
  },
  finalHisaabDescMuted: {
    fontSize: 13,
    fontWeight: '700',
    color: '#475569',
    marginTop: 2,
  },
  finalBadge: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
    borderWidth: 1,
  },
  finalBadgeReceive: {
    backgroundColor: '#DCFCE7',
    borderColor: '#BBF7D0',
  },
  finalBadgeGive: {
    backgroundColor: '#FEF3C7',
    borderColor: '#FDE68A',
  },
  finalBadgeSettled: {
    backgroundColor: '#F1F5F9',
    borderColor: '#E2E8F0',
  },
  finalBadgeText: {
    fontSize: 13,
    fontWeight: '800',
  },
  finalBadgeTextReceive: {
    color: '#15803D',
  },
  finalBadgeTextGive: {
    color: '#B45309',
  },
  finalBadgeTextSettled: {
    color: '#475569',
  },

  // Farmer-wise List Section
  farmersListSection: {
    marginTop: 6,
    gap: 10,
  },
  farmersListHeader: {
    fontSize: 14,
    fontWeight: '800',
    color: '#374151',
    marginBottom: 2,
  },

  // Individual Farmer Card
  farmerCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    ...Shadows.sm,
  },
  farmerCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  farmerCardName: {
    fontSize: 15,
    fontWeight: '800',
    color: '#111827',
  },
  farmerCardSubRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 2,
  },
  farmerCardCode: {
    fontSize: 12,
    fontWeight: '600',
    color: '#4B5563',
  },
  farmerCardFather: {
    fontSize: 12,
    color: '#6B7280',
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
  },
  statusPillReceive: {
    backgroundColor: '#DCFCE7',
    borderColor: '#BBF7D0',
  },
  statusPillGive: {
    backgroundColor: '#FEF3C7',
    borderColor: '#FDE68A',
  },
  statusPillSettled: {
    backgroundColor: '#F1F5F9',
    borderColor: '#E2E8F0',
  },
  statusPillText: {
    fontSize: 11,
    fontWeight: '800',
  },
  statusPillTextReceive: {
    color: '#15803D',
  },
  statusPillTextGive: {
    color: '#B45309',
  },
  statusPillTextSettled: {
    color: '#475569',
  },
  farmerGridRow: {
    flexDirection: 'row',
    backgroundColor: '#F9FAFB',
    borderRadius: 10,
    padding: 10,
  },
  farmerGridCol: {
    flex: 1,
  },
  farmerGridDivider: {
    width: 1,
    backgroundColor: '#E5E7EB',
    marginHorizontal: 10,
    alignSelf: 'stretch',
  },
  farmerGridLabel: {
    fontSize: 11,
    color: '#6B7280',
    fontWeight: '600',
    marginBottom: 2,
  },
  farmerGridValAmber: {
    fontSize: 13,
    fontWeight: '700',
    color: '#B45309',
  },
  farmerGridValGreen: {
    fontSize: 13,
    fontWeight: '700',
    color: '#15803D',
  },
  farmerGridSlips: {
    fontSize: 10,
    color: '#9CA3AF',
    marginTop: 2,
  },
  farmerCardDivider: {
    height: 1,
    backgroundColor: '#F3F4F6',
    marginVertical: 10,
  },
  farmerNetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  farmerNetLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#4B5563',
  },
  farmerNetValue: {
    fontSize: 13,
    fontWeight: '800',
  },
  farmerNetValGreen: {
    color: '#15803D',
  },
  farmerNetValAmber: {
    color: '#B45309',
  },
  farmerNetValMuted: {
    color: '#475569',
  },

  // Modal
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    width: '100%',
    maxWidth: 400,
    padding: 20,
    ...Shadows.modal,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: '#111827',
  },
  modalInstruction: {
    fontSize: 13,
    color: '#4B5563',
    marginBottom: 16,
    lineHeight: 18,
  },
  inputGroup: {
    marginBottom: 12,
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#374151',
    marginBottom: 6,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: '#E5E7EB',
    borderRadius: 10,
    backgroundColor: '#F9FAFB',
    paddingHorizontal: 10,
  },
  textInput: {
    flex: 1,
    height: 44,
    fontSize: 14,
    color: '#111827',
  },
  textInputNoMic: {
    height: 44,
    fontSize: 14,
    color: '#111827',
    borderWidth: 1.5,
    borderColor: '#E5E7EB',
    borderRadius: 10,
    backgroundColor: '#F9FAFB',
    paddingHorizontal: 12,
  },
  micButton: {
    padding: 6,
    borderRadius: 8,
    backgroundColor: '#F0FDF4',
    marginLeft: 6,
  },
  micButtonActive: {
    backgroundColor: '#DC2626',
  },
  errorText: {
    fontSize: 12,
    color: '#DC2626',
    fontWeight: '600',
    marginBottom: 10,
  },
  modalButtonsRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 8,
  },
  modalCancelBtn: {
    flex: 1,
    height: 46,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#F9FAFB',
  },
  modalCancelBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#4B5563',
  },
  modalSaveBtn: {
    flex: 1,
    height: 46,
    borderRadius: 10,
    backgroundColor: '#15803D',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalSaveBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  unresolvedAlertPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    gap: 4,
  },
  unresolvedAlertPillText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#B45309',
  },
  unresolvedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    gap: 2,
  },
  unresolvedBadgeText: {
    fontSize: 9,
    fontWeight: '700',
    color: '#B45309',
  },
});
