export type CaneErrorCode =
  | 'CAPTCHA_INVALID'
  | 'SESSION_EXPIRED'
  | 'RECORD_NOT_FOUND'
  | 'UPSTREAM_UNAVAILABLE'
  | 'VALIDATION_ERROR';

export interface SurveyPlot {
  plotNumber: string;
  villageName: string;
  variety: string;
  cropType: 'plant' | 'ratoon' | 'unknown';
  areaHectares: number;
}

/** A CaneUP grid rendered as its visible column headings and rows. */
export interface EnquiryTable {
  columns: string[];
  rows: string[][];
}

export interface GrowerRecord {
  /** True only for the fictional mock record. Real data must set this false. */
  isMock: boolean;
  source: 'mock' | 'caneup';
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
  surveyPlots: SurveyPlot[];
  supplyTickets?: EnquiryTable;
  caneWeighings?: EnquiryTable;
  fetchedAt: string;
}

export class CaneError extends Error {
  readonly code: CaneErrorCode;
  readonly status: number;
  readonly captchaImageDataUri?: string;

  constructor(
    code: CaneErrorCode,
    message: string,
    status = 400,
    captchaImageDataUri?: string,
  ) {
    super(message);
    this.name = 'CaneError';
    this.code = code;
    this.status = status;
    this.captchaImageDataUri = captchaImageDataUri;
  }
}
