import { describe, expect, test } from 'vitest';
import type { CheckRun, FileRecord, RequestMeta, SampleLine, VouchStatus } from '../../src/domain/types';
import { formatDisplayDateTime } from '../../src/domain/messages';
import {
  ACCEPTED_NOTICE,
  formatLastChecked,
  formatPortalFileCount,
  normalizePortalView,
  toPortalView,
} from '../../src/frontend/viewModel';

function makeSampleLines(count: number): SampleLine[] {
  return Array.from({ length: count }, (_, idx) => {
    const n = String(idx + 1).padStart(2, '0');
    return {
      id: `S-${n}`,
      docNumber: `INV-10${n}`,
      date: `2026-01-${String(idx + 1).padStart(2, '0')}`,
      amountMinor: (idx + 1) * 10000,
      counterparty: `Vendor ${n}`,
    };
  });
}

function makeMeta(overrides: Partial<RequestMeta> = {}): RequestMeta {
  return {
    issueKey: 'VCH-10',
    ref: 'PBC-01',
    area: 'Revenue',
    kind: 'sample',
    title: 'Sales sample',
    sampleLines: makeSampleLines(10),
    status: 'requested',
    ...overrides,
  };
}

function makeFile(overrides: Partial<FileRecord> = {}): FileRecord {
  return {
    attachmentId: 'att-1',
    issueKey: 'VCH-10',
    displayName: 'invoices.pdf',
    sha256: 'abc123',
    mime: 'application/pdf',
    size: 12345,
    state: 'active',
    uploadedAt: '2026-12-10T01:00:00.000Z',
    parse: {
      pageCount: 7,
      scannedPages: [],
      docs: [],
      parsedAt: '2026-12-10T01:00:05.000Z',
    },
    ...overrides,
  };
}

describe('toPortalView', () => {
  test('returns "No files yet. Reply to this request with your files." when no run and no active files', () => {
    const view = toPortalView(makeMeta(), [], null);
    expect(view.emptyMessage).toBe('No files yet. Reply to this request with your files.');
    expect(view.lastCheckedAt).toBeNull();
    expect(view.statusLabel).toBe('Requested');
  });

  test('returns "Checking your files…" when no run but active files exist', () => {
    const view = toPortalView(makeMeta(), [makeFile()], null);
    expect(view.emptyMessage).toBe('Checking your files…');
    expect(view.files).toHaveLength(1);
    expect(view.files[0]).toMatchObject({
      attachmentId: 'att-1',
      name: 'invoices.pdf',
      pages: 7,
    });
  });

  test('separates withdrawn files into withdrawnFiles while keeping active empty state', () => {
    const view = toPortalView(makeMeta(), [makeFile({ state: 'withdrawn' })], null);
    expect(view.emptyMessage).toBe('No files yet. Reply to this request with your files.');
    expect(view.files).toEqual([]);
    expect(view.withdrawnFiles).toEqual([
      {
        attachmentId: 'att-1',
        name: 'invoices.pdf',
        pages: 7,
        state: 'withdrawn',
      },
    ]);
  });

  test('exposes changedAfterSubmit notice only when status is requested and flag is set', () => {
    const withNotice = toPortalView(
      makeMeta({ status: 'requested', changedAfterSubmit: true }),
      [],
      null
    );
    expect(withNotice.changedAfterSubmit).toBe(true);
    expect(withNotice.notice).toBe(
      'You changed files after submitting. Press Submit for review again.'
    );

    const withoutNotice = toPortalView(makeMeta({ status: 'requested' }), [], null);
    expect(withoutNotice.changedAfterSubmit).toBe(false);
    expect(withoutNotice.notice).toBeNull();
  });

  test('maps a 7/10 matched run to checklist rows S-01..S-10 with labels and warnings beneath', () => {
    const meta = makeMeta({ status: 'needs_changes' });
    const run: CheckRun = {
      id: 'run-1',
      issueKey: 'VCH-10',
      seq: 1,
      trigger: 'upload',
      at: '2026-12-10T02:00:00.000Z',
      ruleVersion: '1.0',
      files: [{ attachmentId: 'att-1', sha256: 'abc123', state: 'active' }],
      lines: [
        { lineId: 'S-01', status: 'matched' },
        { lineId: 'S-02', status: 'matched' },
        { lineId: 'S-03', status: 'matched' },
        { lineId: 'S-04', status: 'matched' },
        { lineId: 'S-05', status: 'matched' },
        { lineId: 'S-06', status: 'matched' },
        { lineId: 'S-07', status: 'matched' },
        { lineId: 'S-08', status: 'mismatch' },
        { lineId: 'S-09', status: 'unknown' },
        { lineId: 'S-10', status: 'missing' },
      ],
      results: [
        {
          check: 'linked',
          verdict: 'fail',
          reasons: [
            {
              code: 'AMOUNT_MISMATCH',
              lineId: 'S-08',
              message: 'INV-1008 shows 850.00, but the ledger records 800.00 for S-08.',
              audience: 'both',
            },
            {
              code: 'INTERNAL_AUDIT_NOTE',
              message: 'Auditor-only note should not appear in portal.',
              audience: 'auditor',
            },
          ],
        },
        {
          check: 'complete',
          verdict: 'fail',
          reasons: [
            {
              code: 'MISSING_LINES',
              message: '7 of 10 received. Missing: S-10.',
              audience: 'both',
            },
            {
              code: 'SCANNED_PDF',
              message: 'scan.pdf is a scan. Upload the original export or a text-searchable PDF.',
              audience: 'client',
            },
          ],
        },
      ],
      warnings: [
        {
          code: 'DUPLICATE_FILE',
          message: 'dup.pdf is the same file as invoices.pdf. You can withdraw one of them.',
          audience: 'both',
        },
      ],
      overall: 'fail',
    };

    const view = toPortalView(meta, [makeFile()], run);

    expect(view.emptyMessage).toBeNull();
    expect(view.statusLabel).toBe('Needs changes');
    expect(view.lastCheckedAt).toBe('2026-12-10T02:00:00.000Z');
    expect(view.checklist).toHaveLength(10);
    expect(view.checklist.map((r) => r.id)).toEqual([
      'S-01',
      'S-02',
      'S-03',
      'S-04',
      'S-05',
      'S-06',
      'S-07',
      'S-08',
      'S-09',
      'S-10',
    ]);
    expect(view.checklist.slice(0, 7).every((r) => r.label === 'Received')).toBe(true);
    expect(view.checklist[7].label).toBe('Check amount');
    expect(view.checklist[8].label).toBe('Not found yet');
    expect(view.checklist[9].label).toBe('Missing');

    const warningMessages = view.warnings.map((w) => w.message);
    expect(warningMessages).toContain(
      'INV-1008 shows 850.00, but the ledger records 800.00 for S-08.'
    );
    expect(warningMessages).toContain('7 of 10 received. Missing: S-10.');
    expect(warningMessages).toContain(
      'scan.pdf is a scan. Upload the original export or a text-searchable PDF.'
    );
    expect(warningMessages).toContain(
      'dup.pdf is the same file as invoices.pdf. You can withdraw one of them.'
    );
    expect(warningMessages).not.toContain('Auditor-only note should not appear in portal.');
  });

  test('uses "Check date" label when a mismatch line has only date mismatch reason', () => {
    const meta = makeMeta({ sampleLines: makeSampleLines(1) });
    const run: CheckRun = {
      id: 'run-2',
      issueKey: 'VCH-10',
      seq: 2,
      trigger: 'upload',
      at: '2026-12-10T03:00:00.000Z',
      ruleVersion: '1.0',
      files: [],
      lines: [{ lineId: 'S-01', status: 'mismatch' }],
      results: [
        {
          check: 'linked',
          verdict: 'fail',
          reasons: [
            {
              code: 'DATE_MISMATCH',
              lineId: 'S-01',
              message: 'Date mismatch on S-01.',
              audience: 'both',
            },
          ],
        },
      ],
      warnings: [],
      overall: 'fail',
    };

    const view = toPortalView(meta, [], run);
    expect(view.checklist[0].label).toBe('Check date');
  });

  test('maps unverified line status to "Received (auditor will check)" and hides auditor-only AMOUNT_UNREAD', () => {
    const meta = makeMeta({ sampleLines: makeSampleLines(1), status: 'ready_manual' });
    const run: CheckRun = {
      id: 'run-unverified',
      issueKey: 'VCH-10',
      seq: 3,
      trigger: 'upload',
      at: '2026-12-10T04:00:00.000Z',
      ruleVersion: 'sample-1',
      files: [],
      lines: [{ lineId: 'S-01', status: 'unverified' }],
      results: [
        {
          check: 'linked',
          verdict: 'review',
          reasons: [
            {
              code: 'AMOUNT_UNREAD',
              lineId: 'S-01',
              message: "INV-1001 matched S-01, but its amount couldn't be read. Check it against 100.00.",
              audience: 'auditor',
            },
          ],
        },
      ],
      warnings: [],
      overall: 'review',
    };

    const view = toPortalView(meta, [], run);
    expect(view.checklist[0].status).toBe('unverified');
    expect(view.checklist[0].label).toBe('Received (auditor will check)');
    expect(view.warnings).toEqual([]);

    const normalized = normalizePortalView({
      checklist: [{ id: 'S-01', status: 'unverified' }],
    });
    expect(normalized.checklist[0].status).toBe('unverified');
    expect(normalized.checklist[0].label).toBe('Received (auditor will check)');
  });

  test("suppresses NOT_FOUND_YET warning when SCANNED_PDF or UNREADABLE_FILE is present while keeping Not found yet row status", () => {
    const meta = makeMeta({
      sampleLines: [
        { id: "S-01", docNumber: "INV-1001", date: "2026-01-05", amountMinor: 10000 },
      ],
    });
    const scanRun: CheckRun = {
      id: "VCH-10:4",
      issueKey: "VCH-10",
      seq: 4,
      trigger: "upload",
      at: "2026-12-10T04:00:00.000Z",
      ruleVersion: "sample-1",
      files: [],
      lines: [{ lineId: "S-01", status: "unknown" }],
      results: [
        {
          check: "complete",
          verdict: "review",
          reasons: [
            {
              code: "NOT_FOUND_YET",
              message: "Not found yet: 1 file couldn't be read.",
              audience: "both",
            },
            {
              code: "SCANNED_PDF",
              message: "scan.pdf is a scan. Upload the original export or a text-searchable PDF.",
              audience: "client",
            },
          ],
        },
      ],
      warnings: [],
      overall: "review",
    };

    const scanView = toPortalView(meta, [], scanRun);
    expect(scanView.checklist[0].status).toBe("unknown");
    expect(scanView.checklist[0].label).toBe("Not found yet");
    expect(scanView.warnings.map((w) => w.code)).toEqual(["SCANNED_PDF"]);

    const unreadableRun: CheckRun = {
      ...scanRun,
      results: [
        {
          check: "complete",
          verdict: "review",
          reasons: [
            {
              code: "NOT_FOUND_YET",
              message: "Not found yet: 1 file couldn't be read.",
              audience: "both",
            },
            {
              code: "UNREADABLE_FILE",
              message: "We couldn't read notes.docx. The auditor will check it.",
              audience: "client",
            },
          ],
        },
      ],
    };

    const unreadableView = toPortalView(meta, [], unreadableRun);
    expect(unreadableView.checklist[0].label).toBe("Not found yet");
    expect(unreadableView.warnings.map((w) => w.code)).toEqual(["UNREADABLE_FILE"]);
  });

  test('maps every VouchStatus to its exact label', () => {
    const expected: Record<VouchStatus, string> = {
      requested: 'Requested',
      submitted: 'Submitted',
      needs_changes: 'Needs changes',
      ready_review: 'Ready for review',
      ready_manual: 'Ready for review (manual check)',
      accepted: 'Accepted',
    };

    for (const [status, label] of Object.entries(expected) as [VouchStatus, string][]) {
      const view = toPortalView(makeMeta({ status }), [], null);
      expect(view.statusLabel).toBe(label);
    }
  });
});

describe('normalizePortalView', () => {
  test('safely normalizes null, undefined, empty object, and malformed fields', () => {
    for (const raw of [null, undefined, {}, { body: null }, { status: 'invalid', checklist: 'bad', files: 123 }]) {
      const view = normalizePortalView(raw);
      expect(view.status).toBe('requested');
      expect(view.statusLabel).toBe('Requested');
      expect(Array.isArray(view.checklist)).toBe(true);
      expect(Array.isArray(view.files)).toBe(true);
      expect(Array.isArray(view.withdrawnFiles)).toBe(true);
      expect(typeof view.changedAfterSubmit).toBe('boolean');
      expect(view.notice).toBeNull();
      expect(Array.isArray(view.warnings)).toBe(true);
      expect(typeof view.canSubmit).toBe('boolean');
      expect(typeof view.isSubmitting).toBe('boolean');
    }
  });

  test('unwraps Forge { body } envelope', () => {
    const original = toPortalView(makeMeta({ status: 'ready_review' }), [makeFile()], null);
    const unwrapped = normalizePortalView({ body: original });
    expect(unwrapped.status).toBe('ready_review');
    expect(unwrapped.statusLabel).toBe('Ready for review');
    expect(unwrapped.files).toHaveLength(1);
    expect(unwrapped.files[0].name).toBe('invoices.pdf');
  });
});

describe('site-check pass 2 portal nits', () => {
  test('formats sample checklist dates as display dates (e.g. "1 Dec 2026"), never ISO', () => {
    const meta = makeMeta({
      sampleLines: [
        { id: 'S-01', docNumber: 'INV-1001', date: '2026-12-01', amountMinor: 10000 },
        { id: 'S-02', docNumber: 'INV-1002', date: '2026-01-05', amountMinor: 20000 },
      ],
    });
    const view = toPortalView(meta, [], null);
    expect(view.checklist[0].date).toBe('1 Dec 2026');
    expect(view.checklist[1].date).toBe('5 Jan 2026');

    const normalized = normalizePortalView({
      checklist: [{ id: 'S-01', docNumber: 'INV-1001', date: '2026-12-01', amountMinor: 10000, status: 'missing' }],
    });
    expect(normalized.checklist[0].date).toBe('1 Dec 2026');
  });

  test('carries sheetCount for spreadsheet files and formats them as "(1 sheet)" / "(2 sheets)", not pages', () => {
    const oneSheet = makeFile({
      attachmentId: 'att-x1',
      displayName: 'ar_schedule.xlsx',
      mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      parse: {
        pageCount: 1,
        scannedPages: [],
        docs: [],
        sheets: [
          {
            name: 'Sheet1',
            headerRow: 2,
            dataRows: 10,
            amountCol: 2,
            sumMinor: 100000,
            labelledTotalMinor: 100000,
            blankAmountRows: [],
            metaDates: [],
            reportName: null,
          },
        ],
        parsedAt: '2026-12-10T01:00:05.000Z',
      },
    });
    const twoSheets = makeFile({
      attachmentId: 'att-x2',
      displayName: 'workbook.xlsx',
      mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      parse: {
        pageCount: 2,
        scannedPages: [],
        docs: [],
        sheets: [
          {
            name: 'Summary',
            headerRow: 1,
            dataRows: 5,
            amountCol: 1,
            sumMinor: 50000,
            labelledTotalMinor: null,
            blankAmountRows: [],
            metaDates: [],
            reportName: null,
          },
          {
            name: 'Detail',
            headerRow: 1,
            dataRows: 20,
            amountCol: 2,
            sumMinor: 50000,
            labelledTotalMinor: null,
            blankAmountRows: [],
            metaDates: [],
            reportName: null,
          },
        ],
        parsedAt: '2026-12-10T01:00:05.000Z',
      },
    });
    const unparsedCsv = makeFile({
      attachmentId: 'att-csv',
      displayName: 'export.csv',
      mime: 'text/csv',
      parse: undefined,
    });
    const pdf = makeFile({ attachmentId: 'att-pdf', displayName: 'report.pdf' });

    const view = toPortalView(makeMeta(), [oneSheet, twoSheets, unparsedCsv, pdf], null);
    const normalized = normalizePortalView({ body: view });

    expect(normalized.files[0]).toMatchObject({ name: 'ar_schedule.xlsx', isSpreadsheet: true, sheetCount: 1 });
    expect(normalized.files[1]).toMatchObject({ name: 'workbook.xlsx', isSpreadsheet: true, sheetCount: 2 });
    expect(normalized.files[2]).toMatchObject({ name: 'export.csv', isSpreadsheet: true, sheetCount: null });
    expect(normalized.files[3].isSpreadsheet).toBeUndefined();

    expect(formatPortalFileCount(normalized.files[0], { showChecking: true })).toBe('1 sheet');
    expect(formatPortalFileCount(normalized.files[1], { showChecking: true })).toBe('2 sheets');
    expect(formatPortalFileCount(normalized.files[2], { showChecking: true })).toBe('Checking sheets…');
    expect(formatPortalFileCount(normalized.files[2], { showChecking: false })).toBeNull();
    expect(formatPortalFileCount(normalized.files[3], { showChecking: true })).toBe('7 pages');
  });

  test('builds required-files checklist for schedule requests (Schedule + System report)', () => {
    const scheduleMeta = makeMeta({
      kind: 'schedule',
      sampleLines: [],
      schedule: { asAt: '2026-12-31', tbAmountMinor: 500000 },
    });

    const emptyView = toPortalView(scheduleMeta, [], null);
    expect(emptyView.kind).toBe('schedule');
    expect(emptyView.checklist).toEqual([]);
    expect(emptyView.requiredFiles).toEqual([
      { id: 'schedule', label: 'Schedule (XLSX or CSV)', received: false, statusLabel: 'Missing', appearance: 'removed' },
      { id: 'report', label: 'System report', received: false, statusLabel: 'Missing', appearance: 'removed' },
    ]);

    const xlsxFile = makeFile({
      attachmentId: 'att-s',
      displayName: 'ar_ageing.xlsx',
      mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      sha256: 'sha-xlsx',
      parse: {
        pageCount: 1,
        scannedPages: [],
        docs: [],
        sheets: [
          {
            name: 'Ageing',
            headerRow: 2,
            dataRows: 5,
            amountCol: 2,
            sumMinor: 500000,
            labelledTotalMinor: 500000,
            blankAmountRows: [],
            metaDates: [],
            reportName: null,
          },
        ],
        parsedAt: '2026-12-10T01:00:05.000Z',
      },
    });
    const reportPdf = makeFile({
      attachmentId: 'att-r',
      displayName: 'erp_report.pdf',
      sha256: 'sha-pdf',
    });
    const scannedPdf = makeFile({
      attachmentId: 'att-scan',
      displayName: 'scan.pdf',
      sha256: 'sha-scan',
      parse: {
        pageCount: 1,
        scannedPages: [1],
        docs: [{ pages: [1], docNumber: null, date: null, dateAmbiguous: false, amountMinor: null, counterparty: null, unreadable: true }],
        parsedAt: '2026-12-10T01:00:05.000Z',
      },
    });

    const onlySchedule = toPortalView(scheduleMeta, [xlsxFile], null);
    expect(onlySchedule.requiredFiles.map((r) => [r.label, r.statusLabel])).toEqual([
      ['Schedule (XLSX or CSV)', 'Received'],
      ['System report', 'Missing'],
    ]);

    const scheduleAndScanned = toPortalView(scheduleMeta, [xlsxFile, scannedPdf], null);
    expect(scheduleAndScanned.requiredFiles.map((r) => [r.label, r.statusLabel])).toEqual([
      ['Schedule (XLSX or CSV)', 'Received'],
      ['System report', 'Missing'],
    ]);

    const bothFiles = normalizePortalView({ body: toPortalView(scheduleMeta, [xlsxFile, reportPdf], null) });
    expect(bothFiles.requiredFiles).toEqual([
      { id: 'schedule', label: 'Schedule (XLSX or CSV)', received: true, statusLabel: 'Received', appearance: 'success' },
      { id: 'report', label: 'System report', received: true, statusLabel: 'Received', appearance: 'success' },
    ]);
  });

  test('builds required-files checklist for document requests using display dates, never ISO', () => {
    const docMeta = makeMeta({
      kind: 'document',
      sampleLines: [],
      document: {
        entityName: 'Acme Ltd',
        accountRef: '9876',
        periodStart: '2026-12-01',
        periodEnd: '2026-12-31',
        monthly: false,
      },
    });

    const missingView = toPortalView(docMeta, [], null);
    expect(missingView.kind).toBe('document');
    expect(missingView.checklist).toEqual([]);
    expect(missingView.requiredFiles).toEqual([
      {
        id: 'statement',
        label: 'Statement for 1 Dec 2026 to 31 Dec 2026',
        received: false,
        statusLabel: 'Missing',
        appearance: 'removed',
      },
    ]);

    const receivedView = normalizePortalView({ body: toPortalView(docMeta, [makeFile()], null) });
    expect(receivedView.requiredFiles).toEqual([
      {
        id: 'statement',
        label: 'Statement for 1 Dec 2026 to 31 Dec 2026',
        received: true,
        statusLabel: 'Received',
        appearance: 'success',
      },
    ]);
  });

  test('locks accepted requests: canWithdraw false, canSubmit false, and shows accepted notice', () => {
    const acceptedView = toPortalView(makeMeta({ status: 'accepted' }), [makeFile()], null);
    expect(acceptedView.canWithdraw).toBe(false);
    expect(acceptedView.canSubmit).toBe(false);
    expect(acceptedView.acceptedMessage).toBe('Accepted by your auditor. No action needed.');
    expect(acceptedView.acceptedMessage).toBe(ACCEPTED_NOTICE);

    const normalized = normalizePortalView({
      body: {
        ...acceptedView,
        canWithdraw: true,
        canSubmit: true,
        acceptedMessage: null,
      },
    });
    expect(normalized.canWithdraw).toBe(false);
    expect(normalized.canSubmit).toBe(false);
    expect(normalized.acceptedMessage).toBe('Accepted by your auditor. No action needed.');

    const openView = toPortalView(makeMeta({ status: 'requested' }), [makeFile()], null);
    expect(openView.canWithdraw).toBe(true);
    expect(openView.canSubmit).toBe(true);
    expect(openView.acceptedMessage).toBeNull();
  });

  test('shows reopened portal note and unlocks Withdraw/Submit when reopened after acceptance', () => {
    const reopenedMeta = makeMeta({
      status: 'ready_review',
      reopened: {
        at: '2026-12-11T10:30:00.000Z',
        reason: 'new_file',
        files: ['P-02.pdf'],
      },
    });
    const view = toPortalView(reopenedMeta, [makeFile()], null);
    expect(view.reopenedNotice).toBe(
      "You added a file after your auditor accepted this request. They'll review it again."
    );
    expect(view.acceptedMessage).toBeNull();
    expect(view.canWithdraw).toBe(true);
    expect(view.canSubmit).toBe(true);

    const normalized = normalizePortalView({ body: view });
    expect(normalized.reopenedNotice).toBe(
      "You added a file after your auditor accepted this request. They'll review it again."
    );
    expect(normalized.canWithdraw).toBe(true);
    expect(normalized.canSubmit).toBe(true);

    const normalView = toPortalView(makeMeta({ status: 'ready_review' }), [makeFile()], null);
    expect(normalView.reopenedNotice).toBeNull();
  });
});

describe('formatDisplayDateTime and portal Last checked display', () => {
  test('formats AM, PM, midnight, noon, and single-digit day without seconds', () => {
    expect(formatDisplayDateTime(new Date(2026, 11, 11, 11, 36, 23).toISOString())).toBe(
      '11 Dec 2026, 11:36 AM'
    );
    expect(formatDisplayDateTime(new Date(2026, 11, 11, 0, 0, 0).toISOString())).toBe(
      '11 Dec 2026, 12:00 AM'
    );
    expect(formatDisplayDateTime(new Date(2026, 11, 11, 12, 0, 0).toISOString())).toBe(
      '11 Dec 2026, 12:00 PM'
    );
    expect(formatDisplayDateTime(new Date(2026, 11, 11, 12, 5, 45).toISOString())).toBe(
      '11 Dec 2026, 12:05 PM'
    );
    expect(formatDisplayDateTime(new Date(2026, 0, 5, 13, 5, 9).toISOString())).toBe(
      '5 Jan 2026, 1:05 PM'
    );
    expect(formatDisplayDateTime('not-a-date')).toBe('not-a-date');
    expect(formatDisplayDateTime('')).toBe('');
  });

  test('formats portal Last checked label cleanly', () => {
    const ts = new Date(2026, 11, 11, 11, 36, 23).toISOString();
    expect(formatLastChecked(ts)).toBe('Last checked 11 Dec 2026, 11:36 AM');
    expect(formatLastChecked(null)).toBeNull();
  });
});
