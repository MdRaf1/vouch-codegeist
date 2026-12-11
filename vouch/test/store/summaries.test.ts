import { describe, expect, test } from 'vitest';
import type { CheckRun, RequestMeta } from '../../src/domain/types';
import {
  REQUESTS_INDEX_KEY,
  latestRunKey,
  requestKey,
  runKey,
  runsIndexKey,
  summaryKey,
} from '../../src/store/keys';
import { createRepo, type KvsLike } from '../../src/store/repo';

function makeMemoryKvs(): KvsLike & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>();
  return {
    data,
    async get<T>(key: string): Promise<T | undefined> {
      return data.get(key) as T | undefined;
    },
    async set(key: string, value: unknown): Promise<void> {
      data.set(key, value);
    },
  };
}

function makeRequest(overrides: Partial<RequestMeta> = {}): RequestMeta {
  return {
    issueKey: 'VCH-1',
    ref: 'PBC-001',
    area: 'Revenue',
    kind: 'sample',
    title: 'Revenue sample testing',
    sampleLines: [],
    status: 'requested',
    owner: 'Alice',
    dueDate: '2026-12-20',
    createdAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeRun(seq: number, overrides: Partial<CheckRun> = {}): CheckRun {
  return {
    id: `run-${seq}`,
    issueKey: 'VCH-1',
    seq,
    trigger: 'submit',
    at: `2026-12-0${seq}T10:00:00.000Z`,
    ruleVersion: '1',
    files: [],
    lines: [],
    results: [],
    warnings: [],
    overall: 'pass',
    ...overrides,
  };
}

describe('request summaries in repo', () => {
  test('keeps summary current on saveRequest and saveRun and filters by project', async () => {
    const mem = makeMemoryKvs();
    const repo = createRepo(mem);

    const req1 = makeRequest({ issueKey: 'VCH-1', ref: 'PBC-001' });
    const req2 = makeRequest({ issueKey: 'AUD-1', ref: 'PBC-001', area: 'Cash' });
    await repo.saveRequest(req1);
    await repo.saveRequest(req2);

    // Upload run does not count as submit run
    await repo.saveRun(
      makeRun(1, {
        issueKey: 'VCH-1',
        trigger: 'upload',
        overall: 'fail',
        results: [
          {
            check: 'complete',
            verdict: 'fail',
            reasons: [{ code: 'MISSING_LINES', message: 'missing', audience: 'both' }],
          },
        ],
      })
    );

    // First submit run fails with AMOUNT_MISMATCH
    await repo.saveRun(
      makeRun(2, {
        issueKey: 'VCH-1',
        trigger: 'submit',
        overall: 'fail',
        results: [
          {
            check: 'linked',
            verdict: 'fail',
            reasons: [{ code: 'AMOUNT_MISMATCH', message: 'mismatch', audience: 'both' }],
          },
        ],
      })
    );

    // Second submit run passes
    await repo.saveRun(
      makeRun(3, {
        issueKey: 'VCH-1',
        trigger: 'submit',
        overall: 'pass',
        results: [{ check: 'linked', verdict: 'pass', reasons: [] }],
      })
    );

    // Status changes to accepted
    await repo.saveRequest({
      ...req1,
      status: 'accepted',
      snapshot: {
        runId: 'run-3',
        seq: 3,
        acceptedBy: 'aud-1',
        acceptedAt: '2026-12-05T12:00:00.000Z',
        fileHashes: {},
      },
    });

    const vchSummaries = await repo.listRequestSummaries('vch');
    expect(vchSummaries).toHaveLength(1);
    expect(vchSummaries[0]).toEqual({
      issueKey: 'VCH-1',
      project: 'VCH',
      ref: 'PBC-001',
      area: 'Revenue',
      kind: 'sample',
      title: 'Revenue sample testing',
      owner: 'Alice',
      dueDate: '2026-12-20',
      status: 'accepted',
      createdAt: '2026-12-01T00:00:00.000Z',
      submitRuns: 2,
      failedSubmitRuns: 1,
      firstSubmitOverall: 'fail',
      everFailedCodes: ['AMOUNT_MISMATCH'],
      lastCheckedAt: '2026-12-03T10:00:00.000Z',
      acceptedAt: '2026-12-05T12:00:00.000Z',
    });

    expect(await repo.listProjects()).toEqual(['AUD', 'VCH']);
  });

  test('builds summary on the fly for pre-Plan-3 requests with meta and runs but no stored summary record', async () => {
    const mem = makeMemoryKvs();
    const repo = createRepo(mem);

    // Seed KVS directly as pre-Plan-3 data (no summaryKey written, no createdAt on RequestMeta)
    const legacyMeta: RequestMeta = {
      issueKey: 'VCH-4',
      ref: 'PBC-004',
      area: 'Payables',
      kind: 'schedule',
      title: 'AP ageing schedule',
      sampleLines: [],
      status: 'needs_changes',
      owner: 'Bob',
      dueDate: '2026-12-05',
    };
    const run1 = makeRun(1, {
      issueKey: 'VCH-4',
      trigger: 'submit',
      at: '2026-12-02T09:00:00.000Z',
      overall: 'fail',
      results: [
        {
          check: 'source',
          verdict: 'fail',
          reasons: [{ code: 'NO_REPORT', message: 'no report', audience: 'both' }],
        },
      ],
    });
    const run2 = makeRun(2, {
      issueKey: 'VCH-4',
      trigger: 'submit',
      at: '2026-12-04T11:00:00.000Z',
      overall: 'fail',
      results: [
        {
          check: 'complete',
          verdict: 'fail',
          reasons: [{ code: 'WRONG_AS_AT', message: 'wrong date', audience: 'both' }],
        },
      ],
    });

    mem.data.set(REQUESTS_INDEX_KEY, ['VCH-4']);
    mem.data.set(requestKey('VCH-4'), legacyMeta);
    mem.data.set(runKey('VCH-4', 1), run1);
    mem.data.set(runKey('VCH-4', 2), run2);
    mem.data.set(latestRunKey('VCH-4'), run2);
    mem.data.set(runsIndexKey('VCH-4'), [2, 1]);

    expect(mem.data.has(summaryKey('VCH-4'))).toBe(false);

    const summaries = await repo.listRequestSummaries('VCH');
    expect(summaries).toHaveLength(1);
    expect(summaries[0]).toEqual({
      issueKey: 'VCH-4',
      project: 'VCH',
      ref: 'PBC-004',
      area: 'Payables',
      kind: 'schedule',
      title: 'AP ageing schedule',
      owner: 'Bob',
      dueDate: '2026-12-05',
      status: 'needs_changes',
      createdAt: '2026-12-02T09:00:00.000Z',
      submitRuns: 2,
      failedSubmitRuns: 2,
      firstSubmitOverall: 'fail',
      everFailedCodes: ['NO_REPORT', 'WRONG_AS_AT'],
      lastCheckedAt: '2026-12-04T11:00:00.000Z',
      acceptedAt: null,
    });
  });
});

describe('review round 1 fixes in repo', () => {
  test('saveRequest populates createdAt via injectable now() when meta.createdAt and runs are absent', async () => {
    const mem = makeMemoryKvs();
    const repo = createRepo(mem, { now: () => '2026-12-11T08:30:00.000Z' });

    const { createdAt: _omit, ...withoutCreatedAt } = makeRequest({ issueKey: 'VCH-20', ref: 'PBC-020' });
    await repo.saveRequest(withoutCreatedAt);

    const summaries = await repo.listRequestSummaries('VCH');
    expect(summaries).toHaveLength(1);
    expect(summaries[0].createdAt).toBe('2026-12-11T08:30:00.000Z');
  });

  test('listProjects derives projects from REQUESTS_INDEX_KEY without N+1 req:* KVS reads', async () => {
    const mem = makeMemoryKvs();
    const getCalls: string[] = [];
    const trackedKvs: KvsLike = {
      async get<T>(key: string): Promise<T | undefined> {
        getCalls.push(key);
        return mem.get<T>(key);
      },
      async set(key: string, value: unknown): Promise<void> {
        return mem.set(key, value);
      },
    };
    const repo = createRepo(trackedKvs);

    await repo.saveRequest(makeRequest({ issueKey: 'VCH-1', ref: 'PBC-001' }));
    await repo.saveRequest(makeRequest({ issueKey: 'AUD-2', ref: 'PBC-002' }));

    getCalls.length = 0;
    const projects = await repo.listProjects();
    expect(projects).toEqual(['AUD', 'VCH']);
    expect(getCalls.filter((k) => k.startsWith('req:'))).toEqual([]);
  });
});
