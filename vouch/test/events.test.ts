import { expect, test } from 'vitest';
import { jobKey, shouldHandle } from '../src/lib/events';

test('ignores other projects', () => {
  expect(shouldHandle({ issue: { key: 'HR-12' } }, 'VCH')).toBe(false);
});

test('ignores projects whose key only shares a prefix', () => {
  expect(shouldHandle({ issue: { key: 'VCH2-1' } }, 'VCH')).toBe(false);
});

test('ignores its own events', () => {
  expect(shouldHandle({ issue: { key: 'VCH-3' }, selfGenerated: true }, 'VCH')).toBe(false);
});

test('handles customer events in the Vouch project', () => {
  expect(shouldHandle({ issue: { key: 'VCH-3' } }, 'VCH')).toBe(true);
});

test('job key is stable per issue and sequence', () => {
  expect(jobKey('VCH-3', 7)).toBe(jobKey('VCH-3', 7));
  expect(jobKey('VCH-3', 7)).not.toBe(jobKey('VCH-3', 8));
  expect(jobKey('VCH-3', 7)).not.toBe(jobKey('VCH-4', 7));
});

test('ignores all events when setup projectKey is empty or whitespace (fresh site)', () => {
  expect(shouldHandle({ issue: { key: 'VCH-1' } }, '')).toBe(false);
  expect(shouldHandle({ issue: { key: 'VAD-1' } }, '   ')).toBe(false);
});
