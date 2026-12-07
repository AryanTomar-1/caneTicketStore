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
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import {
  ExpoSpeechRecognitionModule,
  useSpeechRecognitionEvent,
} from 'expo-speech-recognition';
import { formatDateInput, todayFormatted, yesterdayFormatted } from '../utils/dateHelpers';

// ─── Module-Level Active Mic Coordination ─────────────────────────────────────

let activeMicId: string | null = null;
const activeStopListeners = new Map<string, () => void>();

/**
 * Returns true whenever any `<VoiceMicButton />` instance is actively listening.
 * Screen-level STT hooks check this so they don't also handle modal/field events.
 */
export const isVoiceMicButtonActive = (): boolean => activeMicId !== null;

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
  const digits = transcript.replace(/[^\d]/g, '');
  if (!digits) return null;
  return formatDateInput(digits.slice(0, 8));
};

/**
 * Helper to parse spoken numbers (quantity, rate, farmer code digits, mobile).
 */
export const parseVoiceNumber = (transcript: string): string => {
  const match = (transcript || '').match(/(\d+(?:\.\d+)?)/);
  if (match && match[1]) return match[1];
  return (transcript || '').replace(/[^\d.]/g, '');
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
  const [isListening, setIsListening] = useState(false);

  useEffect(() => {
    activeStopListeners.set(instanceId, () => setIsListening(false));
    return () => {
      activeStopListeners.delete(instanceId);
      if (activeMicId === instanceId) {
        activeMicId = null;
        try {
          ExpoSpeechRecognitionModule.stop();
        } catch {
          // ignore
        }
      }
    };
  }, [instanceId]);

  useSpeechRecognitionEvent('start', () => {
    if (activeMicId === instanceId) {
      setIsListening(true);
    }
  });

  useSpeechRecognitionEvent('result', event => {
    if (activeMicId !== instanceId) return;
    const text = event.results[0]?.transcript ?? '';
    if (text) {
      onResult(text);
    }
  });

  useSpeechRecognitionEvent('end', () => {
    if (activeMicId === instanceId) {
      activeMicId = null;
      setIsListening(false);
    }
  });

  useSpeechRecognitionEvent('error', () => {
    if (activeMicId === instanceId) {
      activeMicId = null;
      setIsListening(false);
    }
  });

  const handlePress = async () => {
    try {
      if (activeMicId === instanceId && isListening) {
        ExpoSpeechRecognitionModule.stop();
        activeMicId = null;
        setIsListening(false);
        return;
      }

      // Stop any other active mic button cleanly
      if (activeMicId && activeMicId !== instanceId) {
        const prevReset = activeStopListeners.get(activeMicId);
        prevReset?.();
        activeMicId = null;
        try {
          ExpoSpeechRecognitionModule.stop();
        } catch {
          // ignore
        }
      }

      const { granted } = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      if (!granted) {
        Alert.alert(
          'माइक्रोफ़ोन अनुमति आवश्यक है',
          'बोलकर भरने के लिए कृपया ऐप को माइक्रोफ़ोन की अनुमति दें।'
        );
        return;
      }

      activeMicId = instanceId;
      setIsListening(true);
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      ExpoSpeechRecognitionModule.start({ lang: 'hi-IN', interimResults });
    } catch (e) {
      console.warn('VoiceMicButton error:', e);
      if (activeMicId === instanceId) {
        activeMicId = null;
      }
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
});

export default VoiceMicButton;
