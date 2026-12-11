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
  return `${docNumber} shows ${docDate}, but the ledger records ${lineDate} for ${lineId}. Upload the correct invoice or explain the difference in a reply.`;
}

export function dateUncertainMessage(
  docNumber: string,
  docDate: string,
  lineDate: string,
  lineId: string
): string {
  return `${docNumber} has an unclear date (${docDate}) compared with ${lineDate} for ${lineId}. Confirm the invoice date in a reply.`;
}

export function twoDocsOneLineMessage(lineId: string, docNumber: string): string {
  return `More than one document matches ${lineId} (${docNumber}). Withdraw the extra file so only one invoice covers this item.`;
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

export function unreadableFileMessage(name: string): string {
  return `We couldn't read ${name}. The auditor will check it.`;
}

export function noReportMessage(): string {
  return 'This schedule has no supporting report. Attach the system report it was built from, showing the report name and run date.';
}

export function noScheduleMessage(): string {
  return 'We found the report but no schedule. Attach the schedule (XLSX or CSV) built from it.';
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
  return `This report is as at ${foundIso}; the request asks for ${asAtIso}. Export it again as at ${asAtIso}.`;
}

export function asAtUnreadMessage(asAtIso: string): string {
  return `Couldn't confirm the as-at date (${asAtIso}). Check the report header.`;
}

export function blankAmountsMessage(rows: number[]): string {
  return `Rows ${rows.join(', ')} have no amount. Fill them in or remove them.`;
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
  return `Statement covers ${from} to ${to}; the request asks for ${periodStart} to ${periodEnd}. Upload the statement for the full period.`;
}

export function periodUnreadMessage(periodStart: string, periodEnd: string): string {
  return `Couldn't read the statement period (${periodStart} to ${periodEnd}). Check the statement header.`;
}

export function pagesMissingMessage(missingPages: number[], totalPages: number): string {
  return `Pages ${missingPages.join(', ')} of ${totalPages} are missing. Upload the complete statement.`;
}

export function monthsMissingMessage(months: string[]): string {
  return `Missing statements for ${months.join(', ')}. Upload them.`;
}
