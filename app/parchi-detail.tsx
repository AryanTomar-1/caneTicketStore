import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Alert,
  Share,
  Linking,
  ActivityIndicator,
  StatusBar,
  Modal,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import * as Speech from 'expo-speech';

import {
  getTicketsBySeason,
  deleteTicket,
  formatDateTime,
  getMillPaymentSettings,
  getCaneRate,
} from '../utils/storage';
import { compareDDMMYYYY } from '../utils/dateHelpers';
import { Ticket, MillPaymentSettings } from '../types';
import { getAllSeasons } from '../utils/season';
import ProfileSidebar from '../components/ProfileSidebar';
import { useSeason } from '../context/SeasonContext';
import { useBackup } from '../context/BackupContext';
import { Shadows } from '../constants/theme';

export default function ParchiDetailScreen(): React.ReactElement {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { id, seasonId: paramSeasonId } = useLocalSearchParams<{ id: string; seasonId?: string }>();
  const { selectedSeason } = useSeason();
  const season = paramSeasonId || selectedSeason;
  const { enqueueDelete, settings: backupSettings } = useBackup();

  const [ticket, setTicket] = useState<Ticket | null>(null);
  const [resolvedSeason, setResolvedSeason] = useState<string>(season);
  const [loading, setLoading] = useState<boolean>(true);
  const [millSettings, setMillSettings] = useState<MillPaymentSettings | null>(null);
  const [pricePerQty, setPricePerQty] = useState<string>('');
  const [showProfileSidebar, setShowProfileSidebar] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  const loadTicket = useCallback(async () => {
    if (!id) return;
    try {
      setLoading(true);
      let targetSeason = season;
      const tickets = await getTicketsBySeason(targetSeason);
      let found = tickets.find(t => t.id === id);

      if (!found && !paramSeasonId) {
        for (const s of getAllSeasons()) {
          if (s.id === targetSeason) continue;
          const seasonTickets = await getTicketsBySeason(s.id);
          const candidate = seasonTickets.find(t => t.id === id);
          if (candidate) {
            found = candidate;
            targetSeason = candidate.seasonId || s.id;
            break;
          }
        }
      } else if (found?.seasonId) {
        targetSeason = found.seasonId;
      }

      setResolvedSeason(targetSeason);
      setTicket(found || null);

      const ms = await getMillPaymentSettings(targetSeason);
      setMillSettings(ms);
      const r = await getCaneRate(targetSeason);
      setPricePerQty(r);
    } catch (e) {
      console.warn('Failed to load parchi detail:', e);
    } finally {
      setLoading(false);
    }
  }, [id, paramSeasonId, season]);

  useEffect(() => {
    loadTicket();
  }, [loadTicket]);

  const getPaymentStatus = (t: Ticket): 'paid' | 'pending' | 'unknown' => {
    if (!millSettings?.paidUntilDate) return 'unknown';
    return compareDDMMYYYY(t.date, millSettings.paidUntilDate) <= 0 ? 'paid' : 'pending';
  };

  const speakAnnouncement = () => {
    if (!ticket) return;
    try {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      Speech.stop();
      const isPaid = getPaymentStatus(ticket) === 'paid';
      const text = `यह पर्ची ${
        isPaid ? 'पूर्णतः प्रमाणित और भुगतानित है।' : 'पूर्णतः प्रमाणित है। भुगतान बाकी है।'
      } किसान ${ticket.name}, कुल तौल ${parseFloat(String(ticket.quantity)).toFixed(2)} क्विंटल।`;
      Speech.speak(text, { language: 'hi-IN', pitch: 1.0, rate: 0.95 });
    } catch (e) {
      console.warn('TTS error:', e);
    }
  };

  const shareOnWhatsApp = () => {
    if (!ticket) return;
    const priceNum = parseFloat(pricePerQty);
    const rateText =
      !isNaN(priceNum) && priceNum > 0
        ? `\n💰 अनुमानित राशि (@ ₹${pricePerQty}/क्विंटल): ₹${(ticket.quantity * priceNum).toLocaleString('en-IN')}`
        : '';
    const PLAY_STORE_URL = 'https://play.google.com/store/apps/details?id=com.aryan_tomar.SmartKissan';
    const payStatus = getPaymentStatus(ticket);
    const payText =
      payStatus === 'paid'
        ? '✅ भुगतान हो गया (मिल कटऑफ अनुसार)'
        : payStatus === 'pending'
        ? '⏳ भुगतान बाकी'
        : '';

    const msg =
      `🌾 *गन्ना ई-पर्ची / Smart Kissan*\n` +
      `━━━━━━━━━━━━━━━━━━━━\n` +
      `🆔 किसान कोड: ${ticket.farmer_code}\n` +
      `👤 किसान: ${ticket.name}\n` +
      `👨 पिता का नाम: ${ticket.fatherName}\n` +
      `🌿 गन्ना मालिक: ${ticket.caneOwner}\n` +
      `📅 तारीख: ${ticket.date}\n` +
      `⚖️ तौल: ${parseFloat(String(ticket.quantity)).toFixed(2)} क्विंटल\n` +
      (payText ? `${payText}\n` : '') +
      rateText +
      (ticket.comment ? `\n📝 टिप्पणी: ${ticket.comment}` : '') +
      `\n━━━━━━━━━━━━━━━━━━━━\n` +
      `🕒 ${formatDateTime(ticket.createdAt)}\n\n` +
      `📲 *Smart Kissan ऐप से साझा किया गया*\n` +
      `👉 ${PLAY_STORE_URL}`;

    const url = `whatsapp://send?text=${encodeURIComponent(msg)}`;
    Linking.canOpenURL(url)
      .then(supported => {
        if (supported) Linking.openURL(url);
        else Share.share({ message: msg });
      })
      .catch(() => Share.share({ message: msg }));
  };

  const handleDelete = () => {
    if (!ticket) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setShowDeleteModal(true);
  };

  const confirmDelete = async () => {
    if (!ticket || isDeleting) return;
    setIsDeleting(true);
    try {
      const targetSeason = ticket.seasonId || resolvedSeason || season;
      await deleteTicket(ticket.id, targetSeason);
      enqueueDelete(ticket.id, targetSeason || '').catch(() => {});
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      setShowDeleteModal(false);
      router.back();
    } catch {
      Alert.alert('त्रुटि', 'पर्ची हटाने में समस्या। कृपया दोबारा कोशिश करें।');
    } finally {
      setIsDeleting(false);
    }
  };

  if (loading) {
    return (
      <View style={[styles.container, styles.center]}>
        <StatusBar barStyle="light-content" backgroundColor="#1B5E20" />
        <ActivityIndicator size="large" color="#1B5E20" />
      </View>
    );
  }

  if (!ticket) {
    return (
      <View style={[styles.container, styles.center, { padding: 24 }]}>
        <StatusBar barStyle="light-content" backgroundColor="#1B5E20" />
        <Ionicons name="alert-circle-outline" size={56} color="#DC2626" />
        <Text style={styles.errorTitle}>पर्ची नहीं मिली</Text>
        <Text style={styles.errorSubtitle}>यह पर्ची हटाई जा चुकी है या उपलब्ध नहीं है।</Text>
        <TouchableOpacity style={styles.backBtnAction} onPress={() => router.back()}>
          <Text style={styles.backBtnActionText}>वापस जाएं</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const isPaid = getPaymentStatus(ticket) === 'paid';

  return (
    <View style={[styles.container, { paddingTop: Math.max(insets.top, 14) }]}>
      <StatusBar barStyle="light-content" backgroundColor="#1B5E20" />

      {/* Top Header */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.headerBackBtn} activeOpacity={0.8}>
          <Ionicons name="arrow-back" size={24} color="#FFFFFF" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>पर्ची विवरण</Text>
        <View style={styles.headerRight}>
          <TouchableOpacity style={styles.headerSpeakerBtn} onPress={speakAnnouncement} activeOpacity={0.8}>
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
        {/* Speaker Announcement Banner */}
        <View style={styles.announcementBanner}>
          <View style={styles.announcementLeft}>
            <View style={styles.announcementSpeakerCircle}>
              <Ionicons name="volume-high" size={18} color="#FFFFFF" />
            </View>
            <Text style={styles.announcementText}>
              {isPaid
                ? 'यह पर्ची पूर्णतः प्रमाणित और भुगतानित है।'
                : 'यह पर्ची पूर्णतः प्रमाणित है। भुगतान बाकी है।'}
            </Text>
          </View>
          <TouchableOpacity style={styles.announcementListenBtn} onPress={speakAnnouncement} activeOpacity={0.8}>
            <Text style={styles.announcementListenText}>सुनें</Text>
          </TouchableOpacity>
        </View>

        {/* 1. Primary Receipt / Weight Card */}
        <View style={styles.receiptCard}>
          {/* Subtle Circular Watermark on Right matching Stitch design */}
          <View style={styles.receiptWatermark} pointerEvents="none">
            <Ionicons name="hourglass-outline" size={72} color="#A7F3D0" />
          </View>

          <View style={styles.receiptTopRow}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Ionicons name="hourglass-outline" size={18} color="#15803D" />
              <Text style={styles.receiptSectionTitle}>कुल तौल (मात्रा)</Text>
            </View>
            <View style={styles.receiptSeasonPill}>
              <Text style={styles.receiptSeasonText}>सीजन {ticket.seasonId || season}</Text>
            </View>
          </View>

          <View style={styles.receiptWeightRow}>
            <Text style={styles.receiptWeightNumber}>
              {parseFloat(String(ticket.quantity)).toFixed(2)}
            </Text>
            <Text style={styles.receiptWeightUnit}>क्विंटल</Text>
          </View>

          <View style={styles.receiptMetaRow}>
            <View style={styles.receiptSerialBadge}>
              <Ionicons name="receipt-outline" size={13} color="#15803D" />
              <Text style={styles.receiptSerialText}>
                कांटा रसीद #{ticket.farmer_code || ticket.id.slice(-4)}
              </Text>
            </View>
          </View>
        </View>

        {/* 2. Payment Status Card */}
        <View
          style={[
            styles.paymentStatusCard,
            isPaid ? styles.paymentCardPaid : styles.paymentCardPending,
          ]}
        >
          <View style={styles.paymentHeaderRow}>
            <View
              style={[
                styles.paymentBadgeIcon,
                { backgroundColor: isPaid ? '#86EFAC' : '#FEF3C7' },
              ]}
            >
              <Ionicons
                name={isPaid ? 'checkmark-circle' : 'time'}
                size={22}
                color={isPaid ? '#15803D' : '#D97706'}
              />
            </View>
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <View
                  style={[
                    styles.statusDot,
                    { backgroundColor: isPaid ? '#10B981' : '#F59E0B' },
                  ]}
                />
                <Text
                  style={[
                    styles.paymentStatusTitle,
                    { color: isPaid ? '#064E3B' : '#92400E' },
                  ]}
                >
                  {isPaid ? 'भुगतान हो गया' : 'भुगतान बाकी'}
                </Text>
                <View
                  style={[
                    styles.paymentVerifiedPill,
                    { backgroundColor: isPaid ? '#DCFCE7' : '#FEF3C7' },
                  ]}
                >
                  <Text
                    style={[
                      styles.paymentVerifiedText,
                      { color: isPaid ? '#15803D' : '#B45309' },
                    ]}
                  >
                    {isPaid ? 'सत्यापित UTR' : 'प्रतीक्षारत'}
                  </Text>
                </View>
              </View>
              <Text style={styles.paymentStatusDesc}>
                {isPaid
                  ? `मिल भुगतान कटऑफ तारीख (${millSettings?.paidUntilDate || 'लागू'}) के अनुसार स्वतः सत्यापित। सीधे बैंक खाते में अंतरित।`
                  : millSettings?.paidUntilDate
                  ? `कटऑफ तारीख (${millSettings.paidUntilDate}) के अनुसार भुगतान प्रतीक्षारत है।`
                  : 'मिल भुगतान कटऑफ तारीख अनुसार प्रतीक्षारत।'}
              </Text>
            </View>
          </View>
        </View>

        {/* 3. Farmer & Cane Information Card */}
        <View style={styles.detailCardContainer}>
          <View style={styles.cardHeaderWithBadge}>
            <View style={styles.headerIconBadge}>
              <MaterialCommunityIcons name="tractor" size={20} color="#FFFFFF" />
            </View>
            <Text style={styles.cardHeaderTitle}>किसान एवं गन्ने का विवरण</Text>
          </View>

          {/* Farmer Name & Code */}
          <View style={styles.farmerDetailBox}>
            <View style={{ flex: 1, marginRight: 8 }}>
              <Text style={styles.farmerBoxLabel}>किसान का नाम</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 }}>
                <Text style={styles.farmerBoxName}>{ticket.name}</Text>
                <View style={styles.verifiedTag}>
                  <Ionicons name="checkmark-circle" size={14} color="#15803D" />
                  <Text style={styles.verifiedTagText}>सत्यापित</Text>
                </View>
              </View>
            </View>
            <View style={styles.detailFarmerCodeBadge}>
              <Text style={styles.detailFarmerCodeLabel}>किसान कोड</Text>
              <Text style={styles.detailFarmerCodeValue}>{ticket.farmer_code || '—'}</Text>
            </View>
          </View>

          {/* 2-Column: Father name & Cane Owner */}
          <View style={styles.detailGridRow}>
            <View style={styles.detailGridCol}>
              <Text style={styles.gridLabel}>पिता का नाम</Text>
              <Text style={styles.gridValue}>{ticket.fatherName || '—'}</Text>
            </View>
            <View style={styles.detailGridCol}>
              <Text style={styles.gridLabel}>गन्ने का स्वामित्व</Text>
              <View
                style={[
                  styles.ownerBadgePill,
                  ticket.caneOwner === 'मेरा गन्ना' ? styles.ownerBadgeSelf : styles.ownerBadgeOther,
                ]}
              >
                <Ionicons
                  name={ticket.caneOwner === 'मेरा गन्ना' ? 'leaf' : 'people'}
                  size={12}
                  color={ticket.caneOwner === 'मेरा गन्ना' ? '#15803D' : '#D97706'}
                />
                <Text
                  style={[
                    styles.ownerBadgeText,
                    { color: ticket.caneOwner === 'मेरा गन्ना' ? '#15803D' : '#B45309' },
                  ]}
                >
                  {ticket.caneOwner}
                </Text>
              </View>
            </View>
          </View>

          {/* Date Row */}
          <View style={styles.detailDateBox}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Ionicons name="calendar-outline" size={18} color="#15803D" />
              <Text style={styles.dateBoxLabel}>पर्ची की तारीख</Text>
            </View>
            <Text style={styles.dateBoxValue}>{ticket.date}</Text>
          </View>

          {/* Comment Box if present */}
          {Boolean(ticket.comment) && (
            <View style={styles.commentBox}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Ionicons name="reorder-three-outline" size={18} color="#15803D" />
                <Text style={styles.commentBoxLabel}>टिप्पणी</Text>
              </View>
              <Text style={styles.commentBoxContent}>{ticket.comment}</Text>
            </View>
          )}
        </View>

        {/* 4. Google Drive Sync Status Banner */}
        <View style={styles.backupSyncBanner}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
            <Ionicons
              name={backupSettings?.enabled ? 'cloud-done-outline' : 'shield-checkmark-outline'}
              size={18}
              color={backupSettings?.enabled ? '#1E40AF' : '#15803D'}
            />
            <Text style={styles.backupSyncText} numberOfLines={1}>
              {backupSettings?.enabled
                ? 'Google Drive बैकअप में सुरक्षित'
                : 'स्थानीय डेटाबेस में पूर्णतः सुरक्षित'}
            </Text>
          </View>
          <View style={[styles.backupActivePill, !backupSettings?.enabled && { backgroundColor: '#DCFCE7', borderColor: '#BBF7D0' }]}>
            <Text style={[styles.backupActiveText, !backupSettings?.enabled && { color: '#15803D' }]}>
              {backupSettings?.enabled ? 'सिंक सक्रिय' : 'ऑफ़लाइन सुरक्षित'}
            </Text>
          </View>
        </View>

        {/* 5. Primary WhatsApp Share Button */}
        <TouchableOpacity
          style={styles.whatsAppReceiptBtn}
          onPress={shareOnWhatsApp}
          activeOpacity={0.85}
        >
          <Ionicons name="chatbubble-ellipses" size={20} color="#FFFFFF" />
          <Ionicons
            name="phone-portrait-outline"
            size={18}
            color="#FFFFFF"
            style={{ marginLeft: -3, marginRight: 2 }}
          />
          <Text style={styles.whatsAppReceiptBtnText}>WhatsApp पर रसीद भेजें</Text>
        </TouchableOpacity>

        {/* 6. Edit & Delete Action Buttons */}
        <View style={styles.detailBottomActionRow}>
          <TouchableOpacity
            style={styles.detailEditActionButton}
            onPress={() =>
              router.push({
                pathname: '/edit-parchi' as any,
                params: { id: ticket.id, seasonId: ticket.seasonId || resolvedSeason || season },
              })
            }
            activeOpacity={0.8}
          >
            <Ionicons name="create-outline" size={18} color="#1E40AF" />
            <Text style={styles.detailEditActionText}>संपादित करें</Text>
          </TouchableOpacity>

          <TouchableOpacity style={styles.detailDeleteActionButton} onPress={handleDelete} activeOpacity={0.8}>
            <Ionicons name="trash-outline" size={18} color="#DC2626" />
            <Text style={styles.detailDeleteActionText}>हटाएं</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>

      {/* Delete Confirmation Modal */}
      <Modal visible={showDeleteModal} transparent animationType="fade">
        <View style={styles.deleteModalOverlay}>
          <View style={styles.deleteModalCard}>
            <View style={styles.deleteModalIconCircle}>
              <Ionicons name="trash-outline" size={32} color="#DC2626" />
            </View>

            <Text style={styles.deleteModalTitle}>पर्ची हमेशा के लिए हटाएं?</Text>
            <Text style={styles.deleteModalSubtitle}>
              क्या आप वाकई <Text style={{ fontWeight: '700', color: '#0F172A' }}>{ticket?.name}</Text> की यह पर्ची{' '}
              (<Text style={{ fontWeight: '700', color: '#15803D' }}>{ticket?.quantity} क्विंटल</Text>, दिनांक: {ticket?.date}) हटाना चाहते हैं?
            </Text>

            <View style={styles.deleteModalWarningBox}>
              <Ionicons name="alert-circle-outline" size={18} color="#991B1B" />
              <Text style={styles.deleteModalWarningText}>यह क्रिया पूर्ववत नहीं की जा सकती। डेटा स्थानीय स्टोरेज से मिट जाएगा।</Text>
            </View>

            <View style={styles.deleteModalBtnRow}>
              <TouchableOpacity
                style={styles.deleteModalCancelBtn}
                onPress={() => setShowDeleteModal(false)}
                disabled={isDeleting}
              >
                <Text style={styles.deleteModalCancelText}>रद्द करें</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.deleteModalConfirmBtn, isDeleting && { opacity: 0.7 }]}
                onPress={confirmDelete}
                disabled={isDeleting}
              >
                {isDeleting ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Ionicons name="trash" size={16} color="#FFFFFF" />
                )}
                <Text style={styles.deleteModalConfirmText}>
                  {isDeleting ? 'हटा रहे हैं...' : 'हां, हटाएं'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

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
  center: {
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#F8FAF6',
  },
  errorTitle: {
    fontSize: 20,
    fontWeight: '800',
    color: '#111827',
    marginTop: 14,
  },
  errorSubtitle: {
    fontSize: 14,
    color: '#6B7280',
    marginTop: 6,
    textAlign: 'center',
  },
  backBtnAction: {
    marginTop: 20,
    backgroundColor: '#1B5E20',
    borderRadius: 12,
    paddingHorizontal: 20,
    paddingVertical: 10,
  },
  backBtnActionText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 14,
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
    gap: 10,
  },
  headerSpeakerBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#86EFAC',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerProfileBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#164E26',
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollArea: {
    flex: 1,
    backgroundColor: '#F8FAF6',
    paddingTop: 14,
  },
  announcementBanner: {
    backgroundColor: '#DCFCE7',
    borderWidth: 1,
    borderColor: '#86EFAC',
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  announcementLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
    marginRight: 8,
  },
  announcementSpeakerCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#166534',
    alignItems: 'center',
    justifyContent: 'center',
  },
  announcementText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#111827',
    flex: 1,
    lineHeight: 18,
  },
  announcementListenBtn: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: '#BBF7D0',
    ...Shadows.sm,
  },
  announcementListenText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#166534',
  },
  receiptCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 22,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    padding: 18,
    marginBottom: 14,
    position: 'relative',
    overflow: 'hidden',
    ...Shadows.card,
  },
  receiptWatermark: {
    position: 'absolute',
    right: -10,
    bottom: -10,
    width: 106,
    height: 106,
    borderRadius: 53,
    backgroundColor: '#ECFDF5',
    alignItems: 'center',
    justifyContent: 'center',
    opacity: 0.9,
  },
  receiptTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  receiptSectionTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#374151',
  },
  receiptSeasonPill: {
    backgroundColor: '#EFF6FF',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderWidth: 1,
    borderColor: '#DBEAFE',
  },
  receiptSeasonText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#1E40AF',
  },
  receiptWeightRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 8,
    marginVertical: 4,
  },
  receiptWeightNumber: {
    fontSize: 46,
    fontWeight: '900',
    color: '#0F172A',
    letterSpacing: -1,
  },
  receiptWeightUnit: {
    fontSize: 24,
    fontWeight: '800',
    color: '#15803D',
  },
  receiptMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 8,
    flexWrap: 'wrap',
  },
  receiptSerialBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#F0FDF4',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderWidth: 1,
    borderColor: '#DCFCE7',
  },
  receiptSerialText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#15803D',
  },
  receiptMetaDot: {
    fontSize: 14,
    color: '#9CA3AF',
  },
  receiptSubtext: {
    fontSize: 12,
    color: '#6B7280',
    fontWeight: '500',
  },
  paymentStatusCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    borderWidth: 1,
    padding: 16,
    marginBottom: 14,
    ...Shadows.card,
  },
  paymentCardPaid: {
    borderColor: '#BBF7D0',
  },
  paymentCardPending: {
    borderColor: '#FDE68A',
  },
  paymentHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },
  paymentBadgeIcon: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusDot: {
    width: 9,
    height: 9,
    borderRadius: 4.5,
  },
  paymentStatusTitle: {
    fontSize: 16,
    fontWeight: '800',
  },
  paymentVerifiedPill: {
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderWidth: 1,
    borderColor: '#DCFCE7',
  },
  paymentVerifiedText: {
    fontSize: 11,
    fontWeight: '700',
  },
  paymentStatusDesc: {
    fontSize: 12.5,
    color: '#4B5563',
    lineHeight: 18,
    marginTop: 5,
  },
  detailCardContainer: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    padding: 16,
    marginBottom: 14,
    ...Shadows.card,
  },
  cardHeaderWithBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 14,
  },
  headerIconBadge: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: '#166534',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardHeaderTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: '#0F172A',
    flex: 1,
  },
  farmerDetailBox: {
    backgroundColor: '#F1F5F9',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  farmerBoxLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: '#64748B',
  },
  farmerBoxName: {
    fontSize: 18,
    fontWeight: '800',
    color: '#0F172A',
  },
  verifiedTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: '#DCFCE7',
    borderRadius: 10,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  verifiedTagText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#15803D',
  },
  detailFarmerCodeBadge: {
    backgroundColor: '#BBF7D0',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 6,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#86EFAC',
  },
  detailFarmerCodeLabel: {
    fontSize: 10,
    fontWeight: '700',
    color: '#15803D',
    marginBottom: 1,
  },
  detailFarmerCodeValue: {
    fontSize: 19,
    fontWeight: '900',
    color: '#14532D',
  },
  detailGridRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 12,
  },
  detailGridCol: {
    flex: 1,
    backgroundColor: '#F1F5F9',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  gridLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: '#64748B',
    marginBottom: 4,
  },
  gridValue: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0F172A',
  },
  ownerBadgePill: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  ownerBadgeSelf: {
    backgroundColor: '#DCFCE7',
  },
  ownerBadgeOther: {
    backgroundColor: '#FEF3C7',
  },
  ownerBadgeText: {
    fontSize: 12,
    fontWeight: '700',
  },
  detailDateBox: {
    backgroundColor: '#F1F5F9',
    borderRadius: 14,
    padding: 13,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  dateBoxLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: '#334155',
  },
  dateBoxValue: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0F172A',
  },
  commentBox: {
    backgroundColor: '#F1F5F9',
    borderRadius: 14,
    padding: 13,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  commentBoxLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: '#334155',
  },
  commentBoxContent: {
    fontSize: 13,
    color: '#334155',
    marginTop: 4,
    lineHeight: 18,
  },
  backupSyncBanner: {
    backgroundColor: '#EFF6FF',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: '#DBEAFE',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  backupSyncText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#1E40AF',
  },
  backupActivePill: {
    backgroundColor: '#FFFFFF',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderWidth: 1,
    borderColor: '#DBEAFE',
  },
  backupActiveText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#15803D',
  },
  whatsAppReceiptBtn: {
    backgroundColor: '#22C55E',
    borderRadius: 16,
    paddingVertical: 15,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginBottom: 12,
    ...Shadows.md,
  },
  whatsAppReceiptBtnText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
  },
  detailBottomActionRow: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: 20,
  },
  detailEditActionButton: {
    flex: 1,
    backgroundColor: '#EFF6FF',
    borderRadius: 16,
    paddingVertical: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderWidth: 1,
    borderColor: '#DBEAFE',
  },
  detailEditActionText: {
    color: '#1E40AF',
    fontSize: 15,
    fontWeight: '800',
  },
  detailDeleteActionButton: {
    flex: 1,
    backgroundColor: '#FEE2E2',
    borderRadius: 16,
    paddingVertical: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderWidth: 1,
    borderColor: '#FECACA',
  },
  detailDeleteActionText: {
    color: '#DC2626',
    fontSize: 15,
    fontWeight: '800',
  },
  deleteModalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 20,
  },
  deleteModalCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    padding: 24,
    width: '100%',
    alignItems: 'center',
    ...Shadows.modal,
  },
  deleteModalIconCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: '#FEE2E2',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  deleteModalTitle: {
    fontSize: 19,
    fontWeight: '800',
    color: '#0F172A',
    marginBottom: 8,
    textAlign: 'center',
  },
  deleteModalSubtitle: {
    fontSize: 14,
    color: '#475569',
    textAlign: 'center',
    lineHeight: 21,
    marginBottom: 14,
  },
  deleteModalWarningBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 12,
    padding: 12,
    marginBottom: 20,
    width: '100%',
  },
  deleteModalWarningText: {
    color: '#991B1B',
    fontSize: 12,
    lineHeight: 17,
    flex: 1,
    fontWeight: '500',
  },
  deleteModalBtnRow: {
    flexDirection: 'row',
    gap: 12,
    width: '100%',
  },
  deleteModalCancelBtn: {
    flex: 1,
    backgroundColor: '#F1F5F9',
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
  },
  deleteModalCancelText: {
    color: '#475569',
    fontSize: 15,
    fontWeight: '700',
  },
  deleteModalConfirmBtn: {
    flex: 1,
    backgroundColor: '#DC2626',
    borderRadius: 12,
    paddingVertical: 13,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  deleteModalConfirmText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
});
