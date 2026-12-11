import { expect, test } from 'vitest';
import type { CheckRun, FileRecord, RequestMeta, Settings } from '../../src/domain/types';
import {
  SETTINGS_KEY,
  REQUESTS_INDEX_KEY,
  requestKey,
  fileKey,
  filesIndexKey,
  pageKey,
  runKey,
  latestRunKey,
  runsIndexKey,
} from '../../src/store/keys';
import { MAX_PAGE_BYTES, createRepo, type KvsLike } from '../../src/store/repo';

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

function makeFile(overrides: Partial<FileRecord> = {}): FileRecord {
  return {
    attachmentId: 'att-1',
    issueKey: 'VCH-1',
    displayName: 'invoice-1.pdf',
    sha256: 'abc123',
    mime: 'application/pdf',
    size: 1024,
    state: 'active',
    uploadedAt: '2026-12-10T00:00:00.000Z',
    ...overrides,
  };
}

function makeRun(seq: number, overrides: Partial<CheckRun> = {}): CheckRun {
  return {
    id: `run-${seq}`,
    issueKey: 'VCH-1',
    seq,
    trigger: 'upload',
    at: '2026-12-10T00:00:00.000Z',
    ruleVersion: '1',
    files: [],
    lines: [],
    results: [],
    warnings: [],
    overall: 'pass',
    ...overrides,
  };
}

function makeRequest(overrides: Partial<RequestMeta> = {}): RequestMeta {
  return {
    issueKey: 'VCH-1',
    ref: 'REV-01',
    area: 'Revenue',
    kind: 'sample',
    title: 'Revenue sample testing',
    sampleLines: [
      { id: 'L1', docNumber: 'INV-1001', date: '2026-06-15', amountMinor: 1250000 },
    ],
    status: 'requested',
    ...overrides,
  };
}

test('getRequest returns null for unknown issue key', async () => {
  const repo = createRepo(makeMemoryKvs());
  expect(await repo.getRequest('VCH-404')).toBeNull();
});

test('saveRequest and listRequests store and deduplicate requests', async () => {
  const mem = makeMemoryKvs();
  const repo = createRepo(mem);

  expect(await repo.listRequests()).toEqual([]);

  const req1 = makeRequest({ issueKey: 'VCH-1', ref: 'REV-01' });
  const req2 = makeRequest({ issueKey: 'VCH-2', ref: 'AP-01', area: 'Payables' });
  await repo.saveRequest(req1);
  await repo.saveRequest(req2);
  await repo.saveRequest({ ...req1, status: 'submitted' });

  expect(mem.data.get(requestKey('VCH-1'))).toEqual({ ...req1, status: 'submitted' });
  expect(mem.data.get(REQUESTS_INDEX_KEY)).toEqual(['VCH-1', 'VCH-2']);
  expect(await repo.getRequest('VCH-1')).toEqual({ ...req1, status: 'submitted' });
  expect(await repo.listRequests()).toEqual([{ ...req1, status: 'submitted' }, req2]);
});

test('saveFile twice for the same issue returns both once each via listFiles', async () => {
  const mem = makeMemoryKvs();
  const repo = createRepo(mem);

  const file1 = makeFile({ attachmentId: 'att-1', displayName: 'inv-1.pdf' });
  const file2 = makeFile({ attachmentId: 'att-2', displayName: 'inv-2.pdf' });

  await repo.saveFile(file1);
  await repo.saveFile(file2);
  // Updating an existing file must not duplicate its entry in the index
  const file1Updated = { ...file1, state: 'withdrawn' as const };
  await repo.saveFile(file1Updated);

  expect(mem.data.get(fileKey('att-1'))).toEqual(file1Updated);
  expect(mem.data.get(filesIndexKey('VCH-1'))).toEqual(['att-1', 'att-2']);
  expect(await repo.listFiles('VCH-1')).toEqual([file1Updated, file2]);
  expect(await repo.listFiles('VCH-404')).toEqual([]);
});

test('saveRun rejects stale sequence numbers without writing', async () => {
  const mem = makeMemoryKvs();
  const repo = createRepo(mem);

  expect(await repo.getLatestRun('VCH-1')).toBeNull();

  const run200 = makeRun(200);
  const run100 = makeRun(100);
  const run300 = makeRun(300);

  expect(await repo.saveRun(run200)).toBe('saved');
  expect(await repo.saveRun(run100)).toBe('stale');

  expect(mem.data.has(runKey('VCH-1', 100))).toBe(false);
  expect(mem.data.get(latestRunKey('VCH-1'))).toEqual(run200);
  expect(await repo.getLatestRun('VCH-1')).toEqual(run200);

  expect(await repo.saveRun(run300)).toBe('saved');
  expect(await repo.getLatestRun('VCH-1')).toEqual(run300);
  expect(mem.data.get(runKey('VCH-1', 300))).toEqual(run300);
});

test('getSettings and saveSettings round-trip under settings key', async () => {
  const mem = makeMemoryKvs();
  const repo = createRepo(mem);

  expect(await repo.getSettings()).toBeNull();

  const settings: Settings = {
    projectKey: 'VCH',
    serviceDeskId: '1',
    requestTypeId: '10',
    entityName: 'Acme Ltd',
    periodStart: '2026-01-01',
    periodEnd: '2026-12-31',
    currency: 'USD',
    amountToleranceMinor: 100,
    dateOrder: 'DMY',
    statusMap: { requested: 'Waiting for customer', accepted: 'Done' },
  };

  await repo.saveSettings(settings);
  expect(mem.data.get(SETTINGS_KEY)).toEqual(settings);
  expect(await repo.getSettings()).toEqual(settings);
});

test('savePages stores 1-indexed pages and caps each value below 240 KiB', async () => {
  const mem = makeMemoryKvs();
  const repo = createRepo(mem);
  const huge = 'x'.repeat(300 * 1024);

  await repo.savePages('att-9', ['page one', huge]);

  expect(mem.data.get(pageKey('att-9', 1))).toBe('page one');
  const savedHuge = mem.data.get(pageKey('att-9', 2)) as string;
  expect(Buffer.byteLength(savedHuge, 'utf8')).toBeLessThanOrEqual(MAX_PAGE_BYTES);
  expect(Buffer.byteLength(savedHuge, 'utf8')).toBeLessThan(240 * 1024);
});

test('loadPages and savePagesByHash/loadPagesByHash round-trip and cap below 240 KiB', async () => {
  const mem = makeMemoryKvs();
  const repo = createRepo(mem);
  const huge = 'y'.repeat(300 * 1024);

  await repo.savePages('att-10', ['p1', 'p2']);
  expect(await repo.loadPages('att-10', 2)).toEqual(['p1', 'p2']);
  expect(await repo.loadPages('att-missing', 2)).toBeNull();

  await repo.savePagesByHash('sha-abc', ['page one', huge]);
  const loaded = await repo.loadPagesByHash('sha-abc');
  expect(loaded).not.toBeNull();
  expect(loaded![0]).toBe('page one');
  expect(Buffer.byteLength(loaded![1], 'utf8')).toBeLessThanOrEqual(MAX_PAGE_BYTES);
  expect(Buffer.byteLength(loaded![1], 'utf8')).toBeLessThan(240 * 1024);
  expect(await repo.loadPagesByHash('sha-missing')).toBeNull();
});

test('listRuns returns up to 10 latest runs newest-first and falls back to latestRun when index is absent', async () => {
  const mem = makeMemoryKvs();
  const repo = createRepo(mem);

  expect(await repo.listRuns('VCH-1')).toEqual([]);

  for (let seq = 1; seq <= 12; seq += 1) {
    await repo.saveRun(
      makeRun(seq, {
        at: `2026-12-10T00:${String(seq).padStart(2, '0')}:00.000Z`,
        overall: seq % 2 === 0 ? 'pass' : 'fail',
      })
    );
  }

  expect(mem.data.get(runsIndexKey('VCH-1'))).toEqual([12, 11, 10, 9, 8, 7, 6, 5, 4, 3]);
  const runs = await repo.listRuns('VCH-1');
  expect(runs).toHaveLength(10);
  expect(runs.map((r) => r.seq)).toEqual([12, 11, 10, 9, 8, 7, 6, 5, 4, 3]);

  const top3 = await repo.listRuns('VCH-1', 3);
  expect(top3.map((r) => r.seq)).toEqual([12, 11, 10]);

  // Fallback for older issues without a runs index
  const legacyRun = makeRun(7, { issueKey: 'VCH-OLD' });
  mem.data.set(latestRunKey('VCH-OLD'), legacyRun);
  expect(await repo.listRuns('VCH-OLD')).toEqual([legacyRun]);
});
