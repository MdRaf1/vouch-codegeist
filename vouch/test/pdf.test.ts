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

test('16-token one-page report is not a scan', () => {
  const report =
    'Acme Trading Ltd Trial Balance Summary As at 31 Dec 2026 Total Receivables 12,84,350.00 BDT';
  expect(looksScanned(report)).toBe(false);
});

test('empty text is a scan', () => {
  expect(looksScanned('')).toBe(true);
  expect(looksScanned('   \n\t  ')).toBe(true);
});

test('scanner watermark phrases and page markers only count as a scan', () => {
  expect(looksScanned('Scanned by CamScanner')).toBe(true);
  expect(looksScanned('Scanned with Adobe Scan Page 1 of 2')).toBe(true);
  expect(looksScanned('Page 2 of 2')).toBe(true);
});

test('short continuation page with total and Page n of m is not a scan', () => {
  expect(looksScanned('continued Invoice Total: 1,28,750.50 Page 2 of 2')).toBe(false);
});
