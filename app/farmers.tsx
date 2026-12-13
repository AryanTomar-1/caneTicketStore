// ─── app/farmers.tsx ───────────────────────────────────────────────────────────
// Smart Kissan Centralized Farmer Directory Screen
// Displays complete directory stats, search, status filters, and farmer list.

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TextInput,
  TouchableOpacity,
  RefreshControl,
  StatusBar,
  ActivityIndicator,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter, useFocusEffect } from 'expo-router';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';

import { Colors, Shadows, Radii, Typography } from '../constants/theme';
import { Farmer, FarmerIdentityStatus, FarmerDirectoryStats } from '../types';
import {
  getAllFarmers,
  getFarmerStats,
  formatMobileDisplay,
  reconcileFarmerIdentityStatuses,
} from '../utils/farmerStorage';
import {
  IdentityStatusBadge,
  FarmerRegistrationModal,
} from '../components/FarmerDirectoryModal';
import { VoiceMicButton } from '../components/VoiceMicButton';
import { matchesSearchQuery } from '../utils/transliterate';

type FilterTab = 'all' | 'verified' | 'incomplete' | 'provisional';

export default function FarmersScreen(): React.ReactElement {
  const insets = useSafeAreaInsets();
  const router = useRouter();

  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [farmers, setFarmers] = useState<Farmer[]>([]);
  const [stats, setStats] = useState<FarmerDirectoryStats>({
    total: 0,
    verified: 0,
    incomplete: 0,
    provisional: 0,
  });

  const [searchQuery, setSearchQuery] = useState<string>('');
  const [activeTab, setActiveTab] = useState<FilterTab>('all');
  const [showAddModal, setShowAddModal] = useState<boolean>(false);

  // Load farmers and directory stats
  const loadDirectoryData = useCallback(async () => {
    try {
      await reconcileFarmerIdentityStatuses();
      const [allList, dirStats] = await Promise.all([
        getAllFarmers(),
        getFarmerStats(),
      ]);
      setFarmers(allList);
      setStats(dirStats);
    } catch (err) {
      console.warn('Failed to load farmers directory:', err);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  // Reload when screen gains focus (e.g. returning from details or edit)
  useFocusEffect(
    useCallback(() => {
      loadDirectoryData();
    }, [loadDirectoryData])
  );

  const handleRefresh = async () => {
    setRefreshing(true);
    await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    await loadDirectoryData();
  };

  // Filtered and searched farmers
  const filteredFarmers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    return farmers.filter(farmer => {
      // 1. Status Filter
      if (activeTab === 'verified' && farmer.identityStatus !== 'verified') return false;
      if (activeTab === 'incomplete' && farmer.identityStatus !== 'incomplete') return false;
      if (activeTab === 'provisional' && farmer.identityStatus !== 'provisional') return false;

      // 2. Search Query (Name, Father, Mobile, Code, Village)
      if (!q) return true;

      const nameMatch = matchesSearchQuery(farmer.name, q);
      const fatherMatch = matchesSearchQuery(farmer.fatherName, q);
      const mobileMatch = farmer.mobileNumber?.includes(q);
      const codeMatch = matchesSearchQuery(farmer.farmerCode, q);
      const villageMatch = matchesSearchQuery(farmer.village, q);

      return Boolean(nameMatch || fatherMatch || mobileMatch || codeMatch || villageMatch);
    });
  }, [farmers, searchQuery, activeTab]);

  const handleFarmerPress = async (farmer: Farmer) => {
    await Haptics.selectionAsync();
    router.push({
      pathname: '/farmer-detail',
      params: { id: farmer.id },
    } as any);
  };

  const handleAddFarmerSuccess = async (newFarmer: Farmer) => {
    setShowAddModal(false);
    await loadDirectoryData();
    // Navigate straight to the created farmer's details
    router.push({
      pathname: '/farmer-detail',
      params: { id: newFarmer.id },
    } as any);
  };

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <StatusBar barStyle="light-content" backgroundColor="#1B5E20" />

      {/* Header Bar */}
      <View style={styles.header}>
        <TouchableOpacity
          style={styles.backButton}
          onPress={() => router.back()}
          activeOpacity={0.7}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
        >
          <Ionicons name="arrow-back" size={24} color="#FFFFFF" />
        </TouchableOpacity>

        <View style={styles.headerTitleContainer}>
          <Text style={styles.headerTitle}>मेरे किसान (Farmer Directory)</Text>
          <Text style={styles.headerSubtitle}>
            कुल {stats.total} किसान पंजीकृत हैं
          </Text>
        </View>

        <TouchableOpacity
          style={styles.addButton}
          onPress={async () => {
            await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            setShowAddModal(true);
          }}
          activeOpacity={0.8}
        >
          <Ionicons name="person-add" size={16} color="#15803D" />
          <Text style={styles.addButtonText}>+ नया</Text>
        </TouchableOpacity>
      </View>

      {/* Statistics Cards */}
      <View style={styles.statsContainer}>
        <TouchableOpacity
          style={[styles.statCard, activeTab === 'all' && styles.statCardActive]}
          onPress={() => setActiveTab('all')}
          activeOpacity={0.75}
        >
          <Text style={styles.statNumber}>{stats.total}</Text>
          <Text style={styles.statLabel}>कुल किसान</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[
            styles.statCard,
            styles.statCardVerified,
            activeTab === 'verified' && styles.statCardActive,
          ]}
          onPress={() => setActiveTab('verified')}
          activeOpacity={0.75}
        >
          <View style={styles.statBadgeRow}>
            <Ionicons name="checkmark-circle" size={14} color="#15803D" />
            <Text style={[styles.statNumber, { color: '#15803D' }]}>{stats.verified}</Text>
          </View>
          <Text style={[styles.statLabel, { color: '#166534' }]}>सत्यापित</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[
            styles.statCard,
            styles.statCardIncomplete,
            activeTab === 'incomplete' && styles.statCardActive,
          ]}
          onPress={() => setActiveTab('incomplete')}
          activeOpacity={0.75}
        >
          <View style={styles.statBadgeRow}>
            <Ionicons name="alert-circle" size={14} color="#D97706" />
            <Text style={[styles.statNumber, { color: '#D97706' }]}>{stats.incomplete}</Text>
          </View>
          <Text style={[styles.statLabel, { color: '#B45309' }]}>अधूरे</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[
            styles.statCard,
            styles.statCardProvisional,
            activeTab === 'provisional' && styles.statCardActive,
          ]}
          onPress={() => setActiveTab('provisional')}
          activeOpacity={0.75}
        >
          <View style={styles.statBadgeRow}>
            <Ionicons name="help-circle" size={14} color="#475569" />
            <Text style={[styles.statNumber, { color: '#475569' }]}>{stats.provisional}</Text>
          </View>
          <Text style={[styles.statLabel, { color: '#334155' }]}>अनंतिम</Text>
        </TouchableOpacity>
      </View>

      {/* Live Search Bar */}
      <View style={styles.searchBoxContainer}>
        <View style={styles.searchBox}>
          <Ionicons name="search" size={18} color="#64748B" style={{ marginRight: 8 }} />
          <TextInput
            style={styles.searchInput}
            placeholder="नाम, पिता, मोबाइल, कोड या गाँव से खोजें..."
            placeholderTextColor="#94A3B8"
            value={searchQuery}
            onChangeText={setSearchQuery}
            clearButtonMode="while-editing"
            autoCapitalize="none"
          />
          {Boolean(searchQuery) && (
            <TouchableOpacity
              onPress={() => setSearchQuery('')}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              style={{ marginRight: 6 }}
            >
              <Ionicons name="close-circle" size={18} color="#94A3B8" />
            </TouchableOpacity>
          )}
          <VoiceMicButton
            variant="compact"
            onResult={t => setSearchQuery(t.trim())}
          />
        </View>
      </View>

      {/* Filter Tabs Bar */}
      <View style={styles.tabsRow}>
        <TouchableOpacity
          style={[styles.tabButton, activeTab === 'all' && styles.tabButtonActive]}
          onPress={() => setActiveTab('all')}
        >
          <Text style={[styles.tabText, activeTab === 'all' && styles.tabTextActive]}>
            सभी ({stats.total})
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.tabButton, activeTab === 'verified' && styles.tabButtonActive]}
          onPress={() => setActiveTab('verified')}
        >
          <Text style={[styles.tabText, activeTab === 'verified' && styles.tabTextActive]}>
            सत्यापित ({stats.verified})
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.tabButton, activeTab === 'incomplete' && styles.tabButtonActive]}
          onPress={() => setActiveTab('incomplete')}
        >
          <Text style={[styles.tabText, activeTab === 'incomplete' && styles.tabTextActive]}>
            अधूरे ({stats.incomplete})
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.tabButton, activeTab === 'provisional' && styles.tabButtonActive]}
          onPress={() => setActiveTab('provisional')}
        >
          <Text style={[styles.tabText, activeTab === 'provisional' && styles.tabTextActive]}>
            अनंतिम ({stats.provisional})
          </Text>
        </TouchableOpacity>
      </View>

      {/* Main List Area */}
      {loading ? (
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" color="#15803D" />
          <Text style={styles.loadingText}>किसान डायरेक्टरी लोड हो रही है...</Text>
        </View>
      ) : (
        <FlatList
          data={filteredFarmers}
          keyExtractor={item => item.id}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={handleRefresh}
              colors={['#15803D']}
              tintColor="#15803D"
            />
          }
          contentContainerStyle={[
            styles.listContent,
            filteredFarmers.length === 0 && styles.listContentEmpty,
          ]}
          showsVerticalScrollIndicator={false}
          ListEmptyComponent={
            <View style={styles.emptyContainer}>
              <View style={styles.emptyIconCircle}>
                <Ionicons name="people-outline" size={40} color="#94A3B8" />
              </View>
              <Text style={styles.emptyTitle}>कोई किसान नहीं मिला</Text>
              <Text style={styles.emptySubtitle}>
                {searchQuery
                  ? `"${searchQuery}" के लिए कोई परिणाम नहीं मिला।`
                  : 'इस श्रेणी में फिलहाल कोई किसान दर्ज नहीं है।'}
              </Text>
              {searchQuery ? (
                <TouchableOpacity
                  style={styles.resetSearchBtn}
                  onPress={() => setSearchQuery('')}
                >
                  <Text style={styles.resetSearchBtnText}>खोज साफ़ करें</Text>
                </TouchableOpacity>
              ) : (
                <TouchableOpacity
                  style={styles.emptyAddBtn}
                  onPress={() => setShowAddModal(true)}
                >
                  <Ionicons name="person-add-outline" size={18} color="#FFFFFF" />
                  <Text style={styles.emptyAddBtnText}>नया किसान जोड़ें</Text>
                </TouchableOpacity>
              )}
            </View>
          }
          renderItem={({ item }) => (
            <TouchableOpacity
              style={styles.farmerCard}
              onPress={() => handleFarmerPress(item)}
              activeOpacity={0.75}
            >
              {/* Top Row: Avatar, Name, Status Badge */}
              <View style={styles.cardTopRow}>
                <View style={styles.avatarCircle}>
                  <Text style={styles.avatarText}>
                    {item.name ? item.name.slice(0, 2) : 'कि'}
                  </Text>
                </View>

                <View style={styles.cardHeaderInfo}>
                  <View style={styles.nameBadgeRow}>
                    <Text style={styles.farmerName} numberOfLines={1}>
                      {item.name}
                    </Text>
                    <IdentityStatusBadge status={item.identityStatus} />
                  </View>
                  {Boolean(item.fatherName) && (
                    <Text style={styles.fatherName} numberOfLines={1}>
                      पिता: <Text style={{ color: '#1F2937', fontWeight: '500' }}>{item.fatherName}</Text>
                    </Text>
                  )}
                </View>
              </View>

              {/* Middle Row: Mobile, Code, Village */}
              <View style={styles.cardDetailsRow}>
                <View style={styles.detailItem}>
                  <Ionicons name="call-outline" size={13} color="#64748B" />
                  <Text style={styles.detailText}>
                    {item.mobileNumber ? formatMobileDisplay(item.mobileNumber) : 'मोबाइल: दर्ज नहीं'}
                  </Text>
                </View>

                <View style={styles.detailItem}>
                  <Ionicons name="pricetag-outline" size={13} color="#15803D" />
                  <Text style={[styles.detailText, styles.codeText]}>
                    {item.farmerCode ? `कोड #${item.farmerCode}` : 'कोड: दर्ज नहीं'}
                  </Text>
                </View>

                {Boolean(item.village) && (
                  <View style={styles.detailItem}>
                    <Ionicons name="location-outline" size={13} color="#64748B" />
                    <Text style={styles.detailText} numberOfLines={1}>
                      {item.village}
                    </Text>
                  </View>
                )}
              </View>

              {/* Bottom Row: View Details Link */}
              <View style={styles.cardBottomRow}>
                <Text style={styles.viewDetailText}>विवरण व पर्चियां देखें</Text>
                <Ionicons name="chevron-forward" size={14} color="#15803D" />
              </View>
            </TouchableOpacity>
          )}
        />
      )}

      {/* Add New Farmer Modal */}
      <FarmerRegistrationModal
        visible={showAddModal}
        onSuccess={handleAddFarmerSuccess}
        onClose={() => setShowAddModal(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F8FAF6',
  },
  header: {
    backgroundColor: '#1B5E20',
    paddingHorizontal: 16,
    paddingVertical: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  backButton: {
    padding: 6,
    marginRight: 8,
  },
  headerTitleContainer: {
    flex: 1,
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  headerSubtitle: {
    fontSize: 12,
    color: '#A7F3D0',
    marginTop: 2,
  },
  addButton: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: Radii.full,
    gap: 4,
    ...Shadows.sm,
  },
  addButtonText: {
    fontSize: Typography.xs,
    fontWeight: '700',
    color: '#15803D',
  },

  // Stats Grid
  statsContainer: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 8,
    gap: 8,
  },
  statCard: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    paddingVertical: 10,
    paddingHorizontal: 8,
    borderRadius: Radii.md,
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    ...Shadows.sm,
  },
  statCardActive: {
    borderColor: '#15803D',
    backgroundColor: '#F0FDF4',
  },
  statCardVerified: {
    borderColor: '#BBF7D0',
    backgroundColor: '#F0FDF4',
  },
  statCardIncomplete: {
    borderColor: '#FDE68A',
    backgroundColor: '#FFFBEB',
  },
  statCardProvisional: {
    borderColor: '#CBD5E1',
    backgroundColor: '#F8FAFC',
  },
  statBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  statNumber: {
    fontSize: 16,
    fontWeight: '800',
    color: '#0F172A',
  },
  statLabel: {
    fontSize: 10,
    fontWeight: '600',
    color: '#64748B',
    marginTop: 2,
  },

  // Search
  searchBoxContainer: {
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: Radii.md,
    paddingHorizontal: 12,
    height: 42,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    ...Shadows.sm,
  },
  searchInput: {
    flex: 1,
    fontSize: Typography.sm,
    color: '#0F172A',
    paddingVertical: 0,
  },

  // Filter Tabs
  tabsRow: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    paddingBottom: 10,
    gap: 6,
  },
  tabButton: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: Radii.full,
    backgroundColor: '#E2E8F0',
  },
  tabButtonActive: {
    backgroundColor: '#15803D',
  },
  tabText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#475569',
  },
  tabTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },

  // List
  listContent: {
    paddingHorizontal: 16,
    paddingBottom: 40,
    gap: 10,
  },
  listContentEmpty: {
    flexGrow: 1,
    justifyContent: 'center',
  },
  farmerCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: Radii.lg,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    ...Shadows.sm,
  },
  cardTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  avatarCircle: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#DCFCE7',
    borderWidth: 1.5,
    borderColor: '#86EFAC',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  avatarText: {
    fontSize: 15,
    fontWeight: '800',
    color: '#15803D',
  },
  cardHeaderInfo: {
    flex: 1,
  },
  nameBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  farmerName: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0F172A',
    flexShrink: 1,
  },
  fatherName: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
  },
  cardDetailsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    marginTop: 10,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  detailItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  detailText: {
    fontSize: 12,
    color: '#64748B',
  },
  codeText: {
    color: '#15803D',
    fontWeight: '700',
  },
  cardBottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    marginTop: 8,
    gap: 4,
  },
  viewDetailText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#15803D',
  },

  // Empty & Loading
  centerContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  loadingText: {
    marginTop: 12,
    fontSize: Typography.sm,
    color: '#64748B',
  },
  emptyContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 48,
    paddingHorizontal: 24,
  },
  emptyIconCircle: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  emptyTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: '#334155',
    marginBottom: 6,
  },
  emptySubtitle: {
    fontSize: 13,
    color: '#64748B',
    textAlign: 'center',
    lineHeight: 18,
    marginBottom: 16,
  },
  resetSearchBtn: {
    backgroundColor: '#E2E8F0',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: Radii.full,
  },
  resetSearchBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#334155',
  },
  emptyAddBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#15803D',
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: Radii.full,
    gap: 6,
  },
  emptyAddBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
