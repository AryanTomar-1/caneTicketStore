import React, { useState, useCallback, useEffect, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  RefreshControl,
  StatusBar,
  Linking,
  Share,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter, useFocusEffect } from 'expo-router';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import * as Speech from 'expo-speech';

import { useSeason } from '../../context/SeasonContext';
import SeasonSelector from '../../components/SeasonSelector';
import ProfileSidebar from '../../components/ProfileSidebar';
import {
  getTicketsBySeason,
  getCaneRate,
  getMillPaymentSettings,
} from '../../utils/storage';
import { compareDDMMYYYY } from '../../utils/dateHelpers';
import {
  getWeeklyTimeline,
  getFarmerBreakdown,
  getAllSeasonsComparison,
  ChartDataPoint,
  AnalyticsSummary,
  GannaType,
} from '../../utils/analyticsHelpers';
import { Ticket } from '../../types';
import { Shadows } from '../../constants/theme';

type DataView = 'weekly' | 'farmer' | 'seasonComparison';

const EMPTY_SUMMARY: AnalyticsSummary = {
  totalSlips: 0,
  totalQuintals: 0,
  topLabel: '—',
  topValue: 0,
};

export default function AnalyticsScreen(): React.ReactElement {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { selectedSeason } = useSeason();

  const [dataView, setDataView] = useState<DataView>('weekly');
  const [gannaType, setGannaType] = useState<GannaType>('mera');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [showProfileSidebar, setShowProfileSidebar] = useState(false);
  const [selectedBarIdx, setSelectedBarIdx] = useState<number | null>(null);

  const [seasonTickets, setSeasonTickets] = useState<Ticket[]>([]);
  const [caneRate, setCaneRate] = useState<string>('');
  const [receivedPayment, setReceivedPayment] = useState<number>(0);
  const [pendingPayment, setPendingPayment] = useState<number>(0);

  const [weeklyData, setWeeklyData] = useState<ChartDataPoint[]>([]);
  const [weeklySum, setWeeklySum] = useState<AnalyticsSummary>(EMPTY_SUMMARY);
  const [farmerData, setFarmerData] = useState<ChartDataPoint[]>([]);
  const [farmerSum, setFarmerSum] = useState<AnalyticsSummary>(EMPTY_SUMMARY);
  const [allSsnData, setAllSsnData] = useState<ChartDataPoint[]>([]);
  const [allSsnSum, setAllSsnSum] = useState<AnalyticsSummary>(EMPTY_SUMMARY);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const tickets = await getTicketsBySeason(selectedSeason);
      setSeasonTickets(tickets);

      const rateStr = await getCaneRate(selectedSeason);
      setCaneRate(rateStr);
      const rateVal = parseFloat(rateStr) || 0;
      const millSettings = await getMillPaymentSettings(selectedSeason);

      // Filter tickets according to selected gannaType for payments
      const filteredForPayment =
        gannaType === 'mera'
          ? tickets.filter(t => t.caneOwner === 'मेरा गन्ना')
          : tickets.filter(t => t.caneOwner && t.caneOwner.trim() !== 'मेरा गन्ना');

      let received = 0;
      let pending = 0;

      if (rateVal > 0) {
        filteredForPayment.forEach(t => {
          const qty = parseFloat(String(t.quantity)) || 0;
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

      // Calculations using existing analytics helpers
      const { chartData: wd, summary: ws } = getWeeklyTimeline(tickets, gannaType);
      setWeeklyData(wd);
      setWeeklySum(ws);

      const { chartData: fd, summary: fs } = getFarmerBreakdown(tickets, gannaType);
      setFarmerData(fd);
      setFarmerSum(fs);

      const { chartData: asd, summary: ass } = await getAllSeasonsComparison(gannaType);
      setAllSsnData(asd);
      setAllSsnSum(ass);
    } catch (e) {
      console.warn('Failed to load analytics data:', e);
    } finally {
      setLoading(false);
    }
  }, [selectedSeason, gannaType]);

  useFocusEffect(
    useCallback(() => {
      loadData();
    }, [loadData])
  );

  const onRefresh = async () => {
    setRefreshing(true);
    await loadData();
    setRefreshing(false);
  };

  const totalSlips = weeklySum.totalSlips;
  const totalQuintals = weeklySum.totalQuintals;
  const avgWeight = totalSlips > 0 ? (totalQuintals / totalSlips).toFixed(2) : '0.00';

  // Format week label like "Oct W2" into Hindi "अक्टूबर सप्ताह 2"
  const formatHindiWeekLabel = (lbl: string): string => {
    if (!lbl || lbl === '—') return '—';
    const monthMap: Record<string, string> = {
      Jan: 'जनवरी',
      Feb: 'फ़रवरी',
      Mar: 'मार्च',
      Apr: 'अप्रैल',
      May: 'मई',
      Jun: 'जून',
      Jul: 'जुलाई',
      Aug: 'अगस्त',
      Sep: 'सितंबर',
      Oct: 'अक्टूबर',
      Nov: 'नवंबर',
      Dec: 'दिसंबर',
    };
    const match = lbl.match(/^([A-Za-z]+)\s*W(\d+)$/);
    if (match) {
      const month = monthMap[match[1]] || match[1];
      return `${month} सप्ताह ${match[2]}`;
    }
    return lbl;
  };

  // Peak calculation for weekly bar chart
  const maxWeeklyVal = useMemo(() => {
    if (weeklyData.length === 0) return 0;
    return Math.max(...weeklyData.map(d => d.value));
  }, [weeklyData]);

  // Audio summary via TTS
  const speakReportSummary = () => {
    try {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      Speech.stop();
      const gannaText = gannaType === 'mera' ? 'मेरा गन्ना' : 'दूसरों का गन्ना';
      const speech = `सीजन ${selectedSeason} में ${gannaText} रिपोर्ट: कुल पर्चियां ${totalSlips}, कुल तौल ${totalQuintals.toFixed(
        2
      )} क्विंटल, औसत तौल ${avgWeight} क्विंटल प्रति पर्ची।`;
      Speech.speak(speech, { language: 'hi-IN', pitch: 1.0, rate: 0.95 });
    } catch (e) {
      console.warn('TTS error:', e);
    }
  };

  // WhatsApp Report Sharing
  const shareSeasonReport = () => {
    const PLAY_STORE_URL = 'https://play.google.com/store/apps/details?id=com.aryan_tomar.SmartKissan';
    const rateNum = parseFloat(caneRate);
    const gannaTitle = gannaType === 'mera' ? 'मेरा गन्ना' : 'दूसरों का गन्ना';

    const msg =
      `📊 *गन्ना सीजन रिपोर्ट (${selectedSeason}) / Smart Kissan*\n` +
      `━━━━━━━━━━━━━━━━━━━━\n` +
      `🌿 प्रकार: *${gannaTitle}*\n` +
      `🎫 कुल पर्चियां: *${totalSlips} पर्ची*\n` +
      `⚖️ कुल तौल: *${totalQuintals.toFixed(2)} क्विंटल*\n` +
      `📈 औसत तौल: *${avgWeight} क्विंटल/पर्ची*\n` +
      `━━━━━━━━━━━━━━━━━━━━\n` +
      `💰 *भुगतान स्थिति (मिल दर अनुसार)*\n` +
      (rateNum > 0 ? `🔹 मिल दर: ₹${rateNum}/क्विंटल\n` : '') +
      `✅ प्राप्त भुगतान: *₹${Math.round(receivedPayment).toLocaleString('en-IN')}*\n` +
      `⏳ बाकी भुगतान: *₹${Math.round(pendingPayment).toLocaleString('en-IN')}*\n` +
      `━━━━━━━━━━━━━━━━━━━━\n` +
      (weeklySum.topLabel !== '—'
        ? `🏆 सर्वोच्च आवक: *${formatHindiWeekLabel(weeklySum.topLabel)}* (${weeklySum.topValue} Q)\n\n`
        : '\n') +
      `📲 *Smart Kissan ऐप से जनरेटेड*\n` +
      `👉 ${PLAY_STORE_URL}`;

    const url = `whatsapp://send?text=${encodeURIComponent(msg)}`;
    Linking.canOpenURL(url)
      .then(supported => {
        if (supported) Linking.openURL(url);
        else Share.share({ message: msg });
      })
      .catch(() => Share.share({ message: msg }));
  };

  return (
    <View style={[styles.container, { paddingTop: Math.max(insets.top, 14) }]}>
      <StatusBar barStyle="light-content" backgroundColor="#1B5E20" />

      {/* Top Header */}
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <View style={styles.headerIconBadge}>
            <MaterialCommunityIcons name="tractor" size={20} color="#FFFFFF" />
          </View>
          <Text style={styles.headerTitle}>रिपोर्ट</Text>
        </View>

        <SeasonSelector variant="headerGreen" iconName="calendar-outline" />

        <View style={styles.headerRight}>
          <TouchableOpacity style={styles.headerSpeakerBtn} onPress={speakReportSummary} activeOpacity={0.8}>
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
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#15803D" />}
      >
        {/* Cane Owner Filter Tabs */}
        <View style={styles.caneOwnerTabsContainer}>
          <TouchableOpacity
            style={[
              styles.caneOwnerTab,
              gannaType === 'mera' && styles.caneOwnerTabActive,
            ]}
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              setGannaType('mera');
            }}
            activeOpacity={0.8}
          >
            <Ionicons
              name="leaf"
              size={16}
              color={gannaType === 'mera' ? '#FFFFFF' : '#374151'}
            />
            <Text
              style={[
                styles.caneOwnerTabText,
                gannaType === 'mera' && styles.caneOwnerTabTextActive,
              ]}
            >
              मेरा गन्ना
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.caneOwnerTab,
              gannaType === 'durso' && styles.caneOwnerTabActive,
            ]}
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              setGannaType('durso');
            }}
            activeOpacity={0.8}
          >
            <Ionicons
              name="people"
              size={16}
              color={gannaType === 'durso' ? '#FFFFFF' : '#374151'}
            />
            <Text
              style={[
                styles.caneOwnerTabText,
                gannaType === 'durso' && styles.caneOwnerTabTextActive,
              ]}
            >
              दूसरों का गन्ना
            </Text>
          </TouchableOpacity>
        </View>

        {loading ? (
          <View style={styles.loadingContainer}>
            <ActivityIndicator size="large" color="#15803D" />
            <Text style={styles.loadingText}>रिपोर्ट तैयार हो रही है...</Text>
          </View>
        ) : totalSlips === 0 ? (
          /* Empty State matching "report when no any date.png" */
          <View style={{ gap: 14 }}>
            <View style={styles.emptyCard}>
              <View style={styles.emptyGraphicCircle}>
                <View style={styles.emptyChartBarsContainer}>
                  <View style={[styles.emptyBar, { height: 28 }]} />
                  <View style={[styles.emptyBar, { height: 42 }]} />
                  <View style={[styles.emptyBar, { height: 56, backgroundColor: '#86EFAC' }]} />
                  <View style={[styles.emptyBar, { height: 35 }]} />
                </View>
                <View style={styles.emptyTrendArrowBadge}>
                  <Ionicons name="arrow-up" size={18} color="#FFFFFF" />
                </View>
              </View>

              <Text style={styles.emptyCardTitle}>रिपोर्ट दिखाने के लिए पहले कुछ पर्चियां जोड़ें</Text>
              <Text style={styles.emptyCardDesc}>
                चुने हुए सत्र {selectedSeason} में अभी तक कोई गन्ना तौल पर्ची दर्ज नहीं है। पर्ची जोड़ते ही कुल तौल,
                औसत और भुगतान विश्लेषण स्वतः दिखेगा।
              </Text>

              <TouchableOpacity
                style={styles.emptyPrimaryCtaBtn}
                onPress={() => router.push('/new-parchi' as any)}
                activeOpacity={0.85}
              >
                <Ionicons name="add-circle-outline" size={20} color="#FFFFFF" />
                <Text style={styles.emptyPrimaryCtaText}>+ पहली पर्ची दर्ज करें</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.emptyVoiceCtaBtn}
                onPress={() =>
                  router.push({
                    pathname: '/new-parchi' as any,
                    params: { mode: 'voice' },
                  })
                }
                activeOpacity={0.85}
              >
                <Ionicons name="mic-outline" size={18} color="#7C2D12" />
                <Text style={styles.emptyVoiceCtaText}>बोलकर पर्ची दर्ज करने के लिए माइक बटन दबाएं</Text>
              </TouchableOpacity>
            </View>

            {/* Helpful Hint Card */}
            <View style={styles.emptyHintCard}>
              <View style={styles.emptyHintIconCircle}>
                <Ionicons name="information-circle" size={22} color="#15803D" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.emptyHintTitle}>क्या आप पिछले सत्र की रिपोर्ट देखना चाहते हैं?</Text>
                <Text style={styles.emptyHintDesc}>
                  सत्र बदलने के लिए ऊपर दिए गए सत्र बटन पर टैप करें।
                </Text>
              </View>
            </View>
          </View>
        ) : (
          /* Report Data Content matching "Reports.png" */
          <View style={{ gap: 14 }}>
            {/* 1. Season Summary Section */}
            <View>
              <View style={styles.sectionTitleRow}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Ionicons name="checkbox-outline" size={18} color="#166534" />
                  <Text style={styles.sectionHeaderTitle}>सीजन सारांश ({selectedSeason})</Text>
                </View>
                <View style={styles.updatedBadge}>
                  <View style={styles.updatedDot} />
                  <Text style={styles.updatedBadgeText}>अपडेटेड: आज</Text>
                </View>
              </View>

              {/* Total Slips & Total Weight Cards */}
              <View style={styles.kpiGridRow}>
                <View style={styles.kpiCard}>
                  <View style={styles.kpiTopRow}>
                    <Text style={styles.kpiLabel}>कुल पर्चियां</Text>
                    <Ionicons name="receipt-outline" size={18} color="#15803D" />
                  </View>
                  <View style={styles.kpiValueRow}>
                    <Text style={styles.kpiValueNumber}>{totalSlips}</Text>
                    <Text style={styles.kpiUnitLabel}>पर्ची</Text>
                  </View>
                </View>

                <View style={styles.kpiCard}>
                  <View style={styles.kpiTopRow}>
                    <Text style={styles.kpiLabel}>कुल तौल</Text>
                    <Ionicons name="hourglass-outline" size={18} color="#15803D" />
                  </View>
                  <View style={styles.kpiValueRow}>
                    <Text style={[styles.kpiValueNumber, { color: '#14532D' }]}>
                      {totalQuintals.toFixed(2)}
                    </Text>
                  </View>
                  <Text style={styles.kpiUnitSub}>क्विंटल</Text>
                </View>
              </View>

              {/* Average Weight per slip */}
              <View style={styles.avgWeightCard}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Ionicons name="scale-outline" size={20} color="#15803D" />
                  <Text style={styles.avgWeightLabel}>औसत तौल (प्रति पर्ची)</Text>
                </View>
                <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6 }}>
                  <Text style={styles.avgWeightNumber}>{avgWeight}</Text>
                  <Text style={styles.avgWeightUnit}>क्विंटल</Text>
                </View>
              </View>
            </View>

            {/* 2. Cane Payment Status Card */}
            <View style={styles.paymentStatusCard}>
              <View style={styles.paymentHeaderRow}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Ionicons name="card-outline" size={20} color="#92400E" />
                  <Text style={styles.paymentSectionTitle}>गन्ना भुगतान स्थिति</Text>
                </View>
                <TouchableOpacity
                  style={styles.ratePillBadge}
                  onPress={() => router.push('/rate-payment-settings' as any)}
                  activeOpacity={0.8}
                >
                  <Text style={styles.ratePillText}>मिल दर अनुसार ›</Text>
                </TouchableOpacity>
              </View>

              {/* Received Payment */}
              <View style={styles.paymentDetailRow}>
                <View>
                  <Text style={styles.paymentRowLabel}>प्राप्त भुगतान</Text>
                  <View style={styles.paidTagPill}>
                    <Ionicons name="checkmark-circle" size={13} color="#15803D" />
                    <Text style={styles.paidTagText}>भुगतान प्राप्त</Text>
                  </View>
                </View>
                <Text style={styles.receivedPaymentAmount}>
                  ₹ {Math.round(receivedPayment).toLocaleString('en-IN')}
                </Text>
              </View>

              <View style={styles.paymentDivider} />

              {/* Pending Payment */}
              <View style={styles.paymentDetailRow}>
                <View>
                  <Text style={styles.paymentRowLabel}>बाकी भुगतान</Text>
                  <View style={styles.pendingTagPill}>
                    <Ionicons name="hourglass-outline" size={13} color="#B45309" />
                    <Text style={styles.pendingTagText}>प्रक्रिया में / बाकी</Text>
                  </View>
                </View>
                <Text style={styles.pendingPaymentAmount}>
                  ₹ {Math.round(pendingPayment).toLocaleString('en-IN')}
                </Text>
              </View>
            </View>

            {/* 3. Analytics View Mode Tabs */}
            <View style={styles.viewModeTabsContainer}>
              <TouchableOpacity
                style={[styles.viewModeTab, dataView === 'weekly' && styles.viewModeTabActive]}
                onPress={() => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  setDataView('weekly');
                }}
                activeOpacity={0.8}
              >
                <Text
                  style={[
                    styles.viewModeTabText,
                    dataView === 'weekly' && styles.viewModeTabTextActive,
                  ]}
                >
                  साप्ताहिक
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.viewModeTab, dataView === 'farmer' && styles.viewModeTabActive]}
                onPress={() => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  setDataView('farmer');
                }}
                activeOpacity={0.8}
              >
                <Text
                  style={[
                    styles.viewModeTabText,
                    dataView === 'farmer' && styles.viewModeTabTextActive,
                  ]}
                >
                  किसान-वार
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.viewModeTab,
                  dataView === 'seasonComparison' && styles.viewModeTabActive,
                ]}
                onPress={() => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  setDataView('seasonComparison');
                }}
                activeOpacity={0.8}
              >
                <Text
                  style={[
                    styles.viewModeTabText,
                    dataView === 'seasonComparison' && styles.viewModeTabTextActive,
                  ]}
                >
                  सीजन तुलना
                </Text>
              </TouchableOpacity>
            </View>

            {/* 4. Active Analytics Detail Card */}
            {dataView === 'weekly' ? (
              /* Weekly Breakdown Chart matching Stitch screenshot */
              <View style={styles.analyticsCard}>
                <View style={styles.analyticsCardHeader}>
                  <View>
                    <Text style={styles.analyticsCardTitle}>साप्ताहिक आवक विवरण</Text>
                    <Text style={styles.analyticsCardSubtitle}>वजन माप: क्विंटल (Q)</Text>
                  </View>
                  {weeklySum.topValue > 0 && (
                    <View style={styles.peakPillBadge}>
                      <Ionicons name="trending-up" size={14} color="#15803D" />
                      <Text style={styles.peakPillText}>शीर्ष: {weeklySum.topValue} Q</Text>
                    </View>
                  )}
                </View>

                {/* Mobile-Friendly Stitch-Style Bar Chart */}
                <View style={styles.chartWrapperContainer}>
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.chartScrollContainer}
                  >
                    {weeklyData.map((item, idx) => {
                      const isPeak = maxWeeklyVal > 0 && item.value === maxWeeklyVal;
                      const isSelected = selectedBarIdx === idx;
                      const barH =
                        maxWeeklyVal > 0 ? Math.max(16, (item.value / maxWeeklyVal) * 110) : 16;
                      const barColor = isPeak ? '#14532D' : '#52875B';

                      return (
                        <TouchableOpacity
                          key={idx}
                          style={styles.chartBarSlot}
                          onPress={() => setSelectedBarIdx(isSelected ? null : idx)}
                          activeOpacity={0.8}
                        >
                          {/* Value on top */}
                          <View style={styles.chartValueRow}>
                            {isPeak && <View style={styles.peakHighlightDot} />}
                            <Text
                              style={[
                                styles.chartBarValue,
                                isPeak && styles.chartBarValuePeak,
                              ]}
                            >
                              {item.value} {isPeak ? 'Q' : ''}
                            </Text>
                          </View>

                          {/* Bar pillar */}
                          <View
                            style={[
                              styles.chartBarColumn,
                              {
                                height: barH,
                                backgroundColor: isSelected ? '#15803D' : barColor,
                              },
                            ]}
                          />

                          {/* X-axis label */}
                          <Text
                            style={[
                              styles.chartBarXLabel,
                              (isPeak || isSelected) && styles.chartBarXLabelActive,
                            ]}
                            numberOfLines={1}
                          >
                            {item.label}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </ScrollView>
                </View>

                {/* Selected Bar Tooltip */}
                {selectedBarIdx !== null && weeklyData[selectedBarIdx] && (
                  <View style={styles.chartSelectedTooltip}>
                    <Ionicons name="information-circle" size={16} color="#15803D" />
                    <Text style={styles.chartSelectedTooltipText}>
                      {formatHindiWeekLabel(weeklyData[selectedBarIdx].label)}: {weeklyData[selectedBarIdx].value}{' '}
                      क्विंटल ({weeklyData[selectedBarIdx].count || 0} पर्ची)
                    </Text>
                  </View>
                )}

                {/* Summary Footer */}
                <View style={styles.chartFooterRow}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
                    <View style={styles.footerGreenSquare} />
                    <Text style={styles.chartFooterText} numberOfLines={1}>
                      सर्वोच्च आपूर्ति: {formatHindiWeekLabel(weeklySum.topLabel)}
                    </Text>
                  </View>
                  <Text style={styles.chartFooterCount}>कुल {weeklyData.length} सप्ताह</Text>
                </View>
              </View>
            ) : dataView === 'farmer' ? (
              /* Farmer-wise Breakdown & Ranking */
              <View style={styles.analyticsCard}>
                <View style={styles.analyticsCardHeader}>
                  <View>
                    <Text style={styles.analyticsCardTitle}>किसान-वार आवक विवरण</Text>
                    <Text style={styles.analyticsCardSubtitle}>वजन अनुसार रैंकिंग</Text>
                  </View>
                  {farmerSum.topLabel !== '—' && (
                    <View style={styles.peakPillBadge}>
                      <Ionicons name="trophy" size={13} color="#15803D" />
                      <Text style={styles.peakPillText}>शीर्ष: {farmerSum.topLabel}</Text>
                    </View>
                  )}
                </View>

                <View style={styles.rankingListContainer}>
                  {farmerData.map((item, idx) => {
                    const pct =
                      totalQuintals > 0 ? ((item.value / totalQuintals) * 100).toFixed(1) : '0';
                    const isTopThree = idx < 3;

                    return (
                      <View key={idx} style={styles.rankingRow}>
                        <View
                          style={[
                            styles.rankBadge,
                            idx === 0 && styles.rankBadgeGold,
                            idx === 1 && styles.rankBadgeSilver,
                            idx === 2 && styles.rankBadgeBronze,
                          ]}
                        >
                          <Text
                            style={[
                              styles.rankBadgeText,
                              isTopThree && styles.rankBadgeTextTop,
                            ]}
                          >
                            #{idx + 1}
                          </Text>
                        </View>

                        <View style={{ flex: 1 }}>
                          <View style={styles.farmerRowTop}>
                            <Text style={styles.farmerRowName} numberOfLines={1}>
                              {item.label}
                            </Text>
                            <Text style={styles.farmerRowValue}>{item.value} Q</Text>
                          </View>

                          {Boolean(item.subLabel) && (
                            <Text style={styles.farmerRowSubLabel}>{item.subLabel}</Text>
                          )}

                          {/* Progress bar track */}
                          <View style={styles.progressBarTrack}>
                            <View
                              style={[
                                styles.progressBarFill,
                                { width: `${Math.min(100, Math.max(3, parseFloat(pct)))}%` },
                              ]}
                            />
                          </View>

                          <View style={styles.farmerRowBottom}>
                            <Text style={styles.farmerRowCount}>🎫 {item.count || 0} पर्ची</Text>
                            <Text style={styles.farmerRowPct}>{pct}%</Text>
                          </View>
                        </View>
                      </View>
                    );
                  })}
                </View>
              </View>
            ) : (
              /* Season Comparison */
              <View style={styles.analyticsCard}>
                <View style={styles.analyticsCardHeader}>
                  <View>
                    <Text style={styles.analyticsCardTitle}>सीजन तुलना विवरण</Text>
                    <Text style={styles.analyticsCardSubtitle}>विगत सत्रों का तुलनात्मक अध्ययन</Text>
                  </View>
                  <View style={styles.peakPillBadge}>
                    <Ionicons name="calendar" size={13} color="#15803D" />
                    <Text style={styles.peakPillText}>{allSsnData.length} सीजन</Text>
                  </View>
                </View>

                <View style={styles.rankingListContainer}>
                  {allSsnData.map((item, idx) => {
                    const maxSsnVal = Math.max(...allSsnData.map(d => d.value), 1);
                    const pct = Math.min(100, Math.round((item.value / maxSsnVal) * 100));
                    const isSelected = item.label === selectedSeason;

                    return (
                      <View
                        key={idx}
                        style={[
                          styles.seasonCompareRow,
                          isSelected && styles.seasonCompareRowActive,
                        ]}
                      >
                        <View style={styles.seasonCompareTop}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                            <Text style={styles.seasonCompareTitle}>{item.label}</Text>
                            {isSelected && (
                              <View style={styles.currentSeasonTag}>
                                <Text style={styles.currentSeasonTagText}>सक्रिय</Text>
                              </View>
                            )}
                          </View>
                          <Text style={styles.seasonCompareValue}>{item.value} क्विंटल</Text>
                        </View>

                        <View style={styles.progressBarTrack}>
                          <View
                            style={[
                              styles.progressBarFill,
                              { width: `${pct}%`, backgroundColor: isSelected ? '#15803D' : '#52875B' },
                            ]}
                          />
                        </View>

                        <Text style={styles.seasonCompareMeta}>कुल {item.count || 0} पर्चियां</Text>
                      </View>
                    );
                  })}
                </View>
              </View>
            )}

            {/* 5. WhatsApp Season Report Button matching Stitch design */}
            <View style={{ marginTop: 6, marginBottom: 16 }}>
              <TouchableOpacity
                style={styles.whatsAppReportBtn}
                onPress={shareSeasonReport}
                activeOpacity={0.85}
              >
                <Ionicons name="share-social-outline" size={20} color="#FFFFFF" />
                <Ionicons
                  name="phone-portrait-outline"
                  size={18}
                  color="#FFFFFF"
                  style={{ marginLeft: -3, marginRight: 2 }}
                />
                <Text style={styles.whatsAppReportBtnText}>पूरी सीजन रिपोर्ट WhatsApp पर भेजें</Text>
              </TouchableOpacity>
              <Text style={styles.whatsAppReportSubtext}>PDF रसीद एवं विवरण तुरंत मोबाइल पर भेजा जाएगा</Text>
            </View>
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
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  headerIconBadge: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: '#164E26',
    alignItems: 'center',
    justifyContent: 'center',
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
    backgroundColor: '#FFEDD5',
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
  caneOwnerTabsContainer: {
    flexDirection: 'row',
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 4,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 14,
    ...Shadows.sm,
  },
  caneOwnerTab: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    borderRadius: 10,
  },
  caneOwnerTabActive: {
    backgroundColor: '#166534',
  },
  caneOwnerTabText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#374151',
  },
  caneOwnerTabTextActive: {
    color: '#FFFFFF',
    fontWeight: '800',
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
  emptyCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    padding: 24,
    alignItems: 'center',
    ...Shadows.card,
  },
  emptyGraphicCircle: {
    width: 140,
    height: 140,
    borderRadius: 70,
    backgroundColor: '#EFF6FF',
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    marginBottom: 20,
  },
  emptyChartBarsContainer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 6,
    height: 60,
  },
  emptyBar: {
    width: 12,
    backgroundColor: '#BFDBFE',
    borderRadius: 4,
  },
  emptyTrendArrowBadge: {
    position: 'absolute',
    top: 24,
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#166534',
    alignItems: 'center',
    justifyContent: 'center',
    ...Shadows.sm,
  },
  emptyCardTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#0F172A',
    textAlign: 'center',
    marginBottom: 8,
  },
  emptyCardDesc: {
    fontSize: 13,
    color: '#475569',
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 20,
    paddingHorizontal: 8,
  },
  emptyPrimaryCtaBtn: {
    width: '100%',
    backgroundColor: '#166534',
    borderRadius: 16,
    paddingVertical: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginBottom: 10,
    ...Shadows.md,
  },
  emptyPrimaryCtaText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
  emptyVoiceCtaBtn: {
    width: '100%',
    backgroundColor: '#FFEDD5',
    borderRadius: 16,
    paddingVertical: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: '#FED7AA',
  },
  emptyVoiceCtaText: {
    color: '#7C2D12',
    fontSize: 13,
    fontWeight: '700',
  },
  emptyHintCard: {
    backgroundColor: '#EFF6FF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#DBEAFE',
    padding: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  emptyHintIconCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#DCFCE7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyHintTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: '#0F172A',
  },
  emptyHintDesc: {
    fontSize: 12,
    color: '#475569',
    marginTop: 2,
  },
  sectionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  sectionHeaderTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0F172A',
  },
  updatedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#DCFCE7',
    borderRadius: 12,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  updatedDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#15803D',
  },
  updatedBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#15803D',
  },
  kpiGridRow: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: 10,
  },
  kpiCard: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    padding: 14,
    ...Shadows.card,
  },
  kpiTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  kpiLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: '#374151',
  },
  kpiValueRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 4,
  },
  kpiValueNumber: {
    fontSize: 30,
    fontWeight: '900',
    color: '#0F172A',
  },
  kpiUnitLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: '#6B7280',
  },
  kpiUnitSub: {
    fontSize: 12,
    fontWeight: '600',
    color: '#6B7280',
    marginTop: -2,
  },
  avgWeightCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    paddingVertical: 14,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    ...Shadows.card,
  },
  avgWeightLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: '#374151',
  },
  avgWeightNumber: {
    fontSize: 24,
    fontWeight: '900',
    color: '#0F172A',
  },
  avgWeightUnit: {
    fontSize: 13,
    fontWeight: '600',
    color: '#6B7280',
  },
  paymentStatusCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    padding: 16,
    ...Shadows.card,
  },
  paymentHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  paymentSectionTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#0F172A',
  },
  ratePillBadge: {
    backgroundColor: '#FFEDD5',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  ratePillText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#9A3412',
  },
  paymentDetailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 4,
  },
  paymentRowLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: '#374151',
    marginBottom: 3,
  },
  paidTagPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: '#DCFCE7',
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  paidTagText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#15803D',
  },
  pendingTagPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: '#FEF3C7',
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  pendingTagText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#B45309',
  },
  receivedPaymentAmount: {
    fontSize: 24,
    fontWeight: '900',
    color: '#14532D',
  },
  pendingPaymentAmount: {
    fontSize: 22,
    fontWeight: '900',
    color: '#78350F',
  },
  paymentDivider: {
    height: 1,
    backgroundColor: '#F1F5F9',
    marginVertical: 10,
  },
  viewModeTabsContainer: {
    flexDirection: 'row',
    backgroundColor: '#EFF6FF',
    borderRadius: 14,
    padding: 4,
    borderWidth: 1,
    borderColor: '#DBEAFE',
  },
  viewModeTab: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 9,
    borderRadius: 10,
  },
  viewModeTabActive: {
    backgroundColor: '#FFFFFF',
    ...Shadows.sm,
  },
  viewModeTabText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#4B5563',
  },
  viewModeTabTextActive: {
    color: '#15803D',
    fontWeight: '800',
  },
  analyticsCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    padding: 16,
    ...Shadows.card,
  },
  analyticsCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  analyticsCardTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: '#0F172A',
  },
  analyticsCardSubtitle: {
    fontSize: 12,
    fontWeight: '500',
    color: '#6B7280',
    marginTop: 2,
  },
  peakPillBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#DCFCE7',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  peakPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#15803D',
  },
  chartWrapperContainer: {
    backgroundColor: '#F8FAF6',
    borderRadius: 16,
    paddingVertical: 14,
    paddingHorizontal: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  chartScrollContainer: {
    alignItems: 'flex-end',
    gap: 12,
    paddingHorizontal: 6,
    minWidth: '100%',
    justifyContent: 'space-around',
  },
  chartBarSlot: {
    alignItems: 'center',
    minWidth: 46,
  },
  chartValueRow: {
    alignItems: 'center',
    marginBottom: 6,
    height: 22,
    justifyContent: 'flex-end',
  },
  peakHighlightDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#15803D',
    marginBottom: 2,
  },
  chartBarValue: {
    fontSize: 11,
    fontWeight: '700',
    color: '#374151',
  },
  chartBarValuePeak: {
    fontSize: 12,
    fontWeight: '900',
    color: '#14532D',
  },
  chartBarColumn: {
    width: 44,
    borderRadius: 8,
  },
  chartBarXLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: '#374151',
    marginTop: 8,
  },
  chartBarXLabelActive: {
    color: '#15803D',
    fontWeight: '800',
  },
  chartSelectedTooltip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#DCFCE7',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginTop: 10,
  },
  chartSelectedTooltipText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#14532D',
  },
  chartFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 14,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  footerGreenSquare: {
    width: 8,
    height: 8,
    backgroundColor: '#166534',
    borderRadius: 2,
  },
  chartFooterText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F172A',
  },
  chartFooterCount: {
    fontSize: 13,
    fontWeight: '800',
    color: '#166534',
  },
  rankingListContainer: {
    gap: 10,
  },
  rankingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  rankBadge: {
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  rankBadgeGold: {
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#FDE68A',
  },
  rankBadgeSilver: {
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  rankBadgeBronze: {
    backgroundColor: '#FFEDD5',
    borderWidth: 1,
    borderColor: '#FED7AA',
  },
  rankBadgeText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#64748B',
  },
  rankBadgeTextTop: {
    fontWeight: '900',
    color: '#0F172A',
  },
  farmerRowTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  farmerRowName: {
    fontSize: 14,
    fontWeight: '800',
    color: '#0F172A',
    flex: 1,
  },
  farmerRowValue: {
    fontSize: 14,
    fontWeight: '900',
    color: '#15803D',
    marginLeft: 8,
  },
  farmerRowSubLabel: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 1,
  },
  progressBarTrack: {
    height: 5,
    backgroundColor: '#E2E8F0',
    borderRadius: 3,
    marginVertical: 5,
    overflow: 'hidden',
  },
  progressBarFill: {
    height: 5,
    backgroundColor: '#15803D',
    borderRadius: 3,
  },
  farmerRowBottom: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  farmerRowCount: {
    fontSize: 11,
    color: '#64748B',
    fontWeight: '600',
  },
  farmerRowPct: {
    fontSize: 11,
    color: '#15803D',
    fontWeight: '700',
  },
  seasonCompareRow: {
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  seasonCompareRowActive: {
    backgroundColor: '#F0FDF4',
    borderColor: '#BBF7D0',
  },
  seasonCompareTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  seasonCompareTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#0F172A',
  },
  currentSeasonTag: {
    backgroundColor: '#DCFCE7',
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  currentSeasonTagText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#15803D',
  },
  seasonCompareValue: {
    fontSize: 14,
    fontWeight: '800',
    color: '#15803D',
  },
  seasonCompareMeta: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 2,
  },
  whatsAppReportBtn: {
    backgroundColor: '#166534',
    borderRadius: 16,
    paddingVertical: 15,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginBottom: 8,
    ...Shadows.md,
  },
  whatsAppReportBtnText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
  },
  whatsAppReportSubtext: {
    textAlign: 'center',
    fontSize: 12,
    color: '#6B7280',
    fontWeight: '500',
  },
});
