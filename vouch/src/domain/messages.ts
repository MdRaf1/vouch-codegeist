const DISPLAY_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

const ISO_DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function formatDisplayDate(iso: string): string {
  const m = ISO_DATE_ONLY_RE.exec(iso.trim());
  if (!m) return iso;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return iso;
  const d = new Date(Date.UTC(year, month - 1, day));
  if (
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() !== month - 1 ||
    d.getUTCDate() !== day
  ) {
    return iso;
  }
  return `${day} ${DISPLAY_MONTHS[month - 1]} ${String(year).padStart(4, '0')}`;
}

export function formatDisplayDateTime(iso: string): string {
  const trimmed = iso.trim();
  if (!trimmed) return iso;
  const d = new Date(trimmed);
  if (Number.isNaN(d.getTime())) return iso;
  const day = d.getDate();
  const month = DISPLAY_MONTHS[d.getMonth()];
  const year = String(d.getFullYear()).padStart(4, '0');
  const hours24 = d.getHours();
  const period = hours24 >= 12 ? 'PM' : 'AM';
  const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
  const minutes = String(d.getMinutes()).padStart(2, '0');
  return `${day} ${month} ${year}, ${hours12}:${minutes} ${period}`;
}

export function formatAmountMinor(minor: number): string {
  const sign = minor < 0 ? '-' : '';
  const abs = Math.abs(Math.trunc(minor));
  const major = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, '0');
  const majorStr = String(major).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${sign}${majorStr}.${frac}`;
}

export function duplicateFileMessage(name: string, other: string): string {
  return `${name} is the same file as ${other}. You can withdraw one of them.`;
}

export function amountMismatchMessage(
  docNumber: string,
  docAmountMinor: number,
  lineAmountMinor: number,
  lineId: string
): string {
  return `${docNumber} shows ${formatAmountMinor(docAmountMinor)}, but the ledger records ${formatAmountMinor(lineAmountMinor)} for ${lineId}. Upload the correct invoice or explain the difference in a reply.`;
}


export function foreignCurrencyMessage(
  docNumber: string,
  currency: string,
  engagementCurrency: string
): string {
  return `${docNumber} is in ${currency}; the ledger is in ${engagementCurrency}. Check the converted amount.`;
}

export function amountUnreadMessage(
  docNumber: string,
  lineId: string,
  lineAmountMinor: number
): string {
  return `${docNumber} matched ${lineId}, but its amount couldn't be read. Check it against ${formatAmountMinor(lineAmountMinor)}.`;
}

export function dateMismatchMessage(
  docNumber: string,
  docDate: string,
  lineDate: string,
  lineId: string
): string {
  return `${docNumber} shows ${formatDisplayDate(docDate)}, but the ledger records ${formatDisplayDate(lineDate)} for ${lineId}. Upload the correct invoice or explain the difference in a reply.`;
}

export function dateUnreadMessage(
  docNumber: string,
  lineId: string,
  ledgerDateIso: string
): string {
  return `${docNumber} matched ${lineId}, but its date couldn't be read. Check it against ${formatDisplayDate(ledgerDateIso)}.`;
}

export function dateUncertainMessage(
  docNumber: string,
  docDate: string,
  lineDate: string,
  lineId: string
): string {
  return `${docNumber} has an unclear date (${formatDisplayDate(docDate)}) compared with ${formatDisplayDate(lineDate)} for ${lineId}. Confirm the invoice date in a reply.`;
}

export function twoDocsOneLineMessage(lineId: string, docNumber: string): string {
  return `More than one document matches ${lineId} (${docNumber}). Reply to tell us why there is more than one, or withdraw the extra file.`;
}

export function unmatchedDocMessage(name: string, pages: number[]): string {
  const pageLabel =
    pages.length > 1 ? `${pages[0]}-${pages[pages.length - 1]}` : String(pages[0] ?? 1);
  return `${name} (page ${pageLabel}) doesn't match any requested item. Withdraw it if it was uploaded by mistake.`;
}

export function notFoundYetMessage(unreadableFileCount: number): string {
  const noun = unreadableFileCount === 1 ? 'file' : 'files';
  return `Not found yet: ${unreadableFileCount} ${noun} couldn't be read.`;
}

export function scannedPdfMessage(name: string): string {
  return `${name} is a scan. Upload the original export or a text-searchable PDF.`;
}

export function missingLinesMessage(
  received: number,
  total: number,
  missingIds: string[]
): string {
  return `${received} of ${total} received. Missing: ${missingIds.join(', ')}. Upload the invoices for these items.`;
}

export function possibleMatchMessage(fileName: string, lineId: string): string {
  return `${fileName} may be ${lineId}. Check it manually.`;
}

export function unreadableFileMessage(name: string): string {
  return `We couldn't read ${name}. The auditor will check it.`;
}

export function noReportMessage(): string {
  return 'This schedule has no supporting report. Attach the system report it was built from, showing the report name and run date.';
}

export function noScheduleMessage(): string {
  return 'We found the report but no schedule. Attach the schedule (XLSX or CSV) built from it.';
}

export function reportUnconfirmedMessage(fileName: string): string {
  return `Couldn't confirm ${fileName} is the system report. Check it manually.`;
}

export function scheduleUnconfirmedMessage(fileName: string): string {
  return `Couldn't confirm ${fileName} is the schedule. Check it manually.`;
}

export function scheduleTbMismatchMessage(
  scheduleTotalMinor: number,
  tbMinor: number
): string {
  return `The schedule totals ${formatAmountMinor(scheduleTotalMinor)}, but the trial balance shows ${formatAmountMinor(tbMinor)}. Correct the schedule or explain the difference in a reply.`;
}

export function reportTbMismatchMessage(
  reportTotalMinor: number,
  tbMinor: number
): string {
  return `The report totals ${formatAmountMinor(reportTotalMinor)}, but the trial balance shows ${formatAmountMinor(tbMinor)}. Correct the schedule or explain the difference in a reply.`;
}

export function reportTotalUnreadMessage(expectedMinor: number): string {
  return `Couldn't read the report's total. Check it against ${formatAmountMinor(expectedMinor)}.`;
}

export function scheduleTotalUnconfirmedMessage(
  sumMinor: number,
  otherMinor: number,
  sourceLabel: "trial balance" | "report"
): string {
  return `Couldn't find the schedule's total row. The rows add up to ${formatAmountMinor(sumMinor)}; the ${sourceLabel} shows ${formatAmountMinor(otherMinor)}. Check it manually.`;
}

export function scheduleUnitsUncertainMessage(
  unitWord: 'thousands' | 'lakh' | 'millions',
  sourceLabel: 'TB' | 'report'
): string {
  return `The schedule looks to be in ${unitWord}. Check the units against ${sourceLabel}.`;
}

export function scheduleColumnUncertainMessage(
  columns: string[],
  sourceLabel: 'TB' | 'the report'
): string {
  return `This schedule has more than one amount column (${columns.join(', ')}). Check which one ties to ${sourceLabel}.`;
}

export function scheduleReportMismatchMessage(
  scheduleTotalMinor: number,
  reportTotalMinor: number
): string {
  return `The schedule totals ${formatAmountMinor(scheduleTotalMinor)}, but the report totals ${formatAmountMinor(reportTotalMinor)}. Correct the schedule or attach the matching report.`;
}

export function reportRunDateUnreadMessage(): string {
  return "Couldn't find the report's run date. Check that it's a system export.";
}

export function wrongAsAtMessage(foundIso: string, asAtIso: string): string {
  return `This report is as at ${formatDisplayDate(foundIso)}; the request asks for ${formatDisplayDate(asAtIso)}. Share it again as at ${formatDisplayDate(asAtIso)}.`;
}

export function asAtUnreadMessage(asAtIso: string): string {
  return `Couldn't confirm the as-at date (${formatDisplayDate(asAtIso)}). Check the report header.`;
}

export function blankAmountsMessage(rows: number[]): string {
  return `Rows ${rows.join(', ')} have no amount. Check whether these rows should have an amount, and share the schedule again.`;
}

export function rowCountDiffersMessage(
  scheduleRows: number,
  reportRows: number
): string {
  return `The schedule has ${scheduleRows} rows; the report has ${reportRows}. ERP reports often wrap lines, so check manually.`;
}

export function wrongAccountMessage(found: string, ref: string): string {
  return `This statement is for account ending ${found}; the request asks for account ending ${ref}. Upload the statement for account ending ${ref}.`;
}

export function wrongEntityMessage(found: string, entity: string): string {
  return `This statement is in the name of ${found}, not ${entity}. Upload ${entity}'s statement.`;
}

export function accountUnreadMessage(ref: string): string {
  return `Couldn't confirm the account number (ending ${ref}). Check the statement header.`;
}

export function entityUnreadMessage(entity: string): string {
  return `Couldn't confirm the account holder name (${entity}). Check the statement header.`;
}

export function periodShortMessage(
  from: string,
  to: string,
  periodStart: string,
  periodEnd: string
): string {
  return `Statement covers ${formatDisplayDate(from)} to ${formatDisplayDate(to)}; the request asks for ${formatDisplayDate(periodStart)} to ${formatDisplayDate(periodEnd)}. Upload the statement for the full period.`;
}

export function periodUnreadMessage(periodStart: string, periodEnd: string): string {
  return `Couldn't read the statement period (${formatDisplayDate(periodStart)} to ${formatDisplayDate(periodEnd)}). Check the statement header.`;
}

export function pagesMissingMessage(missingPages: number[], totalPages: number): string {
  if (missingPages.length === 1) {
    return `Page ${missingPages[0]} of ${totalPages} is missing. Upload the complete statement.`;
  }
  return `Pages ${missingPages.join(', ')} of ${totalPages} are missing. Upload the complete statement.`;
}

export function monthsMissingMessage(months: string[]): string {
  return `Missing statements for ${months.join(', ')}. Upload them.`;
}

export const REASON_LABELS: Record<string, string> = {
  DUPLICATE_FILE: 'Duplicate file',
  UNMATCHED_DOC: 'Unmatched document',
  TWO_DOCS_ONE_LINE: 'Multiple documents for one item',
  AMOUNT_MISMATCH: 'Amount differs',
  AMOUNT_UNREAD: 'Amount unreadable',
  FOREIGN_CURRENCY: 'Foreign currency',
  DATE_MISMATCH: 'Date differs',
  DATE_UNCERTAIN: 'Date unclear',
  DATE_UNREAD: 'Date unreadable',
  NOT_FOUND_YET: 'Not found yet',
  MISSING_LINES: 'Missing items',
  POSSIBLE_MATCH: 'Possible match',
  SCANNED_PDF: 'Scanned PDF',
  UNREADABLE_FILE: 'Unreadable file',
  NO_REPORT: 'No supporting report',
  NO_SCHEDULE: 'No schedule',
  REPORT_UNCONFIRMED: 'Report unconfirmed',
  SCHEDULE_UNCONFIRMED: 'Schedule unconfirmed',
  SCHEDULE_TB_MISMATCH: 'Schedule differs from trial balance',
  SCHEDULE_TOTAL_UNCONFIRMED: 'Schedule total unconfirmed',
  SCHEDULE_COLUMN_UNCERTAIN: 'Multiple amount columns',
  SCHEDULE_UNITS_UNCERTAIN: 'Schedule units uncertain',
  REPORT_TB_MISMATCH: 'Report differs from trial balance',
  REPORT_TOTAL_UNREAD: 'Report total unreadable',
  SCHEDULE_REPORT_MISMATCH: 'Schedule differs from report',
  REPORT_RUN_DATE_UNREAD: 'Report run date unreadable',
  WRONG_AS_AT: 'Wrong as-at date',
  AS_AT_UNREAD: 'As-at date unreadable',
  BLANK_AMOUNTS: 'Blank amounts',
  ROW_COUNT_DIFFERS: 'Row count differs',
  WRONG_ACCOUNT: 'Wrong account',
  WRONG_ENTITY: 'Wrong entity',
  ACCOUNT_UNREAD: 'Account unreadable',
  ENTITY_UNREAD: 'Entity unreadable',
  PERIOD_SHORT: 'Wrong period',
  PERIOD_UNREAD: 'Period unreadable',
  PAGES_MISSING: 'Pages missing',
  MONTHS_MISSING: 'Months missing',
};
