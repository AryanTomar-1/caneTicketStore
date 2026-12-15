/** Convert raw digits into DD/MM/YYYY as user types */
export const formatDateInput = (raw: string): string => {
  const digits = raw.replace(/\D/g, '').slice(0, 8);
  if (digits.length <= 2) return digits;
  if (digits.length <= 4) return `${digits.slice(0, 2)}/${digits.slice(2)}`;
  return `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`;
};

/** Validate a complete DD/MM/YYYY date string */
export const isValidDate = (value: string): boolean => {
  if (value.length !== 10) return false;
  const parts = value.split('/');
  if (parts.length !== 3) return false;
  const [d, m, y] = parts.map(Number);
  if (!d || !m || !y) return false;
  if (m < 1 || m > 12) return false;
  if (d < 1 || d > 31) return false;
  if (y < 1900 || y > 2100) return false;
  return d <= new Date(y, m, 0).getDate();
};

/** Return today's date as DD/MM/YYYY */
export const todayFormatted = (): string => {
  const d = new Date();
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
};

/** Return yesterday's date as DD/MM/YYYY */
export const yesterdayFormatted = (): string => {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
};

/**
 * Strictly parses a DD/MM/YYYY date string (allowing 1- or 2-digit day/month, 4-digit year 1900..2100).
 * Rejects calendar rollovers such as 29/02/2025 or 31/04/2026.
 * Returns local midnight timestamp in ms, or `null` if invalid.
 */
export const parseDDMMYYYYTimestamp = (value?: string | null): number | null => {
  if (!value || typeof value !== 'string') return null;
  const trimmed = value.trim();
  const parts = trimmed.split('/');
  if (parts.length !== 3) return null;
  if (!/^\d{1,2}$/.test(parts[0]) || !/^\d{1,2}$/.test(parts[1]) || !/^\d{4}$/.test(parts[2])) {
    return null;
  }

  const dd = parseInt(parts[0], 10);
  const mm = parseInt(parts[1], 10);
  const yyyy = parseInt(parts[2], 10);

  if (yyyy < 1900 || yyyy > 2100 || mm < 1 || mm > 12 || dd < 1 || dd > 31) {
    return null;
  }

  const dt = new Date(yyyy, mm - 1, dd);
  if (dt.getFullYear() !== yyyy || dt.getMonth() !== mm - 1 || dt.getDate() !== dd) {
    return null;
  }
  return dt.getTime();
};

/**
 * Compare two DD/MM/YYYY dates.
 * Returns negative if a < b, 0 if equal, positive if a > b.
 * Invalid dates never produce NaN and sort consistently after valid dates
 * (so invalid ticket dates are never falsely treated as <= cutoffDate).
 */
export const compareDDMMYYYY = (a: string, b: string): number => {
  const ta = parseDDMMYYYYTimestamp(a);
  const tb = parseDDMMYYYYTimestamp(b);
  if (ta === null && tb === null) return 0;
  if (ta === null) return 1;
  if (tb === null) return -1;
  return ta - tb;
};

/**
 * Sanitize free-form date search strings (e.g. "2024", "03/2024", "15/03")
 * WITHOUT forcing the DD/MM/YYYY format. Used by the Dashboard date filter only.
 * Keeps only digits and slashes, strips leading/trailing spaces.
 */
export const sanitizeFilterDate = (raw: string): string =>
  raw.replace(/[^\d/]/g, '').slice(0, 10);

export interface DateFilterValidation {
  isValid: boolean;
  error?: string;
  hint?: string;
}

export const HINDI_MONTHS = [
  '',
  'जनवरी',
  'फ़रवरी',
  'मार्च',
  'अप्रैल',
  'मई',
  'जून',
  'जुलाई',
  'अगस्त',
  'सितंबर',
  'अक्टूबर',
  'नवंबर',
  'दिसंबर',
];

/**
 * Validate free-form date filter inputs.
 * Accepts:
 * - Empty: valid (no filter)
 * - YYYY (e.g. 2025): year between 1900 and 2100
 * - DD (e.g. 15): day between 1 and 31
 * - MM/YYYY (e.g. 03/2026): valid month 1-12 and year 1900-2100
 * - DD/MM (e.g. 01/12): valid day 1-31 and month 1-12
 * - DD/MM/YYYY (e.g. 15/03/2026): valid day, month, year with calendar checks
 */
export const validateFilterDate = (filter: string): DateFilterValidation => {
  const f = filter.trim();
  if (!f) return { isValid: true, hint: '' };

  if (/[^\d/]/.test(f)) {
    return { isValid: false, error: 'केवल अंक और स्लैश (/) दर्ज करें।' };
  }

  const parts = f.split('/');
  if (parts.length > 3) {
    return { isValid: false, error: 'अमान्य फ़ॉर्मेट (अधिकतम 2 स्लैश / ही हो सकते हैं)' };
  }

  // 1. Single part: YYYY or DD
  if (parts.length === 1) {
    if (f.length === 4) {
      const y = parseInt(f, 10);
      if (isNaN(y) || y < 1900 || y > 2100) {
        return { isValid: false, error: 'अमान्य साल (उदा. 2024 - 2030)' };
      }
      return { isValid: true, hint: `साल ${y} की सभी पर्चियां` };
    }
    if (f.length <= 2) {
      const d = parseInt(f, 10);
      if (isNaN(d) || d < 1 || d > 31) {
        return { isValid: false, error: 'अमान्य दिन (दिन 1 से 31 के बीच होना चाहिए)' };
      }
      return { isValid: true, hint: `तारीख ${d} की सभी पर्चियां` };
    }
    return {
      isValid: false,
      error: 'अमान्य फ़ॉर्मेट (दिन, महीना या 4 अंकों का साल दर्ज करें)',
    };
  }

  // 2. Two parts: MM/YYYY or DD/MM
  if (parts.length === 2) {
    const p0 = parseInt(parts[0], 10);
    const p1 = parseInt(parts[1], 10);

    // If second part is 4 digits or year-like (>=20) with valid month -> MM/YYYY (e.g. 11/2026 or 11/26)
    const isYearSecond = parts[1].length === 4 || (p1 >= 20 && p0 >= 1 && p0 <= 12);
    if (isYearSecond) {
      if (isNaN(p0) || p0 < 1 || p0 > 12) {
        return { isValid: false, error: 'अमान्य महीना (महीना 1 से 12 के बीच होना चाहिए)' };
      }
      const fullYear = parts[1].length === 4 ? p1 : p1 + 2000;
      if (isNaN(fullYear) || fullYear < 1900 || fullYear > 2100) {
        return { isValid: false, error: 'अमान्य साल (उदा. 2024 - 2030)' };
      }
      return { isValid: true, hint: `${HINDI_MONTHS[p0]} ${fullYear} की सभी पर्चियां` };
    } else {
      // DD/MM (e.g. 01/12)
      if (isNaN(p0) || p0 < 1 || p0 > 31) {
        return { isValid: false, error: 'अमान्य दिन (दिन 1 से 31 के बीच होना चाहिए)' };
      }
      if (isNaN(p1) || p1 < 1 || p1 > 12) {
        return { isValid: false, error: 'अमान्य महीना (महीना 1 से 12 के बीच होना चाहिए)' };
      }
      if (p1 === 2 && p0 > 29) {
        return { isValid: false, error: 'फ़रवरी में 29 से अधिक दिन नहीं होते' };
      }
      if ([4, 6, 9, 11].includes(p1) && p0 > 30) {
        return { isValid: false, error: `${HINDI_MONTHS[p1]} में केवल 30 दिन होते हैं` };
      }
      return { isValid: true, hint: `${p0} ${HINDI_MONTHS[p1]} की सभी पर्चियां` };
    }
  }

  // 3. Three parts: DD/MM/YYYY
  if (parts.length === 3) {
    const d = parseInt(parts[0], 10);
    const m = parseInt(parts[1], 10);
    let y = parseInt(parts[2], 10);
    if (y < 100) y += 2000;

    if (isNaN(d) || d < 1 || d > 31) {
      return { isValid: false, error: 'अमान्य दिन (दिन 1 से 31 के बीच होना चाहिए)' };
    }
    if (isNaN(m) || m < 1 || m > 12) {
      return { isValid: false, error: 'अमान्य महीना (महीना 1 से 12 के बीच होना चाहिए)' };
    }
    if (isNaN(y) || y < 1900 || y > 2100) {
      return { isValid: false, error: 'अमान्य साल (उदा. 2025)' };
    }
    const maxDays = new Date(y, m, 0).getDate();
    if (d > maxDays) {
      return { isValid: false, error: `${HINDI_MONTHS[m]} ${y} में केवल ${maxDays} दिन होते हैं` };
    }
    return { isValid: true, hint: `${d} ${HINDI_MONTHS[m]} ${y} की पर्चियां` };
  }

  return { isValid: true, hint: '' };
};

/**
 * Matches a ticket date (DD/MM/YYYY) against the validated filter string.
 * Supports:
 * - "11/2026" or "11/26" -> matches all records in November 2026
 * - "01/12" or "1/12" -> matches all records on 1st December
 * - "15/03/2026" -> matches exact date
 * - "2025" or "2026" -> matches all records in that year
 * - "1" or "12" -> matches all records on that day of month (e.g. 1st or 12th)
 */
export const matchFilterDate = (ticketDate: string, filter: string): boolean => {
  const f = typeof filter === 'string' ? filter.trim() : '';
  if (!f) return true;
  if (!ticketDate || typeof ticketDate !== 'string') return false;

  const tParts = ticketDate.trim().split('/');
  if (tParts.length !== 3) return false;
  const [tDStr, tMStr, tYStr] = tParts;
  if (!/^\d{1,2}$/.test(tDStr) || !/^\d{1,2}$/.test(tMStr) || !/^\d{4}$/.test(tYStr)) {
    return false;
  }
  if (parseDDMMYYYYTimestamp(ticketDate) === null) {
    return false;
  }

  const tD = parseInt(tDStr, 10);
  const tM = parseInt(tMStr, 10);
  const tY = parseInt(tYStr, 10);

  if (/[^\d/]/.test(f)) return false;
  const parts = f.split('/').map(p => p.trim());

  if (parts.length === 3) {
    if (!/^\d{1,2}$/.test(parts[0]) || !/^\d{1,2}$/.test(parts[1]) || !/^\d{2,4}$/.test(parts[2])) {
      return false;
    }
    const d = parseInt(parts[0], 10);
    const m = parseInt(parts[1], 10);
    if (parts[2].length === 4) {
      const y = parseInt(parts[2], 10);
      if (parseDDMMYYYYTimestamp(`${d}/${m}/${y}`) === null) return false;
      return tD === d && tM === m && tY === y;
    }
    if (parts[2].length === 2) {
      const y = 2000 + parseInt(parts[2], 10);
      if (parseDDMMYYYYTimestamp(`${d}/${m}/${y}`) === null) return false;
      return tD === d && tM === m && (tY === y || tYStr.endsWith(parts[2]));
    }
    return false;
  }

  if (parts.length === 2) {
    if (!/^\d{1,2}$/.test(parts[0]) || !/^\d{1,4}$/.test(parts[1])) {
      return false;
    }
    const p0 = parseInt(parts[0], 10);
    const p1 = parseInt(parts[1], 10);
    // If second part is year (4 digits like 2026, or 2 digits >=20 when p0 <= 12) -> MM/YYYY or MM/YY
    if (parts[1].length === 4 || (parts[1].length === 2 && p1 >= 20 && p0 >= 1 && p0 <= 12)) {
      if (p0 < 1 || p0 > 12) return false;
      if (parts[1].length === 4) {
        if (p1 < 1900 || p1 > 2100) return false;
        return tM === p0 && tY === p1;
      }
      const yearToMatch = p1 + 2000;
      return tM === p0 && (tY === yearToMatch || tYStr.endsWith(parts[1]));
    }
    // Else DD/MM (only 1- or 2-digit month)
    if (parts[1].length > 2 || p0 < 1 || p0 > 31 || p1 < 1 || p1 > 12) return false;
    if (p1 === 2 && p0 > 29) return false;
    if ([4, 6, 9, 11].includes(p1) && p0 > 30) return false;
    return tD === p0 && tM === p1;
  }

  if (parts.length === 1) {
    // 4 digits -> full year (e.g. 2025)
    if (f.length === 4) {
      const y = parseInt(f, 10);
      if (isNaN(y) || y < 1900 || y > 2100) return false;
      return tY === y;
    }
    // 1 or 2 digits -> day of month (e.g. 1, 12)
    if (f.length <= 2) {
      const d = parseInt(f, 10);
      if (!isNaN(d) && d >= 1 && d <= 31) {
        return tD === d;
      }
    }
  }

  return false;
};
