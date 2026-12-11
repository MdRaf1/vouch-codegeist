import type { DateOrder } from './types';

const CURRENCY_TOKEN =
  '(?:[A-Z]{1,3}\\$|[Tt][Aa][Kk][Aa]|[Tt][Kk]\\.?|[Rr][Ss]\\.?|(?:[Bb][Dd][Tt]|[Uu][Ss][Dd]|[Ee][Uu][Rr]|[Gg][Bb][Pp]|[Ss][Gg][Dd]|[Ii][Nn][Rr]|[Cc][Nn][Yy]|[Rr][Mm][Bb])|[A-Z]{3}(?=\\s|$|\\()|[$€£¥₹৳])';
const LEADING_CURRENCY_RE = new RegExp(
  `^(?:\\(\\s*${CURRENCY_TOKEN}\\s*\\)|${CURRENCY_TOKEN})\\s*`
);
const TRAILING_CURRENCY_RE = new RegExp(
  `\\s*(?:\\(\\s*${CURRENCY_TOKEN}\\s*\\)|${CURRENCY_TOKEN})$`
);
const TRAILING_DR_CR_RE = /\s*(?:dr|cr)\.?$/i;
const NUMERIC_AMOUNT_RE = /^(?:\d{1,3}(?:,\d{2,3})+|\d+)(?:\.\d+)?$/;

const ISO_DATE_RE = /^(\d{4})([-/])(\d{1,2})\2(\d{1,2})$/;
const NUMERIC_DATE_RE = /^(\d{1,2})([/\-.])(\d{1,2})\2(\d{2}|\d{4})$/;
const DMY_NAMED_RE = /^(\d{1,2})(?:st|nd|rd|th)?[\s-]+([A-Za-z]{3,9})\.?,?[\s-]+['’]?(\d{2}|\d{4})$/;
const MDY_NAMED_RE = /^([A-Za-z]{3,9})\.?[\s-]+(\d{1,2})(?:st|nd|rd|th)?,?\s+['’]?(\d{2}|\d{4})$/;

const MONTHS: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

const JIRA_UUID_SUFFIX_RE =
  / \([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\)(?=\.[^.]+$|$)/i;

function isOuterParen(s: string): boolean {
  return s.startsWith('(') && s.endsWith(')') && s.indexOf(')') === s.length - 1;
}

export function parseAmount(s: string): number | null {
  let body = s.trim();
  if (!body) return null;

  body = body.replace(TRAILING_DR_CR_RE, "").trim();

  let isParenNeg = false;
  let hasSign = false;
  let isSignNeg = false;

  if (isOuterParen(body)) {
    isParenNeg = true;
    body = body.slice(1, -1).trim();
  }

  if (body.startsWith('-') || body.startsWith('+')) {
    if (isParenNeg) return null;
    hasSign = true;
    isSignNeg = body.startsWith('-');
    body = body.slice(1).trim();
  }

  body = body.replace(LEADING_CURRENCY_RE, '').trim();

  if (!isParenNeg && !hasSign && isOuterParen(body)) {
    isParenNeg = true;
    body = body.slice(1, -1).trim();
  }

  if (!hasSign && (body.startsWith('-') || body.startsWith('+'))) {
    if (isParenNeg) return null;
    hasSign = true;
    isSignNeg = body.startsWith('-');
    body = body.slice(1).trim();
  }

  body = body.replace(TRAILING_CURRENCY_RE, '').trim();

  if (!NUMERIC_AMOUNT_RE.test(body)) return null;

  const clean = body.replace(/,/g, '');
  const [intStr, fracStr = ''] = clean.split('.');

  const minor =
    fracStr.length <= 2
      ? Number(intStr) * 100 + Number(fracStr.padEnd(2, '0'))
      : Math.round(Number(`${intStr}.${fracStr}`) * 100);

  if (!Number.isSafeInteger(minor)) return null;
  if (minor === 0) return 0;

  return isParenNeg || isSignNeg ? -minor : minor;
}

function expandYear(rawYear: string, referenceYear = 2026): number {
  const num = Number(rawYear);
  if (rawYear.length === 4) return num;
  const baseCentury = Math.floor(referenceYear / 100) * 100;
  const candidates = [baseCentury - 100 + num, baseCentury + num, baseCentury + 100 + num];
  let best = candidates[1];
  let bestDiff = Math.abs(best - referenceYear);
  for (const c of candidates) {
    const diff = Math.abs(c - referenceYear);
    if (diff < bestDiff) {
      best = c;
      bestDiff = diff;
    }
  }
  return best;
}

function toIsoIfValid(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const d = new Date(Date.UTC(year, month - 1, day));
  if (
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() !== month - 1 ||
    d.getUTCDate() !== day
  ) {
    return null;
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function parseDate(
  s: string,
  order: DateOrder,
  referenceYear = 2026
): { iso: string; ambiguous: boolean } | null {
  const trimmed = s.trim();
  if (!trimmed) return null;

  const isoMatch = ISO_DATE_RE.exec(trimmed);
  if (isoMatch) {
    const iso = toIsoIfValid(Number(isoMatch[1]), Number(isoMatch[3]), Number(isoMatch[4]));
    return iso ? { iso, ambiguous: false } : null;
  }

  const numMatch = NUMERIC_DATE_RE.exec(trimmed);
  if (numMatch) {
    const a = Number(numMatch[1]);
    const b = Number(numMatch[3]);
    const year = expandYear(numMatch[4], referenceYear);

    let day: number;
    let month: number;
    let ambiguous: boolean;

    if (a <= 12 && b <= 12) {
      ambiguous = a !== b;
      [day, month] = order === 'DMY' ? [a, b] : [b, a];
    } else if (a > 12 && b <= 12) {
      day = a;
      month = b;
      ambiguous = false;
    } else if (b > 12 && a <= 12) {
      month = a;
      day = b;
      ambiguous = false;
    } else {
      return null;
    }

    const iso = toIsoIfValid(year, month, day);
    return iso ? { iso, ambiguous } : null;
  }

  const dmyNamed = DMY_NAMED_RE.exec(trimmed);
  if (dmyNamed) {
    const month = MONTHS[dmyNamed[2].toLowerCase()];
    if (!month) return null;
    const year = expandYear(dmyNamed[3], referenceYear);
    const iso = toIsoIfValid(year, month, Number(dmyNamed[1]));
    return iso ? { iso, ambiguous: false } : null;
  }

  const mdyNamed = MDY_NAMED_RE.exec(trimmed);
  if (mdyNamed) {
    const month = MONTHS[mdyNamed[1].toLowerCase()];
    if (!month) return null;
    const year = expandYear(mdyNamed[3], referenceYear);
    const iso = toIsoIfValid(year, month, Number(mdyNamed[2]));
    return iso ? { iso, ambiguous: false } : null;
  }

  return null;
}

export function normalizeDocNumber(s: string): string {
  return s
    .trim()
    .replace(/^(?:no\.\s*|no\s+|#\s*)/i, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

export function stripJiraDuplicateSuffix(name: string): string {
  return name.replace(JIRA_UUID_SUFFIX_RE, '');
}
