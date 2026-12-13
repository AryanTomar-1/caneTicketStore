// ─── Ticket ───────────────────────────────────────────────────────────────────

export interface Ticket {
  id: string;
  farmer_code: string;
  farmerId?: string;             // Central Farmer UUID (unique identifier)
  parchiFarmerId?: string;       // Alias for farmerId
  caneOwnerFarmerId?: string;    // Central Farmer UUID of Cane Owner (if linked)
  name: string;
  fatherName: string;
  caneOwner: string;
  date: string;
  quantity: number;
  comment?: string;
  seasonId: string;
  createdAt: string;
  updatedAt?: string;
}

export interface Season {
  id: string;
  label: string;
  startYear: number;
  endYear: number;
  isCurrent: boolean;
}

export type TicketInput = Omit<Ticket, 'id' | 'createdAt' | 'updatedAt' | 'seasonId'>;

// ─── Form ─────────────────────────────────────────────────────────────────────

export interface FormData {
  farmer_code: string;
  farmerId?: string;
  parchiFarmerId?: string;
  caneOwnerFarmerId?: string;
  name: string;
  fatherName: string;
  caneOwner: string;
  date: string;
  quantity: string;
  comment: string;
}

export type ConfirmedValues = Partial<FormData>;

// ─── Batch Entry ──────────────────────────────────────────────────────────────

/** A single slip inside a batch — only slip-level fields */
export interface BatchSlipItem {
  id: string;           // local-only temp ID for list key
  date: string;
  caneOwner: string;
  caneOwnerFarmerId?: string;
  quantity: string;
  comment: string;
}

// ─── Recent Farmer ────────────────────────────────────────────────────────────

export interface RecentFarmer {
  farmer_code: string;
  name: string;
  fatherName: string;
  lastUsedAt: string;   // ISO date string — used for sorting
}

// ─── Mill Payment Settings ────────────────────────────────────────────────────

export interface MillPaymentSettings {
  /** DD/MM/YYYY — mill has paid for all slips on or before this date */
  paidUntilDate: string;
}

// ─── Backup / Restore ────────────────────────────────────────────────────────

export interface BackupPayload {
  version: number;
  exportedAt: string;                              // ISO
  appName: 'SmartKissan';
  seasons: {
    seasonId: string;
    tickets: Ticket[];
  }[];
  millPaymentSettings: Record<string, MillPaymentSettings | null>;
  caneRates?: Record<string, string>;
  farmers?: Farmer[];
  profile?: FarmerProfile;
  schemaVersion?: number;
}

// ─── Farmer Profile ──────────────────────────────────────────────────────────

export interface FarmerProfile {
  farmerId?: string;
  name: string;
  fatherName?: string;
  farmer_code: string;
  society?: string;
  phone?: string;
  mobileNumber?: string;
}

// ─── Central Farmer Directory ──────────────────────────────────────────────────

export type FarmerIdentityStatus = 'provisional' | 'incomplete' | 'verified';

export interface Farmer {
  id: string;                     // Unique UUID
  name: string;                   // Required
  fatherName?: string;           // Optional for historical records, mandatory for new registrations
  mobileNumber?: string;         // Optional for historical records, mandatory for new registrations
  village?: string;              // Optional
  farmerCode?: string;           // Optional for historical records (max 1 per farmer)
  society?: string;              // Optional (if supported by app)
  identityStatus: FarmerIdentityStatus;
  createdAt: string;             // ISO
  updatedAt: string;             // ISO
}

export interface CreateFarmerInput {
  name: string;
  fatherName: string;
  mobileNumber?: string;
  village?: string;
  farmerCode?: string;
  society?: string;
  identityStatus?: FarmerIdentityStatus;
}

export interface CreateHistoricalFarmerInput {
  id?: string;
  name: string;
  fatherName?: string;
  mobileNumber?: string;
  village?: string;
  farmerCode?: string;
  society?: string;
  identityStatus?: FarmerIdentityStatus;
  createdAt?: string;
  updatedAt?: string;
}

export interface UpdateFarmerInput {
  name?: string;
  fatherName?: string;
  mobileNumber?: string;
  village?: string;
  farmerCode?: string;
  society?: string;
  identityStatus?: FarmerIdentityStatus;
}

export interface MobileUniquenessResult {
  isUnique: boolean;
  normalizedMobile: string | null;
  existingFarmer: Farmer | null;
  error?: string;
}

export interface FarmerDirectoryStats {
  total: number;
  verified: number;
  incomplete: number;
  provisional: number;
}

export interface FarmerTicketSummary {
  totalParchis: number;
  totalQuantity: number;
  historicalCaneOwnerRecords: number;
  parchiTickets: Ticket[];
  caneOwnerTickets: Ticket[];
}

export interface SeparateFarmerResult {
  originalFarmer: Farmer;
  newFarmer: Farmer;
  detachedCount: number;
}

export interface MergeFarmersResult {
  targetFarmer: Farmer;
  updatedTicketCount: number;
}
