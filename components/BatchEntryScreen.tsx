import React, { useState, useRef, useCallback, useEffect, useMemo, useId } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Alert,
  ActivityIndicator,
  Platform,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useIsFocused } from '@react-navigation/native';
import * as Haptics from 'expo-haptics';
import { ExpoSpeechRecognitionModule, useSpeechRecognitionEvent } from 'expo-speech-recognition';

import {
  getTicketByFarmer_code,
  getRecentFarmers,
  checkDuplicate,
  saveBatchTickets,
  getFarmerProfile,
} from '../utils/storage';
import {
  lookupFarmersForParchi,
  associateFarmerCode,
  getAllFarmers,
  validateFarmerForParchiSave,
  ensureAppOwnerFarmerId,
} from '../utils/farmerStorage';
import {
  FarmerSelectionModal,
  FarmerMismatchModal,
  FarmerRegistrationModal,
  CaneOwnerPickerModal,
  FarmerNameSuggestionList,
  IdentityStatusBadge,
} from './FarmerDirectoryModal';
import {
  VoiceMicButton,
  getVoiceLanguage,
  claimVoiceSession,
  isVoiceSessionOwner,
  releaseVoiceSession,
  stopVoiceSession,
  parseVoiceDate,
  parseVoiceNumber,
} from './VoiceMicButton';
import { formatDateInput, isValidDate, todayFormatted, yesterdayFormatted } from '../utils/dateHelpers';
import { sanitizeComment, sanitizeFarmerCode, sanitizeName, sanitizeQuantity } from '../utils/inputSanitizers';
import { BatchSlipItem, RecentFarmer, Ticket, Farmer } from '../types';
import { useSeason } from '../context/SeasonContext';
import { useBackup } from '../context/BackupContext';
import { useKeyboard } from '../hooks/useKeyboard';
import { Colors, Shadows } from '../constants/theme';

const localId = () => Math.random().toString(36).slice(2);

interface BatchEntryProps {
  onSaved: () => void;
}

export default function BatchEntryScreen({ onSaved }: BatchEntryProps) {
  const { selectedSeason } = useSeason();
  const { enqueueSave, syncState } = useBackup();

  // ── Farmer Master (Entered ONCE for the batch) ─────────────────────────────
  const [farmerCode, setFarmerCode] = useState('');
  const [farmerName, setFarmerName] = useState('');
  const [fatherName, setFatherName] = useState('');
  const [farmerLookupDone, setFarmerLookupDone] = useState(false);
  const [isLookingUp, setIsLookingUp] = useState(false);
  const [farmerError, setFarmerError] = useState('');
  const [isFarmerSectionExpanded, setIsFarmerSectionExpanded] = useState(true);

  // Central Farmer Directory State for Header Farmer
  const [selectedFarmer, setSelectedFarmer] = useState<Farmer | null>(null);
  const [matchingFarmers, setMatchingFarmers] = useState<Farmer[]>([]);
  const [showSelectionModal, setShowSelectionModal] = useState(false);

  const [showMismatchModal, setShowMismatchModal] = useState(false);
  const [mismatchData, setMismatchData] = useState<{
    enteredName: string;
    enteredCode: string;
    existingFarmer: Farmer;
  } | null>(null);

  const [showRegistrationModal, setShowRegistrationModal] = useState(false);
  const [registrationPrefill, setRegistrationPrefill] = useState<{
    code?: string;
    name?: string;
    fatherName?: string;
  }>({});
  const [editingFarmer, setEditingFarmer] = useState<Farmer | null>(null);
  const [editingFarmerErrors, setEditingFarmerErrors] = useState<{ [key: string]: string } | undefined>(undefined);

  // Cane Owner Directory State for Staged Slips
  const [selectedCaneOwnerFarmer, setSelectedCaneOwnerFarmer] = useState<Farmer | null>(null);
  const [showCaneOwnerPicker, setShowCaneOwnerPicker] = useState(false);
  const [showCaneOwnerRegModal, setShowCaneOwnerRegModal] = useState(false);
  const [editingCaneOwner, setEditingCaneOwner] = useState<Farmer | null>(null);
  const [editingCaneOwnerErrors, setEditingCaneOwnerErrors] = useState<{ [key: string]: string } | undefined>(undefined);
  const [loggedInUserFarmerId, setLoggedInUserFarmerId] = useState<string | null>(null);
  const [allDirectoryFarmers, setAllDirectoryFarmers] = useState<Farmer[]>([]);
  const [showBatchNameSuggestions, setShowBatchNameSuggestions] = useState(false);
  const [showOwnerNameSuggestions, setShowOwnerNameSuggestions] = useState(false);

  // ── Recent farmers ────────────────────────────────────────────────────────
  const [recentFarmers, setRecentFarmers] = useState<RecentFarmer[]>([]);

  // ── Slip Sub-Form (Added multiple times) ───────────────────────────────────
  const [editingSlipId, setEditingSlipId] = useState<string | null>(null);
  const [slipDate, setSlipDate] = useState(todayFormatted());
  const [ownerType, setOwnerType] = useState<'self' | 'other' | null>('self');
  const [ownerName, setOwnerName] = useState('');
  const [quantity, setQuantity] = useState('');
  const [comment, setComment] = useState('');

  // Refs for immediate clear-on-outside-tap / blur when searching without selecting
  const suppressBatchTouchRef = useRef(false);
  const suppressOwnerTouchRef = useRef(false);
  const selectedFarmerRef = useRef<Farmer | null>(null);
  const selectedOwnerRef = useRef<Farmer | null>(null);
  const showBatchSuggestionsRef = useRef(false);
  const showOwnerSuggestionsRef = useRef(false);
  const batchNameRef = useRef('');
  const ownerNameRef = useRef('');

  const isSubmittingRef = useRef(false);

  useEffect(() => {
    selectedFarmerRef.current = selectedFarmer;
    selectedOwnerRef.current = selectedCaneOwnerFarmer;
    showBatchSuggestionsRef.current = showBatchNameSuggestions;
    showOwnerSuggestionsRef.current = showOwnerNameSuggestions;
    batchNameRef.current = farmerName;
    ownerNameRef.current = ownerName;
  }, [
    selectedFarmer,
    selectedCaneOwnerFarmer,
    showBatchNameSuggestions,
    showOwnerNameSuggestions,
    farmerName,
    ownerName,
  ]);

  const markBatchTouchInside = () => {
    suppressBatchTouchRef.current = true;
    setTimeout(() => {
      suppressBatchTouchRef.current = false;
    }, 280);
  };

  const markOwnerTouchInside = () => {
    suppressOwnerTouchRef.current = true;
    setTimeout(() => {
      suppressOwnerTouchRef.current = false;
    }, 280);
  };

  const clearUnselectedBatchInput = () => {
    if (!selectedFarmerRef.current && batchNameRef.current.trim()) {
      setFarmerName('');
    }
    setShowBatchNameSuggestions(false);
  };

  const clearUnselectedOwnerInput = () => {
    if (!selectedOwnerRef.current && ownerNameRef.current.trim()) {
      setOwnerName('');
    }
    setShowOwnerNameSuggestions(false);
  };

  const handleScreenTouchStart = () => {
    if (!suppressBatchTouchRef.current && showBatchSuggestionsRef.current && !selectedFarmerRef.current) {
      clearUnselectedBatchInput();
    }
    if (!suppressOwnerTouchRef.current && showOwnerSuggestionsRef.current && !selectedOwnerRef.current) {
      clearUnselectedOwnerInput();
    }
  };

  // ── Staged Slips List ─────────────────────────────────────────────────────
  const [stagedSlips, setStagedSlips] = useState<BatchSlipItem[]>([]);

  // ── Voice state ───────────────────────────────────────────────────────────
  const [isVoiceListening, setIsVoiceListening] = useState(false);
  const [activeVoiceTarget, setActiveVoiceTarget] = useState<'general' | 'name' | 'fatherName' | 'comment' | null>(null);
  const [voiceToast, setVoiceToast] = useState<string | null>(null);

  // ── Loading & Success ─────────────────────────────────────────────────────
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [savedSuccess, setSavedSuccess] = useState(false);

  const { keyboardHeight } = useKeyboard();
  const scrollRef = useRef<ScrollView>(null);
  const qtyRef = useRef<TextInput>(null);

  const loadDirectoryFarmers = useCallback(async () => {
    try {
      const list = await getAllFarmers();
      setAllDirectoryFarmers(list);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    loadRecentFarmers();
    loadDirectoryFarmers();
  }, [loadDirectoryFarmers]);

  // ── Load Logged-in User Profile Farmer UUID ────────────────────────────────
  useEffect(() => {
    getFarmerProfile()
      .then(async profile => {
        if (profile.farmerId) {
          setLoggedInUserFarmerId(profile.farmerId);
        } else if (profile.name?.trim()) {
          const resolved = await ensureAppOwnerFarmerId(profile);
          if (resolved.farmerId) {
            setLoggedInUserFarmerId(resolved.farmerId);
          }
        }
      })
      .catch(() => {});
  }, []);

  const loadRecentFarmers = async () => {
    const recent = await getRecentFarmers(6);
    setRecentFarmers(recent);
  };

  // ── Farmer lookup from Central Directory ──────────────────────────────────
  const findBatchFarmer = useCallback(
    async (codeToSearch: string, nameToSearch?: string) => {
      const code = codeToSearch.trim();
      const name = (nameToSearch !== undefined ? nameToSearch : farmerName).trim();
      if (!code && !name) return;

      setIsLookingUp(true);
      setFarmerError('');
      try {
        const matches = await lookupFarmersForParchi({
          farmerCode: code || undefined,
          name: name || undefined,
        });

        if (matches.length > 0) {
          // Check mismatch
          const codeMatch = code
            ? matches.find(f => f.farmerCode && f.farmerCode.toLowerCase() === code.toLowerCase())
            : null;

          if (codeMatch && name && codeMatch.name.trim().toLowerCase() !== name.toLowerCase()) {
            setMismatchData({
              enteredName: name,
              enteredCode: code,
              existingFarmer: codeMatch,
            });
            setShowMismatchModal(true);
            return;
          }

          // Show matching farmers (Never automatically select the first result)
          setMatchingFarmers(matches);
          setShowSelectionModal(true);
        } else {
          setFarmerError('डायरेक्टरी में यह किसान नहीं मिला। कृपया नीचे विवरण भरें या नया किसान जोड़ें।');
        }
      } catch {
        // Ignore
      } finally {
        setIsLookingUp(false);
        setFarmerLookupDone(true);
      }
    },
    [farmerName]
  );

  const handleCodeBlur = useCallback(async () => {
    const code = farmerCode.trim();
    if (!code || farmerLookupDone) return;
    await findBatchFarmer(code);
  }, [farmerCode, farmerLookupDone, findBatchFarmer]);

  // ── Select Farmer from Directory Modal ────────────────────────────────────
  const handleSelectFarmer = async (farmer: Farmer) => {
    setShowSelectionModal(false);
    setShowBatchNameSuggestions(false);
    let current = farmer;
    const code = farmerCode.trim();

    // B. If selecting an existing farmer without a code, associate entered code
    if (!current.farmerCode && code) {
      try {
        current = await associateFarmerCode(current.id, code);
      } catch (e: any) {
        Alert.alert('कोड जोड़ने में त्रुटि', e.message);
      }
    }

    setSelectedFarmer(current);
    setFarmerCode(current.farmerCode || code);
    setFarmerName(current.name);
    setFatherName(current.fatherName || '');
    setFarmerLookupDone(true);
    setFarmerError('');
    setIsFarmerSectionExpanded(false);
    loadDirectoryFarmers();
    await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    qtyRef.current?.focus();
  };

  // ── Mismatch Modal Handlers ───────────────────────────────────────────────
  const handleMismatchSelectExisting = () => {
    if (!mismatchData) return;
    const { existingFarmer } = mismatchData;
    setShowMismatchModal(false);
    handleSelectFarmer(existingFarmer);
  };

  const handleMismatchUpdateExisting = () => {
    if (!mismatchData) return;
    const { existingFarmer } = mismatchData;
    setShowMismatchModal(false);
    setEditingFarmer(existingFarmer);
    setShowRegistrationModal(true);
  };

  const handleMismatchAddNewWithSameCode = () => {
    if (!mismatchData) return;
    const { enteredCode, enteredName } = mismatchData;
    setShowMismatchModal(false);
    setEditingFarmer(null);
    setRegistrationPrefill({
      code: enteredCode,
      name: enteredName,
      fatherName: fatherName || '',
    });
    setShowRegistrationModal(true);
  };

  const handleMismatchCancel = () => {
    setShowMismatchModal(false);
    setMismatchData(null);
  };

  // ── New Farmer Registration Handlers ──────────────────────────────────────
  const handleOpenNewFarmerRegistration = () => {
    setShowSelectionModal(false);
    setShowBatchNameSuggestions(false);
    setEditingFarmer(null);
    setRegistrationPrefill({
      code: farmerCode.trim() || undefined,
      name: farmerName.trim() || undefined,
      fatherName: fatherName.trim() || undefined,
    });
    setShowRegistrationModal(true);
  };

  const handleNewFarmerRegistered = (farmer: Farmer) => {
    setShowRegistrationModal(false);
    setShowBatchNameSuggestions(false);
    setEditingFarmer(null);
    setSelectedFarmer(farmer);
    setFarmerCode(farmer.farmerCode || farmerCode);
    setFarmerName(farmer.name);
    setFatherName(farmer.fatherName || '');
    setFarmerLookupDone(true);
    setFarmerError('');
    setIsFarmerSectionExpanded(false);
    loadDirectoryFarmers();
    qtyRef.current?.focus();
  };

  // ── Cane Owner Handlers for Slips ─────────────────────────────────────────
  const handleSelectCaneOwner = (farmer: Farmer) => {
    setSelectedCaneOwnerFarmer(farmer);
    setOwnerName(farmer.name);
    setShowOwnerNameSuggestions(false);
    setShowCaneOwnerPicker(false);
  };

  const handleNewCaneOwnerRegistered = (farmer: Farmer) => {
    setShowCaneOwnerRegModal(false);
    setEditingCaneOwner(null);
    setEditingCaneOwnerErrors(undefined);
    setShowOwnerNameSuggestions(false);
    setSelectedCaneOwnerFarmer(farmer);
    setOwnerName(farmer.name);
    loadDirectoryFarmers();
  };

  const applyRecentFarmer = (farmer: RecentFarmer) => {
    findBatchFarmer(farmer.farmer_code, farmer.name);
  };

  const handleResetFarmer = () => {
    setSelectedFarmer(null);
    setFarmerCode('');
    setFarmerName('');
    setFatherName('');
    setFarmerLookupDone(false);
    setFarmerError('');
    setIsFarmerSectionExpanded(true);
  };

  const validateFarmer = async (): Promise<Farmer | null> => {
    if (!farmerName.trim()) {
      setFarmerError('किसान का नाम आवश्यक है। कृपया सूची से किसान चुनें।');
      setIsFarmerSectionExpanded(true);
      return null;
    }
    if (!selectedFarmer) {
      setFarmerError('कृपया डायरेक्टरी से किसान चुनें या "+ नया किसान जोड़ें" दबाएं। केवल खोज नाम सहेजा नहीं जा सकता।');
      setIsFarmerSectionExpanded(true);
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      const matches = await lookupFarmersForParchi({
        farmerCode: farmerCode.trim() || undefined,
        name: farmerName.trim() || undefined,
      });
      if (matches.length > 0) {
        setMatchingFarmers(matches);
        setShowSelectionModal(true);
      } else {
        handleOpenNewFarmerRegistration();
      }
      return null;
    }

    const check = await validateFarmerForParchiSave(selectedFarmer.id, {
      name: farmerName,
      fatherName,
      farmerCode,
    });
    if (!check.valid || !check.farmer) {
      setFarmerError(check.message || 'चयनित किसान की अनिवार्य जानकारी अधूरी है।');
      setIsFarmerSectionExpanded(true);
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      Alert.alert(
        'किसान विवरण अधूरे हैं',
        check.message || 'कृपया किसान की सभी अनिवार्य जानकारी भरें।',
        [
          { text: 'रद्द करें', style: 'cancel' },
          {
            text: 'विवरण पूरा करें',
            onPress: () => {
              if (check.farmer) {
                setEditingFarmer(check.farmer);
                setEditingFarmerErrors(check.fieldErrors);
                setRegistrationPrefill({
                  code: farmerCode.trim() || check.farmer.farmerCode,
                  name: farmerName.trim() || check.farmer.name,
                  fatherName: fatherName.trim() || check.farmer.fatherName,
                });
                setShowRegistrationModal(true);
              }
            },
          },
        ]
      );
      return null;
    }

    setFarmerError('');
    return check.farmer;
  };

  const handleDateChange = (text: string) => {
    if (text.length < slipDate.length) {
      const stripped = text.endsWith('/') ? text.slice(0, -1) : text;
      setSlipDate(stripped);
      return;
    }
    setSlipDate(formatDateInput(text));
  };

  const validateDateForSeason = (date: string): string | null => {
    if (!isValidDate(date)) return 'कृपया सही तारीख दर्ज करें (DD/MM/YYYY)।';
    const [, m, y] = date.split('/');
    const yearParts = selectedSeason.split('-');
    if (yearParts[0] !== y && yearParts[1] !== y) {
      return `यह तारीख (${date}) वर्तमान सीजन (${selectedSeason}) के लिए मान्य नहीं है।`;
    }
    if (yearParts[0] === y && parseInt(m, 10) < 10) {
      return `यह महीना (${m}) इस सीजन से पहले का है।`;
    }
    if (yearParts[1] === y && parseInt(m, 10) >= 10) {
      return `यह महीना (${m}) अगले सीजन में आता है।`;
    }
    return null;
  };

  // ── Voice Input Parsing for Batch Mode ─────────────────────────────────────
  const voiceSessionId = useId();
  const isFocused = useIsFocused();

  useEffect(() => {
    if (!isFocused && isVoiceSessionOwner(voiceSessionId)) {
      stopVoiceSession(voiceSessionId);
      setIsVoiceListening(false);
      setActiveVoiceTarget(null);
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
    setActiveVoiceTarget(null);
  });
  useSpeechRecognitionEvent('result', event => {
    if (!isFocused || !isVoiceSessionOwner(voiceSessionId)) return;
    const text = event.results[0]?.transcript ?? '';
    if (!text) return;

    if (activeVoiceTarget === 'name') {
      const clean = sanitizeName(text);
      setFarmerName(clean);
      setFarmerError('');
      setShowBatchNameSuggestions(Boolean(clean.trim()));
      setVoiceToast(`नाम: "${clean}"`);
      setTimeout(() => setVoiceToast(null), 3000);
      return;
    }

    if (activeVoiceTarget === 'fatherName') {
      const clean = sanitizeName(text);
      setFatherName(clean);
      setFarmerError('');
      setVoiceToast(`पिता: "${clean}"`);
      setTimeout(() => setVoiceToast(null), 3000);
      return;
    }

    if (activeVoiceTarget === 'comment') {
      const clean = sanitizeComment(text);
      setComment(clean);
      setVoiceToast(`टिप्पणी: "${clean}"`);
      setTimeout(() => setVoiceToast(null), 3000);
      return;
    }

    // 1. Try to extract quantity (e.g. "40.60" or "40 क्विंटल" or "पैंतालीस")
    const qtyMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:क्विंटल|quintal)?/i);
    if (qtyMatch && qtyMatch[1]) {
      setQuantity(qtyMatch[1]);
    }

    // 2. Owner extraction
    const lowerText = text.toLowerCase();
    if (text.includes('मेरा') || text.includes('खुद') || lowerText.includes('my') || lowerText.includes('self')) {
      setOwnerType('self');
      setOwnerName('');
    } else if (text.includes('अन्य') || text.includes('दूसरे') || lowerText.includes('other')) {
      setOwnerType('other');
    }

    // 3. Date extraction
    if (text.includes('आज') || lowerText.includes('today')) {
      setSlipDate(todayFormatted());
    } else if (text.includes('कल') || lowerText.includes('yesterday')) {
      setSlipDate(yesterdayFormatted());
    }

    setVoiceToast(`सुना: "${text}"`);
    setTimeout(() => setVoiceToast(null), 3000);
  });
  useSpeechRecognitionEvent('error', () => {
    if (!isVoiceSessionOwner(voiceSessionId)) return;
    releaseVoiceSession(voiceSessionId);
    setIsVoiceListening(false);
    setActiveVoiceTarget(null);
  });

  const startVoiceForField = async (target: 'general' | 'name' | 'fatherName' | 'comment') => {
    if (isVoiceSessionOwner(voiceSessionId) && isVoiceListening && activeVoiceTarget === target) {
      stopVoiceSession(voiceSessionId);
      setIsVoiceListening(false);
      setActiveVoiceTarget(null);
      return;
    }
    try {
      const { granted } = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      if (!granted) {
        Alert.alert(
          'माइक्रोफ़ोन अनुमति आवश्यक है',
          'बोलकर दर्ज करने के लिए माइक्रोफ़ोन की अनुमति चाहिए। कृपया अपने फ़ोन की सेटिंग्स में जाकर Smart Kissan को माइक्रोफ़ोन अनुमति दें।'
        );
        return;
      }
      claimVoiceSession(voiceSessionId, () => {
        setIsVoiceListening(false);
        setActiveVoiceTarget(null);
      });
      setActiveVoiceTarget(target);
      setIsVoiceListening(true);
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      ExpoSpeechRecognitionModule.start({ lang: getVoiceLanguage(), interimResults: true });
    } catch (e) {
      console.warn('Voice recognition error:', e);
      releaseVoiceSession(voiceSessionId);
      setIsVoiceListening(false);
      setActiveVoiceTarget(null);
    }
  };

  const handleToggleVoice = () => startVoiceForField('general');

  // ── Add or Update Slip ─────────────────────────────────────────────────────
  const handleAddSlip = async () => {
    const validBatchFarmer = await validateFarmer();
    if (!validBatchFarmer) return;

    const dateErr = validateDateForSeason(slipDate);
    if (dateErr) {
      Alert.alert('तारीख त्रुटि', dateErr);
      return;
    }

    if (!ownerType) {
      Alert.alert('मालिक चुनें', 'कृपया गन्ना मालिक का विकल्प चुनें।');
      return;
    }
    if (ownerType === 'other' && !selectedCaneOwnerFarmer) {
      Alert.alert(
        'गन्ना मालिक चुनें',
        ownerName.trim()
          ? 'कृपया डायरेक्टरी से गन्ना मालिक चुनें या नया गन्ना मालिक जोड़ें। केवल लिखा गया नाम जोड़ा नहीं जा सकता।'
          : 'कृपया डायरेक्टरी से गन्ना मालिक चुनें या नया गन्ना मालिक जोड़ें।',
        [
          { text: 'रद्द करें', style: 'cancel' },
          { text: 'डायरेक्टरी से चुनें', onPress: () => setShowCaneOwnerPicker(true) },
          {
            text: '+ नया जोड़ें',
            onPress: () => {
              setEditingCaneOwner(null);
              setEditingCaneOwnerErrors(undefined);
              setShowCaneOwnerRegModal(true);
            },
          },
        ]
      );
      return;
    }

    let validCaneOwner = selectedCaneOwnerFarmer;
    if (ownerType === 'other' && selectedCaneOwnerFarmer) {
      const coCheck = await validateFarmerForParchiSave(selectedCaneOwnerFarmer.id);
      if (!coCheck.valid || !coCheck.farmer) {
        Alert.alert(
          'गन्ना मालिक विवरण अधूरे हैं',
          coCheck.message || 'कृपया गन्ना मालिक की सभी अनिवार्य जानकारी भरें।',
          [
            { text: 'रद्द करें', style: 'cancel' },
            {
              text: 'विवरण पूरा करें',
              onPress: () => {
                if (coCheck.farmer) {
                  setEditingCaneOwner(coCheck.farmer);
                  setEditingCaneOwnerErrors(coCheck.fieldErrors);
                  setShowCaneOwnerRegModal(true);
                }
              },
            },
          ]
        );
        return;
      }
      validCaneOwner = coCheck.farmer;
    }

    const finalOwner = ownerType === 'self'
      ? 'मेरा गन्ना'
      : validCaneOwner!.name;

    const caneOwnerFarmerId = ownerType === 'self'
      ? (loggedInUserFarmerId || undefined)
      : validCaneOwner?.id;

    const qty = parseFloat(quantity);
    if (!quantity.trim() || isNaN(qty) || qty <= 0) {
      Alert.alert('मात्रा त्रुटि', 'कृपया सही मात्रा दर्ज करें (0 से अधिक संख्या)।');
      return;
    }

    // Duplicate check (UUID-aware)
    const dup = await checkDuplicate(farmerName.trim(), slipDate, undefined, validBatchFarmer.id);
    const alreadyInBatch = stagedSlips.some(
      s => s.id !== editingSlipId && s.date === slipDate && s.caneOwner === finalOwner
    );

    const applyAddOrUpdate = () => {
      if (editingSlipId) {
        setStagedSlips(prev =>
          prev.map(s =>
            s.id === editingSlipId
              ? {
                  ...s,
                  date: slipDate,
                  caneOwner: finalOwner,
                  caneOwnerFarmerId,
                  quantity: quantity.trim(),
                  comment: comment.trim(),
                }
              : s
          )
        );
        setEditingSlipId(null);
      } else {
        setStagedSlips(prev => [
          ...prev,
          {
            id: localId(),
            date: slipDate,
            caneOwner: finalOwner,
            caneOwnerFarmerId,
            quantity: quantity.trim(),
            comment: comment.trim(),
          },
        ]);
      }

      // Reset sub-form
      setSlipDate(todayFormatted());
      setOwnerType('self');
      setOwnerName('');
      setSelectedCaneOwnerFarmer(null);
      setQuantity('');
      setComment('');
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    };

    if (dup || alreadyInBatch) {
      const why = dup
        ? `किसान "${farmerName.trim()}" का ${slipDate} को रिकॉर्ड पहले से मौजूद है।`
        : `इस बैच में ${slipDate} की पर्ची पहले से जोड़ी गई है।`;
      Alert.alert('डुप्लीकेट पर्ची की चेतावनी', `${why}\nक्या आप फिर भी इसे जोड़ना चाहते हैं?`, [
        { text: 'रद्द करें', style: 'cancel' },
        { text: editingSlipId ? 'अपडेट करें' : 'फिर भी जोड़ें', onPress: applyAddOrUpdate },
      ]);
    } else {
      applyAddOrUpdate();
    }
  };

  const handleEditSlip = (slip: BatchSlipItem) => {
    setEditingSlipId(slip.id);
    setSlipDate(slip.date);
    if (slip.caneOwner === 'मेरा गन्ना') {
      setOwnerType('self');
      setOwnerName('');
      setSelectedCaneOwnerFarmer(null);
    } else {
      setOwnerType('other');
      setOwnerName(slip.caneOwner);
      if (slip.caneOwnerFarmerId) {
        getAllFarmers().then(allF => {
          const found = allF.find(f => f.id === slip.caneOwnerFarmerId);
          if (found) setSelectedCaneOwnerFarmer(found);
        }).catch(() => {});
      }
    }
    setQuantity(slip.quantity);
    setComment(slip.comment || '');
    scrollRef.current?.scrollTo({ y: 350, animated: true });
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  };

  const removeSlip = (id: string) => {
    setStagedSlips(prev => prev.filter(s => s.id !== id));
    if (editingSlipId === id) {
      setEditingSlipId(null);
      setQuantity('');
      setComment('');
      setSelectedCaneOwnerFarmer(null);
    }
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
  };

  // ── Submit All Staged Slips ────────────────────────────────────────────────
  const handleSubmitAll = async () => {
    if (isSubmittingRef.current || isSubmitting) return;
    isSubmittingRef.current = true;
    try {
      const validBatchFarmer = await validateFarmer();
      if (!validBatchFarmer) return;
      if (stagedSlips.length === 0) {
        Alert.alert('कोई पर्ची नहीं', 'पहले कम से कम एक पर्ची जोड़ें।');
        return;
      }

      setIsSubmitting(true);
    try {
      const fid = validBatchFarmer.id;

      const preparedSlips = [];
      for (const s of stagedSlips) {
        let coFid = s.caneOwnerFarmerId;
        if (s.caneOwner === 'मेरा गन्ना') {
          coFid = loggedInUserFarmerId || undefined;
        } else {
          if (!coFid) {
            throw new Error(`गन्ना मालिक "${s.caneOwner}" डायरेक्टरी से चयनित नहीं है। कृपया पर्ची संपादित करके सही मालिक चुनें।`);
          }
          const coCheck = await validateFarmerForParchiSave(coFid);
          if (!coCheck.valid) {
            throw new Error(coCheck.message || `गन्ना मालिक "${s.caneOwner}" का विवरण अधूरा है।`);
          }
        }
        preparedSlips.push({
          date: s.date,
          caneOwner: s.caneOwner,
          caneOwnerFarmerId: coFid,
          quantity: parseFloat(s.quantity),
          comment: s.comment,
        });
      }

      const savedTickets = await saveBatchTickets({
        farmer_code: farmerCode.trim() || validBatchFarmer.farmerCode || '',
        farmerId: fid,
        parchiFarmerId: fid,
        name: farmerName.trim(),
        fatherName: fatherName.trim(),
        slips: preparedSlips,
      });

      if (Array.isArray(savedTickets)) {
        savedTickets.forEach(t => enqueueSave(t.id, t.seasonId).catch(() => {}));
      }

      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setSavedSuccess(true);

      // Reset
      setSelectedFarmer(null);
      setSelectedCaneOwnerFarmer(null);
      setFarmerCode('');
      setFarmerName('');
      setFatherName('');
      setFarmerLookupDone(false);
      setFarmerError('');
      setIsFarmerSectionExpanded(true);
      setStagedSlips([]);
      setSlipDate(todayFormatted());
      setOwnerType('self');
      setOwnerName('');
      setQuantity('');
      setComment('');
      setEditingSlipId(null);
      await loadRecentFarmers();

      setTimeout(() => {
        setSavedSuccess(false);
        onSaved();
      }, 2000);
    } catch (e: any) {
      const msg = e instanceof Error ? e.message : 'सेव करने में समस्या। पुनः प्रयास करें।';
      Alert.alert('त्रुटि', msg);
    } finally {
      setIsSubmitting(false);
    }
    } finally {
      isSubmittingRef.current = false;
    }
  };

  const totalQty = useMemo(
    () => stagedSlips.reduce((s, slip) => s + (parseFloat(slip.quantity) || 0), 0),
    [stagedSlips]
  );
  const avgQty = useMemo(
    () => (stagedSlips.length > 0 ? totalQty / stagedSlips.length : 0),
    [stagedSlips, totalQty]
  );

  const isFarmerSelected = Boolean(
    (selectedFarmer || farmerCode.trim()) && farmerName.trim() && !isFarmerSectionExpanded
  );

  return (
    <ScrollView
      ref={scrollRef}
      style={styles.container}
      contentContainerStyle={[
        styles.content,
        { paddingBottom: keyboardHeight > 0 ? keyboardHeight + 80 : 60 },
      ]}
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets={Platform.OS === 'ios'}
      showsVerticalScrollIndicator={false}
      onTouchStart={handleScreenTouchStart}
    >
      {/* Success Notification Banner */}
      {savedSuccess && (
        <View style={styles.successBanner}>
          <Ionicons name="checkmark-circle" size={22} color="#FFFFFF" />
          <Text style={styles.successText}>सभी पर्चियां सफलतापूर्वक सेव हो गईं!</Text>
        </View>
      )}

      {/* Voice feedback toast */}
      {voiceToast && (
        <View style={styles.voiceToast}>
          <Ionicons name="mic" size={16} color="#78350F" />
          <Text style={styles.voiceToastText}>{voiceToast}</Text>
        </View>
      )}

      {/* ── 1. FARMER MASTER SECTION ── */}
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <View style={styles.cardHeaderLeft}>
            <View style={styles.farmerIconCircle}>
              <Ionicons name="person" size={16} color="#15803D" />
            </View>
            <Text style={styles.cardTitle}>किसान विवरण (एक बार चुनें)</Text>
          </View>
          {isFarmerSelected ? (
            <TouchableOpacity onPress={handleResetFarmer} style={styles.changeBtn}>
              <Ionicons name="swap-horizontal" size={14} color="#15803D" />
              <Text style={styles.changeBtnText}>बदलें</Text>
            </TouchableOpacity>
          ) : (
            <View style={styles.badgeRequired}>
              <Text style={styles.badgeRequiredText}>अनिवार्य</Text>
            </View>
          )}
        </View>

        {isFarmerSelected ? (
          /* Verified Farmer Display (Matching Stitch design) */
          <View style={styles.verifiedFarmerRow}>
            <View style={styles.verifiedFarmerLeft}>
              <View style={styles.verifiedNameRow}>
                <Text style={styles.verifiedFarmerName}>{farmerName}</Text>
                {selectedFarmer ? (
                  <IdentityStatusBadge status={selectedFarmer.identityStatus} />
                ) : (
                  <View style={styles.verifiedBadge}>
                    <Ionicons name="checkmark-circle" size={12} color="#15803D" />
                    <Text style={styles.verifiedBadgeText}>सत्यापित</Text>
                  </View>
                )}
              </View>
              <Text style={styles.verifiedFatherText}>पिता: {fatherName || '—'}</Text>
            </View>
            <View style={styles.sattaCodeBox}>
              <Text style={styles.sattaCodeLabel}>
                {farmerCode.trim() ? 'सट्टा कोड' : 'मोबाइल'}
              </Text>
              <Text style={styles.sattaCodeValue}>
                {farmerCode.trim() || selectedFarmer?.mobileNumber || '—'}
              </Text>
            </View>
          </View>
        ) : (
          /* Farmer Entry & Recent Selection */
          <View>
            <View style={styles.inputRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.inputLabel}>किसान कोड</Text>
                <View style={{ position: 'relative', justifyContent: 'center' }}>
                  <TextInput
                    style={[styles.inputBox, { paddingRight: 64 }]}
                    value={farmerCode}
                    onChangeText={v => {
                      const cleaned = sanitizeFarmerCode(v);
                      setFarmerCode(cleaned);
                      setSelectedFarmer(prev =>
                        prev && (prev.farmerCode || '').toLowerCase() === cleaned.trim().toLowerCase()
                          ? prev
                          : null
                      );
                      setFarmerLookupDone(false);
                      setFarmerError('');
                    }}
                    onBlur={handleCodeBlur}
                    placeholder="उदा: F-105"
                    placeholderTextColor="#9CA3AF"
                    maxLength={20}
                  />
                  <View style={{ position: 'absolute', right: 6, flexDirection: 'row', alignItems: 'center', gap: 2 }}>
                    <TouchableOpacity
                      style={{ padding: 4 }}
                      onPress={() => findBatchFarmer(farmerCode)}
                      activeOpacity={0.7}
                    >
                      <Ionicons name="search" size={17} color="#15803D" />
                    </TouchableOpacity>
                    <VoiceMicButton
                      variant="compact"
                      size={14}
                      onResult={t => {
                        const code = sanitizeFarmerCode(t);
                        setFarmerCode(code);
                        setFarmerLookupDone(false);
                        setFarmerError('');
                      }}
                    />
                  </View>
                </View>
                {isLookingUp && (
                  <View style={styles.lookupRow}>
                    <ActivityIndicator size="small" color="#1B5E20" />
                    <Text style={styles.lookupText}>खोज रहे हैं...</Text>
                  </View>
                )}
              </View>

              <View
                style={{ flex: 1.5, marginLeft: 10 }}
                onTouchStart={markBatchTouchInside}
              >
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                  <Text style={styles.inputLabel}>किसान का नाम</Text>
                  <TouchableOpacity
                    style={[
                      styles.smallFieldMic,
                      isVoiceListening && activeVoiceTarget === 'name' && styles.smallFieldMicActive,
                    ]}
                    onPressIn={markBatchTouchInside}
                    onPress={() => startVoiceForField('name')}
                    activeOpacity={0.7}
                  >
                    <Ionicons
                      name="mic"
                      size={13}
                      color={isVoiceListening && activeVoiceTarget === 'name' ? '#FFFFFF' : '#15803D'}
                    />
                  </TouchableOpacity>
                </View>
                <TextInput
                  style={styles.inputBox}
                  value={farmerName}
                  onChangeText={v => {
                    const cleaned = sanitizeName(v);
                    setFarmerName(cleaned);
                    setSelectedFarmer(null);
                    setFarmerError('');
                    setShowBatchNameSuggestions(Boolean(cleaned.trim()));
                  }}
                  onFocus={() => {
                    markBatchTouchInside();
                    if (farmerName.trim() && !selectedFarmer) {
                      setShowBatchNameSuggestions(true);
                    }
                  }}
                  onBlur={() => {
                    setTimeout(() => {
                      if (!suppressBatchTouchRef.current) {
                        clearUnselectedBatchInput();
                      }
                    }, 160);
                  }}
                  placeholder="नाम दर्ज करें"
                  placeholderTextColor="#9CA3AF"
                  maxLength={50}
                />
              </View>
            </View>

            <FarmerNameSuggestionList
              visible={showBatchNameSuggestions}
              query={farmerName}
              farmers={allDirectoryFarmers}
              onInteractionStart={markBatchTouchInside}
              onSelect={handleSelectFarmer}
              onAddNew={handleOpenNewFarmerRegistration}
              onClose={() => clearUnselectedBatchInput()}
              addNewLabel="+ नया किसान जोड़ें"
            />

            <View style={{ marginTop: 10 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                <Text style={styles.inputLabel}>पिता का नाम</Text>
                <TouchableOpacity
                  style={[
                    styles.smallFieldMic,
                    isVoiceListening && activeVoiceTarget === 'fatherName' && styles.smallFieldMicActive,
                  ]}
                  onPress={() => startVoiceForField('fatherName')}
                  activeOpacity={0.7}
                >
                  <Ionicons
                    name="mic"
                    size={13}
                    color={isVoiceListening && activeVoiceTarget === 'fatherName' ? '#FFFFFF' : '#15803D'}
                  />
                </TouchableOpacity>
              </View>
              <TextInput
                style={styles.inputBox}
                value={fatherName}
                onChangeText={v => {
                  setFatherName(sanitizeName(v));
                  setFarmerError('');
                }}
                placeholder="पिता का नाम"
                placeholderTextColor="#9CA3AF"
                maxLength={50}
              />
            </View>

            {!!farmerError && (
              <View style={[styles.errorBox, { flexDirection: 'column', alignItems: 'flex-start' }]}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Ionicons name="warning-outline" size={14} color="#DC2626" />
                  <Text style={[styles.errorText, { flex: 1 }]}>{farmerError}</Text>
                </View>
                <TouchableOpacity
                  style={{ marginTop: 6, marginLeft: 20 }}
                  onPress={handleOpenNewFarmerRegistration}
                  activeOpacity={0.7}
                >
                  <Text style={{ fontSize: 13, fontWeight: '700', color: '#15803D' }}>
                    + नया किसान पंजीकृत करें
                  </Text>
                </TouchableOpacity>
              </View>
            )}

            {/* Recent Farmers Shortcuts */}
            {recentFarmers.length > 0 && (
              <View style={{ marginTop: 12 }}>
                <Text style={styles.recentLabel}>हाल के किसान:</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 6 }}>
                  {recentFarmers.map(f => (
                    <TouchableOpacity
                      key={f.farmer_code}
                      style={styles.recentChip}
                      onPress={() => applyRecentFarmer(f)}
                      activeOpacity={0.7}
                    >
                      <Text style={styles.recentChipCode}>{f.farmer_code}</Text>
                      <Text style={styles.recentChipName} numberOfLines={1}>
                        {f.name}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>
              </View>
            )}
          </View>
        )}
      </View>



      {/* ── 3. ENTERED PARCHIS LIST ("दर्ज पर्चियां") ── */}
      {stagedSlips.length > 0 && (
        <View style={{ marginBottom: 16 }}>
          <View style={styles.sectionHeaderRow}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text style={styles.sectionTitle}>दर्ज पर्चियां</Text>
              <View style={styles.slipCountBadge}>
                <Text style={styles.slipCountBadgeText}>{stagedSlips.length} पर्ची जोड़ी गई</Text>
              </View>
            </View>
            <Text style={styles.seasonText}>सीजन: {selectedSeason}</Text>
          </View>

          {stagedSlips.map((slip, idx) => (
            <View key={slip.id} style={styles.stagedCard}>
              <View style={styles.stagedCardTop}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <View style={styles.slipNumPill}>
                    <Text style={styles.slipNumPillText}>पर्ची #{idx + 1}</Text>
                  </View>
                  <View style={styles.dateDisplay}>
                    <Ionicons name="calendar-outline" size={13} color="#4B5563" />
                    <Text style={styles.dateDisplayText}>{slip.date}</Text>
                  </View>
                </View>

                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <TouchableOpacity
                    onPress={() => handleEditSlip(slip)}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    <Ionicons name="create-outline" size={18} color="#4B5563" />
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => removeSlip(slip.id)}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    <Ionicons name="trash-outline" size={18} color="#DC2626" />
                  </TouchableOpacity>
                </View>
              </View>

              <View style={styles.stagedCardBottom}>
                <View>
                  <Text style={styles.weightLabel}>तौल (वजन)</Text>
                  <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 4 }}>
                    <Text style={styles.weightValue}>
                      {parseFloat(slip.quantity).toFixed(2)}
                    </Text>
                    <Text style={styles.weightUnit}>क्विंटल</Text>
                  </View>
                </View>

                <View
                  style={[
                    styles.ownerBadge,
                    slip.caneOwner === 'मेरा गन्ना'
                      ? styles.ownerBadgeMera
                      : styles.ownerBadgeOther,
                  ]}
                >
                  <Ionicons
                    name={slip.caneOwner === 'मेरा गन्ना' ? 'leaf-outline' : 'people-outline'}
                    size={13}
                    color={slip.caneOwner === 'मेरा गन्ना' ? '#15803D' : '#92400E'}
                  />
                  <Text
                    style={[
                      styles.ownerBadgeText,
                      slip.caneOwner === 'मेरा गन्ना'
                        ? styles.ownerBadgeTextMera
                        : styles.ownerBadgeTextOther,
                    ]}
                  >
                    {slip.caneOwner}
                  </Text>
                </View>
              </View>
            </View>
          ))}
        </View>
      )}

      {/* ── 4. SUB-FORM TO ADD NEXT SLIP ── */}
      <View style={[styles.card, editingSlipId ? styles.cardEditing : null]}>
        <View style={styles.cardHeader}>
          <View style={styles.cardHeaderLeft}>
            <Ionicons
              name={editingSlipId ? 'create-outline' : 'add-circle-outline'}
              size={18}
              color={editingSlipId ? '#D97706' : '#15803D'}
            />
            <Text style={styles.cardTitle}>
              {editingSlipId ? 'पर्ची विवरण अपडेट करें' : `पर्ची #${stagedSlips.length + 1} का विवरण`}
            </Text>
          </View>
          {editingSlipId && (
            <TouchableOpacity onPress={() => setEditingSlipId(null)}>
              <Text style={{ fontSize: 12, color: '#DC2626', fontWeight: '700' }}>रद्द करें</Text>
            </TouchableOpacity>
          )}
        </View>

        {/* Date Row with Shortcuts */}
        <View style={{ marginBottom: 12 }}>
          <View style={styles.labelRow}>
            <Text style={styles.inputLabel}>तारीख</Text>
            <View style={styles.dateShortcuts}>
              <TouchableOpacity
                style={[styles.dateChip, slipDate === todayFormatted() && styles.dateChipActive]}
                onPress={() => setSlipDate(todayFormatted())}
              >
                <Text style={[styles.dateChipText, slipDate === todayFormatted() && styles.dateChipTextActive]}>
                  ✓ आज
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.dateChip, slipDate === yesterdayFormatted() && styles.dateChipActive]}
                onPress={() => setSlipDate(yesterdayFormatted())}
              >
                <Text style={[styles.dateChipText, slipDate === yesterdayFormatted() && styles.dateChipTextActive]}>
                  कल
                </Text>
              </TouchableOpacity>
            </View>
          </View>
          <View style={styles.dateInputWrapper}>
            <TextInput
              style={styles.dateInput}
              value={slipDate}
              onChangeText={handleDateChange}
              placeholder="DD/MM/YYYY"
              placeholderTextColor="#9CA3AF"
              keyboardType="numeric"
              maxLength={10}
            />
            <VoiceMicButton
              variant="compact"
              onResult={t => {
                const parsed = parseVoiceDate(t);
                if (parsed) setSlipDate(parsed);
              }}
            />
            <Ionicons name="calendar-outline" size={18} color="#6B7280" style={{ marginLeft: 8 }} />
          </View>
        </View>

        {/* Cane Owner Toggle */}
        <View style={{ marginBottom: 12 }}>
          <Text style={styles.inputLabel}>गन्ना किसका है?</Text>
          <View style={styles.ownerToggleRow}>
            <TouchableOpacity
              style={[styles.ownerToggleBtn, ownerType === 'self' && styles.ownerToggleBtnActive]}
              onPress={() => {
                setOwnerType('self');
                setOwnerName('');
              }}
              activeOpacity={0.8}
            >
              <Ionicons
                name="leaf-outline"
                size={16}
                color={ownerType === 'self' ? '#15803D' : '#6B7280'}
              />
              <Text style={[styles.ownerToggleText, ownerType === 'self' && styles.ownerToggleTextActive]}>
                🌾 मेरा गन्ना
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.ownerToggleBtn, ownerType === 'other' && styles.ownerToggleBtnActive]}
              onPress={() => setOwnerType('other')}
              activeOpacity={0.8}
            >
              <Ionicons
                name="people-outline"
                size={16}
                color={ownerType === 'other' ? '#15803D' : '#6B7280'}
              />
              <Text style={[styles.ownerToggleText, ownerType === 'other' && styles.ownerToggleTextActive]}>
                👥 किसी अन्य का
              </Text>
            </TouchableOpacity>
          </View>

          {ownerType === 'other' && (
            <View style={{ marginTop: 8 }}>
              {selectedCaneOwnerFarmer ? (
                <View style={styles.selectedOwnerCard}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <Ionicons name="person-circle" size={20} color="#15803D" />
                      <Text style={styles.selectedOwnerName}>{selectedCaneOwnerFarmer.name}</Text>
                    </View>
                    <IdentityStatusBadge status={selectedCaneOwnerFarmer.identityStatus} />
                  </View>
                  <View style={styles.selectedOwnerSubRow}>
                    {Boolean(selectedCaneOwnerFarmer.fatherName) && (
                      <Text style={styles.selectedOwnerDetail}>पिता: {selectedCaneOwnerFarmer.fatherName}</Text>
                    )}
                    {Boolean(selectedCaneOwnerFarmer.farmerCode) && (
                      <Text style={styles.selectedOwnerDetail}>कोड: #{selectedCaneOwnerFarmer.farmerCode}</Text>
                    )}
                  </View>
                  <TouchableOpacity
                    style={styles.changeOwnerBtn}
                    onPress={() => setShowCaneOwnerPicker(true)}
                    activeOpacity={0.8}
                  >
                    <Ionicons name="swap-horizontal" size={13} color="#15803D" />
                    <Text style={styles.changeOwnerBtnText}>दूसरा मालिक चुनें</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <>
                  <TouchableOpacity
                    style={styles.pickOwnerBtn}
                    onPress={() => setShowCaneOwnerPicker(true)}
                    activeOpacity={0.8}
                  >
                    <Ionicons name="people-circle-outline" size={18} color="#15803D" />
                    <Text style={styles.pickOwnerBtnText}>डायरेक्टरी से गन्ना मालिक चुनें</Text>
                  </TouchableOpacity>

                  <View
                    style={{ flexDirection: 'row', alignItems: 'center', marginTop: 8, gap: 6 }}
                    onTouchStart={markOwnerTouchInside}
                  >
                    <TextInput
                      style={[styles.inputBox, { flex: 1 }]}
                      value={ownerName}
                      onChangeText={v => {
                        const cleaned = sanitizeName(v);
                        setOwnerName(cleaned);
                        setShowOwnerNameSuggestions(Boolean(cleaned.trim()));
                      }}
                      onFocus={() => {
                        markOwnerTouchInside();
                        if (ownerName.trim()) setShowOwnerNameSuggestions(true);
                      }}
                      onBlur={() => {
                        setTimeout(() => {
                          if (!suppressOwnerTouchRef.current) {
                            clearUnselectedOwnerInput();
                          }
                        }, 160);
                      }}
                      placeholder="या मालिक का नाम लिखें"
                      placeholderTextColor="#9CA3AF"
                      maxLength={50}
                    />
                    <VoiceMicButton
                      onPressIn={markOwnerTouchInside}
                      onResult={t => {
                        const cleaned = sanitizeName(t);
                        setOwnerName(cleaned);
                        setShowOwnerNameSuggestions(Boolean(cleaned.trim()));
                      }}
                    />
                  </View>

                  <FarmerNameSuggestionList
                    visible={showOwnerNameSuggestions}
                    query={ownerName}
                    farmers={allDirectoryFarmers}
                    onInteractionStart={markOwnerTouchInside}
                    onSelect={handleSelectCaneOwner}
                    onAddNew={() => {
                      setShowOwnerNameSuggestions(false);
                      setShowCaneOwnerRegModal(true);
                    }}
                    onClose={() => clearUnselectedOwnerInput()}
                    addNewLabel="+ नया गन्ना मालिक जोड़ें"
                  />
                </>
              )}
            </View>
          )}
        </View>

        {/* Quantity (Weight) */}
        <View style={{ marginBottom: 12 }}>
          <Text style={styles.inputLabel}>तौल / वजन (क्विंटल)</Text>
          <View style={styles.qtyInputWrapper}>
            <TextInput
              ref={qtyRef}
              style={styles.qtyInput}
              value={quantity}
              onChangeText={v => setQuantity(sanitizeQuantity(v))}
              placeholder="00.00"
              placeholderTextColor="#9CA3AF"
              keyboardType="decimal-pad"
              maxLength={8}
            />
            <Text style={styles.qtyUnitSuffix}>क्विंटल</Text>
            <VoiceMicButton
              variant="compact"
              style={{ marginLeft: 8 }}
              onResult={t => {
                const num = parseVoiceNumber(t);
                if (num) setQuantity(sanitizeQuantity(num));
              }}
            />
          </View>
        </View>

        {/* Optional Comment */}
        <View style={{ marginBottom: 16 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
            <Text style={styles.inputLabel}>टिप्पणी (वैकल्पिक)</Text>
            <TouchableOpacity
              style={[
                styles.smallFieldMic,
                isVoiceListening && activeVoiceTarget === 'comment' && styles.smallFieldMicActive,
              ]}
              onPress={() => startVoiceForField('comment')}
              activeOpacity={0.7}
            >
              <Ionicons
                name="mic"
                size={13}
                color={isVoiceListening && activeVoiceTarget === 'comment' ? '#FFFFFF' : '#15803D'}
              />
            </TouchableOpacity>
          </View>
          <TextInput
            style={[styles.inputBox, { height: 42 }]}
            value={comment}
            onChangeText={v => setComment(sanitizeComment(v))}
            placeholder="कोई नोट..."
            placeholderTextColor="#9CA3AF"
            maxLength={200}
          />
        </View>

        {/* Add Next Parchi Button (Styled like Stitch reference) */}
        <TouchableOpacity style={styles.addSlipBtn} onPress={handleAddSlip} activeOpacity={0.85}>
          <Ionicons name="add-circle-outline" size={20} color="#1E40AF" />
          <Text style={styles.addSlipBtnText}>
            {editingSlipId ? '✓ पर्ची अपडेट करें' : `+ अगली पर्ची जोड़ें (#${stagedSlips.length + 1})`}
          </Text>
        </TouchableOpacity>
        <View style={styles.addSlipFooterRow}>
          <Text style={styles.addSlipFooterLeft}>⚡ त्वरित प्रविष्टि: तारीख, वजन, मालिक</Text>
          <Text style={styles.addSlipFooterRight}>1-क्लिक सेव</Text>
        </View>
      </View>

      {/* ── 5. BATCH SUMMARY CARD ── */}
      {stagedSlips.length > 0 && (
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <View style={styles.cardHeaderLeft}>
              <Ionicons name="receipt-outline" size={18} color="#15803D" />
              <Text style={styles.cardTitle}>बैच सारांश (Summary)</Text>
            </View>
            <View style={styles.badgeReady}>
              <Text style={styles.badgeReadyText}>तैयार</Text>
            </View>
          </View>

          <View style={styles.summaryGrid}>
            <View style={styles.summaryBox}>
              <Text style={styles.summaryLabel}>कुल पर्चियां</Text>
              <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 4 }}>
                <Text style={styles.summaryValueBlack}>{stagedSlips.length}</Text>
                <Text style={styles.summaryUnit}> पर्ची</Text>
              </View>
            </View>

            <View style={styles.summaryBox}>
              <Text style={styles.summaryLabel}>कुल तौल (Gross)</Text>
              <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 4 }}>
                <Text style={styles.summaryValueGreen}>{totalQty.toFixed(2)}</Text>
                <Text style={styles.summaryUnit}> क्विं.</Text>
              </View>
            </View>
          </View>

          <View style={styles.avgRow}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Ionicons name="calculator-outline" size={16} color="#4B5563" />
              <Text style={styles.avgLabel}>औसत तौल प्रति पर्ची:</Text>
            </View>
            <Text style={styles.avgValue}>{avgQty.toFixed(2)} क्विंटल</Text>
          </View>
        </View>
      )}

      {/* ── 6. PRIMARY SAVE ALL BUTTON ── */}
      {stagedSlips.length > 0 && (
        <View style={{ marginTop: 6, marginBottom: 20 }}>
          <TouchableOpacity
            style={[styles.saveAllBtn, isSubmitting && styles.saveAllBtnDisabled]}
            onPress={handleSubmitAll}
            disabled={isSubmitting}
            activeOpacity={0.85}
          >
            {isSubmitting ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <ActivityIndicator color="#FFFFFF" size="small" />
                <Text style={styles.saveAllBtnText}>बैच पर्चियां सुरक्षित हो रही हैं...</Text>
              </View>
            ) : (
              <>
                <Ionicons name="checkmark-circle-outline" size={22} color="#FFFFFF" />
                <Text style={styles.saveAllBtnText}>
                  ✓ सभी पर्चियां सेव करें ({stagedSlips.length} पर्चियां)
                </Text>
              </>
            )}
          </TouchableOpacity>

          <View style={styles.offlineIndicatorRow}>
            <Ionicons name="wifi-outline" size={13} color="#15803D" />
            <Text style={styles.offlineIndicatorText}>
              ऑफ़लाइन मोड सक्रिय • स्वतः सिंक होगा
            </Text>
          </View>
        </View>
      )}

      {/* ── 1. Header Farmer Selection Modal ── */}
      <FarmerSelectionModal
        visible={showSelectionModal}
        farmers={matchingFarmers}
        searchedCode={farmerCode}
        searchedName={farmerName}
        onSelect={handleSelectFarmer}
        onAddNew={handleOpenNewFarmerRegistration}
        onClose={() => setShowSelectionModal(false)}
      />

      {/* ── 2. Farmer Name/Code Mismatch Modal ── */}
      {mismatchData && (
        <FarmerMismatchModal
          visible={showMismatchModal}
          enteredName={mismatchData.enteredName}
          enteredCode={mismatchData.enteredCode}
          existingFarmer={mismatchData.existingFarmer}
          onSelectExistingAndCorrectParchi={handleMismatchSelectExisting}
          onUpdateExistingFarmer={handleMismatchUpdateExisting}
          onAddNewFarmerWithSameCode={handleMismatchAddNewWithSameCode}
          onCancel={handleMismatchCancel}
        />
      )}

      {/* ── 3. Farmer Registration / Edit Modal ── */}
      <FarmerRegistrationModal
        visible={showRegistrationModal}
        prefillCode={registrationPrefill.code}
        prefillName={registrationPrefill.name}
        prefillFatherName={registrationPrefill.fatherName}
        existingFarmerToEdit={editingFarmer}
        initialErrors={editingFarmerErrors}
        onSuccess={handleNewFarmerRegistered}
        onClose={() => {
          setShowRegistrationModal(false);
          setEditingFarmer(null);
          setEditingFarmerErrors(undefined);
        }}
      />

      {/* ── 4. Cane Owner Picker Modal ── */}
      <CaneOwnerPickerModal
        visible={showCaneOwnerPicker}
        initialSearchQuery={ownerName.trim()}
        onSelect={handleSelectCaneOwner}
        onAddNew={() => {
          setShowCaneOwnerPicker(false);
          setEditingCaneOwner(null);
          setEditingCaneOwnerErrors(undefined);
          setShowCaneOwnerRegModal(true);
        }}
        onClose={() => setShowCaneOwnerPicker(false)}
      />

      {/* ── 5. Cane Owner Registration Modal ── */}
      <FarmerRegistrationModal
        visible={showCaneOwnerRegModal}
        prefillName={ownerName.trim() || undefined}
        existingFarmerToEdit={editingCaneOwner}
        initialErrors={editingCaneOwnerErrors}
        isCaneOwnerMode={true}
        onSuccess={handleNewCaneOwnerRegistered}
        onClose={() => {
          setShowCaneOwnerRegModal(false);
          setEditingCaneOwner(null);
          setEditingCaneOwnerErrors(undefined);
        }}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F8FAF6',
  },
  content: {
    paddingHorizontal: 16,
    paddingTop: 12,
  },
  successBanner: {
    backgroundColor: '#15803D',
    borderRadius: 14,
    paddingVertical: 14,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 16,
    ...Shadows.md,
  },
  successText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
  voiceToast: {
    backgroundColor: '#FEF3C7',
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#FDE68A',
  },
  voiceToastText: {
    fontSize: 12,
    color: '#78350F',
    fontWeight: '700',
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    padding: 16,
    marginBottom: 16,
    ...Shadows.sm,
  },
  cardEditing: {
    borderColor: '#F59E0B',
    borderWidth: 1.5,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  cardHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  farmerIconCircle: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#DCFCE7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#111827',
  },
  changeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: '#DCFCE7',
  },
  changeBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#15803D',
  },
  badgeRequired: {
    backgroundColor: '#EFF6FF',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  badgeRequiredText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#1D4ED8',
  },
  verifiedFarmerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  verifiedFarmerLeft: {
    flex: 1,
  },
  verifiedNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  verifiedFarmerName: {
    fontSize: 17,
    fontWeight: '800',
    color: '#111827',
  },
  verifiedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  verifiedBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#15803D',
  },
  verifiedFatherText: {
    fontSize: 13,
    color: '#6B7280',
    marginTop: 4,
    fontWeight: '500',
  },
  sattaCodeBox: {
    backgroundColor: '#EFF6FF',
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 12,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#BFDBFE',
  },
  sattaCodeLabel: {
    fontSize: 10,
    color: '#1E40AF',
    fontWeight: '600',
  },
  sattaCodeValue: {
    fontSize: 18,
    fontWeight: '800',
    color: '#1E40AF',
    marginTop: 2,
  },
  inputRow: {
    flexDirection: 'row',
  },
  inputLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: '#374151',
    marginBottom: 6,
  },
  inputBox: {
    backgroundColor: '#F0F4F8',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: '#111827',
  },
  lookupRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 4,
  },
  lookupText: {
    fontSize: 11,
    color: '#1B5E20',
    fontWeight: '600',
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 8,
  },
  errorText: {
    fontSize: 12,
    color: '#DC2626',
    fontWeight: '600',
  },
  recentLabel: {
    fontSize: 12,
    color: '#6B7280',
    fontWeight: '600',
  },
  recentChip: {
    backgroundColor: '#F1F5F9',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginRight: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  recentChipCode: {
    fontSize: 11,
    fontWeight: '700',
    color: '#1B5E20',
  },
  recentChipName: {
    fontSize: 12,
    fontWeight: '600',
    color: '#374151',
  },
  voiceBanner: {
    backgroundColor: '#FFEDD5',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#FED7AA',
    padding: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  voiceBannerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    marginRight: 8,
  },
  voiceIconCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#78350F',
    alignItems: 'center',
    justifyContent: 'center',
  },
  voiceBannerTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: '#78350F',
  },
  voiceBannerSubtitle: {
    fontSize: 11,
    color: '#92400E',
    marginTop: 1,
  },
  voiceActionBtn: {
    backgroundColor: '#78350F',
    borderRadius: 18,
    paddingVertical: 7,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  voiceActionBtnActive: {
    backgroundColor: '#B45309',
  },
  voiceActionBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#111827',
  },
  slipCountBadge: {
    backgroundColor: '#EFF6FF',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  slipCountBadgeText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#1E40AF',
  },
  seasonText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#15803D',
  },
  stagedCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderLeftWidth: 4,
    borderLeftColor: '#1B5E20',
    padding: 14,
    marginBottom: 10,
    ...Shadows.sm,
  },
  stagedCardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  slipNumPill: {
    backgroundColor: '#EFF6FF',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  slipNumPillText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#1E40AF',
  },
  dateDisplay: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  dateDisplayText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#374151',
  },
  stagedCardBottom: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
  },
  weightLabel: {
    fontSize: 11,
    color: '#6B7280',
    fontWeight: '600',
  },
  weightValue: {
    fontSize: 24,
    fontWeight: '800',
    color: '#15803D',
  },
  weightUnit: {
    fontSize: 13,
    fontWeight: '700',
    color: '#374151',
  },
  ownerBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 16,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  ownerBadgeMera: {
    backgroundColor: '#DCFCE7',
  },
  ownerBadgeOther: {
    backgroundColor: '#FFEDD5',
  },
  ownerBadgeText: {
    fontSize: 12,
    fontWeight: '700',
  },
  ownerBadgeTextMera: {
    color: '#15803D',
  },
  ownerBadgeTextOther: {
    color: '#92400E',
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  dateShortcuts: {
    flexDirection: 'row',
    gap: 6,
  },
  dateChip: {
    backgroundColor: '#EFF6FF',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  dateChipActive: {
    backgroundColor: '#1B5E20',
  },
  dateChipText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#1E40AF',
  },
  dateChipTextActive: {
    color: '#FFFFFF',
  },
  dateInputWrapper: {
    backgroundColor: '#F0F4F8',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  dateInput: {
    flex: 1,
    fontSize: 15,
    fontWeight: '700',
    color: '#111827',
  },
  ownerToggleRow: {
    flexDirection: 'row',
    gap: 10,
  },
  ownerToggleBtn: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 6,
  },
  ownerToggleBtnActive: {
    backgroundColor: '#DCFCE7',
    borderColor: '#22C55E',
    borderWidth: 1.5,
  },
  ownerToggleText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#4B5563',
  },
  ownerToggleTextActive: {
    color: '#15803D',
  },
  qtyInputWrapper: {
    backgroundColor: '#F0F4F8',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  qtyInput: {
    flex: 1,
    fontSize: 22,
    fontWeight: '800',
    color: '#111827',
  },
  qtyUnitSuffix: {
    fontSize: 14,
    fontWeight: '700',
    color: '#4B5563',
  },
  addSlipBtn: {
    backgroundColor: '#EFF6FF',
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: '#BFDBFE',
    paddingVertical: 13,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  addSlipBtnText: {
    fontSize: 15,
    fontWeight: '800',
    color: '#1E40AF',
  },
  addSlipFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 8,
    paddingHorizontal: 4,
  },
  addSlipFooterLeft: {
    fontSize: 11,
    color: '#6B7280',
    fontWeight: '500',
  },
  addSlipFooterRight: {
    fontSize: 11,
    color: '#15803D',
    fontWeight: '700',
  },
  badgeReady: {
    backgroundColor: '#DCFCE7',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  badgeReadyText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#15803D',
  },
  summaryGrid: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 12,
  },
  summaryBox: {
    flex: 1,
    backgroundColor: '#EFF6FF',
    borderRadius: 12,
    padding: 12,
  },
  summaryLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#6B7280',
    marginBottom: 4,
  },
  summaryValueBlack: {
    fontSize: 26,
    fontWeight: '800',
    color: '#111827',
  },
  summaryValueGreen: {
    fontSize: 26,
    fontWeight: '800',
    color: '#15803D',
  },
  summaryUnit: {
    fontSize: 12,
    fontWeight: '700',
    color: '#374151',
  },
  avgRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#F3F4F6',
  },
  avgLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: '#4B5563',
  },
  avgValue: {
    fontSize: 17,
    fontWeight: '800',
    color: '#111827',
  },
  saveAllBtn: {
    minHeight: 52,
    backgroundColor: '#1B5E20',
    borderRadius: 16,
    paddingVertical: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    ...Shadows.md,
  },
  saveAllBtnDisabled: {
    opacity: 0.6,
  },
  saveAllBtnText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
  },
  offlineIndicatorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginTop: 10,
  },
  offlineIndicatorText: {
    fontSize: 12,
    color: '#15803D',
    fontWeight: '600',
  },
  smallFieldMic: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#DCFCE7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  smallFieldMicActive: {
    backgroundColor: '#15803D',
  },
  selectedOwnerCard: {
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#BBF7D0',
    borderRadius: 12,
    padding: 12,
  },
  selectedOwnerName: {
    fontSize: 14,
    fontWeight: '700',
    color: '#15803D',
  },
  selectedOwnerSubRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 4,
  },
  selectedOwnerDetail: {
    fontSize: 12,
    color: '#4B5563',
  },
  changeOwnerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 8,
    alignSelf: 'flex-start',
  },
  changeOwnerBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#15803D',
  },
  pickOwnerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#86EFAC',
    borderRadius: 10,
    paddingVertical: 10,
  },
  pickOwnerBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#15803D',
  },
});
