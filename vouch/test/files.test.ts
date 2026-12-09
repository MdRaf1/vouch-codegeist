import { expect, test } from 'vitest';
import { classifyFile } from '../src/lib/files';

test('classifies files', () => {
  expect(classifyFile('a.pdf', 'application/pdf', 200_000)).toBe('pdf');
  expect(
    classifyFile(
      'a.xlsx',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      50_000
    )
  ).toBe('sheet');
  expect(classifyFile('a.png', 'image/png', 50_000)).toBe('skip');
  expect(classifyFile('big.pdf', 'application/pdf', 11 * 1024 * 1024)).toBe('skip');
});

test('classifies csv sheets and enforces 10 MB size cap', () => {
  expect(classifyFile('schedule.csv', 'text/csv', 10_000)).toBe('sheet');
  expect(classifyFile('exact-cap.pdf', 'application/pdf', 10 * 1024 * 1024)).toBe('pdf');
  expect(classifyFile('over-cap.pdf', 'application/pdf', 10 * 1024 * 1024 + 1)).toBe('skip');
});
