import { parseAmount, parseDate } from './parse';
import type { DateOrder, RequestKind } from './types';

export interface ImportRow {
  row: number;
  ref: string;
  area: string;
  kind: RequestKind;
  title: string;
  dueDate?: string;
  owner?: string;
  schedule?: { asAt: string; tbAmountMinor?: number };
  document?: {
    accountRef?: string;
    periodStart: string;
    periodEnd: string;
    monthly: boolean;
  };
}

export interface ImportLine {
  row: number;
  ref: string;
  id: string;
  docNumber: string;
  date: string;
  amountMinor: number;
  counterparty?: string;
}

export interface ImportError {
  row: number;
  message: string;
}

export interface ParseRequestListResult {
  requests: ImportRow[];
  lines: ImportLine[];
  errors: ImportError[];
}

type CanonicalColumn =
  | 'ref'
  | 'area'
  | 'kind'
  | 'title'
  | 'due'
  | 'owner'
  | 'as_at'
  | 'tb_amount'
  | 'account'
  | 'period_start'
  | 'period_end'
  | 'monthly'
  | 'line'
  | 'doc_number'
  | 'date'
  | 'amount'
  | 'counterparty';

const HEADER_SYNONYMS: Record<string, CanonicalColumn> = {
  ref: 'ref',
  reference: 'ref',
  pbc: 'ref',
  area: 'area',
  'audit area': 'area',
  audit_area: 'area',
  kind: 'kind',
  type: 'kind',
  title: 'title',
  description: 'title',
  request: 'title',
  due: 'due',
  'due date': 'due',
  due_date: 'due',
  owner: 'owner',
  as_at: 'as_at',
  'as at': 'as_at',
  tb_amount: 'tb_amount',
  'tb amount': 'tb_amount',
  'trial balance': 'tb_amount',
  trial_balance: 'tb_amount',
  account: 'account',
  'account ref': 'account',
  account_ref: 'account',
  period_start: 'period_start',
  'period start': 'period_start',
  period_end: 'period_end',
  'period end': 'period_end',
  monthly: 'monthly',
  line: 'line',
  'line id': 'line',
  line_id: 'line',
  doc_number: 'doc_number',
  'doc number': 'doc_number',
  date: 'date',
  amount: 'amount',
  counterparty: 'counterparty',
};

const VALID_KINDS = new Set(['sample', 'schedule', 'document', 'line']);

function normalizeHeader(raw: string): string {
  return raw
    .replace(/^﻿/, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function detectDelimiter(text: string): '\t' | ',' {
  let inQuotes = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          i += 1;
        } else {
          inQuotes = false;
        }
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === '\t') {
      return '\t';
    } else if (ch === '\n' || ch === '\r') {
      break;
    }
  }
  return ',';
}

function parseDelimited(text: string, delimiter: '\t' | ','): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  let atCellStart = true;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (atCellStart && ch === '"') {
      inQuotes = true;
      atCellStart = false;
      continue;
    }

    if (ch === delimiter) {
      row.push(cell);
      cell = '';
      atCellStart = true;
      continue;
    }

    if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') {
        i += 1;
      }
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      atCellStart = true;
      continue;
    }

    cell += ch;
    atCellStart = false;
  }

  if (row.length > 0 || cell.length > 0) {
    row.push(cell);
    rows.push(row);
  }

  return rows;
}

function isBlankRow(cells: string[]): boolean {
  return cells.every((c) => c.trim() === '');
}

function parseMonthly(raw: string): boolean | null {
  const norm = raw.trim().toLowerCase();
  if (!norm || norm === 'no' || norm === 'n' || norm === 'false' || norm === '0') {
    return false;
  }
  if (norm === 'yes' || norm === 'y' || norm === 'true' || norm === '1') {
    return true;
  }
  return null;
}

export function parseRequestList(text: string, order: DateOrder): ParseRequestListResult {
  if (!text || text.trim() === '') {
    return { requests: [], lines: [], errors: [] };
  }

  const delimiter = detectDelimiter(text);
  const rawRows = parseDelimited(text, delimiter);
  if (rawRows.length === 0 || isBlankRow(rawRows[0])) {
    return { requests: [], lines: [], errors: [] };
  }

  const headerRow = rawRows[0];
  const colIndex = new Map<CanonicalColumn, number>();
  for (let i = 0; i < headerRow.length; i += 1) {
    const canonical = HEADER_SYNONYMS[normalizeHeader(headerRow[i])];
    if (canonical && !colIndex.has(canonical)) {
      colIndex.set(canonical, i);
    }
  }

  const errors: ImportError[] = [];
  const missingHeaders: string[] = [];
  if (!colIndex.has('ref')) missingHeaders.push('ref');
  if (!colIndex.has('kind')) missingHeaders.push('kind');
  if (missingHeaders.length > 0) {
    errors.push({
      row: 1,
      message: `Row 1: missing required header column(s): ${missingHeaders.join(', ')}`,
    });
    return { requests: [], lines: [], errors };
  }

  const getCell = (cells: string[], col: CanonicalColumn): string => {
    const idx = colIndex.get(col);
    if (idx === undefined || idx >= cells.length) {
      return '';
    }
    return cells[idx];
  };

  const requests: ImportRow[] = [];
  const pendingLines: ImportLine[] = [];
  const seenRequestRefs = new Map<string, RequestKind>();
  const lineCountByRef = new Map<string, number>();

  for (let i = 1; i < rawRows.length; i += 1) {
    const cells = rawRows[i];
    if (isBlankRow(cells)) {
      continue;
    }

    const rowNum = i + 1;
    const kindRaw = getCell(cells, 'kind').trim().toLowerCase();
    if (!VALID_KINDS.has(kindRaw)) {
      errors.push({
        row: rowNum,
        message: `Row ${rowNum}: kind must be sample, schedule, document or line`,
      });
      continue;
    }

    const ref = getCell(cells, 'ref').trim();
    if (!ref) {
      errors.push({
        row: rowNum,
        message: `Row ${rowNum}: ref is required`,
      });
      continue;
    }

    if (kindRaw === 'line') {
      let rowHasError = false;
      const docNumber = getCell(cells, 'doc_number').trim();
      if (!docNumber) {
        errors.push({ row: rowNum, message: `Row ${rowNum}: doc_number is required` });
        rowHasError = true;
      }

      const dateRaw = getCell(cells, 'date').trim();
      const parsedDate = dateRaw ? parseDate(dateRaw, order) : null;
      if (!dateRaw) {
        errors.push({ row: rowNum, message: `Row ${rowNum}: date is required` });
        rowHasError = true;
      } else if (!parsedDate) {
        errors.push({ row: rowNum, message: `Row ${rowNum}: invalid date "${dateRaw}"` });
        rowHasError = true;
      }

      const amountRaw = getCell(cells, 'amount').trim();
      const parsedAmount = amountRaw ? parseAmount(amountRaw) : null;
      if (!amountRaw) {
        errors.push({ row: rowNum, message: `Row ${rowNum}: amount is required` });
        rowHasError = true;
      } else if (parsedAmount === null) {
        errors.push({ row: rowNum, message: `Row ${rowNum}: invalid amount "${amountRaw}"` });
        rowHasError = true;
      }

      const nextIdx = (lineCountByRef.get(ref) ?? 0) + 1;
      lineCountByRef.set(ref, nextIdx);
      const lineId = getCell(cells, 'line').trim() || `L-${nextIdx}`;
      const counterparty = getCell(cells, 'counterparty').trim() || undefined;

      if (!rowHasError && parsedDate && parsedAmount !== null) {
        pendingLines.push({
          row: rowNum,
          ref,
          id: lineId,
          docNumber,
          date: parsedDate.iso,
          amountMinor: parsedAmount,
          ...(counterparty ? { counterparty } : {}),
        });
      }
      continue;
    }

    const kind = kindRaw as RequestKind;
    let rowHasError = false;

    if (seenRequestRefs.has(ref)) {
      errors.push({ row: rowNum, message: `Row ${rowNum}: duplicate ref "${ref}"` });
      rowHasError = true;
    } else {
      seenRequestRefs.set(ref, kind);
    }

    const title = getCell(cells, 'title').trim();
    if (!title) {
      errors.push({ row: rowNum, message: `Row ${rowNum}: title is required` });
      rowHasError = true;
    }

    const area = getCell(cells, 'area').trim();
    const owner = getCell(cells, 'owner').trim() || undefined;

    const dueRaw = getCell(cells, 'due').trim();
    let dueDate: string | undefined;
    if (dueRaw) {
      const parsedDue = parseDate(dueRaw, order);
      if (!parsedDue) {
        errors.push({ row: rowNum, message: `Row ${rowNum}: invalid due date "${dueRaw}"` });
        rowHasError = true;
      } else {
        dueDate = parsedDue.iso;
      }
    }

    let schedule: ImportRow['schedule'];
    if (kind === 'schedule') {
      const asAtRaw = getCell(cells, 'as_at').trim();
      let asAt = '';
      if (asAtRaw) {
        const parsedAsAt = parseDate(asAtRaw, order);
        if (!parsedAsAt) {
          errors.push({ row: rowNum, message: `Row ${rowNum}: invalid as_at date "${asAtRaw}"` });
          rowHasError = true;
        } else {
          asAt = parsedAsAt.iso;
        }
      }

      const tbRaw = getCell(cells, 'tb_amount').trim();
      let tbAmountMinor: number | undefined;
      if (tbRaw) {
        const parsedTb = parseAmount(tbRaw);
        if (parsedTb === null) {
          errors.push({ row: rowNum, message: `Row ${rowNum}: invalid tb_amount "${tbRaw}"` });
          rowHasError = true;
        } else {
          tbAmountMinor = parsedTb;
        }
      }

      if (asAt || tbAmountMinor !== undefined) {
        schedule = {
          asAt,
          ...(tbAmountMinor !== undefined ? { tbAmountMinor } : {}),
        };
      }
    }

    let document: ImportRow['document'];
    if (kind === 'document') {
      const accountRef = getCell(cells, 'account').trim() || undefined;
      const periodStartRaw = getCell(cells, 'period_start').trim();
      let periodStart = '';
      if (periodStartRaw) {
        const parsedStart = parseDate(periodStartRaw, order);
        if (!parsedStart) {
          errors.push({
            row: rowNum,
            message: `Row ${rowNum}: invalid period_start "${periodStartRaw}"`,
          });
          rowHasError = true;
        } else {
          periodStart = parsedStart.iso;
        }
      }

      const periodEndRaw = getCell(cells, 'period_end').trim();
      let periodEnd = '';
      if (periodEndRaw) {
        const parsedEnd = parseDate(periodEndRaw, order);
        if (!parsedEnd) {
          errors.push({
            row: rowNum,
            message: `Row ${rowNum}: invalid period_end "${periodEndRaw}"`,
          });
          rowHasError = true;
        } else {
          periodEnd = parsedEnd.iso;
        }
      }

      const monthlyRaw = getCell(cells, 'monthly');
      const monthly = parseMonthly(monthlyRaw);
      if (monthly === null) {
        errors.push({
          row: rowNum,
          message: `Row ${rowNum}: monthly must be yes or no`,
        });
        rowHasError = true;
      }

      if (monthly !== null) {
        document = {
          ...(accountRef ? { accountRef } : {}),
          periodStart,
          periodEnd,
          monthly,
        };
      }
    }

    if (!rowHasError) {
      requests.push({
        row: rowNum,
        ref,
        area,
        kind,
        title,
        ...(dueDate ? { dueDate } : {}),
        ...(owner ? { owner } : {}),
        ...(schedule ? { schedule } : {}),
        ...(document ? { document } : {}),
      });
    }
  }

  const lines: ImportLine[] = [];
  for (const line of pendingLines) {
    const parentKind = seenRequestRefs.get(line.ref);
    if (!parentKind) {
      errors.push({
        row: line.row,
        message: `Row ${line.row}: parent ref "${line.ref}" not found`,
      });
      continue;
    }
    if (parentKind !== 'sample') {
      errors.push({
        row: line.row,
        message: `Row ${line.row}: parent ref "${line.ref}" is not a sample request`,
      });
      continue;
    }
    lines.push(line);
  }

  errors.sort((a, b) => a.row - b.row);

  return { requests, lines, errors };
}
