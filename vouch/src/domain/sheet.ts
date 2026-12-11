import * as XLSX from 'xlsx';
import { parseAmount, parseDate } from './parse';
import { DATE_TOKEN_RE } from './vouch';
import type { DateOrder } from './types';

export interface SheetMetaDate {
  label: string;
  iso: string;
  ambiguous: boolean;
}

export interface SheetSummary {
  name: string;
  headerRow: number | null;
  amountColumn: string | null;
  dataRows: number;
  blankAmountRows: number[];
  sumMinor: number | null;
  labelledTotalMinor: number | null;
  metaDates: SheetMetaDate[];
  reportName: string | null;
}

export const MAX_TEXT_PAGE_CHARS = 6000;

const AMOUNT_HEADER_RE =
  /^(?:closing\s+balance|opening\s+balance|outstanding(?:\s+balance|\s+amount)?|balance(?:\s+due)?|amount(?:\s+due)?|net(?:\s+amount|\s+balance|\s+total)?|grand\s+total|total(?:\s+amount|\s+balance|\s+due)?)$/i;

const EXPLICIT_GRAND_TOTAL_RE =
  /^(?:grand\s+total|overall\s+total|report\s+total)\s*:?$/i;

const GRAND_TOTAL_RE =
  /^(?:grand\s+total|overall\s+total|report\s+total|net\s+total|total(?:\s+(?:outstanding|balance|amount|receivables|payables|ar|ap|due))?)\s*:?$/i;

const FIRST_CELL_TOTAL_RE =
  /^(?:grand\s+total|overall\s+total|report\s+total|net\s+total|sub[\s-]*total|subtotal|total)\s*:?$/i;

const ANY_CELL_SUBTOTAL_RE = /\b(?:sub[\s-]*total|subtotal)\b/i;
const ANY_CELL_EXACT_TOTAL_RE =
  /^(?:grand\s+total|sub[\s-]*total|subtotal|total)\s*:?$/i;
const ANY_CELL_SUFFIX_TOTAL_RE = /\btotal\s*[:\-]?$/i;
const ANY_CELL_PREFIX_TOTAL_RE = /^total\s*[:\-]/i;

const REPORT_LABEL_INLINE_RE = /^report(?:\s+name)?\s*[:\-]\s*(.+)$/i;
const REPORT_LABEL_ONLY_RE = /^report(?:\s+name)?\s*:?$/i;
const ENDS_WITH_REPORT_RE = /\breport$/i;

const DATE_LABEL_ONLY_RE =
  /^(?:as\s+at|as\s+on|as\s+of|run\s+date|printed(?:\s+(?:on|date))?|generated(?:\s+(?:on|date))?|report\s+date|period\s+(?:end|start)|date|prepared(?:\s+(?:on|date))?|exported(?:\s+(?:on|date))?|for\s+the\s+period\s+ended)\s*:?$/i;

const INLINE_AS_AT_RE =
  /\b(as\s+at|as\s+on|as\s+of|for\s+the\s+period\s+ended|period\s+end(?:ed|ing)?)\s*[:\-–—,]?\s*(.+)$/i;

const INLINE_LABEL_VALUE_RE = /^([A-Za-z][A-Za-z0-9\s/\-]{1,40}?)\s*:\s*(.+)$/;
const EXCEL_SERIAL_RE = /^\d{5}(?:\.\d+)?$/;

export function excelSerialToIso(serial: number): string | null {
  if (!Number.isFinite(serial) || serial < 1 || serial > 2958465) {
    return null;
  }
  const days = Math.floor(serial);
  // Excel's 1900 date system erroneously treats 1900 as a leap year (serial 60 = 1900-02-29).
  const epoch = days >= 60 ? Date.UTC(1899, 11, 30) : Date.UTC(1899, 11, 31);
  const d = new Date(epoch + days * 86_400_000);
  if (Number.isNaN(d.getTime())) return null;
  const year = String(d.getUTCFullYear()).padStart(4, '0');
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function parseMetaDateValue(
  raw: string,
  order: DateOrder
): { iso: string; ambiguous: boolean } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const direct = parseDate(trimmed, order);
  if (direct) return direct;

  // Handle date + time (e.g. "05/01/2027 14:30:00" or "2027-01-05T14:30:00Z")
  const datePart = trimmed.split(/[T\s]+/)[0];
  if (datePart && datePart !== trimmed) {
    const parsedPart = parseDate(datePart, order);
    if (parsedPart) return parsedPart;
  }

  // Handle Excel serial date (plausible modern range ~1954-2099 so years like 2026 aren't misread)
  if (EXCEL_SERIAL_RE.test(trimmed)) {
    const num = Number(trimmed);
    if (num >= 20000 && num <= 73050) {
      const iso = excelSerialToIso(num);
      if (iso) return { iso, ambiguous: false };
    }
  }

  return null;
}

function isAmountHeaderCell(cell: string): boolean {
  const normalized = cell
    .trim()
    .replace(/\s*\([^)]*\)\s*$/g, '')
    .replace(/:$/, '')
    .trim();
  if (!normalized) return false;
  return AMOUNT_HEADER_RE.test(normalized);
}

function firstNonEmptyCell(row: string[]): string {
  for (const cell of row) {
    const t = cell.trim();
    if (t) return t;
  }
  return '';
}

function isRowEmpty(row: string[]): boolean {
  return row.every((cell) => cell.trim() === '');
}

function isExplicitGrandTotalRow(row: string[]): boolean {
  const first = firstNonEmptyCell(row);
  return first !== '' && EXPLICIT_GRAND_TOTAL_RE.test(first);
}

function isGrandTotalRow(row: string[]): boolean {
  const first = firstNonEmptyCell(row);
  return first !== '' && GRAND_TOTAL_RE.test(first);
}

function isSubtotalOrTotalRow(row: string[], amountColIdx: number): boolean {
  const first = firstNonEmptyCell(row);
  if (first && FIRST_CELL_TOTAL_RE.test(first)) {
    return true;
  }
  for (let c = 0; c < row.length; c += 1) {
    if (c === amountColIdx) continue;
    const v = (row[c] ?? '').trim();
    if (!v) continue;
    if (
      ANY_CELL_EXACT_TOTAL_RE.test(v) ||
      ANY_CELL_SUBTOTAL_RE.test(v) ||
      ANY_CELL_SUFFIX_TOTAL_RE.test(v) ||
      ANY_CELL_PREFIX_TOTAL_RE.test(v)
    ) {
      return true;
    }
  }
  return false;
}

function extractMetaFromRows(
  rows: string[][],
  limit: number,
  order: DateOrder
): { reportName: string | null; metaDates: SheetMetaDate[] } {
  let reportName: string | null = null;
  const metaDates: SheetMetaDate[] = [];
  let seenFirstNonEmptyRow = false;

  const end = Math.min(limit, rows.length);
  for (let r = 0; r < end; r += 1) {
    const row = rows[r];
    const nonEmpty: { idx: number; text: string }[] = [];
    for (let c = 0; c < row.length; c += 1) {
      const text = (row[c] ?? '').trim();
      if (text) nonEmpty.push({ idx: c, text });
    }
    if (nonEmpty.length === 0) continue;

    if (!reportName) {
      const firstText = nonEmpty[0].text;
      const inlineMatch = REPORT_LABEL_INLINE_RE.exec(firstText);
      if (inlineMatch?.[1]) {
        reportName = inlineMatch[1].trim();
      } else if (REPORT_LABEL_ONLY_RE.test(firstText) && nonEmpty.length >= 2) {
        reportName = nonEmpty[1].text;
      } else if (!seenFirstNonEmptyRow && ENDS_WITH_REPORT_RE.test(firstText)) {
        reportName = firstText;
      }
    }
    seenFirstNonEmptyRow = true;

    for (let i = 0; i < nonEmpty.length; i += 1) {
      const { text } = nonEmpty[i];
      const inline = INLINE_LABEL_VALUE_RE.exec(text);
      if (inline) {
        const label = inline[1].trim();
        const val = inline[2].trim();
        const parsed = parseMetaDateValue(val, order);
        if (parsed) {
          metaDates.push({ label, iso: parsed.iso, ambiguous: parsed.ambiguous });
          continue;
        }
      }

      if (DATE_LABEL_ONLY_RE.test(text) && i + 1 < nonEmpty.length) {
        const label = text.replace(/:\s*$/, '').trim();
        const val = nonEmpty[i + 1].text;
        const parsed = parseMetaDateValue(val, order);
        if (parsed) {
          metaDates.push({ label, iso: parsed.iso, ambiguous: parsed.ambiguous });
          i += 1;
          continue;
        }
      }

      const inlineAsAt = INLINE_AS_AT_RE.exec(text);
      if (inlineAsAt) {
        const label = inlineAsAt[1].trim().toLowerCase();
        const tail = inlineAsAt[2].trim();
        let parsed = parseMetaDateValue(tail, order);
        if (!parsed) {
          DATE_TOKEN_RE.lastIndex = 0;
          let tok: RegExpExecArray | null;
          while ((tok = DATE_TOKEN_RE.exec(tail)) !== null) {
            const candidate = parseDate(tok[0], order);
            if (candidate) {
              parsed = candidate;
              break;
            }
          }
        }
        if (parsed) {
          metaDates.push({ label, iso: parsed.iso, ambiguous: parsed.ambiguous });
        }
      }
    }
  }

  return { reportName, metaDates };
}

export function summarizeSheet(
  rows: string[][],
  order: DateOrder,
  name = 'Sheet1'
): SheetSummary {
  let headerRowIndex = -1;
  let amountColIdx = -1;

  for (let r = 0; r < rows.length; r += 1) {
    const row = rows[r];
    let chosenCol = -1;
    let nonEmptyNonNumericCount = 0;
    let totalNonEmptyCount = 0;

    for (let c = 0; c < row.length; c += 1) {
      const cell = (row[c] ?? '').trim();
      if (!cell) continue;
      totalNonEmptyCount += 1;
      if (isAmountHeaderCell(cell)) {
        chosenCol = c;
      } else if (parseAmount(cell) === null) {
        nonEmptyNonNumericCount += 1;
      }
    }

    if (chosenCol !== -1 && totalNonEmptyCount >= 2 && nonEmptyNonNumericCount >= 1) {
      headerRowIndex = r;
      amountColIdx = chosenCol;
      break;
    }
  }

  const metaLimit = headerRowIndex !== -1 ? headerRowIndex : Math.min(10, rows.length);
  const { reportName, metaDates } = extractMetaFromRows(rows, metaLimit, order);

  if (headerRowIndex === -1 || amountColIdx === -1) {
    return {
      name,
      headerRow: null,
      amountColumn: null,
      dataRows: 0,
      blankAmountRows: [],
      sumMinor: null,
      labelledTotalMinor: null,
      metaDates,
      reportName,
    };
  }

  let lastExplicitGrandIdx = -1;
  let lastAnyGrandIdx = -1;

  for (let r = headerRowIndex + 1; r < rows.length; r += 1) {
    const row = rows[r];
    if (isRowEmpty(row)) continue;
    const amt = parseAmount(row[amountColIdx] ?? '');
    if (amt === null) continue;
    if (isExplicitGrandTotalRow(row)) {
      lastExplicitGrandIdx = r;
    }
    if (isGrandTotalRow(row)) {
      lastAnyGrandIdx = r;
    }
  }

  const grandTotalIdx =
    lastExplicitGrandIdx !== -1 ? lastExplicitGrandIdx : lastAnyGrandIdx;
  const labelledTotalMinor =
    grandTotalIdx !== -1 ? parseAmount(rows[grandTotalIdx][amountColIdx] ?? '') : null;

  const dataEnd = grandTotalIdx !== -1 ? grandTotalIdx : rows.length;
  let dataRows = 0;
  let sum = 0;
  let parsedCount = 0;
  const blankAmountRows: number[] = [];

  for (let r = headerRowIndex + 1; r < dataEnd; r += 1) {
    const row = rows[r];
    if (isRowEmpty(row)) continue;
    if (isSubtotalOrTotalRow(row, amountColIdx)) continue;

    dataRows += 1;
    const rawAmt = (row[amountColIdx] ?? '').trim();
    if (rawAmt === '') {
      blankAmountRows.push(r + 1);
      continue;
    }
    const parsed = parseAmount(rawAmt);
    if (parsed !== null) {
      sum += parsed;
      parsedCount += 1;
    }
  }

  return {
    name,
    headerRow: headerRowIndex + 1,
    amountColumn: (rows[headerRowIndex][amountColIdx] ?? '').trim(),
    dataRows,
    blankAmountRows,
    sumMinor: parsedCount > 0 ? sum : null,
    labelledTotalMinor,
    metaDates,
    reportName,
  };
}

export function parseCsvRows(text: string): string[][] {
  const input = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  if (input.length === 0) return [];

  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (input[i + 1] === '\n') {
        i += 1;
      }
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows;
}

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function rowsToCsv(rows: string[][]): string {
  return rows.map((row) => row.map(escapeCsvCell).join(',')).join('\n');
}

export function chunkTextPages(
  text: string,
  maxChars = MAX_TEXT_PAGE_CHARS
): string[] {
  const cleaned = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  if (cleaned.length === 0) return [];

  const lines = cleaned.split(/\r?\n/);
  const pages: string[] = [];
  let current = '';

  const pushLine = (line: string): void => {
    if (line.length > maxChars) {
      if (current.length > 0) {
        pages.push(current);
        current = '';
      }
      for (let i = 0; i < line.length; i += maxChars) {
        pages.push(line.slice(i, i + maxChars));
      }
      return;
    }

    if (current.length === 0) {
      current = line;
    } else if (current.length + 1 + line.length <= maxChars) {
      current = `${current}\n${line}`;
    } else {
      pages.push(current);
      current = line;
    }
  };

  for (const line of lines) {
    pushLine(line);
  }
  if (current.length > 0) {
    pages.push(current);
  }

  return pages;
}

function formatUtcDate(d: Date): string {
  const y = String(d.getUTCFullYear()).padStart(4, '0');
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function isDateFormat(z: string | number | undefined): boolean {
  if (z === undefined || z === null) return false;
  const fmt = String(z);
  if (!fmt || fmt.toLowerCase() === 'general') return false;
  try {
    return XLSX.SSF.is_date(fmt);
  } catch {
    return false;
  }
}

function worksheetToRows(ws: XLSX.WorkSheet): string[][] {
  const ref = ws['!ref'];
  if (!ref) return [];
  const range = XLSX.utils.decode_range(ref);
  const rows: string[][] = [];

  for (let r = 0; r <= range.e.r; r += 1) {
    const row: string[] = [];
    for (let c = 0; c <= range.e.c; c += 1) {
      const addr = XLSX.utils.encode_cell({ r, c });
      const cell = ws[addr] as XLSX.CellObject | undefined;
      if (!cell || cell.v === undefined || cell.v === null) {
        row.push('');
      } else if (cell.t === 'd' && cell.v instanceof Date) {
        row.push(formatUtcDate(cell.v));
      } else if (cell.t === 'n' && typeof cell.v === 'number') {
        if (isDateFormat(cell.z)) {
          row.push(excelSerialToIso(cell.v) ?? String(cell.v));
        } else {
          row.push(String(cell.v));
        }
      } else if (cell.t === 's') {
        row.push(String(cell.v));
      } else if (cell.t === 'b') {
        row.push(cell.v ? 'TRUE' : 'FALSE');
      } else {
        row.push(cell.w !== undefined ? String(cell.w) : String(cell.v));
      }
    }
    rows.push(row);
  }

  return rows;
}

function isCsvFormat(mimeOrName: string, buf: Uint8Array): boolean {
  const lower = mimeOrName.toLowerCase();
  if (lower.endsWith('.csv') || lower.includes('text/csv') || lower.includes('application/csv')) {
    return true;
  }
  if (
    lower.endsWith('.xlsx') ||
    lower.endsWith('.xls') ||
    lower.endsWith('.ods') ||
    lower.includes('spreadsheet') ||
    lower.includes('excel')
  ) {
    return false;
  }
  // Fallback: ZIP magic bytes PK\x03\x04 indicate XLSX/ODS, OLE magic \xD0\xCF indicates XLS.
  if (buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) {
    return false;
  }
  if (buf.length >= 2 && buf[0] === 0xd0 && buf[1] === 0xcf) {
    return false;
  }
  return true;
}

export function parseSpreadsheetBuffer(
  buf: Uint8Array,
  mimeOrName: string,
  order: DateOrder
): { sheets: SheetSummary[]; textPages: string[] } {
  if (isCsvFormat(mimeOrName, buf)) {
    const rawText = new TextDecoder('utf-8').decode(buf);
    const rows = parseCsvRows(rawText);
    const summary = summarizeSheet(rows, order, 'Sheet1');
    const textPages = chunkTextPages(rawText);
    return { sheets: [summary], textPages };
  }

  const wb = XLSX.read(buf, { type: 'array', cellNF: true });
  const sheets: SheetSummary[] = [];
  const textPages: string[] = [];

  for (const sheetName of wb.SheetNames) {
    const ws = wb.Sheets[sheetName];
    if (!ws) continue;
    const rows = worksheetToRows(ws);
    sheets.push(summarizeSheet(rows, order, sheetName));
    const csvText = rowsToCsv(rows);
    textPages.push(...chunkTextPages(csvText));
  }

  return { sheets, textPages };
}
