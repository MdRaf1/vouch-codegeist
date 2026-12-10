import { expect, test } from 'vitest';
import {
  MAX_PAGE_BYTES,
  createStore,
  pageKey,
  resultKey,
  type KvsLike,
  type SpikeResult,
} from '../src/lib/store';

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

test('saves each PDF page under file:{attachmentId}:page:{n}', async () => {
  const mem = makeMemoryKvs();
  const store = createStore(mem);

  await store.savePages('att-42', ['page one text', 'page two text']);

  expect(mem.data.get(pageKey('att-42', 1))).toBe('page one text');
  expect(mem.data.get(pageKey('att-42', 2))).toBe('page two text');
  expect(pageKey('att-42', 1)).toBe('file:att-42:page:1');
});

test('caps stored page text below 240 KiB KVS limit', async () => {
  const mem = makeMemoryKvs();
  const store = createStore(mem);
  const huge = 'a'.repeat(300 * 1024);

  await store.savePages('att-big', [huge]);

  const saved = mem.data.get('file:att-big:page:1') as string;
  expect(Buffer.byteLength(saved, 'utf8')).toBeLessThanOrEqual(MAX_PAGE_BYTES);
  expect(Buffer.byteLength(saved, 'utf8')).toBeLessThan(240 * 1024);
});

test('saves and loads SpikeResult under result:{issueKey}', async () => {
  const mem = makeMemoryKvs();
  const store = createStore(mem);

  expect(await store.loadResult('VCH-1')).toBeUndefined();

  const result: SpikeResult = {
    issueKey: 'VCH-1',
    files: [{ id: '101', name: 'invoice-text.pdf', pages: 2, scanned: false }],
    checkedAt: '2026-12-10T00:00:00.000Z',
  };
  await store.saveResult(result);

  expect(resultKey('VCH-1')).toBe('result:VCH-1');
  expect(await store.loadResult('VCH-1')).toEqual(result);
});

test('increments sequence per issue', async () => {
  const mem = makeMemoryKvs();
  const store = createStore(mem);

  expect(await store.nextSequence('VCH-1')).toBe(1);
  expect(await store.nextSequence('VCH-1')).toBe(2);
  expect(await store.nextSequence('VCH-2')).toBe(1);
});
