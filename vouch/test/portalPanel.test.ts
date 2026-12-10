import { expect, test } from 'vitest';
import { getSpikeResult } from '../src/resolvers/index';
import { normalizeResult } from '../src/frontend/normalizeResult';
import type { SpikeResult } from '../src/frontend/normalizeResult';

test('getSpikeResult returns null when nothing is stored for the issue', async () => {
  const result = await getSpikeResult(
    { context: { extension: { request: { key: 'VCH-2' } } } },
    async () => undefined
  );

  expect(result).toBeNull();
});

test('getSpikeResult returns null when request key is missing', async () => {
  const result = await getSpikeResult({}, async () => {
    throw new Error('should not load without issueKey');
  });

  expect(result).toBeNull();
});

test('getSpikeResult returns stored result when present', async () => {
  const stored: SpikeResult = {
    issueKey: 'VCH-2',
    checkedAt: '2026-12-10T06:34:18.000Z',
    files: [{ id: '10100', name: 'invoice.pdf', pages: 2, scanned: false }],
  };

  const result = await getSpikeResult(
    { context: { extension: { request: { key: 'VCH-2' } } } },
    async () => stored
  );

  expect(result).toBe(stored);
});

test('normalizeResult returns null for undefined, null, {}, or non-array files', () => {
  expect(normalizeResult(undefined)).toBeNull();
  expect(normalizeResult(null)).toBeNull();
  expect(normalizeResult({})).toBeNull();
  expect(normalizeResult({ body: {} })).toBeNull();
  expect(normalizeResult({ body: null })).toBeNull();
  expect(normalizeResult({ issueKey: 'VCH-2', checkedAt: '2026-12-10T00:00:00Z' })).toBeNull();
  expect(
    normalizeResult({ issueKey: 'VCH-2', checkedAt: '2026-12-10T00:00:00Z', files: 'not-an-array' })
  ).toBeNull();
});

test('normalizeResult returns valid SpikeResult unchanged', () => {
  const valid: SpikeResult = {
    issueKey: 'VCH-2',
    checkedAt: '2026-12-10T06:34:18.000Z',
    files: [{ id: '10100', name: 'invoice.pdf', pages: 2, scanned: false }],
  };

  expect(normalizeResult(valid)).toBe(valid);
  expect(normalizeResult({ body: valid })).toBe(valid);
});
