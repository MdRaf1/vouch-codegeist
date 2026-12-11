import { describe, expect, test, vi } from 'vitest';
import type { CheckRun, FileRecord, RequestMeta, Settings } from '../../src/domain/types';
import {
  createRegisterHandlers,
  type RegisterDeps,
  type RegisterResolverRequest,
} from '../../src/resolvers/register';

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

function makeMeta(overrides: Partial<RequestMeta> = {}): RequestMeta {
  return {
    issueKey: 'VCH-1',
    ref: 'PBC-001',
    area: 'Revenue',
    kind: 'sample',
    title: 'Sales invoices',
    sampleLines: [],
    status: 'accepted',
    owner: 'Alice Chen',
    dueDate: '2026-12-15',
    snapshot: {
      runId: 'run-2',
      seq: 2,
      acceptedBy: 'acc-auditor',
      acceptedAt: '2026-12-15T11:30:00.000Z',
      fileHashes: { 'att-1': 'sha-1' },
      note: 'Demo data',
    },
    snapshotHistory: [
      {
        runId: 'run-1',
        seq: 1,
        acceptedBy: 'acc-auditor',
        acceptedAt: '2026-12-10T09:00:00.000Z',
        fileHashes: { 'att-1': 'sha-0' },
      },
    ],
    overrides: [
      {
        runId: 'run-2',
        by: 'acc-auditor',
        at: '2026-12-15T11:29:00.000Z',
        reason: 'Approved by partner',
        checks: ['source'],
      },
    ],
    ...overrides,
  };
}

function makeFile(overrides: Partial<FileRecord> = {}): FileRecord {
  return {
    attachmentId: 'att-1',
    issueKey: 'VCH-1',
    displayName: 'INV-1001.pdf',
    sha256: 'abcdef1234567890',
    mime: 'application/pdf',
    size: 1024,
    state: 'active',
    uploadedAt: '2026-12-14T08:00:00.000Z',
    parse: {
      pageCount: 2,
      scannedPages: [],
      docs: [],
      parsedAt: '2026-12-14T08:01:00.000Z',
    },
    ...overrides,
  };
}

function makeRun(overrides: Partial<CheckRun> = {}): CheckRun {
  return {
    id: 'run-2',
    issueKey: 'VCH-1',
    seq: 2,
    trigger: 'submit',
    at: '2026-12-14T10:00:00.000Z',
    ruleVersion: '1',
    files: [{ attachmentId: 'att-1', sha256: 'abcdef1234567890', state: 'active' }],
    lines: [],
    results: [
      { check: 'linked', verdict: 'pass', reasons: [] },
      { check: 'complete', verdict: 'review', reasons: [] },
    ],
    warnings: [],
    overall: 'review',
    ...overrides,
  };
}

function makeReq(projectKey?: string): RegisterResolverRequest {
  if (projectKey === undefined) return { context: {} };
  return { context: { extension: { project: { key: projectKey } } } };
}

function makeDeps(overrides: Partial<RegisterDeps> = {}): RegisterDeps {
  return {
    canBrowseProject: vi.fn(async () => true),
    canAuditProject: vi.fn(async () => true),
    getSettings: vi.fn(async () => makeSettings()),
    listRequests: vi.fn(async () => [makeMeta()]),
    listFiles: vi.fn(async () => [makeFile()]),
    getLatestRun: vi.fn(async () => makeRun()),
    getUserNames: vi.fn(async () => ({ 'acc-auditor': 'Bob Auditor' })),
    now: () => new Date('2026-12-20T09:30:00.000Z'),
    ...overrides,
  };
}

describe('getRegister resolver', () => {
  test('returns not found or no access and reads nothing when caller lacks audit permission', async () => {
    const deps = makeDeps({
      canAuditProject: vi.fn(async () => false),
    });
    const handlers = createRegisterHandlers(deps);

    const res = await handlers.getRegister(makeReq('VCH'));
    expect(res).toEqual({ error: 'not found or no access' });
    expect(deps.getSettings).not.toHaveBeenCalled();
    expect(deps.listRequests).not.toHaveBeenCalled();
    expect(deps.getUserNames).not.toHaveBeenCalled();
  });

  test('returns not found or no access and reads nothing when caller lacks browse permission', async () => {
    const deps = makeDeps({
      canBrowseProject: vi.fn(async () => false),
    });
    const handlers = createRegisterHandlers(deps);

    const res = await handlers.getRegister(makeReq('VCH'));
    expect(res).toEqual({ error: 'not found or no access' });
    expect(deps.getSettings).not.toHaveBeenCalled();
    expect(deps.listRequests).not.toHaveBeenCalled();
  });

  test('returns not found or no access when project key is missing', async () => {
    const deps = makeDeps();
    const handlers = createRegisterHandlers(deps);

    const res = await handlers.getRegister(makeReq(undefined));
    expect(res).toEqual({ error: 'not found or no access' });
    expect(deps.canBrowseProject).not.toHaveBeenCalled();
    expect(deps.canAuditProject).not.toHaveBeenCalled();
  });

  test('returns mapped register payload with user names, overrides, demo flag, and n/a checks', async () => {
    const deps = makeDeps({
      listRequests: vi.fn(async () => [
        makeMeta(),
        makeMeta({ issueKey: 'OTHER-1', ref: 'PBC-999' }),
      ]),
    });
    const handlers = createRegisterHandlers(deps);

    const res = await handlers.getRegister(makeReq('VCH'));
    expect('error' in res).toBe(false);
    if ('error' in res) return;

    expect(res.project).toBe('VCH');
    expect(res.engagementName).toBe('Acme Trading Ltd');
    expect(res.generatedAt).toBe('2026-12-20T09:30:00.000Z');
    expect(res.requests).toHaveLength(1);

    const item = res.requests[0];
    expect(item.ref).toBe('PBC-001');
    expect(item.statusLabel).toBe('Accepted');
    expect(item.files).toEqual([
      {
        name: 'INV-1001.pdf',
        state: 'active',
        sha256: 'abcdef1234567890',
        pages: 2,
        confirmedFields: false,
      },
    ]);
    expect(item.lastRun).toEqual({
      id: 'run-2',
      at: '2026-12-14T10:00:00.000Z',
      overall: 'review',
      checks: [
        { check: 'linked', result: 'pass' },
        { check: 'complete', result: 'review' },
        { check: 'source', result: 'n/a' },
      ],
    });
    expect(item.accepted).toEqual({
      byName: 'Bob Auditor',
      at: '2026-12-15T11:30:00.000Z',
      runId: 'run-2',
      overrideReason: 'Approved by partner',
      demo: true,
    });
    expect(item.earlierAcceptances).toBe(1);
  });

  test('returns empty requests array without throwing on an empty project', async () => {
    const deps = makeDeps({
      getSettings: vi.fn(async () => null),
      listRequests: vi.fn(async () => []),
    });
    const handlers = createRegisterHandlers(deps);

    const res = await handlers.getRegister(makeReq('VCH'));
    expect('error' in res).toBe(false);
    if ('error' in res) return;

    expect(res.engagementName).toBe('VCH');
    expect(res.requests).toEqual([]);
    expect(deps.getUserNames).not.toHaveBeenCalled();
  });
});
