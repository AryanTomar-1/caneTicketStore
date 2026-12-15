import { Ionicons } from '@expo/vector-icons';
import Constants from 'expo-constants';
import { Image } from 'expo-image';
import { Stack, useRouter } from 'expo-router';
import { useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

type CaneTable = { columns: string[]; rows: string[][] };
type GrowerRecord = {
  isMock: boolean;
  source: string;
  growerName: string;
  fatherName?: string;
  villageName: string;
  societyName: string;
  factoryName: string;
  centreName?: string;
  modeOfSupply?: string;
  cultivableAreaHectares?: number;
  effectiveCaneAreaHectares?: number;
  basicQuotaQuintals?: number;
  additionalBondingQuintals?: number;
  totalBondingQuintals?: number;
  membershipYear?: number;
  supplyTickets?: CaneTable;
  caneWeighings?: CaneTable;
};

type ApiError = { error?: { code?: string; message?: string; captchaImageDataUri?: string } };

const API_BASE = String(Constants.expoConfig?.extra?.caneApiBaseUrl ?? '').replace(/\/+$/, '');

async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (!API_BASE) throw new Error('Set EXPO_PUBLIC_CANE_API_BASE_URL to your backend URL.');
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, init);
  } catch {
    throw new Error(`Backend not reachable at ${API_BASE}. Check the URL and network.`);
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = (body as ApiError).error;
    const detail = [error?.code, error?.message].filter(Boolean).join(': ');
    throw Object.assign(new Error(detail || `Request failed (${response.status}).`), {
      captchaImageDataUri: error?.captchaImageDataUri,
    });
  }
  return body as T;
}

export default function CaneEnquiryScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [sessionId, setSessionId] = useState('');
  const [captchaImage, setCaptchaImage] = useState('');
  const [captcha, setCaptcha] = useState('');
  const [ugc, setUgc] = useState('');
  const [verified, setVerified] = useState(false);
  const [record, setRecord] = useState<GrowerRecord | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const createSession = async () => {
    setBusy(true);
    setError('');
    setNotice('');
    setRecord(null);
    setVerified(false);
    try {
      const data = await apiRequest<{ sessionId: string; captchaImageDataUri: string }>(
        '/api/cane/session',
        { method: 'POST' },
      );
      setSessionId(data.sessionId);
      setCaptchaImage(data.captchaImageDataUri);
      setCaptcha('');
      setUgc('');
      setNotice('कैप्चा भरकर सत्यापित करें।');
    } catch (err) {
      setSessionId('');
      setError(err instanceof Error ? err.message : 'नया सत्र शुरू नहीं हो सका।');
    } finally {
      setBusy(false);
    }
  };

  const refreshCaptcha = async () => {
    if (!sessionId) return;
    setBusy(true);
    setError('');
    setNotice('');
    setVerified(false);
    try {
      const data = await apiRequest<{ captchaImageDataUri: string }>(
        `/api/cane/session/${encodeURIComponent(sessionId)}/refresh`,
        { method: 'POST' },
      );
      setCaptchaImage(data.captchaImageDataUri);
      setCaptcha('');
      setNotice('नया कैप्चा भरें।');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'कैप्चा नहीं बदल सका।');
    } finally {
      setBusy(false);
    }
  };

  const verifyCaptcha = async () => {
    if (!sessionId || !captcha.trim()) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await apiRequest(`/api/cane/session/${encodeURIComponent(sessionId)}/verify-captcha`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ captcha: captcha.trim() }),
      });
      setVerified(true);
      setNotice('कैप्चा सही है। अब UGC भरें।');
    } catch (err) {
      const typedError = err as Error & { captchaImageDataUri?: string };
      if (typedError.captchaImageDataUri) setCaptchaImage(typedError.captchaImageDataUri);
      setError(typedError.message || 'कैप्चा सत्यापित नहीं हुआ।');
    } finally {
      setBusy(false);
    }
  };

  const lookup = async () => {
    if (!sessionId || !ugc.trim()) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const data = await apiRequest<{ record: GrowerRecord }>('/api/cane/lookup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId, ugc: ugc.trim() }),
      });
      setRecord(data.record);
      setSessionId('');
      setNotice('खोज पूरी हुई।');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'किसान का विवरण नहीं मिला।');
    } finally {
      setBusy(false);
    }
  };

  const row = (label: string, value?: string | number) => value === undefined || value === '' ? null : (
    <View key={label} style={styles.detailRow}>
      <Text style={styles.detailLabel}>{label}</Text>
      <Text style={styles.detailValue}>{String(value)}</Text>
    </View>
  );

  const table = (title: string, data?: CaneTable) => (
    <View style={styles.card} key={title}>
      <Text style={styles.cardTitle}>{title}</Text>
      {!data?.columns?.length || !data.rows?.length ? (
        <Text style={styles.muted}>इस खोज में कोई रिकॉर्ड नहीं मिला।</Text>
      ) : (
        <ScrollView horizontal showsHorizontalScrollIndicator>
          <View>
            <View style={styles.tableRow}>
              {data.columns.map((column, index) => <Text key={`${column}-${index}`} style={[styles.tableCell, styles.tableHead]}>{column}</Text>)}
            </View>
            {data.rows.map((values, rowIndex) => (
              <View key={`row-${rowIndex}`} style={styles.tableRow}>
                {data.columns.map((_, columnIndex) => <Text key={`cell-${columnIndex}`} style={styles.tableCell}>{values[columnIndex] ?? ''}</Text>)}
              </View>
            ))}
          </View>
        </ScrollView>
      )}
    </View>
  );

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backButton} accessibilityLabel="वापस जाएं">
          <Ionicons name="arrow-back" size={22} color="#14532D" />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={styles.headerTitle}>गन्ना पूछताछ</Text>
          <Text style={styles.headerSubtitle}>CaneUP किसान विवरण</Text>
        </View>
        <Ionicons name="leaf-outline" size={25} color="#15803D" />
      </View>

      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]} keyboardShouldPersistTaps="handled">
          <View style={styles.card}>
            <Text style={styles.cardTitle}>किसान खोजें</Text>
            <Text style={styles.muted}>CaneUP कैप्चा सत्यापित करें, फिर UGC से विवरण देखें।</Text>
            {!sessionId ? (
              <ActionButton title="नया सत्र शुरू करें" onPress={createSession} busy={busy} />
            ) : (
              <>
                {captchaImage ? <Image source={{ uri: captchaImage }} style={styles.captcha} resizeMode="contain" /> : null}
                {!verified ? (
                  <>
                    <TextInput
                      style={styles.input}
                      value={captcha}
                      onChangeText={setCaptcha}
                      placeholder="कैप्चा लिखें"
                      autoCapitalize="characters"
                      autoCorrect={false}
                      editable={!busy}
                    />
                    <View style={styles.buttonRow}>
                      <ActionButton title="कैप्चा सत्यापित करें" onPress={verifyCaptcha} busy={busy} />
                      <TouchableOpacity style={styles.secondaryButton} onPress={refreshCaptcha} disabled={busy}>
                        <Ionicons name="refresh" size={19} color="#166534" />
                      </TouchableOpacity>
                    </View>
                  </>
                ) : (
                  <>
                    <TextInput
                      style={styles.input}
                      value={ugc}
                      onChangeText={setUgc}
                      placeholder="UGC नंबर"
                      keyboardType="number-pad"
                      maxLength={20}
                      editable={!busy}
                    />
                    <ActionButton title="विवरण देखें" onPress={lookup} busy={busy} />
                  </>
                )}
                <TouchableOpacity onPress={createSession} disabled={busy} style={styles.linkButton}>
                  <Text style={styles.linkText}>नया कैप्चा सत्र शुरू करें</Text>
                </TouchableOpacity>
              </>
            )}
            {busy ? <ActivityIndicator color="#15803D" style={{ marginTop: 12 }} /> : null}
            {notice ? <Text style={styles.notice}>{notice}</Text> : null}
            {error ? <Text style={styles.error}>{error}</Text> : null}
          </View>

          {record ? (
            <>
              <View style={styles.card}>
                <View style={styles.recordHeading}>
                  <Text style={styles.cardTitle}>किसान विवरण</Text>
                  {record.isMock ? <Text style={styles.demoBadge}>डेमो</Text> : null}
                </View>
                {row('किसान का नाम', record.growerName)}
                {row('पिता का नाम', record.fatherName)}
                {row('गांव', record.villageName)}
                {row('समिति', record.societyName)}
                {row('मिल', record.factoryName)}
                {row('क्रय केंद्र', record.centreName)}
                {row('आपूर्ति माध्यम', record.modeOfSupply)}
                {row('कृषि क्षेत्र (हे.)', record.cultivableAreaHectares)}
                {row('प्रभावी गन्ना क्षेत्र (हे.)', record.effectiveCaneAreaHectares)}
                {row('बेसिक कोटा (क्विंटल)', record.basicQuotaQuintals)}
                {row('अतिरिक्त बॉन्डिंग (क्विंटल)', record.additionalBondingQuintals)}
                {row('कुल बॉन्डिंग (क्विंटल)', record.totalBondingQuintals)}
                {row('सदस्यता वर्ष', record.membershipYear)}
              </View>
              {table('सप्लाई टिकट', record.supplyTickets)}
              {table('गन्ना तौल', record.caneWeighings)}
            </>
          ) : null}

          <Text style={styles.privacyNote}>इस खोज में UGC और कैप्चा आपके कॉन्फ़िगर किए गए backend से CaneUP को भेजे जाते हैं।</Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

function ActionButton({ title, onPress, busy }: { title: string; onPress: () => void; busy: boolean }) {
  return (
    <TouchableOpacity style={[styles.primaryButton, busy && { opacity: 0.65 }]} onPress={onPress} disabled={busy}>
      {busy ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.primaryButtonText}>{title}</Text>}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#F8FAF6' },
  header: { minHeight: 62, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 10, backgroundColor: '#FFFFFF', borderBottomWidth: 1, borderBottomColor: '#E2E8F0' },
  backButton: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: '#DCFCE7' },
  headerTitle: { fontSize: 18, fontWeight: '800', color: '#14532D' },
  headerSubtitle: { marginTop: 2, fontSize: 12, color: '#64748B' },
  content: { padding: 16, gap: 14 },
  card: { padding: 16, borderRadius: 16, borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#FFFFFF', gap: 10 },
  cardTitle: { fontSize: 16, fontWeight: '800', color: '#0F172A' },
  muted: { fontSize: 13, lineHeight: 19, color: '#64748B' },
  captcha: { width: '100%', height: 76, backgroundColor: '#F8FAF6', borderRadius: 8 },
  input: { minHeight: 48, borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 10, paddingHorizontal: 12, color: '#0F172A', fontSize: 16, backgroundColor: '#FFFFFF' },
  buttonRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  primaryButton: { flex: 1, minHeight: 46, paddingHorizontal: 14, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: '#15803D' },
  primaryButtonText: { color: '#FFFFFF', fontWeight: '800', fontSize: 14 },
  secondaryButton: { width: 46, height: 46, alignItems: 'center', justifyContent: 'center', borderRadius: 10, borderWidth: 1, borderColor: '#BBF7D0', backgroundColor: '#F0FDF4' },
  linkButton: { alignSelf: 'flex-start', paddingVertical: 5 },
  linkText: { color: '#15803D', fontSize: 13, fontWeight: '700' },
  notice: { color: '#166534', fontSize: 13 },
  error: { color: '#B91C1C', fontSize: 13, lineHeight: 19 },
  recordHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  demoBadge: { color: '#854D0E', backgroundColor: '#FEF3C7', paddingHorizontal: 9, paddingVertical: 4, borderRadius: 20, fontSize: 11, fontWeight: '800' },
  detailRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, borderBottomWidth: 1, borderBottomColor: '#F1F5F9', paddingVertical: 7 },
  detailLabel: { flex: 1, color: '#64748B', fontSize: 13 },
  detailValue: { flex: 1, textAlign: 'right', color: '#0F172A', fontWeight: '600', fontSize: 13 },
  tableRow: { flexDirection: 'row' },
  tableCell: { minWidth: 95, maxWidth: 190, paddingVertical: 9, paddingHorizontal: 8, borderBottomWidth: 1, borderColor: '#E2E8F0', color: '#334155', fontSize: 12 },
  tableHead: { backgroundColor: '#F0FDF4', color: '#166534', fontWeight: '800' },
  privacyNote: { fontSize: 11, lineHeight: 16, color: '#64748B', paddingHorizontal: 4 },
});
