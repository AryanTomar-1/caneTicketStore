import React, { useState, useEffect, useRef, useCallback, useId } from 'react';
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
  Modal,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useIsFocused } from '@react-navigation/native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import * as Speech from 'expo-speech';
import { ExpoSpeechRecognitionModule, useSpeechRecognitionEvent } from 'expo-speech-recognition';

import {
  getTicketsBySeason,
  updateTicket,
  formatDateTime,
  checkDuplicate,
  getFarmerProfile,
} from '../utils/storage';
import {
  getAllFarmers,
  validateFarmerForParchiSave,
} from '../utils/farmerStorage';
import {
  formatDateInput,
  isValidDate,
  todayFormatted,
  yesterdayFormatted,
} from '../utils/dateHelpers';
import {
  sanitizeComment,
  sanitizeName,
  sanitizeQuantity,
  sanitizeFarmerCode,
} from '../utils/inputSanitizers';
import { Ticket, Farmer } from '../types';
import { getAllSeasons } from '../utils/season';
import ProfileSidebar from '../components/ProfileSidebar';
import {
  FarmerNameSuggestionList,
  FarmerRegistrationModal,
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
import { useSeason } from '../context/SeasonContext';
import { useBackup } from '../context/BackupContext';
import { Shadows } from '../constants/theme';

export default function EditParchiScreen(): React.ReactElement {
  const insets = useSafeAreaInsets();
  const isFocused = useIsFocused();
  const voiceSessionId = useId();
  const router = useRouter();
  const { id, seasonId: paramSeasonId } = useLocalSearchParams<{ id: string; seasonId?: string }>();
  const { selectedSeason } = useSeason();
  const season = paramSeasonId || selectedSeason;
  const { enqueueSave } = useBackup();

  const [ticket, setTicket] = useState<Ticket | null>(null);
  const [resolvedSeason, setResolvedSeason] = useState<string>(season);
  const [allTickets, setAllTickets] = useState<Ticket[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const isSavingRef = useRef<boolean>(false);
  const [showProfileSidebar, setShowProfileSidebar] = useState(false);

  const [editOwnerType, setEditOwnerType] = useState<'self' | 'other'>('self');
  const [activeMicField, setActiveMicField] = useState<'code' | 'name' | 'fatherName' | 'ownerName' | 'quantity' | 'comment' | null>(null);
  const [isListening, setIsListening] = useState(false);
  const [validationErrors, setValidationErrors] = useState<{ [key: string]: string }>({});

  const [allDirectoryFarmers, setAllDirectoryFarmers] = useState<Farmer[]>([]);
  const [loggedInUserFarmerId, setLoggedInUserFarmerId] = useState<string | null>(null);
  const [selectedParchiFarmer, setSelectedParchiFarmer] = useState<Farmer | null>(null);
  const [selectedCaneOwnerFarmer, setSelectedCaneOwnerFarmer] = useState<Farmer | null>(null);
  const [showParchiNameSuggestions, setShowParchiNameSuggestions] = useState<boolean>(false);
  const [showOwnerNameSuggestions, setShowOwnerNameSuggestions] = useState<boolean>(false);
  const [regModalTarget, setRegModalTarget] = useState<'parchi' | 'caneOwner' | null>(null);
  const [editingRegFarmer, setEditingRegFarmer] = useState<Farmer | null>(null);
  const [editingRegErrors, setEditingRegErrors] = useState<{ [key: string]: string } | undefined>(undefined);

  const [form, setForm] = useState({
    farmer_code: '',
    name: '',
    fatherName: '',
    caneOwner: 'मेरा गन्ना',
    date: '',
    quantity: '',
    comment: '',
  });

  // Refs for immediate clear-on-outside-tap / blur when searching without selecting
  const suppressParchiTouchRef = useRef(false);
  const suppressOwnerTouchRef = useRef(false);
  const selectedParchiRef = useRef<Farmer | null>(null);
  const selectedOwnerRef = useRef<Farmer | null>(null);
  const showParchiSuggestionsRef = useRef(false);
  const showOwnerSuggestionsRef = useRef(false);
  const formNameRef = useRef('');
  const formOwnerRef = useRef('');

  useEffect(() => {
    selectedParchiRef.current = selectedParchiFarmer;
    selectedOwnerRef.current = selectedCaneOwnerFarmer;
    showParchiSuggestionsRef.current = showParchiNameSuggestions;
    showOwnerSuggestionsRef.current = showOwnerNameSuggestions;
    formNameRef.current = form.name;
    formOwnerRef.current = form.caneOwner;
  }, [
    selectedParchiFarmer,
    selectedCaneOwnerFarmer,
    showParchiNameSuggestions,
    showOwnerNameSuggestions,
    form.name,
    form.caneOwner,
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
    if (!selectedParchiRef.current && formNameRef.current.trim()) {
      setForm(p => ({ ...p, name: '' }));
    }
    setShowParchiNameSuggestions(false);
  };

  const clearUnselectedOwnerInput = () => {
    if (!selectedOwnerRef.current && formOwnerRef.current.trim()) {
      setForm(p => ({ ...p, caneOwner: '' }));
    }
    setShowOwnerNameSuggestions(false);
  };

  const handleEditScreenTouchStart = () => {
    if (!suppressParchiTouchRef.current && showParchiSuggestionsRef.current && !selectedParchiRef.current) {
      clearUnselectedParchiInput();
    }
    if (!suppressOwnerTouchRef.current && showOwnerSuggestionsRef.current && !selectedOwnerRef.current) {
      clearUnselectedOwnerInput();
    }
  };

  const loadTicket = useCallback(async () => {
    if (!id) return;
    try {
      setLoading(true);
      let targetSeason = season;
      let tickets = await getTicketsBySeason(targetSeason);
      let found = tickets.find(t => t.id === id);

      if (!found && !paramSeasonId) {
        for (const s of getAllSeasons()) {
          if (s.id === targetSeason) continue;
          const seasonTickets = await getTicketsBySeason(s.id);
          const candidate = seasonTickets.find(t => t.id === id);
          if (candidate) {
            found = candidate;
            tickets = seasonTickets;
            targetSeason = candidate.seasonId || s.id;
            break;
          }
        }
      } else if (found?.seasonId) {
        targetSeason = found.seasonId;
      }

      setResolvedSeason(targetSeason);
      setAllTickets(tickets);
      if (found) {
        setTicket(found);
        const isSelf = found.caneOwner === 'मेरा गन्ना';
        setEditOwnerType(isSelf ? 'self' : 'other');
        setForm({
          farmer_code: found.farmer_code || '',
          name: found.name,
          fatherName: found.fatherName || '',
          caneOwner: found.caneOwner,
          date: found.date,
          quantity: String(found.quantity),
          comment: found.comment || '',
        });
      }
    } catch (e) {
      console.warn('Failed to load parchi for edit:', e);
    } finally {
      setLoading(false);
    }
  }, [id, paramSeasonId, season]);

  const loadDirectoryFarmers = useCallback(async () => {
    try {
      const list = await getAllFarmers();
      setAllDirectoryFarmers(list);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    loadTicket();
    loadDirectoryFarmers();
    getFarmerProfile()
      .then(p => {
        if (p?.farmerId) setLoggedInUserFarmerId(p.farmerId);
      })
      .catch(() => {});
  }, [loadTicket, loadDirectoryFarmers]);

  // Pre-link directory farmers for the loaded ticket so existing valid selections stay linked
  useEffect(() => {
    if (!ticket || allDirectoryFarmers.length === 0) return;
    const pId = ticket.parchiFarmerId || ticket.farmerId;
    if (pId && !selectedParchiFarmer && form.name.trim().toLowerCase() === (ticket.name || '').trim().toLowerCase()) {
      const f = allDirectoryFarmers.find(x => x.id === pId);
      if (f) setSelectedParchiFarmer(f);
    }
    if (
      ticket.caneOwnerFarmerId &&
      !selectedCaneOwnerFarmer &&
      form.caneOwner.trim().toLowerCase() === (ticket.caneOwner || '').trim().toLowerCase()
    ) {
      const co = allDirectoryFarmers.find(x => x.id === ticket.caneOwnerFarmerId);
      if (co) setSelectedCaneOwnerFarmer(co);
    }
  }, [ticket, allDirectoryFarmers]);

  // ── Speech Recognition ─────────────────────────────────────────────────────
  useEffect(() => {
    if (!isFocused && isVoiceSessionOwner(voiceSessionId)) {
      stopVoiceSession(voiceSessionId);
      setIsListening(false);
      setActiveMicField(null);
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
    setActiveMicField(null);
  });
  useSpeechRecognitionEvent('result', event => {
    if (!isFocused || !isVoiceSessionOwner(voiceSessionId)) return;
    const text = event.results[0]?.transcript ?? '';
    if (!text || !activeMicField) return;

    if (activeMicField === 'code') {
      const sanitized = sanitizeFarmerCode(text);
      handleFarmerCodeChange(sanitized);
    } else if (activeMicField === 'name') {
      const cleaned = sanitizeName(text);
      setForm(prev => ({ ...prev, name: cleaned }));
      setSelectedParchiFarmer(null);
      setShowParchiNameSuggestions(Boolean(cleaned.trim()));
      setValidationErrors(p => ({ ...p, name: '' }));
    } else if (activeMicField === 'fatherName') {
      setForm(prev => ({ ...prev, fatherName: sanitizeName(text) }));
      setValidationErrors(p => ({ ...p, fatherName: '' }));
    } else if (activeMicField === 'ownerName') {
      const cleaned = sanitizeName(text);
      setForm(prev => ({ ...prev, caneOwner: cleaned }));
      setSelectedCaneOwnerFarmer(null);
      setShowOwnerNameSuggestions(Boolean(cleaned.trim()));
    } else if (activeMicField === 'quantity') {
      const match = text.match(/[\d.]+/);
      if (match) {
        setForm(prev => ({ ...prev, quantity: sanitizeQuantity(match[0]) }));
      }
    } else if (activeMicField === 'comment') {
      setForm(prev => ({ ...prev, comment: sanitizeComment(text) }));
    }
    releaseVoiceSession(voiceSessionId);
    setActiveMicField(null);
    setIsListening(false);
  });
  useSpeechRecognitionEvent('error', () => {
    if (!isVoiceSessionOwner(voiceSessionId)) return;
    releaseVoiceSession(voiceSessionId);
    setIsListening(false);
    setActiveMicField(null);
  });

  const [showDuplicateModal, setShowDuplicateModal] = useState<boolean>(false);
  const [duplicateNoticeText, setDuplicateNoticeText] = useState<string>('');

  const startVoiceInput = async (field: 'code' | 'name' | 'fatherName' | 'ownerName' | 'quantity' | 'comment') => {
    try {
      if (isVoiceSessionOwner(voiceSessionId) && isListening) {
        stopVoiceSession(voiceSessionId);
        setIsListening(false);
        setActiveMicField(null);
        return;
      }
      const { granted } = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      if (!granted) {
        Alert.alert(
          'माइक्रोफ़ोन अनुमति आवश्यक है',
          'बोलकर पर्ची संपादित करने के लिए माइक्रोफ़ोन की अनुमति चाहिए। कृपया अपने फ़ोन की सेटिंग्स में जाकर Smart Kissan को माइक्रोफ़ोन अनुमति दें।'
        );
        return;
      }
      claimVoiceSession(voiceSessionId, () => {
        setIsListening(false);
        setActiveMicField(null);
      });
      setActiveMicField(field);
      setIsListening(true);
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      ExpoSpeechRecognitionModule.start({ lang: getVoiceLanguage(), interimResults: false });
    } catch (e) {
      console.warn('Voice input error:', e);
      releaseVoiceSession(voiceSessionId);
      setActiveMicField(null);
      setIsListening(false);
    }
  };

  const speakHelper = () => {
    try {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      Speech.stop();
      Speech.speak('पर्ची संपादित करें। फ़ील्ड बदलने हेतु बोलें या टैप करें।', {
        language: 'hi-IN',
        pitch: 1.0,
        rate: 0.95,
      });
    } catch (e) {
      console.warn('TTS error:', e);
    }
  };

  const handleFarmerCodeChange = (code: string) => {
    const sanitized = sanitizeFarmerCode(code);
    setForm(prev => {
      const next = { ...prev, farmer_code: sanitized };
      if (sanitized) {
        const found = allTickets.find(t => t.farmer_code?.toLowerCase() === sanitized.toLowerCase());
        if (found) {
          next.name = found.name;
          if (found.fatherName) next.fatherName = found.fatherName;
        }
      }
      return next;
    });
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

  // ── Save Handler ───────────────────────────────────────────────────────────
  const handleSave = async () => {
    if (!ticket || isSavingRef.current || isSaving) return;
    isSavingRef.current = true;
    try {
    const { farmer_code, name, fatherName, caneOwner, date, quantity } = form;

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

    // 1. Enforce Parchi Farmer Selection (never save raw search text)
    let resolvedParchiFarmer = selectedParchiFarmer;
    if (!resolvedParchiFarmer && name.trim().toLowerCase() === (ticket.name || '').trim().toLowerCase()) {
      const existingId = ticket.parchiFarmerId || ticket.farmerId;
      if (existingId) {
        resolvedParchiFarmer = allDirectoryFarmers.find(f => f.id === existingId) || null;
      }
    }
    if (!resolvedParchiFarmer) {
      errors.name =
        errors.name ||
        'कृपया सूची से सही किसान चुनें या "+ नया किसान जोड़ें" दबाएं। केवल खोज नाम सहेजा नहीं जा सकता।';
      setValidationErrors(errors);
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      setShowParchiNameSuggestions(Boolean(name.trim()));
      Alert.alert(
        'किसान चुनें',
        'कृपया डायरेक्टरी से सही किसान चुनें या नया किसान पंजीकृत करें। केवल खोज के लिए लिखा गया नाम सहेजा नहीं जा सकता।',
        [
          { text: 'ठीक है', style: 'cancel' },
          {
            text: '+ नया किसान जोड़ें',
            onPress: () => {
              setEditingRegFarmer(null);
              setEditingRegErrors(undefined);
              setRegModalTarget('parchi');
            },
          },
        ]
      );
      return;
    }

    // 2. Validate Parchi Farmer completeness & duplicates
    const parchiCheck = await validateFarmerForParchiSave(resolvedParchiFarmer.id, {
      name: name.trim(),
      fatherName: fatherName.trim(),
      farmerCode: farmer_code.trim(),
    });
    if (!parchiCheck.valid) {
      if (parchiCheck.fieldErrors.name) errors.name = parchiCheck.fieldErrors.name;
      if (parchiCheck.fieldErrors.fatherName) errors.fatherName = parchiCheck.fieldErrors.fatherName;
      setValidationErrors(errors);
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      Alert.alert(
        'किसान विवरण अधूरे हैं',
        parchiCheck.message || 'कृपया किसान की सभी अनिवार्य जानकारी भरें।',
        [
          { text: 'रद्द करें', style: 'cancel' },
          {
            text: 'विवरण पूरा करें',
            onPress: () => {
              if (parchiCheck.farmer) {
                setEditingRegFarmer(parchiCheck.farmer);
                setEditingRegErrors(parchiCheck.fieldErrors);
                setRegModalTarget('parchi');
              }
            },
          },
        ]
      );
      return;
    }

    // 3. Enforce Cane Owner Selection & completeness when 'other'
    if (editOwnerType === 'other') {
      let resolvedCo = selectedCaneOwnerFarmer;
      if (!resolvedCo && caneOwner.trim().toLowerCase() === (ticket.caneOwner || '').trim().toLowerCase()) {
        if (ticket.caneOwnerFarmerId) {
          resolvedCo = allDirectoryFarmers.find(f => f.id === ticket.caneOwnerFarmerId) || null;
        }
      }
      if (!resolvedCo) {
        errors.caneOwner =
          errors.caneOwner ||
          'कृपया सूची से गन्ना मालिक चुनें या "+ नया गन्ना मालिक जोड़ें" दबाएं। केवल खोज नाम सहेजा नहीं जा सकता।';
        setValidationErrors(errors);
        await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
        setShowOwnerNameSuggestions(Boolean(caneOwner.trim()));
        Alert.alert(
          'गन्ना मालिक चुनें',
          'कृपया सूची से सही गन्ना मालिक चुनें या नया गन्ना मालिक जोड़ें। केवल खोज के लिए लिखा गया नाम सहेजा नहीं जा सकता।',
          [
            { text: 'ठीक है', style: 'cancel' },
            {
              text: '+ नया जोड़ें',
              onPress: () => {
                setEditingRegFarmer(null);
                setEditingRegErrors(undefined);
                setRegModalTarget('caneOwner');
              },
            },
          ]
        );
        return;
      }

      const coCheck = await validateFarmerForParchiSave(resolvedCo.id);
      if (!coCheck.valid) {
        errors.caneOwner = coCheck.message || 'गन्ना मालिक का विवरण अधूरा है।';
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
                  setEditingRegFarmer(coCheck.farmer);
                  setEditingRegErrors(coCheck.fieldErrors);
                  setRegModalTarget('caneOwner');
                }
              },
            },
          ]
        );
        return;
      }
    }

    if (Object.keys(errors).length > 0) {
      setValidationErrors(errors);
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      Alert.alert('त्रुटि', 'कृपया फ़ॉर्म में दी गई त्रुटियाँ सुधारें।');
      return;
    }
    setValidationErrors({});

    try {
      const targetSeason = ticket.seasonId || resolvedSeason || season;
      const dup = await checkDuplicate(
        name.trim(),
        date.trim(),
        ticket.id,
        resolvedParchiFarmer.id,
        targetSeason
      );
      if (dup) {
        setDuplicateNoticeText(`"${name.trim()}" की ${date.trim()} की पर्ची पहले से मौजूद है। क्या आप फिर भी इसे अपडेट करना चाहते हैं?`);
        setShowDuplicateModal(true);
        return;
      }
      await applyUpdateTicket(resolvedParchiFarmer, selectedCaneOwnerFarmer);
    } catch (e: any) {
      Alert.alert('त्रुटि', e instanceof Error ? e.message : 'अपडेट नहीं हो सका।');
    }
    } finally {
      isSavingRef.current = false;
    }
  };

  const handleSelectParchiFarmer = (f: Farmer) => {
    setSelectedParchiFarmer(f);
    setShowParchiNameSuggestions(false);
    setForm(prev => ({
      ...prev,
      name: f.name,
      fatherName: f.fatherName || prev.fatherName,
      farmer_code: prev.farmer_code || f.farmerCode || '',
    }));
    setValidationErrors(p => ({ ...p, name: '', fatherName: '' }));
  };

  const handleSelectCaneOwnerFarmer = (f: Farmer) => {
    setSelectedCaneOwnerFarmer(f);
    setShowOwnerNameSuggestions(false);
    setForm(prev => ({ ...prev, caneOwner: f.name }));
    setValidationErrors(p => ({ ...p, caneOwner: '' }));
  };

  const handleEditRegSuccess = (f: Farmer) => {
    const target = regModalTarget;
    setRegModalTarget(null);
    setEditingRegFarmer(null);
    setEditingRegErrors(undefined);
    loadDirectoryFarmers();
    if (target === 'parchi') {
      handleSelectParchiFarmer(f);
    } else if (target === 'caneOwner') {
      handleSelectCaneOwnerFarmer(f);
    }
  };

  const applyUpdateTicket = async (
    overrideParchiFarmer?: Farmer | null,
    overrideCaneOwnerFarmer?: Farmer | null
  ) => {
    if (!ticket) return;
    isSavingRef.current = true;
    setIsSaving(true);
    try {
      const { farmer_code, name, fatherName, caneOwner, date, quantity, comment } = form;
      const qtyNum = parseFloat(quantity);
      const cleanName = name.trim();
      const cleanOwner = caneOwner.trim();

      const parchiFid =
        overrideParchiFarmer?.id ||
        selectedParchiFarmer?.id ||
        ticket.parchiFarmerId ||
        ticket.farmerId;

      const caneOwnerFid =
        editOwnerType === 'self' || cleanOwner === 'मेरा गन्ना'
          ? (loggedInUserFarmerId || undefined)
          : (overrideCaneOwnerFarmer?.id || selectedCaneOwnerFarmer?.id || ticket.caneOwnerFarmerId);

      const targetSeason = ticket.seasonId || resolvedSeason || season;
      await updateTicket(
        ticket.id,
        {
          farmer_code: farmer_code.trim(),
          farmerId: parchiFid,
          parchiFarmerId: parchiFid,
          caneOwnerFarmerId: caneOwnerFid,
          name: cleanName,
          fatherName: fatherName.trim(),
          caneOwner: cleanOwner,
          date: date.trim(),
          quantity: qtyNum,
          comment: comment.trim(),
        },
        targetSeason
      );

      enqueueSave(ticket.id, targetSeason || '').catch(() => {});
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      router.back();
    } catch (e: any) {
      Alert.alert('त्रुटि', e instanceof Error ? e.message : 'अपडेट नहीं हो सका।');
    } finally {
      isSavingRef.current = false;
      setIsSaving(false);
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

  return (
    <View style={[styles.container, { paddingTop: Math.max(insets.top, 14) }]}>
      <StatusBar barStyle="light-content" backgroundColor="#1B5E20" />

      {/* Top Header */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.headerBackBtn} activeOpacity={0.8}>
          <Ionicons name="arrow-back" size={24} color="#FFFFFF" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>पर्ची संपादित करें</Text>
        <View style={styles.headerRight}>
          <TouchableOpacity style={styles.headerSpeakerBtn} onPress={speakHelper} activeOpacity={0.8}>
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
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        onTouchStart={handleEditScreenTouchStart}
      >
        {/* Voice Assistant Banner */}
        <View style={styles.voiceAssistantBanner}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
            <Ionicons name="volume-high" size={18} color="#D97706" />
            <Text style={styles.voiceAssistantText}>
              {activeMicField
                ? 'सुन रहे हैं... बोलिए'
                : 'आवाज सहायता सक्रिय • बोलकर जानकारी बदलें'}
            </Text>
          </View>
          <View style={[styles.liveDot, isListening && { backgroundColor: '#22C55E' }]} />
        </View>

        {/* 1. Farmer Info Card */}
        <View style={styles.editCardContainer}>
          <View style={styles.cardHeaderWithBadge}>
            <View style={styles.headerIconBadge}>
              <Ionicons name="id-card-outline" size={20} color="#15803D" />
            </View>
            <Text style={styles.cardHeaderTitle}>किसान की जानकारी</Text>
            <View style={styles.requiredPill}>
              <Text style={styles.requiredPillText}>अनिवार्य</Text>
            </View>
          </View>

          {/* Farmer Code - Read Only */}
          <Text style={styles.editInputLabel}>किसान कोड</Text>
          <View style={styles.editCodeReadOnly}>
            <Ionicons name="lock-closed-outline" size={14} color="#6B7280" />
            <Text style={styles.editCodeReadOnlyText}>{form.farmer_code || '—'}</Text>
            <Text style={styles.editCodeReadOnlyHint}>संपादन योग्य नहीं</Text>
          </View>

          {/* Linked Farmer Summary Sub-card */}
          <View style={styles.linkedFarmerSubCard}>
            <View style={styles.linkedFarmerTop}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
                <Ionicons name="person-circle-outline" size={24} color="#15803D" />
                <Text style={styles.linkedFarmerName}>{form.name || 'किसान का नाम'}</Text>
              </View>
              <View style={styles.sattaBadge}>
                <Text style={styles.sattaBadgeText}>
                  सट्टा क्र. #{form.farmer_code || '—'}
                </Text>
              </View>
            </View>
            <Text style={styles.linkedFarmerFather}>पिता का नाम: {form.fatherName || '—'}</Text>
          </View>

          {/* Editable Name & Father Name */}
          <View style={{ flexDirection: 'row', gap: 10, marginTop: 12 }}>
            <View style={{ flex: 1 }} onTouchStart={markParchiTouchInside}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <Text style={styles.editInputLabel}>किसान का नाम *</Text>
                <TouchableOpacity
                  style={[styles.smallFieldMic, activeMicField === 'name' && styles.smallFieldMicActive]}
                  onPressIn={markParchiTouchInside}
                  onPress={() => startVoiceInput('name')}
                  activeOpacity={0.7}
                >
                  <Ionicons name="mic" size={14} color={activeMicField === 'name' ? '#FFFFFF' : '#15803D'} />
                </TouchableOpacity>
              </View>
              <TextInput
                style={[
                  styles.editGeneralInput,
                  validationErrors.name && styles.inputErrorBorder,
                ]}
                value={form.name}
                onChangeText={v => {
                  const cleaned = sanitizeName(v);
                  setValidationErrors(p => ({ ...p, name: '' }));
                  setSelectedParchiFarmer(null);
                  setForm(p => ({ ...p, name: cleaned }));
                  setShowParchiNameSuggestions(Boolean(cleaned.trim()));
                }}
                onFocus={() => {
                  markParchiTouchInside();
                  if (form.name.trim() && !selectedParchiFarmer) {
                    setShowParchiNameSuggestions(true);
                  }
                }}
                onBlur={() => {
                  setTimeout(() => {
                    if (!suppressParchiTouchRef.current) {
                      clearUnselectedParchiInput();
                    }
                  }, 160);
                }}
                placeholder="किसान का नाम"
                placeholderTextColor="#9CA3AF"
              />
              {Boolean(validationErrors.name) && (
                <Text style={styles.errorInlineText}>{validationErrors.name}</Text>
              )}
            </View>

            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <Text style={styles.editInputLabel}>पिता का नाम *</Text>
                <TouchableOpacity
                  style={[styles.smallFieldMic, activeMicField === 'fatherName' && styles.smallFieldMicActive]}
                  onPress={() => startVoiceInput('fatherName')}
                  activeOpacity={0.7}
                >
                  <Ionicons name="mic" size={14} color={activeMicField === 'fatherName' ? '#FFFFFF' : '#15803D'} />
                </TouchableOpacity>
              </View>
              <TextInput
                style={[
                  styles.editGeneralInput,
                  validationErrors.fatherName && styles.inputErrorBorder,
                ]}
                value={form.fatherName}
                onChangeText={v => {
                  setValidationErrors(p => ({ ...p, fatherName: '' }));
                  setForm(p => ({ ...p, fatherName: sanitizeName(v) }));
                }}
                placeholder="पिता का नाम"
                placeholderTextColor="#9CA3AF"
              />
              {Boolean(validationErrors.fatherName) && (
                <Text style={styles.errorInlineText}>{validationErrors.fatherName}</Text>
              )}
            </View>
          </View>

          <FarmerNameSuggestionList
            visible={showParchiNameSuggestions}
            query={form.name}
            farmers={allDirectoryFarmers}
            onInteractionStart={markParchiTouchInside}
            onSelect={handleSelectParchiFarmer}
            onAddNew={() => {
              setShowParchiNameSuggestions(false);
              setRegModalTarget('parchi');
            }}
            onClose={() => clearUnselectedParchiInput()}
            addNewLabel="+ नया किसान जोड़ें"
          />
        </View>

        {/* 2. Cane Owner Card */}
        <View style={styles.editCardContainer}>
          <View style={styles.cardHeaderWithBadge}>
            <View style={styles.headerIconBadge}>
              <MaterialCommunityIcons name="tractor" size={20} color="#15803D" />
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
                setForm(p => ({ ...p, caneOwner: 'मेरा गन्ना' }));
              }}
              activeOpacity={0.8}
            >
              <Ionicons
                name="leaf"
                size={22}
                color={editOwnerType === 'self' ? '#15803D' : '#64748B'}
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
                color={editOwnerType === 'self' ? '#15803D' : '#94A3B8'}
                style={{ marginTop: 6 }}
              />
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.ownerToggleCard,
                editOwnerType === 'other' && styles.ownerToggleCardActive,
              ]}
              onPress={() => {
                setEditOwnerType('other');
                if (form.caneOwner === 'मेरा गन्ना') {
                  setForm(p => ({ ...p, caneOwner: '' }));
                }
              }}
              activeOpacity={0.8}
            >
              <Ionicons
                name="people"
                size={22}
                color={editOwnerType === 'other' ? '#15803D' : '#64748B'}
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
                color={editOwnerType === 'other' ? '#15803D' : '#94A3B8'}
                style={{ marginTop: 6 }}
              />
            </TouchableOpacity>
          </View>

          {editOwnerType === 'other' && (
            <View style={{ marginTop: 12 }} onTouchStart={markOwnerTouchInside}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <Text style={styles.editInputLabel}>मालिक का नाम दर्ज करें *</Text>
                <TouchableOpacity
                  style={[styles.smallFieldMic, activeMicField === 'ownerName' && styles.smallFieldMicActive]}
                  onPressIn={markOwnerTouchInside}
                  onPress={() => startVoiceInput('ownerName')}
                  activeOpacity={0.7}
                >
                  <Ionicons name="mic" size={14} color={activeMicField === 'ownerName' ? '#FFFFFF' : '#15803D'} />
                </TouchableOpacity>
              </View>
              <TextInput
                style={[
                  styles.editGeneralInput,
                  validationErrors.caneOwner && styles.inputErrorBorder,
                ]}
                value={form.caneOwner}
                onChangeText={v => {
                  const cleaned = sanitizeName(v);
                  setValidationErrors(p => ({ ...p, caneOwner: '' }));
                  setSelectedCaneOwnerFarmer(null);
                  setForm(p => ({ ...p, caneOwner: cleaned }));
                  setShowOwnerNameSuggestions(Boolean(cleaned.trim()));
                }}
                onFocus={() => {
                  markOwnerTouchInside();
                  if (form.caneOwner.trim() && !selectedCaneOwnerFarmer) {
                    setShowOwnerNameSuggestions(true);
                  }
                }}
                onBlur={() => {
                  setTimeout(() => {
                    if (!suppressOwnerTouchRef.current) {
                      clearUnselectedOwnerInput();
                    }
                  }, 160);
                }}
                placeholder="उदा. राम सिंह"
                placeholderTextColor="#9CA3AF"
              />
              {Boolean(validationErrors.caneOwner) && (
                <Text style={styles.errorInlineText}>{validationErrors.caneOwner}</Text>
              )}

              <FarmerNameSuggestionList
                visible={showOwnerNameSuggestions}
                query={form.caneOwner}
                farmers={allDirectoryFarmers}
                onInteractionStart={markOwnerTouchInside}
                onSelect={handleSelectCaneOwnerFarmer}
                onAddNew={() => {
                  setShowOwnerNameSuggestions(false);
                  setRegModalTarget('caneOwner');
                }}
                onClose={() => clearUnselectedOwnerInput()}
                addNewLabel="+ नया गन्ना मालिक जोड़ें"
              />
            </View>
          )}
        </View>

        {/* 3. Date Card */}
        <View style={styles.editCardContainer}>
          <View style={styles.cardHeaderWithBadge}>
            <View style={styles.headerIconBadge}>
              <Ionicons name="calendar-outline" size={20} color="#15803D" />
            </View>
            <Text style={styles.cardHeaderTitle}>पर्ची की तारीख</Text>
          </View>

          <Text style={styles.editInputLabel}>तारीख (DD/MM/YYYY)</Text>
          <View style={styles.editDateInputRow}>
            <TextInput
              style={[
                styles.editGeneralInput,
                { flex: 1, borderWidth: 0, backgroundColor: 'transparent' },
                validationErrors.date && styles.inputErrorBorder,
              ]}
              value={form.date}
              onChangeText={v => {
                setValidationErrors(p => ({ ...p, date: '' }));
                setForm(p => ({ ...p, date: formatDateInput(v) }));
              }}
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
                  setValidationErrors(p => ({ ...p, date: '' }));
                  setForm(p => ({ ...p, date: parsed }));
                }
              }}
            />
            <Ionicons name="calendar" size={20} color="#334155" style={{ marginLeft: 8, marginRight: 10 }} />
          </View>
          {Boolean(validationErrors.date) && (
            <Text style={styles.errorInlineText}>{validationErrors.date}</Text>
          )}

          {/* Quick Date Chips */}
          <View style={styles.quickDateChipsRow}>
            <TouchableOpacity
              style={[
                styles.quickDateChip,
                form.date === todayFormatted() && styles.quickDateChipActive,
              ]}
              onPress={() => {
                setValidationErrors(p => ({ ...p, date: '' }));
                setForm(p => ({ ...p, date: todayFormatted() }));
              }}
              activeOpacity={0.8}
            >
              <Text
                style={[
                  styles.quickDateChipText,
                  form.date === todayFormatted() && styles.quickDateChipTextActive,
                ]}
              >
                आज
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.quickDateChip,
                form.date === yesterdayFormatted() && styles.quickDateChipActive,
              ]}
              onPress={() => {
                setValidationErrors(p => ({ ...p, date: '' }));
                setForm(p => ({ ...p, date: yesterdayFormatted() }));
              }}
              activeOpacity={0.8}
            >
              <Text
                style={[
                  styles.quickDateChipText,
                  form.date === yesterdayFormatted() && styles.quickDateChipTextActive,
                ]}
              >
                कल
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.quickDateChip,
                form.date === ticket.date && styles.quickDateChipOriginalActive,
              ]}
              onPress={() => {
                setValidationErrors(p => ({ ...p, date: '' }));
                setForm(p => ({ ...p, date: ticket.date }));
              }}
              activeOpacity={0.8}
            >
              <Text
                style={[
                  styles.quickDateChipText,
                  form.date === ticket.date && styles.quickDateChipOriginalTextActive,
                ]}
              >
                {getHindiDateChipLabel(ticket.date)}{' '}
                {form.date === ticket.date ? '✓' : ''}
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* 4. Weight Card */}
        <View style={styles.editCardContainer}>
          <View style={styles.cardHeaderWithBadge}>
            <View style={styles.headerIconBadge}>
              <Ionicons name="hourglass-outline" size={20} color="#15803D" />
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
                  value={form.quantity}
                  onChangeText={v => {
                    setValidationErrors(p => ({ ...p, quantity: '' }));
                    setForm(p => ({ ...p, quantity: sanitizeQuantity(v) }));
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
                activeMicField === 'quantity' && styles.weightMicCircleActive,
              ]}
              onPress={() => startVoiceInput('quantity')}
              activeOpacity={0.8}
            >
              <Ionicons name="mic" size={24} color="#FFFFFF" />
            </TouchableOpacity>
          </View>
          {Boolean(validationErrors.quantity) && (
            <Text style={styles.errorInlineText}>{validationErrors.quantity}</Text>
          )}
          <Text style={styles.weightFootnote}>
            ⓘ कांटा पर्ची अनुसार भरें • 1 क्विंटल = 100 कि.ग्रा.
          </Text>
        </View>

        {/* 5. Comment Card */}
        <View style={styles.editCardContainer}>
          <View style={styles.cardHeaderWithBadge}>
            <View style={styles.headerIconBadge}>
              <Ionicons name="reorder-three-outline" size={22} color="#15803D" />
            </View>
            <Text style={styles.cardHeaderTitle}>टिप्पणी (वैकल्पिक)</Text>
            <TouchableOpacity
              style={[
                styles.commentMicCircle,
                activeMicField === 'comment' && styles.commentMicCircleActive,
              ]}
              onPress={() => startVoiceInput('comment')}
              activeOpacity={0.8}
            >
              <Ionicons
                name="mic"
                size={18}
                color={activeMicField === 'comment' ? '#FFFFFF' : '#15803D'}
              />
            </TouchableOpacity>
          </View>

          <TextInput
            style={styles.commentTextArea}
            value={form.comment}
            onChangeText={v => setForm(p => ({ ...p, comment: sanitizeComment(v) }))}
            placeholder="उदा. समय पर तौल संपन्न हुई। वाहन नंबर आदि।"
            placeholderTextColor="#9CA3AF"
            multiline
            numberOfLines={3}
          />
        </View>

        {/* 6. Audit / Last Modified strip */}
        <View style={styles.auditStrip}>
          <View style={styles.auditClockCircle}>
            <Ionicons name="time-outline" size={20} color="#475569" />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.auditStripTitle}>
              अंतिम बदलाव: {formatDateTime(ticket.createdAt || ticket.date)}
            </Text>
            <Text style={styles.auditStripSub}>
              सीजन: {ticket.seasonId || season} • पर्ची क्र.: #{ticket.id.slice(-6)}
            </Text>
          </View>
        </View>

        {/* 7. Save CTA Button */}
        <TouchableOpacity
          style={[styles.saveEditCtaBtn, isSaving && { opacity: 0.7 }]}
          onPress={handleSave}
          disabled={isSaving}
          activeOpacity={0.85}
        >
          {isSaving ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <ActivityIndicator color="#FFFFFF" size="small" />
              <Text style={styles.saveEditCtaText}>बदलाव सुरक्षित हो रहे हैं...</Text>
            </View>
          ) : (
            <>
              <Ionicons name="checkmark-circle" size={20} color="#FFFFFF" />
              <Text style={styles.saveEditCtaText}>✓ बदलाव सेव करें</Text>
            </>
          )}
        </TouchableOpacity>

        {/* 8. Cancel Button */}
        <TouchableOpacity style={styles.cancelEditBtn} onPress={() => router.back()} activeOpacity={0.7}>
          <Text style={styles.cancelEditBtnText}>रद्द करें और वापस जाएं</Text>
        </TouchableOpacity>
      </ScrollView>

      {/* Duplicate Modal */}
      <Modal
        visible={showDuplicateModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowDuplicateModal(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContentCard}>
            <View style={styles.modalWarningIconCircle}>
              <Ionicons name="alert-circle" size={36} color="#D97706" />
            </View>
            <Text style={styles.modalHeaderTitle}>डुप्लीकेट पर्ची की चेतावनी</Text>
            <Text style={styles.modalDescText}>{duplicateNoticeText}</Text>
            <View style={styles.modalInfoStrip}>
              <Ionicons name="information-circle" size={16} color="#92400E" />
              <Text style={styles.modalInfoStripText}>
                क्या आप फिर भी इस पर्ची को इन्हीं विवरणों के साथ अपडेट करना चाहते हैं?
              </Text>
            </View>

            <View style={styles.modalActionButtonsRow}>
              <TouchableOpacity
                style={styles.modalCancelActionButton}
                onPress={() => setShowDuplicateModal(false)}
              >
                <Text style={styles.modalCancelActionButtonText}>रद्द करें</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.modalConfirmActionButton}
                onPress={() => {
                  setShowDuplicateModal(false);
                  applyUpdateTicket();
                }}
              >
                <Text style={styles.modalConfirmActionButtonText}>फिर भी अपडेट करें</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* New Farmer Registration Modal */}
      <FarmerRegistrationModal
        visible={regModalTarget !== null}
        prefillCode={regModalTarget === 'parchi' ? form.farmer_code.trim() || undefined : undefined}
        prefillName={
          regModalTarget === 'parchi'
            ? form.name.trim() || undefined
            : regModalTarget === 'caneOwner'
            ? form.caneOwner.trim() || undefined
            : undefined
        }
        prefillFatherName={regModalTarget === 'parchi' ? form.fatherName.trim() || undefined : undefined}
        existingFarmerToEdit={editingRegFarmer}
        initialErrors={editingRegErrors}
        isCaneOwnerMode={regModalTarget === 'caneOwner'}
        onSuccess={handleEditRegSuccess}
        onClose={() => {
          setRegModalTarget(null);
          setEditingRegFarmer(null);
          setEditingRegErrors(undefined);
        }}
      />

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
  voiceAssistantBanner: {
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 11,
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
  editCardContainer: {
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
    gap: 8,
    marginBottom: 14,
  },
  headerIconBadge: {
    width: 30,
    height: 30,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardHeaderTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#0F172A',
    flex: 1,
  },
  requiredPill: {
    backgroundColor: '#FEE2E2',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  requiredPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#DC2626',
  },
  editInputLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 6,
  },
  editInputWithMicRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F1F5F9',
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 4,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  editCodeInput: {
    flex: 1,
    fontSize: 18,
    fontWeight: '900',
    color: '#0F172A',
    paddingVertical: 8,
  },
  inputMicCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#86EFAC',
    alignItems: 'center',
    justifyContent: 'center',
  },
  inputMicCircleActive: {
    backgroundColor: '#15803D',
  },
  linkedFarmerSubCard: {
    backgroundColor: '#EFF6FF',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: '#DBEAFE',
    marginTop: 10,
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
    color: '#0F172A',
  },
  sattaBadge: {
    backgroundColor: '#E2E8F0',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  sattaBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#475569',
  },
  linkedFarmerFather: {
    fontSize: 13,
    color: '#334155',
    fontWeight: '600',
  },
  linkedFarmerFootnote: {
    fontSize: 11,
    color: '#15803D',
    fontStyle: 'italic',
    marginTop: 6,
  },
  editGeneralInput: {
    backgroundColor: '#F1F5F9',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 14,
    color: '#0F172A',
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
    backgroundColor: '#F1F5F9',
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    paddingVertical: 16,
    paddingHorizontal: 10,
    alignItems: 'center',
  },
  ownerToggleCardActive: {
    backgroundColor: '#BBF7D0',
    borderColor: '#86EFAC',
  },
  ownerToggleTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#475569',
    marginTop: 6,
  },
  ownerToggleTitleActive: {
    fontWeight: '800',
    color: '#14532D',
  },
  editDateInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F1F5F9',
    borderRadius: 14,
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
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderWidth: 1,
    borderColor: '#DBEAFE',
  },
  quickDateChipActive: {
    backgroundColor: '#DCFCE7',
    borderColor: '#15803D',
  },
  quickDateChipOriginalActive: {
    backgroundColor: '#BBF7D0',
    borderColor: '#86EFAC',
  },
  quickDateChipText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#1E40AF',
  },
  quickDateChipTextActive: {
    color: '#15803D',
  },
  quickDateChipOriginalTextActive: {
    color: '#14532D',
    fontWeight: '800',
  },
  pureWeightBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: '#BBF7D0',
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
    backgroundColor: '#EFF6FF',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#DBEAFE',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  weightInputSublabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#64748B',
  },
  weightNumberInput: {
    fontSize: 38,
    fontWeight: '900',
    color: '#064E3B',
    minWidth: 110,
  },
  weightUnitSuffix: {
    fontSize: 20,
    fontWeight: '800',
    color: '#15803D',
    marginLeft: 8,
  },
  weightMicCircle: {
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: '#166534',
    alignItems: 'center',
    justifyContent: 'center',
    ...Shadows.sm,
  },
  weightMicCircleActive: {
    backgroundColor: '#D97706',
  },
  weightFootnote: {
    fontSize: 11,
    color: '#92400E',
    marginTop: 8,
  },
  commentMicCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#86EFAC',
    alignItems: 'center',
    justifyContent: 'center',
  },
  commentMicCircleActive: {
    backgroundColor: '#15803D',
  },
  commentTextArea: {
    backgroundColor: '#EFF6FF',
    borderRadius: 14,
    padding: 14,
    fontSize: 14,
    color: '#0F172A',
    textAlignVertical: 'top',
    height: 80,
    borderWidth: 1,
    borderColor: '#DBEAFE',
  },
  auditStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#EFF6FF',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#DBEAFE',
    marginBottom: 16,
  },
  auditClockCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  auditStripTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: '#0F172A',
  },
  auditStripSub: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 2,
  },
  saveEditCtaBtn: {
    backgroundColor: '#166534',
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
    fontSize: 17,
    fontWeight: '800',
  },
  cancelEditBtn: {
    paddingVertical: 12,
    alignItems: 'center',
  },
  cancelEditBtnText: {
    color: '#475569',
    fontSize: 14,
    fontWeight: '700',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  modalContentCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 20,
    width: '100%',
    maxWidth: 340,
    ...Shadows.modal,
  },
  modalWarningIconCircle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: '#FEF3C7',
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
    marginBottom: 8,
  },
  modalHeaderTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#111827',
    textAlign: 'center',
    marginTop: 4,
  },
  modalDescText: {
    fontSize: 13,
    color: '#6B7280',
    textAlign: 'center',
    marginTop: 6,
    lineHeight: 18,
  },
  modalInfoStrip: {
    backgroundColor: '#FFFBEB',
    borderRadius: 10,
    padding: 12,
    marginVertical: 14,
    borderWidth: 1,
    borderColor: '#FDE68A',
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
  },
  modalInfoStripText: {
    fontSize: 12,
    color: '#92400E',
    fontWeight: '600',
    flex: 1,
    lineHeight: 17,
  },
  modalActionButtonsRow: {
    flexDirection: 'row',
    gap: 10,
  },
  modalCancelActionButton: {
    flex: 1,
    minHeight: 48,
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: '#F3F4F6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalCancelActionButtonText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#4B5563',
  },
  modalConfirmActionButton: {
    flex: 1,
    minHeight: 48,
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: '#D97706',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalConfirmActionButtonText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  smallFieldMic: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#DCFCE7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  smallFieldMicActive: {
    backgroundColor: '#15803D',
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
});
