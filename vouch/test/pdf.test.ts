import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { extractPdfPages, looksScanned } from '../src/lib/pdf';

const __dirname = dirname(fileURLToPath(import.meta.url));

function readFixture(name: string): Uint8Array {
  return new Uint8Array(readFileSync(resolve(__dirname, 'fixtures', name)));
}

test('extracts text per page', async () => {
  const pages = await extractPdfPages(readFixture('invoice-text.pdf'));
  expect(pages).toHaveLength(2);
  expect(pages[0]).toContain('INV-1001');
  expect(pages[1]).toContain('12,500.00');
  expect(pages.join('\n')).toContain('12,500.00');
});

test('watermarked scan counts as scanned', async () => {
  const [page] = await extractPdfPages(readFixture('scan-watermark.pdf'));
  expect(looksScanned(page)).toBe(true);
});

test('text invoice page is not scanned', async () => {
  const [page] = await extractPdfPages(readFixture('invoice-text.pdf'));
  expect(looksScanned(page)).toBe(false);
});

test('looksScanned counts only 2+ char alphanumeric tokens with threshold 30', () => {
  const twentyNine = Array.from({ length: 29 }, (_, i) => `w${i}`).join(' ');
  const thirty = Array.from({ length: 30 }, (_, i) => `w${i}`).join(' ');
  const singleCharsAndPunct = 'a b c ! @ # --- 1 2 3 '.repeat(10);

  expect(looksScanned(twentyNine)).toBe(true);
  expect(looksScanned(`${twentyNine} ${singleCharsAndPunct}`)).toBe(true);
  expect(looksScanned(thirty)).toBe(false);
});

test('parses base64 spike invoice fixture', async () => {
  const { FIXTURE_INVOICE_BASE64 } = await import('../src/spike/fixtureInvoice');
  const bytes = new Uint8Array(Buffer.from(FIXTURE_INVOICE_BASE64, 'base64'));
  const pages = await extractPdfPages(bytes);
  expect(pages).toHaveLength(2);
  expect(pages[0]).toContain('INV-1001');
  expect(pages[1]).toContain('12,500.00');
});
