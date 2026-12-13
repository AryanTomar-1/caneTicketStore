import React, { useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  Modal,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  Alert,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSeason } from '../context/SeasonContext';
import { useBackup } from '../context/BackupContext';
import {
  getAllSeasons,
  getCurrentSeasonId,
  getArchivedSeasonsWithData,
  isArchivedSeason,
} from '../utils/season';
import { getSeasonStats, deleteArchivedSeason } from '../utils/storage';
import { mergeDeletedIds, addToSyncQueue } from '../backup/BackupStorage';
import { scheduleDebouncedSync, isOnline } from '../backup/SyncManager';
import { Season } from '../types';

interface Props {
  variant?: 'default' | 'pill' | 'headerGreen';
  showIcon?: boolean;
  prefix?: string;
  iconName?: keyof typeof Ionicons.glyphMap;
}

export default function SeasonSelector({
  variant = 'default',
  showIcon = true,
  prefix = '',
  iconName = 'calendar-outline',
}: Props) {
  const {
    selectedSeason,
    isCurrentSeason,
    changeSeason,
    resetSeason,
  } = useSeason();

  const { settings } = useBackup();

  const currentSeasonId = getCurrentSeasonId();
  const seasons = getAllSeasons();

  const [showModal, setShowModal] = useState(false);
  const [archivedSeasons, setArchivedSeasons] = useState<Season[]>([]);
  const [showMore, setShowMore] = useState(false);
  const [stats, setStats] = useState<Record<string, { totalTickets: number; totalQuantity: number }>>({});
  const [isLoading, setIsLoading] = useState(false);

  const displayId = selectedSeason || currentSeasonId;

  const openModal = async () => {
    setIsLoading(true);
    setShowModal(true);
    try {
      const archived = await getArchivedSeasonsWithData();
      setArchivedSeasons(archived);
      setShowMore(isArchivedSeason(displayId) && archived.length > 0);

      const statsMap: Record<string, { totalTickets: number; totalQuantity: number }> = {};
      for (const s of [...seasons, ...archived]) {
        statsMap[s.id] = await getSeasonStats(s.id);
      }
      setStats(statsMap);
    } catch {
      // stats optional
    } finally {
      setIsLoading(false);
    }
  };

  const confirmDeleteArchivedSeason = (seasonId: string) => {
    const seasonStat = stats[seasonId];
    const countText = seasonStat
      ? `${seasonStat.totalTickets} पर्चियां (${seasonStat.totalQuantity.toFixed(1)} क्विंटल)`
      : 'डेटा';

    Alert.alert(
      `सत्र ${seasonId} हटाएं?`,
      `सत्र ${seasonId} में ${countText} दर्ज हैं। हटाने पर यह सत्र फोन और Google Drive बैकअप दोनों से हमेशा के लिए हट जाएगा। क्या आप जारी रखना चाहते हैं?`,
      [
        { text: 'रद्द करें', style: 'cancel' },
        {
          text: 'हटाएं (Delete)',
          style: 'destructive',
          onPress: async () => {
            try {
              const { deletedTicketIds } = await deleteArchivedSeason(seasonId);
              if (deletedTicketIds.length > 0) {
                await mergeDeletedIds(deletedTicketIds);
              }
              if (settings.enabled) {
                await addToSyncQueue({
                  id: `season_delete_${seasonId}`,
                  seasonId,
                  operation: 'delete',
                });
                const online = await isOnline();
                if (online) {
                  scheduleDebouncedSync();
                }
              }
              if (selectedSeason === seasonId) {
                await resetSeason();
              }
              setArchivedSeasons(prev => {
                const next = prev.filter(item => item.id !== seasonId);
                if (next.length === 0) setShowMore(false);
                return next;
              });
            } catch (e: any) {
              Alert.alert('त्रुटि', e instanceof Error ? e.message : 'सत्र हटाने में समस्या हुई।');
            }
          },
        },
      ]
    );
  };

  const handleSelect = async (seasonId: string) => {
    if (seasonId === currentSeasonId) {
      await resetSeason();
    } else {
      await changeSeason(seasonId);
    }
    setShowModal(false);
  };

  const isPill = variant === 'pill';
  const isHeaderGreen = variant === 'headerGreen';
  const iconColor = isHeaderGreen ? '#FFFFFF' : isPill ? '#15803D' : '#15803D';

  return (
    <>
      <TouchableOpacity
        style={[
          styles.chip,
          isPill && styles.pillChip,
          isHeaderGreen && styles.headerGreenChip,
        ]}
        onPress={openModal}
        activeOpacity={0.7}
      >
        {showIcon && (
          <Ionicons
            name={iconName}
            size={isPill || isHeaderGreen ? 13 : 12}
            color={iconColor}
          />
        )}
        <Text
          style={[
            styles.chipText,
            isPill && styles.pillChipText,
            isHeaderGreen && styles.headerGreenChipText,
          ]}
          numberOfLines={1}
        >
          {prefix}{displayId}
        </Text>
        {!isCurrentSeason && (
          <View
            style={[
              styles.prevBadge,
              isPill && styles.pillPrevBadge,
              isHeaderGreen && styles.headerGreenPrevBadge,
            ]}
          >
            <Text
              style={[
                styles.prevBadgeText,
                isPill && styles.pillPrevBadgeText,
                isHeaderGreen && styles.headerGreenPrevBadgeText,
              ]}
            >
              पुराना
            </Text>
          </View>
        )}
        <Ionicons name="chevron-down" size={11} color={iconColor} />
      </TouchableOpacity>

      <Modal visible={showModal} transparent animationType="slide" onRequestClose={() => setShowModal(false)}>
        <TouchableOpacity style={styles.backdrop} activeOpacity={1} onPress={() => setShowModal(false)}>
          <View style={styles.sheet} onStartShouldSetResponder={() => true}>
            {/* Header */}
            <View style={styles.sheetHeader}>
              <View style={styles.headerTitleRow}>
                <View style={styles.headerIconCircle}>
                  <Text style={{ fontSize: 16 }}>🌾</Text>
                </View>
                <View>
                  <Text style={styles.sheetTitle}>सीजन चुनें</Text>
                  <Text style={styles.sheetSubtitle}>जिस सत्र की पर्चियां देखनी हैं, उसे चुनें</Text>
                </View>
              </View>
              <TouchableOpacity onPress={() => setShowModal(false)} style={styles.closeBtn} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                <Ionicons name="close" size={20} color="#475569" />
              </TouchableOpacity>
            </View>

            {isLoading ? (
              <ActivityIndicator color="#15803D" size="large" style={{ marginVertical: 36 }} />
            ) : (
              <ScrollView showsVerticalScrollIndicator={false} style={{ maxHeight: 380 }}>
                {seasons.map((s: Season) => {
                  const isSelected = s.id === displayId;
                  const isCurrent = s.id === currentSeasonId;
                  const seasonStats = stats[s.id];

                  return (
                    <TouchableOpacity
                      key={s.id}
                      style={[
                        styles.seasonCard,
                        isSelected && styles.seasonCardSelected,
                      ]}
                      onPress={() => handleSelect(s.id)}
                      activeOpacity={0.8}
                    >
                      <View style={styles.seasonCardLeft}>
                        <View style={[styles.radioCircle, isSelected && styles.radioCircleSelected]}>
                          {isSelected && <View style={styles.radioDot} />}
                        </View>
                        <View style={{ flex: 1 }}>
                          <View style={styles.seasonTitleRow}>
                            <Text style={[styles.seasonIdText, isSelected && styles.seasonIdTextSelected]}>
                              सत्र {s.id}
                            </Text>
                            {isCurrent && (
                              <View style={styles.currentBadge}>
                                <Text style={styles.currentBadgeText}>चालू सत्र</Text>
                              </View>
                            )}
                          </View>
                          <Text style={styles.seasonRangeText}>
                            अक्टूबर {s.startYear} – सितंबर {s.endYear}
                          </Text>
                        </View>
                      </View>

                      <View style={styles.seasonCardRight}>
                        {(seasonStats?.totalTickets ?? 0) > 0 ? (
                          <View style={styles.statsBadge}>
                            <Text style={styles.statLine}>
                              {seasonStats?.totalTickets} पर्चियां • {seasonStats?.totalQuantity.toFixed(1)} Q
                            </Text>
                          </View>
                        ) : (
                          <Text style={styles.noDataText}>कोई पर्ची नहीं</Text>
                        )}
                        {isSelected && (
                          <Ionicons name="checkmark-circle" size={20} color="#15803D" style={{ marginLeft: 6 }} />
                        )}
                      </View>
                    </TouchableOpacity>
                  );
                })}

                {archivedSeasons.length > 0 && (
                  <View style={styles.archiveSection}>
                    <TouchableOpacity
                      style={styles.viewMoreBtn}
                      onPress={() => setShowMore(prev => !prev)}
                      activeOpacity={0.8}
                    >
                      <Text style={styles.viewMoreBtnText}>
                        {showMore
                          ? 'कम दिखाएं (Show Less)'
                          : `और पुराने सत्र देखें (View More • ${archivedSeasons.length})`}
                      </Text>
                      <Ionicons
                        name={showMore ? 'chevron-up' : 'chevron-down'}
                        size={16}
                        color="#15803D"
                      />
                    </TouchableOpacity>

                    {showMore &&
                      archivedSeasons.map(s => {
                        const isSelected = s.id === displayId;
                        const seasonStats = stats[s.id];

                        return (
                          <View
                            key={s.id}
                            style={[
                              styles.seasonCard,
                              styles.archivedSeasonCard,
                              isSelected && styles.seasonCardSelected,
                            ]}
                          >
                            <TouchableOpacity
                              style={styles.archivedSelectArea}
                              onPress={() => handleSelect(s.id)}
                              activeOpacity={0.8}
                            >
                              <View style={styles.seasonCardLeft}>
                                <View style={[styles.radioCircle, isSelected && styles.radioCircleSelected]}>
                                  {isSelected && <View style={styles.radioDot} />}
                                </View>
                                <View style={{ flex: 1 }}>
                                  <View style={styles.seasonTitleRow}>
                                    <Text style={[styles.seasonIdText, isSelected && styles.seasonIdTextSelected]}>
                                      सत्र {s.id}
                                    </Text>
                                    <View style={styles.archiveBadge}>
                                      <Text style={styles.archiveBadgeText}>पुराना सत्र</Text>
                                    </View>
                                  </View>
                                  <Text style={styles.seasonRangeText}>
                                    अक्टूबर {s.startYear} – सितंबर {s.endYear}
                                  </Text>
                                </View>
                              </View>

                              <View style={styles.seasonCardRight}>
                                {(seasonStats?.totalTickets ?? 0) > 0 ? (
                                  <View style={styles.statsBadge}>
                                    <Text style={styles.statLine}>
                                      {seasonStats?.totalTickets} पर्चियां • {seasonStats?.totalQuantity.toFixed(1)} Q
                                    </Text>
                                  </View>
                                ) : (
                                  <Text style={styles.noDataText}>कोई पर्ची नहीं</Text>
                                )}
                              </View>
                            </TouchableOpacity>

                            <TouchableOpacity
                              style={styles.deleteSeasonBtn}
                              onPress={() => confirmDeleteArchivedSeason(s.id)}
                              activeOpacity={0.75}
                              accessibilityLabel={`Delete season ${s.id}`}
                            >
                              <Ionicons name="trash-outline" size={18} color="#DC2626" />
                            </TouchableOpacity>
                          </View>
                        );
                      })}
                  </View>
                )}
              </ScrollView>
            )}

            {!isCurrentSeason && (
              <TouchableOpacity
                style={styles.returnCurrentBtn}
                onPress={() => handleSelect(currentSeasonId)}
                activeOpacity={0.85}
              >
                <Ionicons name="refresh" size={18} color="#FFFFFF" />
                <Text style={styles.returnCurrentBtnText}>चालू सत्र पर वापस जाएं</Text>
              </TouchableOpacity>
            )}
          </View>
        </TouchableOpacity>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#DCFCE7',
    borderRadius: 16,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderWidth: 1,
    borderColor: '#BBF7D0',
    flexShrink: 1,
  },
  chipText: {
    color: '#15803D',
    fontSize: 12,
    fontWeight: '800',
  },
  pillChip: {
    backgroundColor: '#F0FDF4',
    borderColor: '#86EFAC',
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 16,
    flexShrink: 1,
  },
  pillChipText: {
    color: '#166534',
    fontSize: 12,
    fontWeight: '800',
  },
  headerGreenChip: {
    backgroundColor: 'rgba(255,255,255,0.18)',
    borderColor: 'rgba(255,255,255,0.3)',
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 16,
    flexShrink: 1,
  },
  headerGreenChipText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
  prevBadge: {
    backgroundColor: '#FEF3C7',
    borderRadius: 4,
    paddingHorizontal: 4,
    paddingVertical: 1,
  },
  pillPrevBadge: {
    backgroundColor: '#FEF3C7',
  },
  headerGreenPrevBadge: {
    backgroundColor: 'rgba(0,0,0,0.25)',
  },
  prevBadgeText: {
    color: '#B45309',
    fontSize: 9,
    fontWeight: '700',
  },
  pillPrevBadgeText: {
    color: '#B45309',
  },
  headerGreenPrevBadgeText: {
    color: '#FDE68A',
  },

  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 18,
    paddingTop: 18,
    paddingBottom: 28,
    maxHeight: '82%',
    shadowColor: '#000',
    shadowOpacity: 0.15,
    shadowRadius: 16,
    elevation: 20,
  },
  sheetHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  headerTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  headerIconCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#DCFCE7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetTitle: {
    color: '#0F172A',
    fontSize: 17,
    fontWeight: '800',
  },
  sheetSubtitle: {
    color: '#64748B',
    fontSize: 12,
    marginTop: 1,
  },
  closeBtn: {
    padding: 6,
    borderRadius: 16,
    backgroundColor: '#F1F5F9',
  },

  seasonCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 13,
    borderRadius: 14,
    marginBottom: 8,
    backgroundColor: '#F8FAF6',
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
  },
  seasonCardSelected: {
    borderColor: '#15803D',
    backgroundColor: '#F0FDF4',
  },

  seasonCardLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  radioCircle: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 1.5,
    borderColor: '#94A3B8',
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioCircleSelected: {
    borderColor: '#15803D',
  },
  radioDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#15803D',
  },

  seasonTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  seasonIdText: {
    color: '#1E293B',
    fontSize: 15,
    fontWeight: '800',
  },
  seasonIdTextSelected: {
    color: '#15803D',
  },
  seasonRangeText: {
    color: '#64748B',
    fontSize: 11,
    marginTop: 2,
  },

  currentBadge: {
    backgroundColor: '#DCFCE7',
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  currentBadgeText: {
    color: '#15803D',
    fontSize: 10,
    fontWeight: '700',
  },

  seasonCardRight: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  statsBadge: {
    backgroundColor: '#FFFFFF',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  statLine: {
    color: '#334155',
    fontSize: 11,
    fontWeight: '600',
  },
  noDataText: {
    color: '#94A3B8',
    fontSize: 11,
  },

  returnCurrentBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    justifyContent: 'center',
    marginTop: 12,
    minHeight: 48,
    paddingVertical: 13,
    borderRadius: 14,
    backgroundColor: '#15803D',
    shadowColor: '#000',
    shadowOpacity: 0.08,
    shadowRadius: 6,
    elevation: 3,
  },
  returnCurrentBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
  archiveSection: {
    marginTop: 6,
    gap: 8,
  },
  viewMoreBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#BBF7D0',
  },
  viewMoreBtnText: {
    color: '#15803D',
    fontSize: 13,
    fontWeight: '700',
  },
  archivedSeasonCard: {
    paddingRight: 8,
  },
  archivedSelectArea: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  archiveBadge: {
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 8,
  },
  archiveBadgeText: {
    color: '#92400E',
    fontSize: 10,
    fontWeight: '700',
  },
  deleteSeasonBtn: {
    marginLeft: 8,
    padding: 8,
    borderRadius: 10,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
  },
});