import React, { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TextInput,
  TouchableOpacity,
  FlatList,
  Modal,
  Alert,
  RefreshControl,
  Share,
  Linking,
  ListRenderItem,
  Platform,
  ActivityIndicator,
  StatusBar,
  KeyboardAvoidingView,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useIsFocused } from '@react-navigation/native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import * as Speech from 'expo-speech';
import { ExpoSpeechRecognitionModule, useSpeechRecognitionEvent } from 'expo-speech-recognition';

import {
  getTicketsBySeason,
  deleteTicket,
  updateTicket,
  formatDateTime,
  checkDuplicate,
  getMillPaymentSettings,
  setMillPaymentSettings,
  clearMillPaymentSettings,
  getCaneRate,
  setCaneRate,
  getFarmerProfile,
} from '../../utils/storage';
import {
  getAllFarmers,
  validateFarmerForParchiSave,
} from '../../utils/farmerStorage';
import {
  formatDateInput,
  isValidDate,
  sanitizeFilterDate,
  compareDDMMYYYY,
  parseDDMMYYYYTimestamp,
  todayFormatted,
  yesterdayFormatted,
  validateFilterDate,
  matchFilterDate,
} from '../../utils/dateHelpers';
import {
  sanitizeComment,
  sanitizeName,
  sanitizeQuantity,
  sanitizeRate,
  sanitizeSearchText,
  sanitizeFarmerCode,
} from '../../utils/inputSanitizers';
import { Ticket, MillPaymentSettings, Farmer } from '../../types';
import SeasonSelector from '../../components/SeasonSelector';
import {
  FarmerNameSuggestionList,
  FarmerRegistrationModal,
} from '../../components/FarmerDirectoryModal';
import {
  VoiceMicButton,
  getVoiceLanguage,
  claimVoiceSession,
  isVoiceSessionOwner,
  releaseVoiceSession,
  stopVoiceSession,
  parseVoiceDate,
  parseVoiceNumber,
} from '../../components/VoiceMicButton';
import { matchesSearchQuery } from '../../utils/transliterate';
import ProfileSidebar from '../../components/ProfileSidebar';
import { useSeason } from '../../context/SeasonContext';
import { useBackup } from '../../context/BackupContext';
import { Colors, Shadows } from '../../constants/theme';

export default function ExploreScreen(): React.ReactElement {
  const insets = useSafeAreaInsets();
  const isFocused = useIsFocused();
  const router = useRouter();
  const routeParams = useLocalSearchParams<{ search?: string }>();
  const { selectedSeason } = useSeason();
  const { enqueueSave, enqueueDelete, syncState, syncNow, settings: backupSettings } = useBackup();

  const [showProfileSidebar, setShowProfileSidebar] = useState(false);
  const [showSyncBanner, setShowSyncBanner] = useState(true);
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [filtered, setFiltered] = useState<Ticket[]>([]);
  const [searchText, setSearchText] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  // ── Filters State ──────────────────────────────────────────────────────────
  const [quickFilter, setQuickFilter] = useState<'all' | 'mera' | 'dusro' | 'paid' | 'pending'>('all');
  const [selectedOwners, setSelectedOwners] = useState<string[]>([]);
  const [filterPaymentStatus, setFilterPaymentStatus] = useState<'all' | 'paid' | 'pending'>('all');
  const [filterDate, setFilterDate] = useState('');
  const [selectedNames, setSelectedNames] = useState<string[]>([]);
  const [uniqueNames, setUniqueNames] = useState<string[]>([]);

  // ── Multi-select Filters State ─────────────────────────────────────────────
  const [showOwnerFilterModal, setShowOwnerFilterModal] = useState(false);
  const [ownerSearchText, setOwnerSearchText] = useState('');
  const [tempSelectedOwners, setTempSelectedOwners] = useState<string[]>([]);

  const [showFarmerFilterModal, setShowFarmerFilterModal] = useState(false);
  const [farmerSearchText, setFarmerSearchText] = useState('');
  const [tempSelectedNames, setTempSelectedNames] = useState<string[]>([]);

  // Distinct cane owners (excluding 'मेरा गन्ना')
  const availableOwners = useMemo(() => {
    const map = new Map<string, number>();
    tickets.forEach(t => {
      const o = (t.caneOwner || '').trim();
      if (o && o !== 'मेरा गन्ना') {
        map.set(o, (map.get(o) || 0) + 1);
      }
    });
    return Array.from(map.entries())
      .map(([owner, count]) => ({ owner, count }))
      .sort((a, b) => b.count - a.count || a.owner.localeCompare(b.owner));
  }, [tickets]);

  // Distinct farmers with ticket count and code
  const availableFarmers = useMemo(() => {
    const map = new Map<string, { name: string; farmer_code: string; fatherName?: string; count: number }>();
    tickets.forEach(t => {
      const name = (t.name || '').trim();
      if (!name) return;
      const existing = map.get(name);
      if (existing) {
        existing.count += 1;
        if (!existing.farmer_code && t.farmer_code) existing.farmer_code = t.farmer_code;
        if (!existing.fatherName && t.fatherName) existing.fatherName = t.fatherName;
      } else {
        map.set(name, {
          name,
          farmer_code: t.farmer_code || '',
          fatherName: t.fatherName || '',
          count: 1,
        });
      }
    });
    return Array.from(map.values()).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [tickets]);

  // ── Modals ─────────────────────────────────────────────────────────────────
  const [showFilterModal, setShowFilterModal] = useState(false);
  const [showDetailModal, setShowDetailModal] = useState(false);
  const [selectedTicketForDetail, setSelectedTicketForDetail] = useState<Ticket | null>(null);
  const [showActionMenu, setShowActionMenu] = useState(false);
  const [selectedTicketForAction, setSelectedTicketForAction] = useState<Ticket | null>(null);

  // ── Edit modal ────────────────────────────────────────────────────────────
  const [editTicket, setEditTicket] = useState<Ticket | null>(null);
  const [isSavingEdit, setIsSavingEdit] = useState<boolean>(false);
  const isSavingEditRef = useRef<boolean>(false);
  const [activeEditMicField, setActiveEditMicField] = useState<'code' | 'quantity' | 'comment' | null>(null);
  const [editValidationErrors, setEditValidationErrors] = useState<{ [key: string]: string }>({});
  const [editForm, setEditForm] = useState({
    farmer_code: '',
    name: '',
    fatherName: '',
    caneOwner: 'मेरा गन्ना',
    date: '',
    quantity: '',
    comment: '',
  });
  const [editOwnerType, setEditOwnerType] = useState<'self' | 'other'>('self');
  const [allDirectoryFarmers, setAllDirectoryFarmers] = useState<Farmer[]>([]);
  const [loggedInUserFarmerId, setLoggedInUserFarmerId] = useState<string | null>(null);
  const [editSelectedParchiFarmer, setEditSelectedParchiFarmer] = useState<Farmer | null>(null);
  const [editSelectedCaneOwnerFarmer, setEditSelectedCaneOwnerFarmer] = useState<Farmer | null>(null);
  const [showEditParchiSuggestions, setShowEditParchiSuggestions] = useState<boolean>(false);
  const [showEditOwnerSuggestions, setShowEditOwnerSuggestions] = useState<boolean>(false);
  const [editRegTarget, setEditRegTarget] = useState<'parchi' | 'caneOwner' | null>(null);
  const [editRegFarmer, setEditRegFarmer] = useState<Farmer | null>(null);
  const [editRegErrors, setEditRegErrors] = useState<{ [key: string]: string } | undefined>(undefined);

  // Refs for immediate clear-on-outside-tap / blur when searching without selecting
  const suppressEditParchiTouchRef = useRef(false);
  const suppressEditOwnerTouchRef = useRef(false);
  const editSelectedParchiRef = useRef<Farmer | null>(null);
  const editSelectedOwnerRef = useRef<Farmer | null>(null);
  const showEditParchiSuggestionsRef = useRef(false);
  const showEditOwnerSuggestionsRef = useRef(false);
  const editFormNameRef = useRef('');
  const editFormOwnerRef = useRef('');

  editSelectedParchiRef.current = editSelectedParchiFarmer;
  editSelectedOwnerRef.current = editSelectedCaneOwnerFarmer;
  showEditParchiSuggestionsRef.current = showEditParchiSuggestions;
  showEditOwnerSuggestionsRef.current = showEditOwnerSuggestions;
  editFormNameRef.current = editForm.name;
  editFormOwnerRef.current = editForm.caneOwner;

  const markEditParchiTouchInside = () => {
    suppressEditParchiTouchRef.current = true;
    setTimeout(() => {
      suppressEditParchiTouchRef.current = false;
    }, 280);
  };

  const markEditOwnerTouchInside = () => {
    suppressEditOwnerTouchRef.current = true;
    setTimeout(() => {
      suppressEditOwnerTouchRef.current = false;
    }, 280);
  };

  const clearUnselectedEditParchiInput = () => {
    if (!editSelectedParchiRef.current && editFormNameRef.current.trim()) {
      setEditForm(p => ({ ...p, name: '' }));
    }
    setShowEditParchiSuggestions(false);
  };

  const clearUnselectedEditOwnerInput = () => {
    if (!editSelectedOwnerRef.current && editFormOwnerRef.current.trim()) {
      setEditForm(p => ({ ...p, caneOwner: '' }));
    }
    setShowEditOwnerSuggestions(false);
  };

  const handleExploreEditTouchStart = () => {
    if (!suppressEditParchiTouchRef.current && showEditParchiSuggestionsRef.current && !editSelectedParchiRef.current) {
      clearUnselectedEditParchiInput();
    }
    if (!suppressEditOwnerTouchRef.current && showEditOwnerSuggestionsRef.current && !editSelectedOwnerRef.current) {
      clearUnselectedEditOwnerInput();
    }
  };

  // ── Rate & Mill Settings ──────────────────────────────────────────────────
  const [pricePerQty, setPricePerQty] = useState<string>('');
  const [rateInput, setRateInput] = useState<string>('');
  const [showRateModal, setShowRateModal] = useState(false);
  const [millSettings, setMillSettings] = useState<MillPaymentSettings | null>(null);
  const millSettingsRef = useRef<MillPaymentSettings | null>(null);
  millSettingsRef.current = millSettings;
  const [showMillDateModal, setShowMillDateModal] = useState(false);
  const [millDateInput, setMillDateInput] = useState('');
  const [millDateError, setMillDateError] = useState('');

  // ── Voice Search & Live Filter Refs (prevent stale closures on refresh/edit/focus) ──
  const [isSearchListening, setIsSearchListening] = useState(false);
  const searchDebounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const ticketsRef = useRef<Ticket[]>(tickets);
  const searchTextRef = useRef<string>(searchText);
  const selectedNamesRef = useRef<string[]>(selectedNames);
  const filterDateRef = useRef<string>(filterDate);
  const selectedOwnersRef = useRef<string[]>(selectedOwners);
  const filterPaymentStatusRef = useRef<'all' | 'paid' | 'pending'>(filterPaymentStatus);

  ticketsRef.current = tickets;
  searchTextRef.current = searchText;
  selectedNamesRef.current = selectedNames;
  filterDateRef.current = filterDate;
  selectedOwnersRef.current = selectedOwners;
  filterPaymentStatusRef.current = filterPaymentStatus;

  useEffect(() => {
    return () => {
      if (searchDebounceTimer.current) {
        clearTimeout(searchDebounceTimer.current);
      }
    };
  }, []);

  // ── Load Data ──────────────────────────────────────────────────────────────
  const loadData = useCallback(async () => {
    try {
      const data = await getTicketsBySeason(selectedSeason);
      ticketsRef.current = data;
      setTickets(data);
      const names = [...new Set(data.map(t => t.name))].sort();
      setUniqueNames(names);

      // Load rate & mill payment
      const r = await getCaneRate(selectedSeason);
      setPricePerQty(r);
      const s = await getMillPaymentSettings(selectedSeason);
      setMillSettings(s);
      millSettingsRef.current = s;

      applyAllFilters(
        data,
        searchTextRef.current,
        selectedNamesRef.current,
        filterDateRef.current,
        selectedOwnersRef.current,
        filterPaymentStatusRef.current,
        s
      );
    } catch (e) {
      console.warn('Error loading tickets:', e);
    }
  }, [selectedSeason]);

  useEffect(() => {
    if (isFocused) {
      loadData();
    }
  }, [isFocused, loadData]);

  // Handle incoming route params (e.g. from Home search)
  useEffect(() => {
    if (routeParams?.search) {
      searchTextRef.current = routeParams.search;
      setSearchText(routeParams.search);
      handleSearchChange(routeParams.search, true);
    }
  }, [routeParams?.search]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await loadData();
    setRefreshing(false);
  }, [loadData]);

  // ── Filter Application ─────────────────────────────────────────────────────
  const applyAllFilters = (
    data: Ticket[],
    search: string,
    names: string[],
    date: string,
    owners: string[],
    paymentStatus: 'all' | 'paid' | 'pending',
    currentMill: MillPaymentSettings | null
  ) => {
    let result = [...data];

    // 1. Owner Filter
    if (owners.length > 0) {
      result = result.filter(t => owners.includes(t.caneOwner));
    }

    // 2. Name Filter
    if (names.length > 0) {
      result = result.filter(t => names.includes(t.name));
    }

    // 3. Search text (name, father, code, comment) — supports Hindi & English cross-script
    if (search.trim()) {
      const q = search.trim();
      result = result.filter(
        t =>
          matchesSearchQuery(t.name, q) ||
          matchesSearchQuery(t.fatherName, q) ||
          matchesSearchQuery(t.farmer_code, q) ||
          matchesSearchQuery(t.caneOwner, q) ||
          matchesSearchQuery(t.comment, q)
      );
    }

    // 4. Date filter
    if (date.trim()) {
      result = result.filter(t => matchFilterDate(t.date, date.trim()));
    }

    // 5. Payment Status Filter
    if (paymentStatus === 'paid') {
      result = result.filter(
        t =>
          Boolean(
            currentMill?.paidUntilDate &&
              compareDDMMYYYY(t.date, currentMill.paidUntilDate) <= 0
          )
      );
    } else if (paymentStatus === 'pending') {
      result = result.filter(
        t =>
          !currentMill?.paidUntilDate ||
          compareDDMMYYYY(t.date, currentMill.paidUntilDate) > 0
      );
    }

    // Sort newest first (using strict DD/MM/YYYY parsing; invalid dates sink safely without NaN)
    result.sort((a, b) => {
      const ta = parseDDMMYYYYTimestamp(a.date);
      const tb = parseDDMMYYYYTimestamp(b.date);
      if (ta !== null && tb !== null) {
        if (tb !== ta) return tb - ta;
        return (b.createdAt || '').localeCompare(a.createdAt || '');
      }
      if (ta === null && tb === null) return 0;
      return ta === null ? 1 : -1;
    });

    setFiltered(result);
  };

  const handleSearchChange = (text: string, immediate = false) => {
    searchTextRef.current = text;
    setSearchText(text);
    if (searchDebounceTimer.current) clearTimeout(searchDebounceTimer.current);

    if (immediate || !text.trim()) {
      applyAllFilters(
        ticketsRef.current,
        text,
        selectedNamesRef.current,
        filterDateRef.current,
        selectedOwnersRef.current,
        filterPaymentStatusRef.current,
        millSettingsRef.current
      );
    } else {
      searchDebounceTimer.current = setTimeout(() => {
        applyAllFilters(
          ticketsRef.current,
          searchTextRef.current,
          selectedNamesRef.current,
          filterDateRef.current,
          selectedOwnersRef.current,
          filterPaymentStatusRef.current,
          millSettingsRef.current
        );
      }, 300);
    }
  };

  // ── Quick Filter Pills ─────────────────────────────────────────────────────
  const handleQuickFilter = (type: 'all' | 'mera' | 'dusro' | 'paid' | 'pending') => {
    Haptics.selectionAsync();

    if (type === 'dusro') {
      const existingOthers = selectedOwners.filter(o => o !== 'मेरा गन्ना');
      setTempSelectedOwners(existingOthers);
      setOwnerSearchText('');
      setShowOwnerFilterModal(true);
      return;
    }

    setQuickFilter(type);
    let owners: string[] = [];
    let payStatus: 'all' | 'paid' | 'pending' = 'all';

    if (type === 'mera') {
      owners = ['मेरा गन्ना'];
    } else if (type === 'paid') {
      payStatus = 'paid';
      owners = selectedOwners;
    } else if (type === 'pending') {
      payStatus = 'pending';
      owners = selectedOwners;
    }

    selectedOwnersRef.current = owners;
    filterPaymentStatusRef.current = payStatus;
    setSelectedOwners(owners);
    setFilterPaymentStatus(payStatus);

    applyAllFilters(
      ticketsRef.current,
      searchTextRef.current,
      selectedNamesRef.current,
      filterDateRef.current,
      owners,
      payStatus,
      millSettingsRef.current
    );
  };

  const clearAllFilters = () => {
    searchTextRef.current = '';
    selectedOwnersRef.current = [];
    filterPaymentStatusRef.current = 'all';
    filterDateRef.current = '';
    selectedNamesRef.current = [];
    setSearchText('');
    setQuickFilter('all');
    setSelectedOwners([]);
    setTempSelectedOwners([]);
    setFilterPaymentStatus('all');
    setFilterDate('');
    setSelectedNames([]);
    setTempSelectedNames([]);
    applyAllFilters(ticketsRef.current, '', [], '', [], 'all', millSettingsRef.current);
    setShowFilterModal(false);
    setShowOwnerFilterModal(false);
    setShowFarmerFilterModal(false);
  };

  const hasActiveFilters = Boolean(
    searchText ||
      quickFilter !== 'all' ||
      selectedOwners.length > 0 ||
      filterPaymentStatus !== 'all' ||
      filterDate ||
      selectedNames.length > 0
  );

  // ── Compact Filter Summary (Derived strictly from currently filtered tickets) ──
  const compactSummary = useMemo(() => {
    const totalParchis = filtered.length;
    let totalQuintals = 0;
    let receivedAmount = 0;
    let pendingAmount = 0;
    const rateVal = parseFloat(pricePerQty) || 0;

    filtered.forEach(t => {
      const qty = Number(t.quantity) || 0;
      totalQuintals += qty;
      const amt = qty * rateVal;
      if (
        millSettings?.paidUntilDate &&
        compareDDMMYYYY(t.date, millSettings.paidUntilDate) <= 0
      ) {
        receivedAmount += amt;
      } else {
        pendingAmount += amt;
      }
    });

    const totalAmount = totalQuintals * rateVal;

    // Determine context-aware title and icon
    let title = 'कुल हिसाब';
    let iconName: keyof typeof Ionicons.glyphMap = 'receipt-outline';

    if (totalParchis === 0) {
      title = 'कोई पर्ची नहीं मिली';
      iconName = 'alert-circle-outline';
    } else if (selectedNames.length === 1) {
      title = selectedNames[0];
      iconName = 'person-outline';
    } else if (selectedNames.length > 1) {
      title = `${selectedNames.length} किसान चुने गए`;
      iconName = 'people-outline';
    } else if (selectedOwners.filter(o => o !== 'मेरा गन्ना').length === 1) {
      title = selectedOwners.filter(o => o !== 'मेरा गन्ना')[0];
      iconName = 'person-outline';
    } else if (selectedOwners.filter(o => o !== 'मेरा गन्ना').length > 1) {
      const cnt = selectedOwners.filter(o => o !== 'मेरा गन्ना').length;
      title = `${cnt} मालिक चुने गए`;
      iconName = 'people-outline';
    } else if (quickFilter === 'mera') {
      title = 'मेरा गन्ना';
      iconName = 'leaf-outline';
    } else if (quickFilter === 'dusro') {
      title = 'दूसरों का गन्ना';
      iconName = 'people-outline';
    } else if (quickFilter === 'paid') {
      title = 'भुगतान हो गया';
      iconName = 'checkmark-circle-outline';
    } else if (quickFilter === 'pending') {
      title = 'भुगतान बाकी';
      iconName = 'time-outline';
    } else if (filterDate) {
      title = `तारीख: ${filterDate}`;
      iconName = 'calendar-outline';
    } else if (searchText.trim()) {
      title = `खोज: "${searchText.trim()}"`;
      iconName = 'search-outline';
    }

    return {
      totalParchis,
      totalQuintals,
      rateVal,
      totalAmount,
      receivedAmount,
      pendingAmount,
      title,
      iconName,
    };
  }, [
    filtered,
    pricePerQty,
    millSettings,
    selectedNames,
    selectedOwners,
    quickFilter,
    filterDate,
    searchText,
  ]);

  // ── Speech Recognition for Search & Edit ───────────────────────────────────
  const voiceSessionId = React.useId();

  useEffect(() => {
    if (!isFocused && isVoiceSessionOwner(voiceSessionId)) {
      stopVoiceSession(voiceSessionId);
      setIsSearchListening(false);
      setActiveEditMicField(null);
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
    setActiveEditMicField(null);
  });
  useSpeechRecognitionEvent('result', event => {
    if (!isFocused || !isVoiceSessionOwner(voiceSessionId)) return;
    const text = event.results[0]?.transcript ?? '';
    if (!text) return;

    if (activeEditMicField) {
      handleEditVoiceResult(activeEditMicField, text);
    } else {
      handleSearchChange(text, true);
    }
  });
  useSpeechRecognitionEvent('error', () => {
    if (!isVoiceSessionOwner(voiceSessionId)) return;
    releaseVoiceSession(voiceSessionId);
    setIsSearchListening(false);
    setActiveEditMicField(null);
  });

  const toggleVoiceSearch = async () => {
    if (isVoiceSessionOwner(voiceSessionId) && isSearchListening) {
      stopVoiceSession(voiceSessionId);
      setIsSearchListening(false);
      return;
    }
    try {
      const { granted } = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      if (!granted) {
        Alert.alert('माइक अनुमति', 'खोजने के लिए माइक की अनुमति दें।');
        return;
      }
      claimVoiceSession(voiceSessionId, () => {
        setIsSearchListening(false);
        setActiveEditMicField(null);
      });
      setActiveEditMicField(null);
      setIsSearchListening(true);
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      ExpoSpeechRecognitionModule.start({ lang: getVoiceLanguage(), interimResults: true });
    } catch (e) {
      console.warn('STT error:', e);
      releaseVoiceSession(voiceSessionId);
      setIsSearchListening(false);
    }
  };

  const startEditVoiceInput = async (field: 'code' | 'quantity' | 'comment') => {
    try {
      if (isVoiceSessionOwner(voiceSessionId) && isSearchListening) {
        stopVoiceSession(voiceSessionId);
        setIsSearchListening(false);
        setActiveEditMicField(null);
        return;
      }
      const { granted } = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      if (!granted) {
        Alert.alert('माइक अनुमति', 'बोलकर दर्ज करने के लिए माइक अनुमति दें।');
        return;
      }
      claimVoiceSession(voiceSessionId, () => {
        setIsSearchListening(false);
        setActiveEditMicField(null);
      });
      setActiveEditMicField(field);
      setIsSearchListening(true);
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      ExpoSpeechRecognitionModule.start({ lang: getVoiceLanguage(), interimResults: false });
    } catch (e) {
      console.warn('Voice input error:', e);
      releaseVoiceSession(voiceSessionId);
      setActiveEditMicField(null);
      setIsSearchListening(false);
    }
  };

  const handleEditVoiceResult = (field: 'code' | 'quantity' | 'comment', transcript: string) => {
    if (field === 'code') {
      const sanitized = sanitizeFarmerCode(transcript);
      handleFarmerCodeChange(sanitized);
    } else if (field === 'quantity') {
      const match = transcript.match(/[\d.]+/);
      if (match) {
        setEditForm(prev => ({ ...prev, quantity: sanitizeQuantity(match[0]) }));
      }
    } else if (field === 'comment') {
      setEditForm(prev => ({ ...prev, comment: sanitizeComment(transcript) }));
    }
    setActiveEditMicField(null);
    setIsSearchListening(false);
  };

  const handleFarmerCodeChange = (code: string) => {
    const sanitized = sanitizeFarmerCode(code);
    setEditForm(prev => {
      const next = { ...prev, farmer_code: sanitized };
      if (sanitized) {
        const found = tickets.find(t => t.farmer_code?.toLowerCase() === sanitized.toLowerCase());
        if (found) {
          next.name = found.name;
          if (found.fatherName) next.fatherName = found.fatherName;
        }
      }
      return next;
    });
  };

  const speakText = (text: string) => {
    try {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      Speech.stop();
      Speech.speak(text, { language: 'hi-IN', pitch: 1.0, rate: 0.95 });
    } catch (e) {
      console.warn('TTS error:', e);
    }
  };

  const getHindiDateChipLabel = (dStr: string) => {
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
        return `${parseInt(parts[0], 10)} ${months[monthIdx]} (मूल)`;
      }
    }
    return `${dStr} (मूल)`;
  };

  // ── Payment Status Helper ──────────────────────────────────────────────────
  const getPaymentStatus = (ticket: Ticket): 'paid' | 'pending' | 'unknown' => {
    if (!millSettings?.paidUntilDate) return 'unknown';
    return compareDDMMYYYY(ticket.date, millSettings.paidUntilDate) <= 0 ? 'paid' : 'pending';
  };

  // ── WhatsApp Share ─────────────────────────────────────────────────────────
  const shareOnWhatsApp = (ticket: Ticket) => {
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

  // ── Delete ─────────────────────────────────────────────────────────────────
  const handleDeleteTicket = (id: string, name: string, ticketSeasonId?: string) => {
    const targetSeason = ticketSeasonId || selectedSeason;
    Alert.alert(
      'पर्ची हटाएं',
      `क्या आप "${name}" की यह पर्ची हटाना चाहते हैं? यह क्रिया पूर्ववत नहीं की जा सकती।`,
      [
        { text: 'रद्द करें', style: 'cancel' },
        {
          text: 'हटाएं',
          style: 'destructive',
          onPress: async () => {
            try {
              await deleteTicket(id, targetSeason);
              enqueueDelete(id, targetSeason || '').catch(() => {});
              await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
              setShowDetailModal(false);
              setShowActionMenu(false);
              loadData();
            } catch {
              Alert.alert('त्रुटि', 'पर्ची हटाने में समस्या।');
            }
          },
        },
      ]
    );
  };

  // ── Edit ───────────────────────────────────────────────────────────────────
  const loadDirectoryFarmers = useCallback(async () => {
    try {
      const list = await getAllFarmers();
      setAllDirectoryFarmers(list);
      return list;
    } catch {
      return [];
    }
  }, []);

  useEffect(() => {
    loadDirectoryFarmers();
    getFarmerProfile()
      .then(p => {
        if (p?.farmerId) setLoggedInUserFarmerId(p.farmerId);
      })
      .catch(() => {});
  }, [loadDirectoryFarmers]);

  const openEditModal = async (ticket: Ticket) => {
    setEditTicket(ticket);
    const isSelf = ticket.caneOwner === 'मेरा गन्ना';
    setEditOwnerType(isSelf ? 'self' : 'other');
    setEditValidationErrors({});
    setActiveEditMicField(null);
    setShowEditParchiSuggestions(false);
    setShowEditOwnerSuggestions(false);
    setEditForm({
      farmer_code: ticket.farmer_code || '',
      name: ticket.name,
      fatherName: ticket.fatherName || '',
      caneOwner: ticket.caneOwner,
      date: ticket.date,
      quantity: String(ticket.quantity),
      comment: ticket.comment || '',
    });
    setShowActionMenu(false);

    const farmersList = allDirectoryFarmers.length > 0 ? allDirectoryFarmers : await loadDirectoryFarmers();
    const pId = ticket.parchiFarmerId || ticket.farmerId;
    setEditSelectedParchiFarmer(pId ? farmersList.find(f => f.id === pId) || null : null);
    setEditSelectedCaneOwnerFarmer(
      ticket.caneOwnerFarmerId ? farmersList.find(f => f.id === ticket.caneOwnerFarmerId) || null : null
    );
  };

  const handleSelectEditParchiFarmer = (f: Farmer) => {
    setEditSelectedParchiFarmer(f);
    setShowEditParchiSuggestions(false);
    setEditForm(prev => ({
      ...prev,
      name: f.name,
      fatherName: f.fatherName || prev.fatherName,
      farmer_code: prev.farmer_code || f.farmerCode || '',
    }));
    setEditValidationErrors(p => ({ ...p, name: '', fatherName: '' }));
  };

  const handleSelectEditCaneOwnerFarmer = (f: Farmer) => {
    setEditSelectedCaneOwnerFarmer(f);
    setShowEditOwnerSuggestions(false);
    setEditForm(prev => ({ ...prev, caneOwner: f.name }));
    setEditValidationErrors(p => ({ ...p, caneOwner: '' }));
  };

  const handleExploreEditRegSuccess = (f: Farmer) => {
    const target = editRegTarget;
    setEditRegTarget(null);
    setEditRegFarmer(null);
    setEditRegErrors(undefined);
    loadDirectoryFarmers();
    if (target === 'parchi') {
      handleSelectEditParchiFarmer(f);
    } else if (target === 'caneOwner') {
      handleSelectEditCaneOwnerFarmer(f);
    }
  };

  const handleSaveEdit = async () => {
    if (!editTicket || isSavingEditRef.current) return;
    const { farmer_code, name, fatherName, caneOwner, date, quantity, comment } = editForm;

    const errors: { [key: string]: string } = {};
    if (!name.trim()) errors.name = 'किसान का नाम आवश्यक है।';
    if (!fatherName.trim()) errors.fatherName = 'पिता का नाम आवश्यक है।';
    if (editOwnerType === 'other' && !caneOwner.trim()) {
      errors.caneOwner = 'गन्ना मालिक का नाम आवश्यक है।';
    }
    if (!date.trim()) {
      errors.date = 'तारीख आवश्यक है।';
    } else if (!isValidDate(date.trim())) {
      errors.date = 'गलत तारीख। DD/MM/YYYY फ़ॉर्मेट में दर्ज करें।';
    }

    const qtyNum = parseFloat(quantity);
    if (!quantity.trim() || isNaN(qtyNum) || qtyNum <= 0) {
      errors.quantity = 'मात्रा 0 से अधिक सही संख्या होनी चाहिए।';
    }

    // 1. Enforce Parchi Farmer selection (never save raw un-selected search text)
    if (!editSelectedParchiFarmer) {
      errors.name =
        errors.name ||
        'कृपया सूची से सही किसान चुनें या "+ नया किसान जोड़ें" दबाएं। केवल खोज नाम सहेजा नहीं जा सकता।';
      setEditValidationErrors(errors);
      setShowEditParchiSuggestions(Boolean(name.trim()));
      Alert.alert(
        'किसान चुनें',
        'कृपया डायरेक्टरी से सही किसान चुनें या नया किसान पंजीकृत करें। केवल खोज के लिए लिखा गया नाम सहेजा नहीं जा सकता।',
        [
          { text: 'ठीक है', style: 'cancel' },
          {
            text: '+ नया किसान जोड़ें',
            onPress: () => {
              setEditRegFarmer(null);
              setEditRegErrors(undefined);
              setEditRegTarget('parchi');
            },
          },
        ]
      );
      return;
    }

    // 2. Validate Parchi Farmer completeness & duplicates
    const parchiCheck = await validateFarmerForParchiSave(editSelectedParchiFarmer.id, {
      name: name.trim(),
      fatherName: fatherName.trim(),
      farmerCode: farmer_code.trim(),
    });
    if (!parchiCheck.valid) {
      if (parchiCheck.fieldErrors.name) errors.name = parchiCheck.fieldErrors.name;
      if (parchiCheck.fieldErrors.fatherName) errors.fatherName = parchiCheck.fieldErrors.fatherName;
      setEditValidationErrors(errors);
      Alert.alert(
        'किसान विवरण अधूरे हैं',
        parchiCheck.message || 'कृपया किसान की सभी अनिवार्य जानकारी भरें।',
        [
          { text: 'रद्द करें', style: 'cancel' },
          {
            text: 'विवरण पूरा करें',
            onPress: () => {
              if (parchiCheck.farmer) {
                setEditRegFarmer(parchiCheck.farmer);
                setEditRegErrors(parchiCheck.fieldErrors);
                setEditRegTarget('parchi');
              }
            },
          },
        ]
      );
      return;
    }

    // 3. Enforce Cane Owner selection & completeness when 'other'
    if (editOwnerType === 'other') {
      if (!editSelectedCaneOwnerFarmer) {
        errors.caneOwner =
          errors.caneOwner ||
          'कृपया सूची से गन्ना मालिक चुनें या "+ नया गन्ना मालिक जोड़ें" दबाएं। केवल खोज नाम सहेजा नहीं जा सकता।';
        setEditValidationErrors(errors);
        setShowEditOwnerSuggestions(Boolean(caneOwner.trim()));
        Alert.alert(
          'गन्ना मालिक चुनें',
          'कृपया सूची से सही गन्ना मालिक चुनें या नया गन्ना मालिक जोड़ें। केवल खोज के लिए लिखा गया नाम सहेजा नहीं जा सकता।',
          [
            { text: 'ठीक है', style: 'cancel' },
            {
              text: '+ नया जोड़ें',
              onPress: () => {
                setEditRegFarmer(null);
                setEditRegErrors(undefined);
                setEditRegTarget('caneOwner');
              },
            },
          ]
        );
        return;
      }

      const coCheck = await validateFarmerForParchiSave(editSelectedCaneOwnerFarmer.id);
      if (!coCheck.valid) {
        errors.caneOwner = coCheck.message || 'गन्ना मालिक का विवरण अधूरा है।';
        setEditValidationErrors(errors);
        Alert.alert(
          'गन्ना मालिक विवरण अधूरे हैं',
          coCheck.message || 'कृपया गन्ना मालिक की सभी अनिवार्य जानकारी भरें।',
          [
            { text: 'रद्द करें', style: 'cancel' },
            {
              text: 'विवरण पूरा करें',
              onPress: () => {
                if (coCheck.farmer) {
                  setEditRegFarmer(coCheck.farmer);
                  setEditRegErrors(coCheck.fieldErrors);
                  setEditRegTarget('caneOwner');
                }
              },
            },
          ]
        );
        return;
      }
    }

    if (Object.keys(errors).length > 0) {
      setEditValidationErrors(errors);
      Alert.alert('त्रुटि', 'कृपया फ़ॉर्म में दी गई त्रुटियाँ सुधारें।');
      return;
    }
    setEditValidationErrors({});

    isSavingEditRef.current = true;
    setIsSavingEdit(true);

    try {
      const targetSeason = editTicket.seasonId || selectedSeason;
      const dup = await checkDuplicate(
        name.trim(),
        date.trim(),
        editTicket.id,
        editSelectedParchiFarmer.id,
        targetSeason
      );
      if (dup) {
        Alert.alert('डुप्लीकेट', `"${name.trim()}" का ${date.trim()} को रिकॉर्ड पहले से मौजूद है।`);
        isSavingEditRef.current = false;
        setIsSavingEdit(false);
        return;
      }

      const parchiFid = editSelectedParchiFarmer.id;
      const caneOwnerFid =
        editOwnerType === 'self' || caneOwner.trim() === 'मेरा गन्ना'
          ? (loggedInUserFarmerId || undefined)
          : editSelectedCaneOwnerFarmer?.id;

      await updateTicket(
        editTicket.id,
        {
          farmer_code: farmer_code.trim(),
          farmerId: parchiFid,
          parchiFarmerId: parchiFid,
          caneOwnerFarmerId: caneOwnerFid,
          name: name.trim(),
          fatherName: fatherName.trim(),
          caneOwner: caneOwner.trim(),
          date: date.trim(),
          quantity: qtyNum,
          comment: comment.trim(),
        },
        targetSeason
      );

      enqueueSave(editTicket.id, targetSeason || '').catch(() => {});
      const updatedItem: Ticket = {
        ...editTicket,
        farmer_code: farmer_code.trim(),
        farmerId: parchiFid,
        parchiFarmerId: parchiFid,
        caneOwnerFarmerId: caneOwnerFid,
        name: name.trim(),
        fatherName: fatherName.trim(),
        caneOwner: caneOwner.trim(),
        date: date.trim(),
        quantity: qtyNum,
        comment: comment.trim(),
      };
      setEditTicket(null);
      if (selectedTicketForDetail?.id === editTicket.id) {
        setSelectedTicketForDetail(updatedItem);
      }
      await loadData();
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (e: any) {
      Alert.alert('त्रुटि', e instanceof Error ? e.message : 'अपडेट नहीं हो सका।');
    } finally {
      isSavingEditRef.current = false;
      setIsSavingEdit(false);
    }
  };

  // ── Mill Date Settings ─────────────────────────────────────────────────────
  const handleSaveMillDate = async () => {
    setMillDateError('');
    if (!millDateInput.trim()) {
      setMillDateError('कृपया तारीख दर्ज करें।');
      return;
    }
    if (!isValidDate(millDateInput)) {
      setMillDateError('गलत तारीख। DD/MM/YYYY फ़ॉर्मेट में दर्ज करें।');
      return;
    }
    try {
      await setMillPaymentSettings(selectedSeason, { paidUntilDate: millDateInput });
      const newSettings = { paidUntilDate: millDateInput };
      setMillSettings(newSettings);
      millSettingsRef.current = newSettings;
      setShowMillDateModal(false);
      loadData();
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch {
      setMillDateError('सेटिंग सेव करने में समस्या।');
    }
  };

  const handleClearMillDate = async () => {
    await clearMillPaymentSettings(selectedSeason);
    setMillSettings(null);
    millSettingsRef.current = null;
    setShowMillDateModal(false);
    loadData();
  };

  const parchiKeyExtractor = useCallback((item: Ticket) => item.id, []);

  // ── Render Item (Matching Stitch E-Parchiyan card design) ─────────────────
  const renderParchiCard: ListRenderItem<Ticket> = ({ item, index }) => {
    const payStatus = getPaymentStatus(item);
    const isMeraGanna = item.caneOwner === 'मेरा गन्ना';

    return (
      <TouchableOpacity
        style={[styles.parchiCard, isMeraGanna ? styles.cardStripeGreen : styles.cardStripeAmber]}
        onPress={() => {
          router.push({
            pathname: '/parchi-detail' as any,
            params: { id: item.id, seasonId: item.seasonId || selectedSeason },
          });
        }}
        activeOpacity={0.92}
      >
        {/* Top Row: #Number + Date + Owner Pill */}
        <View style={styles.cardTopRow}>
          <View style={styles.slipIndexDate}>
            <Text style={[styles.slipIndexText, isMeraGanna ? styles.textGreen : styles.textAmber]}>
              #{index + 1}
            </Text>
            <View style={styles.dateChip}>
              <Ionicons name="calendar-outline" size={13} color="#4B5563" />
              <Text style={styles.dateChipText}>{item.date}</Text>
            </View>
          </View>

          <View
            style={[
              styles.ownerBadgePill,
              isMeraGanna ? styles.ownerBadgeGreen : styles.ownerBadgeAmber,
            ]}
          >
            <Ionicons
              name={isMeraGanna ? 'leaf-outline' : 'people-outline'}
              size={12}
              color={isMeraGanna ? '#15803D' : '#92400E'}
            />
            <Text
              style={[
                styles.ownerBadgePillText,
                isMeraGanna ? styles.ownerTextGreen : styles.ownerTextAmber,
              ]}
            >
              {isMeraGanna ? 'मेरा गन्ना' : 'दूसरों का गन्ना'}
            </Text>
          </View>
        </View>

        {/* Other Cane Owner Highlight Banner (if not Mera Ganna) */}
        {!isMeraGanna && (
          <View style={styles.otherOwnerBanner}>
            <Ionicons name="people" size={14} color="#92400E" />
            <Text style={styles.otherOwnerText}>
              गन्ना मालिक: <Text style={{ fontWeight: '800' }}>{item.caneOwner}</Text> (हिस्सेदार)
            </Text>
          </View>
        )}

        {/* Middle Row: Farmer Name & Code (Left) | Weight (Right) */}
        <View style={styles.cardMiddleRow}>
          <View style={styles.farmerIdentity}>
            <Text style={styles.farmerLabelText}>
              {isMeraGanna ? 'किसान का नाम' : 'सट्टा धारक किसान'}
            </Text>
            <Text style={styles.farmerNameText} numberOfLines={1}>
              {item.name}
            </Text>
            <View style={styles.farmerCodeBadge}>
              <Text style={styles.farmerCodeBadgeText}>कोड: {item.farmer_code}</Text>
            </View>
          </View>

          <View style={styles.weightColumn}>
            <Text style={styles.weightLabelText}>कुल वजन</Text>
            <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 3 }}>
              <Text style={styles.weightNumberText}>
                {parseFloat(String(item.quantity)).toFixed(2)}
              </Text>
              <Text style={styles.weightUnitText}>क्विंटल</Text>
            </View>
          </View>
        </View>

        {/* Payment Status Strip */}
        <View style={styles.paymentStatusStrip}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            {payStatus === 'paid' ? (
              <>
                <Ionicons name="checkmark-circle" size={16} color="#15803D" />
                <Text style={styles.paidStatusText}>भुगतान हो गया</Text>
              </>
            ) : payStatus === 'pending' ? (
              <>
                <Ionicons name="time" size={16} color="#B45309" />
                <Text style={styles.pendingStatusText}>भुगतान बाकी</Text>
              </>
            ) : (
              <>
                <Ionicons name="information-circle-outline" size={15} color="#6B7280" />
                <Text style={styles.unknownStatusText}>भुगतान स्थिति</Text>
              </>
            )}
          </View>

          <Text style={styles.paymentSubtext}>
            {payStatus === 'paid'
              ? 'मिल कटऑफ अनुसार सत्यापित'
              : payStatus === 'pending'
              ? 'स्वचालित मिल कटऑफ अनुसार'
              : 'कटऑफ तारीख सेट करें'}
          </Text>
        </View>

        {/* Comment Preview (if any) */}
        {Boolean(item.comment) && (
          <Text style={styles.commentPreview} numberOfLines={1}>
            📝 {item.comment}
          </Text>
        )}

        {/* Bottom Actions Row: WhatsApp | Edit | More Menu */}
        <View style={styles.cardActionsRow}>
          <TouchableOpacity
            style={styles.actionBtnWhatsApp}
            onPress={() => shareOnWhatsApp(item)}
            activeOpacity={0.8}
          >
            <Ionicons name="logo-whatsapp" size={16} color="#FFFFFF" />
            <Text style={styles.actionBtnWhatsAppText}>WhatsApp पर भेजें</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.actionBtnEdit}
            onPress={() => {
              router.push({
                pathname: '/edit-parchi' as any,
                params: { id: item.id, seasonId: item.seasonId || selectedSeason },
              });
            }}
            activeOpacity={0.8}
          >
            <Ionicons name="create-outline" size={16} color="#111827" />
            <Text style={styles.actionBtnEditText}>एडिट</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.actionBtnMore}
            onPress={() => {
              setSelectedTicketForAction(item);
              setShowActionMenu(true);
            }}
            activeOpacity={0.8}
          >
            <Ionicons name="ellipsis-vertical" size={18} color="#4B5563" />
          </TouchableOpacity>
        </View>
      </TouchableOpacity>
    );
  };

  return (
    <View style={[styles.container, { paddingTop: Math.max(insets.top, 12) }]}>
      <StatusBar barStyle="light-content" backgroundColor="#1B5E20" />

      {/* ── 1. HEADER (Matching Stitch design) ── */}
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <View style={styles.logoBadge}>
            <Ionicons name="car-outline" size={18} color="#15803D" />
          </View>
          <View>
            <Text style={styles.headerSubBrand}>स्मार्ट किसान</Text>
            <Text style={styles.headerTitle}>ई-पर्चियां</Text>
          </View>
        </View>

        <View style={styles.headerRight}>
          <SeasonSelector variant="pill" iconName="calendar-outline" />

          <TouchableOpacity
            style={styles.profileBtn}
            onPress={() => setShowProfileSidebar(true)}
            activeOpacity={0.8}
          >
            <Ionicons name="person" size={17} color="#FFFFFF" />
          </TouchableOpacity>
        </View>
      </View>

      {/* ── BODY CONTENT WRAPPER ── */}
      <View style={styles.bodyWrapper}>
        {/* ── 1.1 SYNC FAILED ALERT BANNER (Matching Stitch design: e parchiyan when no any fissan found.png) ── */}
      {showSyncBanner && (syncState.status === 'failed' || syncState.failedCount > 0) && (
        <View style={styles.syncAlertBanner}>
          <View style={styles.syncAlertIconCircle}>
            <Ionicons name="refresh-circle" size={26} color="#DC2626" />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.syncAlertTitle}>सिंक नहीं हो पाया</Text>
            <Text style={styles.syncAlertSubtitle}>
              नेटवर्क धीमा है। कृपया दोबारा कोशिश करें।
            </Text>
          </View>
          <TouchableOpacity
            style={styles.syncAlertRetryBtn}
            onPress={async () => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              await syncNow();
            }}
            activeOpacity={0.8}
          >
            <Ionicons name="refresh" size={13} color="#FFFFFF" />
            <Text style={styles.syncAlertRetryBtnText}>दोबारा कोशिश करें</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => setShowSyncBanner(false)}
            style={styles.syncAlertCloseBtn}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Ionicons name="close" size={18} color="#991B1B" />
          </TouchableOpacity>
        </View>
      )}

      {/* ── 2. SEARCH & FILTER BAR ── */}
      <View style={styles.searchBarWrapper}>
        <View style={styles.searchInputBox}>
          <Ionicons name="search" size={18} color="#6B7280" />
          <TextInput
            style={styles.searchInput}
            value={searchText}
            onChangeText={t => handleSearchChange(t)}
            placeholder="किसान या पर्ची खोजें..."
            placeholderTextColor="#9CA3AF"
            returnKeyType="search"
          />
          {searchText.length > 0 && (
            <TouchableOpacity onPress={() => handleSearchChange('', true)} style={{ padding: 4 }}>
              <Ionicons name="close-circle" size={16} color="#9CA3AF" />
            </TouchableOpacity>
          )}
          <TouchableOpacity
            style={[styles.searchMicBtn, isSearchListening && styles.searchMicBtnActive]}
            onPress={toggleVoiceSearch}
            activeOpacity={0.7}
          >
            <Ionicons
              name={isSearchListening ? 'mic' : 'mic-outline'}
              size={18}
              color={isSearchListening ? '#DC2626' : '#15803D'}
            />
          </TouchableOpacity>
        </View>

        <TouchableOpacity
          style={[styles.filterBtn, hasActiveFilters && styles.filterBtnActive]}
          onPress={() => setShowFilterModal(true)}
          activeOpacity={0.8}
        >
          <Ionicons
            name="options-outline"
            size={18}
            color={hasActiveFilters ? '#15803D' : '#111827'}
          />
          <Text style={[styles.filterBtnText, hasActiveFilters && styles.filterBtnTextActive]}>
            फ़िल्टर
          </Text>
          {hasActiveFilters && <View style={styles.activeFilterDot} />}
        </TouchableOpacity>
      </View>

      {/* ── 3. HORIZONTAL QUICK FILTER PILLS ── */}
      <View style={styles.pillsScrollContainer}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.pillsRow}>
          {/* All Tickets Pill */}
          <TouchableOpacity
            style={[
              styles.filterPill,
              quickFilter === 'all' &&
                selectedOwners.length === 0 &&
                selectedNames.length === 0 &&
                !filterDate &&
                styles.filterPillActive,
            ]}
            onPress={() => handleQuickFilter('all')}
          >
            <Text
              style={[
                styles.filterPillText,
                quickFilter === 'all' &&
                  selectedOwners.length === 0 &&
                  selectedNames.length === 0 &&
                  !filterDate &&
                  styles.filterPillTextActive,
              ]}
            >
              सभी पर्चियां{' '}
              {quickFilter === 'all' &&
                selectedOwners.length === 0 &&
                selectedNames.length === 0 &&
                !filterDate &&
                '✓'}
            </Text>
          </TouchableOpacity>

          {/* Mera Ganna Pill */}
          <TouchableOpacity
            style={[styles.filterPill, quickFilter === 'mera' && styles.filterPillActive]}
            onPress={() => handleQuickFilter('mera')}
          >
            <Text style={[styles.filterPillText, quickFilter === 'mera' && styles.filterPillTextActive]}>
              🌾 मेरा गन्ना {quickFilter === 'mera' && '✓'}
            </Text>
          </TouchableOpacity>

          {/* Dusro Ka Ganna Multi-Select Pill */}
          <TouchableOpacity
            style={[
              styles.filterPill,
              (quickFilter === 'dusro' || selectedOwners.filter(o => o !== 'मेरा गन्ना').length > 0) &&
                styles.filterPillActive,
            ]}
            onPress={() => handleQuickFilter('dusro')}
          >
            <Text
              style={[
                styles.filterPillText,
                (quickFilter === 'dusro' || selectedOwners.filter(o => o !== 'मेरा गन्ना').length > 0) &&
                  styles.filterPillTextActive,
              ]}
            >
              👥 दूसरों का गन्ना{' '}
              {selectedOwners.filter(o => o !== 'मेरा गन्ना').length > 0
                ? `(${selectedOwners.filter(o => o !== 'मेरा गन्ना').length}) ✓`
                : ''}
            </Text>
          </TouchableOpacity>

          {/* Farmer Multi-Select Pill */}
          <TouchableOpacity
            style={[styles.filterPill, selectedNames.length > 0 && styles.filterPillActive]}
            onPress={() => {
              Haptics.selectionAsync();
              setTempSelectedNames([...selectedNames]);
              setFarmerSearchText('');
              setShowFarmerFilterModal(true);
            }}
          >
            <Text style={[styles.filterPillText, selectedNames.length > 0 && styles.filterPillTextActive]}>
              🧑‍🌾 किसान फ़िल्टर {selectedNames.length > 0 ? `(${selectedNames.length}) ✓` : ''}
            </Text>
          </TouchableOpacity>

          {/* Date Filter Pill */}
          <TouchableOpacity
            style={[styles.filterPill, Boolean(filterDate) && styles.filterPillActive]}
            onPress={() => setShowFilterModal(true)}
          >
            <Text style={[styles.filterPillText, Boolean(filterDate) && styles.filterPillTextActive]}>
              📅 तारीख {filterDate ? `(${filterDate}) ✓` : ''}
            </Text>
          </TouchableOpacity>

          {/* Paid Status Pill */}
          <TouchableOpacity
            style={[styles.filterPill, quickFilter === 'paid' && styles.filterPillActive]}
            onPress={() => handleQuickFilter('paid')}
          >
            <Text style={[styles.filterPillText, quickFilter === 'paid' && styles.filterPillTextActive]}>
              🟢 भुगतान हो गया
            </Text>
          </TouchableOpacity>

          {/* Pending Status Pill */}
          <TouchableOpacity
            style={[styles.filterPill, quickFilter === 'pending' && styles.filterPillActive]}
            onPress={() => handleQuickFilter('pending')}
          >
            <Text style={[styles.filterPillText, quickFilter === 'pending' && styles.filterPillTextActive]}>
              🟠 भुगतान बाकी
            </Text>
          </TouchableOpacity>
        </ScrollView>
      </View>

      {/* ── 4. COMPACT FILTER SUMMARY (Directly connected to currently filtered list) ── */}
      <View style={styles.compactSummaryCard}>
        {/* Top Header Row: Dynamic Context Title + Clear Filters Action */}
        <View style={styles.compactSummaryHeader}>
          <View style={styles.compactSummaryTitleGroup}>
            <View style={styles.compactSummaryIconCircle}>
              <Ionicons name={compactSummary.iconName} size={15} color="#15803D" />
            </View>
            <Text style={styles.compactSummaryTitle} numberOfLines={1}>
              {compactSummary.title}
            </Text>
          </View>

          {hasActiveFilters ? (
            <TouchableOpacity
              style={styles.summaryClearFilterBtn}
              onPress={clearAllFilters}
              activeOpacity={0.7}
              hitSlop={{ top: 6, bottom: 6, left: 8, right: 8 }}
            >
              <Ionicons name="close-circle" size={13} color="#DC2626" />
              <Text style={styles.summaryClearFilterText}>फ़िल्टर हटाएं</Text>
            </TouchableOpacity>
          ) : (
            <View style={styles.summarySeasonBadge}>
              <Ionicons name="shield-checkmark" size={12} color="#15803D" />
              <Text style={styles.summarySeasonBadgeText}>सत्र {selectedSeason}</Text>
            </View>
          )}
        </View>

        {/* Record Info: Count & Total Weight */}
        <Text style={styles.compactSummaryStatsLine}>
          {compactSummary.totalParchis} पर्चियां • {compactSummary.totalQuintals.toFixed(2)} क्विंटल
        </Text>

        {/* Divider */}
        <View style={styles.compactSummaryDivider} />

        {/* Payment Information */}
        {compactSummary.rateVal > 0 ? (
          <View style={styles.compactSummaryFinanceBlock}>
            <View style={styles.summaryTotalRow}>
              <Text style={styles.summaryTotalLabel}>कुल रकम:</Text>
              <Text style={styles.summaryTotalValue}>
                ₹{Math.round(compactSummary.totalAmount).toLocaleString('en-IN')}
              </Text>
              <Text style={styles.summaryRateHint}>
                (@ ₹{compactSummary.rateVal}/क्विं)
              </Text>
            </View>

            <View style={styles.summaryBreakdownRow}>
              <View style={styles.summaryBreakdownItem}>
                <Ionicons name="checkmark-circle" size={14} color="#15803D" />
                <Text style={styles.summaryReceivedText}>
                  मिला ₹{Math.round(compactSummary.receivedAmount).toLocaleString('en-IN')}
                </Text>
              </View>

              <Text style={styles.summaryBreakdownDot}>•</Text>

              <View style={styles.summaryBreakdownItem}>
                <Ionicons name="time" size={14} color="#B45309" />
                <Text style={styles.summaryPendingText}>
                  बाकी ₹{Math.round(compactSummary.pendingAmount).toLocaleString('en-IN')}
                </Text>
              </View>
            </View>
          </View>
        ) : (
          <View style={styles.summaryNoRateRow}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
              <Ionicons name="information-circle-outline" size={15} color="#6B7280" />
              <Text style={styles.summaryNoRateText}>कुल रकम: दर सेट नहीं है</Text>
            </View>
            <TouchableOpacity
              style={styles.summaryAddRateBtn}
              onPress={() => setShowRateModal(true)}
              activeOpacity={0.7}
            >
              <Text style={styles.summaryAddRateBtnText}>+ दर जोड़ें</Text>
            </TouchableOpacity>
          </View>
        )}
      </View>

      {/* ── 5. PARCHI CARDS LIST ── */}
      <FlatList
        data={filtered}
        keyExtractor={parchiKeyExtractor}
        renderItem={renderParchiCard}
        initialNumToRender={12}
        maxToRenderPerBatch={10}
        windowSize={7}
        updateCellsBatchingPeriod={50}
        removeClippedSubviews={Platform.OS === 'android'}
        contentContainerStyle={[
          styles.listContent,
          { paddingBottom: insets.bottom + 90 },
        ]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={['#1B5E20']} />
        }
        ListEmptyComponent={
          tickets.length === 0 ? (
            /* Empty Season State (Matching Stitch design: e parchiyan when no any fissan found.png) */
            <View style={styles.emptyContainer}>
              <View style={styles.emptyCardHeader}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Ionicons name="file-tray-full-outline" size={18} color="#15803D" />
                  <Text style={styles.emptyCardHeaderTitle}>पर्ची रजिस्टर खाली</Text>
                </View>
                <View style={styles.activeSeasonPill}>
                  <Text style={styles.activeSeasonPillText}>सत्र सक्रिय</Text>
                </View>
              </View>

              <View style={styles.emptyGraphicWrapper}>
                <View style={styles.emptyReceiptBox}>
                  <Ionicons name="receipt-outline" size={40} color="#15803D" />
                  <View style={styles.caneTag}>
                    <Text style={styles.caneTagText}>🍃 गन्ना</Text>
                  </View>
                </View>
              </View>

              <Text style={styles.emptyTitle}>अभी कोई पर्ची नहीं है</Text>
              <Text style={styles.emptyDesc}>
                इस सीजन ({selectedSeason}) में अभी तक कोई ई-पर्ची दर्ज नहीं की गई है। वजन कांटा पर्ची सीधे जारी करें।
              </Text>
              <TouchableOpacity
                style={styles.emptyAddBtn}
                onPress={() => router.push('/new-parchi' as any)}
                activeOpacity={0.85}
              >
                <Ionicons name="add-circle-outline" size={20} color="#FFFFFF" />
                <Text style={styles.emptyAddBtnText}>+ नई पर्ची जोड़ें</Text>
              </TouchableOpacity>
            </View>
          ) : (
            /* Search 0 Results State (Matching Stitch design: e parchiyan when no any fissan found.png) */
            <View style={styles.emptyContainer}>
              <View style={styles.searchEmptyIllustrationWrapper}>
                <View style={styles.searchEmptyOuterCircle}>
                  <View style={styles.searchEmptyInnerCircle}>
                    <Ionicons name="person" size={26} color="#15803D" />
                  </View>
                  <View style={styles.searchBadgeWithCross}>
                    <Ionicons name="search" size={11} color="#DC2626" />
                  </View>
                </View>
              </View>

              <View style={styles.searchZeroPill}>
                <Ionicons name="information-circle" size={13} color="#C2410C" />
                <Text style={styles.searchZeroPillText}>खोज परिणाम: 0 किसान</Text>
              </View>

              <Text style={styles.emptyTitle}>कोई किसान नहीं मिला</Text>
              <Text style={styles.emptyDesc}>
                &ldquo;{searchText}&rdquo; के नाम से कोई खाता मौजूद नहीं है। कृपया किसान कोड या नाम दोबारा जांचें।
              </Text>

              <TouchableOpacity
                style={styles.clearFiltersBtn}
                onPress={clearAllFilters}
                activeOpacity={0.8}
              >
                <Ionicons name="people" size={18} color="#14532D" />
                <Text style={styles.clearFiltersBtnText}>👥 सारे किसान देखें</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.secondaryAddBtn}
                onPress={() => router.push('/new-parchi' as any)}
                activeOpacity={0.8}
              >
                <Ionicons name="person-add" size={16} color="#1E40AF" />
                <Text style={styles.secondaryAddBtnText}>👤+ नया किसान पंजीयन जोड़ें</Text>
              </TouchableOpacity>
            </View>
          )
        }
      />

      {/* ── 6. BOTTOM FLOATING CTA BUTTON ("+ नई पर्ची काटें") ── */}
      <TouchableOpacity
        style={styles.floatingCta}
        onPress={() => router.push('/new-parchi' as any)}
        activeOpacity={0.85}
      >
        <Ionicons name="add-circle-outline" size={22} color="#FFFFFF" />
        <Text style={styles.floatingCtaText}>+ नई पर्ची काटें</Text>
      </TouchableOpacity>
      </View>

      {/* ── 7. PARCHI DETAIL FULL-SCREEN (Matching Stitch design) ── */}
      <Modal
        visible={showDetailModal && Boolean(selectedTicketForDetail)}
        animationType="slide"
        onRequestClose={() => setShowDetailModal(false)}
      >
        {selectedTicketForDetail && (
          <View style={[styles.screenModalContainer, { paddingTop: Math.max(insets.top, 14) }]}>
            <StatusBar barStyle="light-content" backgroundColor="#1B5E20" />

            {/* Top Bar */}
            <View style={styles.screenModalHeader}>
              <TouchableOpacity
                onPress={() => setShowDetailModal(false)}
                style={styles.screenModalBackBtn}
                activeOpacity={0.8}
              >
                <Ionicons name="arrow-back" size={24} color="#FFFFFF" />
              </TouchableOpacity>
              <Text style={styles.screenModalTitle}>पर्ची विवरण</Text>
              <View style={styles.screenModalHeaderRight}>
                <TouchableOpacity
                  style={styles.screenModalIconBtn}
                  onPress={() => {
                    const isPaid = getPaymentStatus(selectedTicketForDetail) === 'paid';
                    speakText(
                      `यह पर्ची ${isPaid ? 'पूर्णतः प्रमाणित और भुगतानित है।' : 'पूर्णतः प्रमाणित है। भुगतान बाकी है।'} किसान ${selectedTicketForDetail.name}, कुल तौल ${parseFloat(String(selectedTicketForDetail.quantity)).toFixed(2)} क्विंटल।`
                    );
                  }}
                  activeOpacity={0.8}
                >
                  <Ionicons name="volume-high" size={20} color="#FFFFFF" />
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.screenModalIconBtn}
                  onPress={() => setShowProfileSidebar(true)}
                  activeOpacity={0.8}
                >
                  <Ionicons name="person" size={18} color="#FFFFFF" />
                </TouchableOpacity>
              </View>
            </View>

            <ScrollView
              style={styles.screenModalScroll}
              contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 40 }}
              showsVerticalScrollIndicator={false}
            >
              {/* Speaker Announcement Banner */}
              <View style={styles.announcementBanner}>
                <View style={styles.announcementLeft}>
                  <View style={styles.announcementSpeakerCircle}>
                    <Ionicons name="volume-high" size={18} color="#15803D" />
                  </View>
                  <Text style={styles.announcementText}>
                    {getPaymentStatus(selectedTicketForDetail) === 'paid'
                      ? 'यह पर्ची पूर्णतः प्रमाणित और भुगतानित है।'
                      : 'यह पर्ची पूर्णतः प्रमाणित है। भुगतान बाकी है।'}
                  </Text>
                </View>
                <TouchableOpacity
                  style={styles.announcementListenBtn}
                  onPress={() => {
                    const isPaid = getPaymentStatus(selectedTicketForDetail) === 'paid';
                    speakText(
                      `यह पर्ची ${isPaid ? 'पूर्णतः प्रमाणित और भुगतानित है।' : 'पूर्णतः प्रमाणित है। भुगतान बाकी है।'} किसान ${selectedTicketForDetail.name}, कुल तौल ${parseFloat(String(selectedTicketForDetail.quantity)).toFixed(2)} क्विंटल।`
                    );
                  }}
                  activeOpacity={0.8}
                >
                  <Text style={styles.announcementListenText}>सुनें</Text>
                </TouchableOpacity>
              </View>

              {/* 1. Primary Receipt / Weight Card */}
              <View style={styles.receiptCard}>
                <View style={styles.receiptTopRow}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Ionicons name="hourglass-outline" size={18} color="#15803D" />
                    <Text style={styles.receiptSectionTitle}>कुल तौल (मात्रा)</Text>
                  </View>
                  <View style={styles.receiptSeasonPill}>
                    <Text style={styles.receiptSeasonText}>
                      सीजन {selectedTicketForDetail.seasonId || selectedSeason}
                    </Text>
                  </View>
                </View>

                <View style={styles.receiptWeightRow}>
                  <Text style={styles.receiptWeightNumber}>
                    {parseFloat(String(selectedTicketForDetail.quantity)).toFixed(2)}
                  </Text>
                  <Text style={styles.receiptWeightUnit}>क्विंटल</Text>
                </View>

                <View style={styles.receiptMetaRow}>
                  <View style={styles.receiptSerialBadge}>
                    <Ionicons name="receipt-outline" size={13} color="#15803D" />
                    <Text style={styles.receiptSerialText}>
                      कांटा रसीद #{selectedTicketForDetail.farmer_code || selectedTicketForDetail.id.slice(-4)}
                    </Text>
                  </View>
                </View>
              </View>

              {/* 2. Payment Status Card */}
              <View
                style={[
                  styles.paymentStatusCard,
                  getPaymentStatus(selectedTicketForDetail) === 'paid'
                    ? styles.paymentCardPaid
                    : styles.paymentCardPending,
                ]}
              >
                <View style={styles.paymentHeaderRow}>
                  <View
                    style={[
                      styles.paymentBadgeIcon,
                      {
                        backgroundColor:
                          getPaymentStatus(selectedTicketForDetail) === 'paid'
                            ? '#DCFCE7'
                            : '#FEF3C7',
                      },
                    ]}
                  >
                    <Ionicons
                      name={
                        getPaymentStatus(selectedTicketForDetail) === 'paid'
                          ? 'checkmark-circle'
                          : 'time'
                      }
                      size={20}
                      color={
                        getPaymentStatus(selectedTicketForDetail) === 'paid'
                          ? '#15803D'
                          : '#D97706'
                      }
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <View
                        style={[
                          styles.statusDot,
                          {
                            backgroundColor:
                              getPaymentStatus(selectedTicketForDetail) === 'paid'
                                ? '#22C55E'
                                : '#F59E0B',
                          },
                        ]}
                      />
                      <Text
                        style={[
                          styles.paymentStatusTitle,
                          {
                            color:
                              getPaymentStatus(selectedTicketForDetail) === 'paid'
                                ? '#15803D'
                                : '#B45309',
                          },
                        ]}
                      >
                        {getPaymentStatus(selectedTicketForDetail) === 'paid'
                          ? 'भुगतान हो गया'
                          : 'भुगतान बाकी'}
                      </Text>
                      <View
                        style={[
                          styles.paymentVerifiedPill,
                          {
                            backgroundColor:
                              getPaymentStatus(selectedTicketForDetail) === 'paid'
                                ? '#DCFCE7'
                                : '#FEF3C7',
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.paymentVerifiedText,
                            {
                              color:
                                getPaymentStatus(selectedTicketForDetail) === 'paid'
                                  ? '#15803D'
                                  : '#B45309',
                            },
                          ]}
                        >
                          {getPaymentStatus(selectedTicketForDetail) === 'paid'
                            ? 'सत्यापित UTR'
                            : 'प्रतीक्षारत'}
                        </Text>
                      </View>
                    </View>
                    <Text style={styles.paymentStatusDesc}>
                      {getPaymentStatus(selectedTicketForDetail) === 'paid'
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
                    <Ionicons name="car-outline" size={18} color="#FFFFFF" />
                  </View>
                  <Text style={styles.cardHeaderTitle}>किसान एवं गन्ने का विवरण</Text>
                </View>

                {/* Farmer Name & Code */}
                <View style={styles.farmerDetailBox}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.farmerBoxLabel}>किसान का नाम</Text>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 }}>
                      <Text style={styles.farmerBoxName}>{selectedTicketForDetail.name}</Text>
                      <View style={styles.verifiedTag}>
                        <Ionicons name="checkmark-circle" size={14} color="#15803D" />
                        <Text style={styles.verifiedTagText}>सत्यापित</Text>
                      </View>
                    </View>
                  </View>
                  <View style={styles.detailFarmerCodeBadge}>
                    <Text style={styles.detailFarmerCodeLabel}>किसान कोड</Text>
                    <Text style={styles.detailFarmerCodeValue}>
                      {selectedTicketForDetail.farmer_code || '—'}
                    </Text>
                  </View>
                </View>

                {/* 2-Column: Father name & Cane Owner */}
                <View style={styles.detailGridRow}>
                  <View style={styles.detailGridCol}>
                    <Text style={styles.gridLabel}>पिता का नाम</Text>
                    <Text style={styles.gridValue}>
                      {selectedTicketForDetail.fatherName || '—'}
                    </Text>
                  </View>
                  <View style={styles.detailGridCol}>
                    <Text style={styles.gridLabel}>गन्ने का स्वामित्व</Text>
                    <View
                      style={[
                        styles.ownerBadgePill,
                        selectedTicketForDetail.caneOwner === 'मेरा गन्ना'
                          ? styles.ownerBadgeSelf
                          : styles.ownerBadgeOther,
                      ]}
                    >
                      <Ionicons
                        name={
                          selectedTicketForDetail.caneOwner === 'मेरा गन्ना'
                            ? 'leaf-outline'
                            : 'people-outline'
                        }
                        size={12}
                        color={
                          selectedTicketForDetail.caneOwner === 'मेरा गन्ना'
                            ? '#15803D'
                            : '#D97706'
                        }
                      />
                      <Text
                        style={[
                          styles.ownerBadgeText,
                          {
                            color:
                              selectedTicketForDetail.caneOwner === 'मेरा गन्ना'
                                ? '#15803D'
                                : '#B45309',
                          },
                        ]}
                      >
                        {selectedTicketForDetail.caneOwner}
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
                  <Text style={styles.dateBoxValue}>{selectedTicketForDetail.date}</Text>
                </View>

                {/* Comment Box if present */}
                {Boolean(selectedTicketForDetail.comment) && (
                  <View style={styles.commentBox}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <Ionicons name="document-text-outline" size={16} color="#6B7280" />
                      <Text style={styles.commentBoxLabel}>टिप्पणी</Text>
                    </View>
                    <Text style={styles.commentBoxContent}>
                      {selectedTicketForDetail.comment}
                    </Text>
                  </View>
                )}
              </View>

              {/* 4. Google Drive Sync Status Banner */}
              <View style={styles.backupSyncBanner}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
                  <Ionicons name="cloud-done-outline" size={18} color="#1E40AF" />
                  <Text style={styles.backupSyncText} numberOfLines={1}>
                    Google Drive बैकअप में सुरक्षित • क्लाउड सिंक
                  </Text>
                </View>
                <View style={styles.backupActivePill}>
                  <Text style={styles.backupActiveText}>सिंक सक्रिय</Text>
                </View>
              </View>

              {/* 5. Primary WhatsApp Share Button */}
              <TouchableOpacity
                style={styles.whatsAppReceiptBtn}
                onPress={() => shareOnWhatsApp(selectedTicketForDetail)}
                activeOpacity={0.85}
              >
                <Ionicons name="logo-whatsapp" size={22} color="#FFFFFF" />
                <Text style={styles.whatsAppReceiptBtnText}>WhatsApp पर रसीद भेजें</Text>
              </TouchableOpacity>

              {/* 6. Edit & Delete Action Buttons */}
              <View style={styles.detailBottomActionRow}>
                <TouchableOpacity
                  style={styles.detailEditActionButton}
                  onPress={() => openEditModal(selectedTicketForDetail)}
                  activeOpacity={0.8}
                >
                  <Ionicons name="create-outline" size={18} color="#1E40AF" />
                  <Text style={styles.detailEditActionText}>संपादित करें</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.detailDeleteActionButton}
                  onPress={() =>
                    handleDeleteTicket(
                      selectedTicketForDetail.id,
                      selectedTicketForDetail.name,
                      selectedTicketForDetail.seasonId
                    )
                  }
                  activeOpacity={0.8}
                >
                  <Ionicons name="trash-outline" size={18} color="#DC2626" />
                  <Text style={styles.detailDeleteActionText}>हटाएं</Text>
                </TouchableOpacity>
              </View>
            </ScrollView>
          </View>
        )}
      </Modal>

      {/* ── 8. EDIT PARCHI FULL-SCREEN (Matching Stitch design) ── */}
      <Modal
        visible={Boolean(editTicket)}
        animationType="slide"
        onRequestClose={() => setEditTicket(null)}
      >
        {editTicket && (
          <View style={[styles.screenModalContainer, { paddingTop: Math.max(insets.top, 14) }]}>
            <StatusBar barStyle="light-content" backgroundColor="#1B5E20" />

            {/* Top Bar */}
            <View style={styles.screenModalHeader}>
              <TouchableOpacity
                onPress={() => setEditTicket(null)}
                style={styles.screenModalBackBtn}
                activeOpacity={0.8}
              >
                <Ionicons name="arrow-back" size={24} color="#FFFFFF" />
              </TouchableOpacity>
              <Text style={styles.screenModalTitle}>पर्ची संपादित करें</Text>
              <View style={styles.screenModalHeaderRight}>
                <TouchableOpacity
                  style={styles.screenModalIconBtn}
                  onPress={() => speakText('पर्ची संपादित करें। फ़ील्ड बदलने हेतु बोलें या टैप करें।')}
                  activeOpacity={0.8}
                >
                  <Ionicons name="volume-high" size={20} color="#FFFFFF" />
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.screenModalIconBtn}
                  onPress={() => setShowProfileSidebar(true)}
                  activeOpacity={0.8}
                >
                  <Ionicons name="person" size={18} color="#FFFFFF" />
                </TouchableOpacity>
              </View>
            </View>

            <ScrollView
              style={styles.screenModalScroll}
              contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 40 }}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              onTouchStart={handleExploreEditTouchStart}
            >
              {/* Voice Helper Banner */}
              <View style={styles.voiceAssistantBanner}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
                  <Ionicons name="volume-high" size={18} color="#D97706" />
                  <Text style={styles.voiceAssistantText}>
                    {activeEditMicField
                      ? 'सुन रहे हैं... बोलिए'
                      : 'आवाज चालू • फ़ील्ड बदलने हेतु बोलें या टैप करें'}
                  </Text>
                </View>
                <View style={[styles.liveDot, isSearchListening && { backgroundColor: '#22C55E' }]} />
              </View>

              {/* 1. Farmer Info Card */}
              <View style={styles.editCardContainer}>
                <View style={styles.cardHeaderWithBadge}>
                  <View style={styles.headerIconBadge}>
                    <Ionicons name="id-card-outline" size={18} color="#FFFFFF" />
                  </View>
                  <Text style={styles.cardHeaderTitle}>किसान की जानकारी</Text>
                  <View style={styles.requiredPill}>
                    <Text style={styles.requiredPillText}>अनिवार्य</Text>
                  </View>
                </View>

                {/* Farmer Code - Read Only */}
                <Text style={styles.editInputLabel}>किसान कोड</Text>
                <View style={[styles.editCodeReadOnly]}>
                  <Ionicons name="lock-closed-outline" size={14} color="#6B7280" />
                  <Text style={styles.editCodeReadOnlyText}>{editForm.farmer_code || '—'}</Text>
                  <Text style={styles.editCodeReadOnlyHint}>संपादन योग्य नहीं</Text>
                </View>

                {/* Linked Farmer Summary Sub-card */}
                <View style={styles.linkedFarmerSubCard}>
                  <View style={styles.linkedFarmerTop}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
                      <Ionicons name="person-circle-outline" size={24} color="#15803D" />
                      <Text style={styles.linkedFarmerName}>{editForm.name || 'किसान का नाम'}</Text>
                    </View>
                    <View style={styles.sattaBadge}>
                      <Text style={styles.sattaBadgeText}>
                        सट्टा क्र. #{editForm.farmer_code || '—'}
                      </Text>
                    </View>
                  </View>
                  <Text style={styles.linkedFarmerFather}>
                    पिता का नाम: {editForm.fatherName || '—'}
                  </Text>
                  <Text style={styles.linkedFarmerFootnote}>
                    ⓘ सट्टा कोड बदलने पर किसान विवरण स्वतः अपडेट होगा
                  </Text>
                </View>

                {/* Editable Name & Father Name */}
                <View style={{ flexDirection: 'row', gap: 10, marginTop: 12 }}>
                  <View style={{ flex: 1 }} onTouchStart={markEditParchiTouchInside}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                      <Text style={styles.editInputLabel}>किसान का नाम *</Text>
                      <VoiceMicButton
                        variant="compact"
                        size={14}
                        onPressIn={markEditParchiTouchInside}
                        onResult={t => {
                          const cleaned = sanitizeName(t);
                          setEditValidationErrors(p => ({ ...p, name: '' }));
                          setEditSelectedParchiFarmer(null);
                          setEditForm(p => ({ ...p, name: cleaned }));
                          setShowEditParchiSuggestions(Boolean(cleaned.trim()));
                        }}
                      />
                    </View>
                    <TextInput
                      style={[
                        styles.editGeneralInput,
                        editValidationErrors.name && styles.inputErrorBorder,
                      ]}
                      value={editForm.name}
                      onChangeText={v => {
                        const cleaned = sanitizeName(v);
                        setEditValidationErrors(p => ({ ...p, name: '' }));
                        setEditSelectedParchiFarmer(null);
                        setEditForm(p => ({ ...p, name: cleaned }));
                        setShowEditParchiSuggestions(Boolean(cleaned.trim()));
                      }}
                      onFocus={() => {
                        markEditParchiTouchInside();
                        if (editForm.name.trim() && !editSelectedParchiFarmer) {
                          setShowEditParchiSuggestions(true);
                        }
                      }}
                      onBlur={() => {
                        setTimeout(() => {
                          if (!suppressEditParchiTouchRef.current) {
                            clearUnselectedEditParchiInput();
                          }
                        }, 160);
                      }}
                      placeholder="किसान का नाम"
                      placeholderTextColor="#9CA3AF"
                    />
                    {Boolean(editValidationErrors.name) && (
                      <Text style={styles.errorInlineText}>{editValidationErrors.name}</Text>
                    )}
                  </View>

                  <View style={{ flex: 1 }}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                      <Text style={styles.editInputLabel}>पिता का नाम *</Text>
                      <VoiceMicButton
                        variant="compact"
                        size={14}
                        onResult={t => {
                          setEditValidationErrors(p => ({ ...p, fatherName: '' }));
                          setEditForm(p => ({ ...p, fatherName: sanitizeName(t) }));
                        }}
                      />
                    </View>
                    <TextInput
                      style={[
                        styles.editGeneralInput,
                        editValidationErrors.fatherName && styles.inputErrorBorder,
                      ]}
                      value={editForm.fatherName}
                      onChangeText={v => {
                        setEditValidationErrors(p => ({ ...p, fatherName: '' }));
                        setEditForm(p => ({ ...p, fatherName: sanitizeName(v) }));
                      }}
                      placeholder="पिता का नाम"
                      placeholderTextColor="#9CA3AF"
                    />
                    {Boolean(editValidationErrors.fatherName) && (
                      <Text style={styles.errorInlineText}>{editValidationErrors.fatherName}</Text>
                    )}
                  </View>
                </View>

                <FarmerNameSuggestionList
                  visible={showEditParchiSuggestions}
                  query={editForm.name}
                  farmers={allDirectoryFarmers}
                  onInteractionStart={markEditParchiTouchInside}
                  onSelect={handleSelectEditParchiFarmer}
                  onAddNew={() => {
                    setShowEditParchiSuggestions(false);
                    setEditRegFarmer(null);
                    setEditRegErrors(undefined);
                    setEditRegTarget('parchi');
                  }}
                  onClose={() => clearUnselectedEditParchiInput()}
                  addNewLabel="+ नया किसान जोड़ें"
                />
              </View>

              {/* 2. Cane Owner Card */}
              <View style={styles.editCardContainer}>
                <View style={styles.cardHeaderWithBadge}>
                  <View style={styles.headerIconBadge}>
                    <Ionicons name="car-outline" size={18} color="#FFFFFF" />
                  </View>
                  <Text style={styles.cardHeaderTitle}>गन्ना किसका है?</Text>
                </View>

                <View style={styles.ownerToggleGrid}>
                  <TouchableOpacity
                    style={[
                      styles.ownerToggleCard,
                      editOwnerType === 'self' && styles.ownerToggleCardActive,
                    ]}
                    onPress={() => {
                      setEditOwnerType('self');
                      setEditForm(p => ({ ...p, caneOwner: 'मेरा गन्ना' }));
                    }}
                    activeOpacity={0.8}
                  >
                    <Ionicons
                      name="leaf"
                      size={20}
                      color={editOwnerType === 'self' ? '#15803D' : '#6B7280'}
                    />
                    <Text
                      style={[
                        styles.ownerToggleTitle,
                        editOwnerType === 'self' && styles.ownerToggleTitleActive,
                      ]}
                    >
                      मेरा गन्ना
                    </Text>
                    <Ionicons
                      name={editOwnerType === 'self' ? 'checkmark-circle' : 'ellipse-outline'}
                      size={20}
                      color={editOwnerType === 'self' ? '#15803D' : '#9CA3AF'}
                      style={{ marginTop: 4 }}
                    />
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[
                      styles.ownerToggleCard,
                      editOwnerType === 'other' && styles.ownerToggleCardActive,
                    ]}
                    onPress={() => {
                      setEditOwnerType('other');
                      if (editForm.caneOwner === 'मेरा गन्ना') {
                        setEditForm(p => ({ ...p, caneOwner: '' }));
                      }
                    }}
                    activeOpacity={0.8}
                  >
                    <Ionicons
                      name="people"
                      size={20}
                      color={editOwnerType === 'other' ? '#15803D' : '#6B7280'}
                    />
                    <Text
                      style={[
                        styles.ownerToggleTitle,
                        editOwnerType === 'other' && styles.ownerToggleTitleActive,
                      ]}
                    >
                      किसी अन्य का
                    </Text>
                    <Ionicons
                      name={editOwnerType === 'other' ? 'checkmark-circle' : 'ellipse-outline'}
                      size={20}
                      color={editOwnerType === 'other' ? '#15803D' : '#9CA3AF'}
                      style={{ marginTop: 4 }}
                    />
                  </TouchableOpacity>
                </View>

                {editOwnerType === 'other' && (
                  <View style={{ marginTop: 12 }} onTouchStart={markEditOwnerTouchInside}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                      <Text style={styles.editInputLabel}>मालिक का नाम दर्ज करें *</Text>
                      <VoiceMicButton
                        variant="compact"
                        size={14}
                        onPressIn={markEditOwnerTouchInside}
                        onResult={t => {
                          const cleaned = sanitizeName(t);
                          setEditValidationErrors(p => ({ ...p, caneOwner: '' }));
                          setEditSelectedCaneOwnerFarmer(null);
                          setEditForm(p => ({ ...p, caneOwner: cleaned }));
                          setShowEditOwnerSuggestions(Boolean(cleaned.trim()));
                        }}
                      />
                    </View>
                    <TextInput
                      style={[
                        styles.editGeneralInput,
                        editValidationErrors.caneOwner && styles.inputErrorBorder,
                      ]}
                      value={editForm.caneOwner}
                      onChangeText={v => {
                        const cleaned = sanitizeName(v);
                        setEditValidationErrors(p => ({ ...p, caneOwner: '' }));
                        setEditSelectedCaneOwnerFarmer(null);
                        setEditForm(p => ({ ...p, caneOwner: cleaned }));
                        setShowEditOwnerSuggestions(Boolean(cleaned.trim()));
                      }}
                      onFocus={() => {
                        markEditOwnerTouchInside();
                        if (editForm.caneOwner.trim() && !editSelectedCaneOwnerFarmer) {
                          setShowEditOwnerSuggestions(true);
                        }
                      }}
                      onBlur={() => {
                        setTimeout(() => {
                          if (!suppressEditOwnerTouchRef.current) {
                            clearUnselectedEditOwnerInput();
                          }
                        }, 160);
                      }}
                      placeholder="उदा. राम सिंह"
                      placeholderTextColor="#9CA3AF"
                    />
                    {Boolean(editValidationErrors.caneOwner) && (
                      <Text style={styles.errorInlineText}>{editValidationErrors.caneOwner}</Text>
                    )}

                    <FarmerNameSuggestionList
                      visible={showEditOwnerSuggestions}
                      query={editForm.caneOwner}
                      farmers={allDirectoryFarmers}
                      onInteractionStart={markEditOwnerTouchInside}
                      onSelect={handleSelectEditCaneOwnerFarmer}
                      onAddNew={() => {
                        setShowEditOwnerSuggestions(false);
                        setEditRegFarmer(null);
                        setEditRegErrors(undefined);
                        setEditRegTarget('caneOwner');
                      }}
                      onClose={() => clearUnselectedEditOwnerInput()}
                      addNewLabel="+ नया गन्ना मालिक जोड़ें"
                    />
                  </View>
                )}
              </View>

              {/* 3. Date Card */}
              <View style={styles.editCardContainer}>
                <View style={styles.cardHeaderWithBadge}>
                  <View style={styles.headerIconBadge}>
                    <Ionicons name="calendar-outline" size={18} color="#FFFFFF" />
                  </View>
                  <Text style={styles.cardHeaderTitle}>पर्ची की तारीख</Text>
                </View>

                <Text style={styles.editInputLabel}>तारीख (DD/MM/YYYY)</Text>
                <View style={styles.editDateInputRow}>
                  <TextInput
                    style={[
                      styles.editGeneralInput,
                      { flex: 1 },
                      editValidationErrors.date && styles.inputErrorBorder,
                    ]}
                    value={editForm.date}
                    onChangeText={v => {
                      setEditValidationErrors(p => ({ ...p, date: '' }));
                      setEditForm(p => ({ ...p, date: formatDateInput(v) }));
                    }}
                    placeholder="DD/MM/YYYY"
                    placeholderTextColor="#9CA3AF"
                    keyboardType="numeric"
                    maxLength={10}
                  />
                  <VoiceMicButton
                    variant="compact"
                    style={{ marginLeft: 8 }}
                    onResult={t => {
                      const parsed = parseVoiceDate(t);
                      if (parsed) {
                        setEditValidationErrors(p => ({ ...p, date: '' }));
                        setEditForm(p => ({ ...p, date: parsed }));
                      }
                    }}
                  />
                  <Ionicons name="calendar" size={20} color="#6B7280" style={{ marginLeft: 8 }} />
                </View>
                {Boolean(editValidationErrors.date) && (
                  <Text style={styles.errorInlineText}>{editValidationErrors.date}</Text>
                )}

                {/* Quick Date Chips */}
                <View style={styles.quickDateChipsRow}>
                  <TouchableOpacity
                    style={[
                      styles.quickDateChip,
                      editForm.date === todayFormatted() && styles.quickDateChipActive,
                    ]}
                    onPress={() => {
                      setEditValidationErrors(p => ({ ...p, date: '' }));
                      setEditForm(p => ({ ...p, date: todayFormatted() }));
                    }}
                    activeOpacity={0.8}
                  >
                    <Text
                      style={[
                        styles.quickDateChipText,
                        editForm.date === todayFormatted() && styles.quickDateChipTextActive,
                      ]}
                    >
                      आज
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[
                      styles.quickDateChip,
                      editForm.date === yesterdayFormatted() && styles.quickDateChipActive,
                    ]}
                    onPress={() => {
                      setEditValidationErrors(p => ({ ...p, date: '' }));
                      setEditForm(p => ({ ...p, date: yesterdayFormatted() }));
                    }}
                    activeOpacity={0.8}
                  >
                    <Text
                      style={[
                        styles.quickDateChipText,
                        editForm.date === yesterdayFormatted() && styles.quickDateChipTextActive,
                      ]}
                    >
                      कल
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[
                      styles.quickDateChip,
                      editForm.date === editTicket.date && styles.quickDateChipActive,
                    ]}
                    onPress={() => {
                      setEditValidationErrors(p => ({ ...p, date: '' }));
                      setEditForm(p => ({ ...p, date: editTicket.date }));
                    }}
                    activeOpacity={0.8}
                  >
                    <Text
                      style={[
                        styles.quickDateChipText,
                        editForm.date === editTicket.date && styles.quickDateChipTextActive,
                      ]}
                    >
                      {getHindiDateChipLabel(editTicket.date)}{' '}
                      {editForm.date === editTicket.date ? '✓' : ''}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>

              {/* 4. Weight Card */}
              <View style={styles.editCardContainer}>
                <View style={styles.cardHeaderWithBadge}>
                  <View style={styles.headerIconBadge}>
                    <Ionicons name="hourglass-outline" size={18} color="#FFFFFF" />
                  </View>
                  <Text style={styles.cardHeaderTitle}>तौल / मात्रा</Text>
                  <View style={styles.pureWeightBadge}>
                    <Ionicons name="checkmark" size={12} color="#15803D" />
                    <Text style={styles.pureWeightText}>शुद्ध वजन</Text>
                  </View>
                </View>

                <View style={styles.weightInputBox}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.weightInputSublabel}>मात्रा दर्ज करें</Text>
                    <View style={{ flexDirection: 'row', alignItems: 'baseline', marginTop: 4 }}>
                      <TextInput
                        style={styles.weightNumberInput}
                        value={editForm.quantity}
                        onChangeText={v => {
                          setEditValidationErrors(p => ({ ...p, quantity: '' }));
                          setEditForm(p => ({ ...p, quantity: sanitizeQuantity(v) }));
                        }}
                        keyboardType="decimal-pad"
                        placeholder="00.00"
                        placeholderTextColor="#9CA3AF"
                      />
                      <Text style={styles.weightUnitSuffix}>क्विंटल</Text>
                    </View>
                  </View>
                  <TouchableOpacity
                    style={[
                      styles.weightMicCircle,
                      activeEditMicField === 'quantity' && styles.weightMicCircleActive,
                    ]}
                    onPress={() => startEditVoiceInput('quantity')}
                    activeOpacity={0.8}
                  >
                    <Ionicons name="mic" size={24} color="#FFFFFF" />
                  </TouchableOpacity>
                </View>
                {Boolean(editValidationErrors.quantity) && (
                  <Text style={styles.errorInlineText}>{editValidationErrors.quantity}</Text>
                )}
                <Text style={styles.weightFootnote}>
                  ⓘ कांटा पर्ची अनुसार भरें • 1 क्विंटल = 100 कि.ग्रा.
                </Text>
              </View>

              {/* 5. Comment Card */}
              <View style={styles.editCardContainer}>
                <View style={styles.cardHeaderWithBadge}>
                  <View style={styles.headerIconBadge}>
                    <Ionicons name="document-text-outline" size={18} color="#FFFFFF" />
                  </View>
                  <Text style={styles.cardHeaderTitle}>टिप्पणी (वैकल्पिक)</Text>
                  <TouchableOpacity
                    style={[
                      styles.commentMicCircle,
                      activeEditMicField === 'comment' && styles.commentMicCircleActive,
                    ]}
                    onPress={() => startEditVoiceInput('comment')}
                    activeOpacity={0.8}
                  >
                    <Ionicons
                      name="mic"
                      size={18}
                      color={activeEditMicField === 'comment' ? '#FFFFFF' : '#15803D'}
                    />
                  </TouchableOpacity>
                </View>

                <TextInput
                  style={styles.commentTextArea}
                  value={editForm.comment}
                  onChangeText={v => setEditForm(p => ({ ...p, comment: sanitizeComment(v) }))}
                  placeholder="उदा. समय पर तौल संपन्न हुई। वाहन नंबर आदि।"
                  placeholderTextColor="#9CA3AF"
                  multiline
                  numberOfLines={3}
                />
              </View>

              {/* 6. Audit / Last Modified strip */}
              <View style={styles.auditStrip}>
                <Ionicons name="time-outline" size={18} color="#6B7280" />
                <View style={{ flex: 1 }}>
                  <Text style={styles.auditStripTitle}>
                    अंतिम बदलाव: {formatDateTime(editTicket.createdAt || editTicket.date)}
                  </Text>
                  <Text style={styles.auditStripSub}>
                    सीजन: {editTicket.seasonId || selectedSeason} • पर्ची क्र.: #{editTicket.id.slice(-6)}
                  </Text>
                </View>
              </View>

              {/* 7. Save CTA Button */}
              <TouchableOpacity
                style={[styles.saveEditCtaBtn, isSavingEdit && { opacity: 0.7 }]}
                onPress={handleSaveEdit}
                disabled={isSavingEdit}
                activeOpacity={0.85}
              >
                {isSavingEdit ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <>
                    <Ionicons name="checkmark-circle" size={20} color="#FFFFFF" />
                    <Text style={styles.saveEditCtaText}>✓ बदलाव सेव करें</Text>
                  </>
                )}
              </TouchableOpacity>

              {/* 8. Cancel CTA Button */}
              <TouchableOpacity
                style={styles.cancelEditBtn}
                onPress={() => setEditTicket(null)}
                activeOpacity={0.7}
              >
                <Text style={styles.cancelEditBtnText}>रद्द करें और वापस जाएं</Text>
              </TouchableOpacity>
            </ScrollView>
          </View>
        )}

        {/* Nested Farmer Registration / Completion Modal inside Edit Parchi */}
        <FarmerRegistrationModal
          visible={editRegTarget !== null}
          prefillCode={editRegTarget === 'parchi' ? editForm.farmer_code.trim() || undefined : undefined}
          prefillName={
            editRegTarget === 'parchi'
              ? editForm.name.trim() || undefined
              : editRegTarget === 'caneOwner'
              ? editForm.caneOwner.trim() || undefined
              : undefined
          }
          prefillFatherName={editRegTarget === 'parchi' ? editForm.fatherName.trim() || undefined : undefined}
          existingFarmerToEdit={editRegFarmer}
          initialErrors={editRegErrors}
          isCaneOwnerMode={editRegTarget === 'caneOwner'}
          onSuccess={handleExploreEditRegSuccess}
          onClose={() => {
            setEditRegTarget(null);
            setEditRegFarmer(null);
            setEditRegErrors(undefined);
          }}
        />
      </Modal>

      {/* ── 9. ACTION SHEET MENU MODAL (When tapping ⋮) ── */}
      <Modal visible={showActionMenu} transparent animationType="fade">
        <TouchableOpacity
          style={styles.actionMenuBackdrop}
          activeOpacity={1}
          onPress={() => setShowActionMenu(false)}
        >
          <View style={styles.actionMenuCard}>
            <Text style={styles.actionMenuTitle}>पर्ची विकल्प</Text>

            <TouchableOpacity
              style={styles.actionMenuItem}
              onPress={() => {
                setShowActionMenu(false);
                if (selectedTicketForAction) {
                  router.push({
                    pathname: '/parchi-detail' as any,
                    params: {
                      id: selectedTicketForAction.id,
                      seasonId: selectedTicketForAction.seasonId || selectedSeason,
                    },
                  });
                }
              }}
            >
              <Ionicons name="eye-outline" size={18} color="#1E40AF" />
              <Text style={styles.actionMenuText}>पर्ची विवरण देखें</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.actionMenuItem}
              onPress={() => {
                setShowActionMenu(false);
                if (selectedTicketForAction) {
                  router.push({
                    pathname: '/edit-parchi' as any,
                    params: {
                      id: selectedTicketForAction.id,
                      seasonId: selectedTicketForAction.seasonId || selectedSeason,
                    },
                  });
                }
              }}
            >
              <Ionicons name="create-outline" size={18} color="#111827" />
              <Text style={styles.actionMenuText}>एडिट करें</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.actionMenuItem}
              onPress={() => {
                setShowActionMenu(false);
                if (selectedTicketForAction) {
                  shareOnWhatsApp(selectedTicketForAction);
                }
              }}
            >
              <Ionicons name="logo-whatsapp" size={18} color="#15803D" />
              <Text style={styles.actionMenuText}>WhatsApp पर रसीद भेजें</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.actionMenuItem, { borderBottomWidth: 0 }]}
              onPress={() => {
                if (selectedTicketForAction) {
                  handleDeleteTicket(
                    selectedTicketForAction.id,
                    selectedTicketForAction.name,
                    selectedTicketForAction.seasonId
                  );
                }
              }}
            >
              <Ionicons name="trash-outline" size={18} color="#DC2626" />
              <Text style={[styles.actionMenuText, { color: '#DC2626' }]}>पर्ची हटाएं</Text>
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      </Modal>

      {/* ── 10. UNIFIED FILTER MODAL ── */}
      <Modal visible={showFilterModal} transparent animationType="slide" onRequestClose={() => setShowFilterModal(false)}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.modalOverlay}
        >
          <View style={[styles.detailCard, { maxHeight: '88%' }]}>
            <View style={styles.detailHeader}>
              <TouchableOpacity onPress={() => setShowFilterModal(false)} style={{ padding: 4 }}>
                <Ionicons name="close" size={24} color="#111827" />
              </TouchableOpacity>
              <Text style={styles.detailTitle}>फ़िल्टर और सेटिंग्स</Text>
              <TouchableOpacity onPress={clearAllFilters} style={{ padding: 4 }}>
                <Text style={{ fontSize: 13, color: '#DC2626', fontWeight: '700' }}>सब हटाएं</Text>
              </TouchableOpacity>
            </View>

            <ScrollView
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{ paddingBottom: 28 }}
            >
              {/* Payment Cutoff Date Setting */}
              <View style={styles.filterSection}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={styles.filterSectionTitle}>मिल भुगतान कटऑफ तारीख</Text>
                  <TouchableOpacity
                    onPress={() => {
                      setShowFilterModal(false);
                      router.push('/rate-payment-settings' as any);
                    }}
                  >
                    <Text style={{ fontSize: 13, color: '#15803D', fontWeight: '800' }}>
                      {millSettings?.paidUntilDate ? 'बदलें' : '+ सेट करें'}
                    </Text>
                  </TouchableOpacity>
                </View>
                <Text style={styles.filterSectionDesc}>
                  {millSettings?.paidUntilDate
                    ? `तारीख ${millSettings.paidUntilDate} तक की सभी पर्चियां चुकता (Paid) मानी जाएंगी।`
                    : 'मिल से भुगतान प्राप्त होने की अंतिम तारीख सेट करें।'}
                </Text>
              </View>

              {/* Cane Rate Setting */}
              <View style={styles.filterSection}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={styles.filterSectionTitle}>गन्ना दर (प्रति क्विंटल)</Text>
                  <TouchableOpacity
                    onPress={() => {
                      setShowFilterModal(false);
                      router.push('/rate-payment-settings' as any);
                    }}
                  >
                    <Text style={{ fontSize: 13, color: '#15803D', fontWeight: '800' }}>
                      {pricePerQty ? `₹${pricePerQty} बदलें` : '+ दर जोड़ें'}
                    </Text>
                  </TouchableOpacity>
                </View>
                <Text style={styles.filterSectionDesc}>
                  {pricePerQty
                    ? `वर्तमान सीजन की दर: ₹${pricePerQty} प्रति क्विंटल`
                    : 'राशि की गणना के लिए सीजन दर सेट करें।'}
                </Text>
              </View>

              {/* Date Filter with Keyboard Safety, Free-form Input & Quick Chips */}
              <View style={styles.filterSection}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <Text style={styles.filterSectionTitle}>तारीख से फ़िल्टर करें</Text>
                  {filterDate.length > 0 && (
                    <TouchableOpacity
                      onPress={() => {
                        filterDateRef.current = '';
                        setFilterDate('');
                        applyAllFilters(
                          ticketsRef.current,
                          searchTextRef.current,
                          selectedNamesRef.current,
                          '',
                          selectedOwnersRef.current,
                          filterPaymentStatusRef.current,
                          millSettingsRef.current
                        );
                      }}
                    >
                      <Text style={{ fontSize: 13, color: '#DC2626', fontWeight: '700' }}>तारीख हटाएं</Text>
                    </TouchableOpacity>
                  )}
                </View>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <TextInput
                    style={[
                      styles.editInputBox,
                      { flex: 1, color: '#111827', backgroundColor: '#FFFFFF', fontSize: 15 },
                      Boolean(filterDate && !validateFilterDate(filterDate).isValid) && {
                        borderColor: '#DC2626',
                        borderWidth: 1.5,
                      },
                    ]}
                    value={filterDate}
                    onChangeText={t => {
                      // Do NOT auto-insert slashes; accept digits and manual slash
                      const clean = t.replace(/[^\d/]/g, '').slice(0, 10);
                      filterDateRef.current = clean;
                      setFilterDate(clean);
                      const val = validateFilterDate(clean);
                      if (val.isValid) {
                        applyAllFilters(
                          ticketsRef.current,
                          searchTextRef.current,
                          selectedNamesRef.current,
                          clean,
                          selectedOwnersRef.current,
                          filterPaymentStatusRef.current,
                          millSettingsRef.current
                        );
                      }
                    }}
                    placeholder="उदा. 1, 12, 11/2026 या 2025"
                    placeholderTextColor="#9CA3AF"
                    keyboardType="numbers-and-punctuation"
                    maxLength={10}
                  />
                  <VoiceMicButton
                    onResult={t => {
                      const parsed = parseVoiceDate(t) || t.replace(/[^\d/]/g, '').slice(0, 10);
                      if (parsed) {
                        filterDateRef.current = parsed;
                        setFilterDate(parsed);
                        const val = validateFilterDate(parsed);
                        if (val.isValid) {
                          applyAllFilters(
                            ticketsRef.current,
                            searchTextRef.current,
                            selectedNamesRef.current,
                            parsed,
                            selectedOwnersRef.current,
                            filterPaymentStatusRef.current,
                            millSettingsRef.current
                          );
                        }
                      }
                    }}
                  />
                </View>

                {/* Date Validation Hint / Error */}
                {Boolean(filterDate && !validateFilterDate(filterDate).isValid) && (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 4 }}>
                    <Ionicons name="alert-circle" size={14} color="#DC2626" />
                    <Text style={{ fontSize: 12, color: '#DC2626', fontWeight: '600' }}>
                      {validateFilterDate(filterDate).error}
                    </Text>
                  </View>
                )}

                {Boolean(filterDate && validateFilterDate(filterDate).isValid && validateFilterDate(filterDate).hint) && (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 4 }}>
                    <Ionicons name="checkmark-circle" size={14} color="#15803D" />
                    <Text style={{ fontSize: 12, color: '#15803D', fontWeight: '600' }}>
                      {validateFilterDate(filterDate).hint}
                    </Text>
                  </View>
                )}

                {/* Quick Date Chips */}
                <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
                  <TouchableOpacity
                    style={styles.quickDateChip}
                    onPress={() => {
                      const d = todayFormatted();
                      filterDateRef.current = d;
                      setFilterDate(d);
                      applyAllFilters(
                        ticketsRef.current,
                        searchTextRef.current,
                        selectedNamesRef.current,
                        d,
                        selectedOwnersRef.current,
                        filterPaymentStatusRef.current,
                        millSettingsRef.current
                      );
                    }}
                  >
                    <Text style={styles.quickDateChipText}>📅 आज</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.quickDateChip}
                    onPress={() => {
                      const d = yesterdayFormatted();
                      filterDateRef.current = d;
                      setFilterDate(d);
                      applyAllFilters(
                        ticketsRef.current,
                        searchTextRef.current,
                        selectedNamesRef.current,
                        d,
                        selectedOwnersRef.current,
                        filterPaymentStatusRef.current,
                        millSettingsRef.current
                      );
                    }}
                  >
                    <Text style={styles.quickDateChipText}>📅 कल</Text>
                  </TouchableOpacity>
                </View>
              </View>

              {/* Apply Button */}
              <TouchableOpacity
                style={styles.saveEditBtn}
                onPress={() => setShowFilterModal(false)}
              >
                <Text style={styles.saveEditBtnText}>फ़िल्टर लागू करें</Text>
              </TouchableOpacity>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* ── 10.1 DUSRO KA GANNA MULTI-SELECT MODAL ── */}
      <Modal
        visible={showOwnerFilterModal}
        transparent
        animationType="slide"
        onRequestClose={() => setShowOwnerFilterModal(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.bottomSheetOverlay}
        >
          <View style={styles.bottomSheetCard}>
            <View style={styles.sheetDragHandle} />
            <View style={styles.bottomSheetHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.bottomSheetTitle}>गन्ना मालिक चुनें (दूसरों का गन्ना)</Text>
                <Text style={styles.bottomSheetSubtitle}>
                  पर्चियां देखने के लिए मालिक चुनें ({tempSelectedOwners.length} चयनित)
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => setShowOwnerFilterModal(false)}
                style={styles.sheetCloseBtn}
              >
                <Ionicons name="close" size={22} color="#4B5563" />
              </TouchableOpacity>
            </View>

            {/* Quick Actions (Select All / Clear) */}
            <View style={styles.sheetActionRow}>
              <TouchableOpacity
                style={styles.sheetActionPill}
                onPress={() => {
                  Haptics.selectionAsync();
                  const allOwners = availableOwners.map(o => o.owner);
                  setTempSelectedOwners(allOwners);
                }}
              >
                <Ionicons name="checkmark-done-outline" size={15} color="#15803D" />
                <Text style={styles.sheetActionPillText}>सभी चुनें</Text>
              </TouchableOpacity>

              {tempSelectedOwners.length > 0 && (
                <TouchableOpacity
                  style={[styles.sheetActionPill, { backgroundColor: '#FEE2E2', borderColor: '#FECACA' }]}
                  onPress={() => {
                    Haptics.selectionAsync();
                    setTempSelectedOwners([]);
                  }}
                >
                  <Ionicons name="close-circle-outline" size={15} color="#DC2626" />
                  <Text style={[styles.sheetActionPillText, { color: '#DC2626' }]}>हटाएं</Text>
                </TouchableOpacity>
              )}
            </View>

            {/* Owner Search */}
            {availableOwners.length > 4 && (
              <View style={styles.modalSearchBox}>
                <Ionicons name="search" size={16} color="#6B7280" />
                <TextInput
                  style={styles.modalSearchInput}
                  value={ownerSearchText}
                  onChangeText={setOwnerSearchText}
                  placeholder="मालिक का नाम खोजें..."
                  placeholderTextColor="#9CA3AF"
                />
                {ownerSearchText.length > 0 && (
                  <TouchableOpacity onPress={() => setOwnerSearchText('')} style={{ marginRight: 6 }}>
                    <Ionicons name="close-circle" size={16} color="#9CA3AF" />
                  </TouchableOpacity>
                )}
                <VoiceMicButton
                  variant="compact"
                  onResult={t => setOwnerSearchText(t.trim())}
                />
              </View>
            )}

            {/* List */}
            <ScrollView style={{ maxHeight: 300 }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              {availableOwners.length === 0 ? (
                <View style={styles.modalEmptyList}>
                  <Ionicons name="file-tray-outline" size={32} color="#9CA3AF" />
                  <Text style={styles.modalEmptyText}>
                    इस सत्र ({selectedSeason}) में दूसरों के गन्ने की कोई पर्ची नहीं है।
                  </Text>
                </View>
              ) : (
                availableOwners
                  .filter(item =>
                    !ownerSearchText.trim() ||
                    matchesSearchQuery(item.owner, ownerSearchText.trim())
                  )
                  .map(item => {
                    const isSelected = tempSelectedOwners.includes(item.owner);
                    return (
                      <TouchableOpacity
                        key={item.owner}
                        style={[styles.checkboxItemRow, isSelected && styles.checkboxItemRowActive]}
                        onPress={() => {
                          Haptics.selectionAsync();
                          if (isSelected) {
                            setTempSelectedOwners(tempSelectedOwners.filter(o => o !== item.owner));
                          } else {
                            setTempSelectedOwners([...tempSelectedOwners, item.owner]);
                          }
                        }}
                        activeOpacity={0.7}
                      >
                        <Ionicons
                          name={isSelected ? 'checkbox' : 'square-outline'}
                          size={22}
                          color={isSelected ? '#15803D' : '#9CA3AF'}
                        />
                        <View style={{ flex: 1, marginLeft: 10 }}>
                          <Text style={[styles.checkboxItemTitle, isSelected && styles.checkboxItemTitleActive]}>
                            {item.owner}
                          </Text>
                        </View>
                        <View style={styles.checkboxItemBadge}>
                          <Text style={styles.checkboxItemBadgeText}>{item.count} पर्ची</Text>
                        </View>
                      </TouchableOpacity>
                    );
                  })
              )}
            </ScrollView>

            {/* Bottom Actions */}
            <View style={styles.bottomSheetFooter}>
              <TouchableOpacity
                style={styles.sheetCancelBtn}
                onPress={() => setShowOwnerFilterModal(false)}
              >
                <Text style={styles.sheetCancelBtnText}>रद्द करें</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.sheetApplyBtn}
                onPress={() => {
                  Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                  selectedOwnersRef.current = tempSelectedOwners;
                  setSelectedOwners(tempSelectedOwners);
                  setQuickFilter(tempSelectedOwners.length > 0 ? 'dusro' : 'all');
                  applyAllFilters(
                    ticketsRef.current,
                    searchTextRef.current,
                    selectedNamesRef.current,
                    filterDateRef.current,
                    tempSelectedOwners,
                    filterPaymentStatusRef.current,
                    millSettingsRef.current
                  );
                  setShowOwnerFilterModal(false);
                }}
              >
                <Ionicons name="checkmark" size={18} color="#FFFFFF" />
                <Text style={styles.sheetApplyBtnText}>
                  लागू करें {tempSelectedOwners.length > 0 ? `(${tempSelectedOwners.length})` : ''}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* ── 10.2 KISAN / FARMER MULTI-SELECT MODAL ── */}
      <Modal
        visible={showFarmerFilterModal}
        transparent
        animationType="slide"
        onRequestClose={() => setShowFarmerFilterModal(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.bottomSheetOverlay}
        >
          <View style={styles.bottomSheetCard}>
            <View style={styles.sheetDragHandle} />
            <View style={styles.bottomSheetHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.bottomSheetTitle}>किसान चुनें</Text>
                <Text style={styles.bottomSheetSubtitle}>
                  पर्चियां देखने के लिए किसान चुनें ({tempSelectedNames.length} चयनित)
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => setShowFarmerFilterModal(false)}
                style={styles.sheetCloseBtn}
              >
                <Ionicons name="close" size={22} color="#4B5563" />
              </TouchableOpacity>
            </View>

            {/* Quick Actions */}
            <View style={styles.sheetActionRow}>
              <TouchableOpacity
                style={styles.sheetActionPill}
                onPress={() => {
                  Haptics.selectionAsync();
                  const allNames = availableFarmers.map(f => f.name);
                  setTempSelectedNames(allNames);
                }}
              >
                <Ionicons name="checkmark-done-outline" size={15} color="#15803D" />
                <Text style={styles.sheetActionPillText}>सभी चुनें</Text>
              </TouchableOpacity>

              {tempSelectedNames.length > 0 && (
                <TouchableOpacity
                  style={[styles.sheetActionPill, { backgroundColor: '#FEE2E2', borderColor: '#FECACA' }]}
                  onPress={() => {
                    Haptics.selectionAsync();
                    setTempSelectedNames([]);
                  }}
                >
                  <Ionicons name="close-circle-outline" size={15} color="#DC2626" />
                  <Text style={[styles.sheetActionPillText, { color: '#DC2626' }]}>हटाएं</Text>
                </TouchableOpacity>
              )}
            </View>

            {/* Search */}
            <View style={styles.modalSearchBox}>
              <Ionicons name="search" size={16} color="#6B7280" />
              <TextInput
                style={styles.modalSearchInput}
                value={farmerSearchText}
                onChangeText={setFarmerSearchText}
                placeholder="किसान का नाम या कोड खोजें..."
                placeholderTextColor="#9CA3AF"
              />
              {farmerSearchText.length > 0 && (
                <TouchableOpacity onPress={() => setFarmerSearchText('')} style={{ marginRight: 6 }}>
                  <Ionicons name="close-circle" size={16} color="#9CA3AF" />
                </TouchableOpacity>
              )}
              <VoiceMicButton
                variant="compact"
                onResult={t => setFarmerSearchText(t.trim())}
              />
            </View>

            {/* List */}
            <ScrollView style={{ maxHeight: 300 }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              {availableFarmers.length === 0 ? (
                <View style={styles.modalEmptyList}>
                  <Ionicons name="person-outline" size={32} color="#9CA3AF" />
                  <Text style={styles.modalEmptyText}>
                    इस सत्र में कोई किसान रिकॉर्ड नहीं है।
                  </Text>
                </View>
              ) : (
                availableFarmers
                  .filter(f => {
                    if (!farmerSearchText.trim()) return true;
                    const q = farmerSearchText.trim();
                    return (
                      matchesSearchQuery(f.name, q) ||
                      matchesSearchQuery(f.fatherName, q) ||
                      matchesSearchQuery(f.farmer_code, q)
                    );
                  })
                  .map(f => {
                    const isSelected = tempSelectedNames.includes(f.name);
                    return (
                      <TouchableOpacity
                        key={f.name}
                        style={[styles.checkboxItemRow, isSelected && styles.checkboxItemRowActive]}
                        onPress={() => {
                          Haptics.selectionAsync();
                          if (isSelected) {
                            setTempSelectedNames(tempSelectedNames.filter(n => n !== f.name));
                          } else {
                            setTempSelectedNames([...tempSelectedNames, f.name]);
                          }
                        }}
                        activeOpacity={0.7}
                      >
                        <Ionicons
                          name={isSelected ? 'checkbox' : 'square-outline'}
                          size={22}
                          color={isSelected ? '#15803D' : '#9CA3AF'}
                        />
                        <View style={{ flex: 1, marginLeft: 10 }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                            <Text style={[styles.checkboxItemTitle, isSelected && styles.checkboxItemTitleActive]}>
                              {f.name}
                            </Text>
                            {Boolean(f.farmer_code) && (
                              <View style={styles.modalFarmerCodeBadge}>
                                <Text style={styles.modalFarmerCodeBadgeText}>#{f.farmer_code}</Text>
                              </View>
                            )}
                          </View>
                          {Boolean(f.fatherName) && (
                            <Text style={styles.checkboxItemSub}>पिता: {f.fatherName}</Text>
                          )}
                        </View>
                        <View style={styles.checkboxItemBadge}>
                          <Text style={styles.checkboxItemBadgeText}>{f.count} पर्ची</Text>
                        </View>
                      </TouchableOpacity>
                    );
                  })
              )}
            </ScrollView>

            {/* Bottom Actions */}
            <View style={styles.bottomSheetFooter}>
              <TouchableOpacity
                style={styles.sheetCancelBtn}
                onPress={() => setShowFarmerFilterModal(false)}
              >
                <Text style={styles.sheetCancelBtnText}>रद्द करें</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.sheetApplyBtn}
                onPress={() => {
                  Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                  selectedNamesRef.current = tempSelectedNames;
                  setSelectedNames(tempSelectedNames);
                  applyAllFilters(
                    ticketsRef.current,
                    searchTextRef.current,
                    tempSelectedNames,
                    filterDateRef.current,
                    selectedOwnersRef.current,
                    filterPaymentStatusRef.current,
                    millSettingsRef.current
                  );
                  setShowFarmerFilterModal(false);
                }}
              >
                <Ionicons name="checkmark" size={18} color="#FFFFFF" />
                <Text style={styles.sheetApplyBtnText}>
                  लागू करें {tempSelectedNames.length > 0 ? `(${tempSelectedNames.length})` : ''}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* ── 11. MILL DATE MODAL ── */}
      <Modal visible={showMillDateModal} transparent animationType="fade">
        <View style={styles.actionMenuBackdrop}>
          <View style={styles.actionMenuCard}>
            <Text style={styles.actionMenuTitle}>मिल भुगतान कटऑफ तारीख</Text>
            <Text style={{ fontSize: 12, color: '#6B7280', marginBottom: 12 }}>
              इस तारीख तक की पर्चियां &lsquo;भुगतान हो गया&rsquo; दिखाई देंगी।
            </Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <TextInput
                style={[styles.editInputBox, { flex: 1 }]}
                value={millDateInput}
                onChangeText={t => setMillDateInput(formatDateInput(t))}
                placeholder="DD/MM/YYYY"
                keyboardType="numeric"
                maxLength={10}
              />
              <VoiceMicButton
                onResult={t => {
                  const parsed = parseVoiceDate(t);
                  if (parsed) setMillDateInput(parsed);
                }}
              />
            </View>
            {!!millDateError && (
              <Text style={{ fontSize: 12, color: '#DC2626', marginTop: 4 }}>{millDateError}</Text>
            )}

            <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
              {millSettings?.paidUntilDate && (
                <TouchableOpacity
                  style={[styles.modalBtnAction, { backgroundColor: '#FEE2E2' }]}
                  onPress={handleClearMillDate}
                >
                  <Text style={{ color: '#DC2626', fontWeight: '700' }}>हटाएं</Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity
                style={[styles.modalBtnAction, { backgroundColor: '#1B5E20', flex: 1 }]}
                onPress={handleSaveMillDate}
              >
                <Text style={{ color: '#FFFFFF', fontWeight: '700' }}>सेव करें</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* ── 12. RATE MODAL ── */}
      <Modal visible={showRateModal} transparent animationType="fade">
        <View style={styles.actionMenuBackdrop}>
          <View style={styles.actionMenuCard}>
            <Text style={styles.actionMenuTitle}>सीजन गन्ना दर (₹ प्रति क्विंटल)</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10 }}>
              <TextInput
                style={[styles.editInputBox, { flex: 1, fontSize: 20, fontWeight: '800' }]}
                value={rateInput}
                onChangeText={v => setRateInput(sanitizeRate(v))}
                placeholder="उदा: 350"
                keyboardType="decimal-pad"
              />
              <VoiceMicButton
                onResult={t => {
                  const num = parseVoiceNumber(t);
                  if (num) setRateInput(sanitizeRate(num));
                }}
              />
            </View>

            <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
              <TouchableOpacity
                style={[styles.modalBtnAction, { backgroundColor: '#F3F4F6' }]}
                onPress={() => setShowRateModal(false)}
              >
                <Text style={{ color: '#4B5563', fontWeight: '700' }}>रद्द करें</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modalBtnAction, { backgroundColor: '#1B5E20', flex: 1 }]}
                onPress={async () => {
                  const cleaned = rateInput.trim();
                  await setCaneRate(selectedSeason, cleaned);
                  setPricePerQty(cleaned);
                  setShowRateModal(false);
                  Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                }}
              >
                <Text style={{ color: '#FFFFFF', fontWeight: '700' }}>सेव करें</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Profile Sidebar */}
      <ProfileSidebar
        visible={showProfileSidebar}
        onClose={() => setShowProfileSidebar(false)}
        onDataRestored={loadData}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#1B5E20',
  },
  bodyWrapper: {
    flex: 1,
    backgroundColor: '#F8FAF6',
  },
  header: {
    backgroundColor: '#1B5E20',
    paddingHorizontal: 16,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  logoBadge: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#DCFCE7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerSubBrand: {
    fontSize: 11,
    color: '#A7F3D0',
    fontWeight: '600',
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  profileBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#0F3A15',
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchBarWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 8,
    gap: 10,
  },
  searchInputBox: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 4,
    ...Shadows.sm,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    color: '#111827',
    paddingVertical: 8,
    marginLeft: 6,
  },
  searchMicBtn: {
    padding: 6,
    borderRadius: 8,
  },
  searchMicBtnActive: {
    backgroundColor: '#FEE2E2',
  },
  filterBtn: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    paddingVertical: 11,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    ...Shadows.sm,
  },
  filterBtnActive: {
    borderColor: '#86EFAC',
    backgroundColor: '#F0FDF4',
  },
  filterBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#111827',
  },
  filterBtnTextActive: {
    color: '#15803D',
  },
  activeFilterDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: '#B45309',
  },
  pillsScrollContainer: {
    marginBottom: 6,
  },
  pillsRow: {
    paddingHorizontal: 16,
    flexDirection: 'row',
    gap: 8,
  },
  filterPill: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  filterPillActive: {
    backgroundColor: '#1B5E20',
    borderColor: '#1B5E20',
  },
  filterPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#374151',
  },
  filterPillTextActive: {
    color: '#FFFFFF',
  },
  // ── Compact Filter Summary Styles ──
  compactSummaryCard: {
    marginHorizontal: 16,
    marginTop: 6,
    marginBottom: 8,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingVertical: 12,
    paddingHorizontal: 14,
    ...Shadows.sm,
  },
  compactSummaryHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  compactSummaryTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
    marginRight: 8,
  },
  compactSummaryIconCircle: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#DCFCE7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  compactSummaryTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0F172A',
  },
  summaryClearFilterBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#FEE2E2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  summaryClearFilterText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#DC2626',
  },
  summarySeasonBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#BBF7D0',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  summarySeasonBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#15803D',
  },
  compactSummaryStatsLine: {
    fontSize: 13,
    fontWeight: '700',
    color: '#475569',
    marginTop: 2,
  },
  compactSummaryDivider: {
    height: 1,
    backgroundColor: '#F1F5F9',
    marginVertical: 8,
  },
  compactSummaryFinanceBlock: {
    gap: 4,
  },
  summaryTotalRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6,
    flexWrap: 'wrap',
  },
  summaryTotalLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: '#64748B',
  },
  summaryTotalValue: {
    fontSize: 16,
    fontWeight: '800',
    color: '#15803D',
  },
  summaryRateHint: {
    fontSize: 11,
    color: '#64748B',
    fontWeight: '500',
  },
  summaryBreakdownRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
    marginTop: 2,
  },
  summaryBreakdownItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  summaryReceivedText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#166534',
  },
  summaryBreakdownDot: {
    fontSize: 12,
    color: '#CBD5E1',
    fontWeight: '800',
  },
  summaryPendingText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#B45309',
  },
  summaryNoRateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 2,
  },
  summaryNoRateText: {
    fontSize: 12,
    color: '#64748B',
    fontWeight: '600',
  },
  summaryAddRateBtn: {
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#BBF7D0',
  },
  summaryAddRateBtnText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#15803D',
  },
  listContent: {
    paddingHorizontal: 16,
    paddingTop: 6,
  },
  parchiCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    padding: 14,
    marginBottom: 12,
    ...Shadows.sm,
  },
  cardStripeGreen: {
    borderLeftWidth: 4,
    borderLeftColor: '#15803D',
  },
  cardStripeAmber: {
    borderLeftWidth: 4,
    borderLeftColor: '#B45309',
  },
  cardTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  slipIndexDate: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  slipIndexText: {
    fontSize: 16,
    fontWeight: '800',
  },
  textGreen: {
    color: '#15803D',
  },
  textAmber: {
    color: '#B45309',
  },
  dateChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  dateChipText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#374151',
  },
  ownerBadgePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 12,
  },
  ownerBadgeGreen: {
    backgroundColor: '#DCFCE7',
  },
  ownerBadgeAmber: {
    backgroundColor: '#FFEDD5',
  },
  ownerBadgePillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  ownerTextGreen: {
    color: '#15803D',
  },
  ownerTextAmber: {
    color: '#92400E',
  },
  otherOwnerBanner: {
    backgroundColor: '#FFFBEB',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: '#FDE68A',
  },
  otherOwnerText: {
    fontSize: 12,
    color: '#92400E',
  },
  cardMiddleRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  farmerIdentity: {
    flex: 1,
  },
  farmerLabelText: {
    fontSize: 11,
    color: '#6B7280',
    fontWeight: '500',
  },
  farmerNameText: {
    fontSize: 17,
    fontWeight: '800',
    color: '#111827',
    marginTop: 1,
  },
  farmerCodeBadge: {
    alignSelf: 'flex-start',
    backgroundColor: '#EFF6FF',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 2,
    marginTop: 4,
  },
  farmerCodeBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#1E40AF',
  },
  weightColumn: {
    alignItems: 'flex-end',
  },
  weightLabelText: {
    fontSize: 11,
    color: '#6B7280',
    fontWeight: '500',
  },
  weightNumberText: {
    fontSize: 22,
    fontWeight: '800',
    color: '#111827',
  },
  weightUnitText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#374151',
  },
  paymentStatusStrip: {
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderColor: '#F1F5F9',
    marginBottom: 10,
  },
  paidStatusText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#15803D',
  },
  pendingStatusText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#B45309',
  },
  unknownStatusText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#6B7280',
  },
  paymentSubtext: {
    fontSize: 10,
    color: '#6B7280',
    fontWeight: '500',
  },
  commentPreview: {
    fontSize: 12,
    color: '#4B5563',
    fontStyle: 'italic',
    marginBottom: 10,
  },
  cardActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#F3F4F6',
  },
  actionBtnWhatsApp: {
    flex: 1,
    backgroundColor: '#15803D',
    borderRadius: 10,
    paddingVertical: 9,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  actionBtnWhatsAppText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
  actionBtnEdit: {
    backgroundColor: '#F9FAFB',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    paddingVertical: 9,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  actionBtnEditText: {
    color: '#111827',
    fontSize: 12,
    fontWeight: '700',
  },
  actionBtnMore: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: '#F9FAFB',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    alignItems: 'center',
    justifyContent: 'center',
  },
  floatingCta: {
    position: 'absolute',
    bottom: 24,
    alignSelf: 'center',
    backgroundColor: '#1B5E20',
    borderRadius: 26,
    paddingVertical: 13,
    paddingHorizontal: 22,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    ...Shadows.md,
  },
  floatingCtaText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
  syncAlertBanner: {
    backgroundColor: '#FEE2E2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 14,
    marginHorizontal: 16,
    marginTop: 10,
    marginBottom: 4,
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  syncAlertIconCircle: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#FEE2E2',
    alignItems: 'center',
    justifyContent: 'center',
  },
  syncAlertTitle: {
    color: '#991B1B',
    fontSize: 13,
    fontWeight: '800',
    marginBottom: 1,
  },
  syncAlertSubtitle: {
    color: '#B91C1C',
    fontSize: 11,
    lineHeight: 15,
  },
  syncAlertRetryBtn: {
    backgroundColor: '#B91C1C',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  syncAlertRetryBtnText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
  syncAlertCloseBtn: {
    padding: 2,
  },
  emptyContainer: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 20,
    marginHorizontal: 16,
    marginTop: 16,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    ...Shadows.card,
  },
  emptyCardHeader: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  emptyCardHeaderTitle: {
    color: '#15803D',
    fontSize: 14,
    fontWeight: '700',
  },
  activeSeasonPill: {
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  activeSeasonPillText: {
    color: '#15803D',
    fontSize: 11,
    fontWeight: '700',
  },
  emptyGraphicWrapper: {
    marginBottom: 16,
  },
  emptyReceiptBox: {
    width: 80,
    height: 80,
    borderRadius: 20,
    backgroundColor: '#F0FDF4',
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    borderWidth: 1,
    borderColor: '#DCFCE7',
  },
  caneTag: {
    position: 'absolute',
    top: -6,
    right: -10,
    backgroundColor: '#78350F',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 8,
  },
  caneTagText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '700',
  },
  searchEmptyIllustrationWrapper: {
    marginBottom: 14,
  },
  searchEmptyOuterCircle: {
    width: 76,
    height: 76,
    borderRadius: 38,
    backgroundColor: '#EFF6FF',
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  searchEmptyInnerCircle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: '#DCFCE7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchBadgeWithCross: {
    position: 'absolute',
    bottom: -2,
    right: -2,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#FEE2E2',
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchZeroPill: {
    backgroundColor: '#FFEDD5',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginBottom: 10,
  },
  searchZeroPillText: {
    color: '#C2410C',
    fontSize: 12,
    fontWeight: '700',
  },
  emptyTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#111827',
    marginBottom: 6,
  },
  emptyDesc: {
    fontSize: 13,
    color: '#6B7280',
    textAlign: 'center',
    lineHeight: 18,
    marginBottom: 20,
  },
  emptyAddBtn: {
    backgroundColor: '#1B5E20',
    borderRadius: 14,
    paddingVertical: 13,
    paddingHorizontal: 24,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    ...Shadows.sm,
  },
  emptyAddBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
  clearFiltersBtn: {
    backgroundColor: '#DCFCE7',
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 20,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 10,
  },
  clearFiltersBtnText: {
    color: '#15803D',
    fontSize: 14,
    fontWeight: '800',
  },
  secondaryAddBtn: {
    backgroundColor: '#EFF6FF',
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 18,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  secondaryAddBtnText: {
    color: '#1E40AF',
    fontSize: 13,
    fontWeight: '700',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
  },
  detailCard: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    maxHeight: '90%',
  },
  detailHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#F3F4F6',
  },
  detailTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: '#111827',
  },
  detailWeightCard: {
    backgroundColor: '#F0FDF4',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#BBF7D0',
    padding: 16,
    marginBottom: 14,
  },
  seasonBadge: {
    backgroundColor: '#DCFCE7',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  seasonBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#15803D',
  },
  detailLargeWeight: {
    fontSize: 36,
    fontWeight: '800',
    color: '#15803D',
  },
  detailWeightUnit: {
    fontSize: 18,
    fontWeight: '800',
    color: '#374151',
  },
  detailPaymentCard: {
    backgroundColor: '#F8FAFC',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 14,
  },
  detailPaymentTitle: {
    fontSize: 15,
    fontWeight: '800',
  },
  detailPaymentDesc: {
    fontSize: 12,
    color: '#6B7280',
    marginTop: 4,
    lineHeight: 16,
  },
  detailSectionCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    padding: 14,
    marginBottom: 14,
  },
  detailSectionTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#111827',
    marginBottom: 10,
  },
  detailInfoRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginBottom: 10,
  },
  detailInfoLabel: {
    fontSize: 11,
    color: '#6B7280',
    fontWeight: '600',
  },
  detailInfoValue: {
    fontSize: 14,
    fontWeight: '800',
    color: '#111827',
    marginTop: 2,
  },
  detailCodeBox: {
    backgroundColor: '#EFF6FF',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 4,
    alignItems: 'center',
  },
  detailCodeLabel: {
    fontSize: 10,
    color: '#1E40AF',
    fontWeight: '600',
  },
  detailCodeValue: {
    fontSize: 14,
    fontWeight: '800',
    color: '#1E40AF',
  },
  detailCommentText: {
    fontSize: 13,
    color: '#374151',
    fontStyle: 'italic',
    marginTop: 2,
  },
  detailWhatsAppBtn: {
    backgroundColor: '#15803D',
    borderRadius: 14,
    paddingVertical: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    ...Shadows.sm,
  },
  detailWhatsAppBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
  detailEditBtn: {
    flex: 1,
    backgroundColor: '#F3F4F6',
    borderRadius: 12,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  detailEditBtnText: {
    color: '#111827',
    fontSize: 13,
    fontWeight: '700',
  },
  detailDeleteBtn: {
    flex: 1,
    backgroundColor: '#FEE2E2',
    borderRadius: 12,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  detailDeleteBtnText: {
    color: '#DC2626',
    fontSize: 13,
    fontWeight: '700',
  },
  actionMenuBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    padding: 24,
  },
  actionMenuCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 20,
    ...Shadows.modal,
  },
  actionMenuTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#111827',
    marginBottom: 14,
  },
  actionMenuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 13,
    borderBottomWidth: 1,
    borderBottomColor: '#F3F4F6',
  },
  actionMenuText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#1F2937',
  },
  filterSection: {
    marginBottom: 16,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#F3F4F6',
  },
  filterSectionTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#111827',
  },
  filterSectionDesc: {
    fontSize: 12,
    color: '#6B7280',
    marginTop: 4,
    lineHeight: 16,
  },
  editSection: {
    marginBottom: 14,
  },
  inputLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: '#374151',
    marginBottom: 6,
  },
  editInputBox: {
    backgroundColor: '#F0F4F8',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: '#111827',
  },
  editOwnerBtn: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingVertical: 10,
    alignItems: 'center',
  },
  editOwnerBtnActive: {
    backgroundColor: '#DCFCE7',
    borderColor: '#22C55E',
  },
  editOwnerBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#4B5563',
  },
  editOwnerBtnTextActive: {
    color: '#15803D',
  },
  dateSmallPill: {
    backgroundColor: '#EFF6FF',
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  dateSmallPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#1E40AF',
  },
  saveEditBtn: {
    backgroundColor: '#1B5E20',
    borderRadius: 14,
    paddingVertical: 15,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 10,
    marginBottom: 20,
    ...Shadows.md,
  },
  saveEditBtnText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
  },
  modalBtnAction: {
    minHeight: 48,
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },

  // Full-Screen Modal Containers & Headers
  screenModalContainer: {
    flex: 1,
    backgroundColor: '#1B5E20',
  },
  screenModalHeader: {
    backgroundColor: '#1B5E20',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 14,
  },
  screenModalBackBtn: {
    padding: 6,
  },
  screenModalTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  screenModalHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  screenModalIconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#2E7D32',
    alignItems: 'center',
    justifyContent: 'center',
  },
  screenModalScroll: {
    flex: 1,
    backgroundColor: '#F8FAF6',
    paddingTop: 14,
  },

  // Announcement Banner
  announcementBanner: {
    backgroundColor: '#DCFCE7',
    borderWidth: 1,
    borderColor: '#86EFAC',
    borderRadius: 14,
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
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#BBF7D0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  announcementText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#166534',
    flex: 1,
    lineHeight: 18,
  },
  announcementListenBtn: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 6,
    ...Shadows.sm,
  },
  announcementListenText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#15803D',
  },

  // Receipt Card
  receiptCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    padding: 18,
    marginBottom: 14,
    ...Shadows.card,
  },
  receiptTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  receiptSectionTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#4B5563',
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
    fontSize: 44,
    fontWeight: '900',
    color: '#111827',
    letterSpacing: -1,
  },
  receiptWeightUnit: {
    fontSize: 22,
    fontWeight: '800',
    color: '#15803D',
  },
  receiptMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 8,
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
  },

  // Payment Status Card
  paymentStatusCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    marginBottom: 14,
  },
  paymentCardPaid: {
    backgroundColor: '#F0FDF4',
    borderColor: '#BBF7D0',
  },
  paymentCardPending: {
    backgroundColor: '#FFFBEB',
    borderColor: '#FDE68A',
  },
  paymentHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },
  paymentBadgeIcon: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  paymentStatusTitle: {
    fontSize: 15,
    fontWeight: '800',
  },
  paymentVerifiedPill: {
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  paymentVerifiedText: {
    fontSize: 11,
    fontWeight: '700',
  },
  paymentStatusDesc: {
    fontSize: 12,
    color: '#4B5563',
    lineHeight: 17,
    marginTop: 4,
  },

  // Detail Card Container
  detailCardContainer: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    padding: 16,
    marginBottom: 14,
    ...Shadows.card,
  },
  cardHeaderWithBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 14,
  },
  headerIconBadge: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: '#1B5E20',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardHeaderTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#111827',
    flex: 1,
  },

  // Farmer Detail Box
  farmerDetailBox: {
    backgroundColor: '#F8FAFC',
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
    color: '#6B7280',
  },
  farmerBoxName: {
    fontSize: 18,
    fontWeight: '800',
    color: '#111827',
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
    backgroundColor: '#DCFCE7',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 6,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#BBF7D0',
  },
  detailFarmerCodeLabel: {
    fontSize: 10,
    fontWeight: '700',
    color: '#15803D',
  },
  detailFarmerCodeValue: {
    fontSize: 16,
    fontWeight: '900',
    color: '#15803D',
  },
  detailGridRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 12,
  },
  detailGridCol: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  gridLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: '#6B7280',
    marginBottom: 4,
  },
  gridValue: {
    fontSize: 14,
    fontWeight: '800',
    color: '#111827',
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
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  dateBoxLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: '#374151',
  },
  dateBoxValue: {
    fontSize: 14,
    fontWeight: '800',
    color: '#111827',
  },
  commentBox: {
    backgroundColor: '#F9FAFB',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  commentBoxLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#6B7280',
  },
  commentBoxContent: {
    fontSize: 13,
    color: '#374151',
    fontStyle: 'italic',
    marginTop: 4,
    lineHeight: 18,
  },

  // Backup Sync Banner
  backupSyncBanner: {
    backgroundColor: '#EFF6FF',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: '#DBEAFE',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  backupSyncText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#1E40AF',
  },
  backupActivePill: {
    backgroundColor: '#DBEAFE',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  backupActiveText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#1E40AF',
  },

  // Action Buttons
  whatsAppReceiptBtn: {
    backgroundColor: '#15803D',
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
    borderRadius: 14,
    paddingVertical: 13,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderWidth: 1,
    borderColor: '#DBEAFE',
  },
  detailEditActionText: {
    color: '#1E40AF',
    fontSize: 14,
    fontWeight: '800',
  },
  detailDeleteActionButton: {
    flex: 1,
    backgroundColor: '#FEE2E2',
    borderRadius: 14,
    paddingVertical: 13,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderWidth: 1,
    borderColor: '#FECACA',
  },
  detailDeleteActionText: {
    color: '#DC2626',
    fontSize: 14,
    fontWeight: '800',
  },

  // Voice Assistant Banner
  voiceAssistantBanner: {
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  voiceAssistantText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#92400E',
    flex: 1,
  },
  liveDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#D97706',
  },

  // Edit Card Container
  editCardContainer: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    padding: 16,
    marginBottom: 14,
    ...Shadows.card,
  },
  requiredPill: {
    backgroundColor: '#FEE2E2',
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  requiredPillText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#DC2626',
  },
  editInputLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: '#374151',
    marginBottom: 6,
  },
  editInputWithMicRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  editCodeInput: {
    flex: 1,
    backgroundColor: '#F0F4F8',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    fontWeight: '800',
    color: '#111827',
  },
  editCodeReadOnly: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#F3F4F6',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  editCodeReadOnlyText: {
    fontSize: 16,
    fontWeight: '800',
    color: '#374151',
  },
  editCodeReadOnlyHint: {
    marginLeft: 'auto',
    fontSize: 11,
    fontWeight: '600',
    color: '#9CA3AF',
  },
  inputMicCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#DCFCE7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  inputMicCircleActive: {
    backgroundColor: '#15803D',
  },
  linkedFarmerSubCard: {
    backgroundColor: '#F0FDF4',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#BBF7D0',
    marginTop: 12,
  },
  linkedFarmerTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  linkedFarmerName: {
    fontSize: 16,
    fontWeight: '800',
    color: '#111827',
  },
  sattaBadge: {
    backgroundColor: '#DCFCE7',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  sattaBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#15803D',
  },
  linkedFarmerFather: {
    fontSize: 13,
    color: '#4B5563',
    fontWeight: '500',
  },
  linkedFarmerFootnote: {
    fontSize: 11,
    color: '#15803D',
    fontStyle: 'italic',
    marginTop: 6,
  },
  editGeneralInput: {
    backgroundColor: '#F0F4F8',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 14,
    color: '#111827',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  inputErrorBorder: {
    borderColor: '#EF4444',
  },
  errorInlineText: {
    color: '#EF4444',
    fontSize: 11,
    marginTop: 3,
    fontWeight: '600',
  },
  ownerToggleGrid: {
    flexDirection: 'row',
    gap: 12,
  },
  ownerToggleCard: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    paddingVertical: 14,
    paddingHorizontal: 10,
    alignItems: 'center',
  },
  ownerToggleCardActive: {
    backgroundColor: '#DCFCE7',
    borderColor: '#15803D',
  },
  ownerToggleTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#4B5563',
    marginTop: 6,
  },
  ownerToggleTitleActive: {
    color: '#15803D',
  },
  editDateInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F0F4F8',
    borderRadius: 12,
    paddingRight: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  quickDateChipsRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 10,
    flexWrap: 'wrap',
  },
  quickDateChip: {
    backgroundColor: '#EFF6FF',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: '#DBEAFE',
  },
  quickDateChipActive: {
    backgroundColor: '#DCFCE7',
    borderColor: '#15803D',
  },
  quickDateChipText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#1E40AF',
  },
  quickDateChipTextActive: {
    color: '#15803D',
  },
  pureWeightBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: '#DCFCE7',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  pureWeightText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#15803D',
  },
  weightInputBox: {
    backgroundColor: '#F0FDF4',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#BBF7D0',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  weightInputSublabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#15803D',
  },
  weightNumberInput: {
    fontSize: 34,
    fontWeight: '900',
    color: '#111827',
    minWidth: 100,
  },
  weightUnitSuffix: {
    fontSize: 18,
    fontWeight: '800',
    color: '#15803D',
    marginLeft: 6,
  },
  weightMicCircle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: '#15803D',
    alignItems: 'center',
    justifyContent: 'center',
    ...Shadows.sm,
  },
  weightMicCircleActive: {
    backgroundColor: '#D97706',
  },
  weightFootnote: {
    fontSize: 11,
    color: '#6B7280',
    marginTop: 8,
  },
  commentMicCircle: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#DCFCE7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  commentMicCircleActive: {
    backgroundColor: '#15803D',
  },
  commentTextArea: {
    backgroundColor: '#F0F4F8',
    borderRadius: 12,
    padding: 12,
    fontSize: 14,
    color: '#111827',
    textAlignVertical: 'top',
    height: 74,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  auditStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 16,
  },
  auditStripTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#374151',
  },
  auditStripSub: {
    fontSize: 11,
    color: '#6B7280',
    marginTop: 2,
  },
  saveEditCtaBtn: {
    backgroundColor: '#1B5E20',
    borderRadius: 16,
    paddingVertical: 15,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginBottom: 10,
    ...Shadows.md,
  },
  saveEditCtaText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
  },
  cancelEditBtn: {
    paddingVertical: 12,
    alignItems: 'center',
  },
  cancelEditBtnText: {
    color: '#6B7280',
    fontSize: 14,
    fontWeight: '700',
  },

  // ── Bottom Sheet Modals (Multi-select Owners & Farmers) ──
  bottomSheetOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'flex-end',
  },
  bottomSheetCard: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 24,
    maxHeight: '85%',
  },
  sheetDragHandle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#CBD5E1',
    alignSelf: 'center',
    marginBottom: 12,
  },
  bottomSheetHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  bottomSheetTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#0F172A',
  },
  bottomSheetSubtitle: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
  },
  sheetCloseBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 10,
  },
  sheetActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 10,
  },
  sheetActionPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#BBF7D0',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  sheetActionPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#15803D',
  },
  modalSearchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAF6',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginBottom: 10,
    gap: 8,
  },
  modalSearchInput: {
    flex: 1,
    fontSize: 14,
    color: '#0F172A',
    padding: 0,
  },
  checkboxItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#F1F5F9',
    backgroundColor: '#FAFAFA',
    marginBottom: 8,
  },
  checkboxItemRowActive: {
    backgroundColor: '#F0FDF4',
    borderColor: '#86EFAC',
  },
  checkboxItemTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#1E293B',
  },
  checkboxItemTitleActive: {
    color: '#15803D',
  },
  checkboxItemSub: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
  },
  checkboxItemBadge: {
    backgroundColor: '#E2E8F0',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  checkboxItemBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#475569',
  },
  modalFarmerCodeBadge: {
    backgroundColor: '#DCFCE7',
    borderWidth: 1,
    borderColor: '#BBF7D0',
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  modalFarmerCodeBadgeText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#166534',
  },
  modalEmptyList: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 30,
    gap: 8,
  },
  modalEmptyText: {
    fontSize: 13,
    color: '#64748B',
    textAlign: 'center',
  },
  bottomSheetFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 14,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  sheetCancelBtn: {
    flex: 1,
    minHeight: 48,
    borderRadius: 12,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetCancelBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#475569',
  },
  sheetApplyBtn: {
    flex: 2,
    minHeight: 48,
    borderRadius: 12,
    backgroundColor: '#15803D',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    ...Shadows.sm,
  },
  sheetApplyBtnText: {
    fontSize: 15,
    fontWeight: '800',
    color: '#FFFFFF',
  },
});
