import { describe, expect, test } from 'vitest';
import { classifyFile } from '../../src/domain/classify';
import { parseSpreadsheetBuffer } from '../../src/domain/sheet';
import type { FileRecord } from '../../src/domain/types';

function makeFile(overrides: Partial<FileRecord> = {}): FileRecord {
  return {
    attachmentId: 'att-1',
    issueKey: 'VCH-1',
    displayName: 'doc.pdf',
    sha256: 'abc',
    mime: 'application/pdf',
    size: 1000,
    state: 'active',
    uploadedAt: '2026-12-10T00:00:00.000Z',
    ...overrides,
  };
}

describe('classifyFile', () => {
  test('CSV with Report:, Run date:, and As at: metadata lines is classified as report', () => {
    const csv = [
      'Report: AR Ageing Summary',
      'Run date: 05/01/2027',
      'As at: 31/12/2026',
      '',
      'Customer,0-30,Total',
      'Alpha Ltd,10000.00,10000.00',
      'Total,10000.00,10000.00',
    ].join('\n');

    const { sheets, textPages } = parseSpreadsheetBuffer(
      new TextEncoder().encode(csv),
      'ar-ageing.csv',
      'DMY'
    );

    const file = makeFile({
      displayName: 'ar-ageing.csv',
      mime: 'text/csv',
      parse: {
        pageCount: textPages.length,
        scannedPages: [],
        docs: [],
        sheets,
        parsedAt: '2026-12-10T00:00:00.000Z',
      },
    });

    expect(classifyFile(file, textPages)).toBe('report');
  });

  test('PDF with first line ending in "Report" and Printed date is classified as report', () => {
    const pages = [
      [
        'Accounts Receivable Ageing Report',
        'Printed: 05/01/2027',
        'As at: 31/12/2026',
        'Total Outstanding: 54,200.00',
      ].join('\n'),
    ];
    const file = makeFile({
      displayName: 'ar-report.pdf',
      mime: 'application/pdf',
    });

    expect(classifyFile(file, pages)).toBe('report');
  });

  test('plain CSV table with a header is classified as schedule', () => {
    const csv = [
      'Customer,0-30,31-60,Total',
      'Alpha Ltd,10000.00,2500.00,12500.00',
      'Total,10000.00,2500.00,12500.00',
    ].join('\n');

    const { sheets, textPages } = parseSpreadsheetBuffer(
      new TextEncoder().encode(csv),
      'schedule.csv',
      'DMY'
    );

    const file = makeFile({
      displayName: 'schedule.csv',
      mime: 'text/csv',
      parse: {
        pageCount: textPages.length,
        scannedPages: [],
        docs: [],
        sheets,
        parsedAt: '2026-12-10T00:00:00.000Z',
      },
    });

    expect(classifyFile(file, textPages)).toBe('schedule');
  });

  test('XLSX with header row is classified as schedule', () => {
    const file = makeFile({
      displayName: 'ageing.xlsx',
      mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      parse: {
        pageCount: 1,
        scannedPages: [],
        docs: [],
        sheets: [
          {
            name: 'Sheet1',
            headerRow: 1,
            amountColumn: 'Total',
            dataRows: 3,
            blankAmountRows: [],
            sumMinor: 100000,
            labelledTotalMinor: 100000,
            metaDates: [],
            reportName: null,
          },
        ],
        parsedAt: '2026-12-10T00:00:00.000Z',
      },
    });

    expect(classifyFile(file, ['Customer,Total\nAcme,1000.00'])).toBe('schedule');
  });

  test('text with "statement" and opening/closing balance is classified as statement', () => {
    const pages = [
      [
        'Monthly Bank Statement',
        'Account: 1234-5678',
        'Opening Balance: 10,000.00',
        'Closing Balance: 15,250.00',
      ].join('\n'),
    ];
    const file = makeFile({ displayName: 'jan-bank.pdf', mime: 'application/pdf' });

    expect(classifyFile(file, pages)).toBe('statement');
  });

  test('document with doc-number-like token is classified as invoice', () => {
    const pages = [
      [
        'TAX INVOICE',
        'Invoice No: INV-2026-101',
        'Date: 19/03/2026',
        'Total: 5,750.00',
      ].join('\n'),
    ];
    const file = makeFile({ displayName: 'inv.pdf', mime: 'application/pdf' });

    expect(classifyFile(file, pages)).toBe('invoice');
  });

  test('unrecognized text is classified as other', () => {
    const pages = ['Meeting minutes from Q4 audit kickoff. Attendees: Alice, Bob.'];
    const file = makeFile({ displayName: 'notes.txt', mime: 'text/plain' });

    expect(classifyFile(file, pages)).toBe('other');
  });
});
