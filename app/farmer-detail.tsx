// ─── app/farmer-detail.tsx ───────────────────────────────────────────────────
// Smart Kissan Centralized Farmer Details & Management Screen
// Full details, UUID display, ticket summary, and 7 management actions:
// 1. Edit farmer details
// 2. Add farmer code if missing
// 3. Change existing code after explicit confirmation
// 4. View related parchis
// 5. Correct farmer identity (promote to verified)
// 6. Separate incorrectly grouped historical farmers
// 7. Merge duplicate farmers with conflict resolution

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Alert,
  Share,
  Linking,
  ActivityIndicator,
  StatusBar,
  Modal,
  FlatList,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';

import { Colors, Shadows, Radii, Typography } from '../constants/theme';
import {
  Farmer,
  FarmerTicketSummary,
  Ticket,
  CreateFarmerInput,
} from '../types';
import {
  getFarmerById,
  getAllFarmers,
  getFarmersByCode,
  getFarmerTicketSummary,
  updateFarmer,
  associateFarmerCode,
  changeFarmerCode,
  separateFarmer,
  mergeFarmers,
  validateMobileUniqueness,
  validateCodeOrMobileRequirement,
  formatMobileDisplay,
  resolveOptionalFieldUpdate,
  FarmerMergeConflictError,
  DuplicateMobileError,
} from '../utils/farmerStorage';
import {
  sanitizeName,
  sanitizeFarmerCode,
} from '../utils/inputSanitizers';
import {
  IdentityStatusBadge,
  FarmerRegistrationModal,
} from '../components/FarmerDirectoryModal';
import { VoiceMicButton } from '../components/VoiceMicButton';

export default function FarmerDetailScreen(): React.ReactElement {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();

  const [loading, setLoading] = useState<boolean>(true);
  const [farmer, setFarmer] = useState<Farmer | null>(null);
  const [farmersById, setFarmersById] = useState<Record<string, Farmer>>({});
  const [summary, setSummary] = useState<FarmerTicketSummary>({
    totalParchis: 0,
    totalQuantity: 0,
    historicalCaneOwnerRecords: 0,
    parchiTickets: [],
    caneOwnerTickets: [],
  });

  // Action Modals State
  const [showEditModal, setShowEditModal] = useState<boolean>(false);
  const [showCodeModal, setShowCodeModal] = useState<boolean>(false);
  const [codeInputValue, setCodeInputValue] = useState<string>('');
  const [isSubmittingCode, setIsSubmittingCode] = useState<boolean>(false);

  // View Related Tickets Modal
  const [showTicketsModal, setShowTicketsModal] = useState<boolean>(false);

  // Correct Identity Modal
  const [showVerifyModal, setShowVerifyModal] = useState<boolean>(false);
  const [verifyFatherName, setVerifyFatherName] = useState<string>('');
  const [verifyCode, setVerifyCode] = useState<string>('');
  const [verifyMobile, setVerifyMobile] = useState<string>('');
  const [verifyVillage, setVerifyVillage] = useState<string>('');
  const [verifyExistingCodeFarmers, setVerifyExistingCodeFarmers] = useState<Farmer[]>([]);
  const [verifyErrors, setVerifyErrors] = useState<{ [key: string]: string }>({});
  const [isSubmittingVerify, setIsSubmittingVerify] = useState<boolean>(false);

  // Separate Farmer Modal
  const [showSeparateModal, setShowSeparateModal] = useState<boolean>(false);
  const [selectedTicketIdsToSeparate, setSelectedTicketIdsToSeparate] = useState<Set<string>>(new Set());
  const [separateName, setSeparateName] = useState<string>('');
  const [separateFatherName, setSeparateFatherName] = useState<string>('');
  const [separateMobile, setSeparateMobile] = useState<string>('');
  const [separateVillage, setSeparateVillage] = useState<string>('');
  const [separateCode, setSeparateCode] = useState<string>('');
  const [separateErrors, setSeparateErrors] = useState<{ [key: string]: string }>({});
  const [isSubmittingSeparate, setIsSubmittingSeparate] = useState<boolean>(false);

  // Merge Farmers Modal
  const [showMergeModal, setShowMergeModal] = useState<boolean>(false);
  const [allOtherFarmers, setAllOtherFarmers] = useState<Farmer[]>([]);
  const [selectedFarmerToMerge, setSelectedFarmerToMerge] = useState<Farmer | null>(null);
  const [mergeSearch, setMergeSearch] = useState<string>('');
  const [mergeConflictCode, setMergeConflictCode] = useState<string | null>(null);
  const [mergeConflictMobile, setMergeConflictMobile] = useState<string | null>(null);
  const [chosenResolvedCode, setChosenResolvedCode] = useState<string>('');
  const [chosenResolvedMobile, setChosenResolvedMobile] = useState<string>('');
  const [isSubmittingMerge, setIsSubmittingMerge] = useState<boolean>(false);

  // Load Farmer and Ticket Summary
  const loadFarmerData = useCallback(async () => {
    if (!id) return;
    try {
      setLoading(true);
      const [f, s, allList] = await Promise.all([
        getFarmerById(id),
        getFarmerTicketSummary(id),
        getAllFarmers(),
      ]);
      const lookup: Record<string, Farmer> = {};
      for (const item of allList) {
        lookup[item.id] = item;
      }
      setFarmersById(lookup);
      setFarmer(f || null);
      setSummary(s);
    } catch (err) {
      console.warn('Failed to load farmer details:', err);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    loadFarmerData();
  }, [loadFarmerData]);

  // Share UUID
  const handleShareUUID = async () => {
    if (!farmer) return;
    try {
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      await Share.share({
        message: `स्मार्ट किसान ID: ${farmer.id}\nकिसान का नाम: ${farmer.name}\nकोड: ${
          farmer.farmerCode || 'N/A'
        }`,
      });
    } catch {
      // Ignored
    }
  };

  // Dial Phone
  const handleCallMobile = (mobile?: string) => {
    if (!mobile) return;
    Linking.openURL(`tel:${mobile}`);
  };

  // ─── Action 2 & 3: Add / Change Farmer Code ────────────────────────────────
  const openCodeModal = () => {
    setCodeInputValue(farmer?.farmerCode || '');
    setShowCodeModal(true);
  };

  const handleSaveCode = async () => {
    if (!farmer) return;
    const cleanCode = sanitizeFarmerCode(codeInputValue).trim();

    if (!cleanCode) {
      Alert.alert('त्रुटि', 'कृपया वैध किसान कोड दर्ज करें।');
      return;
    }

    if (farmer.farmerCode && farmer.farmerCode === cleanCode) {
      setShowCodeModal(false);
      return;
    }

    const isChange = Boolean(farmer.farmerCode);

    if (isChange) {
      Alert.alert(
        'किसान कोड परिवर्तन की पुष्टि',
        `क्या आप वाकई किसान "${farmer.name}" का किसान कोड #${farmer.farmerCode} से बदलकर #${cleanCode} करना चाहते हैं?\n\nयह परिवर्तन इस किसान के भविष्य के रिकॉर्ड पर लागू होगा।`,
        [
          { text: 'रद्द करें', style: 'cancel' },
          {
            text: 'हाँ, कोड बदलें',
            style: 'destructive',
            onPress: async () => {
              try {
                setIsSubmittingCode(true);
                await changeFarmerCode(farmer.id, cleanCode, { confirmed: true });
                await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                setShowCodeModal(false);
                await loadFarmerData();
              } catch (e: any) {
                Alert.alert('त्रुटि', e.message || 'कोड बदलने में विफल।');
              } finally {
                setIsSubmittingCode(false);
              }
            },
          },
        ]
      );
    } else {
      // Add new code
      try {
        setIsSubmittingCode(true);
        await associateFarmerCode(farmer.id, cleanCode);
        await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        setShowCodeModal(false);
        await loadFarmerData();
      } catch (e: any) {
        Alert.alert('त्रुटि', e.message || 'कोड जोड़ने में विफल।');
      } finally {
        setIsSubmittingCode(false);
      }
    }
  };

  // ─── Action 5: Correct Identity & Verify ───────────────────────────────────
  const openVerifyModal = () => {
    setVerifyFatherName(farmer?.fatherName || '');
    setVerifyCode(farmer?.farmerCode || '');
    setVerifyMobile(farmer?.mobileNumber || '');
    setVerifyVillage(farmer?.village || '');
    setVerifyExistingCodeFarmers([]);
    setVerifyErrors({});
    setShowVerifyModal(true);
  };

  useEffect(() => {
    let active = true;
    const checkVerifyCode = async () => {
      if (!showVerifyModal || !farmer) return;
      const cleanCode = sanitizeFarmerCode(verifyCode).trim();
      if (!cleanCode) {
        if (active) setVerifyExistingCodeFarmers([]);
        return;
      }
      const matches = (await getFarmersByCode(cleanCode)).filter(f => f.id !== farmer.id);
      if (active) setVerifyExistingCodeFarmers(matches);
    };
    checkVerifyCode();
    return () => {
      active = false;
    };
  }, [showVerifyModal, verifyCode, farmer?.id]);

  const handleSaveVerify = async () => {
    if (!farmer) return;
    const cleanFather = sanitizeName(verifyFatherName).trim();
    const cleanCode = sanitizeFarmerCode(verifyCode).trim();
    const cleanMobile = verifyMobile.trim();
    const cleanVillage = verifyVillage.trim();

    const errs: { [key: string]: string } = {};
    if (!cleanFather) errs.fatherName = 'पिता का नाम आवश्यक है।';

    const reqCheck = await validateCodeOrMobileRequirement(cleanCode, cleanMobile, farmer.id);
    if (!reqCheck.valid) {
      errs[reqCheck.field || 'mobileNumber'] =
        reqCheck.error || 'किसान कोड या मोबाइल नंबर में से कम से कम एक आवश्यक है।';
    }

    if (Object.keys(errs).length > 0) {
      setVerifyErrors(errs);
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      return;
    }

    try {
      setIsSubmittingVerify(true);
      let normalizedMobile: string | undefined = undefined;
      if (cleanMobile) {
        const mobRes = await validateMobileUniqueness(cleanMobile, farmer.id);
        if (!mobRes.isUnique) {
          setVerifyErrors({
            mobileNumber:
              mobRes.error ||
              `यह मोबाइल नंबर पहले से किसी अन्य किसान के नाम दर्ज है।`,
          });
          setIsSubmittingVerify(false);
          await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
          return;
        }
        normalizedMobile = mobRes.normalizedMobile || cleanMobile;
      }

      const executeUpdate = async () => {
        await updateFarmer(
          farmer.id,
          {
            fatherName: cleanFather,
            farmerCode: resolveOptionalFieldUpdate(cleanCode, farmer.farmerCode),
            mobileNumber: resolveOptionalFieldUpdate(normalizedMobile, farmer.mobileNumber),
            village: resolveOptionalFieldUpdate(cleanVillage, farmer.village),
          },
          { confirmCodeChange: true }
        );

        await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        setShowVerifyModal(false);
        await loadFarmerData();
      };

      const oldCode = (farmer.farmerCode || '').trim().toLowerCase();
      const newCode = cleanCode.toLowerCase();
      if (oldCode && newCode && oldCode !== newCode) {
        setIsSubmittingVerify(false);
        Alert.alert(
          'किसान कोड परिवर्तन की पुष्टि',
          `क्या आप वाकई "${farmer.name}" का कोड #${farmer.farmerCode} से बदलकर #${cleanCode} करना चाहते हैं?`,
          [
            { text: 'रद्द करें', style: 'cancel' },
            {
              text: 'हाँ, बदलें व सत्यापित करें',
              onPress: async () => {
                try {
                  setIsSubmittingVerify(true);
                  await executeUpdate();
                } catch (err: any) {
                  Alert.alert('सत्यापन में त्रुटि', err.message || 'विवरण अपडेट करने में विफल।');
                } finally {
                  setIsSubmittingVerify(false);
                }
              },
            },
          ]
        );
        return;
      }

      await executeUpdate();
    } catch (e: any) {
      Alert.alert('सत्यापन में त्रुटि', e.message || 'विवरण अपडेट करने में विफल।');
    } finally {
      setIsSubmittingVerify(false);
    }
  };

  // ─── Action 6: Separate Incorrectly Grouped Farmers ────────────────────────
  const openSeparateModal = () => {
    setSelectedTicketIdsToSeparate(new Set());
    setSeparateName(farmer?.name || '');
    setSeparateFatherName('');
    setSeparateMobile('');
    setSeparateVillage(farmer?.village || '');
    setSeparateCode('');
    setSeparateErrors({});
    setShowSeparateModal(true);
  };

  const toggleTicketSelectionForSeparate = (ticketId: string) => {
    setSelectedTicketIdsToSeparate(prev => {
      const next = new Set(prev);
      if (next.has(ticketId)) {
        next.delete(ticketId);
      } else {
        next.add(ticketId);
      }
      return next;
    });
  };

  const handleExecuteSeparate = async () => {
    if (!farmer) return;
    if (selectedTicketIdsToSeparate.size === 0) {
      Alert.alert('पर्चियां चुनें', 'कृपया अलग करने के लिए कम से कम एक पर्ची चुनें।');
      return;
    }

    const cleanName = sanitizeName(separateName).trim();
    const cleanFather = sanitizeName(separateFatherName).trim();
    const cleanMobile = separateMobile.trim();
    const cleanVillage = separateVillage.trim();
    const cleanCode = sanitizeFarmerCode(separateCode).trim();

    const errs: { [key: string]: string } = {};
    if (!cleanName) errs.name = 'किसान का नाम आवश्यक है।';
    if (!cleanFather) errs.fatherName = 'पिता का नाम आवश्यक है।';

    const codeOrMob = await validateCodeOrMobileRequirement(cleanCode, cleanMobile);
    if (!codeOrMob.valid) {
      errs[codeOrMob.field || 'mobileNumber'] =
        codeOrMob.error || 'किसान कोड या मोबाइल नंबर में से कम से कम एक आवश्यक है।';
    }

    if (Object.keys(errs).length > 0) {
      setSeparateErrors(errs);
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      return;
    }

    try {
      setIsSubmittingSeparate(true);
      let normalizedMobile: string | undefined = undefined;
      if (cleanMobile) {
        const mobRes = await validateMobileUniqueness(cleanMobile);
        if (!mobRes.isUnique) {
          setSeparateErrors({
            mobileNumber:
              mobRes.error ||
              `यह मोबाइल नंबर पहले से किसी अन्य किसान के नाम दर्ज है।`,
          });
          setIsSubmittingSeparate(false);
          await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
          return;
        }
        normalizedMobile = mobRes.normalizedMobile || cleanMobile;
      }

      const input: CreateFarmerInput = {
        name: cleanName,
        fatherName: cleanFather,
        mobileNumber: normalizedMobile,
        village: cleanVillage || undefined,
        farmerCode: cleanCode || undefined,
      };

      const result = await separateFarmer(
        farmer.id,
        Array.from(selectedTicketIdsToSeparate),
        input
      );

      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setShowSeparateModal(false);
      Alert.alert(
        'किसान सफलतापूर्वक अलग किए गए',
        `कुल ${result.detachedCount} पर्चियां नए किसान "${result.newFarmer.name}" (आईडी: ${result.newFarmer.id.slice(
          0,
          8
        )}...) के नाम स्थानांतरित कर दी गई हैं।`,
        [{ text: 'ठीक है', onPress: () => loadFarmerData() }]
      );
    } catch (e: any) {
      Alert.alert('अलग करने में त्रुटि', e.message || 'प्रक्रिया विफल रही।');
    } finally {
      setIsSubmittingSeparate(false);
    }
  };

  // ─── Action 7: Merge Duplicate Farmers ─────────────────────────────────────
  const openMergeModal = async () => {
    try {
      const all = await getAllFarmers();
      const others = all.filter(f => f.id !== farmer?.id);
      setAllOtherFarmers(others);
      setSelectedFarmerToMerge(null);
      setMergeSearch('');
      setMergeConflictCode(null);
      setMergeConflictMobile(null);
      setShowMergeModal(true);
    } catch (err) {
      Alert.alert('त्रुटि', 'किसान सूची लोड करने में विफल।');
    }
  };

  const handleSelectFarmerToMerge = (candidate: Farmer) => {
    setSelectedFarmerToMerge(candidate);

    // Detect code conflict
    if (
      candidate.farmerCode &&
      farmer?.farmerCode &&
      candidate.farmerCode.trim().toLowerCase() !== farmer.farmerCode.trim().toLowerCase()
    ) {
      setMergeConflictCode(candidate.farmerCode);
      setChosenResolvedCode(farmer.farmerCode);
    } else {
      setMergeConflictCode(null);
      setChosenResolvedCode(farmer?.farmerCode || candidate.farmerCode || '');
    }

    // Detect mobile conflict
    if (
      candidate.mobileNumber &&
      farmer?.mobileNumber &&
      candidate.mobileNumber !== farmer.mobileNumber
    ) {
      setMergeConflictMobile(candidate.mobileNumber);
      setChosenResolvedMobile(farmer.mobileNumber);
    } else {
      setMergeConflictMobile(null);
      setChosenResolvedMobile(farmer?.mobileNumber || candidate.mobileNumber || '');
    }
  };

  const handleExecuteMerge = async () => {
    if (!farmer || !selectedFarmerToMerge) return;

    Alert.alert(
      'विलय की पुष्टि (Confirm Merge)',
      `चेतावनी: किसान "${selectedFarmerToMerge.name}" की सभी पर्चियां और विवरण मुख्य किसान "${farmer.name}" में मिला दिए जाएंगे, और "${selectedFarmerToMerge.name}" का रिकॉर्ड हमेशा के लिए हटा दिया जाएगा।\n\nक्या आप विलय करना चाहते हैं?`,
      [
        { text: 'रद्द करें', style: 'cancel' },
        {
          text: 'हाँ, विलय करें',
          style: 'destructive',
          onPress: async () => {
            try {
              setIsSubmittingMerge(true);
              const result = await mergeFarmers(selectedFarmerToMerge.id, farmer.id, {
                resolveCode: chosenResolvedCode || undefined,
                resolveMobile: chosenResolvedMobile || undefined,
              });

              await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
              setShowMergeModal(false);
              Alert.alert(
                'विलय सफल',
                `किसान सफलतापूर्वक मिला दिए गए। कुल ${result.updatedTicketCount} पर्चियां स्थानांतरित हुईं।`,
                [{ text: 'ठीक है', onPress: () => loadFarmerData() }]
              );
            } catch (err: any) {
              Alert.alert('विलय में त्रुटि', err.message || 'विलय प्रक्रिया विफल रही।');
            } finally {
              setIsSubmittingMerge(false);
            }
          },
        },
      ]
    );
  };

  const filteredMergeCandidates = useMemo(() => {
    const q = mergeSearch.trim().toLowerCase();
    if (!q) return allOtherFarmers;
    return allOtherFarmers.filter(
      f =>
        f.name.toLowerCase().includes(q) ||
        f.fatherName?.toLowerCase().includes(q) ||
        f.mobileNumber?.includes(q) ||
        f.farmerCode?.toLowerCase().includes(q)
    );
  }, [allOtherFarmers, mergeSearch]);

  // Resolve display names for Parchi Farmer & Cane Owner on a ticket
  const getTicketDisplayParties = useCallback(
    (t: Ticket): { parchiFarmerName: string; caneOwnerName: string } => {
      const parchiId = t.parchiFarmerId || t.farmerId;
      const parchiFarmerName =
        (parchiId && farmersById[parchiId]?.name) ||
        (t.name && t.name.trim()) ||
        'अज्ञात किसान';

      const rawOwnerText = (t.caneOwner || '').trim();
      const linkedOwnerName = t.caneOwnerFarmerId
        ? farmersById[t.caneOwnerFarmerId]?.name
        : undefined;

      let caneOwnerName = 'मेरा गन्ना';
      if (linkedOwnerName) {
        caneOwnerName =
          rawOwnerText === 'मेरा गन्ना' || rawOwnerText === 'स्वयं'
            ? `${linkedOwnerName} (मेरा गन्ना)`
            : linkedOwnerName;
      } else if (rawOwnerText) {
        caneOwnerName = rawOwnerText;
      }

      return { parchiFarmerName, caneOwnerName };
    },
    [farmersById]
  );

  // Combine all tickets for view modal
  const allRelatedTickets = useMemo(() => {
    const list: { ticket: Ticket; role: 'parchi' | 'caneOwner' }[] = [];
    summary.parchiTickets.forEach(t => list.push({ ticket: t, role: 'parchi' }));
    summary.caneOwnerTickets.forEach(t => {
      // Avoid duplicate display if farmer is both
      if (!list.some(item => item.ticket.id === t.id)) {
        list.push({ ticket: t, role: 'caneOwner' });
      }
    });
    return list;
  }, [summary]);

  if (loading) {
    return (
      <View style={[styles.centerContainer, { paddingTop: insets.top }]}>
        <ActivityIndicator size="large" color="#15803D" />
        <Text style={styles.loadingText}>किसान विवरण लोड हो रहा है...</Text>
      </View>
    );
  }

  if (!farmer) {
    return (
      <View style={[styles.centerContainer, { paddingTop: insets.top }]}>
        <Ionicons name="alert-circle-outline" size={48} color="#D97706" />
        <Text style={styles.errorTitle}>किसान नहीं मिला</Text>
        <Text style={styles.errorSubtitle}>यह किसान डायरेक्टरी से हटा दिया गया हो सकता है।</Text>
        <TouchableOpacity style={styles.backHomeBtn} onPress={() => router.back()}>
          <Text style={styles.backHomeBtnText}>वापस जाएं</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <StatusBar barStyle="light-content" backgroundColor="#1B5E20" />

      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity
          style={styles.backButton}
          onPress={() => router.back()}
          activeOpacity={0.7}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
        >
          <Ionicons name="arrow-back" size={24} color="#FFFFFF" />
        </TouchableOpacity>

        <View style={styles.headerTitleContainer}>
          <Text style={styles.headerTitle}>किसान विवरण</Text>
          <Text style={styles.headerSubtitle}>Farmer Details & Profile</Text>
        </View>

        <TouchableOpacity
          style={styles.editHeaderBtn}
          onPress={() => setShowEditModal(true)}
          activeOpacity={0.8}
        >
          <Ionicons name="pencil" size={16} color="#FFFFFF" />
          <Text style={styles.editHeaderBtnText}>संपादित करें</Text>
        </TouchableOpacity>
      </View>

      <ScrollView
        style={styles.scrollArea}
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 40 }}
        showsVerticalScrollIndicator={false}
      >
        {/* 1. Main Farmer Identity Card */}
        <View style={styles.profileCard}>
          <View style={styles.profileTopRow}>
            <View style={styles.avatarLargeCircle}>
              <Text style={styles.avatarLargeText}>
                {farmer.name ? farmer.name.slice(0, 2) : 'कि'}
              </Text>
            </View>

            <View style={styles.profileMainInfo}>
              <View style={styles.profileNameBadgeRow}>
                <Text style={styles.profileNameText} numberOfLines={1}>
                  {farmer.name}
                </Text>
              </View>
              <View style={{ marginTop: 4 }}>
                <IdentityStatusBadge status={farmer.identityStatus} />
              </View>
              {Boolean(farmer.fatherName) && (
                <Text style={styles.profileFatherText}>
                  पिता: <Text style={{ color: '#1F2937', fontWeight: '600' }}>{farmer.fatherName}</Text>
                </Text>
              )}
            </View>
          </View>

          {/* Internal UUID Tag */}
          <View style={styles.uuidBox}>
            <View style={styles.uuidInfo}>
              <Text style={styles.uuidLabel}>यूनिक किसान आईडी (Farmer UUID):</Text>
              <Text style={styles.uuidValue} numberOfLines={1}>
                {farmer.id}
              </Text>
            </View>
            <TouchableOpacity
              style={styles.uuidCopyBtn}
              onPress={handleShareUUID}
              activeOpacity={0.7}
            >
              <Ionicons name="share-social-outline" size={16} color="#15803D" />
            </TouchableOpacity>
          </View>

          {/* Key Fields Grid */}
          <View style={styles.infoGrid}>
            {/* Mobile */}
            <View style={styles.infoCol}>
              <Text style={styles.infoColLabel}>मोबाइल नंबर</Text>
              <View style={styles.infoColValueRow}>
                <Ionicons name="call" size={14} color="#15803D" />
                <Text style={styles.infoColValue}>
                  {farmer.mobileNumber ? formatMobileDisplay(farmer.mobileNumber) : 'दर्ज नहीं'}
                </Text>
                {Boolean(farmer.mobileNumber) && (
                  <TouchableOpacity
                    onPress={() => handleCallMobile(farmer.mobileNumber)}
                    style={styles.callIconBtn}
                  >
                    <Ionicons name="call" size={12} color="#FFFFFF" />
                  </TouchableOpacity>
                )}
              </View>
            </View>

            {/* Farmer Code */}
            <View style={styles.infoCol}>
              <Text style={styles.infoColLabel}>किसान कोड (सट्टा)</Text>
              <View style={styles.infoColValueRow}>
                <Ionicons name="pricetag" size={14} color="#15803D" />
                <Text style={[styles.infoColValue, { color: '#15803D', fontWeight: '700' }]}>
                  {farmer.farmerCode ? `#${farmer.farmerCode}` : 'दर्ज नहीं'}
                </Text>
              </View>
            </View>

            {/* Village */}
            <View style={styles.infoCol}>
              <Text style={styles.infoColLabel}>गाँव (Village)</Text>
              <View style={styles.infoColValueRow}>
                <Ionicons name="location" size={14} color="#64748B" />
                <Text style={styles.infoColValue}>
                  {farmer.village || 'दर्ज नहीं'}
                </Text>
              </View>
            </View>

            {/* Society */}
            <View style={styles.infoCol}>
              <Text style={styles.infoColLabel}>समिति (Society)</Text>
              <View style={styles.infoColValueRow}>
                <Ionicons name="business" size={14} color="#64748B" />
                <Text style={styles.infoColValue}>
                  {farmer.society || 'दर्ज नहीं'}
                </Text>
              </View>
            </View>
          </View>

          {/* Identity Verification Prompt if not verified */}
          {farmer.identityStatus !== 'verified' && (
            <View style={styles.verifyPromptBanner}>
              <View style={{ flex: 1 }}>
                <Text style={styles.verifyPromptTitle}>अधूरी या अनंतिम पहचान</Text>
                <Text style={styles.verifyPromptDesc}>
                  पिता का नाम तथा किसान कोड या मोबाइल नंबर दर्ज कर किसान की पहचान पक्की करें।
                </Text>
              </View>
              <TouchableOpacity
                style={styles.verifyPromptBtn}
                onPress={openVerifyModal}
                activeOpacity={0.8}
              >
                <Text style={styles.verifyPromptBtnText}>पहचान सुधारें</Text>
              </TouchableOpacity>
            </View>
          )}
        </View>

        {/* 2. Sugarcane & Parchi Statistics Card */}
        <View style={styles.statsCard}>
          <View style={styles.statsCardHeader}>
            <View style={styles.statsCardHeaderTitleRow}>
              <MaterialCommunityIcons name="scale-bathroom" size={20} color="#15803D" />
              <Text style={styles.statsCardTitle}>गन्ना आपूर्ति व पर्ची रिकॉर्ड</Text>
            </View>
            <TouchableOpacity
              onPress={() => setShowTicketsModal(true)}
              style={styles.viewAllTicketsBtn}
            >
              <Text style={styles.viewAllTicketsBtnText}>पर्चियां देखें ({summary.totalParchis})</Text>
              <Ionicons name="chevron-forward" size={14} color="#15803D" />
            </TouchableOpacity>
          </View>

          <View style={styles.statsCardMetrics}>
            <View style={styles.metricItem}>
              <Text style={styles.metricVal}>{summary.totalParchis}</Text>
              <Text style={styles.metricLbl}>संबंधित पर्चियां</Text>
            </View>
            <View style={styles.metricDivider} />
            <View style={styles.metricItem}>
              <Text style={[styles.metricVal, { color: '#15803D' }]}>
                {summary.totalQuantity}
              </Text>
              <Text style={styles.metricLbl}>कुल मात्रा (कुंतल)</Text>
            </View>
            <View style={styles.metricDivider} />
            <View style={styles.metricItem}>
              <Text style={[styles.metricVal, { color: '#B45309' }]}>
                {summary.historicalCaneOwnerRecords}
              </Text>
              <Text style={styles.metricLbl}>गन्ना मालिक रिकॉर्ड</Text>
            </View>
          </View>
        </View>

        {/* 3. Farmer Management Actions Section */}
        <Text style={styles.actionsSectionTitle}>किसान प्रबंधन क्रियाएँ (Actions)</Text>

        <View style={styles.actionsGrid}>
          {/* Action 1: Edit Details */}
          <TouchableOpacity
            style={styles.actionCard}
            onPress={() => setShowEditModal(true)}
            activeOpacity={0.75}
          >
            <View style={[styles.actionIconCircle, { backgroundColor: '#E0F2FE' }]}>
              <Ionicons name="pencil" size={20} color="#0369A1" />
            </View>
            <View style={styles.actionTexts}>
              <Text style={styles.actionTitle}>विवरण संपादित करें</Text>
              <Text style={styles.actionDesc}>नाम, पिता, मोबाइल व गाँव अपडेट करें</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color="#94A3B8" />
          </TouchableOpacity>

          {/* Action 2 & 3: Add / Change Code */}
          <TouchableOpacity
            style={styles.actionCard}
            onPress={openCodeModal}
            activeOpacity={0.75}
          >
            <View style={[styles.actionIconCircle, { backgroundColor: '#DCFCE7' }]}>
              <Ionicons name="pricetag" size={20} color="#15803D" />
            </View>
            <View style={styles.actionTexts}>
              <Text style={styles.actionTitle}>
                {farmer.farmerCode ? 'किसान कोड बदलें' : 'किसान कोड जोड़ें'}
              </Text>
              <Text style={styles.actionDesc}>
                {farmer.farmerCode
                  ? `वर्तमान कोड: #${farmer.farmerCode} (पुष्टि के साथ)`
                  : 'सट्टा / किसान कोड संबद्ध करें'}
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color="#94A3B8" />
          </TouchableOpacity>

          {/* Action 4: View Related Parchis */}
          <TouchableOpacity
            style={styles.actionCard}
            onPress={() => setShowTicketsModal(true)}
            activeOpacity={0.75}
          >
            <View style={[styles.actionIconCircle, { backgroundColor: '#FEF3C7' }]}>
              <Ionicons name="receipt-outline" size={20} color="#D97706" />
            </View>
            <View style={styles.actionTexts}>
              <Text style={styles.actionTitle}>संबंधित पर्चियां देखें</Text>
              <Text style={styles.actionDesc}>
                स्वयं की व गन्ना मालिक के रूप में दर्ज पर्चियां
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color="#94A3B8" />
          </TouchableOpacity>

          {/* Action 5: Correct Identity */}
          <TouchableOpacity
            style={styles.actionCard}
            onPress={openVerifyModal}
            activeOpacity={0.75}
          >
            <View style={[styles.actionIconCircle, { backgroundColor: '#F3E8FF' }]}>
              <Ionicons name="shield-checkmark-outline" size={20} color="#7E22CE" />
            </View>
            <View style={styles.actionTexts}>
              <Text style={styles.actionTitle}>पहचान सत्यापन / सुधार</Text>
              <Text style={styles.actionDesc}>
                अधूरे विवरण पूरे करें व स्थिति सत्यापित बनाएं
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color="#94A3B8" />
          </TouchableOpacity>

          {/* Action 6: Separate Incorrectly Grouped Farmers */}
          <TouchableOpacity
            style={styles.actionCard}
            onPress={openSeparateModal}
            activeOpacity={0.75}
          >
            <View style={[styles.actionIconCircle, { backgroundColor: '#FFEDD5' }]}>
              <Ionicons name="git-branch-outline" size={20} color="#C2410C" />
            </View>
            <View style={styles.actionTexts}>
              <Text style={styles.actionTitle}>गलत समूह अलग करें (Separate)</Text>
              <Text style={styles.actionDesc}>
                एक जैसे नाम की पर्चियां अलग किसान को सौंपें
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color="#94A3B8" />
          </TouchableOpacity>

          {/* Action 7: Merge Duplicate Farmers */}
          <TouchableOpacity
            style={styles.actionCard}
            onPress={openMergeModal}
            activeOpacity={0.75}
          >
            <View style={[styles.actionIconCircle, { backgroundColor: '#FEE2E2' }]}>
              <Ionicons name="git-merge-outline" size={20} color="#B91C1C" />
            </View>
            <View style={styles.actionTexts}>
              <Text style={styles.actionTitle}>डुप्लीकेट किसान का विलय (Merge)</Text>
              <Text style={styles.actionDesc}>
                दो समान किसानों को मिलाकर एक करें
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color="#94A3B8" />
          </TouchableOpacity>
        </View>
      </ScrollView>

      {/* ─── MODAL 1: Edit Farmer Details ─── */}
      <FarmerRegistrationModal
        visible={showEditModal}
        existingFarmerToEdit={farmer}
        onSuccess={async () => {
          setShowEditModal(false);
          await loadFarmerData();
        }}
        onClose={() => setShowEditModal(false)}
      />

      {/* ─── MODAL 2: Add or Change Code Modal ─── */}
      <Modal visible={showCodeModal} transparent animationType="fade" onRequestClose={() => setShowCodeModal(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.dialogCard}>
            <View style={styles.dialogHeader}>
              <View style={[styles.dialogIcon, { backgroundColor: '#DCFCE7' }]}>
                <Ionicons name="pricetag" size={22} color="#15803D" />
              </View>
              <Text style={styles.dialogTitle}>
                {farmer.farmerCode ? 'किसान कोड बदलें' : 'किसान कोड जोड़ें'}
              </Text>
            </View>

            <Text style={styles.dialogDesc}>
              {farmer.farmerCode
                ? `वर्तमान कोड #${farmer.farmerCode} है। नया कोड दर्ज करने के बाद स्पष्ट पुष्टि की आवश्यकता होगी।`
                : 'इस किसान के लिए किसान / सट्टा कोड दर्ज करें। एक कोड कई किसानों के पास हो सकता है।'}
            </Text>

            <View style={styles.dialogInputRow}>
              <TextInput
                style={styles.dialogInputInner}
                placeholder="नया किसान कोड दर्ज करें (उदा. 1205)"
                placeholderTextColor="#94A3B8"
                value={codeInputValue}
                onChangeText={setCodeInputValue}
                keyboardType="numeric"
                autoFocus
              />
              <VoiceMicButton
                variant="compact"
                onResult={t => setCodeInputValue(sanitizeFarmerCode(t))}
              />
            </View>

            <View style={styles.dialogButtonsRow}>
              <TouchableOpacity
                style={styles.dialogCancelBtn}
                onPress={() => setShowCodeModal(false)}
                disabled={isSubmittingCode}
              >
                <Text style={styles.dialogCancelBtnText}>रद्द करें</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.dialogConfirmBtn}
                onPress={handleSaveCode}
                disabled={isSubmittingCode}
              >
                {isSubmittingCode ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.dialogConfirmBtnText}>सहेजें</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* ─── MODAL 3: View Related Parchis Modal ─── */}
      <Modal visible={showTicketsModal} transparent animationType="slide" onRequestClose={() => setShowTicketsModal(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.fullModalContent}>
            <View style={styles.modalHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.modalTitle}>संबंधित पर्चियां ({allRelatedTickets.length})</Text>
                <Text style={styles.modalSubtitle}>किसान: {farmer.name}</Text>
              </View>
              <TouchableOpacity
                onPress={() => setShowTicketsModal(false)}
                style={styles.closeBtn}
              >
                <Ionicons name="close" size={22} color="#475569" />
              </TouchableOpacity>
            </View>

            {allRelatedTickets.length === 0 ? (
              <View style={styles.emptyTickets}>
                <Ionicons name="receipt-outline" size={48} color="#94A3B8" />
                <Text style={styles.emptyTicketsText}>कोई पर्ची दर्ज नहीं है।</Text>
              </View>
            ) : (
              <FlatList
                data={allRelatedTickets}
                keyExtractor={item => `${item.ticket.id}-${item.role}`}
                contentContainerStyle={{ padding: 16, gap: 10 }}
                renderItem={({ item }) => {
                  const t = item.ticket;
                  const { parchiFarmerName, caneOwnerName } = getTicketDisplayParties(t);
                  return (
                    <TouchableOpacity
                      style={styles.ticketCard}
                      onPress={() => {
                        setShowTicketsModal(false);
                        router.push({
                          pathname: '/parchi-detail',
                          params: { id: t.id, seasonId: t.seasonId },
                        } as any);
                      }}
                      activeOpacity={0.75}
                    >
                      <View style={styles.ticketTopRow}>
                        <View style={{ flex: 1, paddingRight: 8 }}>
                          <Text style={styles.ticketNumText} numberOfLines={1}>
                            पर्ची किसान: {parchiFarmerName}
                          </Text>
                          <Text style={styles.ticketOwnerText} numberOfLines={1}>
                            गन्ना मालिक: {caneOwnerName}
                          </Text>
                          <Text style={styles.ticketDateText}>
                            दिनांक: {t.date || 'N/A'}
                            {t.farmer_code ? ` • कोड: #${t.farmer_code}` : ''}
                          </Text>
                        </View>
                        <View
                          style={[
                            styles.rolePill,
                            item.role === 'parchi'
                              ? styles.rolePillSelf
                              : styles.rolePillCaneOwner,
                          ]}
                        >
                          <Text
                            style={[
                              styles.rolePillText,
                              item.role === 'parchi'
                                ? styles.rolePillTextSelf
                                : styles.rolePillTextCaneOwner,
                            ]}
                          >
                            {item.role === 'parchi' ? 'स्वयं की पर्ची' : 'गन्ना मालिक'}
                          </Text>
                        </View>
                      </View>

                      <View style={styles.ticketBottomRow}>
                        <Text style={styles.ticketWeightText}>
                          वजन: <Text style={{ color: '#15803D', fontWeight: '700' }}>{t.quantity} कुंतल</Text>
                        </Text>
                        {Boolean(t.seasonId) && (
                          <Text style={styles.ticketSeasonText}>सत्र: {t.seasonId}</Text>
                        )}
                      </View>
                    </TouchableOpacity>
                  );
                }}
              />
            )}
          </View>
        </View>
      </Modal>

      {/* ─── MODAL 4: Correct Identity & Verify Modal ─── */}
      <Modal visible={showVerifyModal} transparent animationType="slide" onRequestClose={() => setShowVerifyModal(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.dialogCardLarge}>
            <View style={styles.dialogHeader}>
              <View style={[styles.dialogIcon, { backgroundColor: '#F3E8FF' }]}>
                <Ionicons name="shield-checkmark" size={22} color="#7E22CE" />
              </View>
              <Text style={styles.dialogTitle}>पहचान सत्यापन व सुधार</Text>
            </View>

            <Text style={styles.dialogDesc}>
              नियम: किसान को सत्यापित करने के लिए पिता का नाम तथा किसान कोड या मोबाइल नंबर में से कम से कम एक आवश्यक है। यदि कोड पहले से किसी अन्य किसान पर दर्ज है, तो यूनिक मोबाइल नंबर अनिवार्य होगा।
            </Text>

            <ScrollView style={{ maxHeight: 380 }} showsVerticalScrollIndicator={false}>
              {/* Father Name */}
              <Text style={styles.fieldLabel}>पिता का नाम (अनिवार्य) *</Text>
              <View style={[styles.dialogInputRow, verifyErrors.fatherName && styles.inputError]}>
                <TextInput
                  style={styles.dialogInputInner}
                  placeholder="पिता का नाम दर्ज करें"
                  placeholderTextColor="#94A3B8"
                  value={verifyFatherName}
                  onChangeText={v => {
                    setVerifyFatherName(v);
                    setVerifyErrors(p => ({ ...p, fatherName: '' }));
                  }}
                />
                <VoiceMicButton
                  variant="compact"
                  onResult={t => {
                    setVerifyFatherName(sanitizeName(t));
                    setVerifyErrors(p => ({ ...p, fatherName: '' }));
                  }}
                />
              </View>
              {Boolean(verifyErrors.fatherName) && (
                <Text style={styles.errorText}>{verifyErrors.fatherName}</Text>
              )}

              {/* Farmer Code */}
              <Text style={styles.fieldLabel}>
                किसान कोड {!verifyMobile.trim() ? '*' : '(वैकल्पिक)'}
              </Text>
              <View style={[styles.dialogInputRow, verifyErrors.farmerCode && styles.inputError]}>
                <TextInput
                  style={styles.dialogInputInner}
                  placeholder="उदा. 08 या 1205"
                  placeholderTextColor="#94A3B8"
                  value={verifyCode}
                  onChangeText={v => {
                    setVerifyCode(v);
                    setVerifyErrors(p => ({ ...p, farmerCode: '', mobileNumber: '' }));
                  }}
                  keyboardType="numeric"
                />
                <VoiceMicButton
                  variant="compact"
                  onResult={t => {
                    setVerifyCode(sanitizeFarmerCode(t));
                    setVerifyErrors(p => ({ ...p, farmerCode: '', mobileNumber: '' }));
                  }}
                />
              </View>
              {verifyExistingCodeFarmers.length > 0 && (
                <Text style={{ fontSize: 11.5, color: '#B45309', marginTop: 4, fontWeight: '600' }}>
                  कोड #{verifyCode.trim()} पहले से &ldquo;{verifyExistingCodeFarmers[0].name}&rdquo; के नाम दर्ज है — मोबाइल नंबर अनिवार्य है।
                </Text>
              )}
              {Boolean(verifyErrors.farmerCode) && (
                <Text style={styles.errorText}>{verifyErrors.farmerCode}</Text>
              )}

              {/* Mobile */}
              <Text style={styles.fieldLabel}>
                मोबाइल नंबर{' '}
                {verifyExistingCodeFarmers.length > 0
                  ? '(अनिवार्य — कोड पहले से दर्ज है) *'
                  : !verifyCode.trim()
                  ? '(अनिवार्य — कोड नहीं भरा है) *'
                  : '(यूनिक, वैकल्पिक)'}
              </Text>
              <View style={[styles.dialogInputRow, verifyErrors.mobileNumber && styles.inputError]}>
                <TextInput
                  style={styles.dialogInputInner}
                  placeholder="10 अंकों का मोबाइल नंबर दर्ज करें"
                  placeholderTextColor="#94A3B8"
                  value={verifyMobile}
                  onChangeText={v => {
                    setVerifyMobile(v);
                    setVerifyErrors(p => ({ ...p, mobileNumber: '' }));
                  }}
                  keyboardType="phone-pad"
                  maxLength={13}
                />
                <VoiceMicButton
                  variant="compact"
                  onResult={t => {
                    setVerifyMobile(t.replace(/[^0-9+]/g, '').slice(0, 13));
                    setVerifyErrors(p => ({ ...p, mobileNumber: '' }));
                  }}
                />
              </View>
              {Boolean(verifyErrors.mobileNumber) && (
                <Text style={styles.errorText}>{verifyErrors.mobileNumber}</Text>
              )}

              {/* Village */}
              <Text style={styles.fieldLabel}>गाँव (वैकल्पिक)</Text>
              <View style={styles.dialogInputRow}>
                <TextInput
                  style={styles.dialogInputInner}
                  placeholder="गाँव का नाम दर्ज करें"
                  placeholderTextColor="#94A3B8"
                  value={verifyVillage}
                  onChangeText={setVerifyVillage}
                />
                <VoiceMicButton
                  variant="compact"
                  onResult={t => setVerifyVillage(sanitizeName(t))}
                />
              </View>
            </ScrollView>

            <View style={styles.dialogButtonsRow}>
              <TouchableOpacity
                style={styles.dialogCancelBtn}
                onPress={() => setShowVerifyModal(false)}
                disabled={isSubmittingVerify}
              >
                <Text style={styles.dialogCancelBtnText}>रद्द करें</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.dialogConfirmBtn}
                onPress={handleSaveVerify}
                disabled={isSubmittingVerify}
              >
                {isSubmittingVerify ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.dialogConfirmBtnText}>सत्यापित करें</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* ─── MODAL 5: Separate Incorrectly Grouped Farmers ─── */}
      <Modal visible={showSeparateModal} transparent animationType="slide" onRequestClose={() => setShowSeparateModal(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.fullModalContent}>
            <View style={styles.modalHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.modalTitle}>गलत समूह अलग करें</Text>
                <Text style={styles.modalSubtitle}>
                  चुनी गई पर्चियों को अलग नए किसान के नाम स्थानांतरित करें
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => setShowSeparateModal(false)}
                style={styles.closeBtn}
              >
                <Ionicons name="close" size={22} color="#475569" />
              </TouchableOpacity>
            </View>

            <ScrollView style={{ flex: 1, padding: 16 }} showsVerticalScrollIndicator={false}>
              <Text style={styles.separateSectionHeader}>
                1. अलग करने के लिए पर्चियां चुनें ({selectedTicketIdsToSeparate.size} चयनित):
              </Text>

              {allRelatedTickets.map(item => {
                const t = item.ticket;
                const isSelected = selectedTicketIdsToSeparate.has(t.id);
                const { parchiFarmerName, caneOwnerName } = getTicketDisplayParties(t);
                return (
                  <TouchableOpacity
                    key={t.id}
                    style={[
                      styles.selectableTicketRow,
                      isSelected && styles.selectableTicketRowActive,
                    ]}
                    onPress={() => toggleTicketSelectionForSeparate(t.id)}
                    activeOpacity={0.7}
                  >
                    <Ionicons
                      name={isSelected ? 'checkbox' : 'square-outline'}
                      size={22}
                      color={isSelected ? '#15803D' : '#94A3B8'}
                    />
                    <View style={{ flex: 1, marginLeft: 10 }}>
                      <Text style={styles.selectableTicketTitle} numberOfLines={1}>
                        पर्ची: {parchiFarmerName} • {t.quantity} कुंतल
                      </Text>
                      <Text style={styles.selectableTicketSub} numberOfLines={1}>
                        गन्ना मालिक: {caneOwnerName} • दिनांक: {t.date || 'N/A'}
                      </Text>
                    </View>
                  </TouchableOpacity>
                );
              })}

              <Text style={[styles.separateSectionHeader, { marginTop: 20 }]}>
                2. नए किसान का विवरण (Mandatory Details):
              </Text>

              <Text style={styles.fieldLabel}>किसान का नाम *</Text>
              <View style={[styles.dialogInputRow, separateErrors.name && styles.inputError]}>
                <TextInput
                  style={styles.dialogInputInner}
                  placeholder="किसान का नाम"
                  value={separateName}
                  onChangeText={setSeparateName}
                />
                <VoiceMicButton
                  variant="compact"
                  onResult={t => setSeparateName(sanitizeName(t))}
                />
              </View>
              {Boolean(separateErrors.name) && (
                <Text style={styles.errorText}>{separateErrors.name}</Text>
              )}

              <Text style={styles.fieldLabel}>पिता का नाम *</Text>
              <View style={[styles.dialogInputRow, separateErrors.fatherName && styles.inputError]}>
                <TextInput
                  style={styles.dialogInputInner}
                  placeholder="पिता का नाम"
                  value={separateFatherName}
                  onChangeText={setSeparateFatherName}
                />
                <VoiceMicButton
                  variant="compact"
                  onResult={t => setSeparateFatherName(sanitizeName(t))}
                />
              </View>
              {Boolean(separateErrors.fatherName) && (
                <Text style={styles.errorText}>{separateErrors.fatherName}</Text>
              )}

              <Text style={styles.fieldLabel}>
                किसान कोड {!separateMobile.trim() ? '*' : '(वैकल्पिक)'}
              </Text>
              <View style={styles.dialogInputRow}>
                <TextInput
                  style={styles.dialogInputInner}
                  placeholder="किसान कोड"
                  value={separateCode}
                  onChangeText={setSeparateCode}
                  keyboardType="numeric"
                />
                <VoiceMicButton
                  variant="compact"
                  onResult={t => setSeparateCode(sanitizeFarmerCode(t))}
                />
              </View>

              <Text style={styles.fieldLabel}>
                मोबाइल नंबर {!separateCode.trim() ? '* (अनिवार्य — कोड नहीं भरा)' : '(यदि कोड पहले से मौजूद है तो अनिवार्य)'}
              </Text>
              <View style={[styles.dialogInputRow, separateErrors.mobileNumber && styles.inputError]}>
                <TextInput
                  style={styles.dialogInputInner}
                  placeholder="मोबाइल नंबर"
                  value={separateMobile}
                  onChangeText={setSeparateMobile}
                  keyboardType="phone-pad"
                />
                <VoiceMicButton
                  variant="compact"
                  onResult={t => setSeparateMobile(t.replace(/[^0-9+]/g, '').slice(0, 15))}
                />
              </View>
              {Boolean(separateErrors.mobileNumber) && (
                <Text style={styles.errorText}>{separateErrors.mobileNumber}</Text>
              )}

              <Text style={styles.fieldLabel}>गाँव (वैकल्पिक)</Text>
              <View style={styles.dialogInputRow}>
                <TextInput
                  style={styles.dialogInputInner}
                  placeholder="गाँव"
                  value={separateVillage}
                  onChangeText={setSeparateVillage}
                />
                <VoiceMicButton
                  variant="compact"
                  onResult={t => setSeparateVillage(sanitizeName(t))}
                />
              </View>

              <View style={{ height: 20 }} />
            </ScrollView>

            <View style={styles.modalFooter}>
              <TouchableOpacity
                style={styles.separateActionBtn}
                onPress={handleExecuteSeparate}
                disabled={isSubmittingSeparate}
              >
                {isSubmittingSeparate ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.separateActionBtnText}>
                    {selectedTicketIdsToSeparate.size} पर्चियां अलग किसान को सौंपें
                  </Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* ─── MODAL 6: Merge Duplicate Farmers ─── */}
      <Modal visible={showMergeModal} transparent animationType="slide" onRequestClose={() => setShowMergeModal(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.fullModalContent}>
            <View style={styles.modalHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.modalTitle}>डुप्लीकेट किसान का विलय</Text>
                <Text style={styles.modalSubtitle}>
                  मुख्य किसान: {farmer.name} (आईडी: {farmer.id.slice(0, 8)}...)
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => setShowMergeModal(false)}
                style={styles.closeBtn}
              >
                <Ionicons name="close" size={22} color="#475569" />
              </TouchableOpacity>
            </View>

            <View style={{ flex: 1, padding: 16 }}>
              <Text style={styles.separateSectionHeader}>
                1. वह किसान चुनें जिसे मुख्य किसान में मिलाना है:
              </Text>

              {/* Search candidate */}
              <View style={styles.mergeSearchBox}>
                <Ionicons name="search" size={16} color="#64748B" style={{ marginRight: 6 }} />
                <TextInput
                  style={{ flex: 1, fontSize: 13, color: '#0F172A' }}
                  placeholder="नाम, कोड या मोबाइल से खोजें..."
                  placeholderTextColor="#94A3B8"
                  value={mergeSearch}
                  onChangeText={setMergeSearch}
                />
                <VoiceMicButton
                  variant="compact"
                  onResult={t => setMergeSearch(t.trim())}
                />
              </View>

              {/* Candidates list */}
              <ScrollView style={{ maxHeight: 200, marginBottom: 12 }}>
                {filteredMergeCandidates.map(c => {
                  const isSelected = selectedFarmerToMerge?.id === c.id;
                  return (
                    <TouchableOpacity
                      key={c.id}
                      style={[
                        styles.candidateRow,
                        isSelected && styles.candidateRowSelected,
                      ]}
                      onPress={() => handleSelectFarmerToMerge(c)}
                      activeOpacity={0.7}
                    >
                      <Ionicons
                        name={isSelected ? 'radio-button-on' : 'radio-button-off'}
                        size={18}
                        color={isSelected ? '#15803D' : '#94A3B8'}
                      />
                      <View style={{ flex: 1, marginLeft: 8 }}>
                        <Text style={styles.candidateName}>{c.name}</Text>
                        <Text style={styles.candidateDetails}>
                          पिता: {c.fatherName || 'N/A'} • कोड: #{c.farmerCode || 'N/A'} • मो: {c.mobileNumber || 'N/A'}
                        </Text>
                      </View>
                      <IdentityStatusBadge status={c.identityStatus} />
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>

              {/* Conflicts resolution if detected */}
              {Boolean(selectedFarmerToMerge) && (
                <ScrollView style={{ flex: 1 }}>
                  <Text style={styles.separateSectionHeader}>2. टकराव समाधान (Conflict Resolution):</Text>

                  {/* Code Conflict */}
                  {Boolean(mergeConflictCode) && (
                    <View style={styles.conflictBox}>
                      <Text style={styles.conflictTitle}>
                        किसान कोड का टकराव: #{farmer.farmerCode} बनाम #{selectedFarmerToMerge?.farmerCode}
                      </Text>
                      <Text style={styles.conflictDesc}>कृपया तय करें कौन सा कोड रखना है:</Text>
                      <View style={styles.conflictOptions}>
                        <TouchableOpacity
                          style={[
                            styles.conflictOptionBtn,
                            chosenResolvedCode === farmer.farmerCode && styles.conflictOptionBtnActive,
                          ]}
                          onPress={() => setChosenResolvedCode(farmer.farmerCode || '')}
                        >
                          <Text style={styles.conflictOptionText}>#{farmer.farmerCode} (मुख्य)</Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={[
                            styles.conflictOptionBtn,
                            chosenResolvedCode === selectedFarmerToMerge?.farmerCode &&
                              styles.conflictOptionBtnActive,
                          ]}
                          onPress={() => setChosenResolvedCode(selectedFarmerToMerge?.farmerCode || '')}
                        >
                          <Text style={styles.conflictOptionText}>#{selectedFarmerToMerge?.farmerCode}</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  )}

                  {/* Mobile Conflict */}
                  {Boolean(mergeConflictMobile) && (
                    <View style={styles.conflictBox}>
                      <Text style={styles.conflictTitle}>
                        मोबाइल नंबर का टकराव: {farmer.mobileNumber} बनाम {selectedFarmerToMerge?.mobileNumber}
                      </Text>
                      <Text style={styles.conflictDesc}>कृपया तय करें कौन सा मोबाइल रखना है:</Text>
                      <View style={styles.conflictOptions}>
                        <TouchableOpacity
                          style={[
                            styles.conflictOptionBtn,
                            chosenResolvedMobile === farmer.mobileNumber &&
                              styles.conflictOptionBtnActive,
                          ]}
                          onPress={() => setChosenResolvedMobile(farmer.mobileNumber || '')}
                        >
                          <Text style={styles.conflictOptionText}>{farmer.mobileNumber} (मुख्य)</Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={[
                            styles.conflictOptionBtn,
                            chosenResolvedMobile === selectedFarmerToMerge?.mobileNumber &&
                              styles.conflictOptionBtnActive,
                          ]}
                          onPress={() => setChosenResolvedMobile(selectedFarmerToMerge?.mobileNumber || '')}
                        >
                          <Text style={styles.conflictOptionText}>{selectedFarmerToMerge?.mobileNumber}</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  )}
                </ScrollView>
              )}
            </View>

            <View style={styles.modalFooter}>
              <TouchableOpacity
                style={[
                  styles.mergeActionBtn,
                  !selectedFarmerToMerge && styles.btnDisabled,
                ]}
                onPress={handleExecuteMerge}
                disabled={!selectedFarmerToMerge || isSubmittingMerge}
              >
                {isSubmittingMerge ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.mergeActionBtnText}>
                    {selectedFarmerToMerge
                      ? `"${selectedFarmerToMerge.name}" को "${farmer.name}" में मिलाएं`
                      : 'विलय के लिए दूसरा किसान चुनें'}
                  </Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F8FAF6',
  },
  header: {
    backgroundColor: '#1B5E20',
    paddingHorizontal: 16,
    paddingVertical: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  backButton: {
    padding: 6,
    marginRight: 8,
  },
  headerTitleContainer: {
    flex: 1,
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  headerSubtitle: {
    fontSize: 11,
    color: '#A7F3D0',
    marginTop: 1,
  },
  editHeaderBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: Radii.full,
    gap: 4,
  },
  editHeaderBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },

  scrollArea: {
    flex: 1,
    paddingTop: 14,
  },

  // Profile Card
  profileCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: Radii.lg,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 14,
    ...Shadows.sm,
  },
  profileTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  avatarLargeCircle: {
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: '#DCFCE7',
    borderWidth: 2,
    borderColor: '#86EFAC',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 14,
  },
  avatarLargeText: {
    fontSize: 20,
    fontWeight: '800',
    color: '#15803D',
  },
  profileMainInfo: {
    flex: 1,
  },
  profileNameBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  profileNameText: {
    fontSize: 18,
    fontWeight: '800',
    color: '#0F172A',
  },
  profileFatherText: {
    fontSize: 13,
    color: '#64748B',
    marginTop: 4,
  },

  // UUID Box
  uuidBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F1F5F9',
    borderRadius: Radii.md,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginTop: 12,
    gap: 8,
  },
  uuidInfo: {
    flex: 1,
  },
  uuidLabel: {
    fontSize: 10,
    fontWeight: '700',
    color: '#64748B',
    textTransform: 'uppercase',
  },
  uuidValue: {
    fontSize: 12,
    fontFamily: 'monospace',
    color: '#0F172A',
    fontWeight: '600',
    marginTop: 1,
  },
  uuidCopyBtn: {
    padding: 6,
    backgroundColor: '#FFFFFF',
    borderRadius: Radii.sm,
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },

  // Info Grid
  infoGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginTop: 14,
    gap: 10,
  },
  infoCol: {
    width: '48%',
    backgroundColor: '#F8FAFC',
    borderRadius: Radii.md,
    padding: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  infoColLabel: {
    fontSize: 11,
    color: '#64748B',
    fontWeight: '600',
    marginBottom: 4,
  },
  infoColValueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  infoColValue: {
    fontSize: 13,
    color: '#0F172A',
    fontWeight: '600',
    flexShrink: 1,
  },
  callIconBtn: {
    backgroundColor: '#15803D',
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 'auto',
  },

  // Verify Prompt Banner
  verifyPromptBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: Radii.md,
    padding: 12,
    marginTop: 14,
    gap: 10,
  },
  verifyPromptTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#92400E',
  },
  verifyPromptDesc: {
    fontSize: 11,
    color: '#B45309',
    marginTop: 2,
    lineHeight: 15,
  },
  verifyPromptBtn: {
    backgroundColor: '#D97706',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: Radii.sm,
  },
  verifyPromptBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },

  // Stats Card
  statsCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: Radii.lg,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 16,
    ...Shadows.sm,
  },
  statsCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  statsCardHeaderTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  statsCardTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0F172A',
  },
  viewAllTicketsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  viewAllTicketsBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#15803D',
  },
  statsCardMetrics: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F8FAFC',
    borderRadius: Radii.md,
    paddingVertical: 12,
    paddingHorizontal: 8,
  },
  metricItem: {
    flex: 1,
    alignItems: 'center',
  },
  metricVal: {
    fontSize: 18,
    fontWeight: '800',
    color: '#0F172A',
  },
  metricLbl: {
    fontSize: 10,
    color: '#64748B',
    marginTop: 2,
    textAlign: 'center',
  },
  metricDivider: {
    width: 1,
    height: 28,
    backgroundColor: '#E2E8F0',
  },

  // Actions Section
  actionsSectionTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0F172A',
    marginBottom: 10,
  },
  actionsGrid: {
    gap: 10,
  },
  actionCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: Radii.md,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    ...Shadows.sm,
  },
  actionIconCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  actionTexts: {
    flex: 1,
  },
  actionTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F172A',
  },
  actionDesc: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 2,
  },

  // Dialog Modals
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  dialogCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: Radii.xl,
    padding: 20,
    width: '100%',
    maxWidth: 400,
    ...Shadows.md,
  },
  dialogCardLarge: {
    backgroundColor: '#FFFFFF',
    borderRadius: Radii.xl,
    padding: 20,
    width: '100%',
    maxWidth: 420,
    ...Shadows.md,
  },
  fullModalContent: {
    backgroundColor: '#FFFFFF',
    borderRadius: Radii.xl,
    width: '100%',
    maxHeight: '90%',
    flex: 1,
    overflow: 'hidden',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    backgroundColor: '#F8FAF6',
  },
  modalTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#0F172A',
  },
  modalSubtitle: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
  },
  closeBtn: {
    padding: 6,
  },
  modalFooter: {
    padding: 14,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    backgroundColor: '#FFFFFF',
  },
  dialogHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 8,
  },
  dialogIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dialogTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#0F172A',
  },
  dialogDesc: {
    fontSize: 12,
    color: '#64748B',
    lineHeight: 17,
    marginBottom: 14,
  },
  dialogInput: {
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: Radii.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: '#0F172A',
    marginBottom: 10,
  },
  dialogInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: Radii.md,
    paddingLeft: 12,
    paddingRight: 6,
    paddingVertical: 4,
    marginBottom: 10,
    gap: 6,
  },
  dialogInputInner: {
    flex: 1,
    fontSize: 14,
    color: '#0F172A',
    paddingVertical: 6,
  },
  inputError: {
    borderColor: '#DC2626',
    backgroundColor: '#FEF2F2',
  },
  errorText: {
    color: '#DC2626',
    fontSize: 11,
    marginTop: -6,
    marginBottom: 8,
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#334155',
    marginBottom: 4,
  },
  dialogButtonsRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
    marginTop: 10,
  },
  dialogCancelBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: Radii.sm,
    backgroundColor: '#F1F5F9',
  },
  dialogCancelBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#475569',
  },
  dialogConfirmBtn: {
    paddingHorizontal: 18,
    paddingVertical: 8,
    borderRadius: Radii.sm,
    backgroundColor: '#15803D',
    minWidth: 70,
    alignItems: 'center',
  },
  dialogConfirmBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },

  // Tickets List inside Modal
  emptyTickets: {
    padding: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyTicketsText: {
    fontSize: 14,
    color: '#64748B',
    marginTop: 8,
  },
  ticketCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: Radii.md,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  ticketTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  ticketNumText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F172A',
  },
  ticketOwnerText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#B45309',
    marginTop: 2,
  },
  ticketDateText: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 2,
  },
  rolePill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: Radii.full,
  },
  rolePillSelf: {
    backgroundColor: '#DCFCE7',
  },
  rolePillCaneOwner: {
    backgroundColor: '#FEF3C7',
  },
  rolePillText: {
    fontSize: 10,
    fontWeight: '700',
  },
  rolePillTextSelf: {
    color: '#15803D',
  },
  rolePillTextCaneOwner: {
    color: '#B45309',
  },
  ticketBottomRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 8,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  ticketWeightText: {
    fontSize: 12,
    color: '#475569',
  },
  ticketSeasonText: {
    fontSize: 11,
    color: '#94A3B8',
  },

  // Separate Modal
  separateSectionHeader: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 8,
  },
  selectableTicketRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 10,
    borderRadius: Radii.md,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 6,
    backgroundColor: '#FFFFFF',
  },
  selectableTicketRowActive: {
    borderColor: '#15803D',
    backgroundColor: '#F0FDF4',
  },
  selectableTicketTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F172A',
  },
  selectableTicketSub: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 1,
  },
  separateActionBtn: {
    backgroundColor: '#C2410C',
    paddingVertical: 12,
    borderRadius: Radii.md,
    alignItems: 'center',
  },
  separateActionBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },

  // Merge Modal
  mergeSearchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F1F5F9',
    borderRadius: Radii.md,
    paddingHorizontal: 10,
    height: 38,
    marginBottom: 10,
  },
  candidateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 8,
    borderRadius: Radii.md,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 6,
    backgroundColor: '#FFFFFF',
  },
  candidateRowSelected: {
    borderColor: '#15803D',
    backgroundColor: '#F0FDF4',
  },
  candidateName: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F172A',
  },
  candidateDetails: {
    fontSize: 10,
    color: '#64748B',
    marginTop: 1,
  },
  conflictBox: {
    backgroundColor: '#FEF2F2',
    borderRadius: Radii.md,
    padding: 10,
    borderWidth: 1,
    borderColor: '#FECACA',
    marginTop: 10,
  },
  conflictTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#B91C1C',
  },
  conflictDesc: {
    fontSize: 11,
    color: '#7F1D1D',
    marginTop: 2,
    marginBottom: 6,
  },
  conflictOptions: {
    flexDirection: 'row',
    gap: 8,
  },
  conflictOptionBtn: {
    flex: 1,
    paddingVertical: 6,
    paddingHorizontal: 8,
    borderRadius: Radii.sm,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    alignItems: 'center',
  },
  conflictOptionBtnActive: {
    backgroundColor: '#15803D',
    borderColor: '#15803D',
  },
  conflictOptionText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#0F172A',
  },
  mergeActionBtn: {
    backgroundColor: '#B91C1C',
    paddingVertical: 12,
    borderRadius: Radii.md,
    alignItems: 'center',
  },
  mergeActionBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  btnDisabled: {
    backgroundColor: '#94A3B8',
  },

  // Loading & Error States
  centerContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  loadingText: {
    marginTop: 12,
    fontSize: Typography.sm,
    color: '#64748B',
  },
  errorTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#0F172A',
    marginTop: 12,
  },
  errorSubtitle: {
    fontSize: 13,
    color: '#64748B',
    marginTop: 4,
    textAlign: 'center',
  },
  backHomeBtn: {
    marginTop: 16,
    backgroundColor: '#15803D',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: Radii.full,
  },
  backHomeBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
