import type { UpstreamAdapter, UpstreamSession } from './adapter';
import { CaneError, type EnquiryTable, type GrowerRecord } from './types';

const ORIGIN = 'https://enquiry.caneup.in';
const PAGE = `${ORIGIN}/GrwEnquiry.aspx`;

interface RealState {
  cookies: Record<string, string>;
  hiddenFields: Record<string, string>;
  pageHtml: string;
  captchaVerified: boolean;
  captchaAnswer?: string;
}

function decodeHtml(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/gi, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_match, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([\da-f]+);/gi, (_match, code: string) => String.fromCodePoint(parseInt(code, 16)));
}

function attributes(tag: string): Record<string, string> {
  const result: Record<string, string> = {};
  const pattern = /([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g;
  for (const match of tag.matchAll(pattern)) {
    result[match[1].toLowerCase()] = decodeHtml(match[2] ?? match[3] ?? match[4] ?? '');
  }
  return result;
}

function parseHiddenFields(html: string): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const match of html.matchAll(/<input\b[^>]*>/gi)) {
    const attrs = attributes(match[0]);
    if (attrs.name && (attrs.type ?? '').toLowerCase() === 'hidden') {
      fields[attrs.name] = attrs.value ?? '';
    }
  }
  return fields;
}

function captchaUrl(html: string): string {
  for (const match of html.matchAll(/<img\b[^>]*>/gi)) {
    const attrs = attributes(match[0]);
    if (attrs.id?.toLowerCase() === 'imgcaptcha' && attrs.src) {
      return new URL(attrs.src, PAGE).toString();
    }
  }
  throw new CaneError('UPSTREAM_UNAVAILABLE', 'CaneUP captcha image was not found.', 503);
}

function getCookieHeaders(headers: Headers): string[] {
  const extended = headers as Headers & { getSetCookie?: () => string[] };
  if (typeof extended.getSetCookie === 'function') return extended.getSetCookie();
  const combined = headers.get('set-cookie');
  return combined ? combined.split(/,(?=\s*[^;,]+=)/) : [];
}

function addCookies(state: RealState, headers: Headers): void {
  for (const cookie of getCookieHeaders(headers)) {
    const pair = cookie.split(';', 1)[0];
    const separator = pair.indexOf('=');
    if (separator > 0) state.cookies[pair.slice(0, separator).trim()] = pair.slice(separator + 1).trim();
  }
}

function cookieHeader(state: RealState): string {
  return Object.entries(state.cookies).map(([name, value]) => `${name}=${value}`).join('; ');
}

async function upstreamFetch(
  state: RealState,
  url: string,
  init: RequestInit = {},
): Promise<Response> {
  const headers = new Headers(init.headers);
  if (!headers.has('Accept')) {
    headers.set('Accept', 'text/html,application/xhtml+xml,image/avif,image/webp,*/*;q=0.8');
  }
  headers.set('Referer', PAGE);
  const cookie = cookieHeader(state);
  if (cookie) headers.set('Cookie', cookie);
  const response = await fetch(url, { ...init, headers, redirect: 'follow' });
  addCookies(state, response.headers);
  return response;
}

async function readPage(response: Response): Promise<string> {
  if (!response.ok) {
    throw new CaneError('UPSTREAM_UNAVAILABLE', `CaneUP returned HTTP ${response.status}.`, 503);
  }
  return response.text();
}

async function fetchCaptcha(state: RealState, url: string): Promise<string> {
  const response = await upstreamFetch(state, url, { headers: { Accept: 'image/*,*/*;q=0.8' } });
  if (!response.ok) {
    throw new CaneError('UPSTREAM_UNAVAILABLE', 'Could not load the CaneUP captcha image.', 503);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  const declaredType = response.headers.get('content-type')?.split(';')[0].toLowerCase();
  const contentType = sniffImageType(bytes) ?? (declaredType?.startsWith('image/') ? declaredType : undefined);
  if (!contentType) {
    throw new CaneError('UPSTREAM_UNAVAILABLE', 'CaneUP returned an invalid captcha image.', 503);
  }
  return `data:${contentType};base64,${bytes.toString('base64')}`;
}

function sniffImageType(bytes: Buffer): string | undefined {
  if (bytes.length >= 6 && (bytes.toString('ascii', 0, 6) === 'GIF87a' || bytes.toString('ascii', 0, 6) === 'GIF89a')) {
    return 'image/gif';
  }
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
    return 'image/png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') {
    return 'image/webp';
  }
  if (bytes.length >= 2 && bytes.toString('ascii', 0, 2) === 'BM') return 'image/bmp';
  return undefined;
}

function stateOf(session: UpstreamSession): RealState {
  const state = session.state as RealState;
  if (!state || !state.cookies || !state.hiddenFields) {
    throw new CaneError('SESSION_EXPIRED', 'CaneUP session is unavailable. Start a new session.', 410);
  }
  return state;
}

function extractText(html: string, id: string): string | undefined {
  const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = html.match(new RegExp(`<[^>]+\\bid=["']${escaped}["'][^>]*>([\\s\\S]*?)<\\/span>`, 'i'));
  if (!match) return undefined;
  const value = decodeHtml(match[1].replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
  return value || undefined;
}

function numberValue(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const cleaned = value.replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
  return cleaned ? Number(cleaned[0]) : undefined;
}

function elementContentById(html: string, tagName: string, id: string): string | undefined {
  const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const opening = new RegExp(`<${tagName}\\b[^>]*\\bid=["']${escaped}["'][^>]*>`, 'i').exec(html);
  if (!opening) return undefined;
  const contentStart = opening.index + opening[0].length;
  const tokens = new RegExp(`<\\/?${tagName}\\b[^>]*>`, 'gi');
  tokens.lastIndex = contentStart;
  let depth = 1;
  for (let token = tokens.exec(html); token; token = tokens.exec(html)) {
    if (/^<\//.test(token[0])) depth -= 1;
    else if (!/\/>$/.test(token[0])) depth += 1;
    if (depth === 0) return html.slice(contentStart, token.index);
  }
  return undefined;
}

function elementsByTag(html: string, tagName: string): string[] {
  const elements: string[] = [];
  const starts: number[] = [];
  const tokens = new RegExp(`<\\/?${tagName}\\b[^>]*>`, 'gi');
  for (let token = tokens.exec(html); token; token = tokens.exec(html)) {
    if (/^<\//.test(token[0])) {
      const start = starts.pop();
      if (start !== undefined) elements.push(html.slice(start, tokens.lastIndex));
    } else if (!/\/>$/.test(token[0])) {
      starts.push(token.index);
    }
  }
  return elements;
}

function tableFromPanel(html: string, panelId: string): EnquiryTable | undefined {
  const panel = elementContentById(html, 'div', panelId);
  if (!panel) return undefined;
  const candidates = elementsByTag(panel, 'table').map((table) => {
    const rows = [...table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)]
      .map((row) => [...row[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)]
        .map((cell) => decodeHtml(cell[1].replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim()))
      .filter((row) => row.some(Boolean));
    if (!rows.length) return undefined;
    const columns = rows[0];
    return { columns, rows: rows.slice(1).filter((row) => row.length > 0) } satisfies EnquiryTable;
  }).filter((table): table is EnquiryTable => Boolean(table));
  return candidates.sort((a, b) => (b.rows.length * b.columns.length) - (a.rows.length * a.columns.length))[0];
}

function growerRecord(html: string, ugcInputName: string): GrowerRecord {
  const growerName = extractText(html, 'LblGrowerName');
  const allFieldsEmpty = !growerName && !extractText(html, 'LblVillage');
  if (allFieldsEmpty) {
    const pageText = decodeHtml(html.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ');
    if (/not found|no record|record not found|details not found|data not found|कोई रिकॉर्ड नहीं|रिकॉर्ड नहीं मिला|डाटा उपलब्ध नहीं/i.test(pageText)) {
      throw new CaneError('RECORD_NOT_FOUND', 'No CaneUP record was found for this UGC.', 404);
    }
    const outputIds = [...html.matchAll(/\bid=["']([^"']+)["']/gi)]
      .map((match) => match[1])
      .filter((id) => /grower|village|captcha|error|message|lbl/i.test(id))
      .slice(0, 20);
    const fieldsSummary = outputIds.length ? outputIds.join(',') : 'none';
    console.warn(`[cane-backend] CaneUP lookup had no grower labels; ugcField=${ugcInputName} outputIds=${fieldsSummary}`);
    throw new CaneError(
      'UPSTREAM_UNAVAILABLE',
      `CaneUP returned no grower details (UGC field: ${ugcInputName}; response fields: ${fieldsSummary}). Try a new session.`,
      503,
    );
  }

  const basicQuota = numberValue(extractText(html, 'LblBasicQuota'));
  const additionalBonding = numberValue(extractText(html, 'LblAddlBonding'));
  const totalBonding = numberValue(extractText(html, 'LblTotalBonding'));
  return {
    isMock: false,
    source: 'caneup',
    growerName: growerName ?? '',
    fatherName: extractText(html, 'LblFatherName'),
    villageName: extractText(html, 'LblVillage') ?? '',
    societyName: extractText(html, 'LblSociety') ?? '',
    factoryName: extractText(html, 'LblFact') ?? '',
    centreName: extractText(html, 'LblCentre'),
    modeOfSupply: extractText(html, 'LblSuppMode'),
    cultivableAreaHectares: numberValue(extractText(html, 'LblCulArea')),
    effectiveCaneAreaHectares: numberValue(extractText(html, 'lblEffectiveCaneAreaValue')),
    basicQuotaQuintals: basicQuota,
    additionalBondingQuintals: additionalBonding,
    totalBondingQuintals: totalBonding,
    membershipYear: numberValue(extractText(html, 'LblMemYear')),
    surveyPlots: [],
    supplyTickets: tableFromPanel(html, 'tcMasterInfo_tplSupply'),
    caneWeighings: tableFromPanel(html, 'tcMasterInfo_tplCane'),
    fetchedAt: new Date().toISOString(),
  };
}

function ugcFieldName(html: string): string | undefined {
  for (const match of html.matchAll(/<input\b[^>]*>/gi)) {
    const attrs = attributes(match[0]);
    const identity = `${attrs.name ?? ''} ${attrs.id ?? ''}`;
    if (attrs.type?.toLowerCase() === 'text' && /(?:ugc|unique.*grower|grower.*(?:code|no)|(?:code|no).*grower|txtcode)/i.test(identity)) {
      return attrs.name ?? attrs.id;
    }
  }
  return undefined;
}

function namedTextInput(html: string, expectedName: string): string | undefined {
  for (const match of html.matchAll(/<input\b[^>]*>/gi)) {
    const attrs = attributes(match[0]);
    if (attrs.name?.toLowerCase() === expectedName.toLowerCase() && attrs.type?.toLowerCase() === 'text') {
      return attrs.name;
    }
  }
  return undefined;
}

function submitControl(html: string, fieldName: string): { name: string; value: string } {
  const forms = [...html.matchAll(/<form\b[^>]*>[\s\S]*?<\/form>/gi)].map((match) => match[0]);
  const form = forms.find((candidate) => candidate.includes(`name="${fieldName}"`) || candidate.includes(`name='${fieldName}'`)) ?? html;
  for (const match of form.matchAll(/<input\b[^>]*>/gi)) {
    const attrs = attributes(match[0]);
    if (attrs.type?.toLowerCase() === 'submit' && attrs.name) {
      return { name: attrs.name, value: attrs.value ?? '' };
    }
  }
  return { name: 'BtnLogin', value: 'View' };
}

export class RealUpstreamAdapter implements UpstreamAdapter {
  readonly name = 'real' as const;

  async createSession(): Promise<UpstreamSession> {
    const state: RealState = { cookies: {}, hiddenFields: {}, pageHtml: '', captchaVerified: false };
    try {
      const response = await upstreamFetch(state, PAGE);
      state.pageHtml = await readPage(response);
      state.hiddenFields = parseHiddenFields(state.pageHtml);
      const image = await fetchCaptcha(state, captchaUrl(state.pageHtml));
      return { state, captchaImageDataUri: image };
    } catch (err) {
      if (err instanceof CaneError) throw err;
      throw new CaneError('UPSTREAM_UNAVAILABLE', 'Could not start a CaneUP session.', 503);
    }
  }

  async refreshCaptcha(session: UpstreamSession): Promise<string> {
    const state = stateOf(session);
    const url = new URL(captchaUrl(state.pageHtml));
    url.searchParams.set('New', '1');
    url.searchParams.set('_', String(Date.now()));
    state.captchaVerified = false;
    state.captchaAnswer = undefined;
    const image = await fetchCaptcha(state, url.toString());
    session.captchaImageDataUri = image;
    return image;
  }

  async verifyCaptcha(session: UpstreamSession, captchaAnswer: string): Promise<void> {
    const state = stateOf(session);
    const fields = new URLSearchParams({
      ...state.hiddenFields,
      txtCaptcha: captchaAnswer.trim(),
      BtnLogin: 'View',
    });
    try {
      const response = await upstreamFetch(state, PAGE, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: fields,
      });
      state.pageHtml = await readPage(response);
      state.hiddenFields = parseHiddenFields(state.pageHtml);
      const captchaMessage = extractText(state.pageHtml, 'Lblcaptchainfo') ?? '';
      if (/invalid|wrong|गलत|अमान्य/i.test(captchaMessage) || !ugcFieldName(state.pageHtml)) {
        const image = await fetchCaptcha(state, captchaUrl(state.pageHtml));
        session.captchaImageDataUri = image;
        state.captchaVerified = false;
        throw new CaneError(
          'CAPTCHA_INVALID',
          captchaMessage || 'CaneUP did not accept the captcha. Try the refreshed image.',
          400,
          image,
        );
      }
      state.captchaVerified = true;
      state.captchaAnswer = captchaAnswer.trim();
    } catch (err) {
      if (err instanceof CaneError) throw err;
      throw new CaneError('UPSTREAM_UNAVAILABLE', 'Could not verify the captcha with CaneUP.', 503);
    }
  }

  async lookup(session: UpstreamSession, ugc: string): Promise<GrowerRecord> {
    const state = stateOf(session);
    if (!state.captchaVerified) {
      throw new CaneError('VALIDATION_ERROR', 'Verify the captcha before entering the UGC.', 400);
    }
    const fieldName = ugcFieldName(state.pageHtml);
    if (!fieldName) {
      throw new CaneError('UPSTREAM_UNAVAILABLE', 'CaneUP did not reveal a UGC field after captcha verification.', 503);
    }
    const fields = new URLSearchParams(state.hiddenFields);
    fields.set(fieldName, ugc.trim());
    const captchaField = namedTextInput(state.pageHtml, 'txtCaptcha');
    if (captchaField && state.captchaAnswer) fields.set(captchaField, state.captchaAnswer);
    const submit = submitControl(state.pageHtml, fieldName);
    fields.set(submit.name, submit.value);
    console.info(`[cane-backend] CaneUP lookup form field names=${[...fields.keys()].join(',')}`);
    try {
      const response = await upstreamFetch(state, PAGE, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: fields,
      });
      const html = await readPage(response);
      state.pageHtml = html;
      state.hiddenFields = parseHiddenFields(html);
      state.captchaVerified = false;
      state.captchaAnswer = undefined;
      return growerRecord(html, fieldName);
    } catch (err) {
      if (err instanceof CaneError) throw err;
      throw new CaneError('UPSTREAM_UNAVAILABLE', 'Could not look up this UGC with CaneUP.', 503);
    }
  }
}
