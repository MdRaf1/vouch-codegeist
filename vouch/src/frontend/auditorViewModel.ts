import { formatAmountMinor, formatDisplayDate, formatDisplayDateTime } from '../domain/messages';
import type { Proposal, ProposalState, ProposedFields } from '../domain/proposals';
import type {
  CheckResult,
  CheckRun,
  FileRecord,
  LineMatch,
  Override,
  Reason,
  ReopenedInfo,
  RequestKind,
  RequestMeta,
  Snapshot,
  Trigger,
  Verdict,
  VouchStatus,
} from '../domain/types';
import {
  STATUS_LABELS,
  formatPortalFileCount,
  isSpreadsheetFileName,
  normalizePortalFileList,
  toPortalFileItem,
  type LozengeAppearance,
  type PortalFileItem,
} from './viewModel';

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

export interface AuditorRunSummary {
  seq: number;
  trigger: Trigger;
  at: string;
  overall: Verdict;
}

export interface ScheduleEvidence {
  scheduleFile: string | null;
  reportFile: string | null;
  scheduleTotalMinor: number | null;
  reportTotalMinor: number | null;
  tbAmountMinor: number | null;
  asAtExpected: string | null;
  asAtFound: string | null;
}

export interface DocumentEvidence {
  entityExpected: string | null;
  entityFound: string | null;
  accountExpected: string | null;
  accountFound: string | null;
  periodExpected: string | null;
  periodFound: string | null;
  pages: number;
}

export interface AuditorProposalField {
  key: string;
  label: string;
  value: string;
}

export interface AuditorProposal {
  id: string;
  fileId: string;
  fileName: string;
  state: ProposalState;
  askedBy: string;
  at: string;
  decidedBy?: string;
  decidedAt?: string;
  fields: AuditorProposalField[];
}

export interface AuditorViewExtras {
  runs?: CheckRun[];
  scheduleEvidence?: ScheduleEvidence | null;
  documentEvidence?: DocumentEvidence | null;
  proposals?: Proposal[];
}

export interface AuditorView {
  isVouchRequest: boolean;
  issueKey: string | null;
  ref: string | null;
  area: string | null;
  kind: RequestKind;
  title: string | null;
  status: VouchStatus;
  statusLabel: string;
  statusAppearance: LozengeAppearance;
  overall: Verdict | null;
  lastCheckedAt: string | null;
  changedAfterSubmit: boolean;
  files: PortalFileItem[];
  evidenceRows: EvidenceRow[];
  scheduleEvidence: ScheduleEvidence | null;
  documentEvidence: DocumentEvidence | null;
  results: AuditorCheckResult[];
  warnings: AuditorReason[];
  runs: AuditorRunSummary[];
  proposals: AuditorProposal[];
  snapshot: Snapshot | null;
  snapshotHistory: Snapshot[];
  reopened: ReopenedInfo | null;
  reopenedBanner: string | null;
  acceptedOverride: Override | null;
  canAccept: boolean;
  canOverride: boolean;
  error?: string;
}

const VALID_KINDS: ReadonlySet<RequestKind> = new Set(['sample', 'schedule', 'document']);

const VALID_CHECKS: ReadonlySet<CheckResult['check']> = new Set([
  'linked',
  'complete',
  'source',
]);

const VALID_TRIGGERS: ReadonlySet<Trigger> = new Set([
  'upload',
  'submit',
  'withdraw',
  'recheck',
  'reopen',
  'confirm',
]);

const VALID_PROPOSAL_STATES: ReadonlySet<ProposalState> = new Set([
  'proposed',
  'confirmed',
  'rejected',
]);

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

function isRequestKind(value: unknown): value is RequestKind {
  return typeof value === 'string' && VALID_KINDS.has(value as RequestKind);
}

function isCheckName(value: unknown): value is CheckResult['check'] {
  return typeof value === 'string' && VALID_CHECKS.has(value as CheckResult['check']);
}

function isTrigger(value: unknown): value is Trigger {
  return typeof value === 'string' && VALID_TRIGGERS.has(value as Trigger);
}

function isVouchStatus(value: unknown): value is VouchStatus {
  return typeof value === 'string' && VALID_STATUSES.has(value as VouchStatus);
}

function isLineStatus(value: unknown): value is LineMatch['status'] {
  return typeof value === 'string' && VALID_LINE_STATUSES.has(value as LineMatch['status']);
}

function isVerdict(value: unknown): value is Verdict {
  return typeof value === 'string' && VALID_VERDICTS.has(value as Verdict);
}

function isProposalState(value: unknown): value is ProposalState {
  return typeof value === 'string' && VALID_PROPOSAL_STATES.has(value as ProposalState);
}

const PROPOSAL_FIELD_SPECS: ReadonlyArray<{
  key: keyof ProposedFields;
  label: string;
  kind: 'string' | 'amount' | 'date';
}> = [
  { key: 'docNumber', label: 'Document number', kind: 'string' },
  { key: 'date', label: 'Date', kind: 'date' },
  { key: 'amount', label: 'Amount', kind: 'amount' },
  { key: 'line', label: 'Sample line', kind: 'string' },
  { key: 'role', label: 'Role', kind: 'string' },
  { key: 'total', label: 'Total', kind: 'amount' },
  { key: 'asAt', label: 'As-at date', kind: 'date' },
  { key: 'runDate', label: 'Run date', kind: 'date' },
  { key: 'reportName', label: 'Report name', kind: 'string' },
  { key: 'entityName', label: 'Entity name', kind: 'string' },
  { key: 'accountRef', label: 'Account', kind: 'string' },
  { key: 'periodStart', label: 'Period start', kind: 'date' },
  { key: 'periodEnd', label: 'Period end', kind: 'date' },
];

export function formatProposedFields(fields: ProposedFields): AuditorProposalField[] {
  const out: AuditorProposalField[] = [];
  for (const spec of PROPOSAL_FIELD_SPECS) {
    const raw = fields[spec.key];
    if (raw === undefined || raw === null) continue;
    let value: string;
    if (spec.kind === 'amount' && typeof raw === 'number') {
      value = formatAmountMinor(raw);
    } else if (spec.kind === 'date' && typeof raw === 'string') {
      value = formatDisplayDate(raw);
    } else {
      value = String(raw);
    }
    out.push({ key: spec.key, label: spec.label, value });
  }
  return out;
}

function toAuditorProposals(proposals: Proposal[] | undefined): AuditorProposal[] {
  if (!Array.isArray(proposals)) return [];
  return proposals
    .filter((p): p is Proposal => Boolean(p) && typeof p.id === 'string')
    .map((p) => ({
      id: p.id,
      fileId: p.fileId,
      fileName: p.fileName,
      state: isProposalState(p.state) ? p.state : 'proposed',
      askedBy: typeof p.askedBy === 'string' ? p.askedBy : 'unknown',
      at: typeof p.at === 'string' ? p.at : '',
      ...(typeof p.decidedBy === 'string' && p.decidedBy ? { decidedBy: p.decidedBy } : {}),
      ...(typeof p.decidedAt === 'string' && p.decidedAt ? { decidedAt: p.decidedAt } : {}),
      fields: formatProposedFields(p.fields ?? {}),
    }));
}

function isAudience(value: unknown): value is Reason['audience'] {
  return typeof value === 'string' && VALID_AUDIENCES.has(value as Reason['audience']);
}

function isAppearance(value: unknown): value is LozengeAppearance {
  return typeof value === 'string' && VALID_APPEARANCES.has(value as LozengeAppearance);
}

export function verdictAppearance(verdict: Verdict): LozengeAppearance {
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

function findAcceptedOverride(
  snapshot: Snapshot | null,
  overrides: Override[] | undefined
): Override | null {
  if (!snapshot || !Array.isArray(overrides) || overrides.length === 0) {
    return null;
  }
  for (let i = overrides.length - 1; i >= 0; i -= 1) {
    const candidate = overrides[i];
    if (candidate && candidate.runId === snapshot.runId) {
      return candidate;
    }
  }
  return null;
}

export function toAuditorView(
  meta: RequestMeta | null | undefined,
  files: FileRecord[] | null | undefined,
  run: CheckRun | null | undefined,
  extras?: AuditorViewExtras
): AuditorView {
  const safeMeta = meta ?? null;
  const safeRun = run ?? null;

  if (!safeMeta) {
    return {
      isVouchRequest: false,
      issueKey: null,
      ref: null,
      area: null,
      kind: 'sample',
      title: null,
      status: 'requested',
      statusLabel: STATUS_LABELS.requested,
      statusAppearance: STATUS_APPEARANCES.requested,
      overall: null,
      lastCheckedAt: null,
      changedAfterSubmit: false,
      files: [],
      evidenceRows: [],
      scheduleEvidence: null,
      documentEvidence: null,
      results: [],
      warnings: [],
      runs: [],
      proposals: [],
      snapshot: null,
      snapshotHistory: [],
      reopened: null,
      reopenedBanner: null,
      acceptedOverride: null,
      canAccept: false,
      canOverride: false,
    };
  }

  const safeFiles = Array.isArray(files) ? files : [];
  const activeFiles: PortalFileItem[] = safeFiles
    .filter((f): f is FileRecord => Boolean(f) && f.state === 'active')
    .map(toPortalFileItem);
  const kind: RequestKind = isRequestKind(safeMeta.kind) ? safeMeta.kind : 'sample';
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
    .filter((r): r is CheckResult => Boolean(r) && isCheckName(r.check))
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

  const rawRuns =
    Array.isArray(extras?.runs) && extras.runs.length > 0
      ? extras.runs
      : safeRun
        ? [safeRun]
        : [];
  const runs: AuditorRunSummary[] = [...rawRuns]
    .filter((r): r is CheckRun => Boolean(r) && typeof r.seq === 'number')
    .sort((a, b) => b.seq - a.seq)
    .slice(0, 10)
    .map((r) => ({
      seq: r.seq,
      trigger: isTrigger(r.trigger) ? r.trigger : 'recheck',
      at: typeof r.at === 'string' ? r.at : '',
      overall: isVerdict(r.overall) ? r.overall : 'review',
    }));

  const snapshot = safeMeta.snapshot ?? null;
  const snapshotHistory = Array.isArray(safeMeta.snapshotHistory) ? safeMeta.snapshotHistory : [];
  const reopened = safeMeta.reopened ?? null;
  const reopenedBanner = formatReopenedBanner(reopened);
  const acceptedOverride = findAcceptedOverride(snapshot, safeMeta.overrides);
  const canAccept = overall !== null && overall !== 'fail' && status !== 'accepted';
  const canOverride = overall === 'fail' && status !== 'accepted';

  return {
    isVouchRequest: true,
    issueKey: safeMeta.issueKey,
    ref: safeMeta.ref,
    area: safeMeta.area,
    kind,
    title: safeMeta.title,
    status,
    statusLabel: STATUS_LABELS[status],
    statusAppearance: STATUS_APPEARANCES[status],
    overall,
    lastCheckedAt: typeof safeRun?.at === 'string' && safeRun.at ? safeRun.at : null,
    changedAfterSubmit: Boolean(safeMeta.changedAfterSubmit),
    files: activeFiles,
    evidenceRows,
    scheduleEvidence: extras?.scheduleEvidence ?? null,
    documentEvidence: extras?.documentEvidence ?? null,
    results,
    warnings,
    runs,
    proposals: toAuditorProposals(extras?.proposals),
    snapshot,
    snapshotHistory,
    reopened,
    reopenedBanner,
    acceptedOverride,
    canAccept,
    canOverride,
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

export function formatReopenedBanner(reopened: ReopenedInfo | null | undefined): string | null {
  if (!reopened) {
    return null;
  }
  const filesText = reopened.files.length > 0 ? reopened.files.join(', ') : 'Evidence';
  const verb = reopened.reason === 'deleted_file' ? 'deleted' : 'added';
  const trimmedAt = reopened.at.trim();
  const dateText = /^\d{4}-\d{2}-\d{2}/.test(trimmedAt)
    ? formatDisplayDate(trimmedAt.slice(0, 10))
    : formatDisplayDateTime(trimmedAt);
  return `Changed after acceptance: ${filesText} ${verb} on ${dateText}. Review again before accepting.`;
}

function normalizeReopened(raw: unknown): ReopenedInfo | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const rec = raw as Record<string, unknown>;
  const at = typeof rec.at === 'string' && rec.at.trim() ? rec.at.trim() : null;
  const reason = rec.reason === 'new_file' || rec.reason === 'deleted_file' ? rec.reason : null;
  if (!at || !reason) {
    return null;
  }
  const files = Array.isArray(rec.files)
    ? rec.files.filter((f): f is string => typeof f === 'string' && f.trim().length > 0)
    : [];
  return { at, reason, files };
}

function normalizeSnapshotHistory(raw: unknown): Snapshot[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw
    .map((item) => normalizeSnapshot(item))
    .filter((item): item is Snapshot => item !== null);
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

function normalizeOverride(raw: unknown): Override | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const rec = raw as Record<string, unknown>;
  if (typeof rec.runId !== 'string' || typeof rec.reason !== 'string' || !rec.reason.trim()) {
    return null;
  }
  const checks = Array.isArray(rec.checks)
    ? rec.checks.filter((c): c is CheckResult['check'] => isCheckName(c))
    : [];
  return {
    runId: rec.runId,
    by: typeof rec.by === 'string' ? rec.by : 'unknown',
    at: typeof rec.at === 'string' ? rec.at : '',
    reason: rec.reason.trim(),
    checks,
  };
}

function normalizeNullableString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function normalizeNullableNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function normalizeScheduleEvidence(raw: unknown): ScheduleEvidence | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const rec = raw as Record<string, unknown>;
  return {
    scheduleFile: normalizeNullableString(rec.scheduleFile),
    reportFile: normalizeNullableString(rec.reportFile),
    scheduleTotalMinor: normalizeNullableNumber(rec.scheduleTotalMinor),
    reportTotalMinor: normalizeNullableNumber(rec.reportTotalMinor),
    tbAmountMinor: normalizeNullableNumber(rec.tbAmountMinor),
    asAtExpected: normalizeNullableString(rec.asAtExpected),
    asAtFound: normalizeNullableString(rec.asAtFound),
  };
}

function normalizeDocumentEvidence(raw: unknown): DocumentEvidence | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const rec = raw as Record<string, unknown>;
  return {
    entityExpected: normalizeNullableString(rec.entityExpected),
    entityFound: normalizeNullableString(rec.entityFound),
    accountExpected: normalizeNullableString(rec.accountExpected),
    accountFound: normalizeNullableString(rec.accountFound),
    periodExpected: normalizeNullableString(rec.periodExpected),
    periodFound: normalizeNullableString(rec.periodFound),
    pages: typeof rec.pages === 'number' && Number.isFinite(rec.pages) ? rec.pages : 0,
  };
}

function normalizeProposals(raw: unknown): AuditorProposal[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
    .filter((item) => typeof item.id === 'string' && item.id.trim().length > 0)
    .map((item) => {
      const fields: AuditorProposalField[] = Array.isArray(item.fields)
        ? item.fields
            .filter(
              (f): f is Record<string, unknown> =>
                Boolean(f) &&
                typeof f === 'object' &&
                typeof (f as Record<string, unknown>).label === 'string' &&
                typeof (f as Record<string, unknown>).value === 'string'
            )
            .map((f) => ({
              key: typeof f.key === 'string' ? f.key : String(f.label),
              label: f.label as string,
              value: f.value as string,
            }))
        : [];
      return {
        id: item.id as string,
        fileId: typeof item.fileId === 'string' ? item.fileId : '',
        fileName: typeof item.fileName === 'string' ? item.fileName : '',
        state: isProposalState(item.state) ? item.state : 'proposed',
        askedBy: typeof item.askedBy === 'string' ? item.askedBy : 'unknown',
        at: typeof item.at === 'string' ? item.at : '',
        ...(typeof item.decidedBy === 'string' && item.decidedBy
          ? { decidedBy: item.decidedBy }
          : {}),
        ...(typeof item.decidedAt === 'string' && item.decidedAt
          ? { decidedAt: item.decidedAt }
          : {}),
        fields,
      };
    });
}

function normalizeRuns(raw: unknown): AuditorRunSummary[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
    .filter((item) => typeof item.seq === 'number' && Number.isFinite(item.seq))
    .map((item) => ({
      seq: item.seq as number,
      trigger: isTrigger(item.trigger) ? item.trigger : 'recheck',
      at: typeof item.at === 'string' ? item.at : '',
      overall: isVerdict(item.overall) ? item.overall : 'review',
    }))
    .slice(0, 10);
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
  const kind: RequestKind = isRequestKind(rec.kind) ? rec.kind : 'sample';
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
        .filter((item) => isCheckName(item.check))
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

  const normalizedFiles = normalizePortalFileList(rec.files, 'active');
  const warnings = normalizeReasons(rec.warnings);
  const runs = normalizeRuns(rec.runs);
  const proposals = normalizeProposals(rec.proposals);
  const snapshot = normalizeSnapshot(rec.snapshot);
  const snapshotHistory = normalizeSnapshotHistory(rec.snapshotHistory);
  const reopened = normalizeReopened(rec.reopened);
  const reopenedBanner =
    typeof rec.reopenedBanner === 'string' && rec.reopenedBanner.trim()
      ? rec.reopenedBanner.trim()
      : formatReopenedBanner(reopened);
  const acceptedOverride = normalizeOverride(rec.acceptedOverride);
  const scheduleEvidence = normalizeScheduleEvidence(rec.scheduleEvidence);
  const documentEvidence = normalizeDocumentEvidence(rec.documentEvidence);
  const canAccept =
    typeof rec.canAccept === 'boolean'
      ? rec.canAccept
      : isVouchRequest && overall !== null && overall !== 'fail' && status !== 'accepted';
  const canOverride =
    typeof rec.canOverride === 'boolean'
      ? rec.canOverride
      : isVouchRequest && overall === 'fail' && status !== 'accepted';

  return {
    isVouchRequest,
    issueKey: typeof rec.issueKey === 'string' ? rec.issueKey : null,
    ref: typeof rec.ref === 'string' ? rec.ref : null,
    area: typeof rec.area === 'string' ? rec.area : null,
    kind,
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
    files: normalizedFiles,
    evidenceRows,
    scheduleEvidence,
    documentEvidence,
    results,
    warnings,
    runs,
    proposals,
    snapshot,
    snapshotHistory,
    reopened,
    reopenedBanner,
    acceptedOverride,
    canAccept,
    canOverride,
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

export function formatAuditorFileLabel(
  fileName: string | null,
  files: PortalFileItem[]
): string {
  if (!fileName) {
    return '—';
  }
  const match = files.find((f) => f.name === fileName);
  if (!match) {
    return fileName;
  }
  const countText = formatPortalFileCount(match, { showChecking: false });
  return countText ? `${fileName} (${countText})` : fileName;
}

export function formatMatchedFile(row: EvidenceRow, files: PortalFileItem[] = []): string {
  if (!row.matchedFile) {
    return '—';
  }
  const matchedRecord = files.find((f) => f.name === row.matchedFile);
  if (matchedRecord?.isSpreadsheet || isSpreadsheetFileName(row.matchedFile)) {
    const countText = matchedRecord
      ? formatPortalFileCount(matchedRecord, { showChecking: false })
      : row.matchedPages.length > 0
        ? `${row.matchedPages.length} ${row.matchedPages.length === 1 ? 'sheet' : 'sheets'}`
        : null;
    return countText ? `${row.matchedFile} (${countText})` : row.matchedFile;
  }
  if (row.matchedPages.length === 0) {
    return row.matchedFile;
  }
  const pagesLabel =
    row.matchedPages.length === 1
      ? `p. ${row.matchedPages[0]}`
      : `pp. ${row.matchedPages[0]}–${row.matchedPages[row.matchedPages.length - 1]}`;
  return `${row.matchedFile} (${pagesLabel})`;
}
