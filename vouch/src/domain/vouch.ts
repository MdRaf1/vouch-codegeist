import { normalizeDocNumber, parseAmount, parseDate } from './parse';
import type { ProposedFields } from './proposals';
import type { DateOrder, SampleLine, Settings } from './types';

export interface DocEvidence {
  pages: number[];
  lineId: string | null;
  amount:
    | { status: 'confirmed' | 'mismatch' | 'unread'; foundMinor: number | null }
    | { status: 'foreign_currency'; foundMinor: number | null; currency: string };
  date: { status: 'confirmed' | 'mismatch' | 'unread'; foundIso: string | null };
  otherDocNumbers: string[];
  readable: boolean;
}

const CONTINUATION_PAGE_RE =
  /(?<!continued\s+on\s+)(?<!see\s+)\bpage\s+(\d+)\s+of\s+(\d+)\b/i;

const PAGE_OF_RE = /\bpage\s+\d+\s+of\s+\d+\b/gi;

const DOCUMENT_HEADER_RE =
  /\b(?:tax\s+invoice|commercial\s+invoice|invoice|credit\s+note|debit\s+note|delivery\s+note|packing\s+slip|purchase\s+order|billing\s+statement|statement|receipt)\b/i;

const CONTIGUOUS_DOC_TOKEN_RE =
  /(?<![A-Za-z0-9])([A-Za-z0-9]+(?:[-/.][A-Za-z0-9]+)*)(?![A-Za-z0-9])/g;

const SPACED_DOC_TOKEN_RE =
  /(?<![A-Za-z0-9])([A-Za-z]{1,6} \d[A-Za-z0-9]*(?:[-/.][A-Za-z0-9]+)*)(?![A-Za-z0-9])/g;

const LABELED_DOC_NUMBER_RE =
  /\b(?:tax\s+invoice\s*\/\s*bill|credit\s+note|debit\s+note|invoice|inv|bill|cn|dn|document|voucher|receipt|ref)\s*(?:no\.?|number|#)\s*[:|#]?\s*([A-Z]{1,6}\s+\d[A-Z0-9\-/.]*|[A-Z0-9][A-Z0-9\-/.]*\d[A-Z0-9\-/.]*)(?![A-Za-z0-9])/gi;

export const DATE_TOKEN_RE =
  /(?<![A-Za-z0-9-])(?:\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[/\-.]\d{1,2}[/\-.](?:\d{4}|\d{2})|\d{1,2}(?:st|nd|rd|th)?[\s-]+(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t|tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?,?[\s-]+(?:\d{4}|['’]?\d{2})|(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t|tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?[\s-]+\d{1,2}(?:st|nd|rd|th)?,?\s+(?:\d{4}|['’]?\d{2}))(?![A-Za-z0-9-])/gi;

const PRIMARY_LABELED_DATE_RE =
  /\b(?:(?:invoice|bill|credit\s+note|document|issue|tax\s+point)\s+date|date\s+of\s+issue|dated|departure|arrival|check[\s-]?out)\s*[:|]?\s*([^\n|]*)/gi;

const GENERIC_LABELED_DATE_RE =
  /(?<!\b(?:due|delivery|po|p\.o\.|purchase\s+order|order)\s+)\bdate\s*[:|]?\s*([^\n|]*)/gi;

const EXCLUDED_DATE_LABEL_RE =
  /\b(?:due|delivery|po|p\.o\.|purchase\s+order|order)\s+date\b/i;

const SUBTOTAL_LINE_RE = /\b(?:sub[\s-]*total|net\s+amount)\b/i;

const TAX_ONLY_LINE_RE =
  /^(?:(?:total\s+)?(?:vat|gst|sales\s+tax|tax)|(?:vat|gst|sales\s+tax|tax)\s+total)\b/i;

const STRONG_TOTAL_RE =
  /\b(?:grand\s+total|invoice\s+total|bill\s+total|credit\s+total|credit\s+amount|debit\s+amount|net\s+value|total\s+amount\s+due|amount\s+due|total\s+due|balance\s+due|amount\s+payable|total\s+payable|net\s+payable|amount\s+debited|amount\s+credited)\b/i;

const PLAIN_TOTAL_RE =
  /(?:(?<!\b(?:vat|gst|sales\s+tax|tax)\s+)\btotal(?:\s+amount)?\b(?!\s*(?:qty|quantity|units|items|weight|pages|vat|gst|sales\s+tax|tax)\b)|(?<!\b(?:opening|beginning)\s+)\bbalance\b(?!\s+(?:b\/f|brought\s+forward)\b))/i;

const CREDIT_DOC_RE = /\bcredit\s+(?:note|memo|amount)\b/i;
const TRAILING_CR_RE = /\bcr\.?$/i;

const TRAILING_LABEL_ONLY_RE =
  /^[\s:\-|]*(?:\(?\s*(?:[A-Z]{1,3}\$|[Tt][Aa][Kk][Aa]|[Tt][Kk]\.?|[Rr][Ss]\.?|[Bb][Dd][Tt]|[Uu][Ss][Dd]|[Ee][Uu][Rr]|[Gg][Bb][Pp]|[Ss][Gg][Dd]|[Ii][Nn][Rr]|[Cc][Nn][Yy]|[Rr][Mm][Bb]|[$€£¥₹৳]|[A-Z]{3})\s*\)?[\s:\-|]*)?$/;

const CURRENCY_PREFIX =
  '(?:\\(\\s*(?:[A-Z]{1,3}\\$|[Tt][Aa][Kk][Aa]|[Tt][Kk]\\.?|[Rr][Ss]\\.?|[Bb][Dd][Tt]|[Uu][Ss][Dd]|[Ee][Uu][Rr]|[Gg][Bb][Pp]|[Ss][Gg][Dd]|[Ii][Nn][Rr]|[Cc][Nn][Yy]|[Rr][Mm][Bb]|[$€£¥₹৳]|[A-Z]{3})\\s*\\)|\\b[A-Z]{1,3}\\$|\\b[Tt][Aa][Kk][Aa]|\\b[Tt][Kk]\\.?|\\b[Rr][Ss]\\.?|\\b(?:[Bb][Dd][Tt]|[Uu][Ss][Dd]|[Ee][Uu][Rr]|[Gg][Bb][Pp]|[Ss][Gg][Dd]|[Ii][Nn][Rr]|[Cc][Nn][Yy]|[Rr][Mm][Bb])|[$€£¥₹৳])';

const CURRENCY_SUFFIX =
  '(?:[ \\t]*(?:\\(\\s*(?:[A-Z]{1,3}\\$|[Tt][Aa][Kk][Aa]|[Tt][Kk]\\.?|[Rr][Ss]\\.?|[Bb][Dd][Tt]|[Uu][Ss][Dd]|[Ee][Uu][Rr]|[Gg][Bb][Pp]|[Ss][Gg][Dd]|[Ii][Nn][Rr]|[Cc][Nn][Yy]|[Rr][Mm][Bb]|[$€£¥₹৳])\\s*\\)|[A-Z]{1,3}\\$|[Tt][Aa][Kk][Aa]|[Tt][Kk]\\.?|[Rr][Ss]\\.?|[Bb][Dd][Tt]|[Uu][Ss][Dd]|[Ee][Uu][Rr]|[Gg][Bb][Pp]|[Ss][Gg][Dd]|[Ii][Nn][Rr]|[Cc][Nn][Yy]|[Rr][Mm][Bb]|[$€£¥₹৳]))?';

const DR_CR_SUFFIX = '(?:\\s*(?:[Dd][Rr]|[Cc][Rr])\\.?(?![A-Za-z0-9]))?';

const AMOUNT_TOKEN_RE = new RegExp(
  `(?:${CURRENCY_PREFIX}\\s*)?(?:\\(\\s*(?:${CURRENCY_PREFIX}\\s*)?(?:\\d{1,3}(?:,\\d{2,3})+|\\d+)(?:\\.\\d+)?\\s*\\)|(?:[-+]\\s*)?(?:${CURRENCY_PREFIX}\\s*)?(?:\\d{1,3}(?:,\\d{2,3})+|\\d+)(?:\\.\\d+)?)${CURRENCY_SUFFIX}${DR_CR_SUFFIX}`,
  'g'
);

const QUANTITY_UNIT_AFTER_RE =
  /^\s*(?:nos\.?|no\.|pcs\.?|pieces?|units?|qty|kg|g|ltrs?|litres?|liters?|hrs?|hours?|days?|boxes?|cartons?|sets?|pairs?|packs?|%)(?![A-Za-z])/i;

const QUANTITY_TOKEN_RE =
  /(?<![A-Za-z0-9])\d+(?:,\d+)*(?:\.\d+)?\s*(?:nos\.?|no\.|pcs\.?|pieces?|units?|qty|kg|g|ltrs?|litres?|liters?|hrs?|hours?|days?|boxes?|cartons?|sets?|pairs?|packs?|%)(?![A-Za-z])/gi;

const ORDINAL_RE = /^\d+(?:st|nd|rd|th)$/i;

const GLUED_CURRENCY_AMOUNT_RE = /^(?:bdt|tk\.?|taka|usd|eur|gbp|sgd|inr|rs\.?|cny|rmb)\d/i;
const GLUED_DR_CR_RE = /^\d+(?:\.\d+)?(?:dr|cr)\.?$/i;

const NON_DOC_PREFIXES = new Set([
  'bdt',
  'tk',
  'usd',
  'eur',
  'gbp',
  'inr',
  'taka',
  'sgd',
  'cny',
  'rmb',
  'rs',
  'page',
  'jan',
  'feb',
  'mar',
  'apr',
  'may',
  'jun',
  'jul',
  'aug',
  'sep',
  'sept',
  'oct',
  'nov',
  'dec',
  'qty',
  'vat',
  'tax',
  'gst',
  'tel',
  'phone',
  'fax',
  'mob',
  'cell',
]);

const MONEY_SIGNIFIER_RE =
  /(?:[.,]|[Bb][Dd][Tt]|[Tt][Aa][Kk][Aa]|[Tt][Kk]\.?|[Rr][Ss]\.?|[Uu][Ss][Dd]|[Ee][Uu][Rr]|[Gg][Bb][Pp]|[Ss][Gg][Dd]|[Ii][Nn][Rr]|[Cc][Nn][Yy]|[Rr][Mm][Bb]|[$€£¥₹৳]|\b(?:dr|cr)\.?$)/i;

const DOLLAR_CURRENCIES = new Set(['USD', 'SGD', 'AUD', 'CAD', 'HKD', 'NZD']);

const CURRENCY_MARKER_RE =
  /(?:US\$|S\$|(?:^|[^A-Za-z])(?:USD|EUR|GBP|SGD|INR|CNY|RMB|BDT|Taka)(?=$|[^A-Za-z])|(?:^|[^A-Za-z])(?:Tk|Rs)\.?(?=$|[^A-Za-z])|[€£¥₹৳$])/i;

export function extractCurrencyCode(raw: string, engagementCurrency: string): string | null {
  const m = CURRENCY_MARKER_RE.exec(raw);
  if (!m) return null;
  const tok = m[0].replace(/^[^A-Za-z$€£¥₹৳]+/, '').trim();
  const upper = tok.toUpperCase();
  if (upper === 'USD' || upper === 'US$') return 'USD';
  if (tok === '$') {
    return DOLLAR_CURRENCIES.has(engagementCurrency) ? engagementCurrency : 'USD';
  }
  if (upper === 'EUR' || tok === '€') return 'EUR';
  if (upper === 'GBP' || tok === '£') return 'GBP';
  if (upper === 'SGD' || upper === 'S$') return 'SGD';
  if (upper === 'INR' || tok === '₹' || upper === 'RS' || upper === 'RS.') return 'INR';
  if (upper === 'CNY' || upper === 'RMB' || tok === '¥') return 'CNY';
  if (upper === 'BDT' || upper === 'TK' || upper === 'TK.' || upper === 'TAKA' || tok === '৳') {
    return 'BDT';
  }
  return null;
}

export function referenceYearFromSettings(s: Settings): number {
  for (const candidate of [s.periodEnd, s.periodStart]) {
    const m = /^(\d{4})/.exec(candidate?.trim() ?? '');
    if (m) return Number(m[1]);
  }
  return 2026;
}

function isContinuationPage(text: string): boolean {
  const match = CONTINUATION_PAGE_RE.exec(text);
  if (!match) return false;
  const pageNum = Number(match[1]);
  const totalPages = Number(match[2]);
  return Number.isFinite(pageNum) && Number.isFinite(totalPages) && pageNum > 1 && pageNum <= totalPages;
}

function hasDocumentHeader(text: string): boolean {
  const headerLines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .slice(0, 5);
  return headerLines.some((line) => DOCUMENT_HEADER_RE.test(line));
}

function maskMatches(text: string, re: RegExp): string {
  re.lastIndex = 0;
  return text.replace(re, (m) => ' '.repeat(m.length));
}

function buildFlexibleDocRegex(norm: string): RegExp {
  const pattern = norm.split('').join('[\\s\\-/.]*');
  return new RegExp(`(?<![A-Za-z0-9])${pattern}(?![A-Za-z0-9])`, 'i');
}

function findExpectedLineOnPage(
  text: string,
  lineByNormDoc: Map<string, SampleLine>
): SampleLine | null {
  if (lineByNormDoc.size === 0) return null;

  let bestIndex = Infinity;
  let bestLine: SampleLine | null = null;

  for (const re of [CONTIGUOUS_DOC_TOKEN_RE, SPACED_DOC_TOKEN_RE]) {
    re.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = re.exec(text)) !== null) {
      const token = match[1];
      if (!/\d/.test(token)) continue;
      const norm = normalizeDocNumber(token);
      if (!norm) continue;
      const found = lineByNormDoc.get(norm);
      if (found && match.index < bestIndex) {
        bestIndex = match.index;
        bestLine = found;
      }
    }
  }

  for (const [norm, line] of lineByNormDoc.entries()) {
    if (norm.length < 4) continue;
    const flexRe = buildFlexibleDocRegex(norm);
    const match = flexRe.exec(text);
    if (match && match.index < bestIndex) {
      bestIndex = match.index;
      bestLine = line;
    }
  }

  return bestLine;
}

function extractOtherDocNumbers(text: string): string[] {
  let masked = maskMatches(text, PAGE_OF_RE);
  masked = maskMatches(masked, DATE_TOKEN_RE);
  masked = maskMatches(masked, QUANTITY_TOKEN_RE);

  const seen = new Set<string>();
  const results: string[] = [];

  const addToken = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    if (ORDINAL_RE.test(trimmed)) return;
    const norm = normalizeDocNumber(trimmed);
    if (!norm || seen.has(norm)) return;
    seen.add(norm);
    results.push(trimmed);
  };

  // 1. Explicitly labelled doc numbers (may be purely numeric)
  LABELED_DOC_NUMBER_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = LABELED_DOC_NUMBER_RE.exec(masked)) !== null) {
    if (m[1]) addToken(m[1]);
  }

  // 2. Contiguous alphanumeric tokens containing both letters and digits
  CONTIGUOUS_DOC_TOKEN_RE.lastIndex = 0;
  while ((m = CONTIGUOUS_DOC_TOKEN_RE.exec(masked)) !== null) {
    const token = m[1];
    if (/[A-Za-z]/.test(token) && /\d/.test(token) && !GLUED_CURRENCY_AMOUNT_RE.test(token)) {
      addToken(token);
    }
  }

  // 3. Spaced prefix + digits (excluding currency, months, page, qty, etc.)
  SPACED_DOC_TOKEN_RE.lastIndex = 0;
  while ((m = SPACED_DOC_TOKEN_RE.exec(masked)) !== null) {
    const token = m[1];
    const prefix = token.split(' ')[0].toLowerCase();
    if (!NON_DOC_PREFIXES.has(prefix)) {
      addToken(token);
    }
  }

  return results;
}

function maskNonMoneyTokens(text: string): string {
  let masked = maskMatches(text, PAGE_OF_RE);
  masked = maskMatches(masked, DATE_TOKEN_RE);
  // Mask alphanumeric doc-number tokens (must contain both letters and digits)
  CONTIGUOUS_DOC_TOKEN_RE.lastIndex = 0;
  masked = masked.replace(CONTIGUOUS_DOC_TOKEN_RE, (full) => {
    if (/[A-Za-z]/.test(full) && /\d/.test(full) && !GLUED_CURRENCY_AMOUNT_RE.test(full) && !GLUED_DR_CR_RE.test(full)) {
      return ' '.repeat(full.length);
    }
    return full;
  });
  return masked;
}

export interface ScannedMoneyToken {
  minor: number;
  raw: string;
  looksLikeMoney: boolean;
}

export function scanMoneyTokens(text: string): ScannedMoneyToken[] {
  const masked = maskNonMoneyTokens(text);
  const tokens: ScannedMoneyToken[] = [];
  AMOUNT_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = AMOUNT_TOKEN_RE.exec(masked)) !== null) {
    const raw = match[0];
    const startIdx = match.index;
    const endIdx = startIdx + raw.length;

    if (startIdx > 0 && /[A-Za-z0-9]/.test(masked[startIdx - 1])) continue;
    if (endIdx < masked.length && /[A-Za-z0-9]/.test(masked[endIdx])) continue;
    if (QUANTITY_UNIT_AFTER_RE.test(masked.slice(endIdx))) continue;

    const minor = parseAmount(raw);
    if (minor === null) continue;

    tokens.push({
      minor,
      raw,
      looksLikeMoney: MONEY_SIGNIFIER_RE.test(raw),
    });
  }

  return tokens;
}

const PROSE_AMOUNT_RE =
  /\b(?:the\s+sum\s+of|received\b[^\n]{0,120}?)\s+(?:taka|tk\.?|bdt)\s*[:\-]?\s*((?:\d{1,3}(?:,\d{2,3})+|\d+)(?:\.\d+)?)/i;

interface LabeledTotalMatch {
  minor: number;
  currency: string | null;
}

function extractLabeledTotalWithCurrency(
  text: string,
  engagementCurrency: string
): LabeledTotalMatch | null {
  const nonEmptyLines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  let strongAmount: LabeledTotalMatch | null = null;
  let plainAmount: LabeledTotalMatch | null = null;
  let proseAmount: LabeledTotalMatch | null = null;

  for (let i = 0; i < nonEmptyLines.length; i += 1) {
    const line = nonEmptyLines[i];
    if (SUBTOTAL_LINE_RE.test(line) || TAX_ONLY_LINE_RE.test(line)) continue;

    const tryMatch = (re: RegExp): LabeledTotalMatch | null => {
      const m = re.exec(line);
      if (!m) return null;
      const tail = line.slice(m.index + m[0].length);
      const sameLineTokens = scanMoneyTokens(tail);
      if (sameLineTokens.length > 0) {
        const lastTok = sameLineTokens[sameLineTokens.length - 1];
        const curr =
          extractCurrencyCode(lastTok.raw, engagementCurrency) ??
          extractCurrencyCode(tail, engagementCurrency);
        return { minor: lastTok.minor, currency: curr };
      }
      if (line.slice(0, m.index).trim() === '' && TRAILING_LABEL_ONLY_RE.test(tail)) {
        const labelCurr = extractCurrencyCode(tail, engagementCurrency);
        for (let offset = 1; offset <= 2 && i + offset < nonEmptyLines.length; offset += 1) {
          const nextLine = nonEmptyLines[i + offset];
          const nextTokens = scanMoneyTokens(nextLine);
          if (nextTokens.length > 0) {
            const firstTok = nextTokens[0];
            const curr = extractCurrencyCode(firstTok.raw, engagementCurrency) ?? labelCurr;
            return { minor: firstTok.minor, currency: curr };
          }
        }
      }
      return null;
    };

    const strong = tryMatch(STRONG_TOTAL_RE);
    if (strong !== null) {
      strongAmount = strong;
      continue;
    }

    const plain = tryMatch(PLAIN_TOTAL_RE);
    if (plain !== null) {
      plainAmount = plain;
      continue;
    }

    const proseMatch = PROSE_AMOUNT_RE.exec(line);
    if (proseMatch?.[1]) {
      const amount = parseAmount(proseMatch[1]);
      if (amount !== null) {
        proseAmount = { minor: amount, currency: 'BDT' };
      }
    }
  }

  if (strongAmount === null && plainAmount === null && proseAmount === null) {
    const collapsed = text.replace(/\r?\n/g, " ");
    const proseMatch = PROSE_AMOUNT_RE.exec(collapsed);
    if (proseMatch?.[1]) {
      const amount = parseAmount(proseMatch[1]);
      if (amount !== null) {
        proseAmount = { minor: amount, currency: 'BDT' };
      }
    }
  }

  return strongAmount ?? plainAmount ?? proseAmount;
}

export function extractLabeledTotal(text: string): number | null {
  return extractLabeledTotalWithCurrency(text, 'USD')?.minor ?? null;
}

function verifyAmount(
  text: string,
  line: SampleLine,
  toleranceMinor: number,
  engagementCurrency: string
): DocEvidence['amount'] {
  const engCurr = (engagementCurrency || 'USD').trim().toUpperCase();
  const isCreditDoc = CREDIT_DOC_RE.test(text);
  const allTokens = scanMoneyTokens(text);

  const tokensWithCurrency = allTokens.map((tok) => ({
    tok,
    currency: extractCurrencyCode(tok.raw, engCurr),
  }));

  const matchesLine = (minor: number, raw?: string): number | null => {
    if (Math.abs(minor - line.amountMinor) <= toleranceMinor) {
      return minor;
    }
    if (
      line.amountMinor < 0 &&
      (isCreditDoc || (raw !== undefined && TRAILING_CR_RE.test(raw))) &&
      Math.abs(Math.abs(minor) - Math.abs(line.amountMinor)) <= toleranceMinor
    ) {
      return -Math.abs(minor);
    }
    return null;
  };

  // 1. If an engagement-currency-marked token matches the ledger amount, confirm immediately
  //    (e.g. dual-currency invoice showing both USD and converted BDT matching ledger).
  for (const { tok, currency } of tokensWithCurrency) {
    if (currency === engCurr) {
      const matched = matchesLine(tok.minor, tok.raw);
      if (matched !== null) {
        return { status: 'confirmed', foundMinor: matched };
      }
    }
  }

  // 2. Check foreign currency BEFORE confirming unmarked amounts or mismatching.
  const labeled = extractLabeledTotalWithCurrency(text, engCurr);
  if (labeled && labeled.currency !== null && labeled.currency !== engCurr) {
    return {
      status: 'foreign_currency',
      foundMinor: labeled.minor,
      currency: labeled.currency,
    };
  }

  const currencyMarkedTokens = tokensWithCurrency.filter((t) => t.currency !== null);
  const engagementMarkedTokens = currencyMarkedTokens.filter((t) => t.currency === engCurr);
  const foreignMarkedTokens = currencyMarkedTokens.filter((t) => t.currency !== engCurr);

  if (foreignMarkedTokens.length > 0 && engagementMarkedTokens.length === 0) {
    const primaryForeign = foreignMarkedTokens[foreignMarkedTokens.length - 1];
    return {
      status: 'foreign_currency',
      foundMinor: labeled?.minor ?? primaryForeign.tok.minor,
      currency: primaryForeign.currency!,
    };
  }

  // 3. Normal amount verification (engagement currency or unmarked).
  for (const tok of allTokens) {
    const matched = matchesLine(tok.minor, tok.raw);
    if (matched !== null) {
      return { status: 'confirmed', foundMinor: matched };
    }
  }

  if (labeled !== null) {
    const matched = matchesLine(labeled.minor);
    if (matched !== null) {
      return { status: 'confirmed', foundMinor: matched };
    }
    return { status: 'mismatch', foundMinor: labeled.minor };
  }

  // 4. Fix 4b: No labelled total, but exactly one currency-marked amount in the document.
  if (currencyMarkedTokens.length === 1) {
    const single = currencyMarkedTokens[0].tok;
    const matched = matchesLine(single.minor, single.raw);
    if (matched !== null) {
      return { status: 'confirmed', foundMinor: matched };
    }
    return { status: 'mismatch', foundMinor: single.minor };
  }

  return { status: 'unread', foundMinor: null };
}

function findFirstValidDate(
  segment: string,
  order: DateOrder,
  refYear: number
): { iso: string; ambiguous: boolean } | null {
  DATE_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = DATE_TOKEN_RE.exec(segment)) !== null) {
    const parsed = parseDate(match[0], order, refYear);
    if (parsed) return parsed;
  }
  return null;
}

function findLabeledInvoiceDate(
  text: string,
  order: DateOrder,
  refYear: number
): { iso: string; ambiguous: boolean } | null {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  for (const labelRe of [PRIMARY_LABELED_DATE_RE, GENERIC_LABELED_DATE_RE]) {
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      labelRe.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = labelRe.exec(line)) !== null) {
        const tail = match[1]?.trim() ?? '';
        if (tail.length > 0) {
          const parsed = findFirstValidDate(tail, order, refYear);
          if (parsed) return parsed;
        } else if (i + 1 < lines.length && !EXCLUDED_DATE_LABEL_RE.test(lines[i + 1])) {
          const parsed = findFirstValidDate(lines[i + 1], order, refYear);
          if (parsed) return parsed;
        }
      }
    }
  }

  return null;
}

function verifyDate(
  text: string,
  line: SampleLine,
  order: DateOrder,
  refYear: number
): DocEvidence['date'] {
  // 1. Confirmed if ledger date appears anywhere on the doc's pages
  DATE_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = DATE_TOKEN_RE.exec(text)) !== null) {
    const parsed = parseDate(match[0], order, refYear);
    if (parsed && parsed.iso === line.date) {
      return { status: 'confirmed', foundIso: parsed.iso };
    }
  }

  // 2. Mismatch ONLY if a labelled invoice date was parsed unambiguously and differs
  const labeled = findLabeledInvoiceDate(text, order, refYear);
  if (labeled && !labeled.ambiguous && labeled.iso !== line.date) {
    return { status: 'mismatch', foundIso: labeled.iso };
  }

  // 3. Otherwise unread (does not cause review on its own)
  return { status: 'unread', foundIso: null };
}

interface PageGroup {
  pages: number[];
  texts: string[];
  line: SampleLine | null;
  isScannedOrEmpty: boolean;
}

export function vouchDocs(
  pages: string[],
  scannedPages: number[],
  lines: SampleLine[],
  s: Settings
): DocEvidence[] {
  const scannedSet = new Set(scannedPages);
  const refYear = referenceYearFromSettings(s);

  const lineByNormDoc = new Map<string, SampleLine>();
  for (const line of lines) {
    const norm = normalizeDocNumber(line.docNumber);
    if (norm && !lineByNormDoc.has(norm)) {
      lineByNormDoc.set(norm, line);
    }
  }

  const groups: PageGroup[] = [];

  for (let i = 0; i < pages.length; i += 1) {
    const pageNum = i + 1;
    const text = pages[i] ?? '';

    if (scannedSet.has(pageNum) || text.trim().length === 0) {
      groups.push({
        pages: [pageNum],
        texts: [text],
        line: null,
        isScannedOrEmpty: true,
      });
      continue;
    }

    const matchedLine = findExpectedLineOnPage(text, lineByNormDoc);
    const prev = groups.length > 0 ? groups[groups.length - 1] : null;

    if (matchedLine !== null) {
      if (
        prev &&
        !prev.isScannedOrEmpty &&
        prev.line !== null &&
        prev.line.id === matchedLine.id
      ) {
        prev.pages.push(pageNum);
        prev.texts.push(text);
      } else {
        groups.push({
          pages: [pageNum],
          texts: [text],
          line: matchedLine,
          isScannedOrEmpty: false,
        });
      }
      continue;
    }

    // No expected doc number on this page
    if (prev && !prev.isScannedOrEmpty && (isContinuationPage(text) || !hasDocumentHeader(text))) {
      prev.pages.push(pageNum);
      prev.texts.push(text);
    } else {
      groups.push({
        pages: [pageNum],
        texts: [text],
        line: null,
        isScannedOrEmpty: false,
      });
    }
  }

  return groups.map((group): DocEvidence => {
    if (group.isScannedOrEmpty) {
      return {
        pages: group.pages,
        lineId: null,
        amount: { status: 'unread', foundMinor: null },
        date: { status: 'unread', foundIso: null },
        otherDocNumbers: [],
        readable: false,
      };
    }

    const combined = group.texts.join('\n');

    if (group.line !== null) {
      return {
        pages: group.pages,
        lineId: group.line.id,
        amount: verifyAmount(combined, group.line, s.amountToleranceMinor, s.currency),
        date: verifyDate(combined, group.line, s.dateOrder, refYear),
        otherDocNumbers: [],
        readable: true,
      };
    }

    const otherDocNumbers = extractOtherDocNumbers(combined);
    const hasMoneyTokens = scanMoneyTokens(combined).some((t) => t.looksLikeMoney);
    const readable = otherDocNumbers.length > 0 || hasMoneyTokens;

    return {
      pages: group.pages,
      lineId: null,
      amount: { status: 'unread', foundMinor: null },
      date: { status: 'unread', foundIso: null },
      otherDocNumbers,
      readable,
    };
  });
}

export function vouchConfirmedDoc(
  fields: ProposedFields,
  pageCount: number,
  lines: SampleLine[],
  s: Settings
): DocEvidence {
  const safeCount = Number.isFinite(pageCount) && pageCount > 0 ? Math.floor(pageCount) : 1;
  const pages = Array.from({ length: safeCount }, (_, i) => i + 1);

  let matchedLine: SampleLine | null = null;

  if (fields.line) {
    const targetId = fields.line.trim().toLowerCase();
    matchedLine = lines.find((l) => l.id.trim().toLowerCase() === targetId) ?? null;
  }

  if (!matchedLine && fields.docNumber) {
    const norm = normalizeDocNumber(fields.docNumber);
    if (norm) {
      matchedLine = lines.find((l) => normalizeDocNumber(l.docNumber) === norm) ?? null;
    }
  }

  if (!matchedLine && fields.amount !== undefined && fields.date !== undefined) {
    matchedLine =
      lines.find(
        (l) =>
          Math.abs(fields.amount! - l.amountMinor) <= s.amountToleranceMinor &&
          fields.date === l.date
      ) ?? null;
  }

  if (!matchedLine && fields.amount !== undefined) {
    const amountMatches = lines.filter(
      (l) => Math.abs(fields.amount! - l.amountMinor) <= s.amountToleranceMinor
    );
    if (amountMatches.length === 1) {
      matchedLine = amountMatches[0];
    }
  }

  if (!matchedLine && fields.date !== undefined) {
    const dateMatches = lines.filter((l) => fields.date === l.date);
    if (dateMatches.length === 1) {
      matchedLine = dateMatches[0];
    }
  }

  if (!matchedLine) {
    return {
      pages,
      lineId: null,
      amount: { status: 'unread', foundMinor: fields.amount ?? null },
      date: { status: 'unread', foundIso: fields.date ?? null },
      otherDocNumbers: fields.docNumber ? [fields.docNumber] : [],
      readable: true,
    };
  }

  const amount: DocEvidence['amount'] =
    fields.amount !== undefined
      ? Math.abs(fields.amount - matchedLine.amountMinor) <= s.amountToleranceMinor
        ? { status: 'confirmed', foundMinor: fields.amount }
        : { status: 'mismatch', foundMinor: fields.amount }
      : { status: 'unread', foundMinor: null };

  const date: DocEvidence['date'] =
    fields.date !== undefined
      ? fields.date === matchedLine.date
        ? { status: 'confirmed', foundIso: fields.date }
        : { status: 'mismatch', foundIso: fields.date }
      : { status: 'unread', foundIso: null };

  return {
    pages,
    lineId: matchedLine.id,
    amount,
    date,
    otherDocNumbers: [],
    readable: true,
  };
}
