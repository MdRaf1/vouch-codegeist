import { describe, expect, test } from 'vitest';
import { runSampleChecks } from '../../src/domain/checks';
import type { FileRecord, RequestMeta, SampleLine, Settings } from '../../src/domain/types';
import { vouchDocs, type DocEvidence } from '../../src/domain/vouch';

const baseSettings: Settings = {
  projectKey: 'VCH',
  serviceDeskId: '1',
  requestTypeId: '10',
  entityName: 'Acme Corp',
  periodStart: '2026-01-01',
  periodEnd: '2026-12-31',
  currency: 'BDT',
  amountToleranceMinor: 0,
  dateOrder: 'DMY',
  statusMap: {},
};

function makeMeta(sampleLines: SampleLine[]): RequestMeta {
  return {
    issueKey: 'VCH-1',
    ref: 'REV-01',
    area: 'Revenue',
    kind: 'sample',
    title: 'Revenue sample',
    sampleLines,
    status: 'requested',
  };
}

function makeActiveFile(
  attachmentId: string,
  displayName: string,
  overrides: Partial<FileRecord> = {}
): FileRecord {
  return {
    attachmentId,
    issueKey: 'VCH-1',
    displayName,
    sha256: `hash-${attachmentId}`,
    mime: 'application/pdf',
    size: 2048,
    state: 'active',
    uploadedAt: '2026-12-11T00:00:00.000Z',
    parse: {
      pageCount: 1,
      scannedPages: [],
      docs: [],
      parsedAt: '2026-12-11T00:00:00.000Z',
    },
    ...overrides,
  };
}

describe('vouchDocs — synthetic unseen invoice layouts', () => {
  test('pattern (a): stacked label/value mismatch ("Amount due"\\n"BDT 19,230.00") vs ledger 19,320.00 -> Linked FAIL', () => {
    const lines: SampleLine[] = [
      { id: 'L1', docNumber: 'INV-2026-001', date: '2026-08-28', amountMinor: 1932000 },
    ];
    const page = [
      'TAX INVOICE',
      'INV-2026-001',
      'Date: 28-Aug-26',
      'Subtotal 16,721.74',
      'VAT 15% 2,508.26',
      'Amount due',
      'BDT 19,230.00',
    ].join('\n');

    const docs = vouchDocs([page], [], lines, baseSettings);
    expect(docs).toHaveLength(1);
    expect(docs[0].lineId).toBe('L1');
    expect(docs[0].amount).toEqual({ status: 'mismatch', foundMinor: 1923000 });
    expect(docs[0].date).toEqual({ status: 'confirmed', foundIso: '2026-08-28' });
    expect(docs[0].readable).toBe(true);

    const file = makeActiveFile('att-1', 'inv-001.pdf');
    const out = runSampleChecks(makeMeta(lines), [file], baseSettings, { 'att-1': docs });
    const linked = out.results.find((r) => r.check === 'linked')!;
    expect(linked.verdict).toBe('fail');
    expect(linked.reasons.some((r) => r.code === 'AMOUNT_MISMATCH' && r.audience === 'both')).toBe(true);
    expect(out.lines[0].status).toBe('mismatch');
    expect(out.overall).toBe('fail');
  });

  test('pattern (b) & (d): ERP header row ("Invoice No.  Dated"\\n"INV-2026-012  28-Aug-26") -> linked + amount confirmed + date confirmed', () => {
    const lines: SampleLine[] = [
      { id: 'L1', docNumber: 'INV-2026-012', date: '2026-08-28', amountMinor: 5420000 },
    ];
    const page = [
      'COMMERCIAL INVOICE',
      'Invoice No.  Dated',
      'INV-2026-012  28-Aug-26',
      'Consulting Services   BDT 54,200.00',
    ].join('\n');

    const docs = vouchDocs([page], [], lines, baseSettings);
    expect(docs).toHaveLength(1);
    expect(docs[0]).toEqual<DocEvidence>({
      pages: [1],
      lineId: 'L1',
      amount: { status: 'confirmed', foundMinor: 5420000 },
      date: { status: 'confirmed', foundIso: '2026-08-28' },
      otherDocNumbers: [],
      readable: true,
    });
  });

  test('pattern (c): "Total  75 Nos  Tk 12,650.00" -> amount confirmed (1265000, 75 ignored)', () => {
    const lines: SampleLine[] = [
      { id: 'L1', docNumber: 'BILL-101', date: '2026-05-12', amountMinor: 1265000 },
    ];
    const page = [
      'BILL',
      'BILL-101',
      '12.05.26',
      'Total  75 Nos  Tk 12,650.00',
    ].join('\n');

    const docs = vouchDocs([page], [], lines, baseSettings);
    expect(docs).toHaveLength(1);
    expect(docs[0].lineId).toBe('L1');
    expect(docs[0].amount).toEqual({ status: 'confirmed', foundMinor: 1265000 });
    expect(docs[0].date).toEqual({ status: 'confirmed', foundIso: '2026-05-12' });
  });

  test('pattern (c) mismatch: "Total  75 Nos  Tk 12,650.00" vs ledger 13,000.00 -> mismatch 1265000 (75 ignored)', () => {
    const lines: SampleLine[] = [
      { id: 'L1', docNumber: 'BILL-101', date: '2026-05-12', amountMinor: 1300000 },
    ];
    const page = [
      'BILL',
      'BILL-101',
      '12-May-26',
      'Total  75 Nos  Tk 12,650.00',
    ].join('\n');

    const docs = vouchDocs([page], [], lines, baseSettings);
    expect(docs[0].amount).toEqual({ status: 'mismatch', foundMinor: 1265000 });
  });

  test('token boundaries: INV-2026-0125 does NOT link to INV-2026-012', () => {
    const lines: SampleLine[] = [
      { id: 'L1', docNumber: 'INV-2026-012', date: '2026-08-28', amountMinor: 5420000 },
    ];
    const page = [
      'TAX INVOICE',
      'Invoice No: INV-2026-0125',
      'Date: 28-Aug-26',
      'Grand Total: BDT 54,200.00',
    ].join('\n');

    const docs = vouchDocs([page], [], lines, baseSettings);
    expect(docs).toHaveLength(1);
    expect(docs[0].lineId).toBeNull();
    expect(docs[0].readable).toBe(true);
    expect(docs[0].otherDocNumbers).toContain('INV-2026-0125');
  });

  test('unreadable non-scan page: no doc numbers and no money tokens -> readable false, uncertainty rule, NO Withdraw/UNMATCHED_DOC', () => {
    const lines: SampleLine[] = [
      { id: 'L1', docNumber: 'INV-2026-012', date: '2026-08-28', amountMinor: 5420000 },
    ];
    const page = [
      'Acme Logistics Ltd.',
      'Dhaka, Bangladesh',
      'Thank you for your continued partnership.',
    ].join('\n');

    const docs = vouchDocs([page], [], lines, baseSettings);
    expect(docs).toHaveLength(1);
    expect(docs[0].lineId).toBeNull();
    expect(docs[0].readable).toBe(false);
    expect(docs[0].otherDocNumbers).toEqual([]);

    const file = makeActiveFile('att-1', 'garbled.pdf');
    const out = runSampleChecks(makeMeta(lines), [file], baseSettings, { 'att-1': docs });
    const complete = out.results.find((r) => r.check === 'complete')!;
    expect(complete.verdict).toBe('review');
    expect(complete.reasons.some((r) => r.code === 'NOT_FOUND_YET')).toBe(true);
    const unreadableReason = complete.reasons.find((r) => r.code === 'UNREADABLE_FILE');
    expect(unreadableReason).toBeDefined();
    expect(unreadableReason?.audience).toBe('client');
    expect(unreadableReason?.message).toBe("We couldn't read garbled.pdf. The auditor will check it.");
    expect(out.lines[0].status).toBe('unknown');
    expect(out.warnings.some((w) => w.code === 'UNMATCHED_DOC')).toBe(false);
    const allText = [...out.warnings, ...out.results.flatMap((r) => r.reasons)]
      .map((r) => r.message)
      .join('\n');
    expect(allText).not.toMatch(/withdraw/i);
  });

  test('merged PDF groups continuation pages and separates scanned pages as readable: false', () => {
    const lines: SampleLine[] = [
      { id: 'L1', docNumber: 'INV-2026-012', date: '2026-08-28', amountMinor: 5420000 },
      { id: 'L2', docNumber: 'INV-2026-013', date: '2026-09-01', amountMinor: 1000000 },
    ];
    const pages = [
      'TAX INVOICE\nINV-2026-012\nDate: 28-Aug-26\nPage 1 of 2\nItem A  20,000.00',
      'Page 2 of 2\nItem B  34,200.00\nGrand Total  BDT 54,200.00',
      '', // scanned page 3
      'TAX INVOICE\nINV-2026-013\nDate: 01-Sep-26\nTotal: 10,000.00',
    ];

    const docs = vouchDocs(pages, [3], lines, baseSettings);
    expect(docs).toHaveLength(3);
    expect(docs[0].pages).toEqual([1, 2]);
    expect(docs[0].lineId).toBe('L1');
    expect(docs[0].amount).toEqual({ status: 'confirmed', foundMinor: 5420000 });
    expect(docs[1]).toEqual<DocEvidence>({
      pages: [3],
      lineId: null,
      amount: { status: 'unread', foundMinor: null },
      date: { status: 'unread', foundIso: null },
      otherDocNumbers: [],
      readable: false,
    });
    expect(docs[2].pages).toEqual([4]);
    expect(docs[2].lineId).toBe('L2');
    expect(docs[2].amount).toEqual({ status: 'confirmed', foundMinor: 1000000 });
  });

  test('amount unread when neither ledger amount nor labelled total is present -> Linked review (auditor), line unverified', () => {
    const lines: SampleLine[] = [
      { id: 'L1', docNumber: 'INV-2026-012', date: '2026-08-28', amountMinor: 5420000 },
    ];
    const page = 'INVOICE\nINV-2026-012\nDate: 28-Aug-26\nSubtotal: 45,000.00\nVAT: 6,750.00';

    const docs = vouchDocs([page], [], lines, baseSettings);
    expect(docs[0].amount).toEqual({ status: 'unread', foundMinor: null });

    const file = makeActiveFile('att-1', 'inv-012.pdf');
    const out = runSampleChecks(makeMeta(lines), [file], baseSettings, { 'att-1': docs });
    const linked = out.results.find((r) => r.check === 'linked')!;
    expect(linked.verdict).toBe('review');
    expect(linked.reasons).toHaveLength(1);
    expect(linked.reasons[0].code).toBe('AMOUNT_UNREAD');
    expect(linked.reasons[0].audience).toBe('auditor');
    expect(out.lines[0].status).toBe('unverified');
  });

  test('date unread triggers DATE_UNREAD review; unambiguous labelled invoice date mismatch fails; Due Date ignored', () => {
    const lines: SampleLine[] = [
      { id: 'L1', docNumber: 'INV-2026-012', date: '2026-08-28', amountMinor: 5420000 },
    ];

    // Only a Due Date present (different from ledger date) -> date unread -> review (DATE_UNREAD), not DATE_MISMATCH
    const dueOnlyPage = 'INVOICE\nINV-2026-012\nDue Date: 28-Sep-26\nTotal: 54,200.00';
    const dueDocs = vouchDocs([dueOnlyPage], [], lines, baseSettings);
    expect(dueDocs[0].date).toEqual({ status: 'unread', foundIso: null });
    const reviewOut = runSampleChecks(
      makeMeta(lines),
      [makeActiveFile('att-1', 'due.pdf')],
      baseSettings,
      { 'att-1': dueDocs }
    );
    expect(reviewOut.overall).toBe('review');
    expect(reviewOut.results.find((r) => r.check === 'linked')!.reasons[0].code).toBe('DATE_UNREAD');

    // Unambiguous Invoice Date differs -> DATE_MISMATCH fail
    const wrongDatePage = 'INVOICE\nINV-2026-012\nInvoice Date: 15-Aug-26\nTotal: 54,200.00';
    const wrongDocs = vouchDocs([wrongDatePage], [], lines, baseSettings);
    expect(wrongDocs[0].date).toEqual({ status: 'mismatch', foundIso: '2026-08-15' });
    const failOut = runSampleChecks(
      makeMeta(lines),
      [makeActiveFile('att-2', 'wrong-date.pdf')],
      baseSettings,
      { 'att-2': wrongDocs }
    );
    expect(failOut.overall).toBe('fail');
    expect(failOut.results.find((r) => r.check === 'linked')!.reasons[0].code).toBe('DATE_MISMATCH');
  });

  test('unmatched readable doc with otherDocNumbers emits UNMATCHED_DOC warning', () => {
    const lines: SampleLine[] = [
      { id: 'L1', docNumber: 'INV-2026-012', date: '2026-08-28', amountMinor: 5420000 },
    ];
    const page = 'TAX INVOICE\nInvoice No: INV-2026-999\nTotal: 10,000.00';
    const docs = vouchDocs([page], [], lines, baseSettings);
    const out = runSampleChecks(
      makeMeta(lines),
      [makeActiveFile('att-1', 'wrong.pdf')],
      baseSettings,
      { 'att-1': docs }
    );
    expect(out.warnings.some((w) => w.code === 'UNMATCHED_DOC')).toBe(true);
  });

  test('table column header ending in Total does not trigger stacked-label lookahead', () => {
    const lines: SampleLine[] = [
      { id: 'L1', docNumber: 'INV-2026-012', date: '2026-08-28', amountMinor: 5420000 },
    ];
    const page = [
      'TAX INVOICE',
      'INV-2026-012',
      'Date: 28-Aug-26',
      'Description   Qty   Unit Price   Total',
      'Consulting    2     10,000.00    20,000.00',
      'Support       1     15,000.00    15,000.00',
    ].join('\n');

    const docs = vouchDocs([page], [], lines, baseSettings);
    expect(docs).toHaveLength(1);
    expect(docs[0].lineId).toBe('L1');
    expect(docs[0].amount).toEqual({ status: 'unread', foundMinor: null });
  });

  test('no-space currency prefixes (BDT54,200.00 and Tk.12,650.00) are not corrupted by masking', () => {
    const lines1: SampleLine[] = [
      { id: 'L1', docNumber: 'INV-2026-012', date: '2026-08-28', amountMinor: 5420000 },
    ];
    const page1 = 'INVOICE\nINV-2026-012\nDate: 28-Aug-26\nGrand Total: BDT54,200.00';
    const docs1 = vouchDocs([page1], [], lines1, baseSettings);
    expect(docs1[0].amount).toEqual({ status: 'confirmed', foundMinor: 5420000 });

    const lines2: SampleLine[] = [
      { id: 'L2', docNumber: 'BILL-101', date: '2026-05-12', amountMinor: 1265000 },
    ];
    const page2 = 'BILL\nBILL-101\nDate: 12-May-26\nTotal: Tk.12,650.00';
    const docs2 = vouchDocs([page2], [], lines2, baseSettings);
    expect(docs2[0].amount).toEqual({ status: 'confirmed', foundMinor: 1265000 });

    // Also ensure glued currency amounts on unmatched pages are not misclassified as otherDocNumbers
    const unmatchedPage = 'STATEMENT\nBalance BDT54,200.00\nPaid Tk.12,650.00';
    const unmatchedDocs = vouchDocs([unmatchedPage], [], lines1, baseSettings);
    expect(unmatchedDocs[0].otherDocNumbers).toEqual([]);
  });

  test("reads Departure date on hotel folio and flags DATE_MISMATCH", () => {
    const lines: SampleLine[] = [
      { id: "HF-01", docNumber: "FOLIO-884", date: "2026-11-02", amountMinor: 420000 },
    ];
    const page = [
      "GRAND HOTEL FOLIO",
      "Document No: FOLIO-884",
      "Departure: 20-11-2026",
      "Total Due: 4,200.00",
    ].join("\n");
    const docs = vouchDocs([page], [], lines, baseSettings);
    expect(docs[0].lineId).toBe("HF-01");
    expect(docs[0].date).toEqual({ status: "mismatch", foundIso: "2026-11-20" });
  });

  test("matches multi-spaced and lowercase document numbers against hyphenated ledger number", () => {
    const lines: SampleLine[] = [
      { id: "S-1", docNumber: "INV-2026-0915", date: "2026-09-15", amountMinor: 450000 },
    ];
    const spacedPage = "TAX INVOICE\nInvoice No: INV 2026 0915\nDate: 15/09/2026\nTotal: 4,500.00";
    const spacedDocs = vouchDocs([spacedPage], [], lines, baseSettings);
    expect(spacedDocs[0].lineId).toBe("S-1");
    expect(spacedDocs[0].amount).toEqual({ status: "confirmed", foundMinor: 450000 });
    expect(spacedDocs[0].date).toEqual({ status: "confirmed", foundIso: "2026-09-15" });

    const lowerPage = "TAX INVOICE\nRef: inv-2026-0915\nDate: 15/09/2026\nTotal: 4,500.00";
    const lowerDocs = vouchDocs([lowerPage], [], lines, baseSettings);
    expect(lowerDocs[0].lineId).toBe("S-1");
    expect(lowerDocs[0].amount).toEqual({ status: "confirmed", foundMinor: 450000 });
  });


  test("confirms credit memo with Credit amount Cr against negative ledger amount", () => {
    const lines: SampleLine[] = [
      { id: "CM-1", docNumber: "CN-2026-0041", date: "2026-10-12", amountMinor: -150000 },
    ];
    const page = [
      "CREDIT MEMO",
      "Credit Note No: CN-2026-0041",
      "Date: 12/10/2026",
      "Credit amount 1,500.00 Cr",
    ].join("\n");
    const docs = vouchDocs([page], [], lines, baseSettings);
    expect(docs[0].lineId).toBe("CM-1");
    expect(docs[0].amount).toEqual({ status: "confirmed", foundMinor: -150000 });
    expect(docs[0].date).toEqual({ status: "confirmed", foundIso: "2026-10-12" });
  });

  test("extracts Net value as strong total and detects mismatch against ledger", () => {
    const lines: SampleLine[] = [
      { id: "NV-1", docNumber: "INV-2026-0881", date: "2026-11-05", amountMinor: 12450000 },
    ];
    const page = [
      "TAX INVOICE",
      "Invoice No: INV-2026-0881",
      "Date: 05/11/2026",
      "Net value 1,42,500.00",
    ].join("\n");
    const docs = vouchDocs([page], [], lines, baseSettings);
    expect(docs[0].lineId).toBe("NV-1");
    expect(docs[0].amount).toEqual({ status: "mismatch", foundMinor: 14250000 });
  });
});
