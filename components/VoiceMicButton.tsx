// ─── components/VoiceMicButton.tsx ────────────────────────────────────────────
// Reusable, collision-free microphone button for any TextInput or edit modal.
// Only the button that started speech recognition processes the transcript.

import React, { useState, useId, useEffect } from 'react';
import {
  TouchableOpacity,
  Text,
  StyleSheet,
  Alert,
  StyleProp,
  ViewStyle,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useIsFocused } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import {
  ExpoSpeechRecognitionModule,
  useSpeechRecognitionEvent,
} from 'expo-speech-recognition';
import { formatDateInput, todayFormatted, yesterdayFormatted } from '../utils/dateHelpers';
import { normalizeDigits } from '../utils/inputSanitizers';

// ─── Module-Level Voice Language Preference (hi-IN | en-IN) ────────────────────

export type VoiceLanguage = 'hi-IN' | 'en-IN';

const VOICE_LANG_STORAGE_KEY = '@cane_voice_lang';
let _voiceLanguage: VoiceLanguage = 'hi-IN';
let _voiceLanguageLoaded = false;
const _voiceLangListeners = new Set<(lang: VoiceLanguage) => void>();

export const getVoiceLanguage = (): VoiceLanguage => _voiceLanguage;

export const loadVoiceLanguage = async (): Promise<VoiceLanguage> => {
  if (_voiceLanguageLoaded) return _voiceLanguage;
  _voiceLanguageLoaded = true;
  try {
    const saved = await AsyncStorage.getItem(VOICE_LANG_STORAGE_KEY);
    if (saved === 'hi-IN' || saved === 'en-IN') {
      _voiceLanguage = saved;
      _voiceLangListeners.forEach(cb => cb(_voiceLanguage));
    }
  } catch {
    // ignore
  }
  return _voiceLanguage;
};

export const setVoiceLanguage = async (lang: VoiceLanguage): Promise<void> => {
  _voiceLanguage = lang;
  _voiceLanguageLoaded = true;
  _voiceLangListeners.forEach(cb => cb(lang));
  try {
    await AsyncStorage.setItem(VOICE_LANG_STORAGE_KEY, lang);
  } catch {
    // ignore
  }
};

export const useVoiceLanguage = (): [VoiceLanguage, (lang: VoiceLanguage) => Promise<void>] => {
  const [lang, setLang] = useState<VoiceLanguage>(_voiceLanguage);

  useEffect(() => {
    _voiceLangListeners.add(setLang);
    void loadVoiceLanguage();
    return () => {
      _voiceLangListeners.delete(setLang);
    };
  }, []);

  return [lang, setVoiceLanguage];
};

// ─── Module-Level Active Mic Coordination ─────────────────────────────────────

let activeMicId: string | null = null;
const activeStopListeners = new Map<string, () => void>();

/**
 * Returns true whenever any `<VoiceMicButton />` instance or coordinated voice
 * session is actively listening.
 */
export const isVoiceMicButtonActive = (): boolean => activeMicId !== null;

/**
 * Returns true when `ownerId` owns the currently active speech session.
 */
export const isVoiceSessionOwner = (ownerId: string): boolean => activeMicId === ownerId;

/**
 * Claims exclusive ownership of the global speech recognition session.
 * Any previous active owner is notified and stopped before claiming.
 */
export const claimVoiceSession = (ownerId: string, onForceStop?: () => void): void => {
  if (activeMicId && activeMicId !== ownerId) {
    const prevReset = activeStopListeners.get(activeMicId);
    prevReset?.();
    activeMicId = null;
    try {
      ExpoSpeechRecognitionModule.stop();
    } catch {
      // ignore
    }
  }
  if (onForceStop) {
    activeStopListeners.set(ownerId, onForceStop);
  }
  activeMicId = ownerId;
};

/**
 * Releases ownership if `ownerId` is the current owner.
 */
export const releaseVoiceSession = (ownerId: string): void => {
  activeStopListeners.delete(ownerId);
  if (activeMicId === ownerId) {
    activeMicId = null;
  }
};

/**
 * Stops speech recognition and releases ownership if `ownerId` is active.
 */
export const stopVoiceSession = (ownerId: string): void => {
  if (activeMicId === ownerId) {
    activeMicId = null;
    try {
      ExpoSpeechRecognitionModule.stop();
    } catch {
      // ignore
    }
  }
  activeStopListeners.delete(ownerId);
};

/**
 * Helper to parse spoken date phrases ("आज", "कल", or digits like "07 12 2026").
 */
export const parseVoiceDate = (transcript: string): string | null => {
  const lower = (transcript || '').toLowerCase();
  if (lower.includes('आज') || lower.includes('today')) {
    return todayFormatted();
  }
  if (lower.includes('कल') || lower.includes('yesterday')) {
    return yesterdayFormatted();
  }
  const digits = normalizeDigits(transcript).replace(/[^\d]/g, '');
  if (!digits) return null;
  return formatDateInput(digits.slice(0, 8));
};

/**
 * Helper to parse spoken numbers (quantity, rate, farmer code digits, mobile).
 */
export const parseVoiceNumber = (transcript: string): string => {
  const normalized = normalizeDigits(transcript || '');
  const match = normalized.match(/(\d+(?:\.\d+)?)/);
  if (match && match[1]) return match[1];
  return normalized.replace(/[^\d.]/g, '');
};

// ─── Component ────────────────────────────────────────────────────────────────

export interface VoiceMicButtonProps {
  onResult: (transcript: string) => void;
  onPressIn?: () => void;
  interimResults?: boolean;
  size?: number;
  variant?: 'inline' | 'badge' | 'compact';
  label?: string;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}

export const VoiceMicButton = ({
  onResult,
  onPressIn,
  interimResults = true,
  size = 16,
  variant = 'inline',
  label = 'बोलें',
  style,
  accessibilityLabel = 'बोलकर लिखें',
}: VoiceMicButtonProps) => {
  const instanceId = useId();
  const isFocused = useIsFocused();
  const [isListening, setIsListening] = useState(false);

  useEffect(() => {
    activeStopListeners.set(instanceId, () => setIsListening(false));
    return () => {
      stopVoiceSession(instanceId);
    };
  }, [instanceId]);

  useEffect(() => {
    if (!isFocused && isVoiceSessionOwner(instanceId)) {
      stopVoiceSession(instanceId);
      setIsListening(false);
    }
  }, [isFocused, instanceId]);

  useSpeechRecognitionEvent('start', () => {
    if (isFocused && isVoiceSessionOwner(instanceId)) {
      setIsListening(true);
    }
  });

  useSpeechRecognitionEvent('result', event => {
    if (!isFocused || !isVoiceSessionOwner(instanceId)) return;
    const text = event.results[0]?.transcript ?? '';
    if (text) {
      onResult(text);
    }
  });

  useSpeechRecognitionEvent('end', () => {
    if (isVoiceSessionOwner(instanceId)) {
      releaseVoiceSession(instanceId);
      setIsListening(false);
    }
  });

  useSpeechRecognitionEvent('error', () => {
    if (isVoiceSessionOwner(instanceId)) {
      releaseVoiceSession(instanceId);
      setIsListening(false);
    }
  });

  const handlePress = async () => {
    try {
      if (isVoiceSessionOwner(instanceId) && isListening) {
        stopVoiceSession(instanceId);
        setIsListening(false);
        return;
      }

      const { granted } = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      if (!granted) {
        Alert.alert(
          'माइक्रोफ़ोन अनुमति आवश्यक है',
          'बोलकर भरने के लिए कृपया ऐप को माइक्रोफ़ोन की अनुमति दें।'
        );
        return;
      }

      claimVoiceSession(instanceId, () => setIsListening(false));
      setIsListening(true);
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      ExpoSpeechRecognitionModule.start({ lang: getVoiceLanguage(), interimResults });
    } catch (e) {
      console.warn('VoiceMicButton error:', e);
      releaseVoiceSession(instanceId);
      setIsListening(false);
    }
  };

  if (variant === 'badge') {
    return (
      <TouchableOpacity
        style={[
          styles.badgeBtn,
          isListening && styles.activeBtn,
          style,
        ]}
        onPressIn={onPressIn}
        onPress={handlePress}
        activeOpacity={0.75}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
      >
        <Ionicons
          name={isListening ? 'mic' : 'mic-outline'}
          size={size}
          color={isListening ? '#FFFFFF' : '#15803D'}
        />
        <Text style={[styles.badgeText, isListening && styles.activeText]}>
          {isListening ? 'सुन रहे हैं...' : label}
        </Text>
      </TouchableOpacity>
    );
  }

  return (
    <TouchableOpacity
      style={[
        variant === 'compact' ? styles.compactBtn : styles.inlineBtn,
        isListening && styles.activeBtn,
        style,
      ]}
      onPressIn={onPressIn}
      onPress={handlePress}
      activeOpacity={0.75}
      hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
    >
      <Ionicons
        name={isListening ? 'mic' : 'mic-outline'}
        size={size}
        color={isListening ? '#FFFFFF' : '#15803D'}
      />
    </TouchableOpacity>
  );
};

/**
 * Compact HI / EN language pill for switching voice recognition between Hindi and English.
 */
export const VoiceLanguageToggle = ({ style }: { style?: StyleProp<ViewStyle> }) => {
  const [lang, updateLang] = useVoiceLanguage();
  const isHindi = lang === 'hi-IN';

  return (
    <TouchableOpacity
      style={[styles.langToggleBtn, !isHindi && styles.langToggleBtnEn, style]}
      onPress={async () => {
        await Haptics.selectionAsync();
        await updateLang(isHindi ? 'en-IN' : 'hi-IN');
      }}
      activeOpacity={0.75}
      accessibilityRole="button"
      accessibilityLabel={isHindi ? 'Voice language Hindi, tap to switch to English' : 'Voice language English, tap to switch to Hindi'}
    >
      <Text style={[styles.langToggleText, !isHindi && styles.langToggleTextEn]}>
        {isHindi ? 'HI' : 'EN'}
      </Text>
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
  inlineBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#BBF7D0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  compactBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#BBF7D0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 12,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#BBF7D0',
  },
  badgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#15803D',
  },
  activeBtn: {
    backgroundColor: '#15803D',
    borderColor: '#15803D',
  },
  activeText: {
    color: '#FFFFFF',
  },
  langToggleBtn: {
    paddingHorizontal: 7,
    paddingVertical: 4,
    borderRadius: 10,
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#FDE68A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  langToggleBtnEn: {
    backgroundColor: '#DBEAFE',
    borderColor: '#BFDBFE',
  },
  langToggleText: {
    fontSize: 10.5,
    fontWeight: '800',
    color: '#92400E',
  },
  langToggleTextEn: {
    color: '#1E40AF',
  },
});

export default VoiceMicButton;
