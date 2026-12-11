import * as XLSX from 'xlsx';
import { parseAmount, parseDate } from './parse';
import { DATE_TOKEN_RE } from './vouch';
import type { DateOrder } from './types';

export interface SheetMetaDate {
  label: string;
  iso: string;
  ambiguous: boolean;
}

export interface SheetCandidateColumn {
  header: string;
  colIndex: number;
  tier: 1 | 2;
  sumMinor: number | null;
  labelledTotalMinor: number | null;
  dataRows: number;
  blankAmountRows: number[];
  headerDateIso: string | null;
  headerYear: number | null;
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
  candidateColumns?: SheetCandidateColumn[];
  unitScale?: 1 | 1000 | 100000 | 1000000;
}

export const MAX_TEXT_PAGE_CHARS = 6000;

const AMOUNT_HEADER_PREFERRED_RE =
  /\b(?:total|outstanding|closing|balance|nbv|net\s+book\s+value)\b/i;

const AMOUNT_HEADER_QUALIFYING_RE =
  /\b(?:amount|balance|outstanding|total|value|nbv|net\s+book\s+value|cost|accrued|payable|receivable|due|closing)\b/i;

const HEADER_DATE_EXCLUDE_RE = /\bdate\b/i;
const HEADER_MOVEMENT_EXCLUDE_RE = /\b(?:movement|variance|change|diff(?:erence)?)\b/i;
const HEADER_YEAR_RE = /(?:^|[^0-9])(19\d{2}|20\d{2})(?![0-9])/;

const EXPLICIT_GRAND_TOTAL_RE =
  /^(?:grand\s+total|overall\s+total|report\s+total)\s*:?$/i;

const CORPORATE_ENTITY_SUFFIX_RE =
  /\b(?:ltd|limited|inc|corp|corporation|llc|llp|plc|pvt|co\.?|company|group|holdings|logistics|industries|enterprises|trading|services|solutions|systems|international)\b/i;

const GRAND_TOTAL_RE =
  /^(?:grand\s+total|overall\s+total|report\s+total|net\s+total|total\b)/i;

const FIRST_CELL_TOTAL_PREFIX_RE =
  /^(?:grand\s+total|overall\s+total|report\s+total|net\s+total|sub[\s-]*total|subtotal|total)\b/i;

const FIRST_CELL_TOTAL_SUFFIX_RE = /\b(?:sub[\s-]*total|subtotal|total)\s*[:\-]?$/i;

const SCHEDULE_TITLE_RE = /\b(?:schedule|listing|register|ageing|aging)\b/i;

const ANY_CELL_SUBTOTAL_RE = /\b(?:sub[\s-]*total|subtotal)\b/i;
const ANY_CELL_EXACT_TOTAL_RE =
  /^(?:grand\s+total|sub[\s-]*total|subtotal|total)\s*:?$/i;
const ANY_CELL_SUFFIX_TOTAL_RE = /\btotal\s*[:\-]?$/i;
const ANY_CELL_PREFIX_TOTAL_RE = /^total\s*[:\-]/i;

const REPORT_LABEL_INLINE_RE = /^report(?:\s+name)?\s*[:\-]\s*(.+)$/i;
const REPORT_LABEL_ONLY_RE = /^report(?:\s+name)?\s*:?$/i;
const ENDS_WITH_REPORT_RE = /\breport$/i;

const DATE_LABEL_ONLY_RE =
  /^(?:as\s+at|as\s+on|as\s+of|run\s+(?:date|on|at)|printed(?:\s+(?:on|at|date))?|generated(?:\s+(?:on|at|date))?|report\s+date(?:\s*&\s*time)?|date\s*&\s*time|period\s+(?:end|start)|date|prepared(?:\s+(?:on|date))?|extracted(?:\s+(?:on|at|date))?|exported(?:\s+(?:on|at|date))?|for\s+the\s+period\s+ended)\s*:?$/i;

const INLINE_AS_AT_RE =
  /\b(as\s+at|as\s+on|as\s+of|for\s+the\s+period\s+ended|period\s+end(?:ed|ing)?)\s*[:\-–—,]?\s*(.+)$/i;

const INLINE_LABEL_VALUE_RE = /^([A-Za-z][A-Za-z0-9\s/\-&]{1,40}?)\s*:\s*(.+)$/;
const FOOTNOTE_ROW_RE = /^(?:prepared\s+by|approved\s+by|reviewed\s+by|checked\s+by|notes?\s*:|source\s*:|printed\b|run\s+date\b)/i;

const UNIT_MILLIONS_RE =
  /\bin\s+millions?\b|\(\s*(?:[a-z$৳.]+\s+)?millions?\s*\)|\bamounts?\s+in\s+(?:[a-z$৳.]+\s+)?millions?\b/i;
const UNIT_LAKH_RE =
  /\bin\s+lakhs?\b|\(\s*(?:[a-z$৳.]+\s+)?lakhs?\s*\)|\bamounts?\s+in\s+(?:[a-z$৳.]+\s+)?lakhs?\b/i;
const UNIT_THOUSANDS_RE =
  /(?:^|[\s(a-z$৳.])['’`]000s?\b|\(\s*(?:[a-z$৳.]+\s+)?['’`]?000s?\s*\)|\b(?:tk\.?|bdt|usd|eur|gbp|inr)\s*['’`]000\b|\bin\s+thousands?\b|\bamounts?\s+in\s+(?:[a-z$৳.]+\s+)?(?:['’`]?000s?|thousands?)\b|\(\s*(?:[a-z$৳.]+\s+)?thousands?\s*\)/i;

function detectUnitScale(rows: string[][], headerRowIndex: number): 1 | 1000 | 100000 | 1000000 {
  const end = headerRowIndex !== -1 ? Math.min(headerRowIndex + 1, rows.length) : Math.min(10, rows.length);
  for (let r = 0; r < end; r += 1) {
    for (const cell of rows[r]) {
      const text = (cell ?? "").trim();
      if (!text) continue;
      if (UNIT_MILLIONS_RE.test(text)) return 1_000_000;
      if (UNIT_LAKH_RE.test(text)) return 100_000;
      if (UNIT_THOUSANDS_RE.test(text)) return 1_000;
    }
  }
  return 1;
}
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

function normalizeHeaderCell(cell: string): string {
  return cell
    .replace(/[()[\]{}]/g, ' ')
    .replace(/[$৳]/g, ' ')
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .replace(/\b(?:bdt|usd|taka|tk)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function classifyAmountHeaderCell(cell: string): 0 | 1 | 2 {
  const normalized = normalizeHeaderCell(cell);
  if (!normalized) return 0;
  if (HEADER_DATE_EXCLUDE_RE.test(normalized)) return 0;
  if (HEADER_MOVEMENT_EXCLUDE_RE.test(normalized)) return 0;
  if (!AMOUNT_HEADER_QUALIFYING_RE.test(normalized)) return 0;
  return AMOUNT_HEADER_PREFERRED_RE.test(normalized) ? 2 : 1;
}

function extractHeaderDateInfo(
  header: string,
  order: DateOrder
): { headerDateIso: string | null; headerYear: number | null } {
  DATE_TOKEN_RE.lastIndex = 0;
  let tok: RegExpExecArray | null;
  while ((tok = DATE_TOKEN_RE.exec(header)) !== null) {
    const parsed = parseDate(tok[0], order);
    if (parsed) {
      return {
        headerDateIso: parsed.iso,
        headerYear: Number(parsed.iso.slice(0, 4)),
      };
    }
  }
  const yearMatch = HEADER_YEAR_RE.exec(header);
  if (yearMatch?.[1]) {
    return { headerDateIso: null, headerYear: Number(yearMatch[1]) };
  }
  return { headerDateIso: null, headerYear: null };
}

function pickDefaultCandidate(candidates: SheetCandidateColumn[]): SheetCandidateColumn {
  const maxTier = Math.max(...candidates.map((c) => c.tier));
  const topTier = candidates.filter((c) => c.tier === maxTier);
  const dated = topTier.filter((c) => c.headerDateIso !== null || c.headerYear !== null);
  if (dated.length > 0) {
    let best = dated[0];
    let bestKey = best.headerDateIso ?? `${String(best.headerYear).padStart(4, "0")}-00-00`;
    for (let i = 1; i < dated.length; i += 1) {
      const c = dated[i];
      const key = c.headerDateIso ?? `${String(c.headerYear).padStart(4, "0")}-00-00`;
      if (key >= bestKey) {
        best = c;
        bestKey = key;
      }
    }
    return best;
  }
  return topTier[topTier.length - 1];
}

function isMetadataRow(row: string[]): boolean {
  const nonEmpty: string[] = [];
  for (const cell of row) {
    const t = cell.trim();
    if (t) nonEmpty.push(t);
  }
  if (nonEmpty.length === 0) return false;
  if (nonEmpty.length <= 2) {
    const first = nonEmpty[0];
    if (
      REPORT_LABEL_ONLY_RE.test(first) ||
      REPORT_LABEL_INLINE_RE.test(first) ||
      DATE_LABEL_ONLY_RE.test(first)
    ) {
      return true;
    }
  }
  return false;
}

function hasNumericValueBelow(rows: string[][], headerRowIdx: number, colIdx: number): boolean {
  for (let r = headerRowIdx + 1; r < rows.length; r += 1) {
    const raw = (rows[r][colIdx] ?? '').trim();
    if (!raw) continue;
    if (parseAmount(raw) !== null) return true;
  }
  return false;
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
  if (!first || CORPORATE_ENTITY_SUFFIX_RE.test(first)) return false;
  return GRAND_TOTAL_RE.test(first);
}

function isSubtotalOrTotalRow(row: string[], amountColIdx: number): boolean {
  const first = firstNonEmptyCell(row);
  if (
    first &&
    (FIRST_CELL_TOTAL_SUFFIX_RE.test(first) ||
      (FIRST_CELL_TOTAL_PREFIX_RE.test(first) && !CORPORATE_ENTITY_SUFFIX_RE.test(first)))
  ) {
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
          continue;
        }
      }

      if (r < 3 && SCHEDULE_TITLE_RE.test(text)) {
        const foundDates: { iso: string; ambiguous: boolean }[] = [];
        DATE_TOKEN_RE.lastIndex = 0;
        let tok: RegExpExecArray | null;
        while ((tok = DATE_TOKEN_RE.exec(text)) !== null) {
          const candidate = parseDate(tok[0], order);
          if (candidate) {
            foundDates.push(candidate);
          }
        }
        if (foundDates.length === 1) {
          metaDates.push({
            label: "as at",
            iso: foundDates[0].iso,
            ambiguous: foundDates[0].ambiguous,
          });
        }
      }
    }
  }

  return { reportName, metaDates };
}

function computeColumnStats(
  rows: string[][],
  headerRowIndex: number,
  amountColIdx: number
): {
  dataRows: number;
  blankAmountRows: number[];
  sumMinor: number | null;
  labelledTotalMinor: number | null;
} {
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
  let labelledTotalMinor =
    grandTotalIdx !== -1 ? parseAmount(rows[grandTotalIdx][amountColIdx] ?? '') : null;

  let hasNumericDataAfterGrandTotal = false;
  if (grandTotalIdx !== -1) {
    for (let r = grandTotalIdx + 1; r < rows.length; r += 1) {
      const row = rows[r];
      if (isRowEmpty(row) || isSubtotalOrTotalRow(row, amountColIdx)) continue;
      if (parseAmount(row[amountColIdx] ?? '') !== null) {
        hasNumericDataAfterGrandTotal = true;
        break;
      }
    }
  }

  const dataEnd =
    grandTotalIdx !== -1 && !hasNumericDataAfterGrandTotal ? grandTotalIdx : rows.length;
  let dataRows = 0;
  let sum = 0;
  let parsedCount = 0;
  let lastNumericMinor: number | null = null;
  const blankAmountRows: number[] = [];

  for (let r = headerRowIndex + 1; r < dataEnd; r += 1) {
    const row = rows[r];
    if (r === grandTotalIdx) continue;
    if (isRowEmpty(row)) continue;
    if (isSubtotalOrTotalRow(row, amountColIdx)) continue;

    const rawAmt = (row[amountColIdx] ?? '').trim();
    if (rawAmt === '' && FOOTNOTE_ROW_RE.test(firstNonEmptyCell(row))) {
      continue;
    }

    dataRows += 1;
    if (rawAmt === '') {
      blankAmountRows.push(r + 1);
      continue;
    }
    const parsed = parseAmount(rawAmt);
    if (parsed !== null) {
      sum += parsed;
      parsedCount += 1;
      lastNumericMinor = parsed;
    }
  }

  if (
    labelledTotalMinor === null &&
    parsedCount >= 2 &&
    lastNumericMinor !== null &&
    lastNumericMinor === sum - lastNumericMinor
  ) {
    labelledTotalMinor = lastNumericMinor;
    sum = sum - lastNumericMinor;
    dataRows -= 1;
  }

  return {
    dataRows,
    blankAmountRows,
    sumMinor: parsedCount > 0 ? sum : null,
    labelledTotalMinor,
  };
}

function findFallbackHeader(
  rows: string[][]
): { headerRowIndex: number; amountColIdx: number } | null {
  for (let r = 0; r < rows.length; r += 1) {
    const row = rows[r];
    if (isMetadataRow(row)) continue;
    let textCellCount = 0;
    let rightCol = -1;

    for (let c = 0; c < row.length; c += 1) {
      const cell = (row[c] ?? '').trim();
      if (!cell) continue;
      rightCol = c;
      if (parseAmount(cell) === null) {
        textCellCount += 1;
      }
    }

    if (textCellCount < 2 || rightCol === -1) continue;

    let belowNonEmpty = 0;
    let belowNumeric = 0;
    for (let k = r + 1; k < rows.length; k += 1) {
      const below = rows[k];
      if (isRowEmpty(below)) continue;
      belowNonEmpty += 1;
      const val = (below[rightCol] ?? '').trim();
      if (val && parseAmount(val) !== null) {
        belowNumeric += 1;
      }
    }

    if (belowNumeric > 0 && belowNumeric >= belowNonEmpty / 2) {
      return { headerRowIndex: r, amountColIdx: rightCol };
    }
  }
  return null;
}

export function summarizeSheet(
  rows: string[][],
  order: DateOrder,
  name = 'Sheet1'
): SheetSummary {
  let headerRowIndex = -1;
  let amountColIdx = -1;
  let fallbackQualifiedRow = -1;
  let fallbackQualifiedCol = -1;

  for (let r = 0; r < rows.length; r += 1) {
    const row = rows[r];
    if (isMetadataRow(row)) continue;
    let bestColWithNumbers = -1;
    let bestTierWithNumbers = 0;
    let bestColAny = -1;
    let bestTierAny = 0;
    let nonEmptyNonNumericCount = 0;
    let totalNonEmptyCount = 0;

    for (let c = 0; c < row.length; c += 1) {
      const cell = (row[c] ?? '').trim();
      if (!cell) continue;
      totalNonEmptyCount += 1;
      const tier = classifyAmountHeaderCell(cell);
      if (tier !== 0) {
        if (tier >= bestTierAny) {
          bestTierAny = tier;
          bestColAny = c;
        }
        if (hasNumericValueBelow(rows, r, c) && tier >= bestTierWithNumbers) {
          bestTierWithNumbers = tier;
          bestColWithNumbers = c;
        }
      } else if (parseAmount(cell) === null) {
        nonEmptyNonNumericCount += 1;
      }
    }

    if (totalNonEmptyCount >= 2 && nonEmptyNonNumericCount >= 1) {
      if (bestColWithNumbers !== -1) {
        headerRowIndex = r;
        amountColIdx = bestColWithNumbers;
        break;
      }
      if (bestColAny !== -1 && fallbackQualifiedRow === -1) {
        fallbackQualifiedRow = r;
        fallbackQualifiedCol = bestColAny;
      }
    }
  }

  if (headerRowIndex === -1 && fallbackQualifiedRow !== -1) {
    headerRowIndex = fallbackQualifiedRow;
    amountColIdx = fallbackQualifiedCol;
  }

  let usedNumericFallback = false;
  if (headerRowIndex === -1) {
    const fb = findFallbackHeader(rows);
    if (fb) {
      headerRowIndex = fb.headerRowIndex;
      amountColIdx = fb.amountColIdx;
      usedNumericFallback = true;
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

  const unitScale = detectUnitScale(rows, headerRowIndex);
  const scaleAmt = (v: number | null): number | null =>
    v === null ? null : unitScale === 1 ? v : Math.round(v * unitScale);

  if (usedNumericFallback) {
    const stats = computeColumnStats(rows, headerRowIndex, amountColIdx);
    if (
      stats.sumMinor === null ||
      stats.labelledTotalMinor === null ||
      stats.sumMinor !== stats.labelledTotalMinor
    ) {
      const fallbackMeta = extractMetaFromRows(rows, Math.min(10, rows.length), order);
      return {
        name,
        headerRow: null,
        amountColumn: null,
        dataRows: 0,
        blankAmountRows: [],
        sumMinor: null,
        labelledTotalMinor: null,
        metaDates: fallbackMeta.metaDates,
        reportName: fallbackMeta.reportName,
      };
    }

    return {
      name,
      headerRow: headerRowIndex + 1,
      amountColumn: (rows[headerRowIndex][amountColIdx] ?? '').trim(),
      dataRows: stats.dataRows,
      blankAmountRows: stats.blankAmountRows,
      sumMinor: scaleAmt(stats.sumMinor),
      labelledTotalMinor: scaleAmt(stats.labelledTotalMinor),
      metaDates,
      reportName,
      ...(unitScale !== 1 ? { unitScale } : {}),
    };
  }

  const headerRowCells = rows[headerRowIndex];
  const qualifyingWithNumbers: { colIndex: number; header: string; tier: 1 | 2 }[] = [];
  const qualifyingAll: { colIndex: number; header: string; tier: 1 | 2 }[] = [];
  for (let c = 0; c < headerRowCells.length; c += 1) {
    const cell = (headerRowCells[c] ?? '').trim();
    if (!cell) continue;
    const tier = classifyAmountHeaderCell(cell);
    if (tier !== 0) {
      qualifyingAll.push({ colIndex: c, header: cell, tier });
      if (hasNumericValueBelow(rows, headerRowIndex, c)) {
        qualifyingWithNumbers.push({ colIndex: c, header: cell, tier });
      }
    }
  }

  const chosenList =
    qualifyingWithNumbers.length > 0 ? qualifyingWithNumbers : qualifyingAll;

  const candidateColumns: SheetCandidateColumn[] = chosenList.map((col) => {
    const colStats = computeColumnStats(rows, headerRowIndex, col.colIndex);
    const { headerDateIso, headerYear } = extractHeaderDateInfo(col.header, order);
    return {
      header: col.header,
      colIndex: col.colIndex,
      tier: col.tier,
      sumMinor: scaleAmt(colStats.sumMinor),
      labelledTotalMinor: scaleAmt(colStats.labelledTotalMinor),
      dataRows: colStats.dataRows,
      blankAmountRows: colStats.blankAmountRows,
      headerDateIso,
      headerYear,
    };
  });

  const defaultCand =
    candidateColumns.length > 0 ? pickDefaultCandidate(candidateColumns) : null;
  const stats = defaultCand
    ? {
        dataRows: defaultCand.dataRows,
        blankAmountRows: defaultCand.blankAmountRows,
        sumMinor: defaultCand.sumMinor,
        labelledTotalMinor: defaultCand.labelledTotalMinor,
      }
    : computeColumnStats(rows, headerRowIndex, amountColIdx);

  return {
    name,
    headerRow: headerRowIndex + 1,
    amountColumn: defaultCand ? defaultCand.header : (rows[headerRowIndex][amountColIdx] ?? '').trim(),
    dataRows: stats.dataRows,
    blankAmountRows: stats.blankAmountRows,
    sumMinor: defaultCand ? stats.sumMinor : scaleAmt(stats.sumMinor),
    labelledTotalMinor: defaultCand ? stats.labelledTotalMinor : scaleAmt(stats.labelledTotalMinor),
    metaDates,
    reportName,
    ...(candidateColumns.length > 0 ? { candidateColumns } : {}),
    ...(unitScale !== 1 ? { unitScale } : {}),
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
