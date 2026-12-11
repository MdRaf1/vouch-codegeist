import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  blockers,
  engagementStatus,
  type RequestSummary,
} from '../../src/domain/engagement';
import { REASON_LABELS } from '../../src/domain/messages';

function makeSummary(overrides: Partial<RequestSummary> = {}): RequestSummary {
  return {
    issueKey: 'VCH-1',
    project: 'VCH',
    ref: 'PBC-001',
    area: 'Revenue',
    kind: 'sample',
    title: 'Revenue sample',
    owner: 'Alice',
    dueDate: '2026-12-20',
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

describe('engagementStatus', () => {
  test('computes status counts, areas, owners, overdue, first-time-right and top reasons for a 6-request fixture', () => {
    const today = '2026-12-11';
    const summaries: RequestSummary[] = [
      // 1. Revenue, Alice, requested, overdue (due < today)
      makeSummary({
        issueKey: 'VCH-1',
        ref: 'PBC-001',
        area: 'Revenue',
        owner: 'Alice',
        dueDate: '2026-12-05',
        status: 'requested',
        createdAt: '2026-12-01T00:00:00.000Z',
      }),
      // 2. Revenue, Alice, accepted (due < today but NOT overdue because accepted), passed first time
      makeSummary({
        issueKey: 'VCH-2',
        ref: 'PBC-002',
        area: 'Revenue',
        owner: 'Alice',
        dueDate: '2026-12-04',
        status: 'accepted',
        createdAt: '2026-12-02T00:00:00.000Z',
        submitRuns: 1,
        failedSubmitRuns: 0,
        firstSubmitOverall: 'pass',
        everFailedCodes: [],
        acceptedAt: '2026-12-06T00:00:00.000Z',
      }),
      // 3. Payables, Bob, needs_changes, overdue, failed twice
      makeSummary({
        issueKey: 'VCH-3',
        ref: 'PBC-003',
        area: 'Payables',
        owner: 'Bob',
        dueDate: '2026-12-08',
        status: 'needs_changes',
        createdAt: '2026-12-03T00:00:00.000Z',
        submitRuns: 2,
        failedSubmitRuns: 2,
        firstSubmitOverall: 'fail',
        everFailedCodes: ['MISSING_LINES', 'AMOUNT_MISMATCH'],
      }),
      // 4. Payables, Bob, ready_review (due < today, NOT overdue because not requested/needs_changes), passed first time (review)
      makeSummary({
        issueKey: 'VCH-4',
        ref: 'PBC-004',
        area: 'Payables',
        owner: 'Bob',
        dueDate: '2026-12-09',
        status: 'ready_review',
        createdAt: '2026-12-04T00:00:00.000Z',
        submitRuns: 1,
        failedSubmitRuns: 0,
        firstSubmitOverall: 'review',
        everFailedCodes: [],
      }),
      // 5. Cash, Alice, submitted (due < today, NOT overdue), not yet counted as failed
      makeSummary({
        issueKey: 'VCH-5',
        ref: 'PBC-005',
        area: 'Cash',
        owner: 'Alice',
        dueDate: '2026-12-10',
        status: 'submitted',
        createdAt: '2026-12-05T00:00:00.000Z',
      }),
      // 6. Cash, Bob, requested, NOT overdue (due === today)
      makeSummary({
        issueKey: 'VCH-6',
        ref: 'PBC-006',
        area: 'Cash',
        owner: 'Bob',
        dueDate: '2026-12-11',
        status: 'requested',
        createdAt: '2026-12-06T00:00:00.000Z',
      }),
    ];

    const status = engagementStatus(summaries, today);

    expect(status.project).toBe('VCH');
    expect(status.total).toBe(6);
    expect(status.byStatus).toEqual({
      requested: 2,
      submitted: 1,
      needs_changes: 1,
      ready_review: 1,
      ready_manual: 0,
      accepted: 1,
    });
    // Only VCH-1 (requested, due 12-05) and VCH-3 (needs_changes, due 12-08) are overdue
    expect(status.overdue).toBe(2);

    expect(status.byArea).toEqual([
      { area: 'Cash', total: 2, accepted: 0, open: 1 },
      { area: 'Payables', total: 2, accepted: 0, open: 1 },
      { area: 'Revenue', total: 2, accepted: 1, open: 1 },
    ]);

    expect(status.byOwner).toEqual([
      { owner: 'Alice', open: 1, overdue: 1, refs: ['PBC-001'] },
      { owner: 'Bob', open: 2, overdue: 1, refs: ['PBC-003', 'PBC-006'] },
    ]);

    // 2 of 3 submitted requests passed first time (VCH-2 pass, VCH-4 review; VCH-3 fail) -> 67%
    expect(status.firstTimeRight).toEqual({
      passedFirstTime: 2,
      submitted: 3,
      percent: 67,
    });

    expect(status.topReasons).toEqual([
      { code: 'AMOUNT_MISMATCH', label: REASON_LABELS.AMOUNT_MISMATCH, count: 1 },
      { code: 'MISSING_LINES', label: REASON_LABELS.MISSING_LINES, count: 1 },
    ]);
  });

  test('overdue counts only requested and needs_changes with dueDate strictly before today', () => {
    const today = '2026-12-11';
    const summaries: RequestSummary[] = [
      makeSummary({ issueKey: 'VCH-1', status: 'requested', dueDate: '2026-12-10' }),
      makeSummary({ issueKey: 'VCH-2', status: 'needs_changes', dueDate: '2026-12-10' }),
      makeSummary({ issueKey: 'VCH-3', status: 'submitted', dueDate: '2026-12-01' }),
      makeSummary({ issueKey: 'VCH-4', status: 'ready_review', dueDate: '2026-12-01' }),
      makeSummary({ issueKey: 'VCH-5', status: 'ready_manual', dueDate: '2026-12-01' }),
      makeSummary({ issueKey: 'VCH-6', status: 'accepted', dueDate: '2026-12-01' }),
      makeSummary({ issueKey: 'VCH-7', status: 'requested', dueDate: '2026-12-11' }),
      makeSummary({ issueKey: 'VCH-8', status: 'requested', dueDate: null }),
    ];

    const status = engagementStatus(summaries, today);
    expect(status.overdue).toBe(2);
  });

  test('firstTimeRight returns percent: null when no requests have been submitted', () => {
    const status = engagementStatus([makeSummary()], '2026-12-11');
    expect(status.firstTimeRight).toEqual({
      passedFirstTime: 0,
      submitted: 0,
      percent: null,
    });
  });

  test('topReasons orders by request count descending and caps at top 5', () => {
    const summaries: RequestSummary[] = [
      makeSummary({ issueKey: 'VCH-1', everFailedCodes: ['MISSING_LINES', 'AMOUNT_MISMATCH', 'NO_REPORT'] }),
      makeSummary({ issueKey: 'VCH-2', everFailedCodes: ['MISSING_LINES', 'AMOUNT_MISMATCH', 'PERIOD_SHORT'] }),
      makeSummary({ issueKey: 'VCH-3', everFailedCodes: ['MISSING_LINES', 'PAGES_MISSING', 'WRONG_ACCOUNT'] }),
      makeSummary({ issueKey: 'VCH-4', everFailedCodes: ['AMOUNT_MISMATCH', 'NO_REPORT'] }),
      makeSummary({ issueKey: 'VCH-5', everFailedCodes: ['MISSING_LINES', 'SCANNED_PDF'] }),
    ];

    const status = engagementStatus(summaries, '2026-12-11');
    expect(status.topReasons).toHaveLength(5);
    expect(status.topReasons[0]).toEqual({
      code: 'MISSING_LINES',
      label: REASON_LABELS.MISSING_LINES,
      count: 4,
    });
    expect(status.topReasons[1]).toEqual({
      code: 'AMOUNT_MISMATCH',
      label: REASON_LABELS.AMOUNT_MISMATCH,
      count: 3,
    });
    expect(status.topReasons[2]).toEqual({
      code: 'NO_REPORT',
      label: REASON_LABELS.NO_REPORT,
      count: 2,
    });
  });
});

describe('blockers', () => {
  test('returns overdue sorted by daysOverdue desc, bouncedTwice excluding accepted, and top 5 oldestOpen', () => {
    const today = '2026-12-11';
    const summaries: RequestSummary[] = [
      makeSummary({
        issueKey: 'VCH-1',
        ref: 'PBC-001',
        status: 'requested',
        dueDate: '2026-12-08',
        createdAt: '2026-12-01T00:00:00.000Z',
      }),
      makeSummary({
        issueKey: 'VCH-2',
        ref: 'PBC-002',
        status: 'needs_changes',
        dueDate: '2026-12-01',
        createdAt: '2026-12-02T00:00:00.000Z',
        submitRuns: 3,
        failedSubmitRuns: 3,
        firstSubmitOverall: 'fail',
      }),
      makeSummary({
        issueKey: 'VCH-3',
        ref: 'PBC-003',
        status: 'accepted',
        dueDate: '2026-12-01',
        createdAt: '2026-11-25T00:00:00.000Z',
        submitRuns: 3,
        failedSubmitRuns: 2,
        firstSubmitOverall: 'fail',
      }),
      makeSummary({
        issueKey: 'VCH-4',
        ref: 'PBC-004',
        status: 'needs_changes',
        dueDate: '2026-12-20',
        createdAt: '2026-12-03T00:00:00.000Z',
        submitRuns: 2,
        failedSubmitRuns: 2,
        firstSubmitOverall: 'fail',
      }),
      makeSummary({
        issueKey: 'VCH-5',
        ref: 'PBC-005',
        status: 'requested',
        dueDate: '2026-12-20',
        createdAt: '2026-12-04T00:00:00.000Z',
      }),
      makeSummary({
        issueKey: 'VCH-6',
        ref: 'PBC-006',
        status: 'requested',
        dueDate: '2026-12-20',
        createdAt: '2026-12-05T00:00:00.000Z',
      }),
      makeSummary({
        issueKey: 'VCH-7',
        ref: 'PBC-007',
        status: 'requested',
        dueDate: '2026-12-20',
        createdAt: '2026-12-06T00:00:00.000Z',
      }),
    ];

    const result = blockers(summaries, today);
    expect(result.project).toBe('VCH');

    expect(result.overdue.map((i) => ({ key: i.issueKey, daysOverdue: i.daysOverdue }))).toEqual([
      { key: 'VCH-2', daysOverdue: 10 },
      { key: 'VCH-1', daysOverdue: 3 },
    ]);

    expect(result.bouncedTwice.map((i) => ({ key: i.issueKey, bounces: i.bounces }))).toEqual([
      { key: 'VCH-2', bounces: 3 },
      { key: 'VCH-4', bounces: 2 },
    ]);

    expect(result.oldestOpen.map((i) => ({ key: i.issueKey, daysOpen: i.daysOpen }))).toEqual([
      { key: 'VCH-1', daysOpen: 10 },
      { key: 'VCH-2', daysOpen: 9 },
      { key: 'VCH-4', daysOpen: 8 },
      { key: 'VCH-5', daysOpen: 7 },
      { key: 'VCH-6', daysOpen: 6 },
    ]);
  });
});

describe('REASON_LABELS', () => {
  test('every reason code emitted in src/domain/ has a non-empty label in REASON_LABELS', () => {
    const domainDir = path.resolve(__dirname, '../../src/domain');
    const files = fs.readdirSync(domainDir).filter((f) => f.endsWith('.ts'));
    const codeRe = /code:\s*['"]([A-Z0-9_]+)['"]/g;
    const foundCodes = new Set<string>();

    for (const file of files) {
      const content = fs.readFileSync(path.join(domainDir, file), 'utf8');
      let match: RegExpExecArray | null;
      while ((match = codeRe.exec(content)) !== null) {
        foundCodes.add(match[1]);
      }
    }

    expect(foundCodes.size).toBeGreaterThan(0);
    for (const code of foundCodes) {
      expect(REASON_LABELS[code], `Missing REASON_LABELS entry for ${code}`).toBeTruthy();
      expect(typeof REASON_LABELS[code]).toBe('string');
      expect(REASON_LABELS[code].trim().length).toBeGreaterThan(0);
    }
  });
});

describe('site-check fixes: byOwner refs, null owners, statusLabel & dueDisplay', () => {
  test('owner with 1 open item lists that ref; request with no owner appears in no byOwner entry and keeps owner: null in blockers', () => {
    const summaries: RequestSummary[] = [
      makeSummary({
        issueKey: 'VCH-1',
        ref: 'PBC-001',
        owner: null,
        dueDate: '2026-12-05',
        status: 'requested',
      }),
      makeSummary({
        issueKey: 'VCH-34',
        ref: 'PBC-034',
        owner: 'Tanvir',
        dueDate: '2026-12-20',
        status: 'needs_changes',
      }),
      makeSummary({
        issueKey: 'VCH-35',
        ref: 'PBC-035',
        owner: 'Tanvir',
        dueDate: '2026-12-01',
        status: 'accepted',
      }),
    ];

    const st = engagementStatus(summaries, '2026-12-11');
    expect(st.byOwner).toEqual([
      { owner: 'Tanvir', open: 1, overdue: 0, refs: ['PBC-034'] },
    ]);
    for (const entry of st.byOwner) {
      expect(entry.refs).not.toContain('PBC-001');
    }

    const blk = blockers(summaries, '2026-12-11');
    const pbc1 = blk.overdue.find((b) => b.ref === 'PBC-001');
    expect(pbc1).toBeDefined();
    expect(pbc1?.owner).toBeNull();
  });

  test('blocker items include statusLabel and dueDisplay while keeping status and ISO dueDate', () => {
    const summaries: RequestSummary[] = [
      makeSummary({
        issueKey: 'VCH-10',
        ref: 'PBC-010',
        status: 'needs_changes',
        dueDate: '2026-12-05',
        failedSubmitRuns: 2,
      }),
      makeSummary({
        issueKey: 'VCH-11',
        ref: 'PBC-011',
        status: 'ready_manual',
        dueDate: null,
        failedSubmitRuns: 2,
      }),
    ];

    const blk = blockers(summaries, '2026-12-11');
    expect(blk.overdue[0]).toMatchObject({
      ref: 'PBC-010',
      status: 'needs_changes',
      statusLabel: 'Needs changes',
      dueDate: '2026-12-05',
      dueDisplay: '5 Dec 2026',
    });
    const manualItem = blk.bouncedTwice.find((b) => b.ref === 'PBC-011');
    expect(manualItem).toMatchObject({
      ref: 'PBC-011',
      status: 'ready_manual',
      statusLabel: 'Manual check needed',
      dueDate: null,
      dueDisplay: null,
    });
  });
});
