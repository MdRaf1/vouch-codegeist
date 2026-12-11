import { parseCsvRows, summarizeSheet } from './sheet';
import type { FileRecord } from './types';

export type FileKind = 'schedule' | 'report' | 'statement' | 'invoice' | 'other';

const REPORT_NAME_LINE_RE = /^\s*"?report(?:\s+name)?\s*[:\-,]/i;
const ENDS_WITH_REPORT_RE = /\breport["'\s,;]*$/i;
const RUN_PRINTED_GENERATED_RE =
  /\b(?:run\s+date|printed(?:\s+(?:on|date))?|generated(?:\s+(?:on|date))?|date\s+(?:run|printed|generated))\b/i;
const RUN_META_LABEL_RE =
  /^(?:run\s*date|printed(?:\s+(?:on|date))?|generated(?:\s+(?:on|date))?|date\s+(?:run|printed|generated))$/i;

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

function hasReportMetadata(file: FileRecord, text: string): boolean {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  const sheets = file.parse?.sheets ?? [];
  const hasReportName =
    sheets.some((s) => s.reportName !== null) ||
    (lines.length > 0 && ENDS_WITH_REPORT_RE.test(lines[0])) ||
    lines.slice(0, 15).some((line) => REPORT_NAME_LINE_RE.test(line));

  if (!hasReportName) return false;

  const hasRunDate =
    sheets.some((s) => s.metaDates.some((m) => RUN_META_LABEL_RE.test(m.label))) ||
    lines.slice(0, 20).some((line) => RUN_PRINTED_GENERATED_RE.test(line));

  return hasRunDate;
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

  // 1. PDF/CSV (or text) with a report-name line and a run/printed/generated date -> report
  if (!isXlsxFile(file) && hasReportMetadata(file, fullText)) {
    return 'report';
  }

  // 2. XLSX, or CSV without report metadata, with a header row -> schedule
  if ((isXlsxFile(file) || isCsvFile(file)) && hasHeaderRow(file, fullText)) {
    return 'schedule';
  }

  // 3. Text with "statement" and an opening/closing balance -> statement
  if (STATEMENT_WORD_RE.test(fullText) && STATEMENT_BALANCE_RE.test(fullText)) {
    return 'statement';
  }

  // 4. Otherwise invoice if it has a doc-number-like token, else other
  if (
    file.parse?.docs?.some((d) => d.docNumber !== null) ||
    LABELED_DOC_NUMBER_RE.test(fullText) ||
    STANDALONE_DOC_NUMBER_RE.test(fullText)
  ) {
    return 'invoice';
  }

  return 'other';
}
