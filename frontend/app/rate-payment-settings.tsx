import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TextInput,
  TouchableOpacity,
  Alert,
  ActivityIndicator,
  StatusBar,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import * as Speech from 'expo-speech';

import { useSeason } from '../context/SeasonContext';
import {
  getTicketsBySeason,
  getCaneRate,
  setCaneRate,
  getMillPaymentSettings,
  setMillPaymentSettings,
  clearMillPaymentSettings,
} from '../utils/storage';
import {
  compareDDMMYYYY,
  isValidDate,
  formatDateInput,
  todayFormatted,
} from '../utils/dateHelpers';
import { sanitizeRate } from '../utils/inputSanitizers';
import { Ticket } from '../types';
import SeasonSelector from '../components/SeasonSelector';
import ProfileSidebar from '../components/ProfileSidebar';
import { VoiceMicButton, parseVoiceDate, parseVoiceNumber } from '../components/VoiceMicButton';
import { Shadows } from '../constants/theme';

export default function RatePaymentSettingsScreen(): React.ReactElement {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { selectedSeason } = useSeason();

  const [loading, setLoading] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);
  const [showProfileSidebar, setShowProfileSidebar] = useState<boolean>(false);

  // Form states
  const [rateInput, setRateInput] = useState<string>('');
  const [cutoffInput, setCutoffInput] = useState<string>('');
  const [validationErrors, setValidationErrors] = useState<{ [key: string]: string }>({});

  // Loaded data for live calculations
  const [tickets, setTickets] = useState<Ticket[]>([]);

  const loadSettingsAndData = useCallback(async () => {
    setLoading(true);
    setValidationErrors({});
    try {
      // 1. Load Rate (leave empty when unset; 370 is placeholder only)
      const r = await getCaneRate(selectedSeason);
      setRateInput(r || '');

      // 2. Load Mill Payment Settings
      const ms = await getMillPaymentSettings(selectedSeason);
      setCutoffInput(ms?.paidUntilDate || '');

      // 3. Load Tickets for calculations
      const t = await getTicketsBySeason(selectedSeason);
      setTickets(t);
    } catch (e) {
      console.warn('Failed to load rate and payment settings:', e);
    } finally {
      setLoading(false);
    }
  }, [selectedSeason]);

  useEffect(() => {
    loadSettingsAndData();
  }, [loadSettingsAndData]);

  // Rate Stepper Handlers
  const handleRateStep = (delta: number) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const curr = parseFloat(rateInput) || 0;
    const next = Math.max(0, curr + delta);
    setRateInput(String(next));
  };

  // Live Calculations (formula strictly preserved from existing app)
  const totalTickets = tickets.length;
  const totalQuintals = tickets.reduce((s, t) => s + (parseFloat(String(t.quantity)) || 0), 0);
  const rateVal = parseFloat(rateInput) || 0;
  const totalCaneValue = totalQuintals * rateVal;

  let receivedCount = 0;
  let receivedWeight = 0;
  let receivedAmount = 0;

  let pendingCount = 0;
  let pendingWeight = 0;
  let pendingAmount = 0;

  if (cutoffInput.trim() && isValidDate(cutoffInput.trim())) {
    tickets.forEach(t => {
      const q = parseFloat(String(t.quantity)) || 0;
      const amt = q * rateVal;
      if (compareDDMMYYYY(t.date, cutoffInput.trim()) <= 0) {
        receivedCount += 1;
        receivedWeight += q;
        receivedAmount += amt;
      } else {
        pendingCount += 1;
        pendingWeight += q;
        pendingAmount += amt;
      }
    });
  } else {
    // If no cutoff date is set, all tickets are pending
    pendingCount = totalTickets;
    pendingWeight = totalQuintals;
    pendingAmount = totalCaneValue;
  }

  // Quick Date Chip Formatter
  const getHindiChipLabel = (dStr: string) => {
    if (!dStr) return '';
    const parts = dStr.split('/');
    if (parts.length === 3) {
      const months = [
        'जनवरी',
        'फ़रवरी',
        'मार्च',
        'अप्रैल',
        'मई',
        'जून',
        'जुलाई',
        'अगस्त',
        'सितंबर',
        'अक्टूबर',
        'नवंबर',
        'दिसंबर',
      ];
      const monthIdx = parseInt(parts[1], 10) - 1;
      if (monthIdx >= 0 && monthIdx < 12) {
        return `${parseInt(parts[0], 10)} ${months[monthIdx]}`;
      }
    }
    return dStr;
  };

  // TTS Speech Explanation
  const speakExplanation = () => {
    try {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      Speech.stop();
      const text = `सीजन ${selectedSeason} की दर ₹${rateInput || '0'} प्रति क्विंटल है। कटऑफ तारीख ${
        cutoffInput || 'सेट नहीं है'
      }। कुल गन्ना मूल्य ₹${Math.round(totalCaneValue).toLocaleString('en-IN')}।`;
      Speech.speak(text, { language: 'hi-IN', pitch: 1.0, rate: 0.95 });
    } catch (e) {
      console.warn('TTS error:', e);
    }
  };

  // Save Settings Handler
  const handleSave = async () => {
    const errors: { [key: string]: string } = {};

    const cleanRate = rateInput.trim();
    const rateNum = parseFloat(cleanRate);
    if (cleanRate !== '' && (isNaN(rateNum) || rateNum < 0)) {
      errors.rate = 'सही दर दर्ज करें (0 या अधिक)।';
    }

    const cleanCutoff = cutoffInput.trim();
    if (cleanCutoff !== '' && !isValidDate(cleanCutoff)) {
      errors.cutoff = 'गलत तारीख। DD/MM/YYYY फ़ॉर्मेट में दर्ज करें।';
    }

    if (Object.keys(errors).length > 0) {
      setValidationErrors(errors);
      Alert.alert('त्रुटि', 'कृपया दर्ज की गई जानकारी सुधारें।');
      return;
    }
    setValidationErrors({});

    setSaving(true);
    try {
      // 1. Save Cane Rate
      await setCaneRate(selectedSeason, cleanRate);

      // 2. Save or clear Mill Payment Cutoff Date
      if (cleanCutoff) {
        await setMillPaymentSettings(selectedSeason, { paidUntilDate: cleanCutoff });
      } else {
        await clearMillPaymentSettings(selectedSeason);
      }

      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      Alert.alert('सफलता', 'सीजन दर और भुगतान सेटिंग्स सफलतापूर्वक सेव हो गईं।', [
        {
          text: 'ठीक है',
          onPress: () => router.back(),
        },
      ]);
    } catch (e: any) {
      Alert.alert('त्रुटि', e instanceof Error ? e.message : 'सेटिंग्स सेव नहीं हो सकीं।');
    } finally {
      setSaving(false);
    }
  };

  return (
    <View style={[styles.container, { paddingTop: Math.max(insets.top, 14) }]}>
      <StatusBar barStyle="light-content" backgroundColor="#1B5E20" />

      {/* Top Header */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.headerBackBtn} activeOpacity={0.8}>
          <Ionicons name="arrow-back" size={24} color="#FFFFFF" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>रेट और भुगतान</Text>
        <View style={styles.headerRight}>
          <TouchableOpacity style={styles.headerSpeakerBtn} onPress={speakExplanation} activeOpacity={0.8}>
            <Ionicons name="volume-high" size={20} color="#14532D" />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.headerProfileBtn}
            onPress={() => setShowProfileSidebar(true)}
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
        {/* 1. Active Season Card with Farm Banner */}
        <View style={styles.seasonCard}>
          <View style={styles.seasonCardTop}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
              <View style={styles.seasonTractorCircle}>
                <MaterialCommunityIcons name="tractor" size={20} color="#15803D" />
              </View>
              <View>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Text style={styles.seasonSubLabel}>सक्रिय पेराई सत्र</Text>
                  <View style={styles.seasonActivePill}>
                    <Text style={styles.seasonActivePillText}>चालू</Text>
                  </View>
                </View>
                <Text style={styles.seasonTitle}>सीजन {selectedSeason}</Text>
              </View>
            </View>

            {/* Change Season Button */}
            <SeasonSelector variant="pill" iconName="calendar-outline" />
          </View>
        </View>

        {loading ? (
          <View style={styles.loadingContainer}>
            <ActivityIndicator size="large" color="#15803D" />
            <Text style={styles.loadingText}>सेटिंग्स लोड हो रही हैं...</Text>
          </View>
        ) : (
          <View style={{ gap: 14 }}>
            {/* 2. Cane Rate Setting Card (गन्ना मूल्य - सीजन दर) */}
            <View style={styles.settingCard}>
              <View style={styles.cardHeaderRow}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Ionicons name="wallet-outline" size={18} color="#15803D" />
                  <Text style={styles.cardHeaderTitle}>गन्ना मूल्य (सीजन दर)</Text>
                </View>
                <View style={styles.scopeBadge}>
                  <Text style={styles.scopeBadgeText}>सीजन स्तरीय</Text>
                </View>
              </View>

              {/* Stepper & Rate Box */}
              <View style={styles.rateBoxContainer}>
                <Text style={styles.rateBoxLabel}>राज्य परामर्शी मूल्य (SAP) दर</Text>

                <View style={styles.stepperRow}>
                  <TouchableOpacity
                    style={styles.stepperBtn}
                    onPress={() => handleRateStep(-5)}
                    activeOpacity={0.8}
                  >
                    <Ionicons name="remove" size={24} color="#374151" />
                  </TouchableOpacity>

                  <View style={styles.rateValueRow}>
                    <Text style={styles.rateCurrencySymbol}>₹</Text>
                    <TextInput
                      style={styles.rateTextInput}
                      value={rateInput}
                      onChangeText={v => {
                        setValidationErrors(p => ({ ...p, rate: '' }));
                        setRateInput(sanitizeRate(v));
                      }}
                      keyboardType="decimal-pad"
                      placeholder="370"
                      placeholderTextColor="#9CA3AF"
                    />
                    <VoiceMicButton
                      variant="compact"
                      style={{ marginLeft: 6 }}
                      onResult={t => {
                        const num = parseVoiceNumber(t);
                        if (num) {
                          setValidationErrors(p => ({ ...p, rate: '' }));
                          setRateInput(sanitizeRate(num));
                        }
                      }}
                    />
                  </View>

                  <TouchableOpacity
                    style={styles.stepperBtn}
                    onPress={() => handleRateStep(5)}
                    activeOpacity={0.8}
                  >
                    <Ionicons name="add" size={24} color="#374151" />
                  </TouchableOpacity>
                </View>

                {/* Unit Pill Badge */}
                <View style={styles.rateUnitBadge}>
                  <Ionicons name="hourglass-outline" size={13} color="#15803D" />
                  <Text style={styles.rateUnitBadgeText}>प्रति क्विंटल (₹ / क्विंटल)</Text>
                </View>
              </View>

              {Boolean(validationErrors.rate) && (
                <Text style={styles.errorInlineText}>{validationErrors.rate}</Text>
              )}

              {/* Footnote Notes */}
              <View style={styles.rateFootnoteRow}>
                <Ionicons name="information-circle" size={16} color="#15803D" />
                <Text style={styles.rateFootnoteText}>यह भाव पूरे चुने हुए सीजन के लिए लागू होगा।</Text>
              </View>

              <View style={styles.autoApplyNoticeBanner}>
                <Ionicons name="receipt-outline" size={16} color="#15803D" />
                <Text style={styles.autoApplyNoticeText}>
                  सभी {totalTickets} पर्चियों पर यही भाव स्वतः लागू होगा।
                </Text>
              </View>
            </View>

            {/* 3. Mill Payment Cutoff Date Card (मिल भुगतान तारीख) */}
            <View style={styles.settingCard}>
              <View style={styles.cardHeaderRow}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Ionicons name="calendar-outline" size={18} color="#15803D" />
                  <Text style={styles.cardHeaderTitle}>मिल भुगतान तारीख</Text>
                </View>
                <View style={styles.cutoffRuleBadge}>
                  <Text style={styles.cutoffRuleBadgeText}>कटऑफ नियम</Text>
                </View>
              </View>

              <Text style={styles.cutoffQuestionTitle}>मिल ने किस तारीख तक का भुगतान कर दिया है?</Text>
              <Text style={styles.cutoffQuestionSub}>
                चीनी मिल द्वारा जारी एडवाइस या खाते में जमा की अंतिम तिथि
              </Text>

              {/* Date Input Box */}
              <View style={styles.cutoffInputContainer}>
                <Ionicons name="calendar" size={22} color="#166534" />
                <View style={{ flex: 1, marginLeft: 10 }}>
                  <Text style={styles.cutoffInputSubLabel}>अंतिम भुगतान कटऑफ तिथि</Text>
                  <TextInput
                    style={styles.cutoffDateTextInput}
                    value={cutoffInput}
                    onChangeText={v => {
                      setValidationErrors(p => ({ ...p, cutoff: '' }));
                      setCutoffInput(formatDateInput(v));
                    }}
                    placeholder="DD/MM/YYYY"
                    placeholderTextColor="#9CA3AF"
                    keyboardType="numeric"
                    maxLength={10}
                  />
                </View>
                <VoiceMicButton
                  variant="compact"
                  style={{ marginRight: 6 }}
                  onResult={t => {
                    const parsed = parseVoiceDate(t);
                    if (parsed) {
                      setValidationErrors(p => ({ ...p, cutoff: '' }));
                      setCutoffInput(parsed);
                    }
                  }}
                />
                <TouchableOpacity
                  style={styles.calendarMiniBtn}
                  onPress={() => setCutoffInput(todayFormatted())}
                  activeOpacity={0.8}
                >
                  <Ionicons name="today-outline" size={18} color="#374151" />
                </TouchableOpacity>
              </View>

              {Boolean(validationErrors.cutoff) && (
                <Text style={styles.errorInlineText}>{validationErrors.cutoff}</Text>
              )}

              {/* Quick Chips */}
              <View style={styles.quickDateChipsRow}>
                {cutoffInput.trim() !== '' && (
                  <TouchableOpacity
                    style={[styles.quickDateChip, styles.quickDateChipActive]}
                    activeOpacity={0.8}
                  >
                    <Ionicons name="checkmark" size={13} color="#FFFFFF" />
                    <Text style={[styles.quickDateChipText, styles.quickDateChipTextActive]}>
                      {getHindiChipLabel(cutoffInput)}
                    </Text>
                  </TouchableOpacity>
                )}

                <TouchableOpacity
                  style={styles.quickDateChip}
                  onPress={() => {
                    setValidationErrors(p => ({ ...p, cutoff: '' }));
                    const yr = selectedSeason.split('-')[1] || String(new Date().getFullYear());
                    setCutoffInput(`01/01/${yr}`);
                  }}
                  activeOpacity={0.8}
                >
                  <Text style={styles.quickDateChipText}>01 जनवरी</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.quickDateChip}
                  onPress={() => {
                    setValidationErrors(p => ({ ...p, cutoff: '' }));
                    setCutoffInput(todayFormatted());
                  }}
                  activeOpacity={0.8}
                >
                  <Text style={styles.quickDateChipText}>आज तक</Text>
                </TouchableOpacity>

                {cutoffInput.trim() !== '' && (
                  <TouchableOpacity
                    style={[styles.quickDateChip, { backgroundColor: '#FEE2E2', borderColor: '#FECACA' }]}
                    onPress={() => {
                      setValidationErrors(p => ({ ...p, cutoff: '' }));
                      setCutoffInput('');
                    }}
                    activeOpacity={0.8}
                  >
                    <Text style={[styles.quickDateChipText, { color: '#DC2626' }]}>हटाएं</Text>
                  </TouchableOpacity>
                )}
              </View>

              {/* Status Meaning Banner */}
              <View style={styles.statusMeaningBanner}>
                <View style={styles.statusMeaningCheckCircle}>
                  <Ionicons name="checkmark" size={14} color="#FFFFFF" />
                </View>
                <Text style={styles.statusMeaningText}>
                  {cutoffInput.trim()
                    ? `तारीख ${cutoffInput} तक की सभी तौल पर्चियों का भुगतान 'हो गया' माना जाएगा।`
                    : 'कटऑफ तारीख सेट न होने पर सभी पर्चियां भुगतान बाकी (Pending) रहेंगी।'}
                </Text>
              </View>
            </View>

            {/* 4. Live Payment Summary Card (सीजन भुगतान सारांश) */}
            <View style={styles.settingCard}>
              <View style={styles.cardHeaderRow}>
                <Text style={styles.cardHeaderTitle}>सीजन भुगतान सारांश (स्वतः गणना)</Text>
                <View style={styles.liveIndicatorBadge}>
                  <View style={styles.liveDot} />
                  <Text style={styles.liveText}>लाइव</Text>
                </View>
              </View>

              {/* Total Cane Value Box */}
              <View style={styles.totalValueBox}>
                <View style={styles.totalValueHeaderRow}>
                  <Text style={styles.totalValueLabel}>कुल गन्ना मूल्य ({totalTickets} पर्चियां)</Text>
                  <View style={styles.totalWeightBadge}>
                    <Text style={styles.totalWeightBadgeText}>{totalQuintals.toFixed(2)} क्विंटल</Text>
                  </View>
                </View>

                <Text style={styles.totalValueAmount}>
                  ₹ {Math.round(totalCaneValue).toLocaleString('en-IN')}
                </Text>

                <Text style={styles.totalValueFormula}>
                  ∑ गणना सूत्र: कुल तौल {totalQuintals.toFixed(2)} क्विंटल × ₹{rateVal}
                </Text>
              </View>

              {/* 2-Columns: Received vs Pending */}
              <View style={styles.summarySplitGrid}>
                {/* Received Box */}
                <View style={styles.receivedSummaryBox}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                    <View style={[styles.statusDot, { backgroundColor: '#166534' }]} />
                    <Text style={styles.receivedSummaryTitle}>प्राप्त भुगतान</Text>
                  </View>
                  <Text style={styles.receivedSummaryAmount}>
                    ₹ {Math.round(receivedAmount).toLocaleString('en-IN')}
                  </Text>
                  <View style={styles.receivedSummaryBadge}>
                    <Ionicons name="checkmark-circle" size={12} color="#FFFFFF" />
                    <Text style={styles.receivedSummaryBadgeText}>भुगतान प्राप्त</Text>
                  </View>
                  <Text style={styles.summaryDetailMeta}>
                    {receivedCount} पर्चियां ({receivedWeight.toFixed(1)} Q)
                  </Text>
                </View>

                {/* Pending Box */}
                <View style={styles.pendingSummaryBox}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                    <View style={[styles.statusDot, { backgroundColor: '#9A3412' }]} />
                    <Text style={styles.pendingSummaryTitle}>बाकी भुगतान</Text>
                  </View>
                  <Text style={styles.pendingSummaryAmount}>
                    ₹ {Math.round(pendingAmount).toLocaleString('en-IN')}
                  </Text>
                  <View style={styles.pendingSummaryBadge}>
                    <Ionicons name="hourglass-outline" size={12} color="#FFFFFF" />
                    <Text style={styles.pendingSummaryBadgeText}>भुगतान बाकी</Text>
                  </View>
                  <Text style={styles.summaryDetailMeta}>
                    {pendingCount} पर्चियां ({pendingWeight.toFixed(1)} Q)
                  </Text>
                </View>
              </View>

              {/* Automatic Nature Notice */}
              <View style={styles.autoCalcNoticeRow}>
                <Ionicons name="sync-outline" size={16} color="#15803D" />
                <Text style={styles.autoCalcNoticeText}>
                  पर्ची की तारीख के आधार पर भुगतान स्थिति अपने आप तय होती है।
                </Text>
              </View>
            </View>

            {/* 5. Rules & Working Mechanism Explanation Card */}
            <View style={styles.settingCard}>
              <Text style={[styles.cardHeaderTitle, { marginBottom: 12 }]}>
                भुगतान स्थिति नियम एवं कार्यप्रणाली
              </Text>

              {/* Rule 1: Paid */}
              <View style={styles.ruleCardBox}>
                <View style={styles.ruleIconCircleGreen}>
                  <Ionicons name="checkmark-circle" size={22} color="#15803D" />
                </View>
                <View style={{ flex: 1 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <View style={[styles.statusDot, { backgroundColor: '#10B981' }]} />
                    <Text style={styles.rulePaidTitle}>भुगतान हो गया</Text>
                    <View style={styles.autoTag}>
                      <Text style={styles.autoTagText}>स्वतः चिन्हित</Text>
                    </View>
                  </View>
                  <Text style={styles.ruleMainText}>कटऑफ तारीख तक की पर्चियां</Text>
                  <Text style={styles.ruleSubText}>
                    ({cutoffInput || 'कटऑफ तिथि'} या उससे पहले तुलाई की गई पर्चियां)
                  </Text>
                </View>
              </View>

              {/* Rule 2: Pending */}
              <View style={[styles.ruleCardBox, { marginTop: 10 }]}>
                <View style={styles.ruleIconCircleAmber}>
                  <Ionicons name="hourglass-outline" size={20} color="#D97706" />
                </View>
                <View style={{ flex: 1 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <View style={[styles.statusDot, { backgroundColor: '#F59E0B' }]} />
                    <Text style={styles.rulePendingTitle}>भुगतान बाकी</Text>
                    <View style={styles.autoTag}>
                      <Text style={styles.autoTagText}>प्रतीक्षारत</Text>
                    </View>
                  </View>
                  <Text style={styles.ruleMainText}>कटऑफ तारीख के बाद की पर्चियां</Text>
                  <Text style={styles.ruleSubText}>
                    ({cutoffInput || 'कटऑफ तिथि'} के बाद तुलाई की गई नई पर्चियां)
                  </Text>
                </View>
              </View>

              {/* Rule 3: No Manual Toggle Note */}
              <View style={styles.noManualToggleBanner}>
                <Ionicons name="shield-checkmark" size={18} color="#1E40AF" />
                <Text style={styles.noManualToggleText}>
                  मैन्युअल टॉगल की आवश्यकता नहीं है — सिस्टम तारीख देखकर भुगतान स्थिति अपडेट करता है।
                </Text>
              </View>
            </View>

            {/* 6. Save CTA Button */}
            <TouchableOpacity
              style={[styles.saveCtaBtn, saving && { opacity: 0.7 }]}
              onPress={handleSave}
              disabled={saving}
              activeOpacity={0.85}
            >
              {saving ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <>
                  <Ionicons name="checkmark-circle" size={20} color="#FFFFFF" />
                  <Text style={styles.saveCtaText}>✓ सेटिंग सेव करें</Text>
                </>
              )}
            </TouchableOpacity>

            {/* Cancel Button */}
            <TouchableOpacity style={styles.cancelLinkBtn} onPress={() => router.back()} activeOpacity={0.7}>
              <Text style={styles.cancelLinkText}>रद्द करें</Text>
            </TouchableOpacity>
          </View>
        )}
      </ScrollView>

      {/* Profile Sidebar */}
      <ProfileSidebar visible={showProfileSidebar} onClose={() => setShowProfileSidebar(false)} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#1B5E20',
  },
  header: {
    backgroundColor: '#1B5E20',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 14,
  },
  headerBackBtn: {
    padding: 6,
  },
  headerTitle: {
    fontSize: 19,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  headerSpeakerBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#86EFAC',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerProfileBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#164E26',
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollArea: {
    flex: 1,
    backgroundColor: '#F8FAF6',
    paddingTop: 14,
  },
  seasonCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    overflow: 'hidden',
    marginBottom: 14,
    ...Shadows.card,
  },
  seasonCardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 16,
  },
  seasonTractorCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#DCFCE7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  seasonSubLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: '#64748B',
  },
  seasonActivePill: {
    backgroundColor: '#DCFCE7',
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  seasonActivePillText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#15803D',
  },
  seasonTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: '#0F172A',
    marginTop: 1,
  },
  farmBannerWrapper: {
    height: 90,
    width: '100%',
  },
  farmBannerImage: {
    width: '100%',
    height: '100%',
  },
  loadingContainer: {
    paddingVertical: 60,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  loadingText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#15803D',
  },
  settingCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    padding: 16,
    ...Shadows.card,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  cardHeaderTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#0F172A',
  },
  scopeBadge: {
    backgroundColor: '#EFF6FF',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  scopeBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#1E40AF',
  },
  rateBoxContainer: {
    backgroundColor: '#EFF6FF',
    borderRadius: 16,
    padding: 16,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#DBEAFE',
  },
  rateBoxLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: '#475569',
    marginBottom: 10,
  },
  stepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16,
    marginBottom: 10,
  },
  stepperBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    ...Shadows.sm,
  },
  rateValueRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  rateCurrencySymbol: {
    fontSize: 28,
    fontWeight: '900',
    color: '#064E3B',
    marginRight: 4,
  },
  rateTextInput: {
    fontSize: 36,
    fontWeight: '900',
    color: '#064E3B',
    minWidth: 80,
    textAlign: 'center',
    padding: 0,
  },
  rateUnitBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#DCFCE7',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  rateUnitBadgeText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#15803D',
  },
  rateFootnoteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 10,
  },
  rateFootnoteText: {
    fontSize: 12,
    color: '#4B5563',
  },
  autoApplyNoticeBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#F0FDF4',
    borderRadius: 12,
    padding: 10,
    borderWidth: 1,
    borderColor: '#DCFCE7',
    marginTop: 8,
  },
  autoApplyNoticeText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#15803D',
    flex: 1,
  },
  errorInlineText: {
    color: '#EF4444',
    fontSize: 11,
    fontWeight: '600',
    marginTop: 4,
  },
  cutoffRuleBadge: {
    backgroundColor: '#DCFCE7',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  cutoffRuleBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#15803D',
  },
  cutoffQuestionTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#0F172A',
    marginBottom: 2,
  },
  cutoffQuestionSub: {
    fontSize: 12,
    color: '#64748B',
    marginBottom: 10,
  },
  cutoffInputContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F1F5F9',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  cutoffInputSubLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: '#64748B',
  },
  cutoffDateTextInput: {
    fontSize: 20,
    fontWeight: '900',
    color: '#0F172A',
    padding: 0,
    marginTop: 2,
  },
  calendarMiniBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    ...Shadows.sm,
  },
  quickDateChipsRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 10,
    flexWrap: 'wrap',
  },
  quickDateChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#EFF6FF',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: '#DBEAFE',
  },
  quickDateChipActive: {
    backgroundColor: '#166534',
    borderColor: '#166534',
  },
  quickDateChipText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#1E40AF',
  },
  quickDateChipTextActive: {
    color: '#FFFFFF',
  },
  statusMeaningBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#F0FDF4',
    borderRadius: 12,
    padding: 10,
    borderWidth: 1,
    borderColor: '#DCFCE7',
    marginTop: 12,
  },
  statusMeaningCheckCircle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#166534',
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusMeaningText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#15803D',
    flex: 1,
  },
  liveIndicatorBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#DCFCE7',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  liveDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#15803D',
  },
  liveText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#15803D',
  },
  totalValueBox: {
    backgroundColor: '#EFF6FF',
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: '#DBEAFE',
    marginBottom: 12,
  },
  totalValueHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  totalValueLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#1E40AF',
  },
  totalWeightBadge: {
    backgroundColor: '#FFFFFF',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  totalWeightBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#1E40AF',
  },
  totalValueAmount: {
    fontSize: 32,
    fontWeight: '900',
    color: '#064E3B',
    marginVertical: 2,
  },
  totalValueFormula: {
    fontSize: 11,
    color: '#64748B',
  },
  summarySplitGrid: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 10,
  },
  receivedSummaryBox: {
    flex: 1,
    backgroundColor: '#DCFCE7',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: '#BBF7D0',
  },
  receivedSummaryTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#166534',
  },
  receivedSummaryAmount: {
    fontSize: 22,
    fontWeight: '900',
    color: '#14532D',
    marginTop: 4,
  },
  receivedSummaryBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: '#166534',
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
    alignSelf: 'flex-start',
    marginTop: 6,
  },
  receivedSummaryBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  pendingSummaryBox: {
    flex: 1,
    backgroundColor: '#FFEDD5',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: '#FED7AA',
  },
  pendingSummaryTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#9A3412',
  },
  pendingSummaryAmount: {
    fontSize: 22,
    fontWeight: '900',
    color: '#7C2D12',
    marginTop: 4,
  },
  pendingSummaryBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: '#7C2D12',
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
    alignSelf: 'flex-start',
    marginTop: 6,
  },
  pendingSummaryBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  summaryDetailMeta: {
    fontSize: 11,
    color: '#475569',
    marginTop: 6,
    fontWeight: '600',
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  autoCalcNoticeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 4,
  },
  autoCalcNoticeText: {
    fontSize: 11,
    color: '#15803D',
    fontWeight: '600',
  },
  ruleCardBox: {
    backgroundColor: '#F1F5F9',
    borderRadius: 14,
    padding: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  ruleIconCircleGreen: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#DCFCE7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  ruleIconCircleAmber: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#FFEDD5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  rulePaidTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#064E3B',
  },
  rulePendingTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#9A3412',
  },
  autoTag: {
    backgroundColor: '#E2E8F0',
    borderRadius: 4,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  autoTagText: {
    fontSize: 9,
    fontWeight: '700',
    color: '#475569',
  },
  ruleMainText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#111827',
    marginTop: 2,
  },
  ruleSubText: {
    fontSize: 11,
    color: '#64748B',
  },
  noManualToggleBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#EFF6FF',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#DBEAFE',
    marginTop: 10,
  },
  noManualToggleText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#1E40AF',
    flex: 1,
  },
  saveCtaBtn: {
    backgroundColor: '#166534',
    borderRadius: 16,
    paddingVertical: 15,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 4,
    ...Shadows.md,
  },
  saveCtaText: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '800',
  },
  cancelLinkBtn: {
    paddingVertical: 12,
    alignItems: 'center',
  },
  cancelLinkText: {
    color: '#475569',
    fontSize: 14,
    fontWeight: '700',
  },
});
