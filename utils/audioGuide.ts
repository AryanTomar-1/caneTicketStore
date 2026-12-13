// ─── utils/audioGuide.ts ──────────────────────────────────────────────────────
// Helper for managing Audio Guide (TTS) setting and playback throughout the app.

import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Speech from 'expo-speech';

const AUDIO_GUIDE_KEY = '@audio_guide_enabled';

/** Check if audio guide / spoken explanations are enabled (default: true) */
export const getAudioGuideEnabled = async (): Promise<boolean> => {
  try {
    const val = await AsyncStorage.getItem(AUDIO_GUIDE_KEY);
    if (val === null) return true;
    return val === 'true';
  } catch {
    return true;
  }
};

/** Set audio guide enabled or disabled */
export const setAudioGuideEnabled = async (enabled: boolean): Promise<void> => {
  try {
    await AsyncStorage.setItem(AUDIO_GUIDE_KEY, enabled ? 'true' : 'false');
    if (!enabled) {
      Speech.stop();
    }
  } catch {
    /* silent */
  }
};

/** Speak text if audio guide is enabled */
export const speakIfEnabled = async (text: string, force = false): Promise<void> => {
  try {
    if (!force) {
      const enabled = await getAudioGuideEnabled();
      if (!enabled) return;
    }
    Speech.stop();
    Speech.speak(text, { language: 'hi-IN', pitch: 1.0, rate: 0.95 });
  } catch (e) {
    console.warn('Speech error:', e);
  }
};
