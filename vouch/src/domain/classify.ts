import { parseCsvRows, summarizeSheet } from './sheet';
import type { FileRecord } from './types';

export type FileKind = 'schedule' | 'report' | 'statement' | 'invoice' | 'other';

const REPORT_NAME_LINE_RE = /^\s*"?report(?:\s+name)?\s*[:\-,|]/i;
const ENDS_WITH_REPORT_RE = /\breport["'\s,;]*$/i;
const REPORT_KEYWORD_RE =
  /\b(?:report|ageing|aging|outstanding|receivables?|payables?|ledger|trial\s+balance|register|listing|summary|analysis)\b/i;

const REPORT_DATE_SIGNAL_RE =
  /\b(?:printed|run|generated|report\s+date|as\s+at|as\s+on|as\s+of)\b/i;
const RUN_META_LABEL_RE =
  /^(?:run\s*(?:date|on|at)|printed(?:\s+(?:on|at|date))?|generated(?:\s+(?:on|at|date))?|extracted(?:\s+(?:on|at|date))?|exported(?:\s+(?:on|at|date))?|date\s+(?:run|printed|generated|extracted|exported)|report\s+date(?:\s*&\s*time)?|date\s*&\s*time|as\s+at|as\s+on|as\s+of)$/i;
const STRICT_RUN_DATE_LABEL_RE =
  /^(?:run\s*(?:date|on|at)|printed(?:\s+(?:on|at|date))?|generated(?:\s+(?:on|at|date))?|extracted(?:\s+(?:on|at|date))?|exported(?:\s+(?:on|at|date))?|date\s+(?:run|printed|generated|extracted|exported)|report\s+date(?:\s*&\s*time)?|date\s*&\s*time)$/i;
const STRICT_RUN_DATE_LINE_RE =
  /\b(?:run\s+(?:date|on|at)|printed(?:\s+(?:on|at|date))?|generated(?:\s+(?:on|at|date))?|extracted(?:\s+(?:on|at|date))?|exported(?:\s+(?:on|at|date))?|report\s+date(?:\s*&\s*time)?|date\s*&\s*time)\b/i;

const STATEMENT_WORD_RE = /\bstatement\b/i;
const STATEMENT_BALANCE_RE =
  /\b(?:(?:opening|closing|beginning|ending)\s+balance|balance\s+(?:brought|carried)\s+forward)\b/i;

const LABELED_DOC_NUMBER_RE =
  /\b(?:tax\s+invoice\s*\/\s*bill|credit\s+note|invoice|inv|bill|cn|voucher|receipt)\s*(?:no\.?|number|#)\s*[:|#]?\s*[A-Z0-9][A-Z0-9\-/]*\d[A-Z0-9\-/]*/i;
const STANDALONE_DOC_NUMBER_RE =
  /\b(?:INV|BILL|CN|DN|PO|VCH|DOC)[-/]\d{2,}[A-Z0-9\-/]*/i;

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

function getCsvHeaderRow(file: FileRecord, text: string): number | null {
  const sheets = file.parse?.sheets;
  if (sheets && sheets.length > 0) {
    const withHeader = sheets.find((s) => s.headerRow !== null);
    return withHeader?.headerRow ?? null;
  }
  if (text.trim().length > 0) {
    return summarizeSheet(parseCsvRows(text), 'DMY').headerRow;
  }
  return null;
}

function hasReportMetadata(file: FileRecord, text: string): boolean {
  const rawLines = text.split(/\r?\n/);
  const sheets = file.parse?.sheets ?? [];

  if (isCsvFile(file)) {
    const headerRow = getCsvHeaderRow(file, text);
    const metaLines = (headerRow !== null ? rawLines.slice(0, headerRow - 1) : rawLines)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    if (metaLines.length === 0 && sheets.every((s) => s.reportName === null)) {
      return false;
    }
    const head10 = metaLines.slice(0, 10);
    const hasReportName =
      sheets.some((s) => s.reportName !== null) ||
      head10.some(
        (line) =>
          REPORT_NAME_LINE_RE.test(line) ||
          ENDS_WITH_REPORT_RE.test(line) ||
          REPORT_KEYWORD_RE.test(line)
      );
    if (!hasReportName) return false;

    const hasDateSignal =
      sheets.some((s) => s.metaDates.some((m) => RUN_META_LABEL_RE.test(m.label))) ||
      metaLines.slice(0, 20).some((line) => REPORT_DATE_SIGNAL_RE.test(line));
    return hasDateSignal;
  }

  const lines = rawLines.map((l) => l.trim()).filter((l) => l.length > 0);
  const head10 = lines.slice(0, 10);

  const hasReportName =
    sheets.some((s) => s.reportName !== null) ||
    head10.some(
      (line) =>
        REPORT_NAME_LINE_RE.test(line) ||
        ENDS_WITH_REPORT_RE.test(line) ||
        REPORT_KEYWORD_RE.test(line)
    );

  if (!hasReportName) return false;

  const hasDateSignal =
    sheets.some((s) => s.metaDates.some((m) => RUN_META_LABEL_RE.test(m.label))) ||
    lines.slice(0, 20).some((line) => REPORT_DATE_SIGNAL_RE.test(line)) ||
    lines.slice(-5).some((line) => REPORT_DATE_SIGNAL_RE.test(line));

  return hasDateSignal;
}

function hasHeaderRow(file: FileRecord, text: string): boolean {
  const sheets = file.parse?.sheets;
  if (sheets && sheets.length > 0) {
    return sheets.some((s) => s.headerRow !== null);
  }
  if (isCsvFile(file) && text.trim().length > 0) {
    return summarizeSheet(parseCsvRows(text), 'DMY').headerRow !== null;
  }
  return false;
}

export function classifyFile(file: FileRecord, textPages: string[]): FileKind {
  const fullText = textPages.join('\n');

  // 1. XLSX with explicit report-name row + run-date row -> report; otherwise XLSX with a header row -> schedule
  if (isXlsxFile(file)) {
    const sheets = file.parse?.sheets ?? [];
    const lines = fullText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    const hasExplicitReportName =
      sheets.some((s) => s.reportName !== null) ||
      lines.slice(0, 10).some((line) => REPORT_NAME_LINE_RE.test(line));
    const hasRunDateRow =
      sheets.some((s) => s.metaDates.some((m) => STRICT_RUN_DATE_LABEL_RE.test(m.label))) ||
      lines.slice(0, 15).some((line) => STRICT_RUN_DATE_LINE_RE.test(line));
    if (hasExplicitReportName && hasRunDateRow) {
      return 'report';
    }
    if (hasHeaderRow(file, fullText)) {
      return 'schedule';
    }
  }

  // 2. Text with "statement" and an opening/closing balance -> statement (before report so statements with "summary"/"as at" stay statement)
  if (STATEMENT_WORD_RE.test(fullText) && STATEMENT_BALANCE_RE.test(fullText)) {
    return 'statement';
  }

  // 3. Non-XLSX (PDF/CSV/TXT) with report-name signal and date signal -> report
  if (!isXlsxFile(file) && hasReportMetadata(file, fullText)) {
    return 'report';
  }

  // 4. CSV without report metadata, with a header row -> schedule
  if (isCsvFile(file) && hasHeaderRow(file, fullText)) {
    return 'schedule';
  }

  // 5. Otherwise invoice if it has a doc-number-like token, else other
  if (
    file.parse?.docs?.some((d) => d.docNumber !== null) ||
    LABELED_DOC_NUMBER_RE.test(fullText) ||
    STANDALONE_DOC_NUMBER_RE.test(fullText)
  ) {
    return 'invoice';
  }

  return 'other';
}
