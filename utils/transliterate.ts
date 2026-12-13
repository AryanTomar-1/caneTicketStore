// ─── utils/transliterate.ts ─────────────────────────────────────────────────
// Offline Devanagari <-> Roman (Hinglish) phonetic matching for Smart Kissan.
// Enables Hindi voice input to match English/Hinglish records and vice-versa.

const INDEPENDENT_VOWELS: Record<string, string> = {
  '\u0905': 'a',  // अ
  '\u0906': 'aa', // आ
  '\u0907': 'i',  // इ
  '\u0908': 'ee', // ई
  '\u0909': 'u',  // उ
  '\u090A': 'oo', // ऊ
  '\u090B': 'ri', // ऋ
  '\u090F': 'e',  // ए
  '\u0910': 'ai', // ऐ
  '\u0913': 'o',  // ओ
  '\u0914': 'au', // औ
  '\u0911': 'o',  // ऑ
  '\u090D': 'e',  // ऐ/ऍ
};

const MATRAS: Record<string, string> = {
  '\u093E': 'aa', // ा
  '\u093F': 'i',  // ि
  '\u0940': 'ee', // ी
  '\u0941': 'u',  // ु
  '\u0942': 'oo', // ू
  '\u0943': 'ri', // ृ
  '\u0947': 'e',  // े
  '\u0948': 'ai', // ै
  '\u094B': 'o',  // ो
  '\u094C': 'au', // ौ
  '\u0945': 'e',  // ॅ
  '\u0949': 'o',  // ॉ
};

const NUKTA_CONSONANTS: Record<string, string> = {
  '\u0915': 'q',  // क़
  '\u0916': 'kh', // ख़
  '\u0917': 'gh', // ग़
  '\u091C': 'z',  // ज़
  '\u0921': 'd',  // ड़
  '\u0922': 'dh', // ढ़
  '\u092B': 'f',  // फ़
};

const CONSONANTS: Record<string, string> = {
  '\u0915': 'k',   // क
  '\u0916': 'kh',  // ख
  '\u0917': 'g',   // ग
  '\u0918': 'gh',  // घ
  '\u0919': 'ng',  // ङ
  '\u091A': 'ch',  // च
  '\u091B': 'chh', // छ
  '\u091C': 'j',   // ज
  '\u091D': 'jh',  // झ
  '\u091E': 'ny',  // ञ
  '\u091F': 't',   // ट
  '\u0920': 'th',  // ठ
  '\u0921': 'd',   // ड
  '\u0922': 'dh',  // ढ
  '\u0923': 'n',   // ण
  '\u0924': 't',   // त
  '\u0925': 'th',  // थ
  '\u0926': 'd',   // द
  '\u0927': 'dh',  // ध
  '\u0928': 'n',   // न
  '\u092A': 'p',   // प
  '\u092B': 'ph',  // फ
  '\u092C': 'b',   // ब
  '\u092D': 'bh',  // भ
  '\u092E': 'm',   // म
  '\u092F': 'y',   // य
  '\u0930': 'r',   // र
  '\u0932': 'l',   // ल
  '\u0935': 'v',   // व
  '\u0936': 'sh',  // श
  '\u0937': 'sh',  // ष
  '\u0938': 's',   // स
  '\u0939': 'h',   // ह
  '\u0958': 'q',   // क़ precomposed
  '\u0959': 'kh',  // ख़ precomposed
  '\u095A': 'gh',  // ग़ precomposed
  '\u095B': 'z',   // ज़ precomposed
  '\u095C': 'd',   // ड़ precomposed
  '\u095D': 'dh',  // ढ़ precomposed
  '\u095E': 'f',   // फ़ precomposed
  '\u095F': 'y',   // य़ precomposed
};

const HALANT = '\u094D';
const NUKTA = '\u093C';
const ANUSVARA = '\u0902';
const CHANDRABINDU = '\u0901';
const VISARGA = '\u0903';

const isWordChar = (ch: string | undefined): boolean => {
  if (!ch) return false;
  return Boolean(
    CONSONANTS[ch] ||
      INDEPENDENT_VOWELS[ch] ||
      MATRAS[ch] ||
      ch === HALANT ||
      ch === NUKTA ||
      ch === ANUSVARA ||
      ch === CHANDRABINDU ||
      ch === VISARGA
  );
};

/**
 * Converts Devanagari text (and Devanagari numerals) into approximate Roman/Hinglish text.
 * Non-Devanagari characters are passed through untouched.
 */
export const devanagariToRoman = (input: string): string => {
  if (!input) return '';
  let out = '';
  const chars = Array.from(input);

  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const code = ch.charCodeAt(0);

    // Devanagari digits ०-९ (\u0966-\u096F)
    if (code >= 0x0966 && code <= 0x096f) {
      out += String(code - 0x0966);
      continue;
    }

    if (INDEPENDENT_VOWELS[ch]) {
      out += INDEPENDENT_VOWELS[ch];
      continue;
    }

    if (CONSONANTS[ch]) {
      // Handle ज्ञ (ज + ् + ञ) -> 'gy' (e.g. ज्ञान -> gyan)
      if (ch === '\u091C' && chars[i + 1] === HALANT && chars[i + 2] === '\u091E') {
        i += 2;
        const after = chars[i + 1];
        if (after && MATRAS[after]) {
          out += 'gy' + MATRAS[after];
          i++;
        } else if (after === ANUSVARA || after === CHANDRABINDU) {
          out += 'gyan';
          i++;
        } else if (isWordChar(after)) {
          out += 'gya';
        } else {
          out += 'gy';
        }
        continue;
      }

      let roman = CONSONANTS[ch];
      if (chars[i + 1] === NUKTA) {
        roman = NUKTA_CONSONANTS[ch] || roman;
        i++;
      }

      const next = chars[i + 1];
      if (next === HALANT) {
        out += roman;
        i++;
      } else if (next && MATRAS[next]) {
        out += roman + MATRAS[next];
        i++;
      } else if (next === ANUSVARA || next === CHANDRABINDU) {
        out += roman + 'an';
        i++;
      } else if (next === VISARGA) {
        out += roman + 'ah';
        i++;
      } else if (isWordChar(next)) {
        // Inherent 'a' before another Devanagari letter in the same word
        out += roman + 'a';
      } else {
        // Schwa deletion at word end
        out += roman;
      }
      continue;
    }

    if (MATRAS[ch]) {
      out += MATRAS[ch];
      continue;
    }
    if (ch === ANUSVARA || ch === CHANDRABINDU) {
      out += 'n';
      continue;
    }
    if (ch === VISARGA) {
      out += 'h';
      continue;
    }
    if (ch === HALANT || ch === NUKTA) {
      continue;
    }

    out += ch;
  }

  return out;
};

/**
 * Normalizes both Devanagari and Roman/English strings into a canonical phonetic form
 * so "रमेश" and "Ramesh", "सीता" and "Seeta", "फूल" and "Phool" match identically.
 */
export const normalizePhonetic = (input: string): string => {
  if (!input) return '';
  let roman = devanagariToRoman(input).toLowerCase();
  roman = roman
    .replace(/x/g, 'ksh')
    .replace(/ph/g, 'f')
    .replace(/w/g, 'v')
    .replace(/ou/g, 'au')
    .replace(/aa/g, 'a')
    .replace(/ee/g, 'i')
    .replace(/ii/g, 'i')
    .replace(/oo/g, 'u')
    .replace(/uu/g, 'u')
    .replace(/([a-z])\1+/g, '$1')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return roman;
};

/**
 * Returns true if `target` matches `query` either via direct case-insensitive substring
 * OR via cross-script Devanagari <-> Roman phonetic matching.
 */
export const matchesSearchQuery = (
  target: string | undefined | null,
  query: string
): boolean => {
  if (!target) return false;
  const cleanQuery = (query || '').trim();
  if (!cleanQuery) return true;

  const targetLower = target.toLowerCase();
  const queryLower = cleanQuery.toLowerCase();
  if (targetLower.includes(queryLower)) {
    return true;
  }

  const phoneticQuery = normalizePhonetic(cleanQuery);
  if (!phoneticQuery) return false;
  const phoneticTarget = normalizePhonetic(target);
  if (!phoneticTarget) return false;

  if (phoneticTarget.includes(phoneticQuery)) {
    return true;
  }

  const compactTarget = phoneticTarget.replace(/\s+/g, '');
  const compactQuery = phoneticQuery.replace(/\s+/g, '');
  if (compactQuery.length >= 2 && compactTarget.includes(compactQuery)) {
    return true;
  }

  // Handle Hindi medial schwa deletion in compound names (e.g. फूलचंद -> fulachand vs Phoolchand -> fulchand)
  const stripMedialSchwa = (s: string) =>
    s.replace(/([bcdfghjklmnpqrstvwxyz])a(?=[bcdfghjklmnpqrstvwxyz])/g, '$1');
  const schwaTarget = stripMedialSchwa(compactTarget);
  const schwaQuery = stripMedialSchwa(compactQuery);
  return schwaQuery.length >= 3 && schwaTarget.includes(schwaQuery);
};
