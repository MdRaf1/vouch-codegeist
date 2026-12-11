import { describe, expect, test } from 'vitest';
import { parseRequestList } from '../../src/domain/importParse';

describe('parseRequestList', () => {
  test('parses TSV pasted from Excel with quoted multi-line cells', () => {
    const tsv = [
      'Ref\tAudit Area\tType\tDescription\tDue Date\tOwner',
      'PBC-01\tRevenue\tsample\t"Sales invoices\nfor Q4 cutoff"\t31/12/2026\tAlice',
      'PBC-02\t"Cash &\nBank"\tdocument\t"Bank statements (""Main"")"\t15/01/2027\tBob',
    ].join('\r\n');

    const result = parseRequestList(tsv, 'DMY');
    expect(result.errors).toEqual([]);
    expect(result.requests).toHaveLength(2);
    expect(result.requests[0]).toMatchObject({
      row: 2,
      ref: 'PBC-01',
      area: 'Revenue',
      kind: 'sample',
      title: 'Sales invoices\nfor Q4 cutoff',
      dueDate: '2026-12-31',
      owner: 'Alice',
    });
    expect(result.requests[1]).toMatchObject({
      row: 3,
      ref: 'PBC-02',
      area: 'Cash &\nBank',
      kind: 'document',
      title: 'Bank statements ("Main")',
      dueDate: '2027-01-15',
      owner: 'Bob',
    });
  });

  test('matches case-insensitive headers and synonyms including Due Date', () => {
    const csv = [
      'PBC,Audit Area,Type,Request,Due Date,Owner,As At,Trial Balance,Account Ref,Period Start,Period End,Monthly,Line ID,Doc Number,Date,Amount,Counterparty',
      'PBC-10,Receivables,schedule,AR aging schedule,31/12/2026,Carol,31/12/2026,"1,234.50",,,,,,,,,',
      'PBC-11,Cash,document,Monthly bank statements,31/12/2026,Dave,,,ACCT-01,01/01/2026,31/12/2026,yes,,,,,',
      'PBC-12,Revenue,sample,Revenue cutoff sample,31/12/2026,Eve,,,,,,,,,,,',
      'PBC-12,,line,,,,,,,,,,S-01,INV-1001,15/12/2026,"(1,234.50)",Acme Ltd',
    ].join('\n');

    const result = parseRequestList(csv, 'DMY');
    expect(result.errors).toEqual([]);
    expect(result.requests).toHaveLength(3);
    expect(result.requests[0]).toMatchObject({
      ref: 'PBC-10',
      area: 'Receivables',
      kind: 'schedule',
      title: 'AR aging schedule',
      dueDate: '2026-12-31',
      owner: 'Carol',
      schedule: { asAt: '2026-12-31', tbAmountMinor: 123450 },
    });
    expect(result.requests[1]).toMatchObject({
      ref: 'PBC-11',
      area: 'Cash',
      kind: 'document',
      title: 'Monthly bank statements',
      dueDate: '2026-12-31',
      owner: 'Dave',
      document: {
        accountRef: 'ACCT-01',
        periodStart: '2026-01-01',
        periodEnd: '2026-12-31',
        monthly: true,
      },
    });
    expect(result.lines).toHaveLength(1);
    expect(result.lines[0]).toMatchObject({
      ref: 'PBC-12',
      id: 'S-01',
      docNumber: 'INV-1001',
      date: '2026-12-15',
      amountMinor: -123450,
      counterparty: 'Acme Ltd',
    });
  });

  test('parses positive and negative parenthesized amounts and respects DateOrder', () => {
    const tsv = [
      'ref\tkind\ttitle\tline\tdoc_number\tdate\tamount',
      'PBC-01\tsample\tSales sample\t\t\t\t',
      'PBC-01\tline\t\tL-1\tINV-1\t03/04/2026\t1,234.50',
      'PBC-01\tline\t\tL-2\tINV-2\t03/04/2026\t(1,234.50)',
    ].join('\n');

    const dmy = parseRequestList(tsv, 'DMY');
    expect(dmy.errors).toEqual([]);
    expect(dmy.lines[0].date).toBe('2026-04-03');
    expect(dmy.lines[0].amountMinor).toBe(123450);
    expect(dmy.lines[1].amountMinor).toBe(-123450);

    const mdy = parseRequestList(tsv, 'MDY');
    expect(mdy.errors).toEqual([]);
    expect(mdy.lines[0].date).toBe('2026-03-04');
  });

  test('ignores trailing empty lines', () => {
    const tsv = [
      'ref\tarea\tkind\ttitle',
      'PBC-01\tCash\tdocument\tBank statement',
      '',
      '\t\t\t',
      '',
    ].join('\n');

    const result = parseRequestList(tsv, 'DMY');
    expect(result.errors).toEqual([]);
    expect(result.requests).toHaveLength(1);
  });

  test('reports exact error message for unknown kind with 1-based row number', () => {
    const tsv = [
      'ref\tarea\tkind\ttitle',
      'PBC-01\tCash\tdocument\tDoc 1',
      'PBC-02\tCash\tdocument\tDoc 2',
      'PBC-03\tCash\tdocument\tDoc 3',
      'PBC-04\tCash\tdocument\tDoc 4',
      'PBC-05\tCash\tdocument\tDoc 5',
      'PBC-06\tCash\tinvalid_kind\tDoc 6',
    ].join('\n');

    const result = parseRequestList(tsv, 'DMY');
    expect(result.errors).toContainEqual({
      row: 7,
      message: 'Row 7: kind must be sample, schedule, document or line',
    });
  });

  test('reports error when a line row references a non-existent parent ref', () => {
    const tsv = [
      'ref\tkind\ttitle\tline\tdoc_number\tdate\tamount',
      'PBC-01\tsample\tSales sample\t\t\t\t',
      'PBC-99\tline\t\tS-01\tINV-99\t31/12/2026\t500.00',
    ].join('\n');

    const result = parseRequestList(tsv, 'DMY');
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].row).toBe(3);
    expect(result.errors[0].message).toContain('PBC-99');
  });

  test('validates required fields and duplicate request refs', () => {
    const tsv = [
      'ref\tkind\ttitle\tdoc_number\tdate\tamount',
      'PBC-01\tsample\tFirst\t\t\t',
      'PBC-01\tsample\tDuplicate\t\t\t',
      'PBC-02\tsample\t\t\t\t',
      'PBC-01\tline\t\t\tbad-date\tnot-a-number',
    ].join('\n');

    const result = parseRequestList(tsv, 'DMY');
    expect(result.errors.some((e) => e.row === 3 && /duplicate/i.test(e.message))).toBe(true);
    expect(result.errors.some((e) => e.row === 4 && /title/i.test(e.message))).toBe(true);
    expect(result.errors.some((e) => e.row === 5 && /doc_number/i.test(e.message))).toBe(true);
    expect(result.errors.some((e) => e.row === 5 && /date/i.test(e.message))).toBe(true);
    expect(result.errors.some((e) => e.row === 5 && /amount/i.test(e.message))).toBe(true);
  });

  test('returns empty result for blank input', () => {
    const result = parseRequestList('   \n\t\n  ', 'DMY');
    expect(result).toEqual({ requests: [], lines: [], errors: [] });
  });
});
