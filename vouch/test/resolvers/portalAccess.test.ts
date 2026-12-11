import { describe, expect, test, vi } from 'vitest';
import type { CheckRun, FileRecord, RequestMeta } from '../../src/domain/types';
import { createPortalHandlers, type PortalDeps } from '../../src/resolvers/index';

function makeMeta(issueKey: string, overrides: Partial<RequestMeta> = {}): RequestMeta {
  return {
    issueKey,
    ref: issueKey === 'VCH-1' ? 'PBC-001' : 'PBC-002',
    area: 'Revenue',
    kind: 'sample',
    title: issueKey === 'VCH-1' ? 'Customer A request' : 'Customer B confidential request',
    sampleLines: [
      { id: 'S-01', docNumber: 'INV-1001', date: '2026-11-15', amountMinor: 125000 },
    ],
    status: 'requested',
    ...overrides,
  };
}

function makeFile(issueKey: string, attachmentId: string, displayName: string): FileRecord {
  return {
    attachmentId,
    issueKey,
    displayName,
    sha256: `sha-${attachmentId}`,
    mime: 'application/pdf',
    size: 1024,
    state: 'active',
    uploadedAt: '2026-12-10T01:00:00.000Z',
  };
}

function makeRun(issueKey: string): CheckRun {
  return {
    id: `run-${issueKey}`,
    issueKey,
    seq: 1,
    trigger: 'submit',
    at: '2026-12-10T02:00:00.000Z',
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
            message: `${issueKey} private reason message`,
            audience: 'both',
          },
        ],
      },
    ],
    warnings: [],
    overall: 'fail',
  };
}

function makeFixture() {
  const requests = new Map<string, RequestMeta>([
    ['VCH-1', makeMeta('VCH-1', { status: 'requested' })],
    ['VCH-2', makeMeta('VCH-2', { status: 'needs_changes' })],
  ]);
  const files = new Map<string, FileRecord[]>([
    ['VCH-1', [makeFile('VCH-1', 'att-a', 'customer-a.pdf')]],
    ['VCH-2', [makeFile('VCH-2', 'att-b', 'customer-b-secret.pdf')]],
  ]);
  const runs = new Map<string, CheckRun | null>([
    ['VCH-1', makeRun('VCH-1')],
    ['VCH-2', makeRun('VCH-2')],
  ]);

  const getRequest = vi.fn(async (issueKey: string) => requests.get(issueKey) ?? null);
  const saveRequest = vi.fn(async (meta: RequestMeta) => {
    requests.set(meta.issueKey, meta);
  });
  const listFiles = vi.fn(async (issueKey: string) => files.get(issueKey) ?? []);
  const saveFile = vi.fn(async (file: FileRecord) => {
    const list = files.get(file.issueKey) ?? [];
    const idx = list.findIndex((f) => f.attachmentId === file.attachmentId);
    if (idx >= 0) {
      list[idx] = file;
    } else {
      list.push(file);
    }
    files.set(file.issueKey, list);
  });
  const getLatestRun = vi.fn(async (issueKey: string) => runs.get(issueKey) ?? null);
  const enqueue = vi.fn(async () => ({ issueKey: '', seq: 1, trigger: 'submit' as const }));

  const deps: PortalDeps = {
    getRequest,
    saveRequest,
    listFiles,
    saveFile,
    getLatestRun,
    enqueue,
  };

  return {
    handlers: createPortalHandlers(deps),
    requests,
    files,
    spies: { getRequest, saveRequest, listFiles, saveFile, getLatestRun, enqueue },
  };
}

describe('portal resolver access isolation', () => {
  test('getPortalView ignores payload.issueKey and never reads Customer B request', async () => {
    const { handlers, spies } = makeFixture();

    const view = await handlers.getPortalView({
      context: { extension: { request: { key: 'VCH-1' } } },
      payload: { issueKey: 'VCH-2', attachmentId: 'att-b' },
    });

    expect(view.status).toBe('requested');
    expect(view.files.map((f) => f.name)).toEqual(['customer-a.pdf']);
    expect(JSON.stringify(view)).not.toContain('VCH-2');
    expect(JSON.stringify(view)).not.toContain('customer-b-secret.pdf');

    expect(spies.getRequest).toHaveBeenCalledWith('VCH-1');
    expect(spies.getRequest).not.toHaveBeenCalledWith('VCH-2');
    expect(spies.listFiles).not.toHaveBeenCalledWith('VCH-2');
    expect(spies.getLatestRun).not.toHaveBeenCalledWith('VCH-2');
  });

  test('submitForReview ignores payload.issueKey and never mutates or enqueues Customer B request', async () => {
    const { handlers, requests, spies } = makeFixture();

    const result = await handlers.submitForReview({
      context: { extension: { request: { key: 'VCH-1' } } },
      payload: { issueKey: 'VCH-2', attachmentId: 'att-b' },
    });

    expect('error' in result).toBe(false);
    expect(requests.get('VCH-1')?.status).toBe('submitted');
    expect(requests.get('VCH-2')?.status).toBe('needs_changes');

    expect(spies.saveRequest).toHaveBeenCalledTimes(1);
    expect(spies.saveRequest).toHaveBeenCalledWith(expect.objectContaining({ issueKey: 'VCH-1' }));
    expect(spies.enqueue).toHaveBeenCalledTimes(1);
    expect(spies.enqueue).toHaveBeenCalledWith('VCH-1', 'submit');
    expect(spies.getRequest).not.toHaveBeenCalledWith('VCH-2');
  });

  test('withdrawFile ignores payload.issueKey and rejects withdrawing Customer B attachment', async () => {
    const { handlers, files, spies } = makeFixture();

    const result = await handlers.withdrawFile({
      context: { extension: { request: { key: 'VCH-1' } } },
      payload: { issueKey: 'VCH-2', attachmentId: 'att-b' },
    });

    expect(result).toEqual({ error: 'File not found on this request' });
    expect(files.get('VCH-2')?.[0].state).toBe('active');
    expect(spies.saveFile).not.toHaveBeenCalled();
    expect(spies.enqueue).not.toHaveBeenCalled();
    expect(spies.getRequest).not.toHaveBeenCalledWith('VCH-2');
    expect(spies.listFiles).not.toHaveBeenCalledWith('VCH-2');
  });

  test('all portal resolvers refuse to read or mutate Customer B when context key is missing', async () => {
    const { handlers, requests, files, spies } = makeFixture();
    const evilPayload = { issueKey: 'VCH-2', attachmentId: 'att-b' };

    const view = await handlers.getPortalView({ context: {}, payload: evilPayload });
    const submit = await handlers.submitForReview({ context: {}, payload: evilPayload });
    const withdraw = await handlers.withdrawFile({ context: {}, payload: evilPayload });

    expect(view.files).toEqual([]);
    expect(submit).toEqual({ error: 'Missing request context' });
    expect(withdraw).toEqual({ error: 'Missing request context' });

    expect(requests.get('VCH-2')?.status).toBe('needs_changes');
    expect(files.get('VCH-2')?.[0].state).toBe('active');
    expect(spies.getRequest).not.toHaveBeenCalled();
    expect(spies.saveRequest).not.toHaveBeenCalled();
    expect(spies.listFiles).not.toHaveBeenCalled();
    expect(spies.saveFile).not.toHaveBeenCalled();
    expect(spies.enqueue).not.toHaveBeenCalled();
  });
});
