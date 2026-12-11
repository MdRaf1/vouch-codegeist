import {
  accountUnreadMessage,
  duplicateFileMessage,
  entityUnreadMessage,
  monthsMissingMessage,
  notFoundYetMessage,
  pagesMissingMessage,
  periodShortMessage,
  periodUnreadMessage,
  wrongAccountMessage,
  wrongEntityMessage,
} from './messages';
import { parseDate } from './parse';
import type {
  CheckResult,
  CheckRun,
  DateOrder,
  Evidence,
  FileRecord,
  Reason,
  RequestMeta,
  Settings,
  Verdict,
} from './types';
import { DATE_TOKEN_RE, referenceYearFromSettings } from './vouch';

const CORPORATE_SUFFIXES = new Set([
  'ltd',
  'limited',
  'inc',
  'incorporated',
  'llc',
  'pty',
  'plc',
]);

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const PAGE_OF_MARKER_RE =
  /(?<!continued\s+on\s+)(?<!see\s+)\b(?:page|pg\.?)\s+(\d+)\s*(?:of|\/)\s*(\d+)\b/gi;

const PERIOD_LABEL_RE =
  /\b(?:statement\s+period|period(?:\s+covered)?|statement\s+date\s+range|date\s+range|for\s+the\s+period)\s*[:|\-]?\s*(.*)$/i;

const FROM_TO_SAME_LINE_RE =
  /\bfrom\s*[:|\-]?\s*(.+?)\s+(?:to|through|thru|until|-|–|—)\s*[:|\-]?\s*(.+)$/i;

const FROM_LINE_RE = /^\s*from\s*[:|\-]?\s*(.+)$/i;
const TO_LINE_RE = /^\s*to\s*[:|\-]?\s*(.+)$/i;

const COMPACT_DATE_RANGE_SEP_RE =
  /(\d{2,4})\s*[-–—]\s*(\d{1,2}[/.\-]\d{1,2}[/.\-]\d{2,4}|\d{4}[/\-]\d{1,2}[/\-]\d{1,2}|\d{1,2}(?:st|nd|rd|th)?[\s-]+[A-Za-z]{3,9}\.?[\s-]+['’]?\d{2,4})/g;

const STANDALONE_RANGE_LINE_RE =
  /^\s*(?:\d{1,2}[/.\-]\d{1,2}[/.\-]\d{2,4}|\d{4}[/\-]\d{1,2}[/\-]\d{1,2}|\d{1,2}(?:st|nd|rd|th)?[\s-]+[A-Za-z]{3,9}\.?[\s-]+['’]?\d{2,4}|[A-Za-z]{3,9}\.?[\s-]+\d{1,2}(?:st|nd|rd|th)?,?\s+['’]?\d{2,4})\s*(?:[-–—]|\b(?:to|through|thru|until)\b)\s*(?:\d{1,2}[/.\-]\d{1,2}[/.\-]\d{2,4}|\d{4}[/\-]\d{1,2}[/\-]\d{1,2}|\d{1,2}(?:st|nd|rd|th)?[\s-]+[A-Za-z]{3,9}\.?[\s-]+['’]?\d{2,4}|[A-Za-z]{3,9}\.?[\s-]+\d{1,2}(?:st|nd|rd|th)?,?\s+['’]?\d{2,4})\s*$/i;

const MONTH_NAME_MAP: Record<string, number> = {
  january: 1,
  jan: 1,
  february: 2,
  feb: 2,
  march: 3,
  mar: 3,
  april: 4,
  apr: 4,
  may: 5,
  june: 6,
  jun: 6,
  july: 7,
  jul: 7,
  august: 8,
  aug: 8,
  september: 9,
  sep: 9,
  sept: 9,
  october: 10,
  oct: 10,
  november: 11,
  nov: 11,
  december: 12,
  dec: 12,
};

const LABELED_MONTH_STATEMENT_RE =
  /\b(?:statement\s+for\s+(?:the\s+month\s+of\s+)?|for\s+the\s+month\s+of\s+|month\s*:\s*)(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\.?\s+(\d{4})\b/i;

const STANDALONE_MONTH_YEAR_RE =
  /^\s*(january|february|march|april|may|june|july|august|september|october|november|december)\s+(\d{4})\s*$/i;

const PRIMARY_HOLDER_LABEL_RE =
  /(?:^|\|\s*)(?:account\s+(?:holder(?:\s+name)?|name|title)|a\/c\s+(?:holder(?:\s+name)?|name|title)|borrower(?:\s+name)?|customer\s+name|client\s+name|company\s+name)\s*[:|\-]?\s*(.*)$/i;

const SECONDARY_HOLDER_LABEL_RE = /(?:^|\|\s*)(?:customer|client|borrower|name)\s*[:|]\s*(.*)$/i;

const LABELED_ACCOUNT_RE =
  /\b(?:account(?![ \t]+(?:name|holder|title|type|summary|balance|currency|status|statement)\b)(?:[ \t]+(?:no\.?|number|#))?|a\/c(?![ \t]+(?:name|holder|title)\b)(?:[ \t]*(?:no\.?|number|#))?|acct\.?(?:[ \t]*(?:no\.?|number|#))?)[ \t]*[:|#\-]?[ \t]*((?:[A-Za-z]{1,6}[-/])?[*xX•#\d](?:[-/ ]?[*xX•#\d]){3,25})/gi;

const GENERIC_LABEL_LINE_RE = /^[A-Za-z][A-Za-z /]{1,30}:\s*/;

const COLUMNAR_HEADER_CELL_RE =
  /^(?:branch(?:\s+name)?|account(?:\s+(?:no\.?|number|#|title|name|holder(?:\s+name)?|type|currency))?|a\/c(?:\s*(?:no\.?|number|#|title|name|holder(?:\s+name)?))?|acct\.?(?:\s*(?:no\.?|number|#))?|currency|ccy|from(?:\s+date)?|to(?:\s+date)?|start\s+date|end\s+date|period(?:\s+covered)?|statement\s+period|date\s+range|customer(?:\s+name)?|client(?:\s+name)?|iban|swift|bic|routing|sort\s+code|cif|type|status)$/i;

const COLUMNAR_ACCOUNT_LABEL_RE =
  /^(?:account(?:\s+(?:no\.?|number|#))?|a\/c(?:\s*(?:no\.?|number|#))?|acct\.?(?:\s*(?:no\.?|number|#))?)$/i;

const COLUMNAR_HOLDER_LABEL_RE =
  /^(?:account\s+(?:title|name|holder(?:\s+name)?)|a\/c\s*(?:title|name|holder(?:\s+name)?)|customer\s+name|client\s+name)$/i;

const COLUMNAR_FROM_LABEL_RE = /^(?:from(?:\s+date)?|start\s+date)$/i;
const COLUMNAR_TO_LABEL_RE = /^(?:to(?:\s+date)?|end\s+date)$/i;
const COLUMNAR_PERIOD_LABEL_RE = /^(?:(?:statement\s+)?period(?:\s+covered)?|date\s+range)$/i;

function splitColumnarHeaderLine(line: string): string[] | null {
  let cells: string[];
  if (line.includes('|')) {
    cells = line.split('|').map((c) => c.trim().replace(/:$/, '').trim()).filter((c) => c.length > 0);
  } else if (/\t| {2,}/.test(line)) {
    cells = line.split(/(?:\t+| {2,})/).map((c) => c.trim().replace(/:$/, '').trim()).filter((c) => c.length > 0);
  } else {
    const ws = line.split(/\s+/).map((c) => c.trim().replace(/:$/, '').trim()).filter((c) => c.length > 0);
    if (ws.length >= 2 && ws.every((tok) => COLUMNAR_HEADER_CELL_RE.test(tok))) {
      cells = ws;
    } else {
      return null;
    }
  }
  if (cells.length < 2) return null;
  const matchedCount = cells.filter((c) => COLUMNAR_HEADER_CELL_RE.test(c)).length;
  if (matchedCount < 2 || matchedCount < Math.ceil(cells.length / 2)) return null;
  return cells;
}

function splitColumnarValueLine(line: string, expectedCount: number): string[] | null {
  if (line.includes('|')) {
    const cells = line.split('|').map((c) => c.trim()).filter((c) => c.length > 0);
    if (cells.length === expectedCount) return cells;
  }
  if (/\t| {2,}/.test(line)) {
    const cells = line.split(/(?:\t+| {2,})/).map((c) => c.trim()).filter((c) => c.length > 0);
    if (cells.length === expectedCount) return cells;
  }
  const ws = line.split(/\s+/).map((c) => c.trim()).filter((c) => c.length > 0);
  if (ws.length === expectedCount) return ws;
  return null;
}

function extractColumnarHeaderPairs(text: string): { label: string; value: string }[] {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  const pairs: { label: string; value: string }[] = [];

  for (let i = 0; i + 1 < lines.length; i += 1) {
    const headers = splitColumnarHeaderLine(lines[i]);
    if (!headers) continue;
    const values = splitColumnarValueLine(lines[i + 1], headers.length);
    if (!values) continue;
    for (let k = 0; k < headers.length; k += 1) {
      pairs.push({ label: headers[k], value: values[k] });
    }
  }

  return pairs;
}

interface ReadableFile {
  file: FileRecord;
  pages: string[];
  text: string;
}

interface ParsedPeriod {
  file: FileRecord;
  from: string;
  to: string;
}

interface ExpectedMonth {
  year: number;
  month: number;
  label: string;
  monthStart: string;
  monthEnd: string;
}

function fileEvidence(file: FileRecord): Evidence {
  const confirmed = Boolean(file.confirmedFields);
  return {
    attachmentId: file.attachmentId,
    displayName: confirmed ? `${file.displayName} (confirmed by auditor)` : file.displayName,
    ...(confirmed ? { confirmedByAuditor: true } : {}),
  };
}

function worstVerdict(verdicts: Verdict[]): Verdict {
  if (verdicts.includes('fail')) return 'fail';
  if (verdicts.includes('review')) return 'review';
  return 'pass';
}

function bumpVerdict(current: Verdict, next: Verdict): Verdict {
  return worstVerdict([current, next]);
}

function deduplicateActiveFiles(
  files: FileRecord[],
  warnings: Reason[]
): FileRecord[] {
  const seenByHash = new Map<string, FileRecord>();
  const effective: FileRecord[] = [];

  for (const file of files) {
    if (file.state !== 'active') continue;
    if (file.sha256) {
      const earlier = seenByHash.get(file.sha256);
      if (earlier) {
        warnings.push({
          code: 'DUPLICATE_FILE',
          message: duplicateFileMessage(file.displayName, earlier.displayName),
          evidence: [fileEvidence(file), fileEvidence(earlier)],
          audience: 'both',
        });
        continue;
      }
      seenByHash.set(file.sha256, file);
    }
    effective.push(file);
  }

  return effective;
}

function isFileUnreadable(
  file: FileRecord,
  pages: string[] | undefined
): boolean {
  if (!file.parse) return true;
  if (file.parse.error) return true;
  if (file.parse.scannedPages.length > 0) return true;
  if (file.parse.docs.some((d) => d.unreadable)) return true;
  if (!pages || pages.length === 0 || pages.every((p) => p.trim().length === 0)) {
    return true;
  }
  return false;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeEntityName(name: string): string {
  const tokens = name
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 0);
  const filtered = tokens.filter((t) => !CORPORATE_SUFFIXES.has(t));
  return (filtered.length > 0 ? filtered : tokens).join(' ');
}

function entityFoundInText(text: string, normExpected: string): boolean {
  if (!normExpected) return false;
  const normText = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!normText) return false;
  const re = new RegExp(`(?:^|\\s)${escapeRegExp(normExpected)}(?:\\s|$)`);
  return re.test(normText);
}

function cleanHolderCandidate(raw: string): string {
  return raw
    .split('|')[0]
    .trim()
    .replace(/^[:\-\s]+|[:\-\s]+$/g, '')
    .trim();
}

function extractLabeledAccountHolder(text: string): string | null {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  for (const re of [PRIMARY_HOLDER_LABEL_RE, SECONDARY_HOLDER_LABEL_RE]) {
    for (let i = 0; i < lines.length; i += 1) {
      const m = re.exec(lines[i]);
      if (!m) continue;
      const tail = cleanHolderCandidate(m[1] ?? '');
      if (tail.length > 0 && /[a-z]/i.test(tail)) {
        return tail;
      }
      if (tail.length === 0 && i + 1 < lines.length && !GENERIC_LABEL_LINE_RE.test(lines[i + 1])) {
        const nextVal = cleanHolderCandidate(lines[i + 1]);
        if (nextVal.length > 0 && /[a-z]/i.test(nextVal)) {
          return nextVal;
        }
      }
    }
  }

  for (const pair of extractColumnarHeaderPairs(text)) {
    if (COLUMNAR_HOLDER_LABEL_RE.test(pair.label)) {
      const cleaned = cleanHolderCandidate(pair.value);
      if (cleaned.length > 0 && /[a-z]/i.test(cleaned)) {
        return cleaned;
      }
    }
  }

  return null;
}

function entitiesMatch(normA: string, normB: string): boolean {
  if (!normA || !normB) return false;
  if (normA === normB) return true;
  const reA = new RegExp(`(?:^|\\s)${escapeRegExp(normA)}(?:\\s|$)`);
  const reB = new RegExp(`(?:^|\\s)${escapeRegExp(normB)}(?:\\s|$)`);
  return reA.test(normB) || reB.test(normA);
}

function digitsMatchRef(foundDigits: string, refDigits: string): boolean {
  if (!foundDigits || !refDigits) return false;
  if (foundDigits.length >= refDigits.length) {
    return foundDigits.endsWith(refDigits);
  }
  if (foundDigits.length >= 4) {
    return refDigits.endsWith(foundDigits);
  }
  return false;
}

function extractLabeledAccountDigits(text: string, minDigits: number): string[] {
  const results: string[] = [];
  LABELED_ACCOUNT_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = LABELED_ACCOUNT_RE.exec(text)) !== null) {
    const digits = (m[1] ?? '').replace(/\D/g, '');
    if (digits.length >= minDigits) {
      results.push(digits);
    }
  }
  for (const pair of extractColumnarHeaderPairs(text)) {
    if (COLUMNAR_ACCOUNT_LABEL_RE.test(pair.label)) {
      const digits = pair.value.replace(/\D/g, '');
      if (digits.length >= minDigits) {
        results.push(digits);
      }
    }
  }
  return results;
}

function accountRefFoundInText(text: string, refDigits: string): boolean {
  const minLen = Math.min(4, refDigits.length);
  const digitRunRe = new RegExp(`\\d{${minLen},}`, 'g');
  let m: RegExpExecArray | null;
  while ((m = digitRunRe.exec(text)) !== null) {
    if (digitsMatchRef(m[0], refDigits)) return true;
  }

  // Also check labelled account numbers that may contain internal spaces/hyphens.
  for (const digits of extractLabeledAccountDigits(text, minLen)) {
    if (digitsMatchRef(digits, refDigits)) return true;
  }

  return false;
}

function extractDatesFromSegment(
  segment: string,
  order: DateOrder,
  refYear: number
): string[] {
  const normalized = segment.replace(COMPACT_DATE_RANGE_SEP_RE, "$1 to $2");
  const dates: string[] = [];
  DATE_TOKEN_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = DATE_TOKEN_RE.exec(normalized)) !== null) {
    const parsed = parseDate(m[0], order, refYear);
    if (parsed) dates.push(parsed.iso);
  }
  return dates;
}

function monthToPeriod(monthName: string, yearStr: string): { from: string; to: string } | null {
  const month = MONTH_NAME_MAP[monthName.toLowerCase()];
  const year = Number(yearStr);
  if (!month || !Number.isFinite(year) || year < 1900 || year > 2100) return null;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const ym = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}`;
  return {
    from: `${ym}-01`,
    to: `${ym}-${String(lastDay).padStart(2, "0")}`,
  };
}

function extractStatementPeriod(
  text: string,
  order: DateOrder,
  refYear: number
): { from: string; to: string } | null {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];

    const periodMatch = PERIOD_LABEL_RE.exec(line);
    if (periodMatch) {
      const tail = periodMatch[1]?.trim() ?? '';
      if (tail.length > 0) {
        const dates = extractDatesFromSegment(tail, order, refYear);
        if (dates.length >= 2 && dates[0] <= dates[1]) {
          return { from: dates[0], to: dates[1] };
        }
      } else if (i + 1 < lines.length) {
        const dates = extractDatesFromSegment(lines[i + 1], order, refYear);
        if (dates.length >= 2 && dates[0] <= dates[1]) {
          return { from: dates[0], to: dates[1] };
        }
      }
    }

    const fromToMatch = FROM_TO_SAME_LINE_RE.exec(line);
    if (fromToMatch) {
      const fromDates = extractDatesFromSegment(fromToMatch[1], order, refYear);
      const toDates = extractDatesFromSegment(fromToMatch[2], order, refYear);
      if (fromDates.length >= 1 && toDates.length >= 1 && fromDates[0] <= toDates[0]) {
        return { from: fromDates[0], to: toDates[0] };
      }
    }

    const fromOnly = FROM_LINE_RE.exec(line);
    if (fromOnly && i + 1 < lines.length) {
      const toOnly = TO_LINE_RE.exec(lines[i + 1]);
      if (toOnly) {
        const fromDates = extractDatesFromSegment(fromOnly[1], order, refYear);
        const toDates = extractDatesFromSegment(toOnly[1], order, refYear);
        if (fromDates.length >= 1 && toDates.length >= 1 && fromDates[0] <= toDates[0]) {
          return { from: fromDates[0], to: toDates[0] };
        }
      }
    }

    if (STANDALONE_RANGE_LINE_RE.test(line)) {
      const dates = extractDatesFromSegment(line, order, refYear);
      if (dates.length >= 2 && dates[0] <= dates[1]) {
        return { from: dates[0], to: dates[1] };
      }
    }
  }

  const columnarPairs = extractColumnarHeaderPairs(text);
  let colFrom: string | null = null;
  let colTo: string | null = null;
  for (const pair of columnarPairs) {
    if (COLUMNAR_FROM_LABEL_RE.test(pair.label) && !colFrom) {
      const d = extractDatesFromSegment(pair.value, order, refYear);
      if (d.length >= 1) colFrom = d[0];
    } else if (COLUMNAR_TO_LABEL_RE.test(pair.label) && !colTo) {
      const d = extractDatesFromSegment(pair.value, order, refYear);
      if (d.length >= 1) colTo = d[0];
    } else if (COLUMNAR_PERIOD_LABEL_RE.test(pair.label)) {
      const d = extractDatesFromSegment(pair.value, order, refYear);
      if (d.length >= 2 && d[0] <= d[1]) {
        return { from: d[0], to: d[1] };
      }
    }
  }
  if (colFrom && colTo && colFrom <= colTo) {
    return { from: colFrom, to: colTo };
  }

  for (const line of lines) {
    const labeledMonth = LABELED_MONTH_STATEMENT_RE.exec(line);
    if (labeledMonth) {
      const period = monthToPeriod(labeledMonth[1], labeledMonth[2]);
      if (period) return period;
    }

    const standaloneMonth = STANDALONE_MONTH_YEAR_RE.exec(line);
    if (standaloneMonth) {
      const period = monthToPeriod(standaloneMonth[1], standaloneMonth[2]);
      if (period) return period;
    }
  }

  return null;
}

function findMissingPages(pages: string[]): { missing: number[]; total: number }[] {
  const markers: { n: number; m: number; pageIdx: number }[] = [];

  for (let pageIdx = 0; pageIdx < pages.length; pageIdx += 1) {
    const pageText = pages[pageIdx];
    PAGE_OF_MARKER_RE.lastIndex = 0;
    const distinctOnPage = new Map<string, { n: number; m: number }>();
    let match: RegExpExecArray | null;
    while ((match = PAGE_OF_MARKER_RE.exec(pageText)) !== null) {
      const n = Number(match[1]);
      const m = Number(match[2]);
      if (!Number.isFinite(n) || !Number.isFinite(m) || m < 1 || m > 200) continue;
      if (n < 1 || n > m) {
        return [];
      }
      distinctOnPage.set(`${n}/${m}`, { n, m });
    }
    if (distinctOnPage.size > 1) {
      return [];
    }
    for (const { n, m } of distinctOnPage.values()) {
      markers.push({ n, m, pageIdx });
    }
  }

  if (markers.length === 0) return [];

  const totals = new Set(markers.map((mk) => mk.m));
  if (totals.size !== 1) return [];

  const total = markers[0].m;
  if (total < 2) return [];

  const seenNumbers = new Set<number>();
  const seenPdfPages = new Set<number>();
  for (const mk of markers) {
    if (seenPdfPages.has(mk.pageIdx)) return [];
    seenPdfPages.add(mk.pageIdx);
    seenNumbers.add(mk.n);
  }

  const missing: number[] = [];
  for (let p = 1; p <= total; p += 1) {
    if (!seenNumbers.has(p)) missing.push(p);
  }
  return missing.length > 0 ? [{ missing, total }] : [];
}

function addOneDay(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + 1));
  return `${String(dt.getUTCFullYear()).padStart(4, '0')}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

function mergeIntervals(intervals: { from: string; to: string }[]): { from: string; to: string }[] {
  if (intervals.length === 0) return [];
  const sorted = [...intervals].sort((a, b) =>
    a.from < b.from ? -1 : a.from > b.from ? 1 : a.to < b.to ? -1 : a.to > b.to ? 1 : 0
  );
  const merged: { from: string; to: string }[] = [{ ...sorted[0] }];
  for (let i = 1; i < sorted.length; i += 1) {
    const prev = merged[merged.length - 1];
    const curr = sorted[i];
    if (curr.from <= addOneDay(prev.to)) {
      if (curr.to > prev.to) prev.to = curr.to;
    } else {
      merged.push({ ...curr });
    }
  }
  return merged;
}

function intervalsCoverRange(
  intervals: { from: string; to: string }[],
  start: string,
  end: string
): boolean {
  const merged = mergeIntervals(intervals);
  return merged.some((iv) => iv.from <= start && iv.to >= end);
}

function pickRepresentativeInterval(
  intervals: { from: string; to: string }[]
): { from: string; to: string } {
  const merged = mergeIntervals(intervals);
  let best = merged[0];
  let bestSpan = Date.parse(best.to) - Date.parse(best.from);
  for (let i = 1; i < merged.length; i += 1) {
    const span = Date.parse(merged[i].to) - Date.parse(merged[i].from);
    if (span > bestSpan) {
      best = merged[i];
      bestSpan = span;
    }
  }
  return best;
}

function enumerateMonths(periodStart: string, periodEnd: string): ExpectedMonth[] {
  const startMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(periodStart);
  const endMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(periodEnd);
  if (!startMatch || !endMatch || periodStart > periodEnd) return [];

  let year = Number(startMatch[1]);
  let month = Number(startMatch[2]);
  const endYear = Number(endMatch[1]);
  const endMonth = Number(endMatch[2]);

  const months: ExpectedMonth[] = [];
  while (year < endYear || (year === endYear && month <= endMonth)) {
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const ym = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;
    months.push({
      year,
      month,
      label: `${MONTH_NAMES[month - 1]} ${year}`,
      monthStart: `${ym}-01`,
      monthEnd: `${ym}-${String(lastDay).padStart(2, '0')}`,
    });
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return months;
}

function referenceYearForDocument(meta: RequestMeta, settings: Settings): number {
  for (const candidate of [meta.document?.periodEnd, meta.document?.periodStart]) {
    const m = /^(\d{4})/.exec(candidate?.trim() ?? '');
    if (m) return Number(m[1]);
  }
  return referenceYearFromSettings(settings);
}

export function runDocumentChecks(
  meta: RequestMeta,
  files: FileRecord[],
  pagesByFile: Record<string, string[]>,
  settings: Settings
): Pick<CheckRun, 'lines' | 'results' | 'warnings' | 'overall'> {
  const warnings: Reason[] = [];
  const effectiveFiles = deduplicateActiveFiles(files, warnings);
  const docSpec = meta.document;

  if (!docSpec || effectiveFiles.length === 0) {
    return {
      lines: [],
      results: [
        { check: 'complete', verdict: 'review', reasons: [] },
        { check: 'linked', verdict: 'review', reasons: [] },
      ],
      warnings,
      overall: 'review',
    };
  }

  const readableFiles: ReadableFile[] = [];
  let unreadableFileCount = 0;

  for (const file of effectiveFiles) {
    const pages = pagesByFile[file.attachmentId];
    if (!file.confirmedFields && isFileUnreadable(file, pages)) {
      unreadableFileCount += 1;
      continue;
    }
    const textPages = pages ?? [];
    readableFiles.push({
      file,
      pages: textPages,
      text: textPages.join('\n'),
    });
  }

  if (readableFiles.length === 0) {
    const completeReasons: Reason[] = [];
    if (unreadableFileCount > 0) {
      completeReasons.push({
        code: 'NOT_FOUND_YET',
        message: notFoundYetMessage(unreadableFileCount),
        audience: 'both',
      });
    }
    return {
      lines: [],
      results: [
        { check: 'complete', verdict: 'review', reasons: completeReasons },
        { check: 'linked', verdict: 'review', reasons: [] },
      ],
      warnings,
      overall: 'review',
    };
  }

  const refYear = referenceYearForDocument(meta, settings);

  // --- 1. Complete check ---
  const completeReasons: Reason[] = [];
  let completeVerdict: Verdict = 'pass';

  // 1a. Missing pages ("Page n of m")
  for (const entry of readableFiles) {
    for (const gap of findMissingPages(entry.pages)) {
      completeVerdict = 'fail';
      completeReasons.push({
        code: 'PAGES_MISSING',
        message: pagesMissingMessage(gap.missing, gap.total),
        evidence: [fileEvidence(entry.file)],
        audience: 'both',
      });
    }
  }

  // 1b. Statement period & monthly coverage
  const parsedPeriods: ParsedPeriod[] = [];
  const unparsedPeriodFiles: FileRecord[] = [];
  for (const entry of readableFiles) {
    const cf = entry.file.confirmedFields?.fields;
    const period =
      cf?.periodStart && cf?.periodEnd
        ? { from: cf.periodStart, to: cf.periodEnd }
        : extractStatementPeriod(entry.text, settings.dateOrder, refYear);
    if (period) {
      parsedPeriods.push({ file: entry.file, from: period.from, to: period.to });
    } else {
      unparsedPeriodFiles.push(entry.file);
    }
  }

  const { periodStart, periodEnd, monthly } = docSpec;
  const expectedMonths = enumerateMonths(periodStart, periodEnd);
  const periodFailureVerdict: Verdict =
    unreadableFileCount > 0 || unparsedPeriodFiles.length > 0 ? 'review' : 'fail';

  if (parsedPeriods.length === 0) {
    completeVerdict = bumpVerdict(completeVerdict, 'review');
    completeReasons.push({
      code: 'PERIOD_UNREAD',
      message: periodUnreadMessage(periodStart, periodEnd),
      evidence: [fileEvidence(readableFiles[0].file)],
      audience: 'auditor',
    });
  } else if (monthly && expectedMonths.length > 1) {
    const missingMonths: string[] = [];
    let hadPeriodGap = false;
    for (const m of expectedMonths) {
      const reqStart = periodStart > m.monthStart ? periodStart : m.monthStart;
      const reqEnd = periodEnd < m.monthEnd ? periodEnd : m.monthEnd;
      const overlapping = parsedPeriods.filter(
        (p) => p.from <= m.monthEnd && p.to >= m.monthStart
      );

      if (overlapping.length === 0) {
        missingMonths.push(m.label);
      } else if (!intervalsCoverRange(overlapping, reqStart, reqEnd)) {
        hadPeriodGap = true;
        const rep = pickRepresentativeInterval(overlapping);
        completeVerdict = bumpVerdict(completeVerdict, periodFailureVerdict);
        completeReasons.push({
          code: 'PERIOD_SHORT',
          message: periodShortMessage(rep.from, rep.to, reqStart, reqEnd),
          evidence: overlapping.map((p) => fileEvidence(p.file)),
          audience: 'both',
        });
      }
    }

    if (missingMonths.length > 0) {
      hadPeriodGap = true;
      completeVerdict = bumpVerdict(completeVerdict, periodFailureVerdict);
      completeReasons.push({
        code: 'MONTHS_MISSING',
        message: monthsMissingMessage(missingMonths),
        audience: 'both',
      });
    }

    if (hadPeriodGap && unparsedPeriodFiles.length > 0) {
      completeReasons.push({
        code: 'PERIOD_UNREAD',
        message: periodUnreadMessage(periodStart, periodEnd),
        evidence: unparsedPeriodFiles.map((f) => fileEvidence(f)),
        audience: 'auditor',
      });
    }
  } else {
    if (!intervalsCoverRange(parsedPeriods, periodStart, periodEnd)) {
      const rep = pickRepresentativeInterval(parsedPeriods);
      completeVerdict = bumpVerdict(completeVerdict, periodFailureVerdict);
      completeReasons.push({
        code: 'PERIOD_SHORT',
        message: periodShortMessage(rep.from, rep.to, periodStart, periodEnd),
        evidence: parsedPeriods.map((p) => fileEvidence(p.file)),
        audience: 'both',
      });
      if (unparsedPeriodFiles.length > 0) {
        completeReasons.push({
          code: 'PERIOD_UNREAD',
          message: periodUnreadMessage(periodStart, periodEnd),
          evidence: unparsedPeriodFiles.map((f) => fileEvidence(f)),
          audience: 'auditor',
        });
      }
    }
  }

  // --- 2. Linked check ---
  const linkedReasons: Reason[] = [];
  let linkedVerdict: Verdict = 'pass';

  // 2a. Entity name check
  const expectedEntity = (docSpec.entityName ?? settings.entityName ?? '').trim();
  if (expectedEntity.length > 0) {
    const normExpected = normalizeEntityName(expectedEntity);
    let entityConfirmed = false;
    let entityWrongFound = false;

    for (const entry of readableFiles) {
      const confirmedEntity = entry.file.confirmedFields?.fields.entityName;
      if (confirmedEntity) {
        const normFound = normalizeEntityName(confirmedEntity);
        if (normFound && entitiesMatch(normFound, normExpected)) {
          entityConfirmed = true;
        } else {
          entityWrongFound = true;
          linkedVerdict = 'fail';
          linkedReasons.push({
            code: 'WRONG_ENTITY',
            message: wrongEntityMessage(confirmedEntity, expectedEntity),
            evidence: [fileEvidence(entry.file)],
            audience: 'both',
          });
        }
        continue;
      }
      if (entityFoundInText(entry.text, normExpected)) {
        entityConfirmed = true;
        continue;
      }
      const labeledHolder = extractLabeledAccountHolder(entry.text);
      if (labeledHolder) {
        const normFound = normalizeEntityName(labeledHolder);
        if (normFound && /[a-z]/.test(normFound) && !entitiesMatch(normFound, normExpected)) {
          entityWrongFound = true;
          linkedVerdict = 'fail';
          linkedReasons.push({
            code: 'WRONG_ENTITY',
            message: wrongEntityMessage(labeledHolder, expectedEntity),
            evidence: [fileEvidence(entry.file)],
            audience: 'both',
          });
        }
      }
    }

    if (!entityConfirmed && !entityWrongFound) {
      linkedVerdict = bumpVerdict(linkedVerdict, 'review');
      linkedReasons.push({
        code: 'ENTITY_UNREAD',
        message: entityUnreadMessage(expectedEntity),
        evidence: [fileEvidence(readableFiles[0].file)],
        audience: 'auditor',
      });
    }
  }

  // 2b. Account reference check
  const expectedRefRaw = docSpec.accountRef?.trim() ?? '';
  const refDigits = expectedRefRaw.replace(/\D/g, '');
  if (refDigits.length > 0) {
    const displayRef = refDigits.length > 4 ? refDigits.slice(-4) : refDigits;
    const minDigits = Math.min(4, refDigits.length);
    let accountConfirmed = false;
    let accountWrongFound = false;

    for (const entry of readableFiles) {
      const confirmedAccount = entry.file.confirmedFields?.fields.accountRef;
      if (confirmedAccount) {
        const confirmedDigits = confirmedAccount.replace(/\D/g, '');
        if (confirmedDigits.length > 0 && digitsMatchRef(confirmedDigits, refDigits)) {
          accountConfirmed = true;
        } else if (confirmedDigits.length > 0) {
          accountWrongFound = true;
          let foundDisplay =
            confirmedDigits.length > 4 ? confirmedDigits.slice(-4) : confirmedDigits;
          let refDisplay = displayRef;
          if (foundDisplay === refDisplay && refDigits.length > 4) {
            refDisplay = refDigits;
            foundDisplay = confirmedDigits.slice(-refDigits.length);
          }
          linkedVerdict = 'fail';
          linkedReasons.push({
            code: 'WRONG_ACCOUNT',
            message: wrongAccountMessage(foundDisplay, refDisplay),
            evidence: [fileEvidence(entry.file)],
            audience: 'both',
          });
        }
        continue;
      }
      if (accountRefFoundInText(entry.text, refDigits)) {
        accountConfirmed = true;
        continue;
      }
      const labeledDigits = extractLabeledAccountDigits(entry.text, minDigits);
      const wrongDigits = labeledDigits.find((d) => !digitsMatchRef(d, refDigits));
      if (wrongDigits) {
        accountWrongFound = true;
        let foundDisplay = wrongDigits.length > 4 ? wrongDigits.slice(-4) : wrongDigits;
        let refDisplay = displayRef;
        if (foundDisplay === refDisplay && refDigits.length > 4) {
          refDisplay = refDigits;
          foundDisplay = wrongDigits.slice(-refDigits.length);
        }
        linkedVerdict = 'fail';
        linkedReasons.push({
          code: 'WRONG_ACCOUNT',
          message: wrongAccountMessage(foundDisplay, refDisplay),
          evidence: [fileEvidence(entry.file)],
          audience: 'both',
        });
      }
    }

    if (!accountConfirmed && !accountWrongFound) {
      linkedVerdict = bumpVerdict(linkedVerdict, 'review');
      linkedReasons.push({
        code: 'ACCOUNT_UNREAD',
        message: accountUnreadMessage(displayRef),
        evidence: [fileEvidence(readableFiles[0].file)],
        audience: 'auditor',
      });
    }
  }

  const results: CheckResult[] = [
    { check: 'complete', verdict: completeVerdict, reasons: completeReasons },
    { check: 'linked', verdict: linkedVerdict, reasons: linkedReasons },
  ];

  const overall = worstVerdict([completeVerdict, linkedVerdict]);

  return { lines: [], results, warnings, overall };
}

export interface DocumentEvidenceSummary {
  entityExpected: string | null;
  entityFound: string | null;
  accountExpected: string | null;
  accountFound: string | null;
  periodExpected: string | null;
  periodFound: string | null;
  pages: number;
}

export function extractDocumentEvidence(
  meta: RequestMeta,
  files: FileRecord[],
  pagesByFile: Record<string, string[]>,
  settings?: Settings | null
): DocumentEvidenceSummary {
  const effectiveFiles = deduplicateActiveFiles(files, []);
  let pages = 0;
  const readableFiles: ReadableFile[] = [];

  for (const file of effectiveFiles) {
    const filePages = pagesByFile[file.attachmentId];
    pages += file.parse?.pageCount ?? filePages?.length ?? 0;
    if (!file.confirmedFields && isFileUnreadable(file, filePages)) {
      continue;
    }
    const textPages = filePages ?? [];
    readableFiles.push({
      file,
      pages: textPages,
      text: textPages.join('\n'),
    });
  }

  const dateOrder: DateOrder = settings?.dateOrder ?? 'DMY';
  const refYear = settings
    ? referenceYearForDocument(meta, settings)
    : Number(
        /^(\d{4})/.exec(
          meta.document?.periodEnd ?? meta.document?.periodStart ?? ''
        )?.[1] ?? new Date().getUTCFullYear()
      );

  const entityExpected =
    (meta.document?.entityName ?? settings?.entityName ?? '').trim() || null;
  let entityFound: string | null = null;
  const confirmedEntityEntry = readableFiles.find((e) => e.file.confirmedFields?.fields.entityName);
  if (confirmedEntityEntry?.file.confirmedFields?.fields.entityName) {
    entityFound = `${confirmedEntityEntry.file.confirmedFields.fields.entityName} (confirmed by auditor)`;
  }
  if (!entityFound && entityExpected) {
    const normExpected = normalizeEntityName(entityExpected);
    if (readableFiles.some((entry) => entityFoundInText(entry.text, normExpected))) {
      entityFound = entityExpected;
    }
  }
  if (!entityFound) {
    for (const entry of readableFiles) {
      const labeled = extractLabeledAccountHolder(entry.text);
      if (labeled) {
        entityFound = labeled;
        break;
      }
    }
  }

  const accountExpected = meta.document?.accountRef?.trim() || null;
  let accountFound: string | null = null;
  const confirmedAccountEntry = readableFiles.find((e) => e.file.confirmedFields?.fields.accountRef);
  if (confirmedAccountEntry?.file.confirmedFields?.fields.accountRef) {
    accountFound = `${confirmedAccountEntry.file.confirmedFields.fields.accountRef} (confirmed by auditor)`;
  }
  const refDigits = (accountExpected ?? '').replace(/\D/g, '');
  if (!accountFound && refDigits.length > 0) {
    if (readableFiles.some((entry) => accountRefFoundInText(entry.text, refDigits))) {
      accountFound = accountExpected;
    }
  }
  if (!accountFound) {
    const minDigits = refDigits.length > 0 ? Math.min(4, refDigits.length) : 4;
    for (const entry of readableFiles) {
      const digits = extractLabeledAccountDigits(entry.text, minDigits);
      if (digits.length > 0) {
        accountFound = digits[0].length > 4 ? digits[0].slice(-4) : digits[0];
        break;
      }
    }
  }

  const periodExpected =
    meta.document?.periodStart && meta.document?.periodEnd
      ? `${meta.document.periodStart} to ${meta.document.periodEnd}`
      : null;

  const intervals: { from: string; to: string }[] = [];
  let usedConfirmedPeriod = false;
  for (const entry of readableFiles) {
    const cf = entry.file.confirmedFields?.fields;
    if (cf?.periodStart && cf?.periodEnd) {
      intervals.push({ from: cf.periodStart, to: cf.periodEnd });
      usedConfirmedPeriod = true;
      continue;
    }
    const period = extractStatementPeriod(entry.text, dateOrder, refYear);
    if (period) {
      intervals.push(period);
    }
  }
  let periodFound: string | null = null;
  if (intervals.length > 0) {
    const merged = mergeIntervals(intervals);
    const range = `${merged[0].from} to ${merged[merged.length - 1].to}`;
    periodFound = usedConfirmedPeriod ? `${range} (confirmed by auditor)` : range;
  }

  return {
    entityExpected,
    entityFound,
    accountExpected,
    accountFound,
    periodExpected,
    periodFound,
    pages,
  };
}
