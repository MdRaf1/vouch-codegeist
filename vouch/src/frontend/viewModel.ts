import type {
  CheckRun,
  FileRecord,
  FileState,
  LineMatch,
  Reason,
  RequestMeta,
  VouchStatus,
} from '../domain/types';

export const CHANGED_AFTER_SUBMIT_NOTICE =
  'You changed files after submitting. Press Submit for review again.';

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

export interface PortalFileItem {
  attachmentId: string;
  name: string;
  pages: number | null;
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
  title: string | null;
  status: VouchStatus;
  statusLabel: string;
  statusAppearance: LozengeAppearance;
  lastCheckedAt: string | null;
  emptyMessage: string | null;
  checklist: ChecklistRow[];
  files: PortalFileItem[];
  withdrawnFiles: PortalFileItem[];
  warnings: PortalWarning[];
  changedAfterSubmit: boolean;
  notice: string | null;
  canSubmit: boolean;
  isSubmitting: boolean;
  error?: string;
}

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

function isVouchStatus(value: unknown): value is VouchStatus {
  return typeof value === 'string' && VALID_STATUSES.has(value as VouchStatus);
}

function isLineStatus(value: unknown): value is LineMatch['status'] {
  return typeof value === 'string' && VALID_LINE_STATUSES.has(value as LineMatch['status']);
}

function isAppearance(value: unknown): value is LozengeAppearance {
  return typeof value === 'string' && VALID_APPEARANCES.has(value as LozengeAppearance);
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

  const status: VouchStatus = isVouchStatus(safeMeta?.status) ? safeMeta.status : 'requested';
  const activeFiles: PortalFileItem[] = safeFiles
    .filter((f): f is FileRecord => Boolean(f) && f.state === 'active')
    .map((f) => ({
      attachmentId: f.attachmentId,
      name: f.displayName,
      pages: typeof f.parse?.pageCount === 'number' ? f.parse.pageCount : null,
      state: f.state,
    }));

  const withdrawnFiles: PortalFileItem[] = safeFiles
    .filter((f): f is FileRecord => Boolean(f) && f.state === 'withdrawn')
    .map((f) => ({
      attachmentId: f.attachmentId,
      name: f.displayName,
      pages: typeof f.parse?.pageCount === 'number' ? f.parse.pageCount : null,
      state: f.state,
    }));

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
      date: line.date,
      amountMinor: line.amountMinor,
      ...(line.counterparty ? { counterparty: line.counterparty } : {}),
      status: rowStatus,
      label: badge.label,
      appearance: badge.appearance,
    };
  });

  const warnings = collectClientWarnings(safeRun);
  const changedAfterSubmit = Boolean(safeMeta?.changedAfterSubmit) && status === 'requested';
  const notice = changedAfterSubmit ? CHANGED_AFTER_SUBMIT_NOTICE : null;
  const isSubmitting = status === 'submitted';
  const canSubmit = status !== 'submitted' && status !== 'accepted';

  return {
    issueKey: safeMeta?.issueKey ?? safeRun?.issueKey ?? null,
    ref: safeMeta?.ref ?? null,
    title: safeMeta?.title ?? null,
    status,
    statusLabel: STATUS_LABELS[status],
    statusAppearance: STATUS_APPEARANCES[status],
    lastCheckedAt: typeof safeRun?.at === 'string' && safeRun.at ? safeRun.at : null,
    emptyMessage,
    checklist,
    files: activeFiles,
    withdrawnFiles,
    warnings,
    changedAfterSubmit,
    notice,
    canSubmit,
    isSubmitting,
  };
}

function unwrapBody(raw: unknown): unknown {
  return raw && typeof raw === 'object' && 'body' in raw
    ? (raw as { body?: unknown }).body
    : raw;
}

export function normalizePortalView(raw: unknown): PortalView {
  const candidate = unwrapBody(raw);
  if (!candidate || typeof candidate !== 'object') {
    return toPortalView(null, [], null);
  }
  const record = candidate as Record<string, unknown>;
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
            date: typeof item.date === 'string' ? item.date : '',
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

  const normalizeFileList = (rawList: unknown, defaultState: FileState): PortalFileItem[] =>
    Array.isArray(rawList)
      ? rawList
          .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
          .filter((item) => typeof item.attachmentId === 'string' && typeof item.name === 'string')
          .map((item) => ({
            attachmentId: item.attachmentId as string,
            name: item.name as string,
            pages: typeof item.pages === 'number' ? item.pages : null,
            state:
              item.state === 'active' || item.state === 'withdrawn' || item.state === 'deleted'
                ? item.state
                : defaultState,
          }))
      : [];

  const files = normalizeFileList(record.files, 'active');
  const withdrawnFiles = normalizeFileList(record.withdrawnFiles, 'withdrawn');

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

  const isSubmitting =
    typeof record.isSubmitting === 'boolean' ? record.isSubmitting : status === 'submitted';
  const canSubmit =
    typeof record.canSubmit === 'boolean'
      ? record.canSubmit
      : status !== 'submitted' && status !== 'accepted';

  return {
    issueKey: typeof record.issueKey === 'string' ? record.issueKey : null,
    ref: typeof record.ref === 'string' ? record.ref : null,
    title: typeof record.title === 'string' ? record.title : null,
    status,
    statusLabel,
    statusAppearance,
    lastCheckedAt,
    emptyMessage,
    checklist,
    files,
    withdrawnFiles,
    warnings,
    changedAfterSubmit,
    notice,
    canSubmit,
    isSubmitting,
    ...(error ? { error } : {}),
  };
}
