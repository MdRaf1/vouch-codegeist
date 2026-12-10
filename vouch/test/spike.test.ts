import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { handleUploadEvent } from '../src/spike/onUpload';
import { processCheckJob } from '../src/spike/checkWorker';
import { createStore, type KvsLike } from '../src/lib/store';

const __dirname = dirname(fileURLToPath(import.meta.url));
const invoiceBytes = new Uint8Array(
  readFileSync(resolve(__dirname, 'fixtures', 'invoice-text.pdf'))
);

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

test('onUpload ignores other projects and self-generated events', async () => {
  const pushed: unknown[] = [];
  const store = createStore(makeMemoryKvs());
  const deps = {
    projectKey: 'VCH',
    store,
    pushJob: async (job: unknown) => {
      pushed.push(job);
    },
    getIssueKeyById: async () => 'VCH-1',
  };

  await handleUploadEvent(
    { eventType: 'avi:jira:commented:issue', issue: { key: 'HR-10' } },
    deps
  );
  await handleUploadEvent(
    { eventType: 'avi:jira:commented:issue', issue: { key: 'VCH-1' }, selfGenerated: true },
    deps
  );

  expect(pushed).toHaveLength(0);
});

test('onUpload resolves issueId on attachment event and enqueues job for VCH', async () => {
  const pushed: unknown[] = [];
  const store = createStore(makeMemoryKvs());

  await handleUploadEvent(
    {
      eventType: 'avi:jira:created:attachment',
      attachment: { id: '99', issueId: '10001' },
    },
    {
      projectKey: 'VCH',
      store,
      pushJob: async (job: unknown) => {
        pushed.push(job);
      },
      getIssueKeyById: async (id: string) => (id === '10001' ? 'VCH-1' : undefined),
    }
  );

  expect(pushed).toEqual([
    {
      issueKey: 'VCH-1',
      sequence: 1,
      eventType: 'avi:jira:created:attachment',
    },
  ]);
});

test('checkWorker downloads PDF, stores per-page text, updates status, posts both routes, and skips duplicates', async () => {
  const mem = makeMemoryKvs();
  const store = createStore(mem);
  const statuses: string[] = [];
  const comments: { issueKey: string; text: string; route: 'servicedesk' | 'property' }[] = [];

  const deps = {
    store,
    listAttachments: async () => [
      { id: '101', filename: 'invoice-text.pdf', mimeType: 'application/pdf', size: 1889 },
      { id: '102', filename: 'logo.png', mimeType: 'image/png', size: 5000 },
      { id: '103', filename: 'huge.pdf', mimeType: 'application/pdf', size: 11 * 1024 * 1024 },
    ],
    downloadAttachment: async () => invoiceBytes,
    setStatus: async (_issueKey: string, statusName: string) => {
      statuses.push(statusName);
    },
    postCustomerComment: async (
      issueKey: string,
      text: string,
      route: 'servicedesk' | 'property'
    ) => {
      comments.push({ issueKey, text, route });
      return { ok: true, status: 201 };
    },
  };

  await processCheckJob({ issueKey: 'VCH-1', sequence: 1 }, deps);

  expect(mem.data.get('file:101:page:1')).toContain('INV-1001');
  expect(mem.data.get('file:101:page:2')).toContain('12,500.00');
  const saved = await store.loadResult('VCH-1');
  expect(saved?.issueKey).toBe('VCH-1');
  expect(saved?.files).toEqual([
    { id: '101', name: 'invoice-text.pdf', pages: 2, scanned: false },
  ]);
  expect(statuses).toEqual(['Pending']);
  expect(comments).toHaveLength(2);
  expect(comments[0].route).toBe('servicedesk');
  expect(comments[0].text).toContain('Vouch spike: read 2 pages from invoice-text.pdf.');
  expect(comments[1].route).toBe('property');
  expect(comments[1].text).toContain('Vouch spike: read 2 pages from invoice-text.pdf.');

  // Second run for the same attachment set must not post duplicate comments
  await processCheckJob({ issueKey: 'VCH-1', sequence: 2 }, deps);
  expect(comments).toHaveLength(2);
});
