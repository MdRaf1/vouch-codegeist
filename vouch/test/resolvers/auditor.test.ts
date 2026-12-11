import { describe, expect, test, vi } from 'vitest';
import type { Proposal } from '../../src/domain/proposals';
import type { CheckRun, FileRecord, RequestMeta, Settings } from '../../src/domain/types';
import {
  canAudit,
  createAuditorHandlers,
  type AuditorDeps,
} from '../../src/resolvers/auditor';
import { AUDITOR_EVIDENCE_COLUMNS, formatAuditorFileLabel, formatLocalTime, normalizeAuditorView, toAuditorView } from '../../src/frontend/auditorViewModel';

function makeMeta(issueKey: string, status: RequestMeta['status'] = 'ready_review'): RequestMeta {
  return {
    issueKey,
    ref: 'PBC-01',
    area: 'Revenue',
    kind: 'sample',
    title: 'Sales sample',
    sampleLines: [
      { id: 'S-01', docNumber: 'INV-1001', date: '2026-01-05', amountMinor: 10000 },
      { id: 'S-02', docNumber: 'INV-1002', date: '2026-01-10', amountMinor: 25000 },
    ],
    status,
    changedAfterSubmit: true,
  };
}

function makeFile(
  issueKey: string,
  attachmentId: string,
  state: FileRecord['state'] = 'active'
): FileRecord {
  return {
    attachmentId,
    issueKey,
    displayName: `${attachmentId}.pdf`,
    sha256: `sha-${attachmentId}`,
    mime: 'application/pdf',
    size: 1200,
    state,
    uploadedAt: '2026-12-10T01:00:00.000Z',
  };
}

function makeRun(issueKey: string, overall: CheckRun['overall']): CheckRun {
  return {
    id: `run-${issueKey}-3`,
    issueKey,
    seq: 3,
    trigger: 'submit',
    at: '2026-12-10T02:00:00.000Z',
    ruleVersion: 'v1',
    files: [{ attachmentId: 'att-1', sha256: 'sha-att-1', state: 'active' }],
    lines: [
      {
        lineId: 'S-01',
        status: 'matched',
        evidence: { attachmentId: 'att-1', displayName: 'att-1.pdf', pages: [1, 2] },
        docNumber: 'INV-1001',
        amountMinor: 10000,
        date: '2026-01-05',
      },
      {
        lineId: 'S-02',
        status: overall === 'fail' ? 'mismatch' : 'matched',
        evidence: { attachmentId: 'att-1', displayName: 'att-1.pdf', pages: [3] },
        docNumber: 'INV-1002',
        amountMinor: overall === 'fail' ? 24000 : 25000,
        date: '2026-01-10',
      },
    ],
    results: [
      {
        check: 'linked',
        verdict: overall,
        reasons:
          overall === 'fail'
            ? [
                {
                  code: 'AMOUNT_MISMATCH',
                  message: 'INV-1002 shows 240.00, but the ledger records 250.00 for S-02.',
                  lineId: 'S-02',
                  audience: 'both',
                },
              ]
            : [],
      },
      {
        check: 'complete',
        verdict: 'pass',
        reasons: [],
      },
    ],
    warnings: [
      {
        code: 'AUDITOR_NOTE',
        message: 'Check supporting schedule.',
        audience: 'auditor',
      },
    ],
    overall,
  };
}

function makeSettings(): Settings {
  return {
    projectKey: 'VCH',
    serviceDeskId: '1',
    requestTypeId: '10',
    entityName: 'Acme Ltd',
    periodStart: '2026-01-01',
    periodEnd: '2026-12-31',
    currency: 'USD',
    amountToleranceMinor: 0,
    dateOrder: 'DMY',
    statusMap: {
      accepted: 'Done',
      needs_changes: 'Waiting for customer',
    },
  };
}

function makeDeps(opts: {
  canAuditResult?: boolean;
  requests?: Record<string, RequestMeta>;
  files?: Record<string, FileRecord[]>;
  runs?: Record<string, CheckRun | null>;
  runHistory?: Record<string, CheckRun[]>;
  pagesByFile?: Record<string, string[]>;
  proposals?: Record<string, Proposal[]>;
  settings?: Settings | null;
} = {}) {
  const requests = new Map<string, RequestMeta>(Object.entries(opts.requests ?? {}));
  const files = new Map<string, FileRecord[]>(
    Object.entries(opts.files ?? {}).map(([k, v]) => [k, [...v]])
  );
  const runs = new Map<string, CheckRun | null>(Object.entries(opts.runs ?? {}));
  const settings = opts.settings === undefined ? makeSettings() : opts.settings;

  const canAuditFn = vi.fn(async () => opts.canAuditResult ?? true);
  const getRequest = vi.fn(async (issueKey: string) => requests.get(issueKey) ?? null);
  const saveRequest = vi.fn(async (meta: RequestMeta) => {
    requests.set(meta.issueKey, meta);
  });
  const listFiles = vi.fn(async (issueKey: string) => files.get(issueKey) ?? []);
  const saveFile = vi.fn(async (file: FileRecord) => {
    const existing = files.get(file.issueKey) ?? [];
    const idx = existing.findIndex((f) => f.attachmentId === file.attachmentId);
    if (idx >= 0) {
      existing[idx] = file;
    } else {
      existing.push(file);
    }
    files.set(file.issueKey, existing);
  });
  const proposalsMap = new Map<string, Proposal[]>(
    Object.entries(opts.proposals ?? {}).map(([k, v]) => [k, [...v]])
  );
  const listProposals = vi.fn(async (issueKey: string) => proposalsMap.get(issueKey) ?? []);
  const saveProposal = vi.fn(async (proposal: Proposal) => {
    const existing = proposalsMap.get(proposal.issueKey) ?? [];
    const idx = existing.findIndex((p) => p.id === proposal.id);
    if (idx >= 0) {
      existing[idx] = proposal;
    } else {
      existing.push(proposal);
    }
    proposalsMap.set(proposal.issueKey, existing);
  });
  const getLatestRun = vi.fn(async (issueKey: string) => runs.get(issueKey) ?? null);
  const runHistory = new Map<string, CheckRun[]>(
    Object.entries(opts.runHistory ?? {}).map(([k, v]) => [k, [...v]])
  );
  const pagesByFile = new Map<string, string[]>(
    Object.entries(opts.pagesByFile ?? {}).map(([k, v]) => [k, [...v]])
  );
  const listRuns = vi.fn(async (issueKey: string, limit = 10) => {
    const hist = runHistory.get(issueKey);
    if (hist) return hist.slice(0, limit);
    const latest = runs.get(issueKey);
    return latest ? [latest] : [];
  });
  const loadPages = vi.fn(async (attachmentId: string, _pageCount: number) => {
    return pagesByFile.get(attachmentId) ?? null;
  });
  const loadPagesByHash = vi.fn(async (_sha256: string) => null);
  const getSettings = vi.fn(async () => settings);
  const enqueue = vi.fn(async () => ({ issueKey: '', seq: 1, trigger: 'recheck' as const }));
  const setStatus = vi.fn(async () => 'done' as const);
  const postCustomerComment = vi.fn(async () => ({ ok: true, status: 201 }));
  const nowIso = vi.fn(() => '2026-12-11T00:00:00.000Z');

  const deps: AuditorDeps = {
    canAudit: canAuditFn,
    getRequest,
    saveRequest,
    listFiles,
    saveFile,
    listProposals,
    saveProposal,
    getLatestRun,
    listRuns,
    loadPages,
    loadPagesByHash,
    getSettings,
    enqueue,
    setStatus,
    postCustomerComment,
    nowIso,
  };

  return {
    deps,
    requests,
    canAuditFn,
    getRequest,
    saveRequest,
    files,
    proposalsMap,
    listFiles,
    saveFile,
    listProposals,
    saveProposal,
    getLatestRun,
    listRuns,
    loadPages,
    loadPagesByHash,
    getSettings,
    enqueue,
    setStatus,
    postCustomerComment,
  };
}

describe('canAudit', () => {
  test('returns true when mypermissions grants TRANSITION_ISSUES', async () => {
    const reqJira = vi.fn(async () => ({
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: async () => ({
        permissions: {
          TRANSITION_ISSUES: { havePermission: true },
        },
      }),
      text: async () => '',
      arrayBuffer: async () => new ArrayBuffer(0),
    }));

    const allowed = await canAudit('VCH-1', reqJira);
    expect(allowed).toBe(true);
    expect(reqJira).toHaveBeenCalledTimes(1);
    const target = reqJira.mock.calls[0][0] as { value?: string };
    expect(target.value).toBe('/rest/api/3/mypermissions?issueKey=VCH-1&permissions=TRANSITION_ISSUES');
  });

  test('returns false when havePermission is false, non-ok, or request throws', async () => {
    const deniedReq = vi.fn(async () => ({
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: async () => ({
        permissions: {
          TRANSITION_ISSUES: { havePermission: false },
        },
      }),
      text: async () => '',
      arrayBuffer: async () => new ArrayBuffer(0),
    }));
    expect(await canAudit('VCH-1', deniedReq)).toBe(false);

    const errorReq = vi.fn(async () => ({
      ok: false,
      status: 403,
      headers: { get: () => null },
      json: async () => ({}),
      text: async () => 'Forbidden',
      arrayBuffer: async () => new ArrayBuffer(0),
    }));
    expect(await canAudit('VCH-1', errorReq)).toBe(false);

    const throwReq = vi.fn(async () => {
      throw new Error('network error');
    });
    expect(await canAudit('VCH-1', throwReq)).toBe(false);
  });
});

describe('auditor resolvers', () => {
  test('every auditor resolver returns { error: "not allowed" } and reads no repo data when canAudit is false', async () => {
    const {
      deps,
      getRequest,
      saveRequest,
      listFiles,
      getLatestRun,
      getSettings,
      enqueue,
      setStatus,
      postCustomerComment,
    } = makeDeps({
      canAuditResult: false,
      requests: { 'VCH-1': makeMeta('VCH-1') },
      files: { 'VCH-1': [makeFile('VCH-1', 'att-1')] },
      runs: { 'VCH-1': makeRun('VCH-1', 'pass') },
    });
    const handlers = createAuditorHandlers(deps);
    const req = {
      context: { accountId: 'acc-1', extension: { issue: { key: 'VCH-1' } } },
      payload: { note: 'Please fix' },
    };

    expect(await handlers.getAuditorView(req)).toEqual({ error: 'not allowed' });
    expect(await handlers.acceptEvidence(req)).toEqual({ error: 'not allowed' });
    expect(await handlers.sendBack(req)).toEqual({ error: 'not allowed' });
    expect(await handlers.recheck(req)).toEqual({ error: 'not allowed' });
    expect(
      await handlers.overrideAndAccept({
        ...req,
        payload: { reason: 'Auditor reviewed original invoice in person' },
      })
    ).toEqual({ error: 'not allowed' });

    expect(getRequest).not.toHaveBeenCalled();
    expect(saveRequest).not.toHaveBeenCalled();
    expect(listFiles).not.toHaveBeenCalled();
    expect(getLatestRun).not.toHaveBeenCalled();
    expect(getSettings).not.toHaveBeenCalled();
    expect(enqueue).not.toHaveBeenCalled();
    expect(setStatus).not.toHaveBeenCalled();
    expect(postCustomerComment).not.toHaveBeenCalled();
  });

  test('reads issue key only from context.extension.issue.key, ignoring payload.issueKey', async () => {
    const { deps, canAuditFn, getRequest } = makeDeps({
      requests: {
        'VCH-CTX': makeMeta('VCH-CTX', 'ready_review'),
        'VCH-EVIL': makeMeta('VCH-EVIL', 'accepted'),
      },
      runs: {
        'VCH-CTX': makeRun('VCH-CTX', 'pass'),
        'VCH-EVIL': makeRun('VCH-EVIL', 'pass'),
      },
    });
    const handlers = createAuditorHandlers(deps);

    const view = await handlers.getAuditorView({
      context: { extension: { issue: { key: 'VCH-CTX' } } },
      payload: { issueKey: 'VCH-EVIL' },
    });

    expect(canAuditFn).toHaveBeenCalledWith('VCH-CTX');
    expect(getRequest).toHaveBeenCalledWith('VCH-CTX');
    expect('issueKey' in view && view.issueKey).toBe('VCH-CTX');
  });

  test('getAuditorView returns non-Vouch indicator when no RequestMeta exists', async () => {
    const { deps } = makeDeps({});
    const handlers = createAuditorHandlers(deps);

    const res = await handlers.getAuditorView({
      context: { extension: { issue: { key: 'OTHER-9' } } },
    });

    expect('isVouchRequest' in res && res.isVouchRequest).toBe(false);
    const normalized = normalizeAuditorView({ body: res });
    expect(normalized.isVouchRequest).toBe(false);
  });

  test('getAuditorView returns full evidence grid, check results, and warnings', async () => {
    const { deps } = makeDeps({
      requests: { 'VCH-1': makeMeta('VCH-1', 'ready_review') },
      files: { 'VCH-1': [makeFile('VCH-1', 'att-1')] },
      runs: { 'VCH-1': makeRun('VCH-1', 'fail') },
    });
    const handlers = createAuditorHandlers(deps);

    const res = await handlers.getAuditorView({
      context: { extension: { issue: { key: 'VCH-1' } } },
    });

    const view = normalizeAuditorView({ body: res });
    expect(view.isVouchRequest).toBe(true);
    expect(view.status).toBe('ready_review');
    expect(view.statusLabel).toBe('Ready for review');
    expect(view.evidenceRows).toHaveLength(2);
    expect(view.evidenceRows[0]).toMatchObject({
      lineId: 'S-01',
      matchedFile: 'att-1.pdf',
      matchedPages: [1, 2],
      docAmountMinor: 10000,
      ledgerAmountMinor: 10000,
      status: 'matched',
    });
    expect(view.evidenceRows[1]).toMatchObject({
      lineId: 'S-02',
      docAmountMinor: 24000,
      ledgerAmountMinor: 25000,
      status: 'mismatch',
    });
    expect(view.results[0].reasons[0]).toMatchObject({
      code: 'AMOUNT_MISMATCH',
      audience: 'both',
    });
    expect(view.warnings).toHaveLength(1);
    expect(view.warnings[0].audience).toBe('auditor');
  });

  test('acceptEvidence with overall: fail returns exact error and saves nothing', async () => {
    const { deps, requests, saveRequest, setStatus } = makeDeps({
      requests: { 'VCH-1': makeMeta('VCH-1', 'needs_changes') },
      files: { 'VCH-1': [makeFile('VCH-1', 'att-1')] },
      runs: { 'VCH-1': makeRun('VCH-1', 'fail') },
    });
    const handlers = createAuditorHandlers(deps);

    const res = await handlers.acceptEvidence({
      context: { accountId: 'auditor-1', extension: { issue: { key: 'VCH-1' } } },
    });

    expect(res).toEqual({ error: 'Resolve failed checks first (override comes later)' });
    expect(saveRequest).not.toHaveBeenCalled();
    expect(setStatus).not.toHaveBeenCalled();
    expect(requests.get('VCH-1')?.status).toBe('needs_changes');
  });

  test.each(['pass', 'review'] as const)(
    'acceptEvidence with overall: %s saves snapshot with runId and active fileHashes, sets status accepted, and transitions best-effort',
    async (overall) => {
      const { deps, requests, saveRequest, setStatus } = makeDeps({
        requests: { 'VCH-1': makeMeta('VCH-1', 'ready_review') },
        files: {
          'VCH-1': [
            makeFile('VCH-1', 'att-active-1', 'active'),
            makeFile('VCH-1', 'att-withdrawn', 'withdrawn'),
            makeFile('VCH-1', 'att-active-2', 'active'),
          ],
        },
        runs: { 'VCH-1': makeRun('VCH-1', overall) },
      });
      const handlers = createAuditorHandlers(deps);

      const res = await handlers.acceptEvidence({
        context: { accountId: 'auditor-42', extension: { issue: { key: 'VCH-1' } } },
      });

      expect('error' in res).toBe(false);
      expect(saveRequest).toHaveBeenCalledTimes(1);
      const saved = requests.get('VCH-1');
      expect(saved?.status).toBe('accepted');
      expect(saved?.changedAfterSubmit).toBe(false);
      expect(saved?.snapshot).toEqual({
        runId: 'run-VCH-1-3',
        seq: 3,
        acceptedBy: 'auditor-42',
        acceptedAt: '2026-12-11T00:00:00.000Z',
        fileHashes: {
          'att-active-1': 'sha-att-active-1',
          'att-active-2': 'sha-att-active-2',
        },
      });
      expect(setStatus).toHaveBeenCalledWith('VCH-1', 'Done');
    }
  );

  test('sendBack with empty or whitespace note returns exact error without posting or saving', async () => {
    const { deps, saveRequest, postCustomerComment, setStatus } = makeDeps({
      requests: { 'VCH-1': makeMeta('VCH-1', 'ready_review') },
    });
    const handlers = createAuditorHandlers(deps);

    expect(
      await handlers.sendBack({
        context: { accountId: 'auditor-1', extension: { issue: { key: 'VCH-1' } } },
        payload: { note: '' },
      })
    ).toEqual({ error: 'Add a note for the client' });

    expect(
      await handlers.sendBack({
        context: { accountId: 'auditor-1', extension: { issue: { key: 'VCH-1' } } },
        payload: { note: '   ' },
      })
    ).toEqual({ error: 'Add a note for the client' });

    expect(postCustomerComment).not.toHaveBeenCalled();
    expect(saveRequest).not.toHaveBeenCalled();
    expect(setStatus).not.toHaveBeenCalled();
  });

  test('sendBack with a note posts 1 public comment asUser, sets status needs_changes, and transitions best-effort', async () => {
    const { deps, requests, saveRequest, postCustomerComment, setStatus } = makeDeps({
      requests: { 'VCH-1': makeMeta('VCH-1', 'ready_review') },
      files: { 'VCH-1': [makeFile('VCH-1', 'att-1')] },
      runs: { 'VCH-1': makeRun('VCH-1', 'review') },
    });
    const handlers = createAuditorHandlers(deps);

    const res = await handlers.sendBack({
      context: { accountId: 'auditor-1', extension: { issue: { key: 'VCH-1' } } },
      payload: { note: '  Please upload the signed invoice for S-02.  ' },
    });

    expect('error' in res).toBe(false);
    expect(postCustomerComment).toHaveBeenCalledTimes(1);
    expect(postCustomerComment).toHaveBeenCalledWith(
      'VCH-1',
      'Please upload the signed invoice for S-02.',
      { asUser: true }
    );
    expect(saveRequest).toHaveBeenCalledTimes(1);
    expect(requests.get('VCH-1')?.status).toBe('needs_changes');
    expect(requests.get('VCH-1')?.changedAfterSubmit).toBe(false);
    expect(setStatus).toHaveBeenCalledWith('VCH-1', 'Waiting for customer');
  });

  test('sendBack on an accepted request clears snapshot and transitions status to needs_changes', async () => {
    const acceptedMeta: RequestMeta = {
      ...makeMeta('VCH-1', 'accepted'),
      snapshot: {
        runId: 'run-VCH-1-3',
        seq: 3,
        acceptedBy: 'auditor-42',
        acceptedAt: '2026-12-10T10:00:00.000Z',
        fileHashes: { 'att-1': 'sha-att-1' },
      },
    };
    const { deps, requests, saveRequest, postCustomerComment } = makeDeps({
      requests: { 'VCH-1': acceptedMeta },
      files: { 'VCH-1': [makeFile('VCH-1', 'att-1')] },
      runs: { 'VCH-1': makeRun('VCH-1', 'pass') },
    });
    const handlers = createAuditorHandlers(deps);

    const res = await handlers.sendBack({
      context: { accountId: 'auditor-1', extension: { issue: { key: 'VCH-1' } } },
      payload: { note: 'Found an issue after acceptance, please re-upload.' },
    });

    expect('error' in res).toBe(false);
    expect(postCustomerComment).toHaveBeenCalledTimes(1);
    expect(saveRequest).toHaveBeenCalledTimes(1);
    const saved = requests.get('VCH-1');
    expect(saved?.status).toBe('needs_changes');
    expect(saved?.snapshot).toBeUndefined();
    expect('snapshot' in (saved ?? {})).toBe(false);
    expect('snapshot' in res && res.snapshot).toBeNull();
  });

  test('recheck enqueues recheck for the context issue key', async () => {
    const { deps, enqueue } = makeDeps({
      requests: { 'VCH-1': makeMeta('VCH-1') },
    });
    const handlers = createAuditorHandlers(deps);

    const res = await handlers.recheck({
      context: { accountId: 'auditor-1', extension: { issue: { key: 'VCH-1' } } },
      payload: { issueKey: 'VCH-OTHER' },
    });

    expect('error' in res).toBe(false);
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(enqueue).toHaveBeenCalledWith('VCH-1', 'recheck');
  });

  test("maps unverified line status to Check amount and normalizes docDate and ledgerDate", () => {
    const meta = makeMeta("VCH-1", "ready_manual");
    const run = makeRun("VCH-1", "review");
    run.lines[0] = {
      lineId: "S-01",
      status: "unverified",
      evidence: { attachmentId: "att-1", displayName: "att-1.pdf", pages: [1] },
      docNumber: "INV-1001",
      amountMinor: null,
      date: "2026-01-05",
    };
    run.lines[1] = {
      lineId: "S-02",
      status: "matched",
      evidence: { attachmentId: "att-1", displayName: "att-1.pdf", pages: [2] },
      docNumber: "INV-1002",
      amountMinor: 25000,
      date: "",
    };

    const view = toAuditorView(meta, [], run);
    expect(view.evidenceRows[0]).toMatchObject({
      lineId: "S-01",
      status: "unverified",
      statusLabel: "Check amount",
      docDate: "2026-01-05",
      ledgerDate: "2026-01-05",
      docAmountMinor: null,
    });
    expect(view.evidenceRows[1].docDate).toBeNull();
    expect(view.evidenceRows[1].ledgerDate).toBe("2026-01-10");

    const normalized = normalizeAuditorView({
      isVouchRequest: true,
      evidenceRows: [
        { lineId: "S-01", status: "unverified", docDate: " 2026-01-05 ", ledgerDate: "2026-01-05" },
        { lineId: "S-02", status: "matched", docDate: "   ", ledgerDate: undefined },
      ],
    });
    expect(normalized.evidenceRows[0]).toMatchObject({
      status: "unverified",
      statusLabel: "Check amount",
      docDate: "2026-01-05",
      ledgerDate: "2026-01-05",
    });
    expect(normalized.evidenceRows[1]).toMatchObject({
      docDate: null,
      ledgerDate: "",
    });
  });

  test("AUDITOR_EVIDENCE_COLUMNS includes Document date and Ledger date columns", () => {
    const labels = AUDITOR_EVIDENCE_COLUMNS.map((c) => c.content);
    expect(labels).toContain("Document date");
    expect(labels).toContain("Ledger date");
    expect(AUDITOR_EVIDENCE_COLUMNS.map((c) => c.key)).toEqual([
      "line",
      "file",
      "docAmount",
      "ledgerAmount",
      "docDate",
      "ledgerDate",
      "status",
    ]);
  });

  test("formatLocalTime returns a readable non-ISO string for valid timestamps and handles invalid/empty strings", () => {
    const iso = "2026-12-10T14:30:00.000Z";
    const formatted = formatLocalTime(iso);
    expect(formatted).toBeTruthy();
    expect(formatted).not.toBe(iso);
    expect(formatted).not.toContain("T");
    expect(formatted).not.toContain("000Z");

    expect(formatLocalTime("not-a-date")).toBe("not-a-date");
    expect(formatLocalTime("")).toBe("");
    expect(formatLocalTime("   ")).toBe("");
  });

  test('overrideAndAccept with reason under 10 characters returns exact error and saves nothing', async () => {
    const { deps, saveRequest, setStatus } = makeDeps({
      requests: { 'VCH-1': makeMeta('VCH-1', 'needs_changes') },
      files: { 'VCH-1': [makeFile('VCH-1', 'att-1')] },
      runs: { 'VCH-1': makeRun('VCH-1', 'fail') },
    });
    const handlers = createAuditorHandlers(deps);
    const ctx = { accountId: 'auditor-1', extension: { issue: { key: 'VCH-1' } } };

    for (const reason of ['', '   ', 'too short', '   short   ']) {
      expect(
        await handlers.overrideAndAccept({ context: ctx, payload: { reason } })
      ).toEqual({ error: 'Write a reason of at least 10 characters' });
    }
    expect(saveRequest).not.toHaveBeenCalled();
    expect(setStatus).not.toHaveBeenCalled();
  });

  test('overrideAndAccept with overall pass or review returns exact error and saves nothing', async () => {
    for (const overall of ['pass', 'review'] as const) {
      const { deps, saveRequest, setStatus } = makeDeps({
        requests: { 'VCH-1': makeMeta('VCH-1', 'ready_review') },
        files: { 'VCH-1': [makeFile('VCH-1', 'att-1')] },
        runs: { 'VCH-1': makeRun('VCH-1', overall) },
      });
      const handlers = createAuditorHandlers(deps);

      const res = await handlers.overrideAndAccept({
        context: { accountId: 'auditor-1', extension: { issue: { key: 'VCH-1' } } },
        payload: { reason: 'Verified offline with client controller' },
      });

      expect(res).toEqual({ error: 'Nothing to override. Use Accept' });
      expect(saveRequest).not.toHaveBeenCalled();
      expect(setStatus).not.toHaveBeenCalled();
    }
  });

  test('overrideAndAccept with no check run returns error and saves nothing', async () => {
    const { deps, saveRequest } = makeDeps({
      requests: { 'VCH-1': makeMeta('VCH-1', 'requested') },
      runs: { 'VCH-1': null },
    });
    const handlers = createAuditorHandlers(deps);

    const res = await handlers.overrideAndAccept({
      context: { accountId: 'auditor-1', extension: { issue: { key: 'VCH-1' } } },
      payload: { reason: 'Verified offline with client controller' },
    });

    expect(res).toEqual({ error: 'No check run yet.' });
    expect(saveRequest).not.toHaveBeenCalled();
  });

  test('overrideAndAccept with overall fail and valid reason saves snapshot, records override with failed checks, and sets status accepted', async () => {
    const failedRun = makeRun('VCH-1', 'fail');
    failedRun.results = [
      { check: 'source', verdict: 'fail', reasons: [{ code: 'NO_REPORT', message: 'Missing report', audience: 'both' }] },
      { check: 'complete', verdict: 'pass', reasons: [] },
      { check: 'linked', verdict: 'fail', reasons: [{ code: 'WRONG_AS_AT', message: 'Wrong as-at', audience: 'both' }] },
    ];
    const { deps, requests, saveRequest, setStatus } = makeDeps({
      requests: { 'VCH-1': makeMeta('VCH-1', 'needs_changes') },
      files: {
        'VCH-1': [
          makeFile('VCH-1', 'att-active', 'active'),
          makeFile('VCH-1', 'att-withdrawn', 'withdrawn'),
        ],
      },
      runs: { 'VCH-1': failedRun },
    });
    const handlers = createAuditorHandlers(deps);

    const res = await handlers.overrideAndAccept({
      context: { accountId: 'auditor-7', extension: { issue: { key: 'VCH-1' } } },
      payload: {
        issueKey: 'VCH-EVIL',
        reason: '  Rounding difference confirmed immaterial with partner.  ',
      },
    });

    expect('error' in res).toBe(false);
    expect(saveRequest).toHaveBeenCalledTimes(1);
    const saved = requests.get('VCH-1');
    expect(saved?.status).toBe('accepted');
    expect(saved?.changedAfterSubmit).toBe(false);
    expect(saved?.snapshot).toEqual({
      runId: 'run-VCH-1-3',
      seq: 3,
      acceptedBy: 'auditor-7',
      acceptedAt: '2026-12-11T00:00:00.000Z',
      fileHashes: { 'att-active': 'sha-att-active' },
    });
    expect(saved?.overrides).toEqual([
      {
        runId: 'run-VCH-1-3',
        by: 'auditor-7',
        at: '2026-12-11T00:00:00.000Z',
        reason: 'Rounding difference confirmed immaterial with partner.',
        checks: ['source', 'linked'],
      },
    ]);
    expect(setStatus).toHaveBeenCalledWith('VCH-1', 'Done');

    const normalized = normalizeAuditorView({ body: res });
    expect(normalized.acceptedOverride).toEqual({
      runId: 'run-VCH-1-3',
      by: 'auditor-7',
      at: '2026-12-11T00:00:00.000Z',
      reason: 'Rounding difference confirmed immaterial with partner.',
      checks: ['source', 'linked'],
    });
    expect(normalized.canOverride).toBe(false);
    expect(normalized.results.map((r) => r.check)).toEqual(['source', 'complete', 'linked']);
  });

  test('getAuditorView returns runs (latest 10, newest first) with seq, trigger, at, overall', async () => {
    const history: CheckRun[] = [];
    for (let seq = 12; seq >= 1; seq -= 1) {
      history.push({
        ...makeRun('VCH-1', seq % 2 === 0 ? 'pass' : 'fail'),
        id: `run-VCH-1-${seq}`,
        seq,
        trigger: seq === 12 ? 'recheck' : 'upload',
        at: `2026-12-10T00:${String(seq).padStart(2, '0')}:00.000Z`,
      });
    }

    const { deps } = makeDeps({
      requests: { 'VCH-1': makeMeta('VCH-1', 'ready_review') },
      files: { 'VCH-1': [makeFile('VCH-1', 'att-1')] },
      runs: { 'VCH-1': history[0] },
      runHistory: { 'VCH-1': history },
    });
    const handlers = createAuditorHandlers(deps);

    const res = await handlers.getAuditorView({
      context: { extension: { issue: { key: 'VCH-1' } } },
    });

    const view = normalizeAuditorView({ body: res });
    expect(view.runs).toHaveLength(10);
    expect(view.runs[0]).toEqual({
      seq: 12,
      trigger: 'recheck',
      at: '2026-12-10T00:12:00.000Z',
      overall: 'pass',
    });
    expect(view.runs[9].seq).toBe(3);
  });

  test('getAuditorView returns scheduleEvidence for schedule requests', async () => {
    const scheduleMeta: RequestMeta = {
      issueKey: 'VCH-SCH',
      ref: 'AR-01',
      area: 'Receivables',
      kind: 'schedule',
      title: 'AR Aging Schedule',
      sampleLines: [],
      status: 'ready_review',
      schedule: { asAt: '2026-12-31', tbAmountMinor: 500000 },
    };
    const schedFile: FileRecord = {
      attachmentId: 'att-sched',
      issueKey: 'VCH-SCH',
      displayName: 'ar-aging.xlsx',
      sha256: 'sha-sched',
      mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      size: 2048,
      state: 'active',
      uploadedAt: '2026-12-10T01:00:00.000Z',
      parse: {
        pageCount: 1,
        scannedPages: [],
        docs: [],
        sheets: [
          {
            name: 'Aging',
            headerRow: 4,
            amountColumn: 'Balance',
            dataRows: 5,
            blankAmountRows: [],
            sumMinor: 500000,
            labelledTotalMinor: 500000,
            metaDates: [{ label: 'As at', iso: '2026-12-31', ambiguous: false }],
            reportName: null,
          },
        ],
        parsedAt: '2026-12-10T01:00:05.000Z',
      },
    };
    const reportFile: FileRecord = {
      attachmentId: 'att-rep',
      issueKey: 'VCH-SCH',
      displayName: 'ar-report.pdf',
      sha256: 'sha-rep',
      mime: 'application/pdf',
      size: 1500,
      state: 'active',
      uploadedAt: '2026-12-10T01:01:00.000Z',
      parse: {
        pageCount: 1,
        scannedPages: [],
        docs: [],
        parsedAt: '2026-12-10T01:01:05.000Z',
      },
    };
    const { deps } = makeDeps({
      requests: { 'VCH-SCH': scheduleMeta },
      files: { 'VCH-SCH': [schedFile, reportFile] },
      pagesByFile: {
        'att-sched': ['As at: 2026-12-31\nCustomer,Balance\nAcme,5000.00\nTotal,5000.00'],
        'att-rep': ['AR Aging Report\nRun date: 2027-01-05\nAs at: 2026-12-31\nGrand Total: 5,000.00'],
      },
      runs: { 'VCH-SCH': makeRun('VCH-SCH', 'pass') },
    });
    const handlers = createAuditorHandlers(deps);

    const res = await handlers.getAuditorView({
      context: { extension: { issue: { key: 'VCH-SCH' } } },
    });
    const view = normalizeAuditorView({ body: res });
    expect(view.kind).toBe('schedule');
    expect(view.scheduleEvidence).toEqual({
      scheduleFile: 'ar-aging.xlsx',
      reportFile: 'ar-report.pdf',
      scheduleTotalMinor: 500000,
      reportTotalMinor: 500000,
      tbAmountMinor: 500000,
      asAtExpected: '2026-12-31',
      asAtFound: '2026-12-31',
    });
  });

  test('getAuditorView returns documentEvidence for document requests', async () => {
    const docMeta: RequestMeta = {
      issueKey: 'VCH-DOC',
      ref: 'CASH-01',
      area: 'Cash',
      kind: 'document',
      title: 'Bank statements',
      sampleLines: [],
      status: 'ready_review',
      document: {
        entityName: 'Acme Ltd',
        accountRef: '9876',
        periodStart: '2026-01-01',
        periodEnd: '2026-01-31',
        monthly: false,
      },
    };
    const stmtFile: FileRecord = {
      attachmentId: 'att-stmt',
      issueKey: 'VCH-DOC',
      displayName: 'jan-bank.pdf',
      sha256: 'sha-stmt',
      mime: 'application/pdf',
      size: 2000,
      state: 'active',
      uploadedAt: '2026-12-10T01:00:00.000Z',
      parse: {
        pageCount: 3,
        scannedPages: [],
        docs: [],
        parsedAt: '2026-12-10T01:00:05.000Z',
      },
    };
    const { deps } = makeDeps({
      requests: { 'VCH-DOC': docMeta },
      files: { 'VCH-DOC': [stmtFile] },
      pagesByFile: {
        'att-stmt': [
          'Account Holder: Acme Ltd\nAccount Number: ****9876\nStatement Period: 2026-01-01 to 2026-01-31\nPage 1 of 3',
          'Transactions\nPage 2 of 3',
          'Closing Balance\nPage 3 of 3',
        ],
      },
      runs: { 'VCH-DOC': makeRun('VCH-DOC', 'pass') },
    });
    const handlers = createAuditorHandlers(deps);

    const res = await handlers.getAuditorView({
      context: { extension: { issue: { key: 'VCH-DOC' } } },
    });
    const view = normalizeAuditorView({ body: res });
    expect(view.kind).toBe('document');
    expect(view.documentEvidence).toEqual({
      entityExpected: 'Acme Ltd',
      entityFound: 'Acme Ltd',
      accountExpected: '9876',
      accountFound: '9876',
      periodExpected: '2026-01-01 to 2026-01-31',
      periodFound: '2026-01-01 to 2026-01-31',
      pages: 3,
    });
  });

  test('auditorViewModel includes source check results and sets canOverride only when latest run failed and not accepted', () => {
    const meta = makeMeta('VCH-1', 'needs_changes');
    const failRun = makeRun('VCH-1', 'fail');
    failRun.results = [
      { check: 'source', verdict: 'fail', reasons: [{ code: 'NO_REPORT', message: 'No report', audience: 'both' }] },
      { check: 'complete', verdict: 'pass', reasons: [] },
      { check: 'linked', verdict: 'review', reasons: [] },
    ];

    const viewFail = toAuditorView(meta, [], failRun);
    expect(viewFail.canOverride).toBe(true);
    expect(viewFail.results.map((r) => r.check)).toEqual(['source', 'complete', 'linked']);

    const viewPass = toAuditorView(meta, [], makeRun('VCH-1', 'pass'));
    expect(viewPass.canOverride).toBe(false);

    const viewAccepted = toAuditorView(makeMeta('VCH-1', 'accepted'), [], failRun);
    expect(viewAccepted.canOverride).toBe(false);

    const normalized = normalizeAuditorView({
      isVouchRequest: true,
      overall: 'fail',
      status: 'needs_changes',
      results: [{ check: 'source', verdict: 'fail', reasons: [{ code: 'X', message: 'Bad', audience: 'both' }] }],
    });
    expect(normalized.canOverride).toBe(true);
    expect(normalized.results).toHaveLength(1);
    expect(normalized.results[0].check).toBe('source');
  });

  test('carries sheetCount for spreadsheet files in AuditorView and formats as "(1 sheet)" / "(2 sheets)"', () => {
    const meta = makeMeta('VCH-SCH2', 'ready_review');
    meta.kind = 'schedule';
    const xlsxOne: FileRecord = {
      attachmentId: 'att-s1',
      issueKey: 'VCH-SCH2',
      displayName: 'ar_schedule.xlsx',
      sha256: 'sha-1',
      mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      size: 2048,
      state: 'active',
      uploadedAt: '2026-12-10T01:00:00.000Z',
      parse: {
        pageCount: 1,
        scannedPages: [],
        docs: [],
        sheets: [
          {
            name: 'Sheet1',
            headerRow: 1,
            dataRows: 4,
            amountCol: 2,
            sumMinor: 1000,
            labelledTotalMinor: 1000,
            blankAmountRows: [],
            metaDates: [],
            reportName: null,
          },
        ],
        parsedAt: '2026-12-10T01:00:05.000Z',
      },
    };
    const xlsxTwo: FileRecord = {
      ...xlsxOne,
      attachmentId: 'att-s2',
      displayName: 'multi_tab.xlsx',
      sha256: 'sha-2',
      parse: {
        ...xlsxOne.parse!,
        pageCount: 2,
        sheets: [xlsxOne.parse!.sheets![0], { ...xlsxOne.parse!.sheets![0], name: 'Sheet2' }],
      },
    };
    const pdf: FileRecord = {
      attachmentId: 'att-p1',
      issueKey: 'VCH-SCH2',
      displayName: 'erp_report.pdf',
      sha256: 'sha-3',
      mime: 'application/pdf',
      size: 4096,
      state: 'active',
      uploadedAt: '2026-12-10T01:00:00.000Z',
      parse: {
        pageCount: 3,
        scannedPages: [],
        docs: [],
        parsedAt: '2026-12-10T01:00:05.000Z',
      },
    };

    const view = normalizeAuditorView({
      body: toAuditorView(meta, [xlsxOne, xlsxTwo, pdf], makeRun('VCH-SCH2', 'pass')),
    });
    expect(view.files).toHaveLength(3);
    expect(view.files[0]).toMatchObject({ name: 'ar_schedule.xlsx', isSpreadsheet: true, sheetCount: 1 });
    expect(view.files[1]).toMatchObject({ name: 'multi_tab.xlsx', isSpreadsheet: true, sheetCount: 2 });
    expect(view.files[2]).toMatchObject({ name: 'erp_report.pdf', pages: 3 });

    expect(formatAuditorFileLabel('ar_schedule.xlsx', view.files)).toBe('ar_schedule.xlsx (1 sheet)');
    expect(formatAuditorFileLabel('multi_tab.xlsx', view.files)).toBe('multi_tab.xlsx (2 sheets)');
    expect(formatAuditorFileLabel('erp_report.pdf', view.files)).toBe('erp_report.pdf (3 pages)');
  });

  test('auditorViewModel shows exact reopened banner for added and deleted files and preserves snapshotHistory', () => {
    const earlierSnapshot = {
      runId: 'VCH-1:50',
      seq: 50,
      acceptedBy: 'auditor-1',
      acceptedAt: '2026-12-01T09:15:00.000Z',
      fileHashes: { 'att-1': 'hash-1' },
    };
    const reopenedAddedMeta: RequestMeta = {
      ...makeMeta('VCH-1', 'ready_review'),
      snapshotHistory: [earlierSnapshot],
      reopened: {
        at: '2026-12-11T10:30:00.000Z',
        reason: 'new_file',
        files: ['P-02.pdf'],
      },
    };
    const reopenRun: CheckRun = {
      ...makeRun('VCH-1', 'pass'),
      trigger: 'reopen',
    };

    const viewAdded = toAuditorView(reopenedAddedMeta, [], reopenRun);
    expect(viewAdded.reopenedBanner).toBe(
      'Changed after acceptance: P-02.pdf added on 11 Dec 2026. Review again before accepting.'
    );
    expect(viewAdded.snapshotHistory).toEqual([earlierSnapshot]);
    expect(viewAdded.runs[0]?.trigger).toBe('reopen');

    const normalizedAdded = normalizeAuditorView({ body: viewAdded });
    expect(normalizedAdded.reopenedBanner).toBe(
      'Changed after acceptance: P-02.pdf added on 11 Dec 2026. Review again before accepting.'
    );
    expect(normalizedAdded.snapshotHistory).toEqual([earlierSnapshot]);
    expect(normalizedAdded.runs[0]?.trigger).toBe('reopen');

    const reopenedDeletedMeta: RequestMeta = {
      ...makeMeta('VCH-1', 'ready_manual'),
      snapshotHistory: [earlierSnapshot],
      reopened: {
        at: '2026-12-11T10:30:00.000Z',
        reason: 'deleted_file',
        files: ['P-01.pdf'],
      },
    };
    const viewDeleted = normalizeAuditorView({
      body: toAuditorView(reopenedDeletedMeta, [], reopenRun),
    });
    expect(viewDeleted.reopenedBanner).toBe(
      'Changed after acceptance: P-01.pdf deleted on 11 Dec 2026. Review again before accepting.'
    );
  });

  test('acceptEvidence, overrideAndAccept, and sendBack clear reopened while preserving snapshotHistory', async () => {
    const earlierSnapshot = {
      runId: 'VCH-1:50',
      seq: 50,
      acceptedBy: 'auditor-1',
      acceptedAt: '2026-12-01T09:15:00.000Z',
      fileHashes: { 'att-1': 'hash-1' },
    };
    const reopenedInfo = {
      at: '2026-12-11T10:30:00.000Z',
      reason: 'new_file' as const,
      files: ['P-02.pdf'],
    };

    // acceptEvidence
    const hAccept = makeDeps({
      requests: {
        'VCH-1': {
          ...makeMeta('VCH-1', 'ready_review'),
          snapshotHistory: [earlierSnapshot],
          reopened: reopenedInfo,
        },
      },
      runs: { 'VCH-1': makeRun('VCH-1', 'pass') },
    });
    const acceptHandlers = createAuditorHandlers(hAccept.deps);
    await acceptHandlers.acceptEvidence({ context: { accountId: 'auditor-7', extension: { issue: { key: 'VCH-1' } } } });
    expect(hAccept.requests.get('VCH-1')?.reopened).toBeUndefined();
    expect(hAccept.requests.get('VCH-1')?.snapshotHistory).toEqual([earlierSnapshot]);

    // overrideAndAccept
    const hOverride = makeDeps({
      requests: {
        'VCH-1': {
          ...makeMeta('VCH-1', 'ready_manual'),
          snapshotHistory: [earlierSnapshot],
          reopened: reopenedInfo,
        },
      },
      runs: { 'VCH-1': makeRun('VCH-1', 'fail') },
    });
    const overrideHandlers = createAuditorHandlers(hOverride.deps);
    await overrideHandlers.overrideAndAccept({
      context: { accountId: 'auditor-7', extension: { issue: { key: 'VCH-1' } } },
      payload: { reason: 'Manually verified replacement invoice' },
    });
    expect(hOverride.requests.get('VCH-1')?.reopened).toBeUndefined();
    expect(hOverride.requests.get('VCH-1')?.snapshotHistory).toEqual([earlierSnapshot]);

    // sendBack
    const hSendBack = makeDeps({
      requests: {
        'VCH-1': {
          ...makeMeta('VCH-1', 'ready_manual'),
          snapshotHistory: [earlierSnapshot],
          reopened: reopenedInfo,
        },
      },
      runs: { 'VCH-1': makeRun('VCH-1', 'fail') },
    });
    const sendBackHandlers = createAuditorHandlers(hSendBack.deps);
    await sendBackHandlers.sendBack({
      context: { accountId: 'auditor-7', extension: { issue: { key: 'VCH-1' } } },
      payload: { note: 'Please re-upload the signed invoice' },
    });
    expect(hSendBack.requests.get('VCH-1')?.reopened).toBeUndefined();
    expect(hSendBack.requests.get('VCH-1')?.snapshotHistory).toEqual([earlierSnapshot]);
  });
});
describe('confirmProposal and rejectProposal', () => {
  function makeProposal(overrides: Partial<Proposal> = {}): Proposal {
    return {
      id: 'prop-1',
      issueKey: 'VCH-1',
      fileId: 'att-1',
      fileName: 'att-1.pdf',
      sha256: 'sha-att-1',
      fields: { docNumber: 'INV-1001', date: '2026-01-05', amount: 10000, line: 'S-01' },
      askedBy: 'user-rovo',
      at: '2026-12-10T10:00:00.000Z',
      state: 'proposed',
      ...overrides,
    };
  }

  test('refuses confirmProposal when caller lacks canAudit', async () => {
    const h = makeDeps({
      canAuditResult: false,
      requests: { 'VCH-1': makeMeta('VCH-1') },
      files: { 'VCH-1': [makeFile('VCH-1', 'att-1')] },
      proposals: { 'VCH-1': [makeProposal()] },
    });
    const handlers = createAuditorHandlers(h.deps);
    const res = await handlers.confirmProposal({
      context: { accountId: 'auditor-1', extension: { issue: { key: 'VCH-1' } } },
      payload: { proposalId: 'prop-1' },
    });
    expect(res).toEqual({ error: 'not allowed' });
    expect(h.saveFile).not.toHaveBeenCalled();
    expect(h.saveProposal).not.toHaveBeenCalled();
    expect(h.enqueue).not.toHaveBeenCalled();
  });

  test('refuses rejectProposal when caller lacks canAudit', async () => {
    const h = makeDeps({
      canAuditResult: false,
      requests: { 'VCH-1': makeMeta('VCH-1') },
      proposals: { 'VCH-1': [makeProposal()] },
    });
    const handlers = createAuditorHandlers(h.deps);
    const res = await handlers.rejectProposal({
      context: { accountId: 'auditor-1', extension: { issue: { key: 'VCH-1' } } },
      payload: { proposalId: 'prop-1' },
    });
    expect(res).toEqual({ error: 'not allowed' });
    expect(h.saveProposal).not.toHaveBeenCalled();
  });

  test('refuses confirmProposal when file sha256 changed and saves nothing', async () => {
    const h = makeDeps({
      requests: { 'VCH-1': makeMeta('VCH-1') },
      files: { 'VCH-1': [{ ...makeFile('VCH-1', 'att-1'), sha256: 'sha-newer' }] },
      proposals: { 'VCH-1': [makeProposal({ sha256: 'sha-old' })] },
    });
    const handlers = createAuditorHandlers(h.deps);
    const res = await handlers.confirmProposal({
      context: { accountId: 'auditor-1', extension: { issue: { key: 'VCH-1' } } },
      payload: { proposalId: 'prop-1' },
    });
    expect(res).toEqual({
      error: 'This file changed after Rovo read it. Ask Rovo to read it again.',
    });
    expect(h.saveFile).not.toHaveBeenCalled();
    expect(h.saveProposal).not.toHaveBeenCalled();
    expect(h.enqueue).not.toHaveBeenCalled();
  });

  test('refuses confirmProposal when file is withdrawn', async () => {
    const h = makeDeps({
      requests: { 'VCH-1': makeMeta('VCH-1') },
      files: { 'VCH-1': [makeFile('VCH-1', 'att-1', 'withdrawn')] },
      proposals: { 'VCH-1': [makeProposal()] },
    });
    const handlers = createAuditorHandlers(h.deps);
    const res = await handlers.confirmProposal({
      context: { accountId: 'auditor-1', extension: { issue: { key: 'VCH-1' } } },
      payload: { proposalId: 'prop-1' },
    });
    expect(res).toEqual({ error: 'This file was withdrawn.' });
    expect(h.saveFile).not.toHaveBeenCalled();
    expect(h.saveProposal).not.toHaveBeenCalled();
    expect(h.enqueue).not.toHaveBeenCalled();
  });

  test('refuses double confirmProposal with Already decided.', async () => {
    const h = makeDeps({
      requests: { 'VCH-1': makeMeta('VCH-1') },
      files: { 'VCH-1': [makeFile('VCH-1', 'att-1')] },
      proposals: { 'VCH-1': [makeProposal()] },
    });
    const handlers = createAuditorHandlers(h.deps);
    const first = await handlers.confirmProposal({
      context: { accountId: 'auditor-1', extension: { issue: { key: 'VCH-1' } } },
      payload: { proposalId: 'prop-1' },
    });
    expect(first).toEqual({ queued: true });

    const second = await handlers.confirmProposal({
      context: { accountId: 'auditor-1', extension: { issue: { key: 'VCH-1' } } },
      payload: { proposalId: 'prop-1' },
    });
    expect(second).toEqual({ error: 'Already decided.' });
    expect(h.saveFile).toHaveBeenCalledTimes(1);
    expect(h.saveProposal).toHaveBeenCalledTimes(1);
    expect(h.enqueue).toHaveBeenCalledTimes(1);
  });

  test('confirmProposal saves confirmedFields on FileRecord, marks proposal confirmed, and enqueues confirm job', async () => {
    const h = makeDeps({
      requests: { 'VCH-1': makeMeta('VCH-1') },
      files: { 'VCH-1': [makeFile('VCH-1', 'att-1')] },
      proposals: { 'VCH-1': [makeProposal()] },
    });
    const handlers = createAuditorHandlers(h.deps);
    const res = await handlers.confirmProposal({
      context: { accountId: 'auditor-9', extension: { issue: { key: 'VCH-1' } } },
      payload: { proposalId: 'prop-1' },
    });
    expect(res).toEqual({ queued: true });
    expect(h.files.get('VCH-1')?.[0].confirmedFields).toEqual({
      fields: { docNumber: 'INV-1001', date: '2026-01-05', amount: 10000, line: 'S-01' },
      by: 'auditor-9',
      at: '2026-12-11T00:00:00.000Z',
      proposalId: 'prop-1',
    });
    expect(h.proposalsMap.get('VCH-1')?.[0]).toMatchObject({
      id: 'prop-1',
      state: 'confirmed',
      decidedBy: 'auditor-9',
      decidedAt: '2026-12-11T00:00:00.000Z',
    });
    expect(h.enqueue).toHaveBeenCalledWith('VCH-1', 'confirm');
  });

  test('rejectProposal marks proposal rejected without touching file or queue', async () => {
    const h = makeDeps({
      requests: { 'VCH-1': makeMeta('VCH-1') },
      files: { 'VCH-1': [makeFile('VCH-1', 'att-1')] },
      proposals: { 'VCH-1': [makeProposal()] },
    });
    const handlers = createAuditorHandlers(h.deps);
    const res = await handlers.rejectProposal({
      context: { accountId: 'auditor-9', extension: { issue: { key: 'VCH-1' } } },
      payload: { proposalId: 'prop-1' },
    });
    expect(res).toEqual({ ok: true });
    expect(h.proposalsMap.get('VCH-1')?.[0]).toMatchObject({
      id: 'prop-1',
      state: 'rejected',
      decidedBy: 'auditor-9',
      decidedAt: '2026-12-11T00:00:00.000Z',
    });
    expect(h.saveFile).not.toHaveBeenCalled();
    expect(h.enqueue).not.toHaveBeenCalled();

    const again = await handlers.rejectProposal({
      context: { accountId: 'auditor-9', extension: { issue: { key: 'VCH-1' } } },
      payload: { proposalId: 'prop-1' },
    });
    expect(again).toEqual({ error: 'Already decided.' });
  });

  test('getAuditorView includes formatted proposals for the panel', async () => {
    const h = makeDeps({
      requests: { 'VCH-1': makeMeta('VCH-1') },
      files: { 'VCH-1': [makeFile('VCH-1', 'att-1')] },
      runs: { 'VCH-1': makeRun('VCH-1', 'pass') },
      proposals: { 'VCH-1': [makeProposal()] },
    });
    const handlers = createAuditorHandlers(h.deps);
    const view = await handlers.getAuditorView({
      context: { accountId: 'auditor-1', extension: { issue: { key: 'VCH-1' } } },
    });
    expect('error' in view).toBe(false);
    if (!('error' in view)) {
      expect(view.proposals).toHaveLength(1);
      expect(view.proposals[0]).toMatchObject({
        id: 'prop-1',
        fileName: 'att-1.pdf',
        state: 'proposed',
        askedBy: 'user-rovo',
      });
      expect(view.proposals[0].fields).toEqual([
        { key: 'docNumber', label: 'Document number', value: 'INV-1001' },
        { key: 'date', label: 'Date', value: '5 Jan 2026' },
        { key: 'amount', label: 'Amount', value: '100.00' },
        { key: 'line', label: 'Sample line', value: 'S-01' },
      ]);
      const normalized = normalizeAuditorView(view);
      expect(normalized.proposals).toEqual(view.proposals);
    }
  });
});
