import { describe, expect, test } from 'vitest';
import {
  blockers,
  engagementStatus,
  STATUS_LABELS,
  type RequestSummary,
} from '../../src/domain/engagement';
import { formatDisplayDateTime } from '../../src/domain/messages';
import {
  AREA_COLOR_PALETTE,
  dashboardViewModel,
  resolveInitialProjectTab,
  EMPTY_DASHBOARD_MESSAGE,
  STATUS_COLOR_PALETTE,
  type DashboardData,
} from '../../src/frontend/dashboardViewModel';

const TODAY = '2026-12-20';
const GENERATED_AT = '2026-12-20T09:30:00.000Z';

function makeSummary(overrides: Partial<RequestSummary>): RequestSummary {
  return {
    issueKey: 'VCH-1',
    project: 'VCH',
    ref: 'PBC-001',
    area: 'Revenue',
    kind: 'sample',
    title: 'Sales invoices',
    owner: 'Alice',
    dueDate: '2026-12-25',
    status: 'requested',
    createdAt: '2026-12-01T00:00:00.000Z',
    submitRuns: 0,
    failedSubmitRuns: 0,
    firstSubmitOverall: null,
    everFailedCodes: [],
    lastCheckedAt: null,
    acceptedAt: null,
    ...overrides,
  };
}

function makeDashboardData(
  summaries: RequestSummary[],
  engagementName = 'Acme Trading Ltd'
): DashboardData {
  return {
    engagementName,
    status: engagementStatus(summaries, TODAY, 'VCH'),
    blockers: blockers(summaries, TODAY, 'VCH'),
    generatedAt: GENERATED_AT,
  };
}

describe('dashboardViewModel', () => {
  test('builds tiles, chart rows, and tables for a 6-request fixture', () => {
    const summaries: RequestSummary[] = [
      // 1. Accepted, first-time right (Revenue)
      makeSummary({
        issueKey: 'VCH-1',
        ref: 'PBC-001',
        area: 'Revenue',
        title: 'Sales cutoff sample',
        owner: 'Alice',
        dueDate: '2026-12-10',
        status: 'accepted',
        submitRuns: 1,
        failedSubmitRuns: 0,
        firstSubmitOverall: 'pass',
        acceptedAt: '2026-12-12T10:00:00.000Z',
      }),
      // 2. Accepted, failed first then passed (Revenue)
      makeSummary({
        issueKey: 'VCH-2',
        ref: 'PBC-002',
        area: 'Revenue',
        title: 'Credit notes sample',
        owner: 'Alice',
        dueDate: '2026-12-15',
        status: 'accepted',
        submitRuns: 2,
        failedSubmitRuns: 1,
        firstSubmitOverall: 'fail',
        everFailedCodes: ['AMOUNT_MISMATCH'],
        acceptedAt: '2026-12-16T10:00:00.000Z',
      }),
      // 3. Ready for review (with auditor), first-time right (Revenue)
      makeSummary({
        issueKey: 'VCH-3',
        ref: 'PBC-003',
        area: 'Revenue',
        title: 'AR aging schedule',
        owner: 'Bob',
        dueDate: '2026-12-18',
        status: 'ready_review',
        submitRuns: 1,
        failedSubmitRuns: 0,
        firstSubmitOverall: 'pass',
      }),
      // 4. Needs changes, overdue by 5 days (Cash)
      makeSummary({
        issueKey: 'VCH-4',
        ref: 'PBC-004',
        area: 'Cash',
        title: 'Bank statements',
        owner: 'Bob',
        dueDate: '2026-12-15',
        status: 'needs_changes',
        submitRuns: 2,
        failedSubmitRuns: 2,
        firstSubmitOverall: 'fail',
        everFailedCodes: ['AMOUNT_MISMATCH', 'PERIOD_SHORT'],
      }),
      // 5. Requested, overdue by 8 days (Cash)
      makeSummary({
        issueKey: 'VCH-5',
        ref: 'PBC-005',
        area: 'Cash',
        title: 'Bank reconciliation',
        owner: 'Carol',
        dueDate: '2026-12-12',
        status: 'requested',
      }),
      // 6. Requested, not overdue (Cash)
      makeSummary({
        issueKey: 'VCH-6',
        ref: 'PBC-006',
        area: 'Cash',
        title: 'Petty cash count',
        owner: 'Bob',
        dueDate: '2026-12-28',
        status: 'requested',
      }),
    ];

    const vm = dashboardViewModel(makeDashboardData(summaries), TODAY);

    expect(vm.isEmpty).toBe(false);
    if (vm.isEmpty) return;

    expect(vm.summaryLine).toBe('Acme Trading Ltd · 6 requests · 2 accepted · 2 overdue');
    expect(vm.updatedLine).toBe(`Updated ${formatDisplayDateTime(GENERATED_AT)}`);

    // Four tiles
    expect(vm.tiles.accepted).toEqual({ label: 'Accepted', value: '2 of 6' });
    // 4 submitted (VCH-1..4), 2 passed first time (VCH-1, VCH-3) => 50%
    expect(vm.tiles.firstTimeRight).toEqual({ label: 'First time right', value: '50%' });
    expect(vm.tiles.overdue).toEqual({ label: 'Overdue', value: '2' });
    expect(vm.tiles.needsChanges).toEqual({ label: 'Needs changes', value: '1' });

    // DonutChart "Status": only non-zero statuses, labelled with STATUS_LABELS
    expect(vm.statusChart.title).toBe('Status');
    expect(vm.statusChart.data).toEqual([
      { status: 'requested', label: STATUS_LABELS.requested, value: 2 },
      { status: 'needs_changes', label: STATUS_LABELS.needs_changes, value: 1 },
      { status: 'ready_review', label: STATUS_LABELS.ready_review, value: 1 },
      { status: 'accepted', label: STATUS_LABELS.accepted, value: 2 },
    ]);
    expect(vm.statusChart.colorPalette).toEqual(STATUS_COLOR_PALETTE);

    // HorizontalStackBarChart "By audit area"
    // Cash: total 3, accepted 0, open 3, withAuditor 0
    // Revenue: total 3, accepted 2, open 0, withAuditor 1
    expect(vm.areaChart.title).toBe('By audit area');
    expect(vm.areaChart.data).toEqual([
      { area: 'Cash', stack: 'Open', count: 3 },
      { area: 'Cash', stack: 'With auditor', count: 0 },
      { area: 'Cash', stack: 'Accepted', count: 0 },
      { area: 'Revenue', stack: 'Open', count: 0 },
      { area: 'Revenue', stack: 'With auditor', count: 1 },
      { area: 'Revenue', stack: 'Accepted', count: 2 },
    ]);
    expect(vm.areaChart.colorPalette).toEqual(AREA_COLOR_PALETTE);
    expect(vm.areaRows).toEqual([
      { area: 'Cash', open: 3, withAuditor: 0, accepted: 0, total: 3 },
      { area: 'Revenue', open: 0, withAuditor: 1, accepted: 2, total: 3 },
    ]);

    // Who to chase: overdue desc, then open desc (Alice has 0 open so excluded)
    // Bob: 1 overdue, 2 open; Carol: 1 overdue, 1 open
    expect(vm.whoToChase).toEqual([
      {
        owner: 'Bob',
        open: 2,
        overdue: 1,
        refs: ['PBC-004', 'PBC-006'],
        refsDisplay: 'PBC-004, PBC-006',
      },
      {
        owner: 'Carol',
        open: 1,
        overdue: 1,
        refs: ['PBC-005'],
        refsDisplay: 'PBC-005',
      },
    ]);

    // Top reasons
    expect(vm.topReasons).toEqual([
      { code: 'AMOUNT_MISMATCH', label: 'Amount differs', requests: 2 },
      { code: 'PERIOD_SHORT', label: 'Wrong period', requests: 1 },
    ]);

    // Overdue table: daysOverdue desc
    expect(vm.overdue).toEqual([
      {
        ref: 'PBC-005',
        issueKey: 'VCH-5',
        href: '/browse/VCH-5',
        title: 'Bank reconciliation',
        owner: 'Carol',
        dueDisplay: '12 Dec 2026',
        daysOverdue: 8,
      },
      {
        ref: 'PBC-004',
        issueKey: 'VCH-4',
        href: '/browse/VCH-4',
        title: 'Bank statements',
        owner: 'Bob',
        dueDisplay: '15 Dec 2026',
        daysOverdue: 5,
      },
    ]);
  });

  test('shows "No submissions yet" for First time right when there are zero submissions', () => {
    const summaries: RequestSummary[] = [
      makeSummary({
        issueKey: 'VCH-1',
        ref: 'PBC-001',
        status: 'requested',
        dueDate: '2026-12-30',
        submitRuns: 0,
      }),
    ];

    const vm = dashboardViewModel(makeDashboardData(summaries), TODAY);

    expect(vm.isEmpty).toBe(false);
    if (vm.isEmpty) return;

    expect(vm.tiles.firstTimeRight).toEqual({
      label: 'First time right',
      value: 'No submissions yet',
    });
    expect(vm.topReasons).toEqual([]);
    expect(vm.overdue).toEqual([]);
  });

  test('returns empty state with no chart props when there are no requests', () => {
    const vm = dashboardViewModel(makeDashboardData([]), TODAY);

    expect(vm.isEmpty).toBe(true);
    if (!vm.isEmpty) return;

    expect(vm.emptyMessage).toBe(EMPTY_DASHBOARD_MESSAGE);
    expect(vm.emptyMessage).toBe(
      'No Vouch requests yet. Load the demo engagement in Vouch setup, or paste a request list on the Import tab.'
    );
    expect('statusChart' in vm).toBe(false);
    expect('areaChart' in vm).toBe(false);
  });

  test('orders status slices Requested, Needs changes, Ready for review, Manual check needed, Accepted (and Submitted last if non-zero) with fixed ADS hex palettes', () => {
    const summaries: RequestSummary[] = [
      makeSummary({ issueKey: 'VCH-1', ref: 'PBC-001', status: 'accepted' }),
      makeSummary({ issueKey: 'VCH-2', ref: 'PBC-002', status: 'submitted' }),
      makeSummary({ issueKey: 'VCH-3', ref: 'PBC-003', status: 'ready_manual' }),
      makeSummary({ issueKey: 'VCH-4', ref: 'PBC-004', status: 'ready_review' }),
      makeSummary({ issueKey: 'VCH-5', ref: 'PBC-005', status: 'needs_changes' }),
      makeSummary({ issueKey: 'VCH-6', ref: 'PBC-006', status: 'requested' }),
    ];

    const vm = dashboardViewModel(makeDashboardData(summaries), TODAY);
    expect(vm.isEmpty).toBe(false);
    if (vm.isEmpty) return;

    expect(vm.statusChart.data.map((s) => s.label)).toEqual([
      'Requested',
      'Needs changes',
      'Ready for review',
      'Manual check needed',
      'Accepted',
      'Submitted',
    ]);

    expect(STATUS_COLOR_PALETTE).toEqual([
      { key: 'Requested', value: '#8C8F97' },
      { key: 'Needs changes', value: '#E2483D' },
      { key: 'Ready for review', value: '#357DE8' },
      { key: 'Manual check needed', value: '#E06C00' },
      { key: 'Accepted', value: '#22A06B' },
      { key: 'Submitted', value: '#4688EC' },
    ]);

    expect(AREA_COLOR_PALETTE).toEqual([
      { key: 'Open', value: '#8C8F97' },
      { key: 'With auditor', value: '#357DE8' },
      { key: 'Accepted', value: '#22A06B' },
    ]);
  });
});

describe('resolveInitialProjectTab', () => {
  test('opens Dashboard (1) when project already has Vouch requests, Import (0) otherwise', () => {
    expect(resolveInitialProjectTab({ status: { total: 36 } })).toBe(1);
    expect(resolveInitialProjectTab({ body: { status: { total: 1 } } })).toBe(1);
    expect(resolveInitialProjectTab({ status: { total: 0 } })).toBe(0);
    expect(resolveInitialProjectTab({ error: 'not found or no access' })).toBe(0);
    expect(resolveInitialProjectTab(null)).toBe(0);
  });
});
