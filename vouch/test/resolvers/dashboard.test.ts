import { describe, expect, test, vi } from 'vitest';
import type { RequestSummary } from '../../src/domain/engagement';
import type { Settings } from '../../src/domain/types';
import {
  createDashboardHandlers,
  type DashboardDeps,
  type DashboardRequest,
} from '../../src/resolvers/dashboard';

function makeSettings(overrides: Partial<Settings> = {}): Settings {
  return {
    projectKey: 'VCH',
    serviceDeskId: '10',
    requestTypeId: '20',
    entityName: 'Acme Trading Ltd',
    periodStart: '2026-01-01',
    periodEnd: '2026-12-31',
    currency: 'USD',
    amountToleranceMinor: 100,
    dateOrder: 'DMY',
    statusMap: {},
    ...overrides,
  };
}

function makeSummary(overrides: Partial<RequestSummary> = {}): RequestSummary {
  return {
    issueKey: 'VCH-1',
    project: 'VCH',
    ref: 'PBC-001',
    area: 'Revenue',
    kind: 'sample',
    title: 'Sales invoices',
    owner: 'Alice',
    dueDate: '2026-12-10',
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

function makeRequest(projectKey?: string): DashboardRequest {
  if (projectKey === undefined) {
    return { context: {} };
  }
  return {
    context: {
      extension: {
        project: { key: projectKey },
      },
    },
  };
}

function makeDeps(overrides: Partial<DashboardDeps> = {}): DashboardDeps {
  return {
    canBrowseProject: vi.fn(async () => true),
    getSettings: vi.fn(async () => makeSettings()),
    listRequestSummaries: vi.fn(async () => [makeSummary()]),
    now: () => new Date('2026-12-20T09:30:00.000Z'),
    ...overrides,
  };
}

describe('getDashboard resolver', () => {
  test('returns error and reads nothing when caller lacks BROWSE_PROJECTS access', async () => {
    const deps = makeDeps({
      canBrowseProject: vi.fn(async () => false),
    });
    const handlers = createDashboardHandlers(deps);

    const res = await handlers.getDashboard(makeRequest('VCH'));

    expect(res).toEqual({ error: 'not found or no access' });
    expect(deps.canBrowseProject).toHaveBeenCalledWith('VCH');
    expect(deps.getSettings).not.toHaveBeenCalled();
    expect(deps.listRequestSummaries).not.toHaveBeenCalled();
  });

  test('returns error and reads nothing when project context is missing', async () => {
    const deps = makeDeps();
    const handlers = createDashboardHandlers(deps);

    const res = await handlers.getDashboard(makeRequest(undefined));

    expect(res).toEqual({ error: 'not found or no access' });
    expect(deps.canBrowseProject).not.toHaveBeenCalled();
    expect(deps.getSettings).not.toHaveBeenCalled();
    expect(deps.listRequestSummaries).not.toHaveBeenCalled();
  });

  test('returns engagementName, status, blockers, and generatedAt when authorized', async () => {
    const deps = makeDeps();
    const handlers = createDashboardHandlers(deps);

    const res = await handlers.getDashboard(makeRequest('VCH'));

    expect('error' in res).toBe(false);
    if ('error' in res) return;

    expect(deps.canBrowseProject).toHaveBeenCalledWith('VCH');
    expect(deps.listRequestSummaries).toHaveBeenCalledWith('VCH');
    expect(res.engagementName).toBe('Acme Trading Ltd');
    expect(res.generatedAt).toBe('2026-12-20T09:30:00.000Z');
    expect(res.status.project).toBe('VCH');
    expect(res.status.total).toBe(1);
    expect(res.status.overdue).toBe(1);
    expect(res.blockers.overdue).toHaveLength(1);
    expect(res.blockers.overdue[0]?.daysOverdue).toBe(10);
  });

  test('falls back to projectKey when settings are missing', async () => {
    const deps = makeDeps({
      getSettings: vi.fn(async () => null),
      listRequestSummaries: vi.fn(async () => []),
    });
    const handlers = createDashboardHandlers(deps);

    const res = await handlers.getDashboard(makeRequest('VCH'));

    expect('error' in res).toBe(false);
    if ('error' in res) return;

    expect(res.engagementName).toBe('VCH');
    expect(res.status.total).toBe(0);
    expect(res.blockers.overdue).toEqual([]);
  });
});
