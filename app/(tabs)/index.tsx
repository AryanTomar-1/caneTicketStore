import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  Animated,
  StatusBar,
  Alert,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter, useFocusEffect } from 'expo-router';
import { useIsFocused } from '@react-navigation/native';
import * as Haptics from 'expo-haptics';
import * as Speech from 'expo-speech';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ExpoSpeechRecognitionModule, useSpeechRecognitionEvent } from 'expo-speech-recognition';
import {
  getVoiceLanguage,
  claimVoiceSession,
  isVoiceSessionOwner,
  releaseVoiceSession,
  stopVoiceSession,
} from '../../components/VoiceMicButton';
import { matchesSearchQuery } from '../../utils/transliterate';

import { Colors, Typography, Spacing, Radii, Shadows } from '../../constants/theme';
import SeasonSelector from '../../components/SeasonSelector';
import ProfileSidebar from '../../components/ProfileSidebar';
import KisanHisaabSection from '../../components/KisanHisaabSection';
import { useSeason } from '../../context/SeasonContext';
import { useBackup } from '../../context/BackupContext';
import {
  getRecentFarmers,
  getTicketsBySeason,
  getMillPaymentSettings,
  getCaneRate,
  getFarmerProfile,
} from '../../utils/storage';
import { compareDDMMYYYY } from '../../utils/dateHelpers';
import { RecentFarmer, Ticket, FarmerProfile } from '../../types';

function getFarmerAvatarText(name: string): string {
  if (!name || !name.trim()) return '?';
  const trimmed = name.trim();
  if (/^[\u0900-\u097F]/.test(trimmed)) {
    if (trimmed.length >= 3 && (trimmed[1] === '\u094D' || trimmed[2] === '\u094D')) {
      return trimmed.slice(0, 3);
    }
    return trimmed.slice(0, 2);
  }
  return trimmed.slice(0, 2).toUpperCase();
}

export default function HomeScreen(): React.ReactElement {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const isFocused = useIsFocused();
  const { selectedSeason } = useSeason();
  const { syncState, settings: backupSettings } = useBackup();

  const [showSidebar, setShowSidebar] = useState<boolean>(false);
  const [recentFarmers, setRecentFarmers] = useState<RecentFarmer[]>([]);
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [farmerProfile, setFarmerProfile] = useState<FarmerProfile | null>(null);
  const [currentSeasonRate, setCurrentSeasonRate] = useState<number>(0);
  const [seasonStats, setSeasonStats] = useState<{ totalTickets: number; totalQuantity: number }>({
    totalTickets: 0,
    totalQuantity: 0,
  });
  const [receivedPayment, setReceivedPayment] = useState<number>(0);
  const [pendingPayment, setPendingPayment] = useState<number>(0);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [isSearchListening, setIsSearchListening] = useState<boolean>(false);
  const [isLoading, setIsLoading] = useState<boolean>(true);

  // ── Speaker / Audio toggle ─────────────────────────────────────────────────
  const [isSpeakerEnabled, setIsSpeakerEnabled] = useState<boolean>(true);
  const isSpeakerEnabledRef = useRef<boolean>(true);
  const [speakerToast, setSpeakerToast] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    isSpeakerEnabledRef.current = isSpeakerEnabled;
  }, [isSpeakerEnabled]);

  useEffect(() => {
    AsyncStorage.getItem('@cane_speaker_enabled')
      .then(val => {
        if (val !== null) {
          const enabled = val === 'true';
          setIsSpeakerEnabled(enabled);
          isSpeakerEnabledRef.current = enabled;
        }
      })
      .catch(() => {});
  }, []);

  const toggleSpeaker = async (): Promise<void> => {
    const nextState = !isSpeakerEnabledRef.current;
    setIsSpeakerEnabled(nextState);
    isSpeakerEnabledRef.current = nextState;
    await AsyncStorage.setItem('@cane_speaker_enabled', String(nextState)).catch(() => {});
    await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);

    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setSpeakerToast(nextState ? '🔊 स्पीकर चालू (Speaker ON)' : '🔇 स्पीकर बंद (Speaker OFF)');
    toastTimerRef.current = setTimeout(() => {
      setSpeakerToast(null);
    }, 2200);

    if (!nextState) {
      Speech.stop();
    }
  };

  // ── Speech Recognition for Search ──────────────────────────────────────────
  const voiceSessionId = React.useId();

  useEffect(() => {
    if (!isFocused && isVoiceSessionOwner(voiceSessionId)) {
      stopVoiceSession(voiceSessionId);
      setIsSearchListening(false);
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
    setIsSearchListening(true);
  });
  useSpeechRecognitionEvent('end', () => {
    if (!isVoiceSessionOwner(voiceSessionId)) return;
    releaseVoiceSession(voiceSessionId);
    setIsSearchListening(false);
  });
  useSpeechRecognitionEvent('result', event => {
    if (!isFocused || !isVoiceSessionOwner(voiceSessionId)) return;
    const text = event.results[0]?.transcript ?? '';
    if (text) {
      setSearchQuery(text);
    }
  });
  useSpeechRecognitionEvent('error', () => {
    if (!isVoiceSessionOwner(voiceSessionId)) return;
    releaseVoiceSession(voiceSessionId);
    setIsSearchListening(false);
  });

  const handleToggleVoiceSearch = async () => {
    if (isVoiceSessionOwner(voiceSessionId) && isSearchListening) {
      stopVoiceSession(voiceSessionId);
      setIsSearchListening(false);
      return;
    }
    try {
      const { granted } = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      if (!granted) {
        Alert.alert(
          'माइक्रोफ़ोन अनुमति आवश्यक है',
          'आवाज से किसान खोजने के लिए माइक्रोफ़ोन की अनुमति चाहिए। कृपया अपने फ़ोन की सेटिंग्स में जाकर Smart Kissan को माइक्रोफ़ोन अनुमति दें।'
        );
        return;
      }
      claimVoiceSession(voiceSessionId, () => setIsSearchListening(false));
      setIsSearchListening(true);
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      ExpoSpeechRecognitionModule.start({ lang: getVoiceLanguage(), interimResults: true });
    } catch (e) {
      console.warn('Voice search error:', e);
      releaseVoiceSession(voiceSessionId);
      setIsSearchListening(false);
    }
  };

  // ── Data Loading ───────────────────────────────────────────────────────────
  const loadDashboardData = useCallback(async () => {
    try {
      setIsLoading(true);

      // Load all dashboard dependencies in parallel and derive season stats
      // directly from seasonTickets to avoid reading/parsing the season key twice.
      const [prof, recent, seasonTickets, caneRateStr, millSettings] = await Promise.all([
        getFarmerProfile(),
        getRecentFarmers(4),
        getTicketsBySeason(selectedSeason),
        getCaneRate(selectedSeason),
        getMillPaymentSettings(selectedSeason),
      ]);

      setFarmerProfile(prof);
      setRecentFarmers(recent);
      setTickets(seasonTickets);

      const totalQuantity = seasonTickets.reduce((sum, t) => sum + (Number(t.quantity) || 0), 0);
      setSeasonStats({
        totalTickets: seasonTickets.length,
        totalQuantity,
      });

      const rateVal = parseFloat(caneRateStr) || 0;
      setCurrentSeasonRate(rateVal);

      let received = 0;
      let pending = 0;

      if (rateVal > 0) {
        seasonTickets.forEach(t => {
          const qty = t.quantity || 0;
          const amt = qty * rateVal;
          if (
            millSettings?.paidUntilDate &&
            compareDDMMYYYY(t.date, millSettings.paidUntilDate) <= 0
          ) {
            received += amt;
          } else {
            pending += amt;
          }
        });
      }

      setReceivedPayment(received);
      setPendingPayment(pending);
    } catch (err) {
      console.error('Error loading dashboard data:', err);
    } finally {
      setIsLoading(false);
    }
  }, [selectedSeason]);

  useFocusEffect(
    useCallback(() => {
      loadDashboardData();
    }, [loadDashboardData])
  );

  // ── Unique Farmers for Search Matching ─────────────────────────────────────
  const allFarmers = useMemo(() => {
    const map = new Map<string, RecentFarmer>();
    recentFarmers.forEach(rf => {
      if (rf.farmer_code) map.set(rf.farmer_code, rf);
    });
    tickets.forEach(t => {
      if (t.farmer_code && !map.has(t.farmer_code)) {
        map.set(t.farmer_code, {
          farmer_code: t.farmer_code,
          name: t.name || '',
          fatherName: t.fatherName || '',
          lastUsedAt: new Date().toISOString(),
        });
      }
    });
    return Array.from(map.values());
  }, [tickets, recentFarmers]);

  const matchingFarmers = useMemo(() => {
    if (!searchQuery.trim()) return [];
    const q = searchQuery.trim();
    return allFarmers.filter(
      f =>
        matchesSearchQuery(f.name, q) ||
        matchesSearchQuery(f.farmer_code, q) ||
        matchesSearchQuery(f.fatherName, q)
    );
  }, [allFarmers, searchQuery]);

  // ── Sync Banner Info ───────────────────────────────────────────────────────
  const syncBannerText = useMemo(() => {
    if (syncState.status === 'syncing') {
      return { title: 'डेटा सिंक हो रहा है...', subtitle: 'कृपया प्रतीक्षा करें', isSyncing: true };
    }
    if (backupSettings?.enabled && backupSettings?.googleEmail) {
      return {
        title: 'डेटा सुरक्षित (Google Drive बैकअप सक्रिय)',
        subtitle: 'अभी-अभी सिंक हुआ',
        isSyncing: false,
      };
    }
    if (backupSettings?.enabled) {
      return {
        title: 'डेटा सुरक्षित (स्थानीय बैकअप सक्रिय)',
        subtitle: 'सुरक्षित',
        isSyncing: false,
      };
    }
    return {
      title: 'डेटा सुरक्षित (Google Drive बैकअप जोड़ें)',
      subtitle: 'सेटअप करें',
      isSyncing: false,
    };
  }, [syncState.status, backupSettings]);

  const handleOpenParchi = (farmer?: RecentFarmer) => {
    if (farmer) {
      router.push({
        pathname: '/new-parchi' as any,
        params: {
          farmer_code: farmer.farmer_code,
          name: farmer.name,
          fatherName: farmer.fatherName || '',
        },
      });
    } else {
      router.push('/new-parchi' as any);
    }
  };

  return (
    <View style={[styles.container, { paddingTop: Math.max(insets.top, 12) }]}>
      <StatusBar barStyle="dark-content" backgroundColor="#F8FAF6" />

      {/* ── Speaker Toast Notification ── */}
      {speakerToast && (
        <View style={styles.toastBanner}>
          <Ionicons
            name={isSpeakerEnabled ? 'volume-high' : 'volume-mute'}
            size={16}
            color={isSpeakerEnabled ? '#16A34A' : '#EF4444'}
          />
          <Text style={styles.toastText}>{speakerToast}</Text>
        </View>
      )}

      {/* ── 1. HEADER ── */}
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <View style={styles.logoCircle}>
            <Text style={styles.logoEmoji}>🌾</Text>
          </View>
          <View style={{ flexShrink: 1 }}>
            <Text style={styles.brandTitle} numberOfLines={1}>स्मार्ट किसान</Text>
            <Text style={styles.brandSubtitle}>होम</Text>
          </View>
        </View>

        <View style={styles.headerRight}>
          {/* Season Selector Pill */}
          <SeasonSelector variant="pill" iconName="calendar-outline" />

          {/* Speaker Toggle */}
          <TouchableOpacity
            style={[styles.iconButton, styles.speakerButton]}
            onPress={toggleSpeaker}
            activeOpacity={0.7}
            accessibilityLabel="Speaker toggle"
          >
            <Ionicons
              name={isSpeakerEnabled ? 'volume-high' : 'volume-mute'}
              size={20}
              color={isSpeakerEnabled ? '#16A34A' : '#EF4444'}
            />
          </TouchableOpacity>

          {/* Profile / Settings Button */}
          <TouchableOpacity
            style={[styles.iconButton, styles.profileButton]}
            onPress={() => setShowSidebar(true)}
            activeOpacity={0.8}
            accessibilityLabel="Profile settings"
          >
            <Ionicons name="person" size={18} color="#FFFFFF" />
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[styles.scrollContent, { paddingBottom: insets.bottom + 100 }]}
        showsVerticalScrollIndicator={false}
      >
        {/* ── 2. SYNC STATUS BANNER ── */}
        <TouchableOpacity
          style={styles.syncBanner}
          onPress={() => setShowSidebar(true)}
          activeOpacity={0.8}
        >
          <View style={styles.syncBannerLeft}>
            {syncBannerText.isSyncing ? (
              <ActivityIndicator size="small" color="#16A34A" />
            ) : (
              <Ionicons name="checkmark-circle" size={20} color="#16A34A" />
            )}
            <Text style={styles.syncBannerTitle} numberOfLines={1}>
              {syncBannerText.title}
            </Text>
          </View>
          <Text style={styles.syncBannerSubtitle}>{syncBannerText.subtitle}</Text>
        </TouchableOpacity>

        {/* ── 3. PRIMARY ACTION: नई पर्ची जोड़ें ── */}
        <TouchableOpacity
          style={styles.primaryActionButton}
          onPress={() => handleOpenParchi()}
          activeOpacity={0.85}
        >
          <Ionicons name="add-circle-outline" size={26} color="#FFFFFF" />
          <Text style={styles.primaryActionText}>+ नई पर्ची जोड़ें</Text>
        </TouchableOpacity>

        {/* ── 4. FARMER SEARCH SECTION ── */}
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>किसान खोजें</Text>
        </View>

        <View style={styles.searchBarContainer}>
          <Ionicons name="search" size={20} color="#6B7280" style={styles.searchIcon} />
          <TextInput
            style={styles.searchInput}
            placeholder="किसान का नाम या कोड लिखें"
            placeholderTextColor="#9CA3AF"
            value={searchQuery}
            onChangeText={setSearchQuery}
            returnKeyType="search"
            onSubmitEditing={() => {
              if (searchQuery.trim()) {
                router.push({ pathname: '/(tabs)/explore', params: { search: searchQuery.trim() } });
              }
            }}
          />
          {searchQuery.length > 0 && (
            <TouchableOpacity onPress={() => setSearchQuery('')} style={styles.clearSearchBtn}>
              <Ionicons name="close-circle" size={18} color="#9CA3AF" />
            </TouchableOpacity>
          )}
          <TouchableOpacity
            style={[styles.voiceSearchBtn, isSearchListening && styles.voiceSearchBtnActive]}
            onPress={handleToggleVoiceSearch}
            activeOpacity={0.7}
          >
            <Ionicons
              name={isSearchListening ? 'mic-sharp' : 'mic'}
              size={20}
              color={isSearchListening ? '#B45309' : '#D97706'}
            />
          </TouchableOpacity>
        </View>

        {/* Search Results if user is searching */}
        {searchQuery.trim().length > 0 && (
          <View style={styles.searchResultsContainer}>
            <View style={styles.searchHeaderRow}>
              <Text style={styles.searchResultsTitle}>
                परिणाम ({matchingFarmers.length})
              </Text>
              <TouchableOpacity
                onPress={() => {
                  router.push({ pathname: '/(tabs)/explore', params: { search: searchQuery.trim() } });
                }}
              >
                <Text style={styles.exploreLinkText}>ई-पर्चियों में देखें →</Text>
              </TouchableOpacity>
            </View>

            {matchingFarmers.length === 0 ? (
              <View style={styles.emptySearchCard}>
                <View style={styles.emptySearchIconCircle}>
                  <Ionicons name="search" size={24} color="#64748B" />
                </View>
                <Text style={styles.emptySearchTitle}>कोई किसान नहीं मिला</Text>
                <Text style={styles.emptySearchSubtitle}>
                  &ldquo;{searchQuery}&rdquo; नाम या कोड से कोई किसान दर्ज नहीं है।
                </Text>
                <View style={styles.emptySearchActionsRow}>
                  <TouchableOpacity
                    style={styles.emptySearchAddBtn}
                    onPress={() => {
                      router.push({
                        pathname: '/new-parchi' as any,
                        params: {
                          farmer_code: /^[A-Za-z0-9-]+$/.test(searchQuery.trim()) ? searchQuery.trim() : '',
                          name: !/^[A-Za-z0-9-]+$/.test(searchQuery.trim()) ? searchQuery.trim() : '',
                        },
                      });
                    }}
                    activeOpacity={0.8}
                  >
                    <Ionicons name="person-add-outline" size={15} color="#FFFFFF" />
                    <Text style={styles.emptySearchAddBtnText}>+ इस किसान की पर्ची बनाएं</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.emptySearchClearBtn}
                    onPress={() => setSearchQuery('')}
                    activeOpacity={0.7}
                  >
                    <Text style={styles.emptySearchClearBtnText}>खोज हटाएं</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ) : (
              matchingFarmers.slice(0, 4).map(farmer => (
                <View key={farmer.farmer_code} style={styles.farmerCard}>
                  <View style={styles.avatarCircle}>
                    <Text style={styles.avatarText}>{getFarmerAvatarText(farmer.name)}</Text>
                  </View>
                  <View style={styles.farmerInfo}>
                    <Text style={styles.farmerName}>{farmer.name}</Text>
                    <Text style={styles.farmerCode}>कोड: {farmer.farmer_code}</Text>
                  </View>
                  <TouchableOpacity
                    style={styles.quickAddButton}
                    onPress={() => handleOpenParchi(farmer)}
                    activeOpacity={0.7}
                  >
                    <Ionicons name="add" size={22} color="#1E40AF" />
                  </TouchableOpacity>
                </View>
              ))
            )}
          </View>
        )}

        {/* ── 5. RECENT FARMERS SECTION (shown when not searching) ── */}
        {!searchQuery.trim() && (
          <View style={styles.recentSection}>
            <View style={styles.sectionHeaderRow}>
              <Text style={styles.sectionTitle}>हाल के किसान</Text>
              <Text style={styles.sectionSubtitle}>तुरंत पर्ची बनाएं</Text>
            </View>

            {recentFarmers.length === 0 ? (
              <View style={styles.emptyRecentCard}>
                <Ionicons name="people-outline" size={32} color="#9CA3AF" />
                <Text style={styles.emptyRecentTitle}>कोई हालिया किसान नहीं</Text>
                <Text style={styles.emptyRecentDesc}>
                  नई पर्ची जोड़ने पर हाल के किसान यहाँ दिखाई देंगे
                </Text>
              </View>
            ) : (
              recentFarmers.map(farmer => (
                <View key={farmer.farmer_code} style={styles.farmerCard}>
                  <View style={styles.avatarCircle}>
                    <Text style={styles.avatarText}>{getFarmerAvatarText(farmer.name)}</Text>
                  </View>
                  <View style={styles.farmerInfo}>
                    <Text style={styles.farmerName}>{farmer.name}</Text>
                    <Text style={styles.farmerCode}>कोड: {farmer.farmer_code}</Text>
                  </View>
                  <TouchableOpacity
                    style={styles.quickAddButton}
                    onPress={() => handleOpenParchi(farmer)}
                    activeOpacity={0.7}
                  >
                    <Ionicons name="add" size={22} color="#1E40AF" />
                  </TouchableOpacity>
                </View>
              ))
            )}
          </View>
        )}

        {/* ── 6. SEASON SUMMARY SECTION ── */}
        <View style={styles.summarySection}>
          <View style={styles.sectionHeaderRow}>
            <Text style={styles.sectionTitle}>सीज़न सारांश</Text>
            <Text style={styles.seasonBadgeText}>{selectedSeason}</Text>
          </View>

          {/* 2x2 Stats Grid */}
          <View style={styles.statsGrid}>
            {/* Total Parchis */}
            <View style={styles.statCard}>
              <Text style={styles.statLabel}>कुल पर्चियां</Text>
              <View style={styles.statValueRow}>
                <Text style={styles.statBigValueGreen}>{seasonStats.totalTickets}</Text>
                <Text style={styles.statUnitText}> पर्ची</Text>
              </View>
            </View>

            {/* Total Weight */}
            <View style={styles.statCard}>
              <Text style={styles.statLabel}>कुल तौल</Text>
              <View style={styles.statValueRow}>
                <Text style={styles.statBigValueGreen}>{seasonStats.totalQuantity.toFixed(2)}</Text>
                <Text style={styles.statUnitText}> क्विंटल</Text>
              </View>
            </View>

            {/* Received Payment */}
            <View style={styles.statCard}>
              <Text style={styles.statLabel}>प्राप्त भुगतान</Text>
              <Text
                style={styles.statBigValueGreen}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.75}
              >
                ₹{receivedPayment > 0 ? Math.round(receivedPayment).toLocaleString('en-IN') : '0'}
              </Text>
            </View>

            {/* Pending Payment */}
            <View style={styles.statCard}>
              <Text style={styles.statLabel}>बाकी भुगतान</Text>
              <Text
                style={styles.statBigValueBrown}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.75}
              >
                ₹{pendingPayment > 0 ? Math.round(pendingPayment).toLocaleString('en-IN') : '0'}
              </Text>
            </View>
          </View>
        </View>

        {/* ── 7. QUICK ACTION BUTTONS ── */}
        <View style={styles.quickActionsRow}>
          <TouchableOpacity
            style={styles.secondaryActionBtn}
            onPress={() => router.push('/(tabs)/explore')}
            activeOpacity={0.8}
          >
            <Ionicons name="receipt-outline" size={18} color="#111827" />
            <Text style={styles.secondaryActionText}>पर्ची देखें</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.secondaryActionBtn}
            onPress={() => router.push('/(tabs)/analytics')}
            activeOpacity={0.8}
          >
            <Ionicons name="bar-chart-outline" size={18} color="#111827" />
            <Text style={styles.secondaryActionText}>रिपोर्ट देखें</Text>
          </TouchableOpacity>
        </View>

        {/* ── 8. BOTTOM STICKY/FLOATING CTA BUTTON ── */}
        <TouchableOpacity
          style={styles.bottomCtaButton}
          onPress={() => handleOpenParchi()}
          activeOpacity={0.85}
        >
          <Ionicons name="add-circle-outline" size={24} color="#FFFFFF" />
          <Text style={styles.bottomCtaText}>+ नई पर्ची दर्ज करें</Text>
        </TouchableOpacity>

        {/* ── 9. KISAN HISAAB (किसान हिसाब) SECTION ── */}
        <KisanHisaabSection
          seasonId={selectedSeason}
          seasonRate={currentSeasonRate}
          tickets={tickets}
          profile={farmerProfile}
          onProfileUpdated={loadDashboardData}
        />
      </ScrollView>

      {/* ── Profile / Backup Settings Sidebar ── */}
      <ProfileSidebar
        visible={showSidebar}
        onClose={() => {
          setShowSidebar(false);
          loadDashboardData();
        }}
        onDataRestored={loadDashboardData}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F8FAF6',
  },
  toastBanner: {
    position: 'absolute',
    top: 50,
    left: 20,
    right: 20,
    zIndex: 999,
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    ...Shadows.md,
  },
  toastText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#1F2937',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 1,
    marginRight: 6,
  },
  logoCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#DCFCE7',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  logoEmoji: {
    fontSize: 17,
  },
  brandTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#111827',
  },
  brandSubtitle: {
    fontSize: 11,
    fontWeight: '500',
    color: '#6B7280',
    marginTop: -1,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  iconButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  speakerButton: {
    backgroundColor: '#DCFCE7',
  },
  profileButton: {
    backgroundColor: '#1B5E20',
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 8,
  },
  syncBanner: {
    backgroundColor: '#F1F5F9',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingVertical: 10,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  syncBannerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
    marginRight: 8,
  },
  syncBannerTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#1E293B',
    flexShrink: 1,
  },
  syncBannerSubtitle: {
    fontSize: 11,
    color: '#64748B',
    fontWeight: '600',
  },
  primaryActionButton: {
    backgroundColor: '#1B5E20',
    borderRadius: 16,
    paddingVertical: 15,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    marginBottom: 20,
    ...Shadows.md,
  },
  primaryActionText: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '800',
  },
  sectionHeader: {
    marginBottom: 8,
  },
  sectionTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: '#111827',
  },
  sectionSubtitle: {
    fontSize: 12,
    fontWeight: '600',
    color: '#6B7280',
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  searchBarContainer: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 12,
    paddingRight: 6,
    paddingVertical: 5,
    marginBottom: 18,
    ...Shadows.sm,
  },
  searchIcon: {
    marginRight: 6,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    color: '#111827',
    paddingVertical: 8,
  },
  clearSearchBtn: {
    padding: 6,
    marginRight: 4,
  },
  voiceSearchBtn: {
    backgroundColor: '#FFEDD5',
    width: 38,
    height: 38,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  voiceSearchBtnActive: {
    backgroundColor: '#FEF08A',
  },
  searchResultsContainer: {
    marginBottom: 16,
  },
  searchHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  searchResultsTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#4B5563',
  },
  exploreLinkText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#1B5E20',
  },
  emptyCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    padding: 18,
    alignItems: 'center',
  },
  emptyCardText: {
    color: '#9CA3AF',
    fontSize: 13,
    fontWeight: '600',
  },
  recentSection: {
    marginBottom: 18,
  },
  emptyRecentCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    padding: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyRecentTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#374151',
    marginTop: 8,
  },
  emptyRecentDesc: {
    fontSize: 12,
    color: '#9CA3AF',
    textAlign: 'center',
    marginTop: 4,
  },
  farmerCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    paddingVertical: 12,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 10,
    ...Shadows.sm,
  },
  avatarCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#EFF6FF',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  avatarText: {
    fontSize: 16,
    fontWeight: '800',
    color: '#1E40AF',
  },
  farmerInfo: {
    flex: 1,
  },
  farmerName: {
    fontSize: 15,
    fontWeight: '800',
    color: '#111827',
  },
  farmerCode: {
    fontSize: 12,
    fontWeight: '600',
    color: '#6B7280',
    marginTop: 2,
  },
  quickAddButton: {
    width: 38,
    height: 38,
    borderRadius: 10,
    backgroundColor: '#EFF6FF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  summarySection: {
    marginBottom: 16,
  },
  seasonBadgeText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#6B7280',
  },
  statsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  statCard: {
    width: '48.5%',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    padding: 14,
    ...Shadows.sm,
  },
  statLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: '#4B5563',
    marginBottom: 8,
  },
  statValueRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
  },
  statBigValueGreen: {
    fontSize: 22,
    fontWeight: '800',
    color: '#15803D',
  },
  statBigValueBrown: {
    fontSize: 22,
    fontWeight: '800',
    color: '#92400E',
  },
  statUnitText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#374151',
  },
  quickActionsRow: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: 16,
  },
  secondaryActionBtn: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    paddingVertical: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    ...Shadows.sm,
  },
  secondaryActionText: {
    fontSize: 14,
    fontWeight: '800',
    color: '#111827',
  },
  bottomCtaButton: {
    backgroundColor: '#1B5E20',
    borderRadius: 26,
    paddingVertical: 14,
    paddingHorizontal: 28,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    alignSelf: 'center',
    marginVertical: 8,
    ...Shadows.md,
  },
  bottomCtaText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
  },
  emptySearchCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 20,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginTop: 6,
    ...Shadows.sm,
  },
  emptySearchIconCircle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  emptySearchTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#1E293B',
    marginBottom: 4,
  },
  emptySearchSubtitle: {
    fontSize: 13,
    color: '#64748B',
    textAlign: 'center',
    marginBottom: 14,
    lineHeight: 18,
  },
  emptySearchActionsRow: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
  },
  emptySearchAddBtn: {
    backgroundColor: '#15803D',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  emptySearchAddBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  emptySearchClearBtn: {
    backgroundColor: '#F1F5F9',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  emptySearchClearBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#475569',
  },
});