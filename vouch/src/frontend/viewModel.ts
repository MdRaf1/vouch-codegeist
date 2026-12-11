import { formatDisplayDate, formatDisplayDateTime } from '../domain/messages';
import type {
  CheckRun,
  FileRecord,
  FileState,
  LineMatch,
  Reason,
  RequestKind,
  RequestMeta,
  VouchStatus,
} from '../domain/types';

export const CHANGED_AFTER_SUBMIT_NOTICE =
  'You changed files after submitting. Press Submit for review again.';

export const ACCEPTED_NOTICE = 'Accepted by your auditor. No action needed.';

export const REOPENED_NOTICE =
  "You added a file after your auditor accepted this request. They'll review it again.";

export function formatLastChecked(lastCheckedAt: string | null): string | null {
  if (!lastCheckedAt || !lastCheckedAt.trim()) {
    return null;
  }
  return `Last checked ${formatDisplayDateTime(lastCheckedAt)}`;
}

export type LozengeAppearance = 'default' | 'inprogress' | 'moved' | 'removed' | 'success';

export interface ChecklistRow {
  id: string;
  docNumber: string;
  date: string;
  amountMinor: number;
  counterparty?: string;
  status: LineMatch['status'];
  label: string;
  appearance: LozengeAppearance;
}

export interface RequiredFileItem {
  id: string;
  label: string;
  received: boolean;
  statusLabel: string;
  appearance: LozengeAppearance;
}

export interface PortalFileItem {
  attachmentId: string;
  name: string;
  pages: number | null;
  sheetCount?: number | null;
  isSpreadsheet?: boolean;
  state: FileState;
}

export interface PortalWarning {
  code: string;
  message: string;
  lineId?: string;
}

export interface PortalView {
  issueKey: string | null;
  ref: string | null;
  kind: RequestKind;
  title: string | null;
  status: VouchStatus;
  statusLabel: string;
  statusAppearance: LozengeAppearance;
  lastCheckedAt: string | null;
  emptyMessage: string | null;
  checklist: ChecklistRow[];
  requiredFiles: RequiredFileItem[];
  files: PortalFileItem[];
  withdrawnFiles: PortalFileItem[];
  warnings: PortalWarning[];
  changedAfterSubmit: boolean;
  notice: string | null;
  reopenedNotice: string | null;
  acceptedMessage: string | null;
  canWithdraw: boolean;
  canSubmit: boolean;
  isSubmitting: boolean;
  error?: string;
}

const VALID_KINDS: ReadonlySet<RequestKind> = new Set(['sample', 'schedule', 'document']);

const VALID_STATUSES: ReadonlySet<VouchStatus> = new Set([
  'requested',
  'submitted',
  'needs_changes',
  'ready_review',
  'ready_manual',
  'accepted',
]);

const VALID_LINE_STATUSES: ReadonlySet<LineMatch['status']> = new Set([
  'matched',
  'mismatch',
  'missing',
  'unknown',
  'unverified',
]);

const VALID_APPEARANCES: ReadonlySet<LozengeAppearance> = new Set([
  'default',
  'inprogress',
  'moved',
  'removed',
  'success',
]);

const SPREADSHEET_EXT_RE = /\.(?:xlsx|xls|ods|csv)$/i;
const XLSX_EXT_RE = /\.(?:xlsx|xls|ods)$/i;

export const STATUS_LABELS: Record<VouchStatus, string> = {
  requested: 'Requested',
  submitted: 'Submitted',
  needs_changes: 'Needs changes',
  ready_review: 'Ready for review',
  ready_manual: 'Ready for review (manual check)',
  accepted: 'Accepted',
};

const STATUS_APPEARANCES: Record<VouchStatus, LozengeAppearance> = {
  requested: 'default',
  submitted: 'inprogress',
  needs_changes: 'moved',
  ready_review: 'success',
  ready_manual: 'inprogress',
  accepted: 'success',
};

function isRequestKind(value: unknown): value is RequestKind {
  return typeof value === 'string' && VALID_KINDS.has(value as RequestKind);
}

function isVouchStatus(value: unknown): value is VouchStatus {
  return typeof value === 'string' && VALID_STATUSES.has(value as VouchStatus);
}

function isLineStatus(value: unknown): value is LineMatch['status'] {
  return typeof value === 'string' && VALID_LINE_STATUSES.has(value as LineMatch['status']);
}

function isAppearance(value: unknown): value is LozengeAppearance {
  return typeof value === 'string' && VALID_APPEARANCES.has(value as LozengeAppearance);
}

export function isSpreadsheetFile(
  file: Pick<FileRecord, 'displayName' | 'mime' | 'parse'>
): boolean {
  if (Array.isArray(file.parse?.sheets) && file.parse.sheets.length > 0) {
    return true;
  }
  const name = typeof file.displayName === 'string' ? file.displayName : '';
  if (SPREADSHEET_EXT_RE.test(name)) {
    return true;
  }
  const mime = typeof file.mime === 'string' ? file.mime.toLowerCase() : '';
  return (
    mime.includes('spreadsheet') ||
    mime.includes('excel') ||
    mime === 'text/csv' ||
    mime === 'application/csv'
  );
}

export function isSpreadsheetFileName(name: string): boolean {
  return SPREADSHEET_EXT_RE.test(name);
}

export function toPortalFileItem(f: FileRecord): PortalFileItem {
  const pages = typeof f.parse?.pageCount === 'number' ? f.parse.pageCount : null;
  const spreadsheet = isSpreadsheetFile(f);
  if (!spreadsheet) {
    return {
      attachmentId: f.attachmentId,
      name: f.displayName,
      pages,
      state: f.state,
    };
  }
  const sheetCount =
    Array.isArray(f.parse?.sheets) && f.parse.sheets.length > 0 ? f.parse.sheets.length : pages;
  return {
    attachmentId: f.attachmentId,
    name: f.displayName,
    pages,
    sheetCount,
    isSpreadsheet: true,
    state: f.state,
  };
}

export function formatPortalFileCount(
  file: Pick<PortalFileItem, 'pages' | 'sheetCount' | 'isSpreadsheet' | 'name'>,
  opts?: { showChecking?: boolean }
): string | null {
  const showChecking = opts?.showChecking ?? false;
  const spreadsheet =
    Boolean(file.isSpreadsheet) ||
    typeof file.sheetCount === 'number' ||
    isSpreadsheetFileName(file.name);
  if (spreadsheet) {
    const count =
      typeof file.sheetCount === 'number'
        ? file.sheetCount
        : typeof file.pages === 'number'
          ? file.pages
          : null;
    if (count === null) {
      return showChecking ? 'Checking sheets…' : null;
    }
    return `${count} ${count === 1 ? 'sheet' : 'sheets'}`;
  }
  if (file.pages === null) {
    return showChecking ? 'Checking pages…' : null;
  }
  return `${file.pages} ${file.pages === 1 ? 'page' : 'pages'}`;
}

function isXlsxLike(file: FileRecord): boolean {
  const name = typeof file.displayName === 'string' ? file.displayName : '';
  const mime = typeof file.mime === 'string' ? file.mime.toLowerCase() : '';
  return XLSX_EXT_RE.test(name) || mime.includes('spreadsheet') || mime.includes('excel');
}

const RUN_META_LABEL_RE =
  /^(?:run\s*date|printed(?:\s+(?:on|date))?|generated(?:\s+(?:on|date))?|date\s+(?:run|printed|generated)|report\s+date|as\s+at|as\s+on|as\s+of)$/i;

function isCsvLike(file: FileRecord): boolean {
  const name = typeof file.displayName === 'string' ? file.displayName.toLowerCase() : '';
  const mime = typeof file.mime === 'string' ? file.mime.toLowerCase() : '';
  return name.endsWith('.csv') || mime === 'text/csv' || mime === 'application/csv';
}

function classifyParsedFileMeta(file: FileRecord): 'schedule' | 'report' | 'other' {
  const sheets = Array.isArray(file.parse?.sheets) ? file.parse.sheets : [];
  const hasHeaderRow = sheets.some((s) => s.headerRow !== null);
  const xlsx = isXlsxLike(file);
  if (xlsx && hasHeaderRow) {
    return 'schedule';
  }
  if (!xlsx) {
    const hasReportName = sheets.some((s) => s.reportName !== null);
    const hasDateSignal = sheets.some((s) =>
      Array.isArray(s.metaDates) && s.metaDates.some((m) => RUN_META_LABEL_RE.test(m.label))
    );
    if (hasReportName && hasDateSignal) {
      return 'report';
    }
  }
  if (isCsvLike(file) && hasHeaderRow) {
    return 'schedule';
  }
  return 'other';
}

function isKnownUnreadable(file: FileRecord): boolean {
  if (!file.parse) {
    return false;
  }
  if (file.parse.error) {
    return true;
  }
  if (Array.isArray(file.parse.scannedPages) && file.parse.scannedPages.length > 0) {
    return true;
  }
  if (Array.isArray(file.parse.docs) && file.parse.docs.some((d) => d.unreadable)) {
    return true;
  }
  return false;
}

function deduplicateActiveRecords(files: FileRecord[]): FileRecord[] {
  const seen = new Set<string>();
  const out: FileRecord[] = [];
  for (const file of files) {
    if (file.sha256) {
      if (seen.has(file.sha256)) {
        continue;
      }
      seen.add(file.sha256);
    }
    out.push(file);
  }
  return out;
}

function buildRequiredFiles(
  meta: RequestMeta | null,
  activeRecords: FileRecord[],
  allReasons: Reason[]
): RequiredFileItem[] {
  if (!meta) {
    return [];
  }

  if (meta.kind === 'schedule') {
    const effective = deduplicateActiveRecords(activeRecords);
    let primarySchedule: FileRecord | null = null;

    for (const file of effective) {
      if (isKnownUnreadable(file)) {
        continue;
      }
      const classified = file.parse ? classifyParsedFileMeta(file) : null;
      if (
        classified === 'schedule' ||
        isXlsxLike(file) ||
        (!file.parse && isSpreadsheetFile(file))
      ) {
        primarySchedule = file;
        break;
      }
    }

    let hasReport = false;
    for (const file of effective) {
      if (primarySchedule && file.attachmentId === primarySchedule.attachmentId) {
        continue;
      }
      if (isKnownUnreadable(file)) {
        continue;
      }
      const classified = file.parse ? classifyParsedFileMeta(file) : null;
      if (classified === 'report' || !isXlsxLike(file)) {
        hasReport = true;
        break;
      }
    }

    let hasSchedule = primarySchedule !== null;
    if (allReasons.some((r) => r.code === 'NO_SCHEDULE')) {
      hasSchedule = false;
    }
    if (allReasons.some((r) => r.code === 'NO_REPORT')) {
      hasReport = false;
    }

    return [
      {
        id: 'schedule',
        label: 'Schedule (XLSX or CSV)',
        received: hasSchedule,
        statusLabel: hasSchedule ? 'Received' : 'Missing',
        appearance: hasSchedule ? 'success' : 'removed',
      },
      {
        id: 'report',
        label: 'System report',
        received: hasReport,
        statusLabel: hasReport ? 'Received' : 'Missing',
        appearance: hasReport ? 'success' : 'removed',
      },
    ];
  }

  if (meta.kind === 'document') {
    const start = meta.document?.periodStart?.trim();
    const end = meta.document?.periodEnd?.trim();
    const label =
      start && end
        ? `Statement for ${formatDisplayDate(start)} to ${formatDisplayDate(end)}`
        : 'Statement';
    const received = activeRecords.length > 0;
    return [
      {
        id: 'statement',
        label,
        received,
        statusLabel: received ? 'Received' : 'Missing',
        appearance: received ? 'success' : 'removed',
      },
    ];
  }

  return [];
}

function isClientReason(reason: Reason | null | undefined): reason is Reason {
  if (!reason || typeof reason.message !== 'string' || !reason.message.trim()) {
    return false;
  }
  return reason.audience === 'client' || reason.audience === 'both';
}

function collectRunReasons(run: CheckRun | null): Reason[] {
  if (!run) {
    return [];
  }
  const results = Array.isArray(run.results) ? run.results : [];
  const reasons: Reason[] = [];
  for (const res of results) {
    if (res && Array.isArray(res.reasons)) {
      reasons.push(...res.reasons);
    }
  }
  return reasons;
}

function resolveLineBadge(
  status: LineMatch['status'],
  lineId: string,
  allReasons: Reason[]
): { label: string; appearance: LozengeAppearance } {
  switch (status) {
    case 'matched':
      return { label: 'Received', appearance: 'success' };
    case 'missing':
      return { label: 'Missing', appearance: 'removed' };
    case 'unknown':
      return { label: 'Not found yet', appearance: 'moved' };
    case 'unverified':
      return { label: 'Received (auditor will check)', appearance: 'inprogress' };
    case 'mismatch': {
      const lineReasons = allReasons.filter((r) => r.lineId === lineId);
      const hasAmountMismatch = lineReasons.some((r) => r.code === 'AMOUNT_MISMATCH');
      const hasDateMismatch = lineReasons.some(
        (r) => r.code === 'DATE_MISMATCH' || r.code === 'DATE_UNCERTAIN'
      );
      if (hasDateMismatch && !hasAmountMismatch) {
        return { label: 'Check date', appearance: 'moved' };
      }
      return { label: 'Check amount', appearance: 'moved' };
    }
  }
}

function collectClientWarnings(run: CheckRun | null): PortalWarning[] {
  if (!run) {
    return [];
  }
  const combined: Reason[] = [
    ...collectRunReasons(run),
    ...(Array.isArray(run.warnings) ? run.warnings : []),
  ];
  const hasSpecificUnreadableReason = combined.some(
    (reason) =>
      isClientReason(reason) &&
      (reason.code === 'SCANNED_PDF' || reason.code === 'UNREADABLE_FILE')
  );
  const seen = new Set<string>();
  const out: PortalWarning[] = [];
  for (const reason of combined) {
    if (!isClientReason(reason)) {
      continue;
    }
    if (hasSpecificUnreadableReason && reason.code === 'NOT_FOUND_YET') {
      continue;
    }
    const key = `${reason.code}|${reason.lineId ?? ''}|${reason.message}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    out.push({
      code: reason.code,
      message: reason.message,
      ...(reason.lineId ? { lineId: reason.lineId } : {}),
    });
  }
  return out;
}

export function toPortalView(
  meta: RequestMeta | null | undefined,
  files: FileRecord[] | null | undefined,
  run: CheckRun | null | undefined
): PortalView {
  const safeMeta = meta ?? null;
  const safeFiles = Array.isArray(files) ? files : [];
  const safeRun = run ?? null;

  const kind: RequestKind = isRequestKind(safeMeta?.kind) ? safeMeta.kind : 'sample';
  const status: VouchStatus = isVouchStatus(safeMeta?.status) ? safeMeta.status : 'requested';
  const activeRecords = safeFiles.filter((f): f is FileRecord => Boolean(f) && f.state === 'active');
  const activeFiles: PortalFileItem[] = activeRecords.map(toPortalFileItem);

  const withdrawnFiles: PortalFileItem[] = safeFiles
    .filter((f): f is FileRecord => Boolean(f) && f.state === 'withdrawn')
    .map(toPortalFileItem);

  const emptyMessage = safeRun
    ? null
    : activeFiles.length > 0
      ? 'Checking your files…'
      : 'No files yet. Reply to this request with your files.';

  const runLines = Array.isArray(safeRun?.lines) ? safeRun.lines : [];
  const lineById = new Map<string, LineMatch>();
  for (const line of runLines) {
    if (line && typeof line.lineId === 'string') {
      lineById.set(line.lineId, line);
    }
  }

  const allReasons = collectRunReasons(safeRun);
  const sampleLines = Array.isArray(safeMeta?.sampleLines) ? safeMeta.sampleLines : [];
  const checklist: ChecklistRow[] = sampleLines.map((line) => {
    const match = lineById.get(line.id);
    const rowStatus: LineMatch['status'] =
      match && isLineStatus(match.status) ? match.status : 'missing';
    const badge = resolveLineBadge(rowStatus, line.id, allReasons);
    return {
      id: line.id,
      docNumber: line.docNumber,
      date: formatDisplayDate(line.date),
      amountMinor: line.amountMinor,
      ...(line.counterparty ? { counterparty: line.counterparty } : {}),
      status: rowStatus,
      label: badge.label,
      appearance: badge.appearance,
    };
  });

  const requiredFiles = buildRequiredFiles(safeMeta, activeRecords, allReasons);
  const warnings = collectClientWarnings(safeRun);
  const changedAfterSubmit = Boolean(safeMeta?.changedAfterSubmit) && status === 'requested';
  const notice = changedAfterSubmit ? CHANGED_AFTER_SUBMIT_NOTICE : null;
  const reopenedNotice = safeMeta?.reopened && status !== 'accepted' ? REOPENED_NOTICE : null;
  const acceptedMessage = status === 'accepted' ? ACCEPTED_NOTICE : null;
  const isSubmitting = status === 'submitted';
  const canWithdraw = status !== 'accepted';
  const canSubmit = status !== 'submitted' && status !== 'accepted';

  return {
    issueKey: safeMeta?.issueKey ?? safeRun?.issueKey ?? null,
    ref: safeMeta?.ref ?? null,
    kind,
    title: safeMeta?.title ?? null,
    status,
    statusLabel: STATUS_LABELS[status],
    statusAppearance: STATUS_APPEARANCES[status],
    lastCheckedAt: typeof safeRun?.at === 'string' && safeRun.at ? safeRun.at : null,
    emptyMessage,
    checklist,
    requiredFiles,
    files: activeFiles,
    withdrawnFiles,
    warnings,
    changedAfterSubmit,
    notice,
    reopenedNotice,
    acceptedMessage,
    canWithdraw,
    canSubmit,
    isSubmitting,
  };
}

function unwrapBody(raw: unknown): unknown {
  return raw && typeof raw === 'object' && 'body' in raw
    ? (raw as { body?: unknown }).body
    : raw;
}

export function normalizePortalFileList(
  rawList: unknown,
  defaultState: FileState
): PortalFileItem[] {
  if (!Array.isArray(rawList)) {
    return [];
  }
  return rawList
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
    .filter((item) => typeof item.attachmentId === 'string' && typeof item.name === 'string')
    .map((item) => {
      const name = item.name as string;
      const pages = typeof item.pages === 'number' ? item.pages : null;
      const rawSheetCount = typeof item.sheetCount === 'number' ? item.sheetCount : null;
      const isSpreadsheet =
        Boolean(item.isSpreadsheet) ||
        rawSheetCount !== null ||
        isSpreadsheetFileName(name);
      const state: FileState =
        item.state === 'active' || item.state === 'withdrawn' || item.state === 'deleted'
          ? item.state
          : defaultState;
      if (!isSpreadsheet) {
        return {
          attachmentId: item.attachmentId as string,
          name,
          pages,
          state,
        };
      }
      return {
        attachmentId: item.attachmentId as string,
        name,
        pages,
        sheetCount: rawSheetCount !== null ? rawSheetCount : pages,
        isSpreadsheet: true,
        state,
      };
    });
}

export function normalizePortalView(raw: unknown): PortalView {
  const candidate = unwrapBody(raw);
  if (!candidate || typeof candidate !== 'object') {
    return toPortalView(null, [], null);
  }
  const record = candidate as Record<string, unknown>;
  const kind: RequestKind = isRequestKind(record.kind) ? record.kind : 'sample';
  const status: VouchStatus = isVouchStatus(record.status) ? record.status : 'requested';
  const statusLabel =
    typeof record.statusLabel === 'string' && record.statusLabel.trim()
      ? record.statusLabel
      : STATUS_LABELS[status];
  const statusAppearance: LozengeAppearance = isAppearance(record.statusAppearance)
    ? record.statusAppearance
    : STATUS_APPEARANCES[status];

  const checklist: ChecklistRow[] = Array.isArray(record.checklist)
    ? record.checklist
        .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
        .filter((item) => typeof item.id === 'string')
        .map((item) => {
          const rowStatus: LineMatch['status'] = isLineStatus(item.status) ? item.status : 'missing';
          const fallbackBadge = resolveLineBadge(rowStatus, item.id as string, []);
          return {
            id: item.id as string,
            docNumber: typeof item.docNumber === 'string' ? item.docNumber : '',
            date: typeof item.date === 'string' ? formatDisplayDate(item.date) : '',
            amountMinor: typeof item.amountMinor === 'number' ? item.amountMinor : 0,
            ...(typeof item.counterparty === 'string' ? { counterparty: item.counterparty } : {}),
            status: rowStatus,
            label:
              typeof item.label === 'string' && item.label.trim()
                ? item.label
                : fallbackBadge.label,
            appearance: isAppearance(item.appearance)
              ? item.appearance
              : fallbackBadge.appearance,
          };
        })
    : [];

  const requiredFiles: RequiredFileItem[] = Array.isArray(record.requiredFiles)
    ? record.requiredFiles
        .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
        .filter((item) => typeof item.id === 'string' && typeof item.label === 'string')
        .map((item) => {
          const received = Boolean(item.received);
          return {
            id: item.id as string,
            label: item.label as string,
            received,
            statusLabel:
              typeof item.statusLabel === 'string' && item.statusLabel.trim()
                ? item.statusLabel
                : received
                  ? 'Received'
                  : 'Missing',
            appearance: isAppearance(item.appearance)
              ? item.appearance
              : received
                ? 'success'
                : 'removed',
          };
        })
    : [];

  const files = normalizePortalFileList(record.files, 'active');
  const withdrawnFiles = normalizePortalFileList(record.withdrawnFiles, 'withdrawn');

  const warnings: PortalWarning[] = Array.isArray(record.warnings)
    ? record.warnings
        .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
        .filter((item) => typeof item.message === 'string' && item.message.trim().length > 0)
        .map((item) => ({
          code: typeof item.code === 'string' ? item.code : 'WARNING',
          message: item.message as string,
          ...(typeof item.lineId === 'string' ? { lineId: item.lineId } : {}),
        }))
    : [];

  const lastCheckedAt =
    typeof record.lastCheckedAt === 'string' && record.lastCheckedAt.trim()
      ? record.lastCheckedAt
      : null;

  const emptyMessage =
    typeof record.emptyMessage === 'string' && record.emptyMessage.trim()
      ? record.emptyMessage
      : lastCheckedAt
        ? null
        : files.length > 0
          ? 'Checking your files…'
          : 'No files yet. Reply to this request with your files.';

  const error =
    typeof record.error === 'string' && record.error.trim() ? record.error.trim() : undefined;

  const changedAfterSubmit = Boolean(record.changedAfterSubmit);
  const notice =
    typeof record.notice === 'string' && record.notice.trim()
      ? record.notice.trim()
      : changedAfterSubmit
        ? CHANGED_AFTER_SUBMIT_NOTICE
        : null;

  const reopenedNotice =
    status !== 'accepted' &&
    typeof record.reopenedNotice === 'string' &&
    record.reopenedNotice.trim()
      ? record.reopenedNotice.trim()
      : null;

  const acceptedMessage =
    status === 'accepted'
      ? typeof record.acceptedMessage === 'string' && record.acceptedMessage.trim()
        ? record.acceptedMessage.trim()
        : ACCEPTED_NOTICE
      : null;
  const isSubmitting =
    typeof record.isSubmitting === 'boolean' ? record.isSubmitting : status === 'submitted';
  const canWithdraw =
    status === 'accepted'
      ? false
      : typeof record.canWithdraw === 'boolean'
        ? record.canWithdraw
        : true;
  const canSubmit =
    status === 'accepted'
      ? false
      : typeof record.canSubmit === 'boolean'
        ? record.canSubmit
        : status !== 'submitted';

  return {
    issueKey: typeof record.issueKey === 'string' ? record.issueKey : null,
    ref: typeof record.ref === 'string' ? record.ref : null,
    kind,
    title: typeof record.title === 'string' ? record.title : null,
    status,
    statusLabel,
    statusAppearance,
    lastCheckedAt,
    emptyMessage,
    checklist,
    requiredFiles,
    files,
    withdrawnFiles,
    warnings,
    changedAfterSubmit,
    notice,
    reopenedNotice,
    acceptedMessage,
    canWithdraw,
    canSubmit,
    isSubmitting,
    ...(error ? { error } : {}),
  };
}
