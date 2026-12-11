import { describe, expect, test, vi } from 'vitest';
import type { CheckRun, FileRecord, RequestMeta } from '../../src/domain/types';
import { createPortalHandlers, type PortalDeps } from '../../src/resolvers/index';

function makeMeta(issueKey: string, status: RequestMeta['status'] = 'requested'): RequestMeta {
  return {
    issueKey,
    ref: 'PBC-01',
    area: 'Revenue',
    kind: 'sample',
    title: 'Sales sample',
    sampleLines: [
      { id: 'S-01', docNumber: 'INV-1001', date: '2026-01-05', amountMinor: 10000 },
    ],
    status,
  };
}

function makeFile(issueKey: string, attachmentId: string): FileRecord {
  return {
    attachmentId,
    issueKey,
    displayName: `${attachmentId}.pdf`,
    sha256: `hash-${attachmentId}`,
    mime: 'application/pdf',
    size: 1000,
    state: 'active',
    uploadedAt: '2026-12-10T01:00:00.000Z',
  };
}

function makeDeps(initial: {
  requests?: Record<string, RequestMeta>;
  files?: Record<string, FileRecord[]>;
  runs?: Record<string, CheckRun | null>;
} = {}) {
  const requests = new Map<string, RequestMeta>(Object.entries(initial.requests ?? {}));
  const files = new Map<string, FileRecord[]>(
    Object.entries(initial.files ?? {}).map(([k, v]) => [k, [...v]])
  );
  const runs = new Map<string, CheckRun | null>(Object.entries(initial.runs ?? {}));

  const saveRequest = vi.fn(async (meta: RequestMeta) => {
    requests.set(meta.issueKey, meta);
  });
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
  const enqueue = vi.fn(async () => ({ issueKey: '', seq: 1, trigger: 'submit' as const }));

  const deps: PortalDeps = {
    getRequest: async (issueKey) => requests.get(issueKey) ?? null,
    saveRequest,
    listFiles: async (issueKey) => files.get(issueKey) ?? [],
    saveFile,
    getLatestRun: async (issueKey) => runs.get(issueKey) ?? null,
    enqueue,
  };

  return { deps, requests, files, saveRequest, saveFile, enqueue };
}

describe('portal resolvers', () => {
  test('withdrawFile returns error and never touches another request when attachmentId is not on contextKey', async () => {
    const otherFile = makeFile('VCH-OTHER', 'att-other');
    const { deps, files, saveFile, enqueue } = makeDeps({
      requests: {
        'VCH-1': makeMeta('VCH-1'),
        'VCH-OTHER': makeMeta('VCH-OTHER'),
      },
      files: {
        'VCH-1': [makeFile('VCH-1', 'att-1')],
        'VCH-OTHER': [otherFile],
      },
    });
    const handlers = createPortalHandlers(deps);

    const result = await handlers.withdrawFile({
      context: { extension: { request: { key: 'VCH-1' } } },
      payload: { attachmentId: 'att-other', issueKey: 'VCH-OTHER' },
    });

    expect(result).toEqual({ error: 'File not found on this request' });
    expect(saveFile).not.toHaveBeenCalled();
    expect(enqueue).not.toHaveBeenCalled();
    expect(files.get('VCH-OTHER')?.[0].state).toBe('active');
  });

  test('withdrawFile marks file withdrawn and enqueues withdraw for contextKey', async () => {
    const { deps, files, saveFile, enqueue } = makeDeps({
      requests: { 'VCH-1': makeMeta('VCH-1') },
      files: { 'VCH-1': [makeFile('VCH-1', 'att-1')] },
    });
    const handlers = createPortalHandlers(deps);

    const result = await handlers.withdrawFile({
      context: { extension: { request: { key: 'VCH-1' } } },
      payload: { attachmentId: 'att-1' },
    });

    expect('error' in result).toBe(false);
    expect(saveFile).toHaveBeenCalledTimes(1);
    expect(files.get('VCH-1')?.[0].state).toBe('withdrawn');
    expect(enqueue).toHaveBeenCalledWith('VCH-1', 'withdraw');
  });

  test('submitForReview ignores issueKey in payload and uses context key', async () => {
    const { deps, requests, saveRequest, enqueue } = makeDeps({
      requests: {
        'VCH-CTX': makeMeta('VCH-CTX', 'needs_changes'),
        'VCH-EVIL': makeMeta('VCH-EVIL', 'requested'),
      },
    });
    const handlers = createPortalHandlers(deps);

    const result = await handlers.submitForReview({
      context: { extension: { request: { key: 'VCH-CTX' } } },
      payload: { issueKey: 'VCH-EVIL' },
    });

    expect('error' in result).toBe(false);
    expect(saveRequest).toHaveBeenCalledWith(
      expect.objectContaining({ issueKey: 'VCH-CTX', status: 'submitted' })
    );
    expect(requests.get('VCH-CTX')?.status).toBe('submitted');
    expect(requests.get('VCH-EVIL')?.status).toBe('requested');
    expect(enqueue).toHaveBeenCalledWith('VCH-CTX', 'submit');
  });

  test('submitForReview sets status submitted and enqueues submit', async () => {
    const { deps, requests, enqueue } = makeDeps({
      requests: { 'VCH-2': makeMeta('VCH-2', 'requested') },
    });
    const handlers = createPortalHandlers(deps);

    const result = await handlers.submitForReview({
      context: { extension: { request: { key: 'VCH-2' } } },
    });

    expect(requests.get('VCH-2')?.status).toBe('submitted');
    expect(enqueue).toHaveBeenCalledWith('VCH-2', 'submit');
    expect('status' in result && result.status).toBe('submitted');
  });

  test('getPortalView reads issue key only from context, ignoring payload.issueKey', async () => {
    const { deps } = makeDeps({
      requests: {
        'VCH-2': makeMeta('VCH-2', 'ready_review'),
        'VCH-OTHER': makeMeta('VCH-OTHER', 'accepted'),
      },
    });
    const handlers = createPortalHandlers(deps);

    const view = await handlers.getPortalView({
      context: { extension: { request: { key: 'VCH-2' } } },
      payload: { issueKey: 'VCH-OTHER' },
    });

    expect(view.status).toBe('ready_review');
    expect(view.statusLabel).toBe('Ready for review');
  });
  test('submitForReview rejects already accepted requests without mutating status or enqueuing', async () => {
    const { deps, requests, saveRequest, enqueue } = makeDeps({
      requests: { 'VCH-3': makeMeta('VCH-3', 'accepted') },
    });
    const handlers = createPortalHandlers(deps);

    const result = await handlers.submitForReview({
      context: { extension: { request: { key: 'VCH-3' } } },
    });

    expect(result).toEqual({ error: 'This request has already been accepted' });
    expect(requests.get('VCH-3')?.status).toBe('accepted');
    expect(saveRequest).not.toHaveBeenCalled();
    expect(enqueue).not.toHaveBeenCalled();
  });

  test('withdrawFile rejects already accepted requests without mutating file state or enqueuing', async () => {
    const { deps, files, saveFile, saveRequest, enqueue } = makeDeps({
      requests: { 'VCH-3': makeMeta('VCH-3', 'accepted') },
      files: { 'VCH-3': [makeFile('VCH-3', 'att-1')] },
    });
    const handlers = createPortalHandlers(deps);

    const result = await handlers.withdrawFile({
      context: { extension: { request: { key: 'VCH-3' } } },
      payload: { attachmentId: 'att-1' },
    });

    expect(result).toEqual({
      error: 'This request has already been accepted and cannot be changed.',
    });
    expect(files.get('VCH-3')?.[0].state).toBe('active');
    expect(saveFile).not.toHaveBeenCalled();
    expect(saveRequest).not.toHaveBeenCalled();
    expect(enqueue).not.toHaveBeenCalled();
  });

  test('submitForReview clears changedAfterSubmit flag', async () => {
    const { deps, requests } = makeDeps({
      requests: {
        'VCH-4': { ...makeMeta('VCH-4', 'requested'), changedAfterSubmit: true },
      },
    });
    const handlers = createPortalHandlers(deps);

    const result = await handlers.submitForReview({
      context: { extension: { request: { key: 'VCH-4' } } },
    });

    expect(requests.get('VCH-4')?.changedAfterSubmit).toBe(false);
    expect('notice' in result && result.notice).toBeNull();
  });

  test("getPortalView returns requiredFiles checklist and sheetCount for schedule requests", async () => {
    const scheduleMeta: RequestMeta = {
      issueKey: "VCH-SCH",
      ref: "AR-01",
      area: "Receivables",
      kind: "schedule",
      title: "AR ageing",
      sampleLines: [],
      status: "requested",
      schedule: { asAt: "2026-12-31", tbAmountMinor: 500000 },
    };
    const xlsx: FileRecord = {
      attachmentId: "att-xlsx",
      issueKey: "VCH-SCH",
      displayName: "ar_ageing.xlsx",
      sha256: "sha-xlsx",
      mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      size: 2048,
      state: "active",
      uploadedAt: "2026-12-10T01:00:00.000Z",
      parse: {
        pageCount: 1,
        scannedPages: [],
        docs: [],
        sheets: [
          {
            name: "Ageing",
            headerRow: 2,
            dataRows: 5,
            amountCol: 2,
            sumMinor: 500000,
            labelledTotalMinor: 500000,
            blankAmountRows: [],
            metaDates: [],
            reportName: null,
          },
        ],
        parsedAt: "2026-12-10T01:00:05.000Z",
      },
    };
    const { deps } = makeDeps({
      requests: { "VCH-SCH": scheduleMeta },
      files: { "VCH-SCH": [xlsx] },
    });
    const handlers = createPortalHandlers(deps);
    const view = await handlers.getPortalView({
      context: { extension: { request: { key: "VCH-SCH" } } },
    });
    expect(view.kind).toBe("schedule");
    expect(view.files[0]).toMatchObject({ name: "ar_ageing.xlsx", isSpreadsheet: true, sheetCount: 1 });
    expect(view.requiredFiles.map((r) => [r.label, r.statusLabel])).toEqual([
      ["Schedule (XLSX or CSV)", "Received"],
      ["System report", "Missing"],
    ]);
  });
});