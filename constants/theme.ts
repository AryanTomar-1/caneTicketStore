// --- constants/theme.ts -------------------------------------------------------
// Centralized design tokens for Smart Kissan UI redesign
// Light green / nature-inspired theme

export const Colors = {
  // Primary Palette
  primary: '#1B5E20',
  primaryDark: '#0D3B12',
  primaryLight: '#2E7D32',
  primarySurface: '#E8F5E9',
  primaryBorder: '#C8E6C9',

  // Accent
  accent: '#D97706',
  accentLight: '#F59E0B',
  accentSurface: '#FEF3C7',
  accentBorder: '#FDE68A',

  // Backgrounds
  background: '#F8FAF6',
  backgroundAlt: '#F0F4EE',
  surface: '#FFFFFF',
  surfaceElevated: '#FFFFFF',

  // Text
  textPrimary: '#1F2937',
  textSecondary: '#64748B',
  textDisabled: '#9CA3AF',
  textOnPrimary: '#FFFFFF',
  textOnAccent: '#1F2937',

  // Status Colors
  success: '#16A34A',
  successSurface: '#DCFCE7',
  successBorder: '#BBF7D0',
  warning: '#D97706',
  warningSurface: '#FEF3C7',
  warningBorder: '#FDE68A',
  error: '#DC2626',
  errorSurface: '#FEE2E2',
  errorBorder: '#FECACA',
  info: '#2563EB',
  infoSurface: '#DBEAFE',

  // Borders
  border: '#E5E7EB',
  borderFocus: '#1B5E20',
  divider: '#F3F4F6',

  // Overlays
  overlay: 'rgba(0,0,0,0.5)',
  overlayLight: 'rgba(0,0,0,0.3)',

  // Tab Bar
  tabBar: '#FFFFFF',
  tabBarBorder: '#E5E7EB',
  tabActive: '#1B5E20',
  tabInactive: '#9CA3AF',
};

export const Typography = {
  xs: 10,
  sm: 12,
  base: 14,
  md: 16,
  lg: 18,
  xl: 20,
  xxl: 24,
  xxxl: 30,

  light: '300' as const,
  regular: '400' as const,
  medium: '500' as const,
  semibold: '600' as const,
  bold: '700' as const,
  extrabold: '800' as const,
  black: '900' as const,

  lineHeight: {
    tight: 18,
    normal: 22,
    relaxed: 26,
    loose: 32,
  },
};

export const Spacing = {
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 32,
};

export const Radii = {
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  full: 999,
};

export const Shadows = {
  sm: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
    elevation: 2,
  },
  card: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 8,
    elevation: 3,
  },
  md: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.08,
    shadowRadius: 8,
    elevation: 4,
  },
  cardMd: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.1,
    shadowRadius: 12,
    elevation: 5,
  },
  modal: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.15,
    shadowRadius: 20,
    elevation: 10,
  },
};

export const theme = { Colors, Typography, Spacing, Radii, Shadows };
export default theme;
