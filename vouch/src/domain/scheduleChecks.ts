import { classifyFile } from './classify';
import {
  asAtUnreadMessage,
  blankAmountsMessage,
  duplicateFileMessage,
  noReportMessage,
  noScheduleMessage,
  notFoundYetMessage,
  reportRunDateUnreadMessage,
  reportTbMismatchMessage,
  reportTotalUnreadMessage,
  reportUnconfirmedMessage,
  rowCountDiffersMessage,
  scheduleColumnUncertainMessage,
  scheduleUnitsUncertainMessage,
  scheduleReportMismatchMessage,
  scheduleTbMismatchMessage,
  scheduleTotalUnconfirmedMessage,
  scheduleUnconfirmedMessage,
  wrongAsAtMessage,
} from './messages';
import { parseDate } from './parse';
import {
  parseCsvRows,
  summarizeSheet,
  type SheetCandidateColumn,
  type SheetSummary,
} from './sheet';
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
import {
  DATE_TOKEN_RE,
  extractLabeledTotal,
  referenceYearFromSettings,
  scanMoneyTokens,
} from './vouch';

const REPORT_NAME_LINE_RE = /^\s*"?report(?:\s+name)?\s*[:\-,|]/i;
const ENDS_WITH_REPORT_RE = /\breport["'\s,;]*$/i;
const RUN_META_LABEL_RE =
  /^(?:run\s*(?:date|on|at)|report\s+date(?:\s*&\s*time)?|date\s*&\s*time|printed(?:\s+(?:on|at|date))?|generated(?:\s+(?:on|at|date))?|extracted(?:\s+(?:on|at|date))?|exported(?:\s+(?:on|at|date))?|date\s+(?:run|printed|generated|extracted|exported))$/i;
const RUN_DATE_LINE_RE =
  /\b(?:run\s+(?:date|on|at)|report\s+date(?:\s*&\s*time)?|date\s*&\s*time|printed(?:\s+(?:on|at|date))?|generated(?:\s+(?:on|at|date))?|extracted(?:\s+(?:on|at|date))?|exported(?:\s+(?:on|at|date))?|date\s+(?:run|printed|generated|extracted|exported))\s*[:|,\-]?\s*(.*)$/i;

const AS_AT_META_LABEL_RE =
  /^(?:as\s+at|as\s+on|as\s+of|period\s+end(?:ed|ing)?|for\s+the\s+period\s+ended|balance\s+date|cut[\s-]*off\s+date)$/i;
const AS_AT_LINE_RE =
  /\b(?:as\s+at|as\s+on|as\s+of|for\s+the\s+period\s+ended|period\s+end(?:ed|ing)?|balance\s+date|cut[\s-]*off\s+date)\s*[:|,\-–—]?\s*(.*)$/i;

const REPORT_TOTAL_OR_SUBTOTAL_LINE_RE =
  /(?:\b(?:grand\s+total|overall\s+total|report\s+total|net\s+total|sub[\s-]*total|subtotal|total)\b|^\s*(?:closing\s+)?balance\b)/i;
const REPORT_META_LINE_RE =
  /^\s*(?:report(?:\s+(?:name|date(?:\s*&\s*time)?))?|date\s*&\s*time|run\s+(?:date|on|at)|printed(?:\s+(?:on|at|date))?|generated(?:\s+(?:on|at|date))?|extracted(?:\s+(?:on|at|date))?|exported(?:\s+(?:on|at|date))?|as\s+at|as\s+on|as\s+of|period|currency|entity|company|page\s+\d+)\b/i;
const SEPARATOR_LINE_RE = /^[\s\-=_*+|:]+$/;

interface ClassifiedEntry {
  file: FileRecord;
  pages: string[];
  text: string;
  sheet: SheetSummary | null;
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

function amountsMatch(foundMinor: number, expectedMinor: number, toleranceMinor: number): boolean {
  return (
    Math.abs(foundMinor - expectedMinor) <= toleranceMinor ||
    Math.abs(Math.abs(foundMinor) - Math.abs(expectedMinor)) <= toleranceMinor
  );
}

const UNIT_SCALE_FACTORS: readonly { factor: number; word: 'thousands' | 'lakh' | 'millions' }[] = [
  { factor: 1_000, word: 'thousands' },
  { factor: 100_000, word: 'lakh' },
  { factor: 1_000_000, word: 'millions' },
];

function detectUnitScaleFactor(
  a: number,
  b: number,
  toleranceMinor: number
): 'thousands' | 'lakh' | 'millions' | null {
  if (a === 0 || b === 0) return null;
  for (const { factor, word } of UNIT_SCALE_FACTORS) {
    const scaledTol = Math.max(toleranceMinor, toleranceMinor * factor);
    if (
      amountsMatch(a * factor, b, scaledTol) ||
      amountsMatch(b * factor, a, scaledTol)
    ) {
      return word;
    }
  }
  return null;
}

function isXlsxFile(file: FileRecord): boolean {
  const name = file.displayName.toLowerCase();
  const mime = file.mime.toLowerCase();
  return (
    name.endsWith('.xlsx') ||
    name.endsWith('.xls') ||
    name.endsWith('.ods') ||
    mime.includes('spreadsheet') ||
    mime.includes('excel')
  );
}

function isCsvFile(file: FileRecord): boolean {
  const name = file.displayName.toLowerCase();
  const mime = file.mime.toLowerCase();
  return name.endsWith('.csv') || mime === 'text/csv' || mime === 'application/csv';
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
  const hasSheets = Boolean(file.parse.sheets && file.parse.sheets.length > 0);
  if (!hasSheets && (!pages || pages.every((p) => p.trim().length === 0))) {
    return true;
  }
  return false;
}

function hasReportNameHeader(file: FileRecord, text: string): boolean {
  const sheets = file.parse?.sheets ?? [];
  if (sheets.some((s) => s.reportName !== null)) return true;
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length === 0) return false;
  if (ENDS_WITH_REPORT_RE.test(lines[0])) return true;
  return lines.slice(0, 15).some((line) => REPORT_NAME_LINE_RE.test(line));
}

function getPrimarySheet(
  file: FileRecord,
  text: string,
  order: DateOrder
): SheetSummary | null {
  let sheets = file.parse?.sheets;
  if ((!sheets || sheets.length === 0) && isCsvFile(file) && text.trim().length > 0) {
    sheets = [summarizeSheet(parseCsvRows(text), order)];
  }
  if (!sheets || sheets.length === 0) return null;

  return (
    sheets.find(
      (s) =>
        s.headerRow !== null &&
        (s.labelledTotalMinor !== null || s.sumMinor !== null || s.dataRows > 0)
    ) ??
    sheets.find((s) => s.headerRow !== null) ??
    sheets[0]
  );
}

function verifyReportTotal(
  text: string,
  sheet: SheetSummary | null,
  expectedMinor: number,
  toleranceMinor: number
): { status: 'confirmed' | 'mismatch' | 'unread'; foundMinor: number | null } {
  const allTokens = scanMoneyTokens(text);
  for (const tok of allTokens) {
    if (amountsMatch(tok.minor, expectedMinor, toleranceMinor)) {
      return { status: 'confirmed', foundMinor: tok.minor };
    }
  }

  if (sheet) {
    if (
      sheet.labelledTotalMinor !== null &&
      amountsMatch(sheet.labelledTotalMinor, expectedMinor, toleranceMinor)
    ) {
      return { status: 'confirmed', foundMinor: sheet.labelledTotalMinor };
    }
    if (
      sheet.sumMinor !== null &&
      amountsMatch(sheet.sumMinor, expectedMinor, toleranceMinor)
    ) {
      return { status: 'confirmed', foundMinor: sheet.sumMinor };
    }
  }

  const labeled = extractLabeledTotal(text) ?? sheet?.labelledTotalMinor ?? null;
  if (labeled !== null) {
    if (amountsMatch(labeled, expectedMinor, toleranceMinor)) {
      return { status: 'confirmed', foundMinor: labeled };
    }
    return { status: 'mismatch', foundMinor: labeled };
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
  const head = segment.trim().split(/[T\s]+/)[0];
  if (head) {
    return parseDate(head, order, refYear);
  }
  return null;
}


function applyCandidateToSheet(
  sheet: SheetSummary,
  cand: SheetCandidateColumn
): SheetSummary {
  return {
    ...sheet,
    amountColumn: cand.header,
    dataRows: cand.dataRows,
    blankAmountRows: cand.blankAmountRows,
    sumMinor: cand.sumMinor,
    labelledTotalMinor: cand.labelledTotalMinor,
  };
}

function resolveScheduleColumn(
  sheet: SheetSummary | null,
  asAt: string | undefined,
  targetMinor: number | null | undefined,
  toleranceMinor: number
): { resolvedSheet: SheetSummary | null; uncertainColumns: string[] | null } {
  if (!sheet || !sheet.candidateColumns || sheet.candidateColumns.length <= 1) {
    return { resolvedSheet: sheet, uncertainColumns: null };
  }

  let pool = sheet.candidateColumns;

  if (asAt) {
    const yearMatch = /^(\d{4})/.exec(asAt.trim());
    const asAtYear = yearMatch ? Number(yearMatch[1]) : null;
    const nonComparative = pool.filter((c) => {
      if (c.headerDateIso !== null && c.headerDateIso !== asAt) return false;
      if (c.headerYear !== null && asAtYear !== null && c.headerYear !== asAtYear) return false;
      return true;
    });
    if (nonComparative.length === 0) {
      return { resolvedSheet: sheet, uncertainColumns: pool.map((c) => c.header) };
    }
    pool = nonComparative;

    const asAtMatched = pool.filter(
      (c) =>
        (c.headerDateIso !== null && c.headerDateIso === asAt) ||
        (c.headerYear !== null && asAtYear !== null && c.headerYear === asAtYear)
    );
    if (asAtMatched.length > 0) {
      pool = asAtMatched;
    }
  }

  const maxTier = Math.max(...pool.map((c) => c.tier));
  pool = pool.filter((c) => c.tier === maxTier);

  if (pool.length === 1) {
    return { resolvedSheet: applyCandidateToSheet(sheet, pool[0]), uncertainColumns: null };
  }

  if (targetMinor !== null && targetMinor !== undefined) {
    const tying = pool.filter((c) => {
      const total = c.labelledTotalMinor ?? c.sumMinor;
      return total !== null && amountsMatch(total, targetMinor, toleranceMinor);
    });
    if (tying.length === 1) {
      return { resolvedSheet: applyCandidateToSheet(sheet, tying[0]), uncertainColumns: null };
    }
    const unitTying = pool.filter((c) => {
      const total = c.labelledTotalMinor ?? c.sumMinor;
      return total !== null && detectUnitScaleFactor(total, targetMinor, toleranceMinor) !== null;
    });
    if (unitTying.length === 1) {
      return { resolvedSheet: applyCandidateToSheet(sheet, unitTying[0]), uncertainColumns: null };
    }
  }

  return { resolvedSheet: sheet, uncertainColumns: pool.map((c) => c.header) };
}

function hasConfirmedOrLabelledScheduleTotal(entry: ClassifiedEntry): boolean {
  return (
    entry.file.confirmedFields?.fields.total !== undefined ||
    (entry.sheet !== null && entry.sheet.labelledTotalMinor !== null)
  );
}

function getEntryScheduleTotal(entry: ClassifiedEntry | null): number | null {
  if (!entry) return null;
  if (entry.file.confirmedFields?.fields.total !== undefined) {
    return entry.file.confirmedFields.fields.total;
  }
  return entry.sheet ? (entry.sheet.labelledTotalMinor ?? entry.sheet.sumMinor) : null;
}

function verifyEntryReportTotal(
  entry: ClassifiedEntry,
  targetMinor: number,
  toleranceMinor: number
): { status: 'confirmed' | 'mismatch' | 'unread'; foundMinor: number | null } {
  if (entry.file.confirmedFields?.fields.total !== undefined) {
    const confirmedTotal = entry.file.confirmedFields.fields.total;
    if (amountsMatch(confirmedTotal, targetMinor, toleranceMinor)) {
      return { status: 'confirmed', foundMinor: confirmedTotal };
    }
    return { status: 'mismatch', foundMinor: confirmedTotal };
  }
  return verifyReportTotal(entry.text, entry.sheet, targetMinor, toleranceMinor);
}

function hasReportRunDate(
  report: ClassifiedEntry,
  order: DateOrder,
  refYear: number
): boolean {
  if (report.file.confirmedFields?.fields.runDate) {
    return true;
  }
  if (report.sheet?.metaDates.some((m) => RUN_META_LABEL_RE.test(m.label))) {
    return true;
  }

  const lines = report.text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  for (let i = 0; i < lines.length; i += 1) {
    const m = RUN_DATE_LINE_RE.exec(lines[i]);
    if (!m) continue;
    const tail = m[1]?.trim() ?? '';
    if (tail.length > 0 && findFirstValidDate(tail, order, refYear)) {
      return true;
    }
    if (tail.length === 0 && i + 1 < lines.length && findFirstValidDate(lines[i + 1], order, refYear)) {
      return true;
    }
  }

  return false;
}

function textContainsDate(
  text: string,
  targetIso: string,
  order: DateOrder,
  refYear: number
): boolean {
  DATE_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = DATE_TOKEN_RE.exec(text)) !== null) {
    const parsed = parseDate(match[0], order, refYear);
    if (parsed && parsed.iso === targetIso) {
      return true;
    }
  }
  return false;
}

function findLabeledAsAtDate(
  entry: ClassifiedEntry,
  order: DateOrder,
  refYear: number
): { iso: string; ambiguous: boolean; file: FileRecord } | null {
  if (entry.file.confirmedFields?.fields.asAt) {
    return {
      iso: entry.file.confirmedFields.fields.asAt,
      ambiguous: false,
      file: entry.file,
    };
  }
  const sheetMeta = entry.sheet?.metaDates.find((m) =>
    AS_AT_META_LABEL_RE.test(m.label)
  );
  if (sheetMeta) {
    return { iso: sheetMeta.iso, ambiguous: sheetMeta.ambiguous, file: entry.file };
  }

  const lines = entry.text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  for (let i = 0; i < lines.length; i += 1) {
    const m = AS_AT_LINE_RE.exec(lines[i]);
    if (!m) continue;
    const tail = m[1]?.trim() ?? '';
    if (tail.length > 0) {
      const parsed = findFirstValidDate(tail, order, refYear);
      if (parsed) return { ...parsed, file: entry.file };
    } else if (i + 1 < lines.length) {
      const parsed = findFirstValidDate(lines[i + 1], order, refYear);
      if (parsed) return { ...parsed, file: entry.file };
    }
  }

  return null;
}

function matchesExpectedAsAt(
  primarySchedule: ClassifiedEntry | null,
  primaryReport: ClassifiedEntry | null,
  expectedIso: string,
  dateOrder: DateOrder,
  refYear: number
): boolean {
  const schedConfirmedAsAt = primarySchedule?.file.confirmedFields?.fields.asAt;
  const repConfirmedAsAt = primaryReport?.file.confirmedFields?.fields.asAt;
  const foundInScheduleMeta = schedConfirmedAsAt
    ? schedConfirmedAsAt === expectedIso
    : Boolean(primarySchedule?.sheet?.metaDates.some((m) => m.iso === expectedIso));
  const foundInScheduleLabeled = Boolean(
    primarySchedule &&
      findLabeledAsAtDate(primarySchedule, dateOrder, refYear)?.iso === expectedIso
  );
  const foundInReportMeta = repConfirmedAsAt
    ? repConfirmedAsAt === expectedIso
    : Boolean(primaryReport?.sheet?.metaDates.some((m) => m.iso === expectedIso));
  const foundInReportText = repConfirmedAsAt
    ? repConfirmedAsAt === expectedIso
    : Boolean(
        primaryReport &&
          textContainsDate(primaryReport.text, expectedIso, dateOrder, refYear)
      );
  return foundInScheduleMeta || foundInScheduleLabeled || foundInReportMeta || foundInReportText;
}

function countReportDataRows(
  text: string,
  sheet: SheetSummary | null
): number | null {
  if (sheet && sheet.headerRow !== null && sheet.dataRows > 0) {
    return sheet.dataRows;
  }

  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  let count = 0;
  for (const line of lines) {
    if (SEPARATOR_LINE_RE.test(line)) continue;
    if (REPORT_META_LINE_RE.test(line)) continue;
    if (REPORT_TOTAL_OR_SUBTOTAL_LINE_RE.test(line)) continue;

    const moneyTokens = scanMoneyTokens(line).filter((t) => t.looksLikeMoney);
    if (moneyTokens.length > 0) {
      count += 1;
    }
  }

  return count > 0 ? count : null;
}

interface ResolvedScheduleFiles {
  primarySchedule: ClassifiedEntry | null;
  primaryReport: ClassifiedEntry | null;
  unconfirmedReportCandidate: ClassifiedEntry | null;
  unconfirmedScheduleCandidate: ClassifiedEntry | null;
  unreadableFileCount: number;
}

function resolveScheduleAndReport(
  meta: RequestMeta,
  effectiveFiles: FileRecord[],
  pagesByFile: Record<string, string[]>,
  dateOrder: DateOrder,
  toleranceMinor: number,
  refYear: number
): ResolvedScheduleFiles {
  const schedules: ClassifiedEntry[] = [];
  const reports: ClassifiedEntry[] = [];
  const otherReadable: ClassifiedEntry[] = [];
  let unreadableFileCount = 0;

  for (const file of effectiveFiles) {
    const pages = pagesByFile[file.attachmentId];
    if (!file.confirmedFields && isFileUnreadable(file, pages)) {
      unreadableFileCount += 1;
      continue;
    }

    const textPages = pages ?? [];
    const text = textPages.join('\n');
    const sheet = getPrimarySheet(file, text, dateOrder);
    const entry: ClassifiedEntry = { file, pages: textPages, text, sheet };
    const confirmedRole = file.confirmedFields?.fields.role;
    const kind = confirmedRole ?? classifyFile(file, textPages);

    if (kind === 'report' || (!confirmedRole && Boolean(file.confirmedFields?.fields.reportName))) {
      reports.push(entry);
    } else if (kind === 'schedule') {
      schedules.push(entry);
    } else if (!isXlsxFile(file) && hasReportNameHeader(file, text)) {
      // Non-XLSX file with a report-name header but missing run date:
      // treat as report so run-date check produces REPORT_RUN_DATE_UNREAD (review), never NO_REPORT.
      reports.push(entry);
    } else {
      otherReadable.push(entry);
    }
  }

  // If no explicit report was found and multiple schedules exist, a non-XLSX CSV with a reportName is the report.
  if (reports.length === 0 && schedules.length > 1) {
    const csvReportIdx = schedules.findIndex(
      (s) => !isXlsxFile(s.file) && s.sheet?.reportName !== null
    );
    if (csvReportIdx !== -1) {
      reports.push(schedules.splice(csvReportIdx, 1)[0]);
    }
  }

  let primarySchedule = schedules[0] ?? null;
  let primaryReport = reports[0] ?? null;
  let unconfirmedReportCandidate: ClassifiedEntry | null = null;
  let unconfirmedScheduleCandidate: ClassifiedEntry | null = null;

  // Proof rule: if we have a schedule and no classified report, inspect all other readable active files.
  if (primarySchedule && !primaryReport) {
    const candidates = [...schedules.slice(1), ...otherReadable];
    const scheduleTotal = getEntryScheduleTotal(primarySchedule);
    const targetMinor = meta.schedule?.tbAmountMinor ?? scheduleTotal;
    const asAt = meta.schedule?.asAt;

    const promoted = candidates.find((cand) => {
      const hasTargetAmount =
        targetMinor !== null &&
        targetMinor !== undefined &&
        verifyEntryReportTotal(cand, targetMinor, toleranceMinor).status === 'confirmed';
      const hasAsAt = Boolean(
        asAt &&
          (cand.file.confirmedFields?.fields.asAt === asAt ||
            cand.sheet?.metaDates.some((m) => m.iso === asAt) ||
            textContainsDate(cand.text, asAt, dateOrder, refYear))
      );
      return hasTargetAmount || hasAsAt;
    });

    if (promoted) {
      primaryReport = promoted;
    } else if (candidates.length > 0) {
      unconfirmedReportCandidate = candidates[0];
    }
  }

  // Proof rule: if we have a report and no classified schedule, check if another readable active file exists.
  if (!primarySchedule && primaryReport) {
    const candidates = [...reports.slice(1), ...otherReadable];
    const blankScheduleCand = candidates.find(
      (cand) => cand.sheet !== null && cand.sheet.blankAmountRows.length > 0
    );
    if (blankScheduleCand) {
      primarySchedule = blankScheduleCand;
    } else if (
      reports.length > 1 &&
      primaryReport.sheet !== null &&
      primaryReport.sheet.blankAmountRows.length > 0 &&
      isXlsxFile(primaryReport.file)
    ) {
      primarySchedule = primaryReport;
      primaryReport = reports[1];
    } else if (candidates.length > 0) {
      unconfirmedScheduleCandidate = candidates[0];
    }
  }

  return {
    primarySchedule,
    primaryReport,
    unconfirmedReportCandidate,
    unconfirmedScheduleCandidate,
    unreadableFileCount,
  };
}

export function runScheduleChecks(
  meta: RequestMeta,
  files: FileRecord[],
  pagesByFile: Record<string, string[]>,
  settings: Settings
): Pick<CheckRun, 'lines' | 'results' | 'warnings' | 'overall'> {
  const warnings: Reason[] = [];
  const effectiveFiles = deduplicateActiveFiles(files, warnings);
  const refYear = referenceYearFromSettings(settings);

  const {
    primarySchedule,
    primaryReport,
    unconfirmedReportCandidate,
    unconfirmedScheduleCandidate,
    unreadableFileCount,
  } = resolveScheduleAndReport(
    meta,
    effectiveFiles,
    pagesByFile,
    settings.dateOrder,
    settings.amountToleranceMinor,
    refYear
  );

  // --- 1. Source-backed check ---
  const sourceReasons: Reason[] = [];
  let sourceVerdict: Verdict = 'pass';

  if (!primarySchedule && !primaryReport) {
    sourceVerdict = bumpVerdict(sourceVerdict, 'review');
    if (unreadableFileCount > 0) {
      sourceReasons.push({
        code: 'NOT_FOUND_YET',
        message: notFoundYetMessage(unreadableFileCount),
        audience: 'both',
      });
    }
  } else if (primarySchedule && !primaryReport) {
    if (unconfirmedReportCandidate) {
      sourceVerdict = bumpVerdict(sourceVerdict, 'review');
      sourceReasons.push({
        code: 'REPORT_UNCONFIRMED',
        message: reportUnconfirmedMessage(unconfirmedReportCandidate.file.displayName),
        evidence: [fileEvidence(unconfirmedReportCandidate.file)],
        audience: 'auditor',
      });
    } else if (unreadableFileCount > 0) {
      sourceVerdict = bumpVerdict(sourceVerdict, 'review');
      sourceReasons.push({
        code: 'NOT_FOUND_YET',
        message: notFoundYetMessage(unreadableFileCount),
        audience: 'both',
      });
    } else {
      sourceVerdict = 'fail';
      sourceReasons.push({
        code: 'NO_REPORT',
        message: noReportMessage(),
        evidence: [fileEvidence(primarySchedule.file)],
        audience: 'both',
      });
    }
  } else if (!primarySchedule && primaryReport) {
    if (unconfirmedScheduleCandidate) {
      sourceVerdict = bumpVerdict(sourceVerdict, 'review');
      sourceReasons.push({
        code: 'SCHEDULE_UNCONFIRMED',
        message: scheduleUnconfirmedMessage(unconfirmedScheduleCandidate.file.displayName),
        evidence: [fileEvidence(unconfirmedScheduleCandidate.file)],
        audience: 'auditor',
      });
    } else if (unreadableFileCount > 0) {
      sourceVerdict = bumpVerdict(sourceVerdict, 'review');
      sourceReasons.push({
        code: 'NOT_FOUND_YET',
        message: notFoundYetMessage(unreadableFileCount),
        audience: 'both',
      });
    } else {
      sourceVerdict = 'fail';
      sourceReasons.push({
        code: 'NO_SCHEDULE',
        message: noScheduleMessage(),
        evidence: [fileEvidence(primaryReport.file)],
        audience: 'both',
      });
    }
  }

  const tbAmountMinor = meta.schedule?.tbAmountMinor;
  const reportTargetMinor = primaryReport
    ? (primaryReport.file.confirmedFields?.fields.total ??
      extractLabeledTotal(primaryReport.text) ??
      primaryReport.sheet?.labelledTotalMinor ??
      primaryReport.sheet?.sumMinor ??
      null)
    : null;
  const columnTargetMinor = tbAmountMinor !== undefined ? tbAmountMinor : reportTargetMinor;

  let uncertainColumns: string[] | null = null;
  if (primarySchedule && primarySchedule.file.confirmedFields?.fields.total === undefined) {
    const resolution = resolveScheduleColumn(
      primarySchedule.sheet,
      meta.schedule?.asAt,
      columnTargetMinor,
      settings.amountToleranceMinor
    );
    primarySchedule.sheet = resolution.resolvedSheet;
    uncertainColumns = resolution.uncertainColumns;
  }

  const scheduleTotal = getEntryScheduleTotal(primarySchedule);

  if (tbAmountMinor !== undefined) {
    if (primarySchedule) {
      if (uncertainColumns) {
        sourceVerdict = bumpVerdict(sourceVerdict, 'review');
        sourceReasons.push({
          code: 'SCHEDULE_COLUMN_UNCERTAIN',
          message: scheduleColumnUncertainMessage(uncertainColumns, 'TB'),
          evidence: [fileEvidence(primarySchedule.file)],
          audience: 'auditor',
        });
      } else if (scheduleTotal === null) {
        sourceVerdict = bumpVerdict(sourceVerdict, 'review');
      } else if (
        !amountsMatch(scheduleTotal, tbAmountMinor, settings.amountToleranceMinor)
      ) {
        const unitWord = detectUnitScaleFactor(
          scheduleTotal,
          tbAmountMinor,
          settings.amountToleranceMinor
        );
        if (unitWord) {
          sourceVerdict = bumpVerdict(sourceVerdict, 'review');
          sourceReasons.push({
            code: 'SCHEDULE_UNITS_UNCERTAIN',
            message: scheduleUnitsUncertainMessage(unitWord, 'TB'),
            evidence: [fileEvidence(primarySchedule.file)],
            audience: 'auditor',
          });
        } else if (hasConfirmedOrLabelledScheduleTotal(primarySchedule)) {
          sourceVerdict = 'fail';
          sourceReasons.push({
            code: 'SCHEDULE_TB_MISMATCH',
            message: scheduleTbMismatchMessage(scheduleTotal, tbAmountMinor),
            evidence: [fileEvidence(primarySchedule.file)],
            audience: 'both',
          });
        } else {
          sourceVerdict = bumpVerdict(sourceVerdict, 'review');
          sourceReasons.push({
            code: 'SCHEDULE_TOTAL_UNCONFIRMED',
            message: scheduleTotalUnconfirmedMessage(
              scheduleTotal,
              tbAmountMinor,
              'trial balance'
            ),
            evidence: [fileEvidence(primarySchedule.file)],
            audience: 'auditor',
          });
        }
      }
    }

    if (primaryReport) {
      const repCheck = verifyEntryReportTotal(
        primaryReport,
        tbAmountMinor,
        settings.amountToleranceMinor
      );
      if (repCheck.status === 'mismatch' && repCheck.foundMinor !== null) {
        sourceVerdict = 'fail';
        sourceReasons.push({
          code: 'REPORT_TB_MISMATCH',
          message: reportTbMismatchMessage(repCheck.foundMinor, tbAmountMinor),
          evidence: [fileEvidence(primaryReport.file)],
          audience: 'both',
        });
      } else if (repCheck.status === 'unread') {
        sourceVerdict = bumpVerdict(sourceVerdict, 'review');
        sourceReasons.push({
          code: 'REPORT_TOTAL_UNREAD',
          message: reportTotalUnreadMessage(tbAmountMinor),
          evidence: [fileEvidence(primaryReport.file)],
          audience: 'auditor',
        });
      }
    }
  } else if (primarySchedule && primaryReport) {
    if (uncertainColumns) {
      sourceVerdict = bumpVerdict(sourceVerdict, 'review');
      sourceReasons.push({
        code: 'SCHEDULE_COLUMN_UNCERTAIN',
        message: scheduleColumnUncertainMessage(uncertainColumns, 'the report'),
        evidence: [fileEvidence(primarySchedule.file)],
        audience: 'auditor',
      });
    } else if (scheduleTotal === null) {
      sourceVerdict = bumpVerdict(sourceVerdict, 'review');
    } else {
      const repCheck = verifyEntryReportTotal(
        primaryReport,
        scheduleTotal,
        settings.amountToleranceMinor
      );
      if (repCheck.status === 'mismatch' && repCheck.foundMinor !== null) {
        const unitWord = detectUnitScaleFactor(
          scheduleTotal,
          repCheck.foundMinor,
          settings.amountToleranceMinor
        );
        if (unitWord) {
          sourceVerdict = bumpVerdict(sourceVerdict, 'review');
          sourceReasons.push({
            code: 'SCHEDULE_UNITS_UNCERTAIN',
            message: scheduleUnitsUncertainMessage(unitWord, 'report'),
            evidence: [
              fileEvidence(primarySchedule.file),
              fileEvidence(primaryReport.file),
            ],
            audience: 'auditor',
          });
        } else if (hasConfirmedOrLabelledScheduleTotal(primarySchedule)) {
          sourceVerdict = 'fail';
          sourceReasons.push({
            code: 'SCHEDULE_REPORT_MISMATCH',
            message: scheduleReportMismatchMessage(scheduleTotal, repCheck.foundMinor),
            evidence: [
              fileEvidence(primarySchedule.file),
              fileEvidence(primaryReport.file),
            ],
            audience: 'both',
          });
        } else {
          sourceVerdict = bumpVerdict(sourceVerdict, 'review');
          sourceReasons.push({
            code: 'SCHEDULE_TOTAL_UNCONFIRMED',
            message: scheduleTotalUnconfirmedMessage(
              scheduleTotal,
              repCheck.foundMinor,
              'report'
            ),
            evidence: [
              fileEvidence(primarySchedule.file),
              fileEvidence(primaryReport.file),
            ],
            audience: 'auditor',
          });
        }
      } else if (repCheck.status === 'unread') {
        sourceVerdict = bumpVerdict(sourceVerdict, 'review');
        sourceReasons.push({
          code: 'REPORT_TOTAL_UNREAD',
          message: reportTotalUnreadMessage(scheduleTotal),
          evidence: [fileEvidence(primaryReport.file)],
          audience: 'auditor',
        });
      }
    }
  }

  if (primaryReport && !hasReportRunDate(primaryReport, settings.dateOrder, refYear)) {
    sourceVerdict = bumpVerdict(sourceVerdict, 'review');
    sourceReasons.push({
      code: 'REPORT_RUN_DATE_UNREAD',
      message: reportRunDateUnreadMessage(),
      evidence: [fileEvidence(primaryReport.file)],
      audience: 'auditor',
    });
  }

  // --- 2. Complete check ---
  const completeReasons: Reason[] = [];
  let completeVerdict: Verdict = 'pass';

  if (!primarySchedule || !primarySchedule.sheet) {
    completeVerdict = 'review';
  } else {
    const schedSheet = primarySchedule.sheet;
    if (schedSheet.blankAmountRows.length > 0) {
      completeVerdict = 'fail';
      completeReasons.push({
        code: 'BLANK_AMOUNTS',
        message: blankAmountsMessage(schedSheet.blankAmountRows),
        evidence: [fileEvidence(primarySchedule.file)],
        audience: 'both',
      });
    }

    if (primaryReport) {
      const reportRowCount = countReportDataRows(
        primaryReport.text,
        primaryReport.sheet
      );
      if (reportRowCount !== null && reportRowCount >= 2 && schedSheet.dataRows !== reportRowCount) {
        completeVerdict = bumpVerdict(completeVerdict, 'review');
        completeReasons.push({
          code: 'ROW_COUNT_DIFFERS',
          message: rowCountDiffersMessage(schedSheet.dataRows, reportRowCount),
          evidence: [
            fileEvidence(primarySchedule.file),
            fileEvidence(primaryReport.file),
          ],
          audience: 'auditor',
        });
      }
    }
  }

  // --- 3. Linked check ---
  const linkedReasons: Reason[] = [];
  let linkedVerdict: Verdict = 'pass';
  const asAt = meta.schedule?.asAt;

  if (!asAt || (!primarySchedule && !primaryReport)) {
    linkedVerdict = 'review';
  } else {
    const reportAsAt = primaryReport
      ? findLabeledAsAtDate(primaryReport, settings.dateOrder, refYear)
      : null;
    const scheduleAsAt = primarySchedule
      ? findLabeledAsAtDate(primarySchedule, settings.dateOrder, refYear)
      : null;

    const conflictingUnambiguous =
      reportAsAt && !reportAsAt.ambiguous && reportAsAt.iso !== asAt
        ? reportAsAt
        : scheduleAsAt && !scheduleAsAt.ambiguous && scheduleAsAt.iso !== asAt
          ? scheduleAsAt
          : null;

    const conflictingAmbiguous =
      reportAsAt && reportAsAt.ambiguous && reportAsAt.iso !== asAt
        ? reportAsAt
        : scheduleAsAt && scheduleAsAt.ambiguous && scheduleAsAt.iso !== asAt
          ? scheduleAsAt
          : null;

    if (conflictingUnambiguous) {
      linkedVerdict = 'fail';
      linkedReasons.push({
        code: 'WRONG_AS_AT',
        message: wrongAsAtMessage(conflictingUnambiguous.iso, asAt),
        evidence: [fileEvidence(conflictingUnambiguous.file)],
        audience: 'both',
      });
    } else if (conflictingAmbiguous) {
      linkedVerdict = 'review';
      linkedReasons.push({
        code: 'AS_AT_UNREAD',
        message: asAtUnreadMessage(asAt),
        evidence: [fileEvidence(conflictingAmbiguous.file)],
        audience: 'auditor',
      });
    } else if (matchesExpectedAsAt(primarySchedule, primaryReport, asAt, settings.dateOrder, refYear)) {
      linkedVerdict = 'pass';
    } else {
      linkedVerdict = 'review';
      const evFile = primaryReport?.file ?? primarySchedule?.file;
      linkedReasons.push({
        code: 'AS_AT_UNREAD',
        message: asAtUnreadMessage(asAt),
        evidence: evFile ? [fileEvidence(evFile)] : undefined,
        audience: 'auditor',
      });
    }
  }

  const results: CheckResult[] = [
    { check: 'source', verdict: sourceVerdict, reasons: sourceReasons },
    { check: 'complete', verdict: completeVerdict, reasons: completeReasons },
    { check: 'linked', verdict: linkedVerdict, reasons: linkedReasons },
  ];

  const overall = worstVerdict([sourceVerdict, completeVerdict, linkedVerdict]);

  return { lines: [], results, warnings, overall };
}

export interface ScheduleEvidenceSummary {
  scheduleFile: string | null;
  reportFile: string | null;
  scheduleTotalMinor: number | null;
  reportTotalMinor: number | null;
  tbAmountMinor: number | null;
  asAtExpected: string | null;
  asAtFound: string | null;
}

export function extractScheduleEvidence(
  meta: RequestMeta,
  files: FileRecord[],
  pagesByFile: Record<string, string[]>,
  settings?: Settings | null
): ScheduleEvidenceSummary {
  const dateOrder: DateOrder = settings?.dateOrder ?? 'DMY';
  const toleranceMinor = settings?.amountToleranceMinor ?? 0;
  const refYear = settings
    ? referenceYearFromSettings(settings)
    : Number(/^(\d{4})/.exec(meta.schedule?.asAt ?? '')?.[1] ?? new Date().getUTCFullYear());

  const effectiveFiles = deduplicateActiveFiles(files, []);
  const { primarySchedule, primaryReport } = resolveScheduleAndReport(
    meta,
    effectiveFiles,
    pagesByFile,
    dateOrder,
    toleranceMinor,
    refYear
  );

  const tbAmountMinor =
    typeof meta.schedule?.tbAmountMinor === 'number' ? meta.schedule.tbAmountMinor : null;
  if (primarySchedule && primarySchedule.file.confirmedFields?.fields.total === undefined) {
    const repTarget = primaryReport
      ? (primaryReport.file.confirmedFields?.fields.total ??
        extractLabeledTotal(primaryReport.text) ??
        primaryReport.sheet?.labelledTotalMinor ??
        primaryReport.sheet?.sumMinor ??
        null)
      : null;
    const resolution = resolveScheduleColumn(
      primarySchedule.sheet,
      meta.schedule?.asAt,
      tbAmountMinor ?? repTarget,
      toleranceMinor
    );
    primarySchedule.sheet = resolution.resolvedSheet;
  }
  const scheduleTotalMinor = getEntryScheduleTotal(primarySchedule);

  let reportTotalMinor: number | null = null;
  if (primaryReport) {
    if (primaryReport.file.confirmedFields?.fields.total !== undefined) {
      reportTotalMinor = primaryReport.file.confirmedFields.fields.total;
    } else {
      const targetMinor = tbAmountMinor ?? scheduleTotalMinor;
      if (targetMinor !== null) {
        reportTotalMinor = verifyReportTotal(
          primaryReport.text,
          primaryReport.sheet,
          targetMinor,
          toleranceMinor
        ).foundMinor;
      } else {
        reportTotalMinor =
          extractLabeledTotal(primaryReport.text) ??
          primaryReport.sheet?.labelledTotalMinor ??
          primaryReport.sheet?.sumMinor ??
          null;
      }
    }
  }

  const asAtExpected = meta.schedule?.asAt?.trim() || null;
  let asAtFound: string | null = null;
  if (
    asAtExpected &&
    matchesExpectedAsAt(primarySchedule, primaryReport, asAtExpected, dateOrder, refYear)
  ) {
    asAtFound = asAtExpected;
  }
  if (!asAtFound) {
    const labeled =
      (primaryReport ? findLabeledAsAtDate(primaryReport, dateOrder, refYear) : null) ??
      (primarySchedule ? findLabeledAsAtDate(primarySchedule, dateOrder, refYear) : null);
    asAtFound = labeled?.iso ?? null;
  }

  const formatScheduleFileName = (entry: ClassifiedEntry | null): string | null => {
    if (!entry) return null;
    return entry.file.confirmedFields
      ? `${entry.file.displayName} (confirmed by auditor)`
      : entry.file.displayName;
  };

  return {
    scheduleFile: formatScheduleFileName(primarySchedule),
    reportFile: formatScheduleFileName(primaryReport),
    scheduleTotalMinor,
    reportTotalMinor,
    tbAmountMinor,
    asAtExpected,
    asAtFound,
  };
}
