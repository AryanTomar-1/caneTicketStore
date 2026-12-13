import React, { useEffect, useState, useRef, useCallback } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useIsFocused } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter, useLocalSearchParams } from 'expo-router';
import * as Haptics from 'expo-haptics';
import * as Speech from 'expo-speech';
import { ExpoSpeechRecognitionModule, useSpeechRecognitionEvent } from 'expo-speech-recognition';
import AsyncStorage from '@react-native-async-storage/async-storage';

import BatchEntryScreen from '../components/BatchEntryScreen';
import ProfileSidebar from '../components/ProfileSidebar';
import { useSeason } from '../context/SeasonContext';
import { useBackup } from '../context/BackupContext';
import { useKeyboard } from '../hooks/useKeyboard';
import { FormData, RecentFarmer, Ticket, Farmer } from '../types';
import { formatDateInput, isValidDate, todayFormatted, yesterdayFormatted } from '../utils/dateHelpers';
import { sanitizeComment, sanitizeFarmerCode, sanitizeName, sanitizeQuantity } from '../utils/inputSanitizers';
import {
  checkDuplicate,
  getRecentFarmers,
  getTicketByFarmer_code,
  saveTicket,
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
} from '../components/FarmerDirectoryModal';
import {
  VoiceMicButton,
  getVoiceLanguage,
  claimVoiceSession,
  isVoiceSessionOwner,
  releaseVoiceSession,
  stopVoiceSession,
  parseVoiceDate,
} from '../components/VoiceMicButton';
import { Colors, Shadows } from '../constants/theme';

export default function AddParchiScreen(): React.ReactElement {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const isFocused = useIsFocused();
  const params = useLocalSearchParams<{ farmer_code?: string; name?: string; fatherName?: string; mode?: string }>();
  const { selectedSeason } = useSeason();
  const { keyboardHeight } = useKeyboard();
  const { enqueueSave } = useBackup();
  const [showSidebar, setShowSidebar] = useState(false);
  const mainScrollRef = useRef<ScrollView>(null);

  // ── Mode toggle: 'single' | 'batch' ────────────────────────────────────────
  const [mode, setMode] = useState<'single' | 'batch'>('single');

  // ── Form State (Single Parchi) ─────────────────────────────────────────────
  const [formData, setFormData] = useState<FormData>({
    farmer_code: '',
    name: '',
    fatherName: '',
    caneOwner: 'मेरा गन्ना',
    date: todayFormatted(),
    quantity: '',
    comment: '',
  });

  const [ownerType, setOwnerType] = useState<'self' | 'other'>('self');
  const [ownerNameInput, setOwnerNameInput] = useState('');
  const [recentFarmers, setRecentFarmers] = useState<RecentFarmer[]>([]);

  // ── Central Farmer Directory State ─────────────────────────────────────────
  const [selectedFarmer, setSelectedFarmer] = useState<Farmer | null>(null);
  const [matchingFarmers, setMatchingFarmers] = useState<Farmer[]>([]);
  const [showSelectionModal, setShowSelectionModal] = useState<boolean>(false);

  const [showMismatchModal, setShowMismatchModal] = useState<boolean>(false);
  const [mismatchData, setMismatchData] = useState<{
    enteredName: string;
    enteredCode: string;
    existingFarmer: Farmer;
  } | null>(null);

  const [showRegistrationModal, setShowRegistrationModal] = useState<boolean>(false);
  const [registrationPrefill, setRegistrationPrefill] = useState<{
    code?: string;
    name?: string;
    fatherName?: string;
  }>({});
  const [editingFarmer, setEditingFarmer] = useState<Farmer | null>(null);
  const [editingFarmerErrors, setEditingFarmerErrors] = useState<{ [key: string]: string } | undefined>(undefined);

  // Cane Owner Directory State
  const [selectedCaneOwnerFarmer, setSelectedCaneOwnerFarmer] = useState<Farmer | null>(null);
  const [showCaneOwnerPicker, setShowCaneOwnerPicker] = useState<boolean>(false);
  const [showCaneOwnerRegModal, setShowCaneOwnerRegModal] = useState<boolean>(false);
  const [editingCaneOwner, setEditingCaneOwner] = useState<Farmer | null>(null);
  const [editingCaneOwnerErrors, setEditingCaneOwnerErrors] = useState<{ [key: string]: string } | undefined>(undefined);
  const [loggedInUserFarmerId, setLoggedInUserFarmerId] = useState<string | null>(null);

  const [isLookingUp, setIsLookingUp] = useState<boolean>(false);
  const [farmerNotFoundHint, setFarmerNotFoundHint] = useState<boolean>(false);
  const [allDirectoryFarmers, setAllDirectoryFarmers] = useState<Farmer[]>([]);
  const [showParchiNameSuggestions, setShowParchiNameSuggestions] = useState<boolean>(false);
  const [showOwnerNameSuggestions, setShowOwnerNameSuggestions] = useState<boolean>(false);

  // Refs for immediate clear-on-outside-tap / blur when user searches without selecting
  const suppressParchiTouchRef = useRef(false);
  const suppressOwnerTouchRef = useRef(false);
  const selectedFarmerRef = useRef<Farmer | null>(null);
  const selectedOwnerRef = useRef<Farmer | null>(null);
  const showParchiSuggestionsRef = useRef(false);
  const showOwnerSuggestionsRef = useRef(false);
  const parchiNameRef = useRef('');
  const ownerNameRef = useRef('');

  const hasHandledVoiceModeRef = useRef(false);

  useEffect(() => {
    selectedFarmerRef.current = selectedFarmer;
    selectedOwnerRef.current = selectedCaneOwnerFarmer;
    showParchiSuggestionsRef.current = showParchiNameSuggestions;
    showOwnerSuggestionsRef.current = showOwnerNameSuggestions;
    parchiNameRef.current = formData.name;
    ownerNameRef.current = ownerNameInput;
  }, [
    selectedFarmer,
    selectedCaneOwnerFarmer,
    showParchiNameSuggestions,
    showOwnerNameSuggestions,
    formData.name,
    ownerNameInput,
  ]);

  const markParchiTouchInside = () => {
    suppressParchiTouchRef.current = true;
    setTimeout(() => {
      suppressParchiTouchRef.current = false;
    }, 280);
  };

  const markOwnerTouchInside = () => {
    suppressOwnerTouchRef.current = true;
    setTimeout(() => {
      suppressOwnerTouchRef.current = false;
    }, 280);
  };

  const clearUnselectedParchiInput = () => {
    if (!selectedFarmerRef.current && parchiNameRef.current.trim()) {
      setFormData(prev => ({ ...prev, name: '' }));
    }
    setShowParchiNameSuggestions(false);
  };

  const clearUnselectedOwnerInput = () => {
    if (!selectedOwnerRef.current && ownerNameRef.current.trim()) {
      setOwnerNameInput('');
      setFormData(prev => ({ ...prev, caneOwner: '' }));
    }
    setShowOwnerNameSuggestions(false);
  };

  const handleScreenTouchStart = () => {
    if (!suppressParchiTouchRef.current && showParchiSuggestionsRef.current && !selectedFarmerRef.current) {
      clearUnselectedParchiInput();
    }
    if (!suppressOwnerTouchRef.current && showOwnerSuggestionsRef.current && !selectedOwnerRef.current) {
      clearUnselectedOwnerInput();
    }
  };

  // ── Validation Errors ──────────────────────────────────────────────────────
  const [validationErrors, setValidationErrors] = useState<{
    farmer_code?: string;
    name?: string;
    fatherName?: string;
    caneOwner?: string;
    date?: string;
    quantity?: string;
  }>({});

  // ── Duplicate Detection Modal ──────────────────────────────────────────────
  const [duplicateModalVisible, setDuplicateModalVisible] = useState<boolean>(false);
  const [duplicateInfo, setDuplicateInfo] = useState<{
    name: string;
    date: string;
    owner: string;
  } | null>(null);

  // ── Success Feedback Modal ─────────────────────────────────────────────────
  const [successModalVisible, setSuccessModalVisible] = useState<boolean>(false);
  const [lastSavedTicket, setLastSavedTicket] = useState<{
    name: string;
    date: string;
    quantity: number;
    caneOwner: string;
    farmer_code: string;
  } | null>(null);

  // ── Mic Permission Dialog ──────────────────────────────────────────────────
  const [showMicPermissionAlert, setShowMicPermissionAlert] = useState<boolean>(false);

  // ── Saving & Feedback ──────────────────────────────────────────────────────
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [savedSuccess, setSavedSuccess] = useState<boolean>(false);
  const isSavingRef = useRef<boolean>(false);

  // ── Speaker / TTS Audio toggle ─────────────────────────────────────────────
  const [isSpeakerEnabled, setIsSpeakerEnabled] = useState<boolean>(true);
  const isSpeakerEnabledRef = useRef<boolean>(true);
  const [speakerToast, setSpeakerToast] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ── Voice / Speech Recognition ─────────────────────────────────────────────
  const [isSpeaking, setIsSpeaking] = useState<boolean>(false);
  const [isListening, setIsListening] = useState<boolean>(false);
  const [activeVoiceTarget, setActiveVoiceTarget] = useState<'farmer_code' | 'ownerName' | 'quantity' | 'name' | 'fatherName' | 'comment' | 'general'>('general');
  const [voiceBannerMsg, setVoiceBannerMsg] = useState<string>('कृपया विवरण भरें या बोलकर बताएं');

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
    setSpeakerToast(nextState ? '🔊 आवाज चालू (Speaker ON)' : '🔇 आवाज बंद (Speaker OFF)');
    toastTimerRef.current = setTimeout(() => {
      setSpeakerToast(null);
    }, 2200);

    if (!nextState) {
      Speech.stop();
      setIsSpeaking(false);
    }
  };

  const speakText = (text: string, force: boolean = false): void => {
    if (!isSpeakerEnabledRef.current && !force) return;
    Speech.stop();
    setIsSpeaking(true);
    Speech.speak(text, {
      language: 'hi-IN',
      pitch: 1.0,
      rate: 0.88,
      onDone: () => setIsSpeaking(false),
      onError: () => setIsSpeaking(false),
      onStopped: () => setIsSpeaking(false),
    });
  };

  // ── Load recent farmers & central directory ────────────────────────────────
  const loadRecentFarmers = async () => {
    const recent = await getRecentFarmers(6);
    setRecentFarmers(recent);
  };

  const loadDirectoryFarmers = useCallback(async () => {
    try {
      const list = await getAllFarmers();
      setAllDirectoryFarmers(list);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (isFocused) {
      loadRecentFarmers();
      loadDirectoryFarmers();
    }
  }, [isFocused, loadDirectoryFarmers]);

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

  // ── Handle incoming route params ───────────────────────────────────────────
  useEffect(() => {
    if (params?.farmer_code) {
      setFormData(prev => ({
        ...prev,
        farmer_code: params.farmer_code || prev.farmer_code,
        name: params.name || prev.name,
        fatherName: params.fatherName || prev.fatherName,
      }));
      setVoiceBannerMsg(`${params.name || 'किसान'} चुने गए। कृपया मात्रा दर्ज करें।`);
      lookupFarmersForParchi({ farmerCode: params.farmer_code, name: params.name })
        .then(matches => {
          if (matches.length === 1) {
            setSelectedFarmer(matches[0]);
            setFormData(p => ({
              ...p,
              farmerId: matches[0].id,
              parchiFarmerId: matches[0].id,
            }));
          }
        })
        .catch(() => {});
    }
  }, [params?.farmer_code, params?.name, params?.fatherName]);

  const voiceSessionId = React.useId();

  useEffect(() => {
    if (!isFocused && isVoiceSessionOwner(voiceSessionId)) {
      stopVoiceSession(voiceSessionId);
      setIsListening(false);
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

  // ── STT Voice Recognition Listeners ────────────────────────────────────────
  useSpeechRecognitionEvent('start', () => {
    if (!isFocused || mode !== 'single' || !isVoiceSessionOwner(voiceSessionId)) return;
    setIsListening(true);
  });

  useSpeechRecognitionEvent('end', () => {
    if (!isVoiceSessionOwner(voiceSessionId)) return;
    releaseVoiceSession(voiceSessionId);
    setIsListening(false);
  });

  useSpeechRecognitionEvent('result', event => {
    if (!isFocused || mode !== 'single' || !isVoiceSessionOwner(voiceSessionId)) return;
    const text = event.results[0]?.transcript ?? '';
    if (!text) return;

    if (activeVoiceTarget === 'farmer_code') {
      const code = sanitizeFarmerCode(text);
      setFormData(prev => ({ ...prev, farmer_code: code }));
      findFarmer(code);
      setVoiceBannerMsg(`किसान कोड: ${code}`);
    } else if (activeVoiceTarget === 'name') {
      const name = sanitizeName(text);
      setFormData(prev => ({ ...prev, name }));
      setValidationErrors(prev => ({ ...prev, name: undefined }));
      setShowParchiNameSuggestions(Boolean(name.trim()));
      setVoiceBannerMsg(`किसान का नाम: ${name}`);
    } else if (activeVoiceTarget === 'fatherName') {
      const father = sanitizeName(text);
      setFormData(prev => ({ ...prev, fatherName: father }));
      setValidationErrors(prev => ({ ...prev, fatherName: undefined }));
      setVoiceBannerMsg(`पिता का नाम: ${father}`);
    } else if (activeVoiceTarget === 'ownerName') {
      const name = sanitizeName(text);
      setOwnerNameInput(name);
      setFormData(prev => ({ ...prev, caneOwner: name }));
      setShowOwnerNameSuggestions(Boolean(name.trim()));
      setVoiceBannerMsg(`मालिक का नाम: ${name}`);
    } else if (activeVoiceTarget === 'comment') {
      const comment = sanitizeComment(text);
      setFormData(prev => ({ ...prev, comment }));
      setVoiceBannerMsg(`टिप्पणी दर्ज हुई`);
    } else if (activeVoiceTarget === 'quantity') {
      const qtyMatch = text.match(/(\d+(?:\.\d+)?)/);
      if (qtyMatch && qtyMatch[1]) {
        setFormData(prev => ({ ...prev, quantity: qtyMatch[1] }));
        setVoiceBannerMsg(`दर्ज मात्रा: ${qtyMatch[1]} क्विंटल`);
      } else {
        const cleaned = sanitizeQuantity(text);
        setFormData(prev => ({ ...prev, quantity: cleaned }));
        setVoiceBannerMsg(`दर्ज मात्रा: ${cleaned} क्विंटल`);
      }
    } else {
      // General voice input: try to auto-detect
      const qtyMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:क्विंटल|quintal)?/i);
      if (qtyMatch && qtyMatch[1]) {
        setFormData(prev => ({ ...prev, quantity: qtyMatch[1] }));
      }
      const lowerText = text.toLowerCase();
      if (text.includes('मेरा') || text.includes('खुद') || lowerText.includes('my') || lowerText.includes('self')) {
        setOwnerType('self');
        setFormData(prev => ({ ...prev, caneOwner: 'मेरा गन्ना' }));
      } else if (text.includes('अन्य') || text.includes('दूसरे') || lowerText.includes('other')) {
        setOwnerType('other');
      }
      setVoiceBannerMsg(`सुना: "${text}"`);
    }
  });

  useSpeechRecognitionEvent('error', () => {
    if (!isVoiceSessionOwner(voiceSessionId)) return;
    releaseVoiceSession(voiceSessionId);
    setIsListening(false);
  });

  const startVoiceFor = async (target: 'farmer_code' | 'ownerName' | 'quantity' | 'name' | 'fatherName' | 'comment' | 'general') => {
    if (isVoiceSessionOwner(voiceSessionId) && isListening) {
      stopVoiceSession(voiceSessionId);
      setIsListening(false);
      return;
    }
    setActiveVoiceTarget(target);
    try {
      const { granted } = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      if (!granted) {
        setShowMicPermissionAlert(true);
        return;
      }
      claimVoiceSession(voiceSessionId, () => setIsListening(false));
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      setIsListening(true);
      if (target === 'quantity') {
        setVoiceBannerMsg('कृपया वजन/मात्रा बोलें...');
      } else if (target === 'farmer_code') {
        setVoiceBannerMsg('कृपया किसान कोड बोलें...');
      } else if (target === 'name') {
        setVoiceBannerMsg('कृपया किसान का नाम बोलें...');
      } else if (target === 'fatherName') {
        setVoiceBannerMsg('कृपया पिता का नाम बोलें...');
      } else if (target === 'comment') {
        setVoiceBannerMsg('कृपया टिप्पणी बोलें...');
      } else {
        setVoiceBannerMsg('कृपया विवरण बोलें...');
      }
      ExpoSpeechRecognitionModule.start({ lang: getVoiceLanguage(), interimResults: true });
    } catch (e) {
      console.warn('STT error:', e);
      releaseVoiceSession(voiceSessionId);
      setIsListening(false);
    }
  };

  useEffect(() => {
    if (params?.mode !== 'voice') {
      hasHandledVoiceModeRef.current = false;
      return;
    }
    if (!isFocused || hasHandledVoiceModeRef.current) return;
    hasHandledVoiceModeRef.current = true;
    setMode('single');
    const timer = setTimeout(() => {
      void startVoiceFor('general');
    }, 250);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params?.mode, isFocused]);

  // ── Farmer lookup from Central Directory ──────────────────────────────────
  const findFarmer = async (farmer_code: string, currentName?: string) => {
    const cleanCode = farmer_code.trim();
    const nameToCheck = (currentName !== undefined ? currentName : formData.name).trim();

    if (!cleanCode && !nameToCheck) {
      setFarmerNotFoundHint(false);
      return;
    }
    setIsLookingUp(true);
    setFarmerNotFoundHint(false);
    try {
      const matches = await lookupFarmersForParchi({
        farmerCode: cleanCode || undefined,
        name: nameToCheck || undefined,
      });

      if (matches.length > 0) {
        // D. Name / code mismatch check
        const codeMatch = cleanCode
          ? matches.find(f => f.farmerCode && f.farmerCode.toLowerCase() === cleanCode.toLowerCase())
          : null;

        if (codeMatch && nameToCheck && codeMatch.name.trim().toLowerCase() !== nameToCheck.toLowerCase()) {
          setMismatchData({
            enteredName: nameToCheck,
            enteredCode: cleanCode,
            existingFarmer: codeMatch,
          });
          setShowMismatchModal(true);
          speakText(`कोड #${cleanCode} किसान ${codeMatch.name} के नाम है। कृपया विकल्प चुनें।`);
          return;
        }

        // A & C: Display matching farmers (Never automatically select the first result)
        setMatchingFarmers(matches);
        setShowSelectionModal(true);
        speakText(`${matches.length} किसान मिले। कृपया सही किसान चुनें।`);
      } else {
        setFarmerNotFoundHint(true);
      }
    } catch {
      // Ignore
    } finally {
      setIsLookingUp(false);
    }
  };

  // ── Select Farmer from Directory Modal ────────────────────────────────────
  const handleSelectFarmer = async (farmer: Farmer) => {
    setShowSelectionModal(false);
    setShowParchiNameSuggestions(false);
    let current = farmer;

    // B. If selecting an existing farmer without a code, associate entered code
    const enteredCode = formData.farmer_code.trim();
    if (!current.farmerCode && enteredCode) {
      try {
        current = await associateFarmerCode(current.id, enteredCode);
      } catch (e: any) {
        Alert.alert('कोड जोड़ने में त्रुटि', e.message);
      }
    }

    setSelectedFarmer(current);
    setFormData(prev => ({
      ...prev,
      farmer_code: current.farmerCode || enteredCode || prev.farmer_code,
      farmerId: current.id,
      parchiFarmerId: current.id,
      name: current.name,
      fatherName: current.fatherName || '',
    }));
    setValidationErrors(prev => ({ ...prev, farmer_code: undefined, name: undefined, fatherName: undefined }));
    setFarmerNotFoundHint(false);
    loadDirectoryFarmers();
    await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    speakText(`${current.name} चुने गए।`);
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
      fatherName: formData.fatherName || '',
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
    setShowParchiNameSuggestions(false);
    setEditingFarmer(null);
    setRegistrationPrefill({
      code: formData.farmer_code.trim() || undefined,
      name: formData.name.trim() || undefined,
      fatherName: formData.fatherName.trim() || undefined,
    });
    setShowRegistrationModal(true);
  };

  const handleNewFarmerRegistered = (farmer: Farmer) => {
    setShowRegistrationModal(false);
    setShowParchiNameSuggestions(false);
    setEditingFarmer(null);
    setSelectedFarmer(farmer);
    setFormData(prev => ({
      ...prev,
      farmer_code: farmer.farmerCode || prev.farmer_code,
      farmerId: farmer.id,
      parchiFarmerId: farmer.id,
      name: farmer.name,
      fatherName: farmer.fatherName || '',
    }));
    setValidationErrors(prev => ({ ...prev, farmer_code: undefined, name: undefined, fatherName: undefined }));
    setFarmerNotFoundHint(false);
    loadDirectoryFarmers();
    speakText(`${farmer.name} पंजीकृत और चुने गए।`);
  };

  // ── Cane Owner Handlers ───────────────────────────────────────────────────
  const handleSelectCaneOwner = (farmer: Farmer) => {
    setSelectedCaneOwnerFarmer(farmer);
    setOwnerNameInput(farmer.name);
    setShowOwnerNameSuggestions(false);
    setFormData(prev => ({
      ...prev,
      caneOwner: farmer.name,
      caneOwnerFarmerId: farmer.id,
    }));
    setValidationErrors(prev => ({ ...prev, caneOwner: undefined }));
    setShowCaneOwnerPicker(false);
    speakText(`गन्ना मालिक ${farmer.name} चुने गए।`);
  };

  const handleNewCaneOwnerRegistered = (farmer: Farmer) => {
    setShowCaneOwnerRegModal(false);
    setEditingCaneOwner(null);
    setEditingCaneOwnerErrors(undefined);
    setShowOwnerNameSuggestions(false);
    setSelectedCaneOwnerFarmer(farmer);
    setOwnerNameInput(farmer.name);
    setFormData(prev => ({
      ...prev,
      caneOwner: farmer.name,
      caneOwnerFarmerId: farmer.id,
    }));
    setValidationErrors(prev => ({ ...prev, caneOwner: undefined }));
    loadDirectoryFarmers();
    speakText(`गन्ना मालिक ${farmer.name} पंजीकृत और चुने गए।`);
  };

  // ── Apply recent farmer chip ───────────────────────────────────────────────
  const applyRecentFarmer = (farmer: RecentFarmer) => {
    findFarmer(farmer.farmer_code, farmer.name);
  };

  // ── Date handler ───────────────────────────────────────────────────────────
  const handleDateChange = (text: string) => {
    setValidationErrors(prev => ({ ...prev, date: undefined }));
    if (text.length < formData.date.length) {
      const stripped = text.endsWith('/') ? text.slice(0, -1) : text;
      setFormData(prev => ({ ...prev, date: stripped }));
      return;
    }
    setFormData(prev => ({ ...prev, date: formatDateInput(text) }));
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

  // ── Save Ticket to Storage ─────────────────────────────────────────────────
  const handleSaveTicket = async (): Promise<void> => {
    if (isSavingRef.current || isLoading) return;
    isSavingRef.current = true;
    try {

    const errors: typeof validationErrors = {};

    // 1. Validate basic parchi input presence
    const enteredCode = formData.farmer_code.trim();
    const enteredName = formData.name.trim();
    const enteredFather = formData.fatherName.trim();
    const selectedParchiId = selectedFarmer?.id || formData.parchiFarmerId || formData.farmerId;

    if (!enteredCode && !selectedFarmer?.mobileNumber) {
      errors.farmer_code = 'कृपया किसान कोड दर्ज करें।';
    }
    if (!enteredName) {
      errors.name = 'कृपया किसान का नाम दर्ज करें और सूची से चुनें।';
    }
    if (!enteredFather) {
      errors.fatherName = 'कृपया पिता का नाम दर्ज करें।';
    }

    // 2. Validate Cane Owner presence
    if (ownerType === 'other' && !selectedCaneOwnerFarmer) {
      errors.caneOwner = ownerNameInput.trim()
        ? 'कृपया गन्ना मालिक को सूची से चुनें या "+ नया गन्ना मालिक जोड़ें" दबाएं। केवल खोज का नाम सहेजा नहीं जा सकता।'
        : 'कृपया डायरेक्टरी से गन्ना मालिक चुनें या नया गन्ना मालिक जोड़ें।';
    }

    // 3. Validate Date
    const dateErr = validateDateForSeason(formData.date.trim());
    if (dateErr) {
      errors.date = dateErr;
    }

    // 4. Validate Quantity
    const qty = parseFloat(formData.quantity);
    if (!formData.quantity.trim() || isNaN(qty) || qty <= 0) {
      errors.quantity = 'कृपया 0 से अधिक सही तौल/मात्रा दर्ज करें।';
    }

    // 5. Enforce Parchi Farmer Selection BEFORE saving (never save raw search text)
    if (!selectedParchiId) {
      if (!errors.name) {
        errors.name = 'कृपया डायरेक्टरी से किसान चुनें या नया किसान पंजीकृत करें। केवल लिखा गया नाम सहेजा नहीं जा सकता।';
      }
      setValidationErrors(errors);
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      speakText('कृपया पहले सही किसान चुनें या नया किसान जोड़ें।');

      if (enteredCode || enteredName) {
        const matches = await lookupFarmersForParchi({
          farmerCode: enteredCode || undefined,
          name: enteredName || undefined,
        });
        if (matches.length > 0) {
          setMatchingFarmers(matches);
          setShowSelectionModal(true);
        } else {
          setEditingFarmer(null);
          setEditingFarmerErrors(undefined);
          setRegistrationPrefill({
            code: enteredCode || undefined,
            name: enteredName || undefined,
            fatherName: enteredFather || undefined,
          });
          setShowRegistrationModal(true);
        }
      }
      return;
    }

    // 6. Validate Selected Parchi Farmer's completeness & duplicates
    const parchiCheck = await validateFarmerForParchiSave(selectedParchiId, {
      name: enteredName || undefined,
      fatherName: enteredFather || undefined,
      farmerCode: enteredCode || undefined,
    });
    if (!parchiCheck.valid) {
      if (parchiCheck.fieldErrors.name) errors.name = parchiCheck.fieldErrors.name;
      if (parchiCheck.fieldErrors.fatherName) errors.fatherName = parchiCheck.fieldErrors.fatherName;
      if (parchiCheck.fieldErrors.farmerCode) errors.farmer_code = parchiCheck.fieldErrors.farmerCode;
      if (!errors.name && parchiCheck.fieldErrors.mobileNumber) {
        errors.farmer_code = errors.farmer_code || parchiCheck.fieldErrors.mobileNumber;
      }
      setValidationErrors(errors);
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      Alert.alert(
        'किसान विवरण अधूरे हैं',
        parchiCheck.message || 'कृपया पर्ची सेव करने से पहले किसान की सभी अनिवार्य जानकारी भरें।',
        [
          { text: 'रद्द करें', style: 'cancel' },
          {
            text: 'विवरण पूरा करें',
            onPress: () => {
              if (parchiCheck.farmer) {
                setEditingFarmer(parchiCheck.farmer);
                setEditingFarmerErrors(parchiCheck.fieldErrors);
                setRegistrationPrefill({
                  code: enteredCode || parchiCheck.farmer.farmerCode,
                  name: enteredName || parchiCheck.farmer.name,
                  fatherName: enteredFather || parchiCheck.farmer.fatherName,
                });
                setShowRegistrationModal(true);
              }
            },
          },
        ]
      );
      return;
    }

    // 7. Validate Selected Cane Owner's completeness & duplicates
    if (ownerType === 'other' && selectedCaneOwnerFarmer) {
      const coCheck = await validateFarmerForParchiSave(selectedCaneOwnerFarmer.id);
      if (!coCheck.valid) {
        errors.caneOwner = coCheck.message || 'चयनित गन्ना मालिक का विवरण अधूरा है।';
        setValidationErrors(errors);
        await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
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
    } else if (ownerType === 'other' && !selectedCaneOwnerFarmer) {
      setValidationErrors(errors);
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      Alert.alert(
        'गन्ना मालिक चुनें',
        errors.caneOwner || 'कृपया सूची से गन्ना मालिक चुनें या नया गन्ना मालिक जोड़ें।',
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

    const finalOwner = ownerType === 'self'
      ? 'मेरा गन्ना'
      : selectedCaneOwnerFarmer!.name;

    if (Object.keys(errors).length > 0) {
      setValidationErrors(errors);
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      const firstMsg = Object.values(errors)[0];
      if (firstMsg) speakText(firstMsg);
      return;
    }
    setValidationErrors({});

    // 8. Duplicate Parchi Check (UUID-aware)
    try {
      const dup = await checkDuplicate(formData.name.trim(), formData.date.trim(), undefined, selectedParchiId);
      if (dup) {
        setDuplicateInfo({
          name: formData.name.trim(),
          date: formData.date.trim(),
          owner: finalOwner,
        });
        setDuplicateModalVisible(true);
        speakText('इस किसान की पर्ची पहले से मौजूद है।');
        return;
      }
      await performSave(finalOwner, parchiCheck.farmer!, selectedCaneOwnerFarmer);
    } catch (e: any) {
      const msg = e instanceof Error ? e.message : 'सहेजने में समस्या।';
      Alert.alert('त्रुटि', msg);
    }
    } finally {
      isSavingRef.current = false;
    }
  };

  const performSave = async (
    finalOwner: string,
    verifiedParchiFarmer?: Farmer,
    verifiedCaneOwner?: Farmer | null
  ) => {
    isSavingRef.current = true;
    setIsLoading(true);
    try {
      const qty = parseFloat(formData.quantity);

      const parchiFid =
        verifiedParchiFarmer?.id ||
        selectedFarmer?.id ||
        formData.parchiFarmerId ||
        formData.farmerId;

      if (!parchiFid) {
        throw new Error('कृपया पहले डायरेक्टरी से सही किसान चुनें।');
      }

      const caneOwnerFid =
        ownerType === 'self'
          ? (loggedInUserFarmerId || undefined)
          : (verifiedCaneOwner?.id || selectedCaneOwnerFarmer?.id);

      const savedTicket = await saveTicket({
        farmer_code: formData.farmer_code.trim() || verifiedParchiFarmer?.farmerCode || '',
        farmerId: parchiFid,
        parchiFarmerId: parchiFid,
        caneOwnerFarmerId: caneOwnerFid,
        name: formData.name.trim(),
        fatherName: formData.fatherName.trim(),
        caneOwner: finalOwner,
        date: formData.date.trim(),
        quantity: qty,
        comment: formData.comment.trim(),
      });

      setIsLoading(false);
      setLastSavedTicket({
        name: formData.name.trim(),
        date: formData.date.trim(),
        quantity: qty,
        caneOwner: finalOwner,
        farmer_code: formData.farmer_code.trim(),
      });
      setSuccessModalVisible(true);
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      speakText('पर्ची सफलतापूर्वक सुरक्षित हो गई!');
      await loadRecentFarmers();

      // Cloud backup
      enqueueSave(savedTicket.id, savedTicket.seasonId).catch(() => {});
    } catch (e: any) {
      const msg = e instanceof Error ? e.message : 'सहेजने में समस्या। कृपया पुनः प्रयास करें।';
      Alert.alert('सहेजने में त्रुटि', msg);
    } finally {
      isSavingRef.current = false;
      setIsLoading(false);
    }
  };

  const handleAddNewAfterSuccess = () => {
    setSuccessModalVisible(false);
    isSavingRef.current = false;
    // Reset form for next entry
    setFormData({
      farmer_code: '',
      farmerId: undefined,
      parchiFarmerId: undefined,
      caneOwnerFarmerId: undefined,
      name: '',
      fatherName: '',
      caneOwner: 'मेरा गन्ना',
      date: todayFormatted(),
      quantity: '',
      comment: '',
    });
    setSelectedFarmer(null);
    setSelectedCaneOwnerFarmer(null);
    setOwnerType('self');
    setOwnerNameInput('');
    setFarmerNotFoundHint(false);
    setValidationErrors({});
  };

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: '#1B5E20' }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <StatusBar barStyle="light-content" backgroundColor="#1B5E20" />

      {/* ── 1. HEADER (Matching Stitch design) ── */}
      <View style={[styles.headerContainer, { paddingTop: Math.max(insets.top, 12) }]}>
        <View style={styles.headerTop}>
          <View style={styles.headerLeftGroup}>
            <TouchableOpacity
              onPress={() => router.back()}
              style={styles.backButton}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              activeOpacity={0.7}
            >
              <Ionicons name="chevron-back" size={24} color="#FFFFFF" />
            </TouchableOpacity>
            <Text style={styles.headerTitle}>पर्ची जोड़ें</Text>
          </View>

          <View style={styles.headerRightGroup}>
            {/* Speaker Pill */}
            <TouchableOpacity
              style={[styles.speakerPill, !isSpeakerEnabled && styles.speakerPillMuted]}
              onPress={toggleSpeaker}
              activeOpacity={0.8}
            >
              <Ionicons
                name={isSpeakerEnabled ? 'volume-high' : 'volume-mute'}
                size={16}
                color="#FFFFFF"
              />
              <Text style={styles.speakerPillText}>
                {isSpeakerEnabled ? 'आवाज चालू' : 'आवाज बंद'}
              </Text>
            </TouchableOpacity>

            {/* Profile Button */}
            <TouchableOpacity
              style={styles.profileCircle}
              onPress={() => setShowSidebar(true)}
              activeOpacity={0.8}
            >
              <Ionicons name="person" size={17} color="#FFFFFF" />
            </TouchableOpacity>
          </View>
        </View>

        {/* ── Segmented Control: एकल पर्ची | थोक पर्ची (Batch) ── */}
        <View style={styles.segmentedControlWrapper}>
          <TouchableOpacity
            style={[styles.segmentBtn, mode === 'single' && styles.segmentBtnActive]}
            onPress={() => setMode('single')}
            activeOpacity={0.85}
          >
            <Text style={[styles.segmentBtnText, mode === 'single' && styles.segmentBtnTextActive]}>
              एकल पर्ची
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.segmentBtn, mode === 'batch' && styles.segmentBtnActive]}
            onPress={() => {
              setMode('batch');
              Speech.stop();
            }}
            activeOpacity={0.85}
          >
            <Ionicons
              name="layers-outline"
              size={15}
              color={mode === 'batch' ? '#1B5E20' : 'rgba(255,255,255,0.7)'}
              style={{ marginRight: 4 }}
            />
            <Text style={[styles.segmentBtnText, mode === 'batch' && styles.segmentBtnTextActive]}>
              थोक पर्ची (Batch)
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Speaker Toast Notification */}
      {speakerToast && (
        <View style={styles.speakerToastBanner}>
          <Ionicons
            name={isSpeakerEnabled ? 'volume-high' : 'volume-mute'}
            size={14}
            color={isSpeakerEnabled ? '#15803D' : '#DC2626'}
          />
          <Text style={styles.speakerToastText}>{speakerToast}</Text>
        </View>
      )}

      {/* ── MAIN CONTENT: SINGLE vs BATCH ── */}
      {mode === 'batch' ? (
        <BatchEntryScreen onSaved={loadRecentFarmers} />
      ) : (
        /* ── SINGLE PARCHI FORM (Matching Stitch design) ── */
        <ScrollView
          ref={mainScrollRef}
          style={styles.mainScrollView}
          contentContainerStyle={[
            styles.scrollContent,
            { paddingBottom: keyboardHeight > 0 ? keyboardHeight + 80 : 60 },
          ]}
          keyboardShouldPersistTaps="handled"
          automaticallyAdjustKeyboardInsets={Platform.OS === 'ios'}
          showsVerticalScrollIndicator={false}
          onTouchStart={handleScreenTouchStart}
        >
          {/* Success Banner */}
          {savedSuccess && (
            <View style={styles.successBanner}>
              <Ionicons name="checkmark-circle" size={22} color="#FFFFFF" />
              <Text style={styles.successText}>पर्ची सफलतापूर्वक सुरक्षित हो गई!</Text>
            </View>
          )}



          {/* ── 2. FARMER INFORMATION CARD ("किसान की जानकारी") ── */}
          <View style={styles.formCard}>
            <View style={styles.cardHeaderRow}>
              <View style={styles.cardHeaderLeft}>
                <Ionicons name="id-card-outline" size={18} color="#15803D" />
                <Text style={styles.cardSectionTitle}>किसान की जानकारी</Text>
              </View>
              <View style={styles.badgeRequired}>
                <Text style={styles.badgeRequiredText}>अनिवार्य</Text>
              </View>
            </View>

            {/* Farmer Code Input */}
            <Text style={styles.inputLabel}>किसान कोड</Text>
            <View style={[styles.codeFieldContainer, Boolean(validationErrors.farmer_code) && styles.inputFieldError]}>
              <TextInput
                style={styles.codeInput}
                value={formData.farmer_code}
                onChangeText={v => {
                  const cleaned = sanitizeFarmerCode(v);
                  setSelectedFarmer(prev =>
                    prev && (prev.farmerCode || '').toLowerCase() === cleaned.trim().toLowerCase()
                      ? prev
                      : null
                  );
                  setFormData(prev => ({
                    ...prev,
                    farmer_code: cleaned,
                    farmerId: undefined,
                    parchiFarmerId: undefined,
                  }));
                  setValidationErrors(prev => ({ ...prev, farmer_code: undefined }));
                }}
                onBlur={() => findFarmer(formData.farmer_code)}
                placeholder="उदा: F-105"
                placeholderTextColor="#9CA3AF"
                maxLength={20}
              />
              {isLookingUp ? (
                <ActivityIndicator size="small" color="#1B5E20" style={{ marginRight: 8 }} />
              ) : (
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <TouchableOpacity
                    style={{ paddingHorizontal: 6 }}
                    onPress={() => findFarmer(formData.farmer_code)}
                    activeOpacity={0.7}
                  >
                    <Ionicons name="search" size={18} color="#15803D" />
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.fieldMicBtn}
                    onPress={() => startVoiceFor('farmer_code')}
                    activeOpacity={0.7}
                  >
                    <Ionicons name="mic-outline" size={18} color="#15803D" />
                  </TouchableOpacity>
                </View>
              )}
            </View>
            {Boolean(validationErrors.farmer_code) && (
              <View style={styles.inlineErrorRow}>
                <Ionicons name="alert-circle" size={14} color="#DC2626" />
                <Text style={styles.inlineErrorText}>{validationErrors.farmer_code}</Text>
              </View>
            )}

            {/* Farmer Not Found Hint */}
            {farmerNotFoundHint && !formData.name.trim() && (
              <View style={styles.farmerNotFoundBanner}>
                <Ionicons name="information-circle-outline" size={16} color="#0284C7" />
                <View style={{ flex: 1, marginLeft: 6 }}>
                  <Text style={styles.farmerNotFoundText}>
                    डायरेक्टरी में यह किसान नहीं मिला।
                  </Text>
                  <TouchableOpacity
                    style={{ marginTop: 4 }}
                    onPress={handleOpenNewFarmerRegistration}
                    activeOpacity={0.7}
                  >
                    <Text style={{ fontSize: 13, fontWeight: '700', color: '#15803D' }}>
                      + नया किसान पंजीकृत करें
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}

            {/* Verified Farmer Box (Shown when farmer selected from directory) */}
            {Boolean(selectedFarmer) && (
              <View style={styles.verifiedBox}>
                <View style={styles.verifiedBoxHeader}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Ionicons name="checkmark-circle" size={16} color="#15803D" />
                    <Text style={styles.verifiedBoxTitle}>चयनित किसान</Text>
                    {selectedFarmer && <IdentityStatusBadge status={selectedFarmer.identityStatus} />}
                  </View>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <Text style={styles.sattaNumText}>सट्टा क्र. #{formData.farmer_code || '00'}</Text>
                    <TouchableOpacity
                      onPress={() => {
                        setSelectedFarmer(null);
                        setShowParchiNameSuggestions(false);
                        setFormData(prev => ({
                          ...prev,
                          farmerId: undefined,
                          parchiFarmerId: undefined,
                          name: '',
                          fatherName: '',
                        }));
                      }}
                      style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}
                    >
                      <Ionicons name="swap-horizontal" size={13} color="#15803D" />
                      <Text style={{ fontSize: 12, color: '#15803D', fontWeight: '700' }}>बदलें</Text>
                    </TouchableOpacity>
                  </View>
                </View>

                <View style={styles.verifiedDetailsGrid}>
                  <View style={styles.verifiedDetailCol}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 2 }}>
                      <Text style={styles.verifiedColLabel}>किसान का नाम</Text>
                      <TouchableOpacity
                        style={[styles.smallFieldMic, isListening && activeVoiceTarget === 'name' && styles.smallFieldMicActive]}
                        onPress={() => startVoiceFor('name')}
                        activeOpacity={0.7}
                      >
                        <Ionicons name="mic" size={13} color={isListening && activeVoiceTarget === 'name' ? '#FFFFFF' : '#15803D'} />
                      </TouchableOpacity>
                    </View>
                    <TextInput
                      style={styles.verifiedColValueInput}
                      value={formData.name}
                      onChangeText={v => {
                        const cleaned = sanitizeName(v);
                        setSelectedFarmer(null);
                        setFormData(prev => ({ ...prev, name: cleaned, farmerId: undefined, parchiFarmerId: undefined }));
                        setValidationErrors(prev => ({ ...prev, name: undefined }));
                        setShowParchiNameSuggestions(Boolean(cleaned.trim()));
                      }}
                      placeholder="किसान का नाम"
                    />
                    {Boolean(validationErrors.name) && (
                      <Text style={styles.inlineSubErrorText}>{validationErrors.name}</Text>
                    )}
                  </View>
                  <View style={styles.verifiedDetailCol}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 2 }}>
                      <Text style={styles.verifiedColLabel}>पिता का नाम</Text>
                      <TouchableOpacity
                        style={[styles.smallFieldMic, isListening && activeVoiceTarget === 'fatherName' && styles.smallFieldMicActive]}
                        onPress={() => startVoiceFor('fatherName')}
                        activeOpacity={0.7}
                      >
                        <Ionicons name="mic" size={13} color={isListening && activeVoiceTarget === 'fatherName' ? '#FFFFFF' : '#15803D'} />
                      </TouchableOpacity>
                    </View>
                    <TextInput
                      style={styles.verifiedColValueInput}
                      value={formData.fatherName}
                      onChangeText={v => {
                        setFormData(prev => ({ ...prev, fatherName: sanitizeName(v) }));
                        setValidationErrors(prev => ({ ...prev, fatherName: undefined }));
                      }}
                      placeholder="पिता का नाम"
                    />
                    {Boolean(validationErrors.fatherName) && (
                      <Text style={styles.inlineSubErrorText}>{validationErrors.fatherName}</Text>
                    )}
                  </View>
                </View>
              </View>
            )}

            {/* If no farmer selected yet, allow typing names with live similar-farmer suggestions */}
            {!selectedFarmer && (
              <View style={{ marginTop: 10 }}>
                <View style={{ flexDirection: 'row', gap: 10 }}>
                  <View
                    style={{ flex: 1 }}
                    onTouchStart={markParchiTouchInside}
                  >
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                      <Text style={styles.inputLabel}>किसान का नाम</Text>
                      <TouchableOpacity
                        style={[styles.smallFieldMic, isListening && activeVoiceTarget === 'name' && styles.smallFieldMicActive]}
                        onPressIn={markParchiTouchInside}
                        onPress={() => startVoiceFor('name')}
                        activeOpacity={0.7}
                      >
                        <Ionicons name="mic" size={13} color={isListening && activeVoiceTarget === 'name' ? '#FFFFFF' : '#15803D'} />
                      </TouchableOpacity>
                    </View>
                    <TextInput
                      style={[styles.textInputField, Boolean(validationErrors.name) && styles.inputFieldError]}
                      value={formData.name}
                      onChangeText={v => {
                        const cleaned = sanitizeName(v);
                        setFormData(prev => ({ ...prev, name: cleaned }));
                        setValidationErrors(prev => ({ ...prev, name: undefined }));
                        setShowParchiNameSuggestions(Boolean(cleaned.trim()));
                      }}
                      onFocus={() => {
                        markParchiTouchInside();
                        if (formData.name.trim()) setShowParchiNameSuggestions(true);
                      }}
                      onBlur={() => {
                        setTimeout(() => {
                          if (!suppressParchiTouchRef.current) {
                            clearUnselectedParchiInput();
                          }
                        }, 160);
                      }}
                      placeholder="नाम लिखें"
                      placeholderTextColor="#9CA3AF"
                    />
                    {Boolean(validationErrors.name) && (
                      <Text style={styles.inlineSubErrorText}>{validationErrors.name}</Text>
                    )}
                  </View>
                  <View style={{ flex: 1 }}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                      <Text style={styles.inputLabel}>पिता का नाम</Text>
                      <TouchableOpacity
                        style={[styles.smallFieldMic, isListening && activeVoiceTarget === 'fatherName' && styles.smallFieldMicActive]}
                        onPress={() => startVoiceFor('fatherName')}
                        activeOpacity={0.7}
                      >
                        <Ionicons name="mic" size={13} color={isListening && activeVoiceTarget === 'fatherName' ? '#FFFFFF' : '#15803D'} />
                      </TouchableOpacity>
                    </View>
                    <TextInput
                      style={[styles.textInputField, Boolean(validationErrors.fatherName) && styles.inputFieldError]}
                      value={formData.fatherName}
                      onChangeText={v => {
                        setFormData(prev => ({ ...prev, fatherName: sanitizeName(v) }));
                        setValidationErrors(prev => ({ ...prev, fatherName: undefined }));
                      }}
                      placeholder="पिता का नाम"
                      placeholderTextColor="#9CA3AF"
                    />
                    {Boolean(validationErrors.fatherName) && (
                      <Text style={styles.inlineSubErrorText}>{validationErrors.fatherName}</Text>
                    )}
                  </View>
                </View>

                <FarmerNameSuggestionList
                  visible={showParchiNameSuggestions}
                  query={formData.name}
                  farmers={allDirectoryFarmers}
                  onInteractionStart={markParchiTouchInside}
                  onSelect={handleSelectFarmer}
                  onAddNew={handleOpenNewFarmerRegistration}
                  onClose={() => clearUnselectedParchiInput()}
                  addNewLabel="+ नया किसान जोड़ें"
                />
              </View>
            )}

            {/* Recent Farmers Shortcuts */}
            {recentFarmers.length > 0 && (
              <View style={{ marginTop: 14 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginBottom: 8 }}>
                  <Ionicons name="time-outline" size={13} color="#6B7280" />
                  <Text style={styles.recentFarmersTitle}>हाल के किसान</Text>
                </View>
                <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                  {recentFarmers.map(rf => {
                    const isSelected = formData.farmer_code === rf.farmer_code;
                    return (
                      <TouchableOpacity
                        key={rf.farmer_code}
                        style={[styles.recentChipPill, isSelected && styles.recentChipPillActive]}
                        onPress={() => applyRecentFarmer(rf)}
                        activeOpacity={0.7}
                      >
                        <Text
                          style={[
                            styles.recentChipPillText,
                            isSelected && styles.recentChipPillTextActive,
                          ]}
                        >
                          {rf.name} ({rf.farmer_code})
                        </Text>
                        {isSelected && (
                          <Ionicons name="checkmark" size={13} color="#FFFFFF" style={{ marginLeft: 3 }} />
                        )}
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
              </View>
            )}
          </View>

          {/* ── 3. CANE OWNERSHIP CARD ("गन्ना किसका है?") ── */}
          <View style={styles.formCard}>
            <View style={styles.cardHeaderRow}>
              <View style={styles.cardHeaderLeft}>
                <Ionicons name="car-outline" size={18} color="#15803D" />
                <Text style={styles.cardSectionTitle}>गन्ना किसका है?</Text>
              </View>
            </View>

            <View style={styles.ownershipToggleRow}>
              {/* Option 1: मेरा गन्ना */}
              <TouchableOpacity
                style={[
                  styles.ownershipCard,
                  ownerType === 'self' && styles.ownershipCardActive,
                ]}
                onPress={() => {
                  setOwnerType('self');
                  setFormData(prev => ({ ...prev, caneOwner: 'मेरा गन्ना' }));
                  setValidationErrors(prev => ({ ...prev, caneOwner: undefined }));
                }}
                activeOpacity={0.8}
              >
                <Ionicons
                  name="person-outline"
                  size={20}
                  color={ownerType === 'self' ? '#15803D' : '#4B5563'}
                />
                <Text
                  style={[
                    styles.ownershipCardText,
                    ownerType === 'self' && styles.ownershipCardTextActive,
                  ]}
                >
                  🌾 मेरा गन्ना
                </Text>
              </TouchableOpacity>

              {/* Option 2: किसी अन्य का */}
              <TouchableOpacity
                style={[
                  styles.ownershipCard,
                  ownerType === 'other' && styles.ownershipCardActive,
                ]}
                onPress={() => {
                  setOwnerType('other');
                  setFormData(prev => ({
                    ...prev,
                    caneOwner: ownerNameInput.trim() || '',
                  }));
                }}
                activeOpacity={0.8}
              >
                <Ionicons
                  name="people-outline"
                  size={20}
                  color={ownerType === 'other' ? '#15803D' : '#4B5563'}
                />
                <Text
                  style={[
                    styles.ownershipCardText,
                    ownerType === 'other' && styles.ownershipCardTextActive,
                  ]}
                >
                  👥 किसी अन्य का
                </Text>
              </TouchableOpacity>
            </View>

            {/* Owner Selection / Name Input if 'अन्य' */}
            {ownerType === 'other' && (
              <View style={{ marginTop: 12 }}>
                {selectedCaneOwnerFarmer ? (
                  <View style={styles.selectedOwnerCard}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        <Ionicons name="person-circle" size={24} color="#15803D" />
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
                      {Boolean(selectedCaneOwnerFarmer.mobileNumber) && (
                        <Text style={styles.selectedOwnerDetail}>मो: {selectedCaneOwnerFarmer.mobileNumber}</Text>
                      )}
                    </View>
                    <TouchableOpacity
                      style={styles.changeOwnerBtn}
                      onPress={() => setShowCaneOwnerPicker(true)}
                      activeOpacity={0.8}
                    >
                      <Ionicons name="swap-horizontal" size={14} color="#15803D" />
                      <Text style={styles.changeOwnerBtnText}>दूसरा गन्ना मालिक चुनें</Text>
                    </TouchableOpacity>
                  </View>
                ) : (
                  <>
                    <TouchableOpacity
                      style={styles.pickOwnerBtn}
                      onPress={() => setShowCaneOwnerPicker(true)}
                      activeOpacity={0.8}
                    >
                      <Ionicons name="people-circle-outline" size={20} color="#15803D" />
                      <Text style={styles.pickOwnerBtnText}>डायरेक्टरी से गन्ना मालिक चुनें / नया जोड़ें</Text>
                    </TouchableOpacity>

                    <Text style={[styles.inputLabel, { marginTop: 10 }]}>या मालिक का नाम लिखें</Text>
                    <View
                      style={[styles.codeFieldContainer, Boolean(validationErrors.caneOwner) && styles.inputFieldError]}
                      onTouchStart={markOwnerTouchInside}
                    >
                      <TextInput
                        style={styles.codeInput}
                        value={ownerNameInput}
                        onChangeText={v => {
                          const cleaned = sanitizeName(v);
                          setOwnerNameInput(cleaned);
                          setFormData(prev => ({ ...prev, caneOwner: cleaned }));
                          setValidationErrors(prev => ({ ...prev, caneOwner: undefined }));
                          setShowOwnerNameSuggestions(Boolean(cleaned.trim()));
                        }}
                        onFocus={() => {
                          markOwnerTouchInside();
                          if (ownerNameInput.trim()) setShowOwnerNameSuggestions(true);
                        }}
                        onBlur={() => {
                          setTimeout(() => {
                            if (!suppressOwnerTouchRef.current) {
                              clearUnselectedOwnerInput();
                            }
                          }, 160);
                        }}
                        placeholder="मालिक का नाम लिखें"
                        placeholderTextColor="#9CA3AF"
                      />
                      <TouchableOpacity
                        style={styles.fieldMicBtn}
                        onPressIn={markOwnerTouchInside}
                        onPress={() => startVoiceFor('ownerName')}
                        activeOpacity={0.7}
                      >
                        <Ionicons name="mic-outline" size={18} color="#15803D" />
                      </TouchableOpacity>
                    </View>

                    <FarmerNameSuggestionList
                      visible={showOwnerNameSuggestions}
                      query={ownerNameInput}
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
                {Boolean(validationErrors.caneOwner) && (
                  <View style={styles.inlineErrorRow}>
                    <Ionicons name="alert-circle" size={14} color="#DC2626" />
                    <Text style={styles.inlineErrorText}>{validationErrors.caneOwner}</Text>
                  </View>
                )}
              </View>
            )}
          </View>

          {/* ── 4. DATE SELECTION CARD ("पर्ची की तारीख") ── */}
          <View style={styles.formCard}>
            <View style={styles.cardHeaderRow}>
              <View style={styles.cardHeaderLeft}>
                <Ionicons name="calendar-outline" size={18} color="#15803D" />
                <Text style={styles.cardSectionTitle}>पर्ची की तारीख</Text>
              </View>
            </View>

            <View style={[styles.dateFieldWrapper, Boolean(validationErrors.date) && styles.inputFieldError]}>
              <TextInput
                style={styles.dateInputText}
                value={formData.date}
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
                  if (parsed) {
                    setFormData(prev => ({ ...prev, date: parsed }));
                    setValidationErrors(prev => ({ ...prev, date: undefined }));
                  }
                }}
              />
              <Ionicons name="calendar" size={18} color="#6B7280" style={{ marginLeft: 8 }} />
            </View>
            {Boolean(validationErrors.date) && (
              <View style={styles.inlineErrorRow}>
                <Ionicons name="alert-circle" size={14} color="#DC2626" />
                <Text style={styles.inlineErrorText}>{validationErrors.date}</Text>
              </View>
            )}

            <View style={styles.dateShortcutsRow}>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <TouchableOpacity
                  style={[
                    styles.dateShortcutChip,
                    formData.date === todayFormatted() && styles.dateShortcutChipActive,
                  ]}
                  onPress={() => {
                    setFormData(prev => ({ ...prev, date: todayFormatted() }));
                    setValidationErrors(prev => ({ ...prev, date: undefined }));
                  }}
                  activeOpacity={0.8}
                >
                  <Text
                    style={[
                      styles.dateShortcutChipText,
                      formData.date === todayFormatted() && styles.dateShortcutChipTextActive,
                    ]}
                  >
                    ✓ आज
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.dateShortcutChip,
                    formData.date === yesterdayFormatted() && styles.dateShortcutChipActive,
                  ]}
                  onPress={() => {
                    setFormData(prev => ({ ...prev, date: yesterdayFormatted() }));
                    setValidationErrors(prev => ({ ...prev, date: undefined }));
                  }}
                  activeOpacity={0.8}
                >
                  <Text
                    style={[
                      styles.dateShortcutChipText,
                      formData.date === yesterdayFormatted() && styles.dateShortcutChipTextActive,
                    ]}
                  >
                    कल
                  </Text>
                </TouchableOpacity>
              </View>

              <Text style={styles.dateFormatHint}>प्रारूप: DD/MM/YYYY</Text>
            </View>
          </View>

          {/* ── 5. WEIGHT / QUANTITY CARD ("तौल / मात्रा") ── */}
          <View style={styles.formCard}>
            <View style={styles.cardHeaderRow}>
              <View style={styles.cardHeaderLeft}>
                <Ionicons name="scale-outline" size={18} color="#15803D" />
                <Text style={styles.cardSectionTitle}>तौल / मात्रा</Text>
              </View>
              <View style={styles.badgeWeight}>
                <Text style={styles.badgeWeightText}>शुद्ध वजन</Text>
              </View>
            </View>

            <View style={[styles.weightBox, Boolean(validationErrors.quantity) && styles.weightBoxError]}>
              <Text style={styles.weightBoxLabel}>दर्ज वजन (क्विंटल में)</Text>

              <View style={styles.weightValueRow}>
                <TextInput
                  style={styles.weightLargeInput}
                  value={formData.quantity}
                  onChangeText={v => {
                    const cleaned = sanitizeQuantity(v);
                    setFormData(prev => ({ ...prev, quantity: cleaned }));
                    setValidationErrors(prev => ({ ...prev, quantity: undefined }));
                  }}
                  placeholder="00.00"
                  placeholderTextColor="#9CA3AF"
                  keyboardType="decimal-pad"
                  maxLength={8}
                />
                <Text style={styles.weightLargeUnit}>क्विंटल</Text>

                {/* Big Circular Mic Button */}
                <TouchableOpacity
                  style={[
                    styles.weightMicCircle,
                    isListening && activeVoiceTarget === 'quantity' && styles.weightMicCircleActive,
                  ]}
                  onPress={() => startVoiceFor('quantity')}
                  activeOpacity={0.8}
                >
                  <Ionicons name="mic" size={24} color="#FFFFFF" />
                </TouchableOpacity>
              </View>

              {Boolean(validationErrors.quantity) && (
                <View style={styles.inlineErrorRow}>
                  <Ionicons name="alert-circle" size={14} color="#DC2626" />
                  <Text style={styles.inlineErrorText}>{validationErrors.quantity}</Text>
                </View>
              )}

              <View style={styles.weightFooterRow}>
                <Text style={styles.weightFooterLeft}>कांटा पर्ची अनुसार भरें</Text>
                <Text style={styles.weightFooterRight}>1 क्विंटल = 100 कि.ग्रा.</Text>
              </View>
            </View>
          </View>

          {/* ── 6. OPTIONAL COMMENT CARD ("टिप्पणी (वैकल्पिक)") ── */}
          <View style={styles.formCard}>
            <View style={styles.cardHeaderRow}>
              <View style={styles.cardHeaderLeft}>
                <Ionicons name="reorder-three-outline" size={18} color="#15803D" />
                <Text style={styles.cardSectionTitle}>टिप्पणी (वैकल्पिक)</Text>
              </View>
              <TouchableOpacity
                style={[styles.smallFieldMic, isListening && activeVoiceTarget === 'comment' && styles.smallFieldMicActive]}
                onPress={() => startVoiceFor('comment')}
                activeOpacity={0.7}
              >
                <Ionicons name="mic" size={14} color={isListening && activeVoiceTarget === 'comment' ? '#FFFFFF' : '#15803D'} />
              </TouchableOpacity>
            </View>

            <TextInput
              style={styles.commentInput}
              value={formData.comment}
              onChangeText={v => setFormData(prev => ({ ...prev, comment: sanitizeComment(v) }))}
              placeholder="कोई जानकारी लिखें..."
              placeholderTextColor="#9CA3AF"
              multiline
              numberOfLines={3}
              maxLength={200}
            />
          </View>

          {/* ── 7. INFO BANNER ── */}
          <View style={styles.infoBanner}>
            <Ionicons name="information-circle-outline" size={18} color="#64748B" />
            <Text style={styles.infoBannerText}>
              पर्ची सुरक्षित करते ही डेटा ऑफलाइन व ऑनलाइन बैकअप में सुरक्षित हो जाएगा।
            </Text>
          </View>

          {/* ── 8. PRIMARY SAVE BUTTON ── */}
          <TouchableOpacity
            style={[
              styles.primarySaveButton,
              isLoading && styles.primarySaveButtonDisabled,
            ]}
            onPress={handleSaveTicket}
            disabled={isLoading}
            activeOpacity={0.85}
          >
            {isLoading ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <ActivityIndicator color="#FFFFFF" size="small" />
                <Text style={styles.primarySaveButtonText}>पर्ची सहेज रहे हैं...</Text>
              </View>
            ) : (
              <>
                <Ionicons name="checkmark-circle-outline" size={24} color="#FFFFFF" />
                <Text style={styles.primarySaveButtonText}>✓ पर्ची सुरक्षित करें</Text>
              </>
            )}
          </TouchableOpacity>
        </ScrollView>
      )}

      {/* ── 1. Farmer Directory Selection Modal ── */}
      <FarmerSelectionModal
        visible={showSelectionModal}
        farmers={matchingFarmers}
        searchedCode={formData.farmer_code}
        searchedName={formData.name}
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
        initialSearchQuery={ownerNameInput.trim()}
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
        prefillName={ownerNameInput.trim() || undefined}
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

      {/* ── 2. Duplicate Parchi Warning Modal ── */}
      <Modal
        visible={duplicateModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => {
          setDuplicateModalVisible(false);
          isSavingRef.current = false;
        }}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.warningIconCircle}>
              <Ionicons name="alert-circle" size={36} color="#D97706" />
            </View>
            <Text style={styles.modalTitle}>डुप्लीकेट पर्ची की चेतावनी</Text>
            <Text style={styles.modalDesc}>
              किसान &ldquo;{duplicateInfo?.name}&rdquo; के लिए {duplicateInfo?.date} की पर्ची पहले से दर्ज है।
            </Text>
            <View style={styles.duplicateNoticeBox}>
              <Ionicons name="information-circle" size={16} color="#92400E" />
              <Text style={styles.duplicateNoticeText}>
                क्या आप फिर भी इस तारीख पर एक और पर्ची सुरक्षित करना चाहते हैं?
              </Text>
            </View>

            <View style={styles.modalBtnRow}>
              <TouchableOpacity
                style={styles.modalBtnCancel}
                onPress={() => {
                  setDuplicateModalVisible(false);
                  isSavingRef.current = false;
                }}
              >
                <Text style={styles.modalBtnCancelText}>रद्द करें</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.modalBtnConfirm, { backgroundColor: '#D97706' }]}
                onPress={() => {
                  setDuplicateModalVisible(false);
                  if (duplicateInfo?.owner) {
                    performSave(duplicateInfo.owner);
                  }
                }}
              >
                <Text style={styles.modalBtnConfirmText}>फिर भी सहेजें</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* ── 3. Success Receipt Modal ── */}
      <Modal
        visible={successModalVisible}
        transparent
        animationType="slide"
        onRequestClose={handleAddNewAfterSuccess}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { paddingVertical: 24 }]}>
            <View style={styles.successIconCircle}>
              <Ionicons name="checkmark-circle" size={44} color="#15803D" />
            </View>
            <Text style={styles.successModalTitle}>पर्ची सुरक्षित हो गई!</Text>
            <Text style={styles.successModalSubtitle}>सत्र {selectedSeason} में नई पर्ची दर्ज की गई</Text>

            {/* Receipt Summary Card */}
            <View style={styles.receiptSummaryCard}>
              <View style={styles.receiptRow}>
                <Text style={styles.receiptLabel}>किसान का नाम</Text>
                <Text style={styles.receiptValue}>{lastSavedTicket?.name} (#{lastSavedTicket?.farmer_code})</Text>
              </View>
              <View style={styles.receiptDivider} />
              <View style={styles.receiptRow}>
                <Text style={styles.receiptLabel}>तारीख</Text>
                <Text style={styles.receiptValue}>{lastSavedTicket?.date}</Text>
              </View>
              <View style={styles.receiptDivider} />
              <View style={styles.receiptRow}>
                <Text style={styles.receiptLabel}>शुद्ध तौल</Text>
                <Text style={[styles.receiptValue, { color: '#15803D', fontWeight: '800' }]}>
                  {lastSavedTicket?.quantity} क्विंटल
                </Text>
              </View>
              <View style={styles.receiptDivider} />
              <View style={styles.receiptRow}>
                <Text style={styles.receiptLabel}>गन्ना स्वामित्व</Text>
                <Text style={styles.receiptValue}>{lastSavedTicket?.caneOwner}</Text>
              </View>
            </View>

            <View style={{ gap: 10, width: '100%', marginTop: 8 }}>
              <TouchableOpacity
                style={styles.modalBtnConfirm}
                onPress={handleAddNewAfterSuccess}
                activeOpacity={0.85}
              >
                <Ionicons name="add-circle-outline" size={18} color="#FFFFFF" />
                <Text style={styles.modalBtnConfirmText}>+ एक और पर्ची जोड़ें</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.modalBtnSecondary}
                onPress={() => {
                  setSuccessModalVisible(false);
                  isSavingRef.current = false;
                  router.push('/(tabs)/explore' as any);
                }}
                activeOpacity={0.85}
              >
                <Ionicons name="receipt-outline" size={17} color="#15803D" />
                <Text style={styles.modalBtnSecondaryText}>📋 पर्ची रजिस्टर देखें</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* ── 4. Microphone Permission Dialog Modal ── */}
      <Modal
        visible={showMicPermissionAlert}
        transparent
        animationType="fade"
        onRequestClose={() => setShowMicPermissionAlert(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={[styles.warningIconCircle, { backgroundColor: '#FEE2E2' }]}>
              <Ionicons name="mic-off-outline" size={32} color="#DC2626" />
            </View>
            <Text style={styles.modalTitle}>माइक्रोफ़ोन अनुमति आवश्यक है</Text>
            <Text style={styles.modalDesc}>
              बोलकर पर्ची भरने के लिए माइक्रोफ़ोन की अनुमति चाहिए।
            </Text>
            <View style={[styles.duplicateNoticeBox, { backgroundColor: '#FEF2F2' }]}>
              <Ionicons name="settings-outline" size={16} color="#991B1B" />
              <Text style={[styles.duplicateNoticeText, { color: '#991B1B' }]}>
                कृपया अपने फ़ोन की सेटिंग्स में जाकर Smart Kissan को माइक्रोफ़ोन अनुमति दें।
              </Text>
            </View>

            <TouchableOpacity
              style={[styles.modalBtnConfirm, { backgroundColor: '#15803D', marginTop: 12 }]}
              onPress={() => setShowMicPermissionAlert(false)}
            >
              <Text style={styles.modalBtnConfirmText}>समझ गया / ठीक है</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Profile Sidebar */}
      <ProfileSidebar
        visible={showSidebar}
        onClose={() => setShowSidebar(false)}
        onDataRestored={loadRecentFarmers}
      />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  headerContainer: {
    backgroundColor: '#1B5E20',
    paddingHorizontal: 16,
    paddingBottom: 14,
  },
  headerTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  headerLeftGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  backButton: {
    padding: 4,
    marginRight: 4,
  },
  headerTitle: {
    fontSize: 19,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  headerRightGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  speakerPill: {
    backgroundColor: '#2E7D32',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 18,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  speakerPillMuted: {
    backgroundColor: '#DC2626',
  },
  speakerPillText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  profileCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#0F3A15',
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentedControlWrapper: {
    flexDirection: 'row',
    backgroundColor: 'rgba(0,0,0,0.2)',
    borderRadius: 12,
    padding: 3,
  },
  segmentBtn: {
    flex: 1,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
    flexDirection: 'row',
  },
  segmentBtnActive: {
    backgroundColor: '#FFFFFF',
    ...Shadows.sm,
  },
  segmentBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: 'rgba(255,255,255,0.75)',
  },
  segmentBtnTextActive: {
    color: '#1B5E20',
    fontWeight: '800',
  },
  speakerToastBanner: {
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'center',
    marginTop: 8,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    ...Shadows.sm,
  },
  speakerToastText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#1F2937',
  },
  mainScrollView: {
    flex: 1,
    backgroundColor: '#F8FAF6',
  },
  scrollContent: {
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
    marginBottom: 14,
    ...Shadows.md,
  },
  successText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
  ttsBanner: {
    backgroundColor: '#DCFCE7',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#BBF7D0',
    padding: 12,
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 16,
    ...Shadows.sm,
  },
  ttsSpeakerCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#16A34A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  ttsPromptText: {
    fontSize: 14,
    fontWeight: '800',
    color: '#166534',
  },
  ttsSubText: {
    fontSize: 11,
    color: '#15803D',
    fontWeight: '600',
    marginTop: 2,
  },
  ttsMicCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#86EFAC',
  },
  ttsMicCircleActive: {
    backgroundColor: '#FEE2E2',
    borderColor: '#FCA5A5',
  },
  formCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    padding: 16,
    marginBottom: 16,
    ...Shadows.sm,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  cardHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  cardSectionTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#111827',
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
  badgeWeight: {
    backgroundColor: '#DCFCE7',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  badgeWeightText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#15803D',
  },
  inputLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: '#374151',
    marginBottom: 6,
  },
  codeFieldContainer: {
    backgroundColor: '#F0F4F8',
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  codeInput: {
    flex: 1,
    fontSize: 16,
    fontWeight: '700',
    color: '#111827',
    paddingVertical: 8,
  },
  fieldMicBtn: {
    padding: 6,
  },
  verifiedBox: {
    backgroundColor: '#EFF6FF',
    borderRadius: 12,
    padding: 12,
    marginTop: 12,
    borderWidth: 1,
    borderColor: '#DBEAFE',
  },
  verifiedBoxHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  verifiedBoxTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: '#15803D',
  },
  sattaNumText: {
    fontSize: 11,
    color: '#6B7280',
    fontWeight: '600',
  },
  verifiedDetailsGrid: {
    flexDirection: 'row',
    gap: 10,
  },
  verifiedDetailCol: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  verifiedColLabel: {
    fontSize: 11,
    color: '#6B7280',
    fontWeight: '600',
    marginBottom: 2,
  },
  verifiedColValueInput: {
    fontSize: 14,
    fontWeight: '800',
    color: '#111827',
    padding: 0,
  },
  textInputField: {
    backgroundColor: '#F0F4F8',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: '#111827',
  },
  recentFarmersTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#6B7280',
  },
  recentChipPill: {
    backgroundColor: '#F1F5F9',
    borderRadius: 20,
    paddingHorizontal: 12,
    paddingVertical: 7,
    marginRight: 8,
    flexDirection: 'row',
    alignItems: 'center',
  },
  recentChipPillActive: {
    backgroundColor: '#1B5E20',
  },
  recentChipPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#374151',
  },
  recentChipPillTextActive: {
    color: '#FFFFFF',
  },
  ownershipToggleRow: {
    flexDirection: 'row',
    gap: 10,
  },
  ownershipCard: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  ownershipCardActive: {
    backgroundColor: '#DCFCE7',
    borderColor: '#22C55E',
    borderWidth: 2,
  },
  ownershipCardText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#4B5563',
  },
  ownershipCardTextActive: {
    color: '#15803D',
  },
  dateFieldWrapper: {
    backgroundColor: '#F0F4F8',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  dateInputText: {
    flex: 1,
    fontSize: 15,
    fontWeight: '700',
    color: '#111827',
  },
  dateShortcutsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 10,
  },
  dateShortcutChip: {
    backgroundColor: '#EFF6FF',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  dateShortcutChipActive: {
    backgroundColor: '#1B5E20',
  },
  dateShortcutChipText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#1E40AF',
  },
  dateShortcutChipTextActive: {
    color: '#FFFFFF',
  },
  dateFormatHint: {
    fontSize: 11,
    color: '#6B7280',
    fontWeight: '500',
  },
  weightBox: {
    backgroundColor: '#F0F4F8',
    borderRadius: 14,
    padding: 14,
  },
  weightBoxLabel: {
    fontSize: 12,
    color: '#6B7280',
    fontWeight: '600',
  },
  weightValueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginVertical: 6,
  },
  weightLargeInput: {
    fontSize: 34,
    fontWeight: '800',
    color: '#111827',
    flex: 1,
    padding: 0,
  },
  weightLargeUnit: {
    fontSize: 17,
    fontWeight: '700',
    color: '#374151',
    marginRight: 14,
  },
  weightMicCircle: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: '#1B5E20',
    alignItems: 'center',
    justifyContent: 'center',
    ...Shadows.sm,
  },
  weightMicCircleActive: {
    backgroundColor: '#DC2626',
  },
  weightFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 6,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
  weightFooterLeft: {
    fontSize: 11,
    color: '#6B7280',
  },
  weightFooterRight: {
    fontSize: 11,
    fontWeight: '700',
    color: '#15803D',
  },
  commentInput: {
    backgroundColor: '#F0F4F8',
    borderRadius: 12,
    padding: 12,
    fontSize: 14,
    color: '#111827',
    minHeight: 70,
    textAlignVertical: 'top',
  },
  infoBanner: {
    backgroundColor: '#F1F5F9',
    borderRadius: 12,
    padding: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 18,
  },
  infoBannerText: {
    fontSize: 12,
    color: '#64748B',
    flex: 1,
    lineHeight: 16,
  },
  primarySaveButton: {
    backgroundColor: '#1B5E20',
    borderRadius: 16,
    paddingVertical: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginBottom: 30,
    ...Shadows.md,
  },
  primarySaveButtonDisabled: {
    opacity: 0.6,
  },
  primarySaveButtonText: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '800',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 20,
    width: '100%',
    maxWidth: 340,
    ...Shadows.modal,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#111827',
    textAlign: 'center',
    marginTop: 8,
  },
  modalDesc: {
    fontSize: 13,
    color: '#6B7280',
    textAlign: 'center',
    marginTop: 4,
  },
  modalInfoBox: {
    backgroundColor: '#EFF6FF',
    borderRadius: 12,
    padding: 14,
    marginVertical: 14,
    alignItems: 'center',
  },
  modalFarmerName: {
    fontSize: 16,
    fontWeight: '800',
    color: '#1E40AF',
  },
  modalFatherName: {
    fontSize: 13,
    color: '#4B5563',
    marginTop: 2,
  },
  modalBtnRow: {
    flexDirection: 'row',
    gap: 10,
  },
  modalBtnCancel: {
    flex: 1,
    minHeight: 48,
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: '#F3F4F6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalBtnCancelText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#4B5563',
  },
  modalBtnConfirm: {
    flex: 1,
    minHeight: 48,
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: '#1B5E20',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalBtnConfirmText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  modalBtnSecondary: {
    minHeight: 48,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: '#F0FDF4',
    borderWidth: 1.5,
    borderColor: '#BBF7D0',
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 6,
  },
  modalBtnSecondaryText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#15803D',
  },
  inputFieldError: {
    borderColor: '#DC2626',
    borderWidth: 1.5,
  },
  inlineErrorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 4,
  },
  inlineErrorText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#DC2626',
  },
  inlineSubErrorText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#DC2626',
    marginTop: 3,
  },
  farmerNotFoundBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#F0F9FF',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    marginTop: 6,
    borderWidth: 1,
    borderColor: '#BAE6FD',
  },
  farmerNotFoundText: {
    fontSize: 12,
    color: '#0369A1',
    fontWeight: '600',
    flex: 1,
  },
  weightBoxError: {
    borderColor: '#FCA5A5',
    borderWidth: 1.5,
  },
  warningIconCircle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: '#FEF3C7',
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
    marginBottom: 8,
  },
  duplicateNoticeBox: {
    backgroundColor: '#FFFBEB',
    borderRadius: 10,
    padding: 12,
    marginVertical: 12,
    borderWidth: 1,
    borderColor: '#FDE68A',
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
  },
  duplicateNoticeText: {
    fontSize: 12,
    color: '#92400E',
    fontWeight: '600',
    flex: 1,
    lineHeight: 17,
  },
  successIconCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: '#DCFCE7',
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
    marginBottom: 8,
  },
  successModalTitle: {
    fontSize: 20,
    fontWeight: '800',
    color: '#15803D',
    textAlign: 'center',
  },
  successModalSubtitle: {
    fontSize: 13,
    color: '#6B7280',
    textAlign: 'center',
    marginTop: 2,
    marginBottom: 14,
  },
  receiptSummaryCard: {
    backgroundColor: '#F8FAF6',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    width: '100%',
    marginBottom: 14,
  },
  receiptRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 4,
  },
  receiptLabel: {
    fontSize: 13,
    color: '#64748B',
    fontWeight: '500',
  },
  receiptValue: {
    fontSize: 13,
    color: '#0F172A',
    fontWeight: '700',
  },
  receiptDivider: {
    height: 1,
    backgroundColor: '#E2E8F0',
    marginVertical: 4,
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
    backgroundColor: '#DC2626',
  },
  selectedOwnerCard: {
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#BBF7D0',
    borderRadius: 12,
    padding: 12,
  },
  selectedOwnerName: {
    fontSize: 15,
    fontWeight: '700',
    color: '#15803D',
  },
  selectedOwnerSubRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginTop: 6,
  },
  selectedOwnerDetail: {
    fontSize: 12,
    color: '#4B5563',
  },
  changeOwnerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 10,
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
    gap: 8,
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#86EFAC',
    borderRadius: 12,
    paddingVertical: 12,
  },
  pickOwnerBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#15803D',
  },
});
