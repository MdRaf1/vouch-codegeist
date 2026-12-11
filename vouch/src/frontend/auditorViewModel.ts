import type {
  CheckResult,
  CheckRun,
  FileRecord,
  LineMatch,
  Reason,
  RequestMeta,
  Snapshot,
  Verdict,
  VouchStatus,
} from '../domain/types';
import { STATUS_LABELS, type LozengeAppearance } from './viewModel';

export interface EvidenceRow {
  lineId: string;
  docNumber: string;
  ledgerDate: string;
  ledgerAmountMinor: number;
  docAmountMinor: number | null;
  docDate: string | null;
  matchedFile: string | null;
  matchedPages: number[];
  status: LineMatch['status'];
  statusLabel: string;
  statusAppearance: LozengeAppearance;
}

export interface AuditorReason {
  code: string;
  message: string;
  audience: Reason['audience'];
  lineId?: string;
}

export interface AuditorCheckResult {
  check: CheckResult['check'];
  verdict: Verdict;
  verdictAppearance: LozengeAppearance;
  reasons: AuditorReason[];
}

export interface AuditorView {
  isVouchRequest: boolean;
  issueKey: string | null;
  ref: string | null;
  area: string | null;
  title: string | null;
  status: VouchStatus;
  statusLabel: string;
  statusAppearance: LozengeAppearance;
  overall: Verdict | null;
  lastCheckedAt: string | null;
  changedAfterSubmit: boolean;
  evidenceRows: EvidenceRow[];
  results: AuditorCheckResult[];
  warnings: AuditorReason[];
  snapshot: Snapshot | null;
  canAccept: boolean;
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

export const AUDITOR_EVIDENCE_COLUMNS = [
  { key: 'line', content: 'Line' },
  { key: 'file', content: 'Matched file & pages' },
  { key: 'docAmount', content: 'Document amount' },
  { key: 'ledgerAmount', content: 'Ledger amount' },
  { key: 'docDate', content: 'Document date' },
  { key: 'ledgerDate', content: 'Ledger date' },
  { key: 'status', content: 'Status' },
] as const;

const VALID_VERDICTS: ReadonlySet<Verdict> = new Set(['pass', 'fail', 'review']);

const VALID_AUDIENCES: ReadonlySet<Reason['audience']> = new Set([
  'client',
  'auditor',
  'both',
]);

const VALID_APPEARANCES: ReadonlySet<LozengeAppearance> = new Set([
  'default',
  'inprogress',
  'moved',
  'removed',
  'success',
]);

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

function isVerdict(value: unknown): value is Verdict {
  return typeof value === 'string' && VALID_VERDICTS.has(value as Verdict);
}

function isAudience(value: unknown): value is Reason['audience'] {
  return typeof value === 'string' && VALID_AUDIENCES.has(value as Reason['audience']);
}

function isAppearance(value: unknown): value is LozengeAppearance {
  return typeof value === 'string' && VALID_APPEARANCES.has(value as LozengeAppearance);
}

function verdictAppearance(verdict: Verdict): LozengeAppearance {
  switch (verdict) {
    case 'pass':
      return 'success';
    case 'fail':
      return 'removed';
    case 'review':
      return 'moved';
  }
}

function lineStatusBadge(status: LineMatch['status']): {
  label: string;
  appearance: LozengeAppearance;
} {
  switch (status) {
    case 'matched':
      return { label: 'Matched', appearance: 'success' };
    case 'mismatch':
      return { label: 'Mismatch', appearance: 'removed' };
    case 'missing':
      return { label: 'Missing', appearance: 'removed' };
    case 'unknown':
      return { label: 'Unknown', appearance: 'moved' };
    case 'unverified':
      return { label: 'Check amount', appearance: 'moved' };
  }
}

function toAuditorReason(reason: Reason): AuditorReason {
  return {
    code: reason.code,
    message: reason.message,
    audience: isAudience(reason.audience) ? reason.audience : 'both',
    ...(reason.lineId ? { lineId: reason.lineId } : {}),
  };
}

export function toAuditorView(
  meta: RequestMeta | null | undefined,
  _files: FileRecord[] | null | undefined,
  run: CheckRun | null | undefined
): AuditorView {
  const safeMeta = meta ?? null;
  const safeRun = run ?? null;

  if (!safeMeta) {
    return {
      isVouchRequest: false,
      issueKey: null,
      ref: null,
      area: null,
      title: null,
      status: 'requested',
      statusLabel: STATUS_LABELS.requested,
      statusAppearance: STATUS_APPEARANCES.requested,
      overall: null,
      lastCheckedAt: null,
      changedAfterSubmit: false,
      evidenceRows: [],
      results: [],
      warnings: [],
      snapshot: null,
      canAccept: false,
    };
  }

  const status: VouchStatus = isVouchStatus(safeMeta.status) ? safeMeta.status : 'requested';
  const overall: Verdict | null = safeRun && isVerdict(safeRun.overall) ? safeRun.overall : null;

  const lineById = new Map<string, LineMatch>();
  for (const line of Array.isArray(safeRun?.lines) ? safeRun.lines : []) {
    if (line && typeof line.lineId === 'string') {
      lineById.set(line.lineId, line);
    }
  }

  const sampleLines = Array.isArray(safeMeta.sampleLines) ? safeMeta.sampleLines : [];
  const evidenceRows: EvidenceRow[] = sampleLines.map((sample) => {
    const match = lineById.get(sample.id);
    const rowStatus: LineMatch['status'] =
      match && isLineStatus(match.status) ? match.status : 'missing';
    const badge = lineStatusBadge(rowStatus);
    const matchedPages = Array.isArray(match?.evidence?.pages)
      ? match.evidence.pages.filter((p): p is number => typeof p === 'number')
      : [];

    return {
      lineId: sample.id,
      docNumber: sample.docNumber,
      ledgerDate: typeof sample.date === 'string' ? sample.date.trim() : '',
      ledgerAmountMinor: sample.amountMinor,
      docAmountMinor: typeof match?.amountMinor === 'number' ? match.amountMinor : null,
      docDate: typeof match?.date === 'string' && match.date.trim() ? match.date.trim() : null,
      matchedFile:
        typeof match?.evidence?.displayName === 'string' && match.evidence.displayName
          ? match.evidence.displayName
          : null,
      matchedPages,
      status: rowStatus,
      statusLabel: badge.label,
      statusAppearance: badge.appearance,
    };
  });

  const results: AuditorCheckResult[] = (Array.isArray(safeRun?.results) ? safeRun.results : [])
    .filter((r): r is CheckResult => Boolean(r) && (r.check === 'linked' || r.check === 'complete'))
    .map((r) => {
      const verdict: Verdict = isVerdict(r.verdict) ? r.verdict : 'review';
      const reasons = Array.isArray(r.reasons)
        ? r.reasons
            .filter((reason): reason is Reason => Boolean(reason) && typeof reason.message === 'string')
            .map(toAuditorReason)
        : [];
      return {
        check: r.check,
        verdict,
        verdictAppearance: verdictAppearance(verdict),
        reasons,
      };
    });

  const warnings: AuditorReason[] = (Array.isArray(safeRun?.warnings) ? safeRun.warnings : [])
    .filter((w): w is Reason => Boolean(w) && typeof w.message === 'string')
    .map(toAuditorReason);

  const snapshot = safeMeta.snapshot ?? null;
  const canAccept = overall !== null && overall !== 'fail' && status !== 'accepted';

  return {
    isVouchRequest: true,
    issueKey: safeMeta.issueKey,
    ref: safeMeta.ref,
    area: safeMeta.area,
    title: safeMeta.title,
    status,
    statusLabel: STATUS_LABELS[status],
    statusAppearance: STATUS_APPEARANCES[status],
    overall,
    lastCheckedAt: typeof safeRun?.at === 'string' && safeRun.at ? safeRun.at : null,
    changedAfterSubmit: Boolean(safeMeta.changedAfterSubmit),
    evidenceRows,
    results,
    warnings,
    snapshot,
    canAccept,
  };
}

function unwrapBody(raw: unknown): unknown {
  return raw && typeof raw === 'object' && 'body' in raw
    ? (raw as { body?: unknown }).body
    : raw;
}

function normalizeReasons(raw: unknown): AuditorReason[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
    .filter((item) => typeof item.message === 'string' && item.message.trim().length > 0)
    .map((item) => ({
      code: typeof item.code === 'string' ? item.code : 'REASON',
      message: item.message as string,
      audience: isAudience(item.audience) ? item.audience : 'both',
      ...(typeof item.lineId === 'string' ? { lineId: item.lineId } : {}),
    }));
}

function normalizeSnapshot(raw: unknown): Snapshot | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const rec = raw as Record<string, unknown>;
  if (typeof rec.runId !== 'string' || typeof rec.acceptedAt !== 'string') {
    return null;
  }
  const fileHashes: Record<string, string> = {};
  if (rec.fileHashes && typeof rec.fileHashes === 'object') {
    for (const [k, v] of Object.entries(rec.fileHashes as Record<string, unknown>)) {
      if (typeof v === 'string') {
        fileHashes[k] = v;
      }
    }
  }
  return {
    runId: rec.runId,
    seq: typeof rec.seq === 'number' ? rec.seq : 0,
    acceptedBy: typeof rec.acceptedBy === 'string' ? rec.acceptedBy : 'unknown',
    acceptedAt: rec.acceptedAt,
    fileHashes,
  };
}

export function normalizeAuditorView(raw: unknown): AuditorView {
  const candidate = unwrapBody(raw);
  if (!candidate || typeof candidate !== 'object') {
    return toAuditorView(null, [], null);
  }
  const rec = candidate as Record<string, unknown>;
  const error =
    typeof rec.error === 'string' && rec.error.trim() ? rec.error.trim() : undefined;

  const isVouchRequest = Boolean(rec.isVouchRequest);
  const status: VouchStatus = isVouchStatus(rec.status) ? rec.status : 'requested';
  const statusLabel =
    typeof rec.statusLabel === 'string' && rec.statusLabel.trim()
      ? rec.statusLabel
      : STATUS_LABELS[status];
  const statusAppearance: LozengeAppearance = isAppearance(rec.statusAppearance)
    ? rec.statusAppearance
    : STATUS_APPEARANCES[status];
  const overall: Verdict | null = isVerdict(rec.overall) ? rec.overall : null;

  const evidenceRows: EvidenceRow[] = Array.isArray(rec.evidenceRows)
    ? rec.evidenceRows
        .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
        .filter((item) => typeof item.lineId === 'string')
        .map((item) => {
          const rowStatus: LineMatch['status'] = isLineStatus(item.status)
            ? item.status
            : 'missing';
          const fallbackBadge = lineStatusBadge(rowStatus);
          const matchedPages = Array.isArray(item.matchedPages)
            ? item.matchedPages.filter((p): p is number => typeof p === 'number')
            : [];
          return {
            lineId: item.lineId as string,
            docNumber: typeof item.docNumber === 'string' ? item.docNumber : '',
            ledgerDate: typeof item.ledgerDate === 'string' ? item.ledgerDate.trim() : '',
            ledgerAmountMinor:
              typeof item.ledgerAmountMinor === 'number' ? item.ledgerAmountMinor : 0,
            docAmountMinor:
              typeof item.docAmountMinor === 'number' ? item.docAmountMinor : null,
            docDate:
              typeof item.docDate === 'string' && item.docDate.trim() ? item.docDate.trim() : null,
            matchedFile:
              typeof item.matchedFile === 'string' && item.matchedFile ? item.matchedFile : null,
            matchedPages,
            status: rowStatus,
            statusLabel:
              typeof item.statusLabel === 'string' && item.statusLabel.trim()
                ? item.statusLabel
                : fallbackBadge.label,
            statusAppearance: isAppearance(item.statusAppearance)
              ? item.statusAppearance
              : fallbackBadge.appearance,
          };
        })
    : [];

  const results: AuditorCheckResult[] = Array.isArray(rec.results)
    ? rec.results
        .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
        .filter((item) => item.check === 'linked' || item.check === 'complete')
        .map((item) => {
          const verdict: Verdict = isVerdict(item.verdict) ? item.verdict : 'review';
          return {
            check: item.check as CheckResult['check'],
            verdict,
            verdictAppearance: isAppearance(item.verdictAppearance)
              ? item.verdictAppearance
              : verdictAppearance(verdict),
            reasons: normalizeReasons(item.reasons),
          };
        })
    : [];

  const warnings = normalizeReasons(rec.warnings);
  const snapshot = normalizeSnapshot(rec.snapshot);
  const canAccept =
    typeof rec.canAccept === 'boolean'
      ? rec.canAccept
      : isVouchRequest && overall !== null && overall !== 'fail' && status !== 'accepted';

  return {
    isVouchRequest,
    issueKey: typeof rec.issueKey === 'string' ? rec.issueKey : null,
    ref: typeof rec.ref === 'string' ? rec.ref : null,
    area: typeof rec.area === 'string' ? rec.area : null,
    title: typeof rec.title === 'string' ? rec.title : null,
    status,
    statusLabel,
    statusAppearance,
    overall,
    lastCheckedAt:
      typeof rec.lastCheckedAt === 'string' && rec.lastCheckedAt.trim()
        ? rec.lastCheckedAt
        : null,
    changedAfterSubmit: Boolean(rec.changedAfterSubmit),
    evidenceRows,
    results,
    warnings,
    snapshot,
    canAccept,
    ...(error ? { error } : {}),
  };
}

export function formatLocalTime(iso: string | null | undefined): string {
  if (typeof iso !== 'string') {
    return '';
  }
  const trimmed = iso.trim();
  if (!trimmed) {
    return '';
  }
  const date = new Date(trimmed);
  if (Number.isNaN(date.getTime())) {
    return trimmed;
  }
  try {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(date);
  } catch {
    return date.toLocaleString();
  }
}
