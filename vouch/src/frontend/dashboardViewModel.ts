import {
  STATUS_LABELS,
  type Blockers,
  type EngagementStatus,
  type VouchStatus,
} from '../domain/engagement';
import { formatDisplayDateTime } from '../domain/messages';

export const EMPTY_DASHBOARD_MESSAGE =
  'No Vouch requests yet. Load the demo engagement in Vouch setup, or paste a request list on the Import tab.';

export interface DashboardData {
  engagementName: string;
  status: EngagementStatus;
  blockers: Blockers;
  generatedAt: string;
}

export interface DashboardTile {
  label: string;
  value: string;
}

export interface StatusChartSlice {
  status: VouchStatus;
  label: string;
  value: number;
}

export interface AreaChartDatum {
  area: string;
  stack: 'Open' | 'With auditor' | 'Accepted';
  count: number;
}

export interface WhoToChaseRow {
  owner: string;
  open: number;
  overdue: number;
  refs: string[];
  refsDisplay: string;
}

export interface TopReasonRow {
  code: string;
  label: string;
  requests: number;
}

export interface OverdueRow {
  ref: string;
  issueKey: string;
  href: string;
  title: string;
  owner: string;
  dueDisplay: string;
  daysOverdue: number;
}

export interface EmptyDashboardViewModel {
  isEmpty: true;
  emptyMessage: string;
  summaryLine: string;
  updatedLine: string;
}

export interface PopulatedDashboardViewModel {
  isEmpty: false;
  summaryLine: string;
  updatedLine: string;
  tiles: {
    accepted: DashboardTile;
    firstTimeRight: DashboardTile;
    overdue: DashboardTile;
    needsChanges: DashboardTile;
  };
  statusChart: {
    title: 'Status';
    data: StatusChartSlice[];
  };
  areaChart: {
    title: 'By audit area';
    data: AreaChartDatum[];
  };
  whoToChase: WhoToChaseRow[];
  topReasons: TopReasonRow[];
  overdue: OverdueRow[];
}

export type DashboardViewModel = EmptyDashboardViewModel | PopulatedDashboardViewModel;

const STATUS_ORDER: VouchStatus[] = [
  'requested',
  'needs_changes',
  'submitted',
  'ready_review',
  'ready_manual',
  'accepted',
];

export function dashboardViewModel(
  data: DashboardData,
  _today?: string
): DashboardViewModel {
  const total = data.status.total;
  const accepted = data.status.byStatus.accepted ?? 0;
  const overdue = data.status.overdue;
  const needsChanges = data.status.byStatus.needs_changes ?? 0;

  const summaryLine = `${data.engagementName} · ${total} requests · ${accepted} accepted · ${overdue} overdue`;
  const updatedLine = `Updated ${formatDisplayDateTime(data.generatedAt)}`;

  if (total === 0) {
    return {
      isEmpty: true,
      emptyMessage: EMPTY_DASHBOARD_MESSAGE,
      summaryLine,
      updatedLine,
    };
  }

  const firstTimeRightValue =
    data.status.firstTimeRight.submitted === 0 ||
    data.status.firstTimeRight.percent === null
      ? 'No submissions yet'
      : `${data.status.firstTimeRight.percent}%`;

  const statusData: StatusChartSlice[] = [];
  for (const status of STATUS_ORDER) {
    const count = data.status.byStatus[status] ?? 0;
    if (count > 0) {
      statusData.push({
        status,
        label: STATUS_LABELS[status],
        value: count,
      });
    }
  }

  const areaData: AreaChartDatum[] = [];
  for (const entry of data.status.byArea) {
    const withAuditor = Math.max(0, entry.total - entry.accepted - entry.open);
    areaData.push(
      { area: entry.area, stack: 'Open', count: entry.open },
      { area: entry.area, stack: 'With auditor', count: withAuditor },
      { area: entry.area, stack: 'Accepted', count: entry.accepted }
    );
  }

  const whoToChase: WhoToChaseRow[] = data.status.byOwner
    .filter((entry) => entry.open > 0 || entry.overdue > 0)
    .sort(
      (a, b) =>
        b.overdue - a.overdue ||
        b.open - a.open ||
        a.owner.localeCompare(b.owner)
    )
    .map((entry) => ({
      owner: entry.owner,
      open: entry.open,
      overdue: entry.overdue,
      refs: entry.refs,
      refsDisplay: entry.refs.length > 0 ? entry.refs.join(', ') : '—',
    }));

  const topReasons: TopReasonRow[] = data.status.topReasons.map((reason) => ({
    code: reason.code,
    label: reason.label,
    requests: reason.count,
  }));

  const overdueRows: OverdueRow[] = data.blockers.overdue.map((item) => ({
    ref: item.ref,
    issueKey: item.issueKey,
    href: `/browse/${item.issueKey}`,
    title: item.title,
    owner: item.owner?.trim() || '—',
    dueDisplay: item.dueDisplay ?? item.dueDate ?? '—',
    daysOverdue: item.daysOverdue ?? 0,
  }));

  return {
    isEmpty: false,
    summaryLine,
    updatedLine,
    tiles: {
      accepted: { label: 'Accepted', value: `${accepted} of ${total}` },
      firstTimeRight: { label: 'First time right', value: firstTimeRightValue },
      overdue: { label: 'Overdue', value: String(overdue) },
      needsChanges: { label: 'Needs changes', value: String(needsChanges) },
    },
    statusChart: {
      title: 'Status',
      data: statusData,
    },
    areaChart: {
      title: 'By audit area',
      data: areaData,
    },
    whoToChase,
    topReasons,
    overdue: overdueRows,
  };
}
