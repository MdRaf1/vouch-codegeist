import { describe, expect, test, vi } from 'vitest';
import type { CheckRun, FileRecord, RequestMeta, Settings } from '../../src/domain/types';
import {
  canAudit,
  createAuditorHandlers,
  type AuditorDeps,
} from '../../src/resolvers/auditor';
import { AUDITOR_EVIDENCE_COLUMNS, formatLocalTime, normalizeAuditorView, toAuditorView } from '../../src/frontend/auditorViewModel';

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
  const getLatestRun = vi.fn(async (issueKey: string) => runs.get(issueKey) ?? null);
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
    getLatestRun,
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
    listFiles,
    getLatestRun,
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
});
