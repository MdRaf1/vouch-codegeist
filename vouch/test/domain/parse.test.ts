import { describe, expect, test } from 'vitest';
import { scanMoneyTokens } from '../../src/domain/vouch';
import {
  normalizeDocNumber,
  parseAmount,
  parseDate,
  stripJiraDuplicateSuffix,
} from '../../src/domain/parse';

describe('parseAmount', () => {
  test('parses standard formatted and unformatted amounts into minor units', () => {
    expect(parseAmount('12,500.00')).toBe(1250000);
    expect(parseAmount('BDT 12,500.00')).toBe(1250000);
    expect(parseAmount('12500')).toBe(1250000);
    expect(parseAmount('45,200.5')).toBe(4520050);
  });

  test('parses negative amounts in parentheses or with minus sign', () => {
    expect(parseAmount('(1,250.00)')).toBe(-125000);
    expect(parseAmount('-1,250.00')).toBe(-125000);
    expect(parseAmount('BDT -1,250.00')).toBe(-125000);
    expect(parseAmount('BDT (1,250.00)')).toBe(-125000);
    expect(parseAmount('($1,250.00)')).toBe(-125000);
  });

  test('handles zero without returning negative zero', () => {
    expect(Object.is(parseAmount('0.00'), 0)).toBe(true);
    expect(Object.is(parseAmount('(0.00)'), 0)).toBe(true);
  });

  test('handles currency symbols, trailing currency codes, and South Asian comma grouping', () => {
    expect(parseAmount('$1,250.75')).toBe(125075);
    expect(parseAmount('12,500.00 BDT')).toBe(1250000);
    expect(parseAmount('1,25,000.00')).toBe(12500000);
  });

  test('handles BDT, Tk, Tk., ৳, USD, $ before or after number, in parentheses or not', () => {
    expect(parseAmount('Tk 4,830.00')).toBe(483000);
    expect(parseAmount('Tk. 4,830.00')).toBe(483000);
    expect(parseAmount('tk 4,830.00')).toBe(483000);
    expect(parseAmount('৳4,830.00')).toBe(483000);
    expect(parseAmount('(BDT) 5,750.00')).toBe(575000);
    expect(parseAmount('5,750.00 (BDT)')).toBe(575000);
    expect(parseAmount('4,830.00 Tk')).toBe(483000);
    expect(parseAmount('4,830.00 Tk.')).toBe(483000);
    expect(parseAmount('USD 1,200.00')).toBe(120000);
    expect(parseAmount('(BDT) (5,750.00)')).toBe(-575000);
  });

  test('parses Indian/lakh grouping and Dr/Cr suffixes', () => {
    expect(parseAmount('12,84,350.00 Dr')).toBe(128435000);
    expect(parseAmount('12,84,350.00 Dr.')).toBe(128435000);
    expect(parseAmount('1,23,45,678.90')).toBe(1234567890);
    expect(parseAmount('54,200.00 Cr')).toBe(5420000);
    expect(parseAmount('54,200.00 Cr.')).toBe(5420000);
    expect(parseAmount('BDT 12,84,350.00 Dr')).toBe(128435000);
    expect(parseAmount('12,84,350.00Dr')).toBe(128435000);

    const tokens = scanMoneyTokens('Grand Total: 12,84,350.00 Dr | Credit: 54,200.00 Cr. | Large: 1,23,45,678.90');
    expect(tokens.map((t) => t.minor)).toEqual([128435000, 5420000, 1234567890]);
    expect(tokens[0].raw).toBe('12,84,350.00 Dr');
    expect(tokens[1].raw).toBe('54,200.00 Cr.');
  });

  test('returns null for non-numeric or malformed inputs', () => {
    expect(parseAmount('abc')).toBeNull();
    expect(parseAmount('')).toBeNull();
    expect(parseAmount('   ')).toBeNull();
    expect(parseAmount('12.34.56')).toBeNull();
    expect(parseAmount('(-1,250.00)')).toBeNull();
  });
});

describe('parseDate', () => {
  test('parses ISO dates unambiguously', () => {
    expect(parseDate('2026-11-05', 'DMY')).toEqual({ iso: '2026-11-05', ambiguous: false });
    expect(parseDate('2026-11-05', 'MDY')).toEqual({ iso: '2026-11-05', ambiguous: false });
  });

  test('parses ambiguous numeric dates according to DateOrder', () => {
    expect(parseDate('05/11/2026', 'DMY')).toEqual({ iso: '2026-11-05', ambiguous: true });
    expect(parseDate('05/11/2026', 'MDY')).toEqual({ iso: '2026-05-11', ambiguous: true });
    expect(parseDate('05-11-2026', 'DMY')).toEqual({ iso: '2026-11-05', ambiguous: true });
  });

  test('marks equal day and month numeric dates as unambiguous', () => {
    expect(parseDate('05/05/2026', 'DMY')).toEqual({ iso: '2026-05-05', ambiguous: false });
    expect(parseDate('05/05/2026', 'MDY')).toEqual({ iso: '2026-05-05', ambiguous: false });
  });

  test('parses unambiguous numeric dates where one part exceeds 12', () => {
    expect(parseDate('25/11/2026', 'DMY')).toEqual({ iso: '2026-11-25', ambiguous: false });
    expect(parseDate('11/25/2026', 'MDY')).toEqual({ iso: '2026-11-25', ambiguous: false });
  });

  test('parses named-month dates unambiguously', () => {
    expect(parseDate('5 Nov 2026', 'DMY')).toEqual({ iso: '2026-11-05', ambiguous: false });
    expect(parseDate('Nov 5, 2026', 'DMY')).toEqual({ iso: '2026-11-05', ambiguous: false });
    expect(parseDate('Nov 5, 2026', 'MDY')).toEqual({ iso: '2026-11-05', ambiguous: false });
    expect(parseDate('05-November-2026', 'DMY')).toEqual({ iso: '2026-11-05', ambiguous: false });
  });

  test('parses hyphenated named-month, dotted numeric, full month, and slash ISO dates', () => {
    expect(parseDate('19-Mar-2026', 'DMY')).toEqual({ iso: '2026-03-19', ambiguous: false });
    expect(parseDate('19 Mar 2026', 'DMY')).toEqual({ iso: '2026-03-19', ambiguous: false });
    expect(parseDate('12.05.2026', 'DMY')).toEqual({ iso: '2026-05-12', ambiguous: true });
    expect(parseDate('12.05.2026', 'MDY')).toEqual({ iso: '2026-12-05', ambiguous: true });
    expect(parseDate('25.05.2026', 'DMY')).toEqual({ iso: '2026-05-25', ambiguous: false });
    expect(parseDate('March 19, 2026', 'DMY')).toEqual({ iso: '2026-03-19', ambiguous: false });
    expect(parseDate('2026/03/19', 'DMY')).toEqual({ iso: '2026-03-19', ambiguous: false });
  });

  test('parses 2-digit year dates using referenceYear century', () => {
    expect(parseDate('28-Aug-26', 'DMY')).toEqual({ iso: '2026-08-28', ambiguous: false });
    expect(parseDate('28 Aug 26', 'DMY')).toEqual({ iso: '2026-08-28', ambiguous: false });
    expect(parseDate('28/08/26', 'DMY')).toEqual({ iso: '2026-08-28', ambiguous: false });
    expect(parseDate('28.08.26', 'DMY')).toEqual({ iso: '2026-08-28', ambiguous: false });
    expect(parseDate('Aug 28, 26', 'MDY')).toEqual({ iso: '2026-08-28', ambiguous: false });
    expect(parseDate('05/11/26', 'DMY', 2026)).toEqual({ iso: '2026-11-05', ambiguous: true });
    expect(parseDate('28-Aug-99', 'DMY', 2026)).toEqual({ iso: '1999-08-28', ambiguous: false });
  });

  test('validates calendar dates including leap years', () => {
    expect(parseDate('31/02/2026', 'DMY')).toBeNull();
    expect(parseDate('29/02/2026', 'DMY')).toBeNull();
    expect(parseDate('29/02/2024', 'DMY')).toEqual({ iso: '2024-02-29', ambiguous: false });
    expect(parseDate('2026-02-30', 'DMY')).toBeNull();
    expect(parseDate('not a date', 'DMY')).toBeNull();
  });
  test("parses dates with apostrophe 2-digit years (5th Jan '26, 2nd Mar '26)", () => {
    expect(parseDate("5th Jan '26", "DMY", 2026)).toEqual({ iso: "2026-01-05", ambiguous: false });
    expect(parseDate("2nd Mar '26", "DMY", 2026)).toEqual({ iso: "2026-03-02", ambiguous: false });
    expect(parseDate("5th Jan ’26", "DMY", 2026)).toEqual({ iso: "2026-01-05", ambiguous: false });
    expect(parseDate("Jan 5th, '26", "MDY", 2026)).toEqual({ iso: "2026-01-05", ambiguous: false });
  });
});

describe('normalizeDocNumber', () => {
  test('strips whitespace, punctuation, and leading No. prefix and uppercases', () => {
    expect(normalizeDocNumber(' inv-1001 ')).toBe('INV1001');
    expect(normalizeDocNumber('INV 1001')).toBe('INV1001');
    expect(normalizeDocNumber('No. 1001')).toBe('1001');
    expect(normalizeDocNumber('#1001')).toBe('1001');
    expect(normalizeDocNumber('INV/2026/001')).toBe('INV2026001');
  });
});

describe('stripJiraDuplicateSuffix', () => {
  test('strips Jira UUID duplicate suffix before file extension', () => {
    expect(
      stripJiraDuplicateSuffix('invoice-text (2bfc3820-4cd7-4935-ab7f-e9b3fbe03050).pdf')
    ).toBe('invoice-text.pdf');
    expect(
      stripJiraDuplicateSuffix('invoice-text (2BFC3820-4CD7-4935-AB7F-E9B3FBE03050).pdf')
    ).toBe('invoice-text.pdf');
    expect(
      stripJiraDuplicateSuffix('invoice-text (2bfc3820-4cd7-4935-ab7f-e9b3fbe03050)')
    ).toBe('invoice-text');
  });

  test('leaves non-UUID parentheticals unchanged', () => {
    expect(stripJiraDuplicateSuffix('Q4 (final).pdf')).toBe('Q4 (final).pdf');
    expect(stripJiraDuplicateSuffix('invoice (1).pdf')).toBe('invoice (1).pdf');
  });
});
