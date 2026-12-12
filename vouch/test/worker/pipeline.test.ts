import * as XLSX from 'xlsx';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test, vi } from 'vitest';
import type { RequestMeta, Settings, Trigger } from '../../src/domain/types';
import type { JiraAttachment } from '../../src/lib/jsm';
import { createRepo, type KvsLike } from '../../src/store/repo';
import { handleJiraEvent } from '../../src/worker/onEvent';
import { toPortalView } from '../../src/frontend/viewModel';
import { fingerprint, formatSubmitComment, processJob, type PipelineDeps } from '../../src/worker/pipeline';

const __dirname = dirname(fileURLToPath(import.meta.url));

function readGenFixture(name: string): Uint8Array {
  return new Uint8Array(readFileSync(resolve(__dirname, '..', 'fixtures', 'gen', name)));
}

const p01Bytes = readGenFixture('P-01.pdf'); // BILL-2026-101, 2026-03-19, 575000
const p02Bytes = readGenFixture('P-02.pdf'); // BILL-2026-102, 2026-05-12, 1380000
const scanBytes = readGenFixture('scan-watermark.pdf');
const p03Bytes = readGenFixture('P-03.pdf');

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

function makeSettings(overrides: Partial<Settings> = {}): Settings {
  return {
    projectKey: 'VCH',
    serviceDeskId: '1',
    requestTypeId: '10',
    entityName: 'Acme Corp',
    periodStart: '2026-01-01',
    periodEnd: '2026-12-31',
    currency: 'USD',
    amountToleranceMinor: 0,
    dateOrder: 'DMY',
    statusMap: {
      needs_changes: 'Waiting for customer',
      ready_manual: 'In Review',
      ready_review: 'In Review',
      accepted: 'Done',
    },
    ...overrides,
  };
}

function makeRequestMeta(overrides: Partial<RequestMeta> = {}): RequestMeta {
  return {
    issueKey: 'VCH-1',
    ref: 'AP-01',
    area: 'Purchases',
    kind: 'sample',
    title: 'Purchases sample',
    sampleLines: [
      { id: 'P-01', docNumber: 'BILL-2026-101', date: '2026-03-19', amountMinor: 575000 },
      { id: 'P-02', docNumber: 'BILL-2026-102', date: '2026-05-12', amountMinor: 1380000 },
    ],
    status: 'requested',
    ...overrides,
  };
}

interface Harness {
  mem: ReturnType<typeof makeMemoryKvs>;
  repo: ReturnType<typeof createRepo>;
  attachments: JiraAttachment[];
  bytesById: Map<string, Uint8Array>;
  downloads: string[];
  comments: { issueKey: string; text: string }[];
  statusCalls: { issueKey: string; statusName: string }[];
  setStatusResult: 'done' | 'already' | 'no-match';
  deps: PipelineDeps;
}

async function createHarness(opts: {
  meta?: RequestMeta | null;
  settings?: Settings;
  attachments?: JiraAttachment[];
  bytesById?: Record<string, Uint8Array>;
  setStatusResult?: 'done' | 'already' | 'no-match';
} = {}): Promise<Harness> {
  const mem = makeMemoryKvs();
  const repo = createRepo(mem);
  await repo.saveSettings(opts.settings ?? makeSettings());
  if (opts.meta !== null) {
    await repo.saveRequest(opts.meta ?? makeRequestMeta());
  }

  const attachments: JiraAttachment[] = opts.attachments ?? [];
  const bytesById = new Map<string, Uint8Array>(Object.entries(opts.bytesById ?? {}));
  const downloads: string[] = [];
  const comments: { issueKey: string; text: string }[] = [];
  const statusCalls: { issueKey: string; statusName: string }[] = [];

  const harness: Harness = {
    mem,
    repo,
    attachments,
    bytesById,
    downloads,
    comments,
    statusCalls,
    setStatusResult: opts.setStatusResult ?? 'done',
    deps: {
      repo,
      listAttachments: async () => [...harness.attachments],
      downloadAttachment: async (id: string) => {
        downloads.push(id);
        const bytes = bytesById.get(id);
        if (!bytes) {
          throw new Error(`Unexpected download for attachment ${id}`);
        }
        return bytes;
      },
      setStatus: async (issueKey: string, statusName: string) => {
        statusCalls.push({ issueKey, statusName });
        return harness.setStatusResult;
      },
      postCustomerComment: async (issueKey: string, text: string) => {
        comments.push({ issueKey, text });
        return { ok: true, status: 201 };
      },
    },
  };

  return harness;
}

describe('worker pipeline v2', () => {
  test('1. upload job with 2 new PDFs parses both, saves 1 run, posts 0 comments, leaves status unchanged', async () => {
    const h = await createHarness({
      attachments: [
        { id: 'att-1', filename: 'P-01.pdf', mimeType: 'application/pdf', size: p01Bytes.length },
        { id: 'att-2', filename: 'P-02 (12345678-1234-1234-1234-123456789abc).pdf', mimeType: 'application/pdf', size: p02Bytes.length },
      ],
      bytesById: { 'att-1': p01Bytes, 'att-2': p02Bytes },
    });

    const outcome = await processJob({ issueKey: 'VCH-1', seq: 100, trigger: 'upload' }, h.deps);

    expect(outcome).toBe('saved');
    expect(h.downloads).toEqual(['att-1', 'att-2']);
    const files = await h.repo.listFiles('VCH-1');
    expect(files).toHaveLength(2);
    expect(files[0].displayName).toBe('P-01.pdf');
    expect(files[1].displayName).toBe('P-02.pdf'); // Jira duplicate suffix stripped
    expect(files[0].parse?.pageCount).toBe(1);
    expect(files[1].parse?.pageCount).toBe(1);
    expect(files[0].parse?.docs).toHaveLength(1);

    const run = await h.repo.getLatestRun('VCH-1');
    expect(run?.id).toBe('VCH-1:100');
    expect(run?.overall).toBe('pass');
    expect(h.comments).toHaveLength(0);
    expect(h.statusCalls).toHaveLength(0);
    expect((await h.repo.getRequest('VCH-1'))?.status).toBe('requested');
  });

  test('2. same job again hits parse cache with 0 downloads and saves new run', async () => {
    const h = await createHarness({
      attachments: [
        { id: 'att-1', filename: 'P-01.pdf', mimeType: 'application/pdf', size: p01Bytes.length },
        { id: 'att-2', filename: 'P-02.pdf', mimeType: 'application/pdf', size: p02Bytes.length },
      ],
      bytesById: { 'att-1': p01Bytes, 'att-2': p02Bytes },
    });

    await processJob({ issueKey: 'VCH-1', seq: 100, trigger: 'upload' }, h.deps);
    h.downloads.length = 0;

    const outcome = await processJob({ issueKey: 'VCH-1', seq: 200, trigger: 'recheck' }, h.deps);
    expect(outcome).toBe('saved');
    expect(h.downloads).toHaveLength(0);
    expect((await h.repo.getLatestRun('VCH-1'))?.seq).toBe(200);
  });

  test('3. withdraw then re-upload same bytes reuses parse cache by sha256', async () => {
    const h = await createHarness({
      attachments: [
        { id: 'att-1', filename: 'P-01.pdf', mimeType: 'application/pdf', size: p01Bytes.length },
      ],
      bytesById: { 'att-1': p01Bytes, 'att-2': p01Bytes },
    });

    await processJob({ issueKey: 'VCH-1', seq: 100, trigger: 'upload' }, h.deps);

    // Withdraw att-1
    const [att1] = await h.repo.listFiles('VCH-1');
    await h.repo.saveFile({ ...att1, state: 'withdrawn' });

    // Re-upload same bytes as att-2
    h.attachments.push({
      id: 'att-2',
      filename: 'P-01.pdf',
      mimeType: 'application/pdf',
      size: p01Bytes.length,
    });
    const parseSpy = vi.fn();
    const depsWithSpy: PipelineDeps = { ...h.deps, extractPdfPages: parseSpy };

    const outcome = await processJob({ issueKey: 'VCH-1', seq: 200, trigger: 'upload' }, depsWithSpy);
    expect(outcome).toBe('saved');
    expect(parseSpy).not.toHaveBeenCalled(); // sha256 cache hit avoided re-parsing

    const files = await h.repo.listFiles('VCH-1');
    const att2 = files.find((f) => f.attachmentId === 'att-2');
    expect(att2?.sha256).toBe(att1.sha256);
    expect(att2?.parse?.docs).toEqual(att1.parse?.docs);
  });

  test('4. submit job with unparsed attachment parses first, updates status, and posts 1 comment', async () => {
    const h = await createHarness({
      attachments: [
        { id: 'att-1', filename: 'P-01.pdf', mimeType: 'application/pdf', size: p01Bytes.length },
        { id: 'att-2', filename: 'P-02.pdf', mimeType: 'application/pdf', size: p02Bytes.length },
      ],
      bytesById: { 'att-1': p01Bytes, 'att-2': p02Bytes },
    });

    const outcome = await processJob({ issueKey: 'VCH-1', seq: 100, trigger: 'submit' }, h.deps);

    expect(outcome).toBe('saved');
    expect(h.downloads).toEqual(['att-1', 'att-2']);
    expect((await h.repo.getRequest('VCH-1'))?.status).toBe('ready_review');
    expect(h.statusCalls).toEqual([{ issueKey: 'VCH-1', statusName: 'In Review' }]);
    expect(h.comments).toEqual([
      {
        issueKey: 'VCH-1',
        text: 'Submitted. All checks passed. The auditor will review your files.',
      },
    ]);
  });

  test('4b. submit with missing line posts fail comment with numbered fixes and sets needs_changes', async () => {
    const h = await createHarness({
      attachments: [
        { id: 'att-1', filename: 'P-01.pdf', mimeType: 'application/pdf', size: p01Bytes.length },
      ],
      bytesById: { 'att-1': p01Bytes },
    });

    const outcome = await processJob({ issueKey: 'VCH-1', seq: 100, trigger: 'submit' }, h.deps);

    expect(outcome).toBe('saved');
    expect((await h.repo.getRequest('VCH-1'))?.status).toBe('needs_changes');
    expect(h.statusCalls).toEqual([{ issueKey: 'VCH-1', statusName: 'Waiting for customer' }]);
    expect(h.comments).toHaveLength(1);
    expect(h.comments[0].text).toContain('We checked your files and found 1 thing to fix:\n1. ');
    expect(h.comments[0].text).toContain('P-02');
  });

  test('4c. submit with scanned PDF sets ready_manual and posts manual check comment', async () => {
    const h = await createHarness({
      attachments: [
        { id: 'att-1', filename: 'P-01.pdf', mimeType: 'application/pdf', size: p01Bytes.length },
        { id: 'att-2', filename: 'scan.pdf', mimeType: 'application/pdf', size: scanBytes.length },
      ],
      bytesById: { 'att-1': p01Bytes, 'att-2': scanBytes },
    });

    const outcome = await processJob({ issueKey: 'VCH-1', seq: 100, trigger: 'submit' }, h.deps);

    expect(outcome).toBe('saved');
    expect((await h.repo.getRequest('VCH-1'))?.status).toBe('ready_manual');
    expect(h.comments).toEqual([
      {
        issueKey: 'VCH-1',
        text: 'Submitted. Some items need a manual check by the auditor.',
      },
    ]);
  });

  test('5. submit twice with the same files posts only 1 comment total', async () => {
    const h = await createHarness({
      attachments: [
        { id: 'att-1', filename: 'P-01.pdf', mimeType: 'application/pdf', size: p01Bytes.length },
        { id: 'att-2', filename: 'P-02.pdf', mimeType: 'application/pdf', size: p02Bytes.length },
      ],
      bytesById: { 'att-1': p01Bytes, 'att-2': p02Bytes },
    });

    await processJob({ issueKey: 'VCH-1', seq: 100, trigger: 'submit' }, h.deps);
    await processJob({ issueKey: 'VCH-1', seq: 200, trigger: 'submit' }, h.deps);

    expect(h.comments).toHaveLength(1);
    const run = await h.repo.getLatestRun('VCH-1');
    expect(run).not.toBeNull();
    expect((await h.repo.getRequest('VCH-1'))?.lastPostedFingerprint).toBe(fingerprint(run!));
  });

  test('6. stale job (seq lower than latest) returns stale with 0 comments and no status change', async () => {
    const h = await createHarness({
      attachments: [
        { id: 'att-1', filename: 'P-01.pdf', mimeType: 'application/pdf', size: p01Bytes.length },
        { id: 'att-2', filename: 'P-02.pdf', mimeType: 'application/pdf', size: p02Bytes.length },
      ],
      bytesById: { 'att-1': p01Bytes, 'att-2': p02Bytes },
    });

    await processJob({ issueKey: 'VCH-1', seq: 200, trigger: 'upload' }, h.deps);
    const outcome = await processJob({ issueKey: 'VCH-1', seq: 150, trigger: 'submit' }, h.deps);

    expect(outcome).toBe('stale');
    expect(h.comments).toHaveLength(0);
    expect(h.statusCalls).toHaveLength(0);
    expect((await h.repo.getRequest('VCH-1'))?.status).toBe('requested');
    expect((await h.repo.getLatestRun('VCH-1'))?.seq).toBe(200);
  });

  test('7a. status accepted + new upload with passing checks reopens to ready_review, moves snapshot to history, and posts no comment', async () => {
    const h = await createHarness({
      meta: makeRequestMeta({
        status: 'requested',
        sampleLines: [
          { id: 'P-01', docNumber: 'BILL-2026-101', date: '2026-03-19', amountMinor: 575000 },
          { id: 'P-02', docNumber: 'BILL-2026-102', date: '2026-05-12', amountMinor: 1380000 },
        ],
      }),
      attachments: [
        { id: 'att-1', filename: 'P-01.pdf', mimeType: 'application/pdf', size: p01Bytes.length },
      ],
      bytesById: { 'att-1': p01Bytes, 'att-2': p02Bytes },
    });

    // Initial upload so att-1 is parsed and stored with real sha256
    await processJob({ issueKey: 'VCH-1', seq: 50, trigger: 'upload' }, h.deps);
    const att1 = (await h.repo.listFiles('VCH-1')).find((f) => f.attachmentId === 'att-1')!;
    const snapshot = {
      runId: 'VCH-1:50',
      seq: 50,
      acceptedBy: 'auditor-1',
      acceptedAt: '2026-12-01T00:00:00.000Z',
      fileHashes: { 'att-1': att1.sha256 },
    };
    const meta = (await h.repo.getRequest('VCH-1'))!;
    await h.repo.saveRequest({ ...meta, status: 'accepted', snapshot });

    // Client uploads P-02.pdf after acceptance -> all checks now pass
    h.attachments.push({
      id: 'att-2',
      filename: 'P-02.pdf',
      mimeType: 'application/pdf',
      size: p02Bytes.length,
    });

    h.deps.now = () => '2026-12-10T12:00:00.000Z';
    const outcome = await processJob({ issueKey: 'VCH-1', seq: 100, trigger: 'upload' }, h.deps);

    expect(outcome).toBe('saved');
    const updated = await h.repo.getRequest('VCH-1');
    expect(updated?.status).toBe('ready_review');
    expect(updated?.snapshot).toBeUndefined();
    expect(updated?.snapshotHistory).toEqual([snapshot]);
    expect(updated?.reopened).toEqual({
      at: '2026-12-10T12:00:00.000Z',
      reason: 'new_file',
      files: ['P-02.pdf'],
    });
    const latestRun = await h.repo.getLatestRun('VCH-1');
    expect(latestRun?.trigger).toBe('reopen');
    expect(latestRun?.overall).toBe('pass');
    expect(h.statusCalls).toEqual([{ issueKey: 'VCH-1', statusName: 'In Review' }]);
    expect(h.comments).toEqual([]);
  });

  test('7b. status accepted + new upload with failing checks reopens to ready_manual without bouncing or commenting', async () => {
    const h = await createHarness({
      meta: makeRequestMeta({ status: 'requested' }),
      attachments: [
        { id: 'att-1', filename: 'P-01.pdf', mimeType: 'application/pdf', size: p01Bytes.length },
      ],
      bytesById: { 'att-1': p01Bytes, 'att-p03': p03Bytes },
    });

    await processJob({ issueKey: 'VCH-1', seq: 50, trigger: 'upload' }, h.deps);
    const att1 = (await h.repo.listFiles('VCH-1')).find((f) => f.attachmentId === 'att-1')!;
    const snapshot = {
      runId: 'VCH-1:50',
      seq: 50,
      acceptedBy: 'auditor-1',
      acceptedAt: '2026-12-01T00:00:00.000Z',
      fileHashes: { 'att-1': att1.sha256 },
    };
    const meta = (await h.repo.getRequest('VCH-1'))!;
    await h.repo.saveRequest({ ...meta, status: 'accepted', snapshot });

    h.deps.now = () => '2026-12-10T12:00:00.000Z';
    // Upload P-03.pdf (readable unmatched doc, leaving P-02 missing -> overall fail)
    h.attachments.push({
      id: 'att-p03',
      filename: 'P-03.pdf',
      mimeType: 'application/pdf',
      size: p03Bytes.length,
    });

    const outcome = await processJob({ issueKey: 'VCH-1', seq: 100, trigger: 'upload' }, h.deps);

    expect(outcome).toBe('saved');
    const updated = await h.repo.getRequest('VCH-1');
    expect(updated?.status).toBe('ready_manual');
    expect(updated?.snapshot).toBeUndefined();
    expect(updated?.snapshotHistory).toEqual([snapshot]);
    expect(updated?.reopened).toEqual({
      at: '2026-12-10T12:00:00.000Z',
      reason: 'new_file',
      files: ['P-03.pdf'],
    });
    const latestRun = await h.repo.getLatestRun('VCH-1');
    expect(latestRun?.trigger).toBe('reopen');
    expect(latestRun?.overall).toBe('fail');
    expect(h.statusCalls).toEqual([{ issueKey: 'VCH-1', statusName: 'In Review' }]);
    expect(h.comments).toEqual([]);
  });

  test('7c. deleting a file in the accepted snapshot reopens with reason deleted_file', async () => {
    const h = await createHarness({
      meta: makeRequestMeta({ status: 'requested' }),
      attachments: [
        { id: 'att-1', filename: 'P-01.pdf', mimeType: 'application/pdf', size: p01Bytes.length },
        { id: 'att-2', filename: 'P-02.pdf', mimeType: 'application/pdf', size: p02Bytes.length },
      ],
      bytesById: { 'att-1': p01Bytes, 'att-2': p02Bytes },
    });

    await processJob({ issueKey: 'VCH-1', seq: 50, trigger: 'upload' }, h.deps);
    const files = await h.repo.listFiles('VCH-1');
    const att1 = files.find((f) => f.attachmentId === 'att-1')!;
    const att2 = files.find((f) => f.attachmentId === 'att-2')!;
    const snapshot = {
      runId: 'VCH-1:50',
      seq: 50,
      acceptedBy: 'auditor-1',
      acceptedAt: '2026-12-01T00:00:00.000Z',
      fileHashes: { 'att-1': att1.sha256, 'att-2': att2.sha256 },
    };
    const meta = (await h.repo.getRequest('VCH-1'))!;
    await h.repo.saveRequest({ ...meta, status: 'accepted', snapshot });

    h.deps.now = () => '2026-12-10T12:00:00.000Z';
    // Delete att-2 from Jira attachments
    h.attachments.splice(1, 1);

    const outcome = await processJob({ issueKey: 'VCH-1', seq: 100, trigger: 'upload' }, h.deps);

    expect(outcome).toBe('saved');
    const updated = await h.repo.getRequest('VCH-1');
    expect(updated?.status).toBe('ready_manual');
    expect(updated?.snapshot).toBeUndefined();
    expect(updated?.snapshotHistory).toEqual([snapshot]);
    expect(updated?.reopened).toEqual({
      at: '2026-12-10T12:00:00.000Z',
      reason: 'deleted_file',
      files: ['P-02.pdf'],
    });
    const latestRun = await h.repo.getLatestRun('VCH-1');
    expect(latestRun?.trigger).toBe('reopen');
    expect(h.statusCalls).toEqual([{ issueKey: 'VCH-1', statusName: 'In Review' }]);
    expect(h.comments).toEqual([]);
  });

  test('7d. deleting a file that was not in the accepted snapshot keeps status accepted and preserves snapshot', async () => {
    const h = await createHarness({
      meta: makeRequestMeta({ status: 'requested' }),
      attachments: [
        { id: 'att-1', filename: 'P-01.pdf', mimeType: 'application/pdf', size: p01Bytes.length },
        { id: 'att-2', filename: 'P-02.pdf', mimeType: 'application/pdf', size: p02Bytes.length },
        { id: 'att-extra', filename: 'scan-watermark.pdf', mimeType: 'application/pdf', size: scanBytes.length },
      ],
      bytesById: { 'att-1': p01Bytes, 'att-2': p02Bytes, 'att-extra': scanBytes },
    });

    await processJob({ issueKey: 'VCH-1', seq: 50, trigger: 'upload' }, h.deps);
    const files = await h.repo.listFiles('VCH-1');
    const att1 = files.find((f) => f.attachmentId === 'att-1')!;
    const att2 = files.find((f) => f.attachmentId === 'att-2')!;
    const extra = files.find((f) => f.attachmentId === 'att-extra')!;
    // Mark extra as withdrawn before acceptance so it is not in the accepted snapshot
    await h.repo.saveFile({ ...extra, state: 'withdrawn' });

    const snapshot = {
      runId: 'VCH-1:50',
      seq: 50,
      acceptedBy: 'auditor-1',
      acceptedAt: '2026-12-01T00:00:00.000Z',
      fileHashes: { 'att-1': att1.sha256, 'att-2': att2.sha256 },
    };
    const meta = (await h.repo.getRequest('VCH-1'))!;
    await h.repo.saveRequest({ ...meta, status: 'accepted', snapshot });

    // Delete att-extra from Jira attachments
    h.attachments.splice(2, 1);

    const outcome = await processJob({ issueKey: 'VCH-1', seq: 100, trigger: 'upload' }, h.deps);

    expect(outcome).toBe('saved');
    const updated = await h.repo.getRequest('VCH-1');
    expect(updated?.status).toBe('accepted');
    expect(updated?.snapshot).toEqual(snapshot);
    expect(updated?.snapshotHistory).toBeUndefined();
    expect(updated?.reopened).toBeUndefined();
    expect(h.statusCalls).toEqual([]);
    expect(h.comments).toEqual([]);
  });

  test('8. unreachable statusMap target saves KVS status, logs no-match, and does not throw', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const h = await createHarness({
        setStatusResult: 'no-match',
        attachments: [
          { id: 'att-1', filename: 'P-01.pdf', mimeType: 'application/pdf', size: p01Bytes.length },
          { id: 'att-2', filename: 'P-02.pdf', mimeType: 'application/pdf', size: p02Bytes.length },
        ],
        bytesById: { 'att-1': p01Bytes, 'att-2': p02Bytes },
      });

      const outcome = await processJob({ issueKey: 'VCH-1', seq: 100, trigger: 'submit' }, h.deps);

      expect(outcome).toBe('saved');
      expect((await h.repo.getRequest('VCH-1'))?.status).toBe('ready_review');
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('no-match'));
    } finally {
      warnSpy.mockRestore();
    }
  });

  test('9. non-Vouch issue without RequestMeta returns ignored', async () => {
    const h = await createHarness({
      meta: null,
      attachments: [
        { id: 'att-1', filename: 'P-01.pdf', mimeType: 'application/pdf', size: p01Bytes.length },
      ],
      bytesById: { 'att-1': p01Bytes },
    });

    const outcome = await processJob({ issueKey: 'VCH-999', seq: 100, trigger: 'upload' }, h.deps);

    expect(outcome).toBe('ignored');
    expect(h.downloads).toHaveLength(0);
    expect(h.comments).toHaveLength(0);
  });

  test('10. >10 MB and unsupported non-PDF files record parse errors without downloading, and missing Jira attachments become deleted', async () => {
    const h = await createHarness({
      attachments: [
        { id: 'att-big', filename: 'huge.pdf', mimeType: 'application/pdf', size: 11 * 1024 * 1024 },
        { id: 'att-doc', filename: 'notes.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', size: 4000 },
        { id: 'att-1', filename: 'P-01.pdf', mimeType: 'application/pdf', size: p01Bytes.length },
      ],
      bytesById: { 'att-1': p01Bytes },
    });

    await processJob({ issueKey: 'VCH-1', seq: 100, trigger: 'upload' }, h.deps);

    expect(h.downloads).toEqual(['att-1']);
    const files = await h.repo.listFiles('VCH-1');
    const big = files.find((f) => f.attachmentId === 'att-big');
    const doc = files.find((f) => f.attachmentId === 'att-doc');
    expect(big?.parse?.error).toBe('too large');
    expect(doc?.parse?.error).toBe('unsupported type');

    const run = await h.repo.getLatestRun('VCH-1');
    expect(run?.warnings.some((w) => w.code === 'DUPLICATE_FILE')).toBe(false);
    const completeReasons = run?.results.find((r) => r.check === 'complete')?.reasons ?? [];
    expect(completeReasons.find((r) => r.code === 'NOT_FOUND_YET')?.message).toContain(
      "2 files couldn't be read"
    );

    // Remove att-doc from Jira and re-run
    h.attachments = h.attachments.filter((a) => a.id !== 'att-doc');
    await processJob({ issueKey: 'VCH-1', seq: 200, trigger: 'recheck' }, h.deps);

    const updated = await h.repo.listFiles('VCH-1');
    expect(updated.find((f) => f.attachmentId === 'att-doc')?.state).toBe('deleted');
  });

  test('11. formatSubmitComment uses plural grammar for multiple issues to fix', () => {
    const comment = formatSubmitComment({
      id: 'VCH-1:1',
      issueKey: 'VCH-1',
      seq: 1,
      trigger: 'submit',
      at: '2026-12-10T00:00:00.000Z',
      ruleVersion: '1.0',
      files: [],
      lines: [],
      results: [
        {
          check: 'linked',
          verdict: 'fail',
          reasons: [
            { code: 'AMOUNT_MISMATCH', message: 'Amount mismatch.', audience: 'both' },
          ],
        },
        {
          check: 'complete',
          verdict: 'fail',
          reasons: [
            { code: 'MISSING_LINES', message: '1 of 2 received. Missing: P-02. Upload the invoices for these items.', audience: 'both' },
          ],
        },
      ],
      warnings: [],
      overall: 'fail',
    });
    expect(comment).toContain('We checked your files and found 2 things to fix:\n1. ');
  });

  test('12. ready_manual + withdraw resets meta.status to requested without setStatus and sets portal notice', async () => {
    const h = await createHarness({
      attachments: [
        { id: 'att-1', filename: 'P-01.pdf', mimeType: 'application/pdf', size: p01Bytes.length },
        { id: 'att-2', filename: 'scan.pdf', mimeType: 'application/pdf', size: scanBytes.length },
      ],
      bytesById: { 'att-1': p01Bytes, 'att-2': scanBytes },
    });

    // Submit -> ready_manual
    await processJob({ issueKey: 'VCH-1', seq: 100, trigger: 'submit' }, h.deps);
    expect((await h.repo.getRequest('VCH-1'))?.status).toBe('ready_manual');
    h.statusCalls.length = 0;

    // Withdraw scan.pdf
    const files = await h.repo.listFiles('VCH-1');
    const scanFile = files.find((f) => f.attachmentId === 'att-2')!;
    await h.repo.saveFile({ ...scanFile, state: 'withdrawn' });

    const outcome = await processJob({ issueKey: 'VCH-1', seq: 200, trigger: 'withdraw' }, h.deps);
    expect(outcome).toBe('saved');

    const updatedMeta = await h.repo.getRequest('VCH-1');
    expect(updatedMeta?.status).toBe('requested');
    expect(updatedMeta?.changedAfterSubmit).toBe(true);
    expect(h.statusCalls).toHaveLength(0);

    const latestFiles = await h.repo.listFiles('VCH-1');
    const latestRun = await h.repo.getLatestRun('VCH-1');
    const view = toPortalView(updatedMeta, latestFiles, latestRun);
    expect(view.notice).toBe('You changed files after submitting. Press Submit for review again.');
    expect(view.withdrawnFiles).toHaveLength(1);
    expect(view.withdrawnFiles[0].name).toBe('scan.pdf');

    // Resubmitting clears changedAfterSubmit
    await processJob({ issueKey: 'VCH-1', seq: 300, trigger: 'submit' }, h.deps);
    const afterResubmit = await h.repo.getRequest('VCH-1');
    expect(afterResubmit?.changedAfterSubmit).toBe(false);
  });

  test('13. needs_changes + upload with new file resets to requested; duplicate upload with no file change keeps status', async () => {
    const h = await createHarness({
      attachments: [
        { id: 'att-1', filename: 'P-01.pdf', mimeType: 'application/pdf', size: p01Bytes.length },
      ],
      bytesById: { 'att-1': p01Bytes, 'att-2': p02Bytes },
    });

    await processJob({ issueKey: 'VCH-1', seq: 100, trigger: 'submit' }, h.deps);
    expect((await h.repo.getRequest('VCH-1'))?.status).toBe('needs_changes');
    h.statusCalls.length = 0;

    // Duplicate upload with no active file change keeps needs_changes
    await processJob({ issueKey: 'VCH-1', seq: 150, trigger: 'upload' }, h.deps);
    expect((await h.repo.getRequest('VCH-1'))?.status).toBe('needs_changes');

    // New file upload resets to requested without calling setStatus
    h.attachments.push({
      id: 'att-2',
      filename: 'P-02.pdf',
      mimeType: 'application/pdf',
      size: p02Bytes.length,
    });
    await processJob({ issueKey: 'VCH-1', seq: 200, trigger: 'upload' }, h.deps);
    const meta = await h.repo.getRequest('VCH-1');
    expect(meta?.status).toBe('requested');
    expect(meta?.changedAfterSubmit).toBe(true);
    expect(h.statusCalls).toHaveLength(0);
  });

  test('vouchDocs integration: handles unseen layouts and loads cached pages by sha256 on recheck', async () => {
    const fakeBytes1 = new Uint8Array([1, 2, 3, 4]);
    const fakeBytes2 = new Uint8Array([5, 6, 7, 8]);
    const h = await createHarness({
      meta: makeRequestMeta({
        sampleLines: [
          { id: 'L1', docNumber: 'INV-2026-012', date: '2026-08-28', amountMinor: 5420000 },
          { id: 'L2', docNumber: 'INV-2026-013', date: '2026-08-28', amountMinor: 1932000 },
        ],
      }),
      attachments: [
        { id: 'att-1', filename: 'erp.pdf', mimeType: 'application/pdf', size: fakeBytes1.length },
        { id: 'att-2', filename: 'stacked.pdf', mimeType: 'application/pdf', size: fakeBytes2.length },
      ],
      bytesById: { 'att-1': fakeBytes1, 'att-2': fakeBytes2 },
    });
    await h.repo.saveSettings({ ...(await h.repo.getSettings()), currency: 'BDT' });

    let extractCalls = 0;
    const depsWithSyntheticPdf: PipelineDeps = {
      ...h.deps,
      extractPdfPages: async (bytes) => {
        extractCalls += 1;
        if (bytes[0] === 1) {
          return [[
            'COMMERCIAL TAX INVOICE — Acme Industrial Supplies Ltd., Gulshan Avenue, Dhaka, Bangladesh',
            'Bill To: Beacon Manufacturing Co., Plot 14, Industrial Area, Gazipur, Bangladesh',
            'Invoice No.  Dated',
            'INV-2026-012  28-Aug-26',
            'Description: Industrial Packaging Units delivered under annual supply contract',
            'Total  75 Nos  Tk 54,200.00',
          ].join('\n')];
        }
        return [[
            'TAX INVOICE — Zenith Logistics and Freight Services Ltd., Motijheel Commercial Area, Dhaka',
            'Bill To: Beacon Manufacturing Co., Plot 14, Industrial Area, Gazipur, Bangladesh',
            'INV-2026-013',
            'Date: 28-Aug-26',
            'Description: Monthly customs clearance and inland freight handling charges',
            'Amount due',
            'BDT 19,230.00',
          ].join('\n')];
      },
    };

    const outcome1 = await processJob({ issueKey: 'VCH-1', seq: 100, trigger: 'upload' }, depsWithSyntheticPdf);
    expect(outcome1).toBe('saved');
    expect(extractCalls).toBe(2);

    const run1 = await h.repo.getLatestRun('VCH-1');
    expect(run1?.overall).toBe('fail');
    expect(run1?.lines.find((l) => l.lineId === 'L1')?.status).toBe('matched');
    expect(run1?.lines.find((l) => l.lineId === 'L2')?.status).toBe('mismatch');
    expect(run1?.lines.find((l) => l.lineId === 'L2')?.amountMinor).toBe(1923000);

    // Recheck loads page text from sha256 cache without re-downloading or re-extracting PDF
    const outcome2 = await processJob({ issueKey: 'VCH-1', seq: 200, trigger: 'recheck' }, depsWithSyntheticPdf);
    expect(outcome2).toBe('saved');
    expect(extractCalls).toBe(2);
    expect(h.downloads).toEqual(['att-1', 'att-2']);
    const run2 = await h.repo.getLatestRun('VCH-1');
    expect(run2?.lines.find((l) => l.lineId === 'L1')?.status).toBe('matched');
    expect(run2?.lines.find((l) => l.lineId === 'L2')?.status).toBe('mismatch');
  });

  test("17. failing submit with Linked mismatch + scanned PDF omits NOT_FOUND_YET from client fail comment while keeping it on Complete check", async () => {
    const h = await createHarness({
      meta: makeRequestMeta({
        sampleLines: [
          { id: "P-01", docNumber: "BILL-2026-101", date: "2026-03-19", amountMinor: 999999 },
          { id: "P-02", docNumber: "BILL-2026-102", date: "2026-05-12", amountMinor: 1380000 },
        ],
      }),
      attachments: [
        { id: "att-1", filename: "P-01.pdf", mimeType: "application/pdf", size: p01Bytes.length },
        { id: "att-2", filename: "scan.pdf", mimeType: "application/pdf", size: scanBytes.length },
      ],
      bytesById: { "att-1": p01Bytes, "att-2": scanBytes },
    });

    const outcome = await processJob({ issueKey: "VCH-1", seq: 100, trigger: "submit" }, h.deps);
    expect(outcome).toBe("saved");

    const run = await h.repo.getLatestRun("VCH-1");
    expect(run?.overall).toBe("fail");
    const completeReasons = run?.results.find((r) => r.check === "complete")?.reasons ?? [];
    expect(completeReasons.some((r) => r.code === "NOT_FOUND_YET")).toBe(true);
    expect(completeReasons.some((r) => r.code === "SCANNED_PDF")).toBe(true);

    expect(h.comments).toHaveLength(1);
    const comment = h.comments[0].text;
    expect(comment).toContain("We checked your files and found 2 things to fix:");
    expect(comment).toContain("1. BILL-2026-101 shows 5,750.00, but the ledger records 9,999.99 for P-01.");
    expect(comment).toContain("2. scan.pdf is a scan. Upload the original export or a text-searchable PDF.");
    expect(comment).not.toContain("Not found yet");
  });
  test('18. pipeline parses XLSX, CSV, and TXT attachments, stores text pages and sheet summaries without error', async () => {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([
      ['As at', 46387],
      ['Customer', 'Total'],
      ['Acme Corp', '54,200.00'],
      ['Grand Total', '54,200.00'],
    ]);
    ws['B3'] = { t: 's', v: '54,200.00' };
    ws['B4'] = { t: 's', v: '54,200.00' };
    XLSX.utils.book_append_sheet(wb, ws, 'Ageing');
    const xlsxBytes = new Uint8Array(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));

    const csvText = [
      'Report: AR Ageing Summary',
      'Run date: 05/01/2027',
      'As at: 31/12/2026',
      '',
      'Customer,Total',
      'Acme Corp,54200.00',
      'Total,54200.00',
    ].join('\n');
    const csvBytes = new TextEncoder().encode(csvText);

    const txtBytes = new TextEncoder().encode('Bank reconciliation notes for December 2026.');

    const h = await createHarness({
      meta: makeRequestMeta({
        kind: 'schedule',
        sampleLines: [],
        schedule: { asAt: '2026-12-31', tbAmountMinor: 5420000 },
      }),
      attachments: [
        {
          id: 'att-xlsx',
          filename: 'ageing.xlsx',
          mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          size: xlsxBytes.length,
        },
        {
          id: 'att-csv',
          filename: 'ar-report.csv',
          mimeType: 'text/csv',
          size: csvBytes.length,
        },
        {
          id: 'att-txt',
          filename: 'notes.txt',
          mimeType: 'text/plain',
          size: txtBytes.length,
        },
      ],
      bytesById: {
        'att-xlsx': xlsxBytes,
        'att-csv': csvBytes,
        'att-txt': txtBytes,
      },
    });

    const outcome = await processJob({ issueKey: 'VCH-1', seq: 100, trigger: 'upload' }, h.deps);
    expect(outcome).toBe('saved');
    expect(h.downloads).toEqual(['att-xlsx', 'att-csv', 'att-txt']);

    const files = await h.repo.listFiles('VCH-1');
    const xlsxFile = files.find((f) => f.attachmentId === 'att-xlsx')!;
    const csvFile = files.find((f) => f.attachmentId === 'att-csv')!;
    const txtFile = files.find((f) => f.attachmentId === 'att-txt')!;

    expect(xlsxFile.parse?.error).toBeUndefined();
    expect(xlsxFile.parse?.sheets).toHaveLength(1);
    expect(xlsxFile.parse?.sheets?.[0].sumMinor).toBe(5420000);
    expect(xlsxFile.parse?.sheets?.[0].labelledTotalMinor).toBe(5420000);
    expect(xlsxFile.parse?.sheets?.[0].metaDates).toEqual([
      { label: 'As at', iso: '2026-12-31', ambiguous: false },
    ]);
    const xlsxPages = await h.repo.loadPages('att-xlsx', xlsxFile.parse!.pageCount);
    expect(xlsxPages?.join('\n')).toContain('54,200.00');

    expect(csvFile.parse?.error).toBeUndefined();
    expect(csvFile.parse?.sheets).toHaveLength(1);
    expect(csvFile.parse?.sheets?.[0].reportName).toBe('AR Ageing Summary');
    expect(csvFile.parse?.sheets?.[0].metaDates).toEqual([
      { label: 'Run date', iso: '2027-01-05', ambiguous: true },
      { label: 'As at', iso: '2026-12-31', ambiguous: false },
    ]);
    const csvPages = await h.repo.loadPagesByHash(csvFile.sha256);
    expect(csvPages?.join('\n')).toContain('Report: AR Ageing Summary');

    expect(txtFile.parse?.error).toBeUndefined();
    expect(txtFile.parse?.pageCount).toBe(1);
    const txtPages = await h.repo.loadPages('att-txt', txtFile.parse!.pageCount);
    expect(txtPages).toEqual(['Bank reconciliation notes for December 2026.']);
  });

  test('19a. ready_manual + confirm pass updates status to ready_review before saveRun and posts no comment', async () => {
    const h = await createHarness({
      meta: makeRequestMeta({ status: 'ready_manual' }),
      attachments: [
        { id: 'att-1', filename: 'P-01.pdf', mimeType: 'application/pdf', size: p01Bytes.length },
        { id: 'att-2', filename: 'P-02.pdf', mimeType: 'application/pdf', size: p02Bytes.length },
      ],
      bytesById: { 'att-1': p01Bytes, 'att-2': p02Bytes },
    });

    const callOrder: string[] = [];
    const origSaveRequest = h.deps.repo.saveRequest;
    const origSaveRun = h.deps.repo.saveRun;
    h.deps.repo = {
      ...h.deps.repo,
      saveRequest: async (m) => {
        callOrder.push(`saveRequest:${m.status}`);
        return origSaveRequest(m);
      },
      saveRun: async (r) => {
        callOrder.push(`saveRun:${r.seq}`);
        return origSaveRun(r);
      },
    };

    const outcome = await processJob({ issueKey: 'VCH-1', seq: 100, trigger: 'confirm' }, h.deps);

    expect(outcome).toBe('saved');
    expect((await h.repo.getRequest('VCH-1'))?.status).toBe('ready_review');
    expect(h.comments).toEqual([]);
    expect(h.statusCalls).toEqual([{ issueKey: 'VCH-1', statusName: 'In Review' }]);
    expect(callOrder).toEqual(['saveRequest:ready_review', 'saveRun:100']);
  });

  test('19b. ready_review + recheck review updates status to ready_manual without posting a comment', async () => {
    const h = await createHarness({
      meta: makeRequestMeta({ status: 'ready_review' }),
      attachments: [
        { id: 'att-1', filename: 'P-01.pdf', mimeType: 'application/pdf', size: p01Bytes.length },
        { id: 'att-2', filename: 'scan.pdf', mimeType: 'application/pdf', size: scanBytes.length },
      ],
      bytesById: { 'att-1': p01Bytes, 'att-2': scanBytes },
    });

    const outcome = await processJob({ issueKey: 'VCH-1', seq: 100, trigger: 'recheck' }, h.deps);

    expect(outcome).toBe('saved');
    expect((await h.repo.getLatestRun('VCH-1'))?.overall).toBe('review');
    expect((await h.repo.getRequest('VCH-1'))?.status).toBe('ready_manual');
    expect(h.comments).toEqual([]);
    expect(h.statusCalls).toEqual([{ issueKey: 'VCH-1', statusName: 'In Review' }]);
  });

  test('19c. needs_changes + recheck pass stays needs_changes and posts no comment', async () => {
    const h = await createHarness({
      meta: makeRequestMeta({ status: 'needs_changes' }),
      attachments: [
        { id: 'att-1', filename: 'P-01.pdf', mimeType: 'application/pdf', size: p01Bytes.length },
        { id: 'att-2', filename: 'P-02.pdf', mimeType: 'application/pdf', size: p02Bytes.length },
      ],
      bytesById: { 'att-1': p01Bytes, 'att-2': p02Bytes },
    });

    const outcome = await processJob({ issueKey: 'VCH-1', seq: 100, trigger: 'recheck' }, h.deps);

    expect(outcome).toBe('saved');
    expect((await h.repo.getLatestRun('VCH-1'))?.overall).toBe('pass');
    expect((await h.repo.getRequest('VCH-1'))?.status).toBe('needs_changes');
    expect(h.comments).toEqual([]);
    expect(h.statusCalls).toEqual([]);
  });

  test('19d. ready_review + recheck fail sets ready_manual, never bounces to needs_changes or comments', async () => {
    const h = await createHarness({
      meta: makeRequestMeta({ status: 'ready_review' }),
      attachments: [
        { id: 'att-1', filename: 'P-01.pdf', mimeType: 'application/pdf', size: p01Bytes.length },
      ],
      bytesById: { 'att-1': p01Bytes },
    });

    const outcome = await processJob({ issueKey: 'VCH-1', seq: 100, trigger: 'recheck' }, h.deps);

    expect(outcome).toBe('saved');
    expect((await h.repo.getLatestRun('VCH-1'))?.overall).toBe('fail');
    expect((await h.repo.getRequest('VCH-1'))?.status).toBe('ready_manual');
    expect(h.comments).toEqual([]);
    expect(h.statusCalls).toEqual([{ issueKey: 'VCH-1', statusName: 'In Review' }]);
  });

  test('19e. requested + recheck pass stays requested and posts no comment', async () => {
    const h = await createHarness({
      meta: makeRequestMeta({ status: 'requested' }),
      attachments: [
        { id: 'att-1', filename: 'P-01.pdf', mimeType: 'application/pdf', size: p01Bytes.length },
        { id: 'att-2', filename: 'P-02.pdf', mimeType: 'application/pdf', size: p02Bytes.length },
      ],
      bytesById: { 'att-1': p01Bytes, 'att-2': p02Bytes },
    });

    const outcome = await processJob({ issueKey: 'VCH-1', seq: 100, trigger: 'recheck' }, h.deps);

    expect(outcome).toBe('saved');
    expect((await h.repo.getLatestRun('VCH-1'))?.overall).toBe('pass');
    expect((await h.repo.getRequest('VCH-1'))?.status).toBe('requested');
    expect(h.comments).toEqual([]);
    expect(h.statusCalls).toEqual([]);
  });
});

describe('onEvent trigger handler', () => {
  test('ignores self-generated and other-project events, enqueues upload for matching project', async () => {
    const enqueued: { issueKey: string; trigger: string }[] = [];
    const deps = {
      getProjectKey: async () => 'VCH',
      getIssueKeyById: async (id: string) => (id === '10001' ? 'VCH-5' : undefined),
      enqueue: async (issueKey: string, trigger: Trigger) => {
        enqueued.push({ issueKey, trigger });
        return { issueKey, seq: 1, trigger };
      },
    };

    await handleJiraEvent(
      { eventType: 'avi:jira:commented:issue', issue: { key: 'HR-1' } },
      deps
    );
    await handleJiraEvent(
      { eventType: 'avi:jira:commented:issue', issue: { key: 'VCH-5' }, selfGenerated: true },
      deps
    );
    await handleJiraEvent(
      { eventType: 'avi:jira:created:attachment', attachment: { id: '99', issueId: '10001' } },
      deps
    );

    expect(enqueued).toEqual([{ issueKey: 'VCH-5', trigger: 'upload' }]);
  });

  test('handles avi:jira:deleted:attachment by resolving issueKey from attachment.issueId', async () => {
    const enqueued: { issueKey: string; trigger: string }[] = [];
    const deps = {
      getProjectKey: async () => 'VCH',
      getIssueKeyById: async (id: string) => (id === '10002' ? 'VCH-9' : undefined),
      enqueue: async (issueKey: string, trigger: Trigger) => {
        enqueued.push({ issueKey, trigger });
        return { issueKey, seq: 2, trigger };
      },
    };

    await handleJiraEvent(
      {
        eventType: 'avi:jira:deleted:attachment',
        attachment: { id: '101', issueId: '10002', fileName: 'P-02.pdf' },
      },
      deps
    );

    expect(enqueued).toEqual([{ issueKey: 'VCH-9', trigger: 'upload' }]);
  });

  test('does nothing and makes no Jira lookup when setup was never saved (empty projectKey)', async () => {
    const enqueued: { issueKey: string; trigger: string }[] = [];
    let lookedUpIssueId = false;
    const deps = {
      getProjectKey: async () => '',
      getIssueKeyById: async () => {
        lookedUpIssueId = true;
        return 'VCH-1';
      },
      enqueue: async (issueKey: string, trigger: Trigger) => {
        enqueued.push({ issueKey, trigger });
        return { issueKey, seq: 3, trigger };
      },
    };

    await handleJiraEvent(
      { eventType: 'avi:jira:commented:issue', issue: { key: 'VCH-1' } },
      deps
    );
    await handleJiraEvent(
      { eventType: 'avi:jira:created:attachment', attachment: { id: '99', issueId: '10001' } },
      deps
    );

    expect(lookedUpIssueId).toBe(false);
    expect(enqueued).toEqual([]);
  });
});

describe('submit resilience: KVS-first ordering and stale-submit recovery', () => {
  test('saves needs_changes and clears pending submitting state even when postCustomerComment and setStatus throw', async () => {
    const h = await createHarness({
      meta: makeRequestMeta({
        status: 'submitted',
        submittedAt: '2026-12-12T07:32:00.000Z',
      }),
      attachments: [
        { id: 'att-1', filename: 'P-01.pdf', mimeType: 'application/pdf', size: p01Bytes.length },
      ],
      bytesById: { 'att-1': p01Bytes },
    });

    const events: string[] = [];
    const origSaveRequest = h.deps.repo.saveRequest;
    const origSaveRun = h.deps.repo.saveRun;
    h.deps.repo = {
      ...h.deps.repo,
      saveRequest: async (m) => {
        events.push(`saveRequest:${m.status}`);
        return origSaveRequest(m);
      },
      saveRun: async (r) => {
        events.push(`saveRun:${r.seq}`);
        return origSaveRun(r);
      },
    };
    h.deps.postCustomerComment = async () => {
      events.push('postCustomerComment');
      throw new Error('JSM comment 500');
    };
    h.deps.setStatus = async () => {
      events.push('setStatus');
      throw new Error('Jira transition 400');
    };

    const outcome = await processJob({ issueKey: 'VCH-1', seq: 500, trigger: 'submit' }, h.deps);
    expect(outcome).toBe('saved');

    // KVS state was saved FIRST, before either Jira side effect
    expect(events).toEqual([
      'saveRequest:needs_changes',
      'saveRun:500',
      'postCustomerComment',
      'setStatus',
    ]);

    const finalMeta = await h.repo.getRequest('VCH-1');
    const finalFiles = await h.repo.listFiles('VCH-1');
    const finalRun = await h.repo.getLatestRun('VCH-1');
    expect(finalMeta?.status).toBe('needs_changes');
    expect(finalMeta?.submittedAt).toBeUndefined();
    expect(finalRun?.trigger).toBe('submit');

    const portal = toPortalView(finalMeta, finalFiles, finalRun);
    expect(portal.status).toBe('needs_changes');
    expect(portal.isSubmitting).toBe(false);
    expect(portal.canSubmit).toBe(true);
  });

  test('does not drop a pending submit as stale when a late upload webhook ran with a higher seq', async () => {
    const h = await createHarness({
      meta: makeRequestMeta({
        status: 'submitted',
        submittedAt: '2026-12-12T07:32:00.000Z',
      }),
      attachments: [
        { id: 'att-1', filename: 'P-01.pdf', mimeType: 'application/pdf', size: p01Bytes.length },
      ],
      bytesById: { 'att-1': p01Bytes },
    });

    // Simulate upload #1 running before submit, then upload #2 (seq=200) running BEFORE submit (seq=150)
    await processJob({ issueKey: 'VCH-1', seq: 100, trigger: 'upload' }, h.deps);
    await h.repo.saveRequest({
      ...(await h.repo.getRequest('VCH-1'))!,
      status: 'submitted',
      submittedAt: '2026-12-12T07:32:00.000Z',
    });
    await processJob({ issueKey: 'VCH-1', seq: 200, trigger: 'upload' }, h.deps);
    // status is still submitted because activeFilesSignature did not change between seq 100 and 200
    expect((await h.repo.getRequest('VCH-1'))?.status).toBe('submitted');

    // Now the queued submit job (seq=150 < 200) runs: must NOT be dropped as stale
    const outcome = await processJob({ issueKey: 'VCH-1', seq: 150, trigger: 'submit' }, h.deps);
    expect(outcome).toBe('saved');

    const finalMeta = await h.repo.getRequest('VCH-1');
    expect(finalMeta?.status).toBe('needs_changes');
    expect(finalMeta?.submittedAt).toBeUndefined();
    expect(h.comments).toHaveLength(1);
    expect(h.statusCalls).toEqual([{ issueKey: 'VCH-1', statusName: 'Waiting for customer' }]);
  });
});
