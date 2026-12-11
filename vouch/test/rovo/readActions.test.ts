import { describe, expect, test } from 'vitest';
import type { RequestSummary } from '../../src/domain/engagement';
import type { CheckRun, FileRecord, RequestMeta, Settings } from '../../src/domain/types';
import {
  handleDraftFollowUp,
  handleExplainRequest,
  handleGetEngagementStatus,
  handleListBlockers,
  type ReadActionsDeps,
} from '../../src/rovo/actions';

const TODAY = '2026-12-11';
const ISO_DATE_RE = /\b\d{4}-\d{2}-\d{2}\b/;

function makeSummary(overrides: Partial<RequestSummary>): RequestSummary {
  return {
    issueKey: 'VCH-1',
    project: 'VCH',
    ref: 'PBC-001',
    area: 'Revenue',
    kind: 'sample',
    title: 'Sales invoices',
    owner: 'Jane Smith',
    dueDate: '2026-12-20',
    status: 'requested',
    createdAt: '2026-12-01T09:00:00.000Z',
    submitRuns: 0,
    failedSubmitRuns: 0,
    firstSubmitOverall: null,
    everFailedCodes: [],
    lastCheckedAt: null,
    acceptedAt: null,
    ...overrides,
  };
}

function makeMeta(overrides: Partial<RequestMeta>): RequestMeta {
  return {
    issueKey: 'VCH-10',
    ref: 'PBC-010',
    area: 'Revenue',
    kind: 'sample',
    title: 'Revenue sample',
    sampleLines: [],
    status: 'needs_changes',
    owner: 'Jane Smith',
    dueDate: '2026-12-15',
    createdAt: '2026-12-01T09:00:00.000Z',
    ...overrides,
  };
}

function makeFile(overrides: Partial<FileRecord>): FileRecord {
  return {
    attachmentId: 'att-1',
    issueKey: 'VCH-10',
    displayName: 'INV-1001.pdf',
    sha256: 'hash-1',
    mime: 'application/pdf',
    size: 2048,
    state: 'active',
    uploadedAt: '2026-12-10T10:00:00.000Z',
    parse: {
      pageCount: 1,
      scannedPages: [],
      docs: [
        {
          pages: [1],
          docNumber: 'INV-1001',
          date: '2026-11-30',
          dateAmbiguous: false,
          amountMinor: 120000,
          counterparty: 'Acme',
          unreadable: false,
        },
      ],
      parsedAt: '2026-12-10T10:00:00.000Z',
    },
    ...overrides,
  };
}

function makeRun(overrides: Partial<CheckRun>): CheckRun {
  return {
    id: 'run-1',
    issueKey: 'VCH-10',
    seq: 1,
    trigger: 'submit',
    at: '2026-12-10T11:00:00.000Z',
    ruleVersion: '1',
    files: [],
    lines: [],
    results: [],
    warnings: [],
    overall: 'fail',
    ...overrides,
  };
}

function makeDeps(overrides: Partial<ReadActionsDeps> = {}): ReadActionsDeps {
  return {
    canBrowseProject: async () => true,
    canBrowseIssue: async () => true,
    listProjects: async () => ['VCH'],
    listRequests: async () => [],
    listRequestSummaries: async () => [],
    getRequest: async () => null,
    listFiles: async () => [],
    getLatestRun: async () => null,
    listRuns: async () => [],
    getSettings: async () =>
      ({
        projectKey: 'VCH',
        serviceDeskId: '1',
        requestTypeId: '10',
        entityName: 'Acme Corp',
        periodStart: '2026-01-01',
        periodEnd: '2026-12-31',
        currency: 'USD',
        amountToleranceMinor: 100,
        dateOrder: 'DMY',
        statusMap: {},
      }) satisfies Settings,
    listProposals: async () => [],
    today: () => TODAY,
    ...overrides,
  };
}

describe('access checks before reading stored data', () => {
  test('each action returns exactly { error: "not found or no access" } without touching storage when caller lacks access', async () => {
    let storageTouched = false;
    const touch = () => {
      storageTouched = true;
    };

    const deps = makeDeps({
      canBrowseProject: async () => false,
      canBrowseIssue: async () => false,
      listRequests: async () => [{ issueKey: 'VCH-10', ref: 'PBC-010' } as RequestMeta],
      listRequestSummaries: async () => {
        touch();
        return [makeSummary({})];
      },
      getSettings: async () => {
        touch();
        return null;
      },
      getRequest: async () => {
        touch();
        return makeMeta({});
      },
      listFiles: async () => {
        touch();
        return [makeFile({})];
      },
      getLatestRun: async () => {
        touch();
        return makeRun({});
      },
      listRuns: async () => {
        touch();
        return [makeRun({})];
      },
      listProposals: async () => {
        touch();
        return [{ state: 'proposed' }];
      },
    });

    expect(await handleGetEngagementStatus({ project: 'VCH' }, undefined, deps)).toEqual({
      error: 'not found or no access',
    });
    expect(await handleListBlockers({ project: 'VCH' }, undefined, deps)).toEqual({
      error: 'not found or no access',
    });
    expect(await handleExplainRequest({ request: 'VCH-10' }, undefined, deps)).toEqual({
      error: 'not found or no access',
    });
    expect(await handleDraftFollowUp({ owner: 'Jane', project: 'VCH' }, undefined, deps)).toEqual({
      error: 'not found or no access',
    });
    expect(storageTouched).toBe(false);
  });
});

describe('get-engagement-status', () => {
  test('returns engagement status with resolved project even when summaries are empty', async () => {
    const deps = makeDeps({
      listRequestSummaries: async () => [],
    });

    const out = await handleGetEngagementStatus({ project: 'vch' }, undefined, deps);
    expect(out).toMatchObject({
      project: 'VCH',
      total: 0,
      overdue: 0,
      byArea: [],
      byOwner: [],
    });
    expect('more' in out).toBe(false);
  });

  test('caps byArea and byOwner at 10 items and includes more only when cut', async () => {
    const summaries: RequestSummary[] = [];
    for (let i = 1; i <= 12; i += 1) {
      summaries.push(
        makeSummary({
          issueKey: `VCH-${i}`,
          ref: `PBC-${String(i).padStart(3, '0')}`,
          area: `Area ${String(i).padStart(2, '0')}`,
          owner: `Owner ${String(i).padStart(2, '0')}`,
        })
      );
    }

    const deps = makeDeps({
      listRequestSummaries: async () => summaries,
    });

    const out = await handleGetEngagementStatus({ project: 'VCH' }, undefined, deps);
    if ('error' in out) throw new Error(out.error);

    expect(out.byArea).toHaveLength(10);
    expect(out.byOwner).toHaveLength(10);
    expect(out.more).toEqual({ byArea: 2, byOwner: 2 });
  });

  test('resolves project from Forge context when input is omitted', async () => {
    let queriedProject: string | undefined;
    const deps = makeDeps({
      listRequestSummaries: async (project) => {
        queriedProject = project;
        return [];
      },
    });

    const out = await handleGetEngagementStatus(
      {},
      { jira: { projectKey: 'AUD' } },
      deps
    );
    expect(queriedProject).toBe('AUD');
    expect(out).toMatchObject({ project: 'AUD', total: 0 });
  });
});

describe('list-blockers', () => {
  test('returns blockers with resolved project when empty and caps overdue/bouncedTwice at 10', async () => {
    const emptyOut = await handleListBlockers({ project: 'vch' }, undefined, makeDeps());
    expect(emptyOut).toEqual({
      project: 'VCH',
      overdue: [],
      bouncedTwice: [],
      oldestOpen: [],
    });

    const summaries: RequestSummary[] = [];
    for (let i = 1; i <= 12; i += 1) {
      summaries.push(
        makeSummary({
          issueKey: `VCH-${i}`,
          ref: `PBC-${String(i).padStart(3, '0')}`,
          dueDate: '2026-12-01',
          status: 'needs_changes',
          failedSubmitRuns: 2,
        })
      );
    }

    const out = await handleListBlockers(
      { project: 'VCH' },
      undefined,
      makeDeps({ listRequestSummaries: async () => summaries })
    );
    if ('error' in out) throw new Error(out.error);

    expect(out.overdue).toHaveLength(10);
    expect(out.bouncedTwice).toHaveLength(10);
    expect(out.oldestOpen).toHaveLength(5);
    expect(out.more).toEqual({ overdue: 2, bouncedTwice: 2 });
  });
});

describe('explain-request', () => {
  test('lists every reason sentence on a failed run with ISO dates formatted and counts pending proposals', async () => {
    const meta = makeMeta({ issueKey: 'VCH-10', ref: 'PBC-010', title: 'Bank statement' });
    const run = makeRun({
      issueKey: 'VCH-10',
      overall: 'fail',
      at: '2026-12-10T11:00:00.000Z',
      results: [
        {
          check: 'linked',
          verdict: 'fail',
          reasons: [
            {
              code: 'DATE_MISMATCH',
              message:
                'INV-1001 shows 2026-11-28, but the ledger records 2026-11-30 for L1.',
              audience: 'both',
            },
            {
              code: 'AMOUNT_MISMATCH',
              message: 'INV-1001 shows 1,000.00, but the ledger records 1,200.00 for L1.',
              audience: 'client',
            },
          ],
        },
        {
          check: 'complete',
          verdict: 'review',
          reasons: [
            {
              code: 'AS_AT_UNREAD',
              message: 'Check the header date against 2026-12-31.',
              audience: 'auditor',
            },
          ],
        },
      ],
    });

    const files: FileRecord[] = [
      makeFile({ attachmentId: '1', displayName: 'INV-1001.pdf', state: 'active' }),
      makeFile({
        attachmentId: '2',
        displayName: 'old.pdf',
        state: 'withdrawn',
        parse: undefined,
      }),
    ];

    const deps = makeDeps({
      listRequests: async () => [meta],
      getRequest: async (k) => (k === 'VCH-10' ? meta : null),
      listFiles: async () => files,
      getLatestRun: async () => run,
      listProposals: async () => [
        { state: 'proposed' },
        { state: 'confirmed' },
        { state: 'proposed' },
      ],
    });

    const out = await handleExplainRequest({ request: 'PBC-010' }, undefined, deps);
    if ('error' in out) throw new Error(out.error);

    expect(out).toEqual({
      ref: 'PBC-010',
      issueKey: 'VCH-10',
      title: 'Bank statement',
      status: 'needs_changes',
      statusLabel: 'Needs changes',
      dueDate: '2026-12-15',
      dueDisplay: '15 Dec 2026',
      lastCheckedAt: '2026-12-10T11:00:00.000Z',
      lastCheckedDisplay: expect.any(String),
      overall: 'fail',
      checks: [
        {
          check: 'linked',
          result: 'fail',
          reasons: [
            'INV-1001 shows 28 Nov 2026, but the ledger records 30 Nov 2026 for L1.',
            'INV-1001 shows 1,000.00, but the ledger records 1,200.00 for L1.',
          ],
        },
        {
          check: 'complete',
          result: 'review',
          reasons: ['Check the header date against 31 Dec 2026.'],
        },
      ],
      files: [
        { name: 'INV-1001.pdf', state: 'active', kind: 'invoice' },
        { name: 'old.pdf', state: 'withdrawn', kind: 'other' },
      ],
      proposals: 2,
    });
    expect('more' in out).toBe(false);
  });

  test('caps files at 10 with more count and returns not found when request is missing', async () => {
    const files = Array.from({ length: 13 }, (_, idx) =>
      makeFile({ attachmentId: `a-${idx + 1}`, displayName: `file-${idx + 1}.pdf` })
    );

    const out = await handleExplainRequest(
      { request: 'VCH-10' },
      undefined,
      makeDeps({
        getRequest: async () => makeMeta({}),
        listFiles: async () => files,
      })
    );
    if ('error' in out) throw new Error(out.error);

    expect(out.files).toHaveLength(10);
    expect(out.more).toBe(3);

    const missing = await handleExplainRequest(
      { request: 'VCH-999' },
      undefined,
      makeDeps({ getRequest: async () => null })
    );
    expect(missing).toEqual({ error: 'not found or no access' });
  });
});

describe('draft-follow-up', () => {
  test('orders overdue then needs_changes, excludes accepted, includes fix line, and has no ISO dates', async () => {
    const summaries: RequestSummary[] = [
      makeSummary({
        issueKey: 'VCH-3',
        ref: 'PBC-003',
        title: 'Cash confirmation',
        owner: 'Jane Smith',
        dueDate: '2026-12-05',
        status: 'accepted',
      }),
      makeSummary({
        issueKey: 'VCH-2',
        ref: 'PBC-002',
        title: 'AR ageing schedule',
        owner: 'Jane Smith',
        dueDate: '2026-12-18',
        status: 'needs_changes',
      }),
      makeSummary({
        issueKey: 'VCH-1',
        ref: 'PBC-001',
        title: 'Revenue sample',
        owner: 'Jane Smith',
        dueDate: '2026-12-05',
        status: 'requested',
      }),
    ];

    const runsByIssue: Record<string, CheckRun[]> = {
      'VCH-2': [
        makeRun({
          issueKey: 'VCH-2',
          seq: 2,
          trigger: 'upload',
          overall: 'fail',
          results: [
            {
              check: 'source',
              verdict: 'fail',
              reasons: [
                {
                  code: 'NO_REPORT',
                  message: 'Upload run should be ignored in favor of submit run.',
                  audience: 'client',
                },
              ],
            },
          ],
        }),
        makeRun({
          issueKey: 'VCH-2',
          seq: 1,
          trigger: 'submit',
          overall: 'fail',
          results: [
            {
              check: 'source',
              verdict: 'fail',
              reasons: [
                {
                  code: 'AUDITOR_NOTE',
                  message: 'Internal auditor only note.',
                  audience: 'auditor',
                },
                {
                  code: 'WRONG_AS_AT',
                  message:
                    'This report is as at 2026-11-30; the request asks for 2026-12-31. Export it again as at 2026-12-31.',
                  audience: 'client',
                },
              ],
            },
          ],
        }),
      ],
    };

    const deps = makeDeps({
      listRequestSummaries: async () => summaries,
      listRuns: async (issueKey) => runsByIssue[issueKey] ?? [],
    });

    const out = await handleDraftFollowUp(
      { owner: 'jane', project: 'VCH' },
      undefined,
      deps
    );
    if ('error' in out || 'owners' in out) {
      throw new Error(`Unexpected response: ${JSON.stringify(out)}`);
    }

    expect(out.owner).toBe('Jane Smith');
    expect(out.items).toBe(2);
    expect(out.text).toBe(
      [
        'Hi Jane Smith,',
        '',
        'These items for the Acme Corp audit are still open:',
        '',
        '1. PBC-001 Revenue sample: overdue. Due 5 Dec 2026.',
        '2. PBC-002 AR ageing schedule: sent back, needs a fix. Due 18 Dec 2026.',
        '   To fix: This report is as at 30 Nov 2026; the request asks for 31 Dec 2026. Export it again as at 31 Dec 2026.',
        '',
        'Please reply on each request in the portal. If anything is unclear, tell us.',
        '',
        'Thanks',
      ].join('\n')
    );
    expect(out.text).not.toMatch(ISO_DATE_RE);
    expect(out.next).toBe("Copy this into an email or a portal reply. Vouch doesn't send messages.");
  });

  test('returns error listing both owners when owner query is ambiguous', async () => {
    const summaries: RequestSummary[] = [
      makeSummary({ issueKey: 'VCH-1', owner: 'Alex Chen' }),
      makeSummary({ issueKey: 'VCH-2', owner: 'Alex Patel' }),
    ];

    const out = await handleDraftFollowUp(
      { owner: 'alex', project: 'VCH' },
      undefined,
      makeDeps({ listRequestSummaries: async () => summaries })
    );

    expect(out).toEqual({
      error: 'Several owners match: Alex Chen, Alex Patel. Say which one.',
    });
  });

  test('returns owners list when owner input is empty and caps at 10 with more', async () => {
    const summaries: RequestSummary[] = [];
    for (let i = 1; i <= 11; i += 1) {
      summaries.push(
        makeSummary({
          issueKey: `VCH-${i}`,
          owner: `Owner ${String(i).padStart(2, '0')}`,
          dueDate: i <= 3 ? '2026-12-01' : '2026-12-20',
          status: 'requested',
        })
      );
    }

    const out = await handleDraftFollowUp(
      { project: 'VCH' },
      undefined,
      makeDeps({ listRequestSummaries: async () => summaries })
    );
    if (!('owners' in out)) {
      throw new Error(`Expected owners list, got ${JSON.stringify(out)}`);
    }

    expect(out.owners).toHaveLength(10);
    expect(out.owners[0]).toEqual({ owner: 'Owner 01', open: 1, overdue: 1, refs: ['PBC-001'] });
    expect(out.more).toBe(1);
  });

  test('handles no open items, missing due date, and entityName fallback to project', async () => {
    const noneOut = await handleDraftFollowUp(
      { owner: 'Jane Smith', project: 'VCH' },
      undefined,
      makeDeps({
        listRequestSummaries: async () => [
          makeSummary({ owner: 'Jane Smith', status: 'accepted' }),
        ],
      })
    );
    expect(noneOut).toEqual({
      owner: 'Jane Smith',
      items: 0,
      text: 'Nothing open for Jane Smith.',
    });

    const noDueOut = await handleDraftFollowUp(
      { owner: 'Jane Smith', project: 'VCH' },
      undefined,
      makeDeps({
        getSettings: async () => null,
        listRequestSummaries: async () => [
          makeSummary({
            ref: 'PBC-009',
            title: 'Board minutes',
            owner: 'Jane Smith',
            dueDate: null,
            status: 'requested',
          }),
        ],
      })
    );
    if ('error' in noDueOut || 'owners' in noDueOut) {
      throw new Error(`Unexpected: ${JSON.stringify(noDueOut)}`);
    }

    expect(noDueOut.text).toContain('These items for the VCH audit are still open:');
    expect(noDueOut.text).toContain('1. PBC-009 Board minutes: nothing received yet.');
    expect(noDueOut.text).not.toContain('Due ');
    expect(noDueOut.text).not.toMatch(ISO_DATE_RE);
  });
});

describe('additional edge cases', () => {
  test('explain-request resolves issueKey from Forge extension context when request input is omitted', async () => {
    const meta = makeMeta({ issueKey: 'VCH-22', ref: 'PBC-022', title: 'Payroll register' });
    const out = await handleExplainRequest(
      {},
      { extension: { issue: { key: 'VCH-22' } } },
      makeDeps({
        getRequest: async (k) => (k === 'VCH-22' ? meta : null),
      })
    );
    if ('error' in out) throw new Error(out.error);
    expect(out.issueKey).toBe('VCH-22');
    expect(out.ref).toBe('PBC-022');
    expect(out.overall).toBeNull();
    expect(out.lastCheckedAt).toBeNull();
    expect(out.checks).toEqual([]);
  });

  test('draft-follow-up prefers exact case-insensitive owner match over substring and includes fix line on overdue needs_changes', async () => {
    const summaries: RequestSummary[] = [
      makeSummary({
        issueKey: 'VCH-1',
        ref: 'PBC-001',
        title: 'AP ageing',
        owner: 'Sam',
        dueDate: '2026-12-01',
        status: 'needs_changes',
      }),
      makeSummary({
        issueKey: 'VCH-2',
        ref: 'PBC-002',
        title: 'Fixed assets',
        owner: 'Sam',
        dueDate: '2026-12-25',
        status: 'requested',
      }),
      makeSummary({
        issueKey: 'VCH-3',
        ref: 'PBC-003',
        title: 'Submitted item',
        owner: 'Sam',
        dueDate: '2026-12-01',
        status: 'submitted',
      }),
      makeSummary({
        issueKey: 'VCH-4',
        ref: 'PBC-004',
        title: 'Ready review item',
        owner: 'Sam',
        dueDate: '2026-12-01',
        status: 'ready_review',
      }),
      makeSummary({
        issueKey: 'VCH-5',
        ref: 'PBC-005',
        title: 'Ready manual item',
        owner: 'Sam',
        dueDate: '2026-12-01',
        status: 'ready_manual',
      }),
      makeSummary({
        issueKey: 'VCH-6',
        ref: 'PBC-006',
        title: 'Other owner item',
        owner: 'Samira',
        dueDate: '2026-12-01',
        status: 'requested',
      }),
    ];

    const out = await handleDraftFollowUp(
      { owner: 'sam', project: 'VCH' },
      undefined,
      makeDeps({
        listRequestSummaries: async () => summaries,
        listRuns: async (issueKey) =>
          issueKey === 'VCH-1'
            ? [
                makeRun({
                  issueKey: 'VCH-1',
                  seq: 1,
                  trigger: 'submit',
                  overall: 'fail',
                  results: [
                    {
                      check: 'source',
                      verdict: 'fail',
                      reasons: [
                        {
                          code: 'NO_REPORT',
                          message: 'Attach the system report it was built from.',
                          audience: 'both',
                        },
                      ],
                    },
                  ],
                }),
              ]
            : [],
      })
    );
    if ('error' in out || 'owners' in out) {
      throw new Error(`Unexpected response: ${JSON.stringify(out)}`);
    }

    expect(out.owner).toBe('Sam');
    expect(out.items).toBe(2);
    expect(out.text).toContain('1. PBC-001 AP ageing: overdue. Due 1 Dec 2026.\n   To fix: Attach the system report it was built from.');
    expect(out.text).toContain('2. PBC-002 Fixed assets: nothing received yet. Due 25 Dec 2026.');
    expect(out.text).not.toMatch(ISO_DATE_RE);
  });
});

describe('review round 1 fixes', () => {
  test('draft-follow-up does not leak entityName from settings of another project, but uses it when settings.projectKey is empty', async () => {
    const audSummaries = [
      makeSummary({
        issueKey: 'AUD-1',
        project: 'AUD',
        ref: 'PBC-001',
        title: 'Cash confirmation',
        owner: 'Jane Smith',
        dueDate: '2026-12-20',
        status: 'requested',
      }),
    ];

    const crossProjectOut = await handleDraftFollowUp(
      { owner: 'Jane Smith', project: 'AUD' },
      undefined,
      makeDeps({
        listRequestSummaries: async () => audSummaries,
        getSettings: async () => ({
          projectKey: 'VCH',
          serviceDeskId: '1',
          requestTypeId: '10',
          entityName: 'Acme Corp',
          periodStart: '2026-01-01',
          periodEnd: '2026-12-31',
          currency: 'USD',
          amountToleranceMinor: 100,
          dateOrder: 'DMY',
          statusMap: {},
        }),
      })
    );
    if ('error' in crossProjectOut || 'owners' in crossProjectOut) {
      throw new Error(`Unexpected response: ${JSON.stringify(crossProjectOut)}`);
    }
    expect(crossProjectOut.text).toContain('These items for the AUD audit are still open:');
    expect(crossProjectOut.text).not.toContain('Acme Corp');

    const unscopedSettingsOut = await handleDraftFollowUp(
      { owner: 'Jane Smith', project: 'AUD' },
      undefined,
      makeDeps({
        listRequestSummaries: async () => audSummaries,
        getSettings: async () => ({
          projectKey: '',
          serviceDeskId: '1',
          requestTypeId: '10',
          entityName: 'Acme Corp',
          periodStart: '2026-01-01',
          periodEnd: '2026-12-31',
          currency: 'USD',
          amountToleranceMinor: 100,
          dateOrder: 'DMY',
          statusMap: {},
        }),
      })
    );
    if ('error' in unscopedSettingsOut || 'owners' in unscopedSettingsOut) {
      throw new Error(`Unexpected response: ${JSON.stringify(unscopedSettingsOut)}`);
    }
    expect(unscopedSettingsOut.text).toContain(
      'These items for the Acme Corp audit are still open:'
    );
  });

  test('extracts jira projectKey and issueKey from payload.context when second argument only has runtime metadata', async () => {
    const runtimeContext = { cloudId: 'cloud-123', installContext: 'ari:cloud:jira::site/1' };

    const statusOut = await handleGetEngagementStatus(
      { context: { jira: { projectKey: 'AUD' } } },
      runtimeContext,
      makeDeps()
    );
    expect(statusOut).toMatchObject({ project: 'AUD', total: 0 });

    const blockersOut = await handleListBlockers(
      { context: { jira: { projectKey: 'AUD' } } },
      runtimeContext,
      makeDeps()
    );
    expect(blockersOut).toMatchObject({ project: 'AUD', overdue: [] });

    const followUpOut = await handleDraftFollowUp(
      { context: { jira: { projectKey: 'AUD' } } },
      runtimeContext,
      makeDeps()
    );
    expect(followUpOut).toEqual({ owners: [] });

    const meta = makeMeta({ issueKey: 'AUD-7', ref: 'PBC-007', title: 'Bank statement' });
    const explainOut = await handleExplainRequest(
      { context: { jira: { issueKey: 'AUD-7' } } },
      runtimeContext,
      makeDeps({
        getRequest: async (k) => (k === 'AUD-7' ? meta : null),
      })
    );
    if ('error' in explainOut) throw new Error(explainOut.error);
    expect(explainOut.issueKey).toBe('AUD-7');
    expect(explainOut.ref).toBe('PBC-007');
  });

  test('explain-request loads cached pages via loadPages and loadPagesByHash to classify PDF statements and reports', async () => {
    const meta = makeMeta({ issueKey: 'VCH-10', ref: 'PBC-010', title: 'Evidence' });
    const statementFile = makeFile({
      attachmentId: 'att-stmt',
      displayName: 'dec-bank.pdf',
      sha256: 'hash-stmt',
      parse: {
        pageCount: 1,
        scannedPages: [],
        docs: [],
        parsedAt: '2026-12-10T10:00:00.000Z',
      },
    });
    const reportFile = makeFile({
      attachmentId: 'att-rep',
      displayName: 'ar-ageing.pdf',
      sha256: 'hash-rep',
      parse: {
        pageCount: 1,
        scannedPages: [],
        docs: [],
        parsedAt: '2026-12-10T10:00:00.000Z',
      },
    });

    const out = await handleExplainRequest(
      { request: 'VCH-10' },
      undefined,
      makeDeps({
        getRequest: async () => meta,
        listFiles: async () => [statementFile, reportFile],
        loadPages: async (attachmentId) =>
          attachmentId === 'att-stmt'
            ? ['Account Statement\nOpening Balance: 10,000.00\nClosing Balance: 12,500.00']
            : null,
        loadPagesByHash: async (sha256) =>
          sha256 === 'hash-rep'
            ? ['Aged Receivables Report\nPrinted: 10 Dec 2026\nAs at 30 Nov 2026']
            : null,
      })
    );
    if ('error' in out) throw new Error(out.error);

    expect(out.files).toEqual([
      { name: 'dec-bank.pdf', state: 'active', kind: 'statement' },
      { name: 'ar-ageing.pdf', state: 'active', kind: 'report' },
    ]);
  });
});

describe('site-check fixes: statusLabel, display dates, and follow-up next', () => {
  test('explain-request returns statusLabel and lastCheckedDisplay alongside raw fields', async () => {
    const meta: RequestMeta = {
      issueKey: 'VCH-12',
      ref: 'PBC-012',
      area: 'Cash',
      kind: 'document',
      title: 'Bank statement',
      sampleLines: [],
      status: 'ready_manual',
      dueDate: '2026-12-20',
    };
    const run: CheckRun = {
      id: 'run-1',
      issueKey: 'VCH-12',
      seq: 1,
      trigger: 'submit',
      at: '2026-12-11T10:30:00.000Z',
      ruleVersion: 'v2',
      files: [],
      lines: [],
      results: [],
      warnings: [],
      overall: 'review',
    };
    const out = await handleExplainRequest(
      { request: 'PBC-012' },
      undefined,
      makeDeps({
        listRequests: async () => [meta],
        getRequest: async () => meta,
        getLatestRun: async () => run,
      })
    );
    if ('error' in out) throw new Error(out.error);
    expect(out.status).toBe('ready_manual');
    expect(out.statusLabel).toBe('Manual check needed');
    expect(out.dueDate).toBe('2026-12-20');
    expect(out.dueDisplay).toBe('20 Dec 2026');
    expect(out.lastCheckedAt).toBe('2026-12-11T10:30:00.000Z');
    expect(out.lastCheckedDisplay).toBeTruthy();
    expect(out.lastCheckedDisplay).not.toMatch(/^\d{4}-\d{2}-\d{2}/);
  });
});
