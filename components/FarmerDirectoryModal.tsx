// ─── components/FarmerDirectoryModal.tsx ─────────────────────────────────────
// Centralized Farmer Management Modals for Smart Kissan:
//  1. FarmerSelectionModal: displays matching farmers for a code or name (never auto-picks).
//  2. FarmerMismatchModal: handles name/code mismatch with 4 explicit choices.
//  3. FarmerRegistrationModal: registers new farmer with mobile uniqueness check.
//  4. CaneOwnerPickerModal: search and select Cane Owner from central directory.

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  TextInput,
  TouchableOpacity,
  ScrollView,
  FlatList,
  ListRenderItem,
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';

import {
  Farmer,
  FarmerIdentityStatus,
} from '../types';
import {
  getAllFarmers,
  createFarmer,
  updateFarmer,
  validateMobileUniqueness,
  validateCodeOrMobileRequirement,
  filterSimilarFarmers,
  formatMobileDisplay,
  resolveOptionalFieldUpdate,
  DuplicateMobileError,
} from '../utils/farmerStorage';
import {
  sanitizeName,
  sanitizeFarmerCode,
} from '../utils/inputSanitizers';
import { VoiceMicButton } from './VoiceMicButton';

// ─── Helper: Status Badge ────────────────────────────────────────────────────

export const IdentityStatusBadge = ({ status }: { status?: FarmerIdentityStatus }) => {
  if (status === 'verified') {
    return (
      <View style={[styles.badge, styles.badgeVerified]}>
        <Ionicons name="checkmark-circle" size={12} color="#15803D" />
        <Text style={[styles.badgeText, styles.badgeTextVerified]}>सत्यापित</Text>
      </View>
    );
  }
  if (status === 'incomplete') {
    return (
      <View style={[styles.badge, styles.badgeIncomplete]}>
        <Ionicons name="alert-circle" size={12} color="#D97706" />
        <Text style={[styles.badgeText, styles.badgeTextIncomplete]}>अधूरा</Text>
      </View>
    );
  }
  return (
    <View style={[styles.badge, styles.badgeProvisional]}>
      <Ionicons name="help-circle" size={12} color="#4B5563" />
      <Text style={[styles.badgeText, styles.badgeTextProvisional]}>अनंतिम</Text>
    </View>
  );
};

// ─── 1. FarmerSelectionModal ──────────────────────────────────────────────────

interface FarmerSelectionModalProps {
  visible: boolean;
  farmers: Farmer[];
  searchedCode?: string;
  searchedName?: string;
  onSelect: (farmer: Farmer) => void;
  onAddNew: () => void;
  onClose: () => void;
}

export const FarmerSelectionModal = ({
  visible,
  farmers,
  searchedCode,
  searchedName,
  onSelect,
  onAddNew,
  onClose,
}: FarmerSelectionModalProps) => {
  const keyExtractor = useCallback((item: Farmer) => item.id, []);

  const renderSelectionFarmer: ListRenderItem<Farmer> = useCallback(
    ({ item: f }) => (
      <TouchableOpacity
        style={styles.farmerCard}
        onPress={async () => {
          await Haptics.selectionAsync();
          onSelect(f);
        }}
        activeOpacity={0.75}
      >
        <View style={styles.farmerCardTop}>
          <View style={styles.avatarCircle}>
            <Text style={styles.avatarText}>{f.name.slice(0, 2)}</Text>
          </View>
          <View style={{ flex: 1, marginLeft: 10 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Text style={styles.farmerCardName}>{f.name}</Text>
              <IdentityStatusBadge status={f.identityStatus} />
            </View>
            {Boolean(f.fatherName) && (
              <Text style={styles.farmerCardDetail}>
                पिता: <Text style={{ color: '#1F2937', fontWeight: '500' }}>{f.fatherName}</Text>
              </Text>
            )}
          </View>
        </View>

        {/* Additional Details */}
        <View style={styles.farmerCardBottom}>
          <View style={styles.detailRow}>
            <Ionicons name="call-outline" size={13} color="#6B7280" />
            <Text style={styles.detailText}>
              {f.mobileNumber ? formatMobileDisplay(f.mobileNumber) : 'मोबाइल: दर्ज नहीं'}
            </Text>
          </View>

          <View style={styles.detailRow}>
            <Ionicons name="location-outline" size={13} color="#6B7280" />
            <Text style={styles.detailText}>
              {f.village ? f.village : 'गाँव: दर्ज नहीं'}
            </Text>
          </View>

          <View style={styles.detailRow}>
            <Ionicons name="pricetag-outline" size={13} color="#15803D" />
            <Text style={[styles.detailText, { color: '#15803D', fontWeight: '600' }]}>
              {f.farmerCode
                ? `कोड: ${f.farmerCode}`
                : searchedCode
                ? 'कोड: दर्ज नहीं (मिलता-जुलता नाम)'
                : 'कोड: दर्ज नहीं'}
            </Text>
          </View>
        </View>

        <View style={styles.selectActionRow}>
          <Text style={styles.selectActionText}>यह किसान चुनें</Text>
          <Ionicons name="chevron-forward" size={16} color="#15803D" />
        </View>
      </TouchableOpacity>
    ),
    [onSelect, searchedCode]
  );

  if (!visible) return null;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.modalOverlay}>
        <View style={styles.modalContent}>
          {/* Header */}
          <View style={styles.modalHeader}>
            <View style={{ flex: 1 }}>
              <Text style={styles.modalTitle}>किसान चुनें (Select Farmer)</Text>
              <Text style={styles.modalSubtitle}>
                {searchedCode
                  ? `कोड #${searchedCode} के लिए ${farmers.length} किसान मिले`
                  : `${farmers.length} मिलते-जुलते किसान मिले`}
              </Text>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn} activeOpacity={0.7}>
              <Ionicons name="close" size={22} color="#4B5563" />
            </TouchableOpacity>
          </View>

          {/* List of matching farmers (virtualized) */}
          <FlatList
            data={farmers}
            keyExtractor={keyExtractor}
            renderItem={renderSelectionFarmer}
            style={styles.farmersList}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            initialNumToRender={10}
            maxToRenderPerBatch={10}
            windowSize={5}
            removeClippedSubviews={Platform.OS === 'android'}
          />

          {/* Footer: Add new farmer option */}
          <View style={styles.modalFooter}>
            <TouchableOpacity
              style={styles.addNewFarmerBtn}
              onPress={async () => {
                await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                onAddNew();
              }}
              activeOpacity={0.8}
            >
              <Ionicons name="person-add-outline" size={18} color="#FFFFFF" />
              <Text style={styles.addNewFarmerBtnText}>+ नया किसान जोड़ें</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
};

// ─── 2. FarmerMismatchModal ───────────────────────────────────────────────────

interface FarmerMismatchModalProps {
  visible: boolean;
  enteredName: string;
  enteredCode: string;
  existingFarmer: Farmer;
  onSelectExistingAndCorrectParchi: () => void;
  onUpdateExistingFarmer: () => void;
  onAddNewFarmerWithSameCode: () => void;
  onCancel: () => void;
}

export const FarmerMismatchModal = ({
  visible,
  enteredName,
  enteredCode,
  existingFarmer,
  onSelectExistingAndCorrectParchi,
  onUpdateExistingFarmer,
  onAddNewFarmerWithSameCode,
  onCancel,
}: FarmerMismatchModalProps) => {
  if (!visible) return null;

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <View style={styles.modalOverlay}>
        <View style={styles.mismatchCard}>
          <View style={styles.mismatchHeader}>
            <View style={styles.mismatchIconCircle}>
              <Ionicons name="warning-outline" size={24} color="#D97706" />
            </View>
            <Text style={styles.mismatchTitle}>किसान विवरण में भिन्नता</Text>
          </View>

          <Text style={styles.mismatchDesc}>
            किसान कोड <Text style={{ fontWeight: '700', color: '#15803D' }}>#{enteredCode}</Text> पहले से किसान{' '}
            <Text style={{ fontWeight: '700', color: '#1F2937' }}>&ldquo;{existingFarmer.name}&rdquo;</Text> के नाम दर्ज है,
            परंतु आपने <Text style={{ fontWeight: '700', color: '#1F2937' }}>&ldquo;{enteredName}&rdquo;</Text> लिखा है।
          </Text>

          <Text style={styles.mismatchChoiceTitle}>कृपया सही विकल्प चुनें:</Text>

          {/* Option 1: Select existing farmer & correct slip */}
          <TouchableOpacity
            style={styles.mismatchOptionBtn}
            onPress={onSelectExistingAndCorrectParchi}
            activeOpacity={0.8}
          >
            <View style={styles.optionNumCircle}>
              <Text style={styles.optionNumText}>1</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.optionBtnTitle}>मौजूदा किसान चुनें और पर्ची सुधारें</Text>
              <Text style={styles.optionBtnSubtitle}>
                पर्ची में किसान का नाम बदलकर &ldquo;{existingFarmer.name}&rdquo; करें।
              </Text>
            </View>
          </TouchableOpacity>

          {/* Option 2: Correct existing farmer details */}
          <TouchableOpacity
            style={styles.mismatchOptionBtn}
            onPress={onUpdateExistingFarmer}
            activeOpacity={0.8}
          >
            <View style={styles.optionNumCircle}>
              <Text style={styles.optionNumText}>2</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.optionBtnTitle}>किसान का विवरण अपडेट करें</Text>
              <Text style={styles.optionBtnSubtitle}>
                डायरेक्टरी में मौजूदा किसान का नाम/विवरण संशोधित करें।
              </Text>
            </View>
          </TouchableOpacity>

          {/* Option 3: Add another farmer with the same code */}
          <TouchableOpacity
            style={styles.mismatchOptionBtn}
            onPress={onAddNewFarmerWithSameCode}
            activeOpacity={0.8}
          >
            <View style={styles.optionNumCircle}>
              <Text style={styles.optionNumText}>3</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.optionBtnTitle}>इसी कोड (#{enteredCode}) पर नया किसान जोड़ें</Text>
              <Text style={styles.optionBtnSubtitle}>
                एक कोड साझा करने वाले दूसरे किसान &ldquo;{enteredName}&rdquo; को पंजीकृत करें।
              </Text>
            </View>
          </TouchableOpacity>

          {/* Option 4: Cancel */}
          <TouchableOpacity style={styles.cancelBtn} onPress={onCancel} activeOpacity={0.7}>
            <Text style={styles.cancelBtnText}>रद्द करें (Cancel)</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
};

// ─── 3. FarmerRegistrationModal ───────────────────────────────────────────────

interface FarmerRegistrationModalProps {
  visible: boolean;
  prefillCode?: string;
  prefillName?: string;
  prefillFatherName?: string;
  onSuccess: (farmer: Farmer) => void;
  onClose: () => void;
  isCaneOwnerMode?: boolean;
  existingFarmerToEdit?: Farmer | null;
  initialErrors?: { [key: string]: string };
}

export const FarmerRegistrationModal = ({
  visible,
  prefillCode,
  prefillName,
  prefillFatherName,
  onSuccess,
  onClose,
  isCaneOwnerMode = false,
  existingFarmerToEdit = null,
  initialErrors,
}: FarmerRegistrationModalProps) => {
  const [name, setName] = useState('');
  const [fatherName, setFatherName] = useState('');
  const [mobileNumber, setMobileNumber] = useState('');
  const [village, setVillage] = useState('');
  const [farmerCode, setFarmerCode] = useState('');
  const [errors, setErrors] = useState<{ [key: string]: string }>({});
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Conflicting existing farmer if duplicate mobile found
  const [duplicateFarmer, setDuplicateFarmer] = useState<Farmer | null>(null);
  const [directoryFarmers, setDirectoryFarmers] = useState<Farmer[]>([]);

  useEffect(() => {
    if (visible) {
      if (existingFarmerToEdit) {
        setName(existingFarmerToEdit.name || '');
        setFatherName(existingFarmerToEdit.fatherName || '');
        setFarmerCode(existingFarmerToEdit.farmerCode || prefillCode || '');
        setMobileNumber(existingFarmerToEdit.mobileNumber || '');
        setVillage(existingFarmerToEdit.village || '');
      } else {
        setName(prefillName || '');
        setFatherName(prefillFatherName || '');
        setFarmerCode(prefillCode || '');
        setMobileNumber('');
        setVillage('');
      }
      setErrors(initialErrors ? { ...initialErrors } : {});
      setDuplicateFarmer(null);
      getAllFarmers()
        .then(setDirectoryFarmers)
        .catch(() => setDirectoryFarmers([]));
    }
  }, [visible, prefillName, prefillFatherName, prefillCode, existingFarmerToEdit, initialErrors]);

  // Live check if entered farmerCode already belongs to another farmer
  const existingCodeFarmers = useMemo(() => {
    const clean = sanitizeFarmerCode(farmerCode).trim().toLowerCase();
    if (!clean) return [];
    return directoryFarmers.filter(
      f =>
        f.farmerCode &&
        sanitizeFarmerCode(f.farmerCode).trim().toLowerCase() === clean &&
        (!existingFarmerToEdit || f.id !== existingFarmerToEdit.id)
    );
  }, [farmerCode, directoryFarmers, existingFarmerToEdit]);

  const codeAlreadyExists = existingCodeFarmers.length > 0;
  const isMobileMandatory = !farmerCode.trim() || codeAlreadyExists;

  const handleSubmit = async () => {
    const errs: { [key: string]: string } = {};

    const cleanName = sanitizeName(name).trim();
    const cleanFather = sanitizeName(fatherName).trim();
    const cleanMobile = mobileNumber.trim();
    const cleanVillage = village.trim();
    const cleanCode = sanitizeFarmerCode(farmerCode).trim();

    if (!cleanName) errs.name = 'किसान का नाम आवश्यक है।';
    if (!cleanFather) errs.fatherName = 'पिता का नाम आवश्यक है।';

    // Service-level rule: Code or Mobile mandatory; if code already exists, Mobile mandatory
    const reqCheck = await validateCodeOrMobileRequirement(
      cleanCode,
      cleanMobile,
      existingFarmerToEdit?.id
    );
    if (!reqCheck.valid) {
      errs[reqCheck.field || 'mobileNumber'] =
        reqCheck.error || 'किसान कोड या मोबाइल नंबर में से कम से कम एक आवश्यक है।';
    }

    if (Object.keys(errs).length > 0) {
      setErrors(errs);
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      return;
    }

    // Mobile uniqueness check (only when mobile number is entered)
    setIsSubmitting(true);
    try {
      let normalizedMobile: string | undefined = undefined;
      if (cleanMobile) {
        const mobRes = await validateMobileUniqueness(cleanMobile, existingFarmerToEdit?.id);
        if (!mobRes.isUnique) {
          if (mobRes.existingFarmer) {
            setDuplicateFarmer(mobRes.existingFarmer);
            setIsSubmitting(false);
            await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
            return;
          } else {
            setErrors({ mobileNumber: mobRes.error || 'अमान्य मोबाइल नंबर।' });
            setIsSubmitting(false);
            return;
          }
        }
        normalizedMobile = mobRes.normalizedMobile || cleanMobile;
      }

      let savedFarmer: Farmer;
      if (existingFarmerToEdit) {
        savedFarmer = await updateFarmer(
          existingFarmerToEdit.id,
          {
            name: cleanName,
            fatherName: cleanFather,
            mobileNumber: resolveOptionalFieldUpdate(
              normalizedMobile,
              existingFarmerToEdit.mobileNumber
            ),
            village: resolveOptionalFieldUpdate(cleanVillage, existingFarmerToEdit.village),
            farmerCode: resolveOptionalFieldUpdate(
              cleanCode,
              existingFarmerToEdit.farmerCode
            ),
          },
          { confirmCodeChange: true }
        );
      } else {
        // Create new farmer (status automatically determined by filled fields)
        savedFarmer = await createFarmer({
          name: cleanName,
          fatherName: cleanFather,
          mobileNumber: normalizedMobile,
          village: cleanVillage || undefined,
          farmerCode: cleanCode || undefined,
        });
      }

      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setIsSubmitting(false);
      onSuccess(savedFarmer);
    } catch (err: any) {
      setIsSubmitting(false);
      if (err instanceof DuplicateMobileError) {
        setDuplicateFarmer(err.existingFarmer);
      } else {
        Alert.alert('सहेजने में त्रुटि', err.message || 'किसान सहेजने में विफल।');
      }
    }
  };

  if (!visible) return null;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={styles.modalOverlay}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={styles.modalContent}>
          {/* Header */}
          <View style={styles.modalHeader}>
            <View style={{ flex: 1 }}>
              <Text style={styles.modalTitle}>
                {existingFarmerToEdit
                  ? 'किसान विवरण अपडेट करें'
                  : isCaneOwnerMode
                  ? 'नया गन्ना मालिक जोड़ें'
                  : 'नया किसान पंजीकरण'}
              </Text>
              <Text style={styles.modalSubtitle}>केंद्रीय किसान डायरेक्टरी में विवरण सुरक्षित होगा</Text>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn} activeOpacity={0.7}>
              <Ionicons name="close" size={22} color="#4B5563" />
            </TouchableOpacity>
          </View>

          <ScrollView
            style={{ paddingHorizontal: 16 }}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
          >
            {/* Rule Hint Banner */}
            <View style={styles.ruleHintBanner}>
              <Ionicons name="information-circle-outline" size={15} color="#15803D" />
              <Text style={styles.ruleHintText}>
                किसान कोड या मोबाइल नंबर में से कम से कम एक अनिवार्य है। यदि कोड पहले से मौजूद है, तो मोबाइल नंबर अनिवार्य होगा।
              </Text>
            </View>

            {/* Duplicate Mobile Banner Prompt */}
            {duplicateFarmer && (
              <View style={styles.duplicateAlertBox}>
                <Ionicons name="alert-circle" size={20} color="#DC2626" />
                <View style={{ flex: 1, marginLeft: 8 }}>
                  <Text style={styles.duplicateAlertTitle}>मोबाइल नंबर पहले से मौजूद है</Text>
                  <Text style={styles.duplicateAlertText}>
                    यह नंबर पहले से किसान &ldquo;{duplicateFarmer.name}&rdquo; (सट्टा: {duplicateFarmer.farmerCode || 'N/A'}) के नाम दर्ज है।
                  </Text>
                  <TouchableOpacity
                    style={styles.selectExistingBtn}
                    onPress={() => {
                      onSuccess(duplicateFarmer);
                    }}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.selectExistingBtnText}>मौजूदा किसान &ldquo;{duplicateFarmer.name}&rdquo; चुनें</Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}

            {/* 1. Name */}
            <Text style={styles.fieldLabel}>
              किसान का नाम <Text style={styles.reqStar}>*</Text>
            </Text>
            <View style={[styles.inputWithMicRow, Boolean(errors.name) && styles.inputFieldError]}>
              <TextInput
                style={styles.inputFieldInner}
                value={name}
                onChangeText={v => {
                  setName(sanitizeName(v));
                  setErrors(p => ({ ...p, name: '' }));
                }}
                placeholder="उदा: रमेश कुमार"
                placeholderTextColor="#9CA3AF"
              />
              <VoiceMicButton
                variant="compact"
                onResult={t => {
                  setName(sanitizeName(t));
                  setErrors(p => ({ ...p, name: '' }));
                }}
              />
            </View>
            {Boolean(errors.name) && <Text style={styles.fieldErrorText}>{errors.name}</Text>}

            {/* 2. Father Name */}
            <Text style={styles.fieldLabel}>
              पिता का नाम <Text style={styles.reqStar}>*</Text>
            </Text>
            <View style={[styles.inputWithMicRow, Boolean(errors.fatherName) && styles.inputFieldError]}>
              <TextInput
                style={styles.inputFieldInner}
                value={fatherName}
                onChangeText={v => {
                  setFatherName(sanitizeName(v));
                  setErrors(p => ({ ...p, fatherName: '' }));
                }}
                placeholder="उदा: सुरेश कुमार"
                placeholderTextColor="#9CA3AF"
              />
              <VoiceMicButton
                variant="compact"
                onResult={t => {
                  setFatherName(sanitizeName(t));
                  setErrors(p => ({ ...p, fatherName: '' }));
                }}
              />
            </View>
            {Boolean(errors.fatherName) && <Text style={styles.fieldErrorText}>{errors.fatherName}</Text>}

            {/* 3. Farmer Code */}
            <Text style={styles.fieldLabel}>
              किसान कोड {!mobileNumber.trim() ? <Text style={styles.reqStar}>* </Text> : null}
              (सट्टा क्र.){mobileNumber.trim() ? ' (वैकल्पिक)' : ''}
            </Text>
            <View style={[styles.inputWithMicRow, Boolean(errors.farmerCode) && styles.inputFieldError]}>
              <TextInput
                style={styles.inputFieldInner}
                value={farmerCode}
                onChangeText={v => {
                  setFarmerCode(sanitizeFarmerCode(v));
                  setErrors(p => ({ ...p, farmerCode: '', mobileNumber: '' }));
                }}
                placeholder="उदा: F-105 या 08"
                placeholderTextColor="#9CA3AF"
              />
              <VoiceMicButton
                variant="compact"
                onResult={t => {
                  setFarmerCode(sanitizeFarmerCode(t));
                  setErrors(p => ({ ...p, farmerCode: '', mobileNumber: '' }));
                }}
              />
            </View>
            {codeAlreadyExists && (
              <View style={styles.codeExistsNotice}>
                <Ionicons name="alert-circle-outline" size={14} color="#B45309" />
                <Text style={styles.codeExistsNoticeText}>
                  कोड #{farmerCode.trim()} पहले से &ldquo;{existingCodeFarmers[0].name}&rdquo; के नाम दर्ज है — मोबाइल नंबर अनिवार्य है।
                </Text>
              </View>
            )}
            {Boolean(errors.farmerCode) && <Text style={styles.fieldErrorText}>{errors.farmerCode}</Text>}

            {/* 4. Mobile Number */}
            <Text style={styles.fieldLabel}>
              मोबाइल नंबर {isMobileMandatory ? <Text style={styles.reqStar}>* </Text> : null}
              {codeAlreadyExists
                ? '(अनिवार्य — कोड पहले से दर्ज है)'
                : !farmerCode.trim()
                ? '(अनिवार्य — कोड नहीं भरा है)'
                : '(वैकल्पिक — अद्वितीय)'}
            </Text>
            <View style={[styles.inputWithMicRow, Boolean(errors.mobileNumber) && styles.inputFieldError]}>
              <TextInput
                style={styles.inputFieldInner}
                value={mobileNumber}
                onChangeText={v => {
                  setMobileNumber(v.replace(/[^0-9+\s\-]/g, ''));
                  setErrors(p => ({ ...p, mobileNumber: '' }));
                  setDuplicateFarmer(null);
                }}
                placeholder="उदा: 9876543210"
                placeholderTextColor="#9CA3AF"
                keyboardType="phone-pad"
                maxLength={15}
              />
              <VoiceMicButton
                variant="compact"
                onResult={t => {
                  setMobileNumber(t.replace(/[^0-9+]/g, '').slice(0, 15));
                  setErrors(p => ({ ...p, mobileNumber: '' }));
                  setDuplicateFarmer(null);
                }}
              />
            </View>
            {Boolean(errors.mobileNumber) && <Text style={styles.fieldErrorText}>{errors.mobileNumber}</Text>}

            {/* 5. Village (Optional) */}
            <Text style={styles.fieldLabel}>गाँव (वैकल्पिक)</Text>
            <View style={styles.inputWithMicRow}>
              <TextInput
                style={styles.inputFieldInner}
                value={village}
                onChangeText={setVillage}
                placeholder="उदा: किशनपुर"
                placeholderTextColor="#9CA3AF"
              />
              <VoiceMicButton
                variant="compact"
                onResult={t => setVillage(sanitizeName(t))}
              />
            </View>
          </ScrollView>

          {/* Footer Submit */}
          <View style={styles.modalFooter}>
            <TouchableOpacity
              style={[styles.submitBtn, isSubmitting && { opacity: 0.7 }]}
              onPress={handleSubmit}
              disabled={isSubmitting}
              activeOpacity={0.8}
            >
              {isSubmitting ? (
                <ActivityIndicator color="#FFFFFF" size="small" />
              ) : (
                <>
                  <Ionicons name="checkmark-circle-outline" size={18} color="#FFFFFF" />
                  <Text style={styles.submitBtnText}>
                    {existingFarmerToEdit ? 'अपडेट करें और चुनें' : 'पंजीकृत करें और चुनें'}
                  </Text>
                </>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
};

// ─── 4. CaneOwnerPickerModal ──────────────────────────────────────────────────

interface CaneOwnerPickerModalProps {
  visible: boolean;
  initialSearchQuery?: string;
  onSelect: (farmer: Farmer) => void;
  onAddNew: () => void;
  onClose: () => void;
}

export const CaneOwnerPickerModal = ({
  visible,
  initialSearchQuery = '',
  onSelect,
  onAddNew,
  onClose,
}: CaneOwnerPickerModalProps) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [farmers, setFarmers] = useState<Farmer[]>([]);
  const [loading, setLoading] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const data = await getAllFarmers();
      setFarmers(data);
    } catch {
      setFarmers([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (visible) {
      setSearchQuery(initialSearchQuery || '');
      loadAll();
    }
  }, [visible, initialSearchQuery, loadAll]);

  const filteredFarmers = useMemo(() => {
    const q = searchQuery.trim();
    if (!q) return farmers;
    const qLower = q.toLowerCase();
    const digits = qLower.replace(/\D/g, '');
    const similar = filterSimilarFarmers(farmers, q);
    const similarIds = new Set(similar.map(f => f.id));
    const extra = farmers.filter(
      f =>
        !similarIds.has(f.id) &&
        ((f.village && f.village.toLowerCase().includes(qLower)) ||
          (digits && f.mobileNumber && f.mobileNumber.includes(digits)))
    );
    return [...similar, ...extra];
  }, [farmers, searchQuery]);

  const ownerKeyExtractor = useCallback((item: Farmer) => item.id, []);

  const renderOwnerFarmer: ListRenderItem<Farmer> = useCallback(
    ({ item: f }) => (
      <TouchableOpacity
        style={styles.farmerCard}
        onPress={async () => {
          await Haptics.selectionAsync();
          onSelect(f);
        }}
        activeOpacity={0.75}
      >
        <View style={styles.farmerCardTop}>
          <View style={styles.avatarCircle}>
            <Text style={styles.avatarText}>{f.name.slice(0, 2)}</Text>
          </View>
          <View style={{ flex: 1, marginLeft: 10 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Text style={styles.farmerCardName}>{f.name}</Text>
              <IdentityStatusBadge status={f.identityStatus} />
            </View>
            {Boolean(f.fatherName) && (
              <Text style={styles.farmerCardDetail}>
                पिता: <Text style={{ color: '#1F2937', fontWeight: '500' }}>{f.fatherName}</Text>
              </Text>
            )}
          </View>
        </View>

        <View style={styles.farmerCardBottom}>
          {Boolean(f.farmerCode) && (
            <View style={styles.detailRow}>
              <Ionicons name="pricetag-outline" size={12} color="#15803D" />
              <Text style={[styles.detailText, { color: '#15803D', fontWeight: '600' }]}>
                सट्टा: #{f.farmerCode}
              </Text>
            </View>
          )}
          {Boolean(f.village) && (
            <View style={styles.detailRow}>
              <Ionicons name="location-outline" size={12} color="#6B7280" />
              <Text style={styles.detailText}>{f.village}</Text>
            </View>
          )}
          {Boolean(f.mobileNumber) && (
            <View style={styles.detailRow}>
              <Ionicons name="call-outline" size={12} color="#6B7280" />
              <Text style={styles.detailText}>{formatMobileDisplay(f.mobileNumber)}</Text>
            </View>
          )}
        </View>
      </TouchableOpacity>
    ),
    [onSelect]
  );

  if (!visible) return null;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.modalOverlay}>
        <View style={styles.modalContent}>
          {/* Header */}
          <View style={styles.modalHeader}>
            <View style={{ flex: 1 }}>
              <Text style={styles.modalTitle}>गन्ना मालिक चुनें</Text>
              <Text style={styles.modalSubtitle}>केंद्रीय किसान डायरेक्टरी से चुनें या नया जोड़ें</Text>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn} activeOpacity={0.7}>
              <Ionicons name="close" size={22} color="#4B5563" />
            </TouchableOpacity>
          </View>

          {/* Search Bar */}
          <View style={styles.searchBarContainer}>
            <Ionicons name="search" size={17} color="#6B7280" style={{ marginRight: 8 }} />
            <TextInput
              style={styles.searchBarInput}
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder="नाम, पिता, कोड या मोबाइल से खोजें..."
              placeholderTextColor="#9CA3AF"
            />
            {Boolean(searchQuery) && (
              <TouchableOpacity onPress={() => setSearchQuery('')} style={{ marginRight: 6 }}>
                <Ionicons name="close-circle" size={16} color="#9CA3AF" />
              </TouchableOpacity>
            )}
            <VoiceMicButton
              variant="compact"
              onResult={t => setSearchQuery(t.trim())}
            />
          </View>

          {/* List */}
          {loading ? (
            <View style={{ padding: 30, alignItems: 'center' }}>
              <ActivityIndicator color="#15803D" size="small" />
            </View>
          ) : (
            <FlatList
              data={filteredFarmers}
              keyExtractor={ownerKeyExtractor}
              renderItem={renderOwnerFarmer}
              style={styles.farmersList}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              initialNumToRender={12}
              maxToRenderPerBatch={10}
              windowSize={5}
              removeClippedSubviews={Platform.OS === 'android'}
              ListEmptyComponent={
                <View style={styles.emptyStateBox}>
                  <Ionicons name="person-outline" size={32} color="#9CA3AF" />
                  <Text style={styles.emptyStateTitle}>कोई किसान नहीं मिला</Text>
                  <Text style={styles.emptyStateDesc}>नीचे दिए बटन से नया गन्ना मालिक जोड़ें।</Text>
                </View>
              }
            />
          )}

          {/* Footer: Add new button */}
          <View style={styles.modalFooter}>
            <TouchableOpacity
              style={styles.addNewFarmerBtn}
              onPress={async () => {
                await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                onAddNew();
              }}
              activeOpacity={0.8}
            >
              <Ionicons name="person-add-outline" size={18} color="#FFFFFF" />
              <Text style={styles.addNewFarmerBtnText}>+ नया गन्ना मालिक जोड़ें</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
};

// ─── 5. FarmerNameSuggestionList ──────────────────────────────────────────────

interface FarmerNameSuggestionListProps {
  visible: boolean;
  query: string;
  farmers: Farmer[];
  onSelect: (farmer: Farmer) => void;
  onAddNew: () => void;
  onClose?: () => void;
  onInteractionStart?: () => void;
  addNewLabel?: string;
}

export const FarmerNameSuggestionList = ({
  visible,
  query,
  farmers,
  onSelect,
  onAddNew,
  onClose,
  onInteractionStart,
  addNewLabel = '+ नया किसान जोड़ें',
}: FarmerNameSuggestionListProps) => {
  const matches = useMemo(() => {
    if (!visible) return [];
    const q = query.trim();
    if (!q) return [];
    return filterSimilarFarmers(farmers, q).slice(0, 8);
  }, [visible, query, farmers]);

  if (!visible || !query.trim()) return null;

  return (
    <View
      style={styles.suggestionContainer}
      onTouchStart={() => onInteractionStart?.()}
    >
      <View style={styles.suggestionHeader}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
          <Ionicons name="people-outline" size={14} color="#15803D" />
          <Text style={styles.suggestionHeaderText}>
            {matches.length > 0
              ? `मिलते-जुलते किसान (${matches.length})`
              : 'कोई मिलता-जुलता किसान नहीं मिला'}
          </Text>
        </View>
        {onClose && (
          <TouchableOpacity
            onPressIn={() => onInteractionStart?.()}
            onPress={onClose}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            activeOpacity={0.7}
          >
            <Ionicons name="close-circle" size={18} color="#6B7280" />
          </TouchableOpacity>
        )}
      </View>

      {matches.length > 0 && (
        <ScrollView
          style={styles.suggestionScroll}
          nestedScrollEnabled={true}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={true}
        >
          {matches.map(f => (
            <TouchableOpacity
              key={f.id}
              style={styles.suggestionItem}
              onPressIn={() => onInteractionStart?.()}
              onPress={async () => {
                await Haptics.selectionAsync();
                onSelect(f);
              }}
              activeOpacity={0.75}
            >
              <View style={styles.suggestionAvatar}>
                <Text style={styles.suggestionAvatarText}>{f.name.slice(0, 2)}</Text>
              </View>
              <View style={{ flex: 1, marginLeft: 8 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <Text style={styles.suggestionName} numberOfLines={1}>
                    {f.name}
                  </Text>
                  <IdentityStatusBadge status={f.identityStatus} />
                </View>
                <Text style={styles.suggestionMeta} numberOfLines={1}>
                  {f.fatherName ? `पिता: ${f.fatherName}` : 'पिता: दर्ज नहीं'}
                  {' • '}
                  {f.farmerCode ? `कोड: #${f.farmerCode}` : 'कोड: दर्ज नहीं'}
                  {f.mobileNumber ? ` • ${formatMobileDisplay(f.mobileNumber)}` : ''}
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={16} color="#15803D" style={{ marginLeft: 4 }} />
            </TouchableOpacity>
          ))}
        </ScrollView>
      )}

      <TouchableOpacity
        style={styles.suggestionAddBtn}
        onPressIn={() => onInteractionStart?.()}
        onPress={async () => {
          await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          onAddNew();
        }}
        activeOpacity={0.8}
      >
        <Ionicons name="person-add-outline" size={16} color="#FFFFFF" />
        <Text style={styles.suggestionAddBtnText}>{addNewLabel}</Text>
      </TouchableOpacity>
    </View>
  );
};

// ─── Styles ──────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'flex-end',
  },
  modalContent: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    maxHeight: '88%',
    paddingBottom: 24,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingTop: 18,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F3F4F6',
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: '#111827',
  },
  modalSubtitle: {
    fontSize: 12,
    color: '#6B7280',
    marginTop: 2,
  },
  closeBtn: {
    padding: 6,
    borderRadius: 20,
    backgroundColor: '#F3F4F6',
  },
  searchBarContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F3F4F6',
    borderRadius: 10,
    marginHorizontal: 16,
    marginTop: 12,
    marginBottom: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  searchBarInput: {
    flex: 1,
    fontSize: 14,
    color: '#111827',
    padding: 0,
  },
  farmersList: {
    paddingHorizontal: 16,
    paddingTop: 8,
    maxHeight: 420,
  },
  farmerCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: '#E5E7EB',
    padding: 12,
    marginBottom: 10,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 3,
    elevation: 2,
  },
  farmerCardTop: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  avatarCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#E8F5E9',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  avatarText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#15803D',
  },
  farmerCardName: {
    fontSize: 15,
    fontWeight: '700',
    color: '#111827',
  },
  farmerCardDetail: {
    fontSize: 12,
    color: '#6B7280',
    marginTop: 2,
  },
  farmerCardBottom: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#F3F4F6',
  },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  detailText: {
    fontSize: 11,
    color: '#4B5563',
  },
  selectActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    marginTop: 6,
    gap: 4,
  },
  selectActionText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#15803D',
  },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  badgeText: {
    fontSize: 10,
    fontWeight: '700',
  },
  badgeVerified: {
    backgroundColor: '#DCFCE7',
  },
  badgeTextVerified: {
    fontSize: 10,
    fontWeight: '700',
    color: '#15803D',
  },
  badgeIncomplete: {
    backgroundColor: '#FEF3C7',
  },
  badgeTextIncomplete: {
    fontSize: 10,
    fontWeight: '700',
    color: '#D97706',
  },
  badgeProvisional: {
    backgroundColor: '#F3F4F6',
  },
  badgeTextProvisional: {
    fontSize: 10,
    fontWeight: '700',
    color: '#4B5563',
  },
  modalFooter: {
    paddingHorizontal: 16,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#F3F4F6',
  },
  addNewFarmerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#15803D',
    borderRadius: 12,
    paddingVertical: 12,
    gap: 6,
  },
  addNewFarmerBtnText: {
    fontSize: 14,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  emptyStateBox: {
    alignItems: 'center',
    paddingVertical: 32,
  },
  emptyStateTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#374151',
    marginTop: 8,
  },
  emptyStateDesc: {
    fontSize: 12,
    color: '#6B7280',
    marginTop: 2,
  },

  // ── Mismatch Card Styles ──
  mismatchCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    marginHorizontal: 20,
    padding: 20,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15,
    shadowRadius: 10,
    elevation: 8,
  },
  mismatchHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 10,
  },
  mismatchIconCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#FEF3C7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  mismatchTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: '#92400E',
  },
  mismatchDesc: {
    fontSize: 13,
    color: '#4B5563',
    lineHeight: 18,
    marginBottom: 14,
  },
  mismatchChoiceTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#6B7280',
    textTransform: 'uppercase',
    marginBottom: 8,
  },
  mismatchOptionBtn: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: '#F8FAF6',
    borderWidth: 1.5,
    borderColor: '#E5E7EB',
    borderRadius: 10,
    padding: 10,
    marginBottom: 8,
    gap: 10,
  },
  optionNumCircle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#DCFCE7',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  optionNumText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#15803D',
  },
  optionBtnTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#111827',
  },
  optionBtnSubtitle: {
    fontSize: 11,
    color: '#6B7280',
    marginTop: 1,
  },
  cancelBtn: {
    alignItems: 'center',
    paddingVertical: 10,
    marginTop: 4,
  },
  cancelBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#6B7280',
  },

  // ── Registration Form Styles ──
  fieldLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#374151',
    marginTop: 10,
    marginBottom: 4,
  },
  reqStar: {
    color: '#DC2626',
  },
  inputField: {
    backgroundColor: '#F9FAFB',
    borderWidth: 1.5,
    borderColor: '#E5E7EB',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
    color: '#111827',
  },
  inputWithMicRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F9FAFB',
    borderWidth: 1.5,
    borderColor: '#E5E7EB',
    borderRadius: 10,
    paddingLeft: 12,
    paddingRight: 6,
    paddingVertical: 4,
    gap: 6,
  },
  inputFieldInner: {
    flex: 1,
    fontSize: 14,
    color: '#111827',
    paddingVertical: 5,
  },
  inputFieldError: {
    borderColor: '#DC2626',
    backgroundColor: '#FEF2F2',
  },
  fieldErrorText: {
    fontSize: 11,
    color: '#DC2626',
    marginTop: 2,
  },
  duplicateAlertBox: {
    flexDirection: 'row',
    backgroundColor: '#FEE2E2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 10,
    padding: 12,
    marginTop: 10,
    marginBottom: 10,
  },
  duplicateAlertTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#991B1B',
  },
  duplicateAlertText: {
    fontSize: 12,
    color: '#7F1D1D',
    marginTop: 2,
  },
  selectExistingBtn: {
    backgroundColor: '#DC2626',
    borderRadius: 8,
    paddingVertical: 6,
    paddingHorizontal: 10,
    marginTop: 8,
    alignSelf: 'flex-start',
  },
  selectExistingBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  submitBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#15803D',
    borderRadius: 12,
    paddingVertical: 12,
    gap: 6,
  },
  submitBtnText: {
    fontSize: 14,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  ruleHintBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#BBF7D0',
    borderRadius: 10,
    padding: 10,
    marginTop: 10,
    gap: 6,
  },
  ruleHintText: {
    flex: 1,
    fontSize: 11,
    color: '#166534',
    lineHeight: 16,
    fontWeight: '600',
  },
  codeExistsNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginTop: 6,
    gap: 6,
  },
  codeExistsNoticeText: {
    flex: 1,
    fontSize: 11,
    color: '#92400E',
    fontWeight: '600',
  },

  // ── Inline Name Suggestion Box ──
  suggestionContainer: {
    marginTop: 8,
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: '#BBF7D0',
    overflow: 'hidden',
    shadowColor: '#15803D',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 6,
    elevation: 3,
  },
  suggestionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F0FDF4',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#DCFCE7',
  },
  suggestionHeaderText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#166534',
  },
  suggestionScroll: {
    maxHeight: 200,
  },
  suggestionItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderBottomWidth: 1,
    borderBottomColor: '#F3F4F6',
  },
  suggestionAvatar: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#DCFCE7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  suggestionAvatarText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#15803D',
  },
  suggestionName: {
    flex: 1,
    fontSize: 14,
    fontWeight: '700',
    color: '#111827',
  },
  suggestionMeta: {
    fontSize: 11,
    color: '#6B7280',
    marginTop: 2,
  },
  suggestionAddBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#15803D',
    paddingVertical: 10,
    gap: 6,
  },
  suggestionAddBtnText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#FFFFFF',
  },
});
