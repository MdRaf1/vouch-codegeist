import { REASON_LABELS, formatDisplayDate } from './messages';
import type { CheckRun, RequestMeta, VouchStatus } from './types';

export type { VouchStatus } from './types';

export const STATUS_LABELS: Record<VouchStatus, string> = {
  requested: 'Requested',
  submitted: 'Submitted',
  needs_changes: 'Needs changes',
  ready_review: 'Ready for review',
  ready_manual: 'Manual check needed',
  accepted: 'Accepted',
};

export interface RequestSummary {
  issueKey: string;
  project: string;
  ref: string;
  area: string;
  kind: 'sample' | 'schedule' | 'document';
  title: string;
  owner: string | null;
  dueDate: string | null;
  status: VouchStatus;
  createdAt: string;
  submitRuns: number;
  failedSubmitRuns: number;
  firstSubmitOverall: 'pass' | 'review' | 'fail' | null;
  everFailedCodes: string[];
  lastCheckedAt: string | null;
  acceptedAt: string | null;
}

export interface BlockerItem {
  ref: string;
  issueKey: string;
  title: string;
  owner: string | null;
  dueDate: string | null;
  dueDisplay: string | null;
  status: VouchStatus;
  statusLabel: string;
  daysOverdue?: number;
  bounces?: number;
  daysOpen?: number;
}

export interface EngagementStatus {
  project: string;
  total: number;
  byStatus: Record<VouchStatus, number>;
  overdue: number;
  byArea: { area: string; total: number; accepted: number; open: number }[];
  byOwner: { owner: string; open: number; overdue: number; refs: string[] }[];
  firstTimeRight: { passedFirstTime: number; submitted: number; percent: number | null };
  topReasons: { code: string; label: string; count: number }[];
}

export interface Blockers {
  project: string;
  overdue: BlockerItem[];
  bouncedTwice: BlockerItem[];
  oldestOpen: BlockerItem[];
}

export function projectFromIssueKey(issueKey: string): string {
  const dash = issueKey.indexOf('-');
  const raw = dash === -1 ? issueKey : issueKey.slice(0, dash);
  return raw.trim().toUpperCase();
}

export function extractFailedCodesFromRun(run: CheckRun): string[] {
  if (run.trigger !== 'submit' || run.overall !== 'fail') {
    return [];
  }
  const codes = new Set<string>();
  for (const result of run.results) {
    if (result.verdict !== 'fail') continue;
    for (const reason of result.reasons) {
      if (reason.code) {
        codes.add(reason.code);
      }
    }
  }
  return Array.from(codes);
}

export function buildRequestSummary(meta: RequestMeta, runs: CheckRun[]): RequestSummary {
  const runsAsc = [...runs].sort((a, b) => a.seq - b.seq);
  const submitRunsList = runsAsc.filter((r) => r.trigger === 'submit');
  const failedSubmitRunsList = submitRunsList.filter((r) => r.overall === 'fail');

  const everFailedSet = new Set<string>();
  for (const run of failedSubmitRunsList) {
    for (const code of extractFailedCodesFromRun(run)) {
      everFailedSet.add(code);
    }
  }

  const latestRun = runsAsc.length > 0 ? runsAsc[runsAsc.length - 1] : null;
  const earliestRun = runsAsc.length > 0 ? runsAsc[0] : null;
  const owner = meta.owner?.trim() ? meta.owner.trim() : null;
  const dueDate = meta.dueDate?.trim() ? meta.dueDate.trim() : null;
  const acceptedAt = meta.snapshot?.acceptedAt ?? null;
  const createdAt = meta.createdAt?.trim() || earliestRun?.at || acceptedAt || '';

  return {
    issueKey: meta.issueKey,
    project: projectFromIssueKey(meta.issueKey),
    ref: meta.ref,
    area: meta.area,
    kind: meta.kind,
    title: meta.title,
    owner,
    dueDate,
    status: meta.status,
    createdAt,
    submitRuns: submitRunsList.length,
    failedSubmitRuns: failedSubmitRunsList.length,
    firstSubmitOverall: submitRunsList[0]?.overall ?? null,
    everFailedCodes: Array.from(everFailedSet),
    lastCheckedAt: latestRun?.at ?? null,
    acceptedAt,
  };
}

function isOpenStatus(status: VouchStatus): boolean {
  return status === 'requested' || status === 'needs_changes';
}

function isOverdueSummary(summary: RequestSummary, today: string): boolean {
  return summary.dueDate !== null && summary.dueDate < today && isOpenStatus(summary.status);
}

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

function parseIsoUtcMidnight(isoDate: string): number | null {
  const match = ISO_DATE_RE.exec(isoDate.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const ms = Date.UTC(year, month - 1, day);
  const d = new Date(ms);
  if (
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() !== month - 1 ||
    d.getUTCDate() !== day
  ) {
    return null;
  }
  return ms;
}

function daysBetweenIso(fromIsoDate: string, toIsoDate: string): number {
  const fromMs = parseIsoUtcMidnight(fromIsoDate);
  const toMs = parseIsoUtcMidnight(toIsoDate);
  if (fromMs === null || toMs === null) return 0;
  return Math.max(0, Math.floor((toMs - fromMs) / MS_PER_DAY));
}

export function engagementStatus(
  summaries: RequestSummary[],
  today: string,
  projectOverride?: string
): EngagementStatus {
  const project = projectOverride?.trim().toUpperCase() || summaries[0]?.project || '';

  const byStatus: Record<VouchStatus, number> = {
    requested: 0,
    submitted: 0,
    needs_changes: 0,
    ready_review: 0,
    ready_manual: 0,
    accepted: 0,
  };

  let overdue = 0;
  const areaMap = new Map<string, { area: string; total: number; accepted: number; open: number }>();
  const ownerMap = new Map<string, { owner: string; open: number; overdue: number; refs: string[] }>();
  let submitted = 0;
  let passedFirstTime = 0;
  const reasonCounts = new Map<string, number>();

  for (const s of summaries) {
    byStatus[s.status] = (byStatus[s.status] ?? 0) + 1;

    const open = isOpenStatus(s.status);
    const isOverdue = isOverdueSummary(s, today);
    if (isOverdue) {
      overdue += 1;
    }

    const areaEntry = areaMap.get(s.area) ?? { area: s.area, total: 0, accepted: 0, open: 0 };
    areaEntry.total += 1;
    if (s.status === 'accepted') areaEntry.accepted += 1;
    if (open) areaEntry.open += 1;
    areaMap.set(s.area, areaEntry);

    if (s.owner !== null && s.owner.trim() !== '') {
      const ownerKey = s.owner.trim();
      const ownerEntry = ownerMap.get(ownerKey) ?? { owner: ownerKey, open: 0, overdue: 0, refs: [] };
      if (open) {
        ownerEntry.open += 1;
        ownerEntry.refs.push(s.ref);
      }
      if (isOverdue) ownerEntry.overdue += 1;
      ownerMap.set(ownerKey, ownerEntry);
    }

    if (s.submitRuns >= 1) {
      submitted += 1;
      if (s.firstSubmitOverall !== 'fail' && s.firstSubmitOverall !== null) {
        passedFirstTime += 1;
      }
    }

    for (const code of new Set(s.everFailedCodes)) {
      reasonCounts.set(code, (reasonCounts.get(code) ?? 0) + 1);
    }
  }

  const byArea = Array.from(areaMap.values()).sort((a, b) => a.area.localeCompare(b.area));
  const byOwner = Array.from(ownerMap.values())
    .map((entry) => ({
      ...entry,
      refs: [...entry.refs].sort((a, b) => a.localeCompare(b)),
    }))
    .sort((a, b) => a.owner.localeCompare(b.owner));

  const percent = submitted === 0 ? null : Math.round((passedFirstTime / submitted) * 100);

  const topReasons = Array.from(reasonCounts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 5)
    .map(([code, count]) => ({
      code,
      label: REASON_LABELS[code] ?? code,
      count,
    }));

  return {
    project,
    total: summaries.length,
    byStatus,
    overdue,
    byArea,
    byOwner,
    firstTimeRight: { passedFirstTime, submitted, percent },
    topReasons,
  };
}

function toBaseBlocker(s: RequestSummary): BlockerItem {
  return {
    ref: s.ref,
    issueKey: s.issueKey,
    title: s.title,
    owner: s.owner,
    dueDate: s.dueDate,
    dueDisplay: s.dueDate ? formatDisplayDate(s.dueDate) : null,
    status: s.status,
    statusLabel: STATUS_LABELS[s.status],
  };
}

export function blockers(
  summaries: RequestSummary[],
  today: string,
  projectOverride?: string
): Blockers {
  const project = projectOverride?.trim().toUpperCase() || summaries[0]?.project || '';

  const overdue: BlockerItem[] = summaries
    .filter((s) => isOverdueSummary(s, today))
    .map((s) => ({
      ...toBaseBlocker(s),
      daysOverdue: daysBetweenIso(s.dueDate!, today),
    }))
    .sort((a, b) => (b.daysOverdue ?? 0) - (a.daysOverdue ?? 0) || a.issueKey.localeCompare(b.issueKey));

  const bouncedTwice: BlockerItem[] = summaries
    .filter((s) => s.failedSubmitRuns >= 2 && s.status !== 'accepted')
    .map((s) => ({
      ...toBaseBlocker(s),
      bounces: s.failedSubmitRuns,
    }))
    .sort((a, b) => (b.bounces ?? 0) - (a.bounces ?? 0) || a.issueKey.localeCompare(b.issueKey));

  const oldestOpen: BlockerItem[] = summaries
    .filter((s) => isOpenStatus(s.status))
    .sort((a, b) => {
      if (!a.createdAt && !b.createdAt) return a.issueKey.localeCompare(b.issueKey);
      if (!a.createdAt) return 1;
      if (!b.createdAt) return -1;
      return a.createdAt.localeCompare(b.createdAt) || a.issueKey.localeCompare(b.issueKey);
    })
    .slice(0, 5)
    .map((s) => ({
      ...toBaseBlocker(s),
      daysOpen: s.createdAt ? daysBetweenIso(s.createdAt.slice(0, 10), today) : 0,
    }));

  return {
    project,
    overdue,
    bouncedTwice,
    oldestOpen,
  };
}
