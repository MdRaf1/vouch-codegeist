import { describe, expect, test, vi } from 'vitest';
import type { CheckRun, FileRecord, RequestMeta } from '../../src/domain/types';
import {
  handleDraftFollowUp,
  handleExplainRequest,
  handleGetEngagementStatus,
  handleListBlockers,
  handleProposeFields,
  handleReadFileText,
  type ReadActionsDeps,
} from '../../src/rovo/actions';
import { createRepo, type KvsLike } from '../../src/store/repo';

const TODAY = '2026-12-11';
const NOT_FOUND = { error: 'not found or no access' };

function makeMemoryKvs(): KvsLike {
  const data = new Map<string, unknown>();
  return {
    async get<T>(key: string): Promise<T | undefined> {
      return data.get(key) as T | undefined;
    },
    async set(key: string, value: unknown): Promise<void> {
      data.set(key, value);
    },
  };
}

function makeMeta(overrides: Partial<RequestMeta> & Pick<RequestMeta, 'issueKey' | 'ref'>): RequestMeta {
  return {
    area: 'Revenue',
    kind: 'sample',
    title: 'Sales sample',
    sampleLines: [
      { id: 'S-01', docNumber: 'INV-1001', date: '2026-11-30', amountMinor: 125000 },
    ],
    status: 'needs_changes',
    owner: 'Public Owner',
    dueDate: '2026-12-01',
    createdAt: '2026-11-15T09:00:00.000Z',
    ...overrides,
  };
}

function makeFile(overrides: Partial<FileRecord> & Pick<FileRecord, 'attachmentId' | 'issueKey'>): FileRecord {
  return {
    displayName: 'secret-ledger.pdf',
    sha256: `sha-${overrides.attachmentId}`,
    mime: 'application/pdf',
    size: 2048,
    state: 'active',
    uploadedAt: '2026-12-05T10:00:00.000Z',
    parse: {
      pageCount: 1,
      scannedPages: [],
      docs: [
        {
          pages: [1],
          docNumber: 'INV-9999',
          date: '2026-11-30',
          dateAmbiguous: false,
          amountMinor: 99999900,
          counterparty: 'Secret Corp',
          unreadable: false,
        },
      ],
      parsedAt: '2026-12-05T10:01:00.000Z',
    },
    ...overrides,
  };
}

function makeRun(issueKey: string, seq: number): CheckRun {
  return {
    id: `run-${issueKey}-${seq}`,
    issueKey,
    seq,
    trigger: 'submit',
    at: '2026-12-06T10:00:00.000Z',
    ruleVersion: 'v2',
    files: [],
    lines: [],
    results: [
      {
        check: 'amounts',
        verdict: 'fail',
        reasons: [
          {
            code: 'AMOUNT_MISMATCH',
            message: 'Secret Corp invoice shows 9,99,999.00 instead of 1,250.00.',
            audience: 'both',
          },
        ],
      },
    ],
    warnings: [],
    overall: 'fail',
  };
}

async function setupTwoProjectFixture(options: { visibleProjects: string[]; auditProjects?: string[] }) {
  const repo = createRepo(makeMemoryKvs());

  // Project A: VCH
  await repo.saveRequest(
    makeMeta({
      issueKey: 'VCH-1',
      ref: 'PBC-001',
      title: 'Public revenue sample',
      owner: 'Public Owner',
    })
  );

  // Project B: SEC
  await repo.saveRequest(
    makeMeta({
      issueKey: 'SEC-1',
      ref: 'PBC-SEC-01',
      area: 'Payroll',
      title: 'Confidential executive payroll',
      owner: 'Secret Owner',
    })
  );
  await repo.saveRequest(
    makeMeta({
      issueKey: 'SEC-2',
      ref: 'PBC-010',
      area: 'Cash',
      title: 'Confidential bank reconciliation',
      owner: 'Secret Owner',
    })
  );
  await repo.saveFile(makeFile({ attachmentId: 'att-sec-1', issueKey: 'SEC-1' }));
  await repo.savePages('att-sec-1', ['CONFIDENTIAL PAYROLL 9,99,999.00'], 'sha-att-sec-1');
  await repo.saveRun(makeRun('SEC-1', 1));
  await repo.saveRun(makeRun('SEC-1', 2));

  const visibleSet = new Set(options.visibleProjects.map((p) => p.toUpperCase()));
  const auditSet = new Set((options.auditProjects ?? options.visibleProjects).map((p) => p.toUpperCase()));

  const listRequestSummaries = vi.fn((project: string) => repo.listRequestSummaries(project));
  const getRequest = vi.fn((issueKey: string) => repo.getRequest(issueKey));
  const listFiles = vi.fn((issueKey: string) => repo.listFiles(issueKey));
  const loadPages = vi.fn((attachmentId: string, pageCount: number) =>
    repo.loadPages(attachmentId, pageCount)
  );
  const loadPagesByHash = vi.fn((sha256: string) => repo.loadPagesByHash(sha256));
  const getLatestRun = vi.fn((issueKey: string) => repo.getLatestRun(issueKey));
  const listRuns = vi.fn((issueKey: string, limit?: number) => repo.listRuns(issueKey, limit));
  const listProposals = vi.fn((issueKey: string) => repo.listProposals(issueKey));
  const saveProposal = vi.fn((proposal: Parameters<typeof repo.saveProposal>[0]) =>
    repo.saveProposal(proposal)
  );

  const deps: ReadActionsDeps = {
    canBrowseProject: async (projectKey) => visibleSet.has(projectKey.trim().toUpperCase()),
    canBrowseIssue: async (issueKey) => {
      const proj = issueKey.split('-')[0]?.trim().toUpperCase() ?? '';
      return visibleSet.has(proj);
    },
    canAudit: async (issueKey) => {
      const proj = issueKey.split('-')[0]?.trim().toUpperCase() ?? '';
      return auditSet.has(proj);
    },
    listProjects: () => repo.listProjects(),
    listRequests: () => repo.listRequests(),
    listRequestSummaries,
    getRequest,
    listFiles,
    loadPages,
    loadPagesByHash,
    getLatestRun,
    listRuns,
    getSettings: () => repo.getSettings(),
    listProposals,
    saveProposal,
    today: () => TODAY,
    now: () => '2026-12-11T10:00:00.000Z',
    generateId: () => 'prop-fixed-id',
  };

  return {
    deps,
    spies: {
      listRequestSummaries,
      getRequest,
      listFiles,
      loadPages,
      loadPagesByHash,
      getLatestRun,
      listRuns,
      listProposals,
      saveProposal,
    },
  };
}

describe('rovo actions access control and cross-engagement leakage', () => {
  test('user with BROWSE on VCH only gets exact not-found error with zero SEC storage reads across all six actions', async () => {
    const { deps, spies } = await setupTwoProjectFixture({
      visibleProjects: ['VCH'],
      auditProjects: ['VCH'],
    });

    const results = [
      // 1. get-engagement-status about SEC
      await handleGetEngagementStatus({ project: 'SEC' }, {}, deps),
      await handleGetEngagementStatus({}, { project: 'SEC' }, deps),
      await handleGetEngagementStatus({}, { jira: { issueKey: 'SEC-1' } }, deps),

      // 2. list-blockers about SEC
      await handleListBlockers({ project: 'SEC' }, {}, deps),
      await handleListBlockers({}, { project: 'SEC' }, deps),
      await handleListBlockers({}, { jira: { issueKey: 'SEC-1' } }, deps),

      // 3. draft-follow-up about SEC
      await handleDraftFollowUp({ project: 'SEC' }, {}, deps),
      await handleDraftFollowUp({ project: 'SEC', owner: 'Secret Owner' }, {}, deps),
      await handleDraftFollowUp({}, { project: 'SEC' }, deps),

      // 4. explain-request about SEC (issue key, ref, scoped ref, context)
      await handleExplainRequest({ request: 'SEC-1' }, {}, deps),
      await handleExplainRequest({ request: 'PBC-SEC-01' }, {}, deps),
      await handleExplainRequest({ request: 'PBC-010' }, { project: 'SEC' }, deps),
      await handleExplainRequest({}, { jira: { issueKey: 'SEC-1' } }, deps),

      // 5. read-file-text about SEC (issue key, ref, context)
      await handleReadFileText({ request: 'SEC-1', file: 'secret-ledger.pdf' }, {}, deps),
      await handleReadFileText({ request: 'PBC-SEC-01', file: 'secret-ledger.pdf' }, {}, deps),
      await handleReadFileText({ file: 'secret-ledger.pdf' }, { jira: { issueKey: 'SEC-1' } }, deps),

      // 6. propose-fields about SEC (issue key, ref, context)
      await handleProposeFields(
        { request: 'SEC-1', file: 'secret-ledger.pdf', fields: '{"docNumber":"INV-999"}' },
        {},
        deps
      ),
      await handleProposeFields(
        { request: 'PBC-SEC-01', file: 'secret-ledger.pdf', fields: '{"docNumber":"INV-999"}' },
        {},
        deps
      ),
      await handleProposeFields(
        { file: 'secret-ledger.pdf', fields: '{"docNumber":"INV-999"}' },
        { jira: { issueKey: 'SEC-1' } },
        deps
      ),
    ];

    for (const result of results) {
      expect(result).toEqual(NOT_FOUND);
      expect(Object.keys(result)).toEqual(['error']);
    }

    // Verify zero storage reads/writes for project SEC
    expect(spies.listRequestSummaries).not.toHaveBeenCalled();
    expect(spies.getRequest).not.toHaveBeenCalled();
    expect(spies.listFiles).not.toHaveBeenCalled();
    expect(spies.loadPages).not.toHaveBeenCalled();
    expect(spies.loadPagesByHash).not.toHaveBeenCalled();
    expect(spies.getLatestRun).not.toHaveBeenCalled();
    expect(spies.listRuns).not.toHaveBeenCalled();
    expect(spies.listProposals).not.toHaveBeenCalled();
    expect(spies.saveProposal).not.toHaveBeenCalled();
  });

  test('project-level actions return no-visible-engagement error when user can see no Vouch project', async () => {
    const { deps, spies } = await setupTwoProjectFixture({
      visibleProjects: [],
      auditProjects: [],
    });

    const expected = { error: "You can't see any Vouch engagement." };

    expect(await handleGetEngagementStatus({}, {}, deps)).toEqual(expected);
    expect(await handleListBlockers({}, {}, deps)).toEqual(expected);
    expect(await handleDraftFollowUp({}, {}, deps)).toEqual(expected);

    expect(spies.listRequestSummaries).not.toHaveBeenCalled();
  });
});
