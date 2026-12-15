// ─── components/FarmerProfileSetupScreen.tsx ───────────────────────────────
// First-time onboarding step 1: Farmer Profile (Name, Father's Name, Farmer Code)
// Follows Smart Kissan green UI design system with full mic voice input support.

import React, { useState, useEffect, useId } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  Alert,
  StatusBar,
} from 'react-native';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { ExpoSpeechRecognitionModule, useSpeechRecognitionEvent } from 'expo-speech-recognition';
import {
  VoiceMicButton,
  getVoiceLanguage,
  claimVoiceSession,
  isVoiceSessionOwner,
  releaseVoiceSession,
  stopVoiceSession,
} from './VoiceMicButton';
import { saveFarmerProfile } from '../utils/storage';
import { ensureAppOwnerFarmerId } from '../utils/farmerStorage';
import { sanitizeName, sanitizeFarmerCode } from '../utils/inputSanitizers';
import { Colors, Shadows, Radii, Typography } from '../constants/theme';

interface Props {
  onComplete: () => void;
  onSkip?: () => void;
}

export default function FarmerProfileSetupScreen({ onComplete, onSkip }: Props): React.ReactElement {
  const insets = useSafeAreaInsets();
  const [name, setName] = useState('');
  const [fatherName, setFatherName] = useState('');
  const [farmerCode, setFarmerCode] = useState('');

  // Voice Recognition
  const voiceSessionId = useId();
  const [isListening, setIsListening] = useState(false);
  const [activeVoiceField, setActiveVoiceField] = useState<'name' | 'fatherName' | null>(null);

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
    if (!isVoiceSessionOwner(voiceSessionId)) return;
    setIsListening(true);
  });
  useSpeechRecognitionEvent('end', () => {
    if (!isVoiceSessionOwner(voiceSessionId)) return;
    releaseVoiceSession(voiceSessionId);
    setIsListening(false);
    setActiveVoiceField(null);
  });
  useSpeechRecognitionEvent('result', event => {
    if (!isVoiceSessionOwner(voiceSessionId)) return;
    const text = event.results[0]?.transcript ?? '';
    if (!text) return;
    const clean = text.trim();
    if (activeVoiceField === 'name') {
      setName(sanitizeName(clean));
    } else if (activeVoiceField === 'fatherName') {
      setFatherName(sanitizeName(clean));
    }
  });
  useSpeechRecognitionEvent('error', () => {
    if (!isVoiceSessionOwner(voiceSessionId)) return;
    releaseVoiceSession(voiceSessionId);
    setIsListening(false);
    setActiveVoiceField(null);
  });

  const handleToggleVoice = async (field: 'name' | 'fatherName') => {
    try {
      if (isVoiceSessionOwner(voiceSessionId) && isListening && activeVoiceField === field) {
        stopVoiceSession(voiceSessionId);
        setIsListening(false);
        setActiveVoiceField(null);
        return;
      }
      const { granted } = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      if (!granted) {
        Alert.alert(
          'माइक्रोफ़ोन अनुमति आवश्यक है',
          'बोलकर नाम दर्ज करने के लिए कृपया माइक्रोफ़ोन की अनुमति दें।'
        );
        return;
      }
      claimVoiceSession(voiceSessionId, () => {
        setIsListening(false);
        setActiveVoiceField(null);
      });
      setActiveVoiceField(field);
      setIsListening(true);
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      ExpoSpeechRecognitionModule.start({ lang: getVoiceLanguage(), interimResults: true });
    } catch (e) {
      console.warn('Voice recognition error:', e);
      releaseVoiceSession(voiceSessionId);
      setIsListening(false);
      setActiveVoiceField(null);
    }
  };

  const handleNext = async () => {
    if (!name.trim()) {
      Alert.alert('किसान का नाम आवश्यक है', 'कृपया किसान का नाम दर्ज करें या बोलकर बताएं।');
      return;
    }

    try {
      const nextProfile = {
        name: name.trim(),
        fatherName: fatherName.trim(),
        farmer_code: farmerCode.trim(),
      };
      await saveFarmerProfile(nextProfile);
      await ensureAppOwnerFarmerId(nextProfile);
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      onComplete();
    } catch (e) {
      console.warn('Failed to save profile during onboarding:', e);
      onComplete();
    }
  };

  const handleSkip = async () => {
    try {
      if (name.trim() || fatherName.trim() || farmerCode.trim()) {
        const nextProfile = {
          name: name.trim(),
          fatherName: fatherName.trim(),
          farmer_code: farmerCode.trim(),
        };
        await saveFarmerProfile(nextProfile);
        if (nextProfile.name) {
          await ensureAppOwnerFarmerId(nextProfile);
        }
      }
    } catch {
      // ignore
    }
    if (onSkip) onSkip();
    else onComplete();
  };

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: '#F8FAF6' }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <StatusBar barStyle="dark-content" backgroundColor="#F8FAF6" />

      <ScrollView
        contentContainerStyle={[
          styles.container,
          {
            paddingTop: Math.max(insets.top + 16, 28),
            paddingBottom: Math.max(insets.bottom + 24, 32),
          },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {/* Header Branding */}
        <View style={styles.brandRow}>
          <View style={styles.tractorBadge}>
            <MaterialCommunityIcons name="tractor" size={26} color="#15803D" />
          </View>
          <View>
            <Text style={styles.brandTitle}>स्मार्ट किसान</Text>
            <Text style={styles.brandSubtitle}>गन्ना पर्ची एवं वजन रिकॉर्ड</Text>
          </View>
        </View>

        {/* Step Indicator */}
        <View style={styles.stepContainer}>
          <View style={styles.stepBadgeActive}>
            <Text style={styles.stepBadgeActiveText}>चरण 1 / 2</Text>
          </View>
          <Text style={styles.stepTitle}>किसान प्रोफाइल</Text>
        </View>

        <Text style={styles.introHeading}>अपनी किसान प्रोफाइल बनाएं</Text>
        <Text style={styles.introDesc}>
          कृपया अपना विवरण दर्ज करें ताकि आपकी सभी पर्चियां आपके नाम से सुरक्षित रहें।
        </Text>

        {/* Form Card */}
        <View style={styles.formCard}>
          {/* 1. Farmer Name */}
          <View style={styles.inputGroup}>
            <View style={styles.labelRow}>
              <Text style={styles.label}>
                किसान का नाम <Text style={styles.reqStar}>*</Text>
              </Text>
              <TouchableOpacity
                style={[
                  styles.micBtn,
                  isListening && activeVoiceField === 'name' && styles.micBtnActive,
                ]}
                onPress={() => handleToggleVoice('name')}
                activeOpacity={0.7}
              >
                <Ionicons
                  name={isListening && activeVoiceField === 'name' ? 'mic' : 'mic-outline'}
                  size={15}
                  color={isListening && activeVoiceField === 'name' ? '#FFFFFF' : '#15803D'}
                />
                <Text
                  style={[
                    styles.micBtnText,
                    isListening && activeVoiceField === 'name' && styles.micBtnTextActive,
                  ]}
                >
                  {isListening && activeVoiceField === 'name' ? 'सुन रहे हैं...' : 'बोलकर लिखें'}
                </Text>
              </TouchableOpacity>
            </View>
            <View style={styles.inputBox}>
              <Ionicons name="person-outline" size={18} color="#6B7280" style={styles.inputIcon} />
              <TextInput
                style={styles.input}
                value={name}
                onChangeText={v => setName(sanitizeName(v))}
                placeholder="उदा. राजेश चौधरी"
                placeholderTextColor="#9CA3AF"
              />
            </View>
          </View>

          {/* 2. Father Name */}
          <View style={styles.inputGroup}>
            <View style={styles.labelRow}>
              <Text style={styles.label}>पिता का नाम</Text>
              <TouchableOpacity
                style={[
                  styles.micBtn,
                  isListening && activeVoiceField === 'fatherName' && styles.micBtnActive,
                ]}
                onPress={() => handleToggleVoice('fatherName')}
                activeOpacity={0.7}
              >
                <Ionicons
                  name={isListening && activeVoiceField === 'fatherName' ? 'mic' : 'mic-outline'}
                  size={15}
                  color={isListening && activeVoiceField === 'fatherName' ? '#FFFFFF' : '#15803D'}
                />
                <Text
                  style={[
                    styles.micBtnText,
                    isListening && activeVoiceField === 'fatherName' && styles.micBtnTextActive,
                  ]}
                >
                  {isListening && activeVoiceField === 'fatherName' ? 'सुन रहे हैं...' : 'बोलकर लिखें'}
                </Text>
              </TouchableOpacity>
            </View>
            <View style={styles.inputBox}>
              <Ionicons name="people-outline" size={18} color="#6B7280" style={styles.inputIcon} />
              <TextInput
                style={styles.input}
                value={fatherName}
                onChangeText={v => setFatherName(sanitizeName(v))}
                placeholder="उदा. श्री रामपाल सिंह"
                placeholderTextColor="#9CA3AF"
              />
            </View>
          </View>

          {/* 3. Farmer Code */}
          <View style={styles.inputGroup}>
            <View style={styles.labelRow}>
              <Text style={styles.label}>किसान कोड / सट्टा क्र. (वैकल्पिक)</Text>
              <VoiceMicButton
                variant="badge"
                size={15}
                label="बोलकर लिखें"
                onResult={t => setFarmerCode(sanitizeFarmerCode(t))}
              />
            </View>
            <View style={styles.inputBox}>
              <Ionicons name="barcode-outline" size={18} color="#6B7280" style={styles.inputIcon} />
              <TextInput
                style={styles.input}
                value={farmerCode}
                onChangeText={v => setFarmerCode(sanitizeFarmerCode(v))}
                placeholder="उदा. 48910"
                placeholderTextColor="#9CA3AF"
              />
            </View>
          </View>
        </View>

        {/* Buttons */}
        <TouchableOpacity
          style={styles.primaryBtn}
          onPress={handleNext}
          activeOpacity={0.85}
        >
          <Text style={styles.primaryBtnText}>आगे बढ़ें — बैकअप सेटअप</Text>
          <Ionicons name="arrow-forward" size={18} color="#FFFFFF" />
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.skipBtn}
          onPress={handleSkip}
          activeOpacity={0.7}
        >
          <Text style={styles.skipBtnText}>अभी छोड़ें (Skip for now)</Text>
        </TouchableOpacity>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 20,
    flexGrow: 1,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 20,
  },
  tractorBadge: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: '#DCFCE7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandTitle: {
    fontSize: 20,
    fontWeight: '800',
    color: '#15803D',
  },
  brandSubtitle: {
    fontSize: 12,
    color: '#64748B',
    fontWeight: '500',
  },
  stepContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
  },
  stepBadgeActive: {
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
  },
  stepBadgeActiveText: {
    color: '#15803D',
    fontSize: 12,
    fontWeight: '800',
  },
  stepTitle: {
    color: '#64748B',
    fontSize: 13,
    fontWeight: '600',
  },
  introHeading: {
    fontSize: 22,
    fontWeight: '800',
    color: '#0F172A',
    marginBottom: 6,
  },
  introDesc: {
    fontSize: 14,
    color: '#475569',
    lineHeight: 22,
    marginBottom: 20,
  },
  formCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: Radii.lg,
    padding: 18,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 22,
    ...Shadows.card,
  },
  inputGroup: {
    marginBottom: 16,
  },
  labelRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  label: {
    fontSize: 13,
    fontWeight: '700',
    color: '#1E293B',
  },
  reqStar: {
    color: '#DC2626',
  },
  micBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 12,
  },
  micBtnActive: {
    backgroundColor: '#15803D',
  },
  micBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#15803D',
  },
  micBtnTextActive: {
    color: '#FFFFFF',
  },
  inputBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAF6',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 48,
  },
  inputIcon: {
    marginRight: 8,
  },
  input: {
    flex: 1,
    fontSize: 15,
    color: '#0F172A',
  },
  primaryBtn: {
    backgroundColor: '#15803D',
    borderRadius: 14,
    paddingVertical: 14,
    minHeight: 50,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    ...Shadows.md,
    marginBottom: 12,
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
  },
  skipBtn: {
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  skipBtnText: {
    color: '#64748B',
    fontSize: 13,
    fontWeight: '600',
  },
});
