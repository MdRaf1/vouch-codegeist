import { normalizeDocNumber, parseAmount, parseDate } from './parse';
import type { DateOrder, ExtractedDoc } from './types';

const DOC_NUMBER_PATTERNS: RegExp[] = [
  /\b(?:tax\s+invoice\s*\/\s*bill|credit\s+note|debit\s+note|money\s+receipt|receipt|voucher|invoice|inv|bill|cn|dn)\s*(?:no\.?|number|#)\s*[:|#]?\s*([A-Z]{1,6}\s+\d[A-Z0-9\-/]*|[A-Z0-9][A-Z0-9\-/]*\d[A-Z0-9\-/]*)\b/i,
  /\b(?:invoice|bill|credit\s+note|debit\s+note|money\s+receipt|receipt|voucher)\s*#\s*[:|]?\s*([A-Z]{1,6}\s+\d[A-Z0-9\-/]*|[A-Z0-9][A-Z0-9\-/]*\d[A-Z0-9\-/]*)\b/i,
];

const CONTINUATION_PAGE_RE =
  /(?<!continued\s+on\s+)(?<!see\s+)\bpage\s+(\d+)\s+of\s+(\d+)\b/i;

const DOCUMENT_HEADER_RE =
  /\b(?:tax\s+invoice|commercial\s+invoice|invoice|credit\s+note|debit\s+note|delivery\s+note|packing\s+slip|purchase\s+order|billing\s+statement|statement|receipt)\b/i;

const DATE_TOKEN_RE =
  /\b(?:\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[/\-.]\d{1,2}[/\-.]\d{4}|\d{1,2}(?:st|nd|rd|th)?[\s-]+(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t|tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?,?[\s-]+\d{4}|(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t|tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?[\s-]+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4})\b/gi;

const PRIMARY_LABELED_DATE_RE =
  /\b(?:(?:invoice|bill|credit\s+note|document|issue|tax\s+point)\s+date|date\s+of\s+issue|dated|departure|arrival|check[\s-]?out)\s*[:|]?\s*([^\n|]+)/gi;

const GENERIC_LABELED_DATE_RE =
  /(?<!\b(?:due|delivery|po|p\.o\.|purchase\s+order|order)\s+)\bdate\s*[:|]?\s*([^\n|]+)/gi;

const EXCLUDED_LABELED_DATE_RE =
  /\b(?:due|delivery|po|p\.o\.|purchase\s+order|order)\s+date\s*[:|]?\s*[^\n|]+/gi;

const SUBTOTAL_LINE_RE = /\b(?:sub[\s-]*total|net\s+amount)\b/i;

const TAX_ONLY_LINE_RE =
  /^(?:(?:total\s+)?(?:vat|gst|sales\s+tax|tax)|(?:vat|gst|sales\s+tax|tax)\s+total)\b/i;

const STRONG_TOTAL_RE =
  /\b(?:grand\s+total|invoice\s+total|bill\s+total|credit\s+total|credit\s+amount|debit\s+amount|net\s+value|total\s+amount\s+due|amount\s+due|total\s+due|balance\s+due|amount\s+payable|total\s+payable|net\s+payable|amount\s+debited|amount\s+credited)\b/i;

const PLAIN_TOTAL_RE =
  /(?:(?<!\b(?:vat|gst|sales\s+tax|tax)\s+)\btotal(?:\s+amount)?\b(?!\s*(?:qty|quantity|units|items|weight|pages|vat|gst|sales\s+tax|tax)\b)|(?<!\b(?:opening|beginning)\s+)\bbalance\b(?!\s+(?:b\/f|brought\s+forward)\b))/i;

const AMOUNT_TOKEN_RE =
  /(?:(?:[A-Z]{2,3}\$|[Tt][Kk]\.?|(?:[Bb][Dd][Tt]|[Uu][Ss][Dd]|[Ee][Uu][Rr]|[Gg][Bb][Pp]|[Ii][Nn][Rr])|[A-Z]{3}(?=\s|\()|[$€£¥₹৳])\s*)?(?:\(\s*(?:(?:[A-Z]{2,3}\$|[Tt][Kk]\.?|(?:[Bb][Dd][Tt]|[Uu][Ss][Dd]|[Ee][Uu][Rr]|[Gg][Bb][Pp]|[Ii][Nn][Rr])\s*|[A-Z]{3}\s+|[$€£¥₹৳])\s*)?(?:\d{1,3}(?:,\d{2,3})+|\d+)(?:\.\d+)?\s*\)|[-+]?\s*(?:(?:[A-Z]{2,3}\$|[Tt][Kk]\.?|(?:[Bb][Dd][Tt]|[Uu][Ss][Dd]|[Ee][Uu][Rr]|[Gg][Bb][Pp]|[Ii][Nn][Rr])\s*|[A-Z]{3}\s+|[$€£¥₹৳])\s*)?(?:\d{1,3}(?:,\d{2,3})+|\d+)(?:\.\d+)?)/g;

const COUNTERPARTY_RE =
  /\b(?:bill\s+to|billed\s+to|sold\s+to|customer|vendor|supplier)\s*[:|]\s*([^\n|]+)/i;

function extractDocNumber(text: string): string | null {
  for (const pattern of DOC_NUMBER_PATTERNS) {
    const match = pattern.exec(text);
    if (match?.[1]) {
      return match[1].trim();
    }
  }
  return null;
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

function findFirstValidDate(
  segment: string,
  order: DateOrder
): { iso: string; ambiguous: boolean } | null {
  DATE_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = DATE_TOKEN_RE.exec(segment)) !== null) {
    const parsed = parseDate(match[0], order);
    if (parsed) return parsed;
  }
  return null;
}

function findDateByLabel(
  text: string,
  labelRe: RegExp,
  order: DateOrder
): { iso: string; ambiguous: boolean } | null {
  labelRe.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = labelRe.exec(text)) !== null) {
    const parsed = findFirstValidDate(match[1], order);
    if (parsed) return parsed;
  }
  return null;
}

function extractDate(
  text: string,
  order: DateOrder
): { date: string | null; dateAmbiguous: boolean } {
  const primary = findDateByLabel(text, PRIMARY_LABELED_DATE_RE, order);
  if (primary) {
    return { date: primary.iso, dateAmbiguous: primary.ambiguous };
  }

  const generic = findDateByLabel(text, GENERIC_LABELED_DATE_RE, order);
  if (generic) {
    return { date: generic.iso, dateAmbiguous: generic.ambiguous };
  }

  const withoutExcluded = text.replace(EXCLUDED_LABELED_DATE_RE, ' ');
  const nonExcluded = findFirstValidDate(withoutExcluded, order);
  if (nonExcluded) {
    return { date: nonExcluded.iso, dateAmbiguous: nonExcluded.ambiguous };
  }

  const fallback = findFirstValidDate(text, order);
  if (fallback) {
    return { date: fallback.iso, dateAmbiguous: fallback.ambiguous };
  }

  return { date: null, dateAmbiguous: false };
}

const TAIL_PAGE_MARKER_RE = /\bpage\s+\d+\s+of\s+\d+\b/gi;

function extractAmountFromTail(tail: string): number | null {
  const cleanedTail = tail.replace(TAIL_PAGE_MARKER_RE, " ");
  AMOUNT_TOKEN_RE.lastIndex = 0;
  let lastValid: number | null = null;
  let match: RegExpExecArray | null;
  while ((match = AMOUNT_TOKEN_RE.exec(cleanedTail)) !== null) {
    const parsed = parseAmount(match[0]);
    if (parsed !== null) {
      lastValid = parsed;
    }
  }
  return lastValid;
}

const PROSE_AMOUNT_RE =
  /\b(?:the\s+sum\s+of|received\b[^\n]{0,120}?)\s+(?:taka|tk\.?|bdt)\s*[:\-]?\s*((?:\d{1,3}(?:,\d{2,3})+|\d+)(?:\.\d+)?)/i;

function extractTotalAmount(text: string): number | null {
  let strongAmount: number | null = null;
  let plainAmount: number | null = null;
  let proseAmount: number | null = null;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (SUBTOTAL_LINE_RE.test(line) || TAX_ONLY_LINE_RE.test(line)) continue;

    const strongMatch = STRONG_TOTAL_RE.exec(line);
    if (strongMatch) {
      const tail = line.slice(strongMatch.index + strongMatch[0].length);
      const amount = extractAmountFromTail(tail);
      if (amount !== null) {
        strongAmount = amount;
        continue;
      }
    }

    const plainMatch = PLAIN_TOTAL_RE.exec(line);
    if (plainMatch) {
      const tail = line.slice(plainMatch.index + plainMatch[0].length);
      const amount = extractAmountFromTail(tail);
      if (amount !== null) {
        plainAmount = amount;
        continue;
      }
    }

    const proseMatch = PROSE_AMOUNT_RE.exec(line);
    if (proseMatch?.[1]) {
      const amount = parseAmount(proseMatch[1]);
      if (amount !== null) {
        proseAmount = amount;
      }
    }
  }

  if (strongAmount === null && plainAmount === null && proseAmount === null) {
    const collapsed = text.replace(/\r?\n/g, " ");
    const proseMatch = PROSE_AMOUNT_RE.exec(collapsed);
    if (proseMatch?.[1]) {
      const amount = parseAmount(proseMatch[1]);
      if (amount !== null) {
        proseAmount = amount;
      }
    }
  }

  return strongAmount ?? plainAmount ?? proseAmount;
}

function extractCounterparty(text: string): string | null {
  const match = COUNTERPARTY_RE.exec(text);
  if (!match?.[1]) return null;
  const cleaned = match[1].trim();
  return cleaned.length > 0 ? cleaned : null;
}

interface PageGroup {
  pages: number[];
  texts: string[];
  docNumber: string | null;
  unreadable: boolean;
}

export function extractDocs(
  pages: string[],
  scannedPages: number[],
  order: DateOrder
): ExtractedDoc[] {
  const scannedSet = new Set(scannedPages);
  const groups: PageGroup[] = [];

  for (let i = 0; i < pages.length; i += 1) {
    const pageNum = i + 1;
    const text = pages[i] ?? '';

    if (scannedSet.has(pageNum) || text.trim().length === 0) {
      groups.push({
        pages: [pageNum],
        texts: [text],
        docNumber: null,
        unreadable: true,
      });
      continue;
    }

    const pageDocNumber = extractDocNumber(text);
    const prev = groups.length > 0 ? groups[groups.length - 1] : null;

    if (pageDocNumber !== null) {
      if (
        prev &&
        !prev.unreadable &&
        prev.docNumber !== null &&
        normalizeDocNumber(prev.docNumber) === normalizeDocNumber(pageDocNumber)
      ) {
        prev.pages.push(pageNum);
        prev.texts.push(text);
      } else {
        groups.push({
          pages: [pageNum],
          texts: [text],
          docNumber: pageDocNumber,
          unreadable: false,
        });
      }
      continue;
    }

    // Page has no document number
    if (prev && !prev.unreadable && (isContinuationPage(text) || !hasDocumentHeader(text))) {
      prev.pages.push(pageNum);
      prev.texts.push(text);
    } else {
      groups.push({
        pages: [pageNum],
        texts: [text],
        docNumber: null,
        unreadable: false,
      });
    }
  }

  return groups.map((group) => {
    if (group.unreadable) {
      return {
        pages: group.pages,
        docNumber: null,
        date: null,
        dateAmbiguous: false,
        amountMinor: null,
        counterparty: null,
        unreadable: true,
      };
    }

    const combined = group.texts.join('\n');
    const { date, dateAmbiguous } = extractDate(combined, order);
    const amountMinor = extractTotalAmount(combined);
    const counterparty = extractCounterparty(combined);

    return {
      pages: group.pages,
      docNumber: group.docNumber,
      date,
      dateAmbiguous,
      amountMinor,
      counterparty,
      unreadable: false,
    };
  });
}
