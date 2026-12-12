import { describe, expect, test } from 'vitest';
import { runChecks } from '../../src/domain/checks';
import {
  dateMismatchMessage,
  formatDisplayDate,
  periodShortMessage,
  wrongAsAtMessage,
} from '../../src/domain/messages';
import { summarizeSheet } from '../../src/domain/sheet';
import { runScheduleChecks } from '../../src/domain/scheduleChecks';
import type {
  FileRecord,
  RequestMeta,
  Settings,
  SheetSummary,
} from '../../src/domain/types';

const baseSettings: Settings = {
  projectKey: 'VCH',
  serviceDeskId: '1',
  requestTypeId: '10',
  entityName: 'Acme Corp',
  periodStart: '2026-01-01',
  periodEnd: '2026-12-31',
  currency: 'USD',
  amountToleranceMinor: 0,
  dateOrder: 'DMY',
  statusMap: {},
};

function makeMeta(
  schedule: { asAt: string; tbAmountMinor?: number } = {
    asAt: '2026-12-31',
    tbAmountMinor: 5420000,
  }
): RequestMeta {
  return {
    issueKey: 'VCH-10',
    ref: 'PBC-010',
    area: 'Accounts Receivable',
    kind: 'schedule',
    title: 'AR Ageing Schedule',
    sampleLines: [],
    status: 'submitted',
    schedule,
  };
}

function makeSheet(overrides: Partial<SheetSummary> = {}): SheetSummary {
  return {
    name: 'Sheet1',
    headerRow: 4,
    amountColumn: 'Total',
    dataRows: 3,
    blankAmountRows: [],
    sumMinor: 5420000,
    labelledTotalMinor: 5420000,
    metaDates: [{ label: 'As at', iso: '2026-12-31', ambiguous: false }],
    reportName: null,
    ...overrides,
  };
}

function makeScheduleFile(
  sheetOverrides: Partial<SheetSummary> = {},
  fileOverrides: Partial<FileRecord> = {}
): FileRecord {
  return {
    attachmentId: 'sched-1',
    issueKey: 'VCH-10',
    displayName: 'ar-schedule.xlsx',
    sha256: 'hash-sched-1',
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    size: 4096,
    state: 'active',
    uploadedAt: '2027-01-06T00:00:00Z',
    parse: {
      pageCount: 1,
      scannedPages: [],
      docs: [],
      sheets: [makeSheet(sheetOverrides)],
      parsedAt: '2027-01-06T00:00:00Z',
    },
    ...fileOverrides,
  };
}

function makeReportFile(fileOverrides: Partial<FileRecord> = {}): FileRecord {
  return {
    attachmentId: 'rep-1',
    issueKey: 'VCH-10',
    displayName: 'ar-ageing-report.pdf',
    sha256: 'hash-rep-1',
    mime: 'application/pdf',
    size: 8192,
    state: 'active',
    uploadedAt: '2027-01-06T00:00:00Z',
    parse: {
      pageCount: 1,
      scannedPages: [],
      docs: [],
      parsedAt: '2027-01-06T00:00:00Z',
    },
    ...fileOverrides,
  };
}

const VALID_REPORT_TEXT = [
  'Accounts Receivable Ageing Report',
  'Run Date: 05/01/2027',
  'As at: 31/12/2026',
  '',
  'Customer        0-30        Total',
  'Alpha Ltd       10,000.00   10,000.00',
  'Beta Corp       20,000.00   20,000.00',
  'Gamma Inc       24,200.00   24,200.00',
  'Grand Total     54,200.00   54,200.00',
].join('\n');

describe('runScheduleChecks', () => {
  test('schedule only -> NO_REPORT fail on source check', () => {
    const out = runScheduleChecks(
      makeMeta(),
      [makeScheduleFile()],
      {},
      baseSettings
    );

    expect(out.results.map((r) => r.check)).toEqual(['source', 'complete', 'linked']);
    const source = out.results.find((r) => r.check === 'source')!;
    expect(source.verdict).toBe('fail');
    expect(source.reasons).toContainEqual(
      expect.objectContaining({
        code: 'NO_REPORT',
        audience: 'both',
        message:
          'This schedule has no supporting report. Attach the system report it was built from, showing the report name and run date.',
      })
    );
    expect(out.overall).toBe('fail');
  });

  test('report only -> NO_SCHEDULE fail on source check', () => {
    const out = runScheduleChecks(
      makeMeta(),
      [makeReportFile()],
      { 'rep-1': [VALID_REPORT_TEXT] },
      baseSettings
    );

    const source = out.results.find((r) => r.check === 'source')!;
    expect(source.verdict).toBe('fail');
    expect(source.reasons).toContainEqual(
      expect.objectContaining({
        code: 'NO_SCHEDULE',
        audience: 'both',
        message:
          'We found the report but no schedule. Attach the schedule (XLSX or CSV) built from it.',
      })
    );
    expect(out.overall).toBe('fail');
  });

  test('schedule + scanned report -> source review with NOT_FOUND_YET, not fail', () => {
    const scannedReport = makeReportFile({
      parse: {
        pageCount: 1,
        scannedPages: [1],
        docs: [],
        parsedAt: '2027-01-06T00:00:00Z',
      },
    });

    const out = runScheduleChecks(
      makeMeta(),
      [makeScheduleFile(), scannedReport],
      { 'rep-1': [''] },
      baseSettings
    );

    const source = out.results.find((r) => r.check === 'source')!;
    expect(source.verdict).toBe('review');
    expect(source.reasons.some((r) => r.code === 'NO_REPORT')).toBe(false);
    expect(source.reasons).toContainEqual(
      expect.objectContaining({
        code: 'NOT_FOUND_YET',
        audience: 'both',
        message: "Not found yet: 1 file couldn't be read.",
      })
    );
    expect(out.overall).toBe('review');
  });

  test('report + unreadable schedule -> source review with NOT_FOUND_YET, not NO_SCHEDULE', () => {
    const brokenSchedule = makeScheduleFile(
      {},
      {
        parse: {
          pageCount: 0,
          scannedPages: [],
          docs: [],
          error: 'Corrupted zip',
          parsedAt: '2027-01-06T00:00:00Z',
        },
      }
    );

    const out = runScheduleChecks(
      makeMeta(),
      [brokenSchedule, makeReportFile()],
      { 'rep-1': [VALID_REPORT_TEXT] },
      baseSettings
    );

    const source = out.results.find((r) => r.check === 'source')!;
    expect(source.verdict).toBe('review');
    expect(source.reasons.some((r) => r.code === 'NO_SCHEDULE')).toBe(false);
    expect(source.reasons.some((r) => r.code === 'NOT_FOUND_YET')).toBe(true);
    expect(out.overall).toBe('review');
  });

  test('schedule total = TB, report contains TB, run date and as-at match -> all pass', () => {
    const out = runScheduleChecks(
      makeMeta({ asAt: '2026-12-31', tbAmountMinor: 5420000 }),
      [makeScheduleFile(), makeReportFile()],
      { 'rep-1': [VALID_REPORT_TEXT] },
      baseSettings
    );

    expect(out.results.map((r) => [r.check, r.verdict])).toEqual([
      ['source', 'pass'],
      ['complete', 'pass'],
      ['linked', 'pass'],
    ]);
    expect(out.overall).toBe('pass');
  });

  test('schedule total != TB -> SCHEDULE_TB_MISMATCH with both amounts formatted', () => {
    const out = runScheduleChecks(
      makeMeta({ asAt: '2026-12-31', tbAmountMinor: 5420000 }),
      [
        makeScheduleFile({ labelledTotalMinor: 5200000, sumMinor: 5200000 }),
        makeReportFile(),
      ],
      { 'rep-1': [VALID_REPORT_TEXT] },
      baseSettings
    );

    const source = out.results.find((r) => r.check === 'source')!;
    expect(source.verdict).toBe('fail');
    expect(source.reasons).toContainEqual(
      expect.objectContaining({
        code: 'SCHEDULE_TB_MISMATCH',
        audience: 'both',
        message:
          'The schedule totals 52,000.00, but the trial balance shows 54,200.00. Correct the schedule or explain the difference in a reply.',
      })
    );
    expect(out.overall).toBe('fail');
  });

  test('report labelled total != TB -> REPORT_TB_MISMATCH with both amounts formatted', () => {
    const wrongReport = [
      'Accounts Receivable Ageing Report',
      'Run Date: 05/01/2027',
      'As at: 31/12/2026',
      'Alpha Ltd   10,000.00',
      'Beta Corp   20,000.00',
      'Gamma Inc   21,000.00',
      'Grand Total: 51,000.00',
    ].join('\n');

    const out = runScheduleChecks(
      makeMeta({ asAt: '2026-12-31', tbAmountMinor: 5420000 }),
      [makeScheduleFile(), makeReportFile()],
      { 'rep-1': [wrongReport] },
      baseSettings
    );

    const source = out.results.find((r) => r.check === 'source')!;
    expect(source.verdict).toBe('fail');
    expect(source.reasons).toContainEqual(
      expect.objectContaining({
        code: 'REPORT_TB_MISMATCH',
        audience: 'both',
        message:
          'The report totals 51,000.00, but the trial balance shows 54,200.00. Correct the schedule or explain the difference in a reply.',
      })
    );
    expect(out.overall).toBe('fail');
  });

  test('report total unreadable against TB -> REPORT_TOTAL_UNREAD review (auditor)', () => {
    const noTotalReport = [
      'Accounts Receivable Ageing Report',
      'Run Date: 05/01/2027',
      'As at: 31/12/2026',
      'Alpha Ltd',
      'Beta Corp',
      'Gamma Inc',
    ].join('\n');

    const out = runScheduleChecks(
      makeMeta({ asAt: '2026-12-31', tbAmountMinor: 5420000 }),
      [makeScheduleFile(), makeReportFile()],
      { 'rep-1': [noTotalReport] },
      baseSettings
    );

    const source = out.results.find((r) => r.check === 'source')!;
    expect(source.verdict).toBe('review');
    expect(source.reasons).toContainEqual(
      expect.objectContaining({
        code: 'REPORT_TOTAL_UNREAD',
        audience: 'auditor',
        message: "Couldn't read the report's total. Check it against 54,200.00.",
      })
    );
    expect(out.overall).toBe('review');
  });

  test('no TB set: schedule total matches report -> all pass', () => {
    const out = runScheduleChecks(
      makeMeta({ asAt: '2026-12-31' }),
      [makeScheduleFile(), makeReportFile()],
      { 'rep-1': [VALID_REPORT_TEXT] },
      baseSettings
    );

    expect(out.overall).toBe('pass');
  });

  test('no TB set: schedule total != report labelled total -> SCHEDULE_REPORT_MISMATCH fail', () => {
    const out = runScheduleChecks(
      makeMeta({ asAt: '2026-12-31' }),
      [
        makeScheduleFile({ labelledTotalMinor: 5200000, sumMinor: 5200000 }),
        makeReportFile(),
      ],
      { 'rep-1': [VALID_REPORT_TEXT] },
      baseSettings
    );

    const source = out.results.find((r) => r.check === 'source')!;
    expect(source.verdict).toBe('fail');
    expect(source.reasons).toContainEqual(
      expect.objectContaining({
        code: 'SCHEDULE_REPORT_MISMATCH',
        audience: 'both',
        message:
          'The schedule totals 52,000.00, but the report totals 54,200.00. Correct the schedule or attach the matching report.',
      })
    );
    expect(out.overall).toBe('fail');
  });

  test('report missing run/printed/generated date -> REPORT_RUN_DATE_UNREAD review (auditor), never fail', () => {
    const noRunDateReport = [
      'Accounts Receivable Ageing Report',
      'As at: 31/12/2026',
      'Alpha Ltd   10,000.00',
      'Beta Corp   20,000.00',
      'Gamma Inc   24,200.00',
      'Grand Total: 54,200.00',
    ].join('\n');

    const out = runScheduleChecks(
      makeMeta({ asAt: '2026-12-31', tbAmountMinor: 5420000 }),
      [makeScheduleFile(), makeReportFile()],
      { 'rep-1': [noRunDateReport] },
      baseSettings
    );

    const source = out.results.find((r) => r.check === 'source')!;
    expect(source.verdict).toBe('review');
    expect(source.reasons).toContainEqual(
      expect.objectContaining({
        code: 'REPORT_RUN_DATE_UNREAD',
        audience: 'auditor',
        message:
          "Couldn't find the report's run date. Check that it's a system export.",
      })
    );
    expect(out.overall).toBe('review');
  });

  test('report as at 30/11/2026 against request 2026-12-31 -> WRONG_AS_AT fail', () => {
    const wrongAsAtReport = [
      'Accounts Receivable Ageing Report',
      'Run Date: 05/12/2026',
      'As at: 30/11/2026',
      'Alpha Ltd   10,000.00',
      'Beta Corp   20,000.00',
      'Gamma Inc   24,200.00',
      'Grand Total: 54,200.00',
    ].join('\n');

    const out = runScheduleChecks(
      makeMeta({ asAt: '2026-12-31', tbAmountMinor: 5420000 }),
      [makeScheduleFile({ metaDates: [] }), makeReportFile()],
      { 'rep-1': [wrongAsAtReport] },
      baseSettings
    );

    const linked = out.results.find((r) => r.check === 'linked')!;
    expect(linked.verdict).toBe('fail');
    expect(linked.reasons).toContainEqual(
      expect.objectContaining({
        code: 'WRONG_AS_AT',
        audience: 'both',
        message:
          'This report is as at 30 Nov 2026; the request asks for 31 Dec 2026. Share it again as at 31 Dec 2026.',
      })
    );
    expect(out.overall).toBe('fail');
  });

  test('as-at date not found -> AS_AT_UNREAD review', () => {
    const noAsAtReport = [
      'Accounts Receivable Ageing Report',
      'Run Date: 05/01/2027',
      'Alpha Ltd   10,000.00',
      'Beta Corp   20,000.00',
      'Gamma Inc   24,200.00',
      'Grand Total: 54,200.00',
    ].join('\n');

    const out = runScheduleChecks(
      makeMeta({ asAt: '2026-12-31', tbAmountMinor: 5420000 }),
      [makeScheduleFile({ metaDates: [] }), makeReportFile()],
      { 'rep-1': [noAsAtReport] },
      baseSettings
    );

    const linked = out.results.find((r) => r.check === 'linked')!;
    expect(linked.verdict).toBe('review');
    expect(linked.reasons).toContainEqual(
      expect.objectContaining({
        code: 'AS_AT_UNREAD',
        audience: 'auditor',
      })
    );
    expect(out.overall).toBe('review');
  });

  test('blank rows 14 and 22 -> BLANK_AMOUNTS fail with exact message', () => {
    const out = runScheduleChecks(
      makeMeta({ asAt: '2026-12-31', tbAmountMinor: 5420000 }),
      [makeScheduleFile({ blankAmountRows: [14, 22] }), makeReportFile()],
      { 'rep-1': [VALID_REPORT_TEXT] },
      baseSettings
    );

    const complete = out.results.find((r) => r.check === 'complete')!;
    expect(complete.verdict).toBe('fail');
    expect(complete.reasons).toContainEqual(
      expect.objectContaining({
        code: 'BLANK_AMOUNTS',
        audience: 'both',
        message: 'Rows 14, 22 have no amount. Check whether these rows should have an amount, and share the schedule again.',
      })
    );
    expect(out.overall).toBe('fail');
  });

  test('row-count difference only -> ROW_COUNT_DIFFERS review (auditor), overall review not fail', () => {
    const out = runScheduleChecks(
      makeMeta({ asAt: '2026-12-31', tbAmountMinor: 5420000 }),
      [makeScheduleFile({ dataRows: 5 }), makeReportFile()],
      { 'rep-1': [VALID_REPORT_TEXT] },
      baseSettings
    );

    const complete = out.results.find((r) => r.check === 'complete')!;
    expect(complete.verdict).toBe('review');
    expect(complete.reasons).toContainEqual(
      expect.objectContaining({
        code: 'ROW_COUNT_DIFFERS',
        audience: 'auditor',
        message:
          'The schedule has 5 rows; the report has 3. ERP reports often wrap lines, so check manually.',
      })
    );
    expect(out.overall).toBe('review');
  });

  test('withdrawn and deleted files are ignored', () => {
    const withdrawnReport = makeReportFile({ state: 'withdrawn' });
    const deletedReport = makeReportFile({
      attachmentId: 'rep-2',
      sha256: 'hash-rep-2',
      state: 'deleted',
    });

    const out = runScheduleChecks(
      makeMeta(),
      [makeScheduleFile(), withdrawnReport, deletedReport],
      { 'rep-1': [VALID_REPORT_TEXT], 'rep-2': [VALID_REPORT_TEXT] },
      baseSettings
    );

    const source = out.results.find((r) => r.check === 'source')!;
    expect(source.verdict).toBe('fail');
    expect(source.reasons.some((r) => r.code === 'NO_REPORT')).toBe(true);
  });

  test('runChecks dispatches schedule meta to runScheduleChecks', () => {
    const out = runChecks(
      makeMeta({ asAt: '2026-12-31', tbAmountMinor: 5420000 }),
      [makeScheduleFile(), makeReportFile()],
      { 'rep-1': [VALID_REPORT_TEXT] },
      baseSettings
    );

    expect(out.results.map((r) => r.check)).toEqual(['source', 'complete', 'linked']);
    expect(out.overall).toBe('pass');
  });

  test("schedule falls back to sumMinor when labelledTotalMinor is null", () => {
    const out = runScheduleChecks(
      makeMeta({ asAt: "2026-12-31", tbAmountMinor: 5420000 }),
      [
        makeScheduleFile({ labelledTotalMinor: null, sumMinor: 5420000 }),
        makeReportFile(),
      ],
      { "rep-1": [VALID_REPORT_TEXT] },
      baseSettings
    );

    expect(out.overall).toBe("pass");
  });

  test("amountToleranceMinor permits small rounding differences", () => {
    const out = runScheduleChecks(
      makeMeta({ asAt: "2026-12-31", tbAmountMinor: 5420050 }),
      [makeScheduleFile(), makeReportFile()],
      { "rep-1": [VALID_REPORT_TEXT] },
      { ...baseSettings, amountToleranceMinor: 100 }
    );

    expect(out.overall).toBe("pass");
  });

  test("ambiguous labelled as-at date reviews as AS_AT_UNREAD instead of WRONG_AS_AT", () => {
    const ambiguousAsAtReport = [
      "Accounts Receivable Ageing Report",
      "Run Date: 05/01/2027",
      "As at: 05/06/2026",
      "Alpha Ltd   10,000.00",
      "Beta Corp   20,000.00",
      "Gamma Inc   24,200.00",
      "Grand Total: 54,200.00",
    ].join("\n");

    const out = runScheduleChecks(
      makeMeta({ asAt: "2026-12-31", tbAmountMinor: 5420000 }),
      [makeScheduleFile({ metaDates: [] }), makeReportFile()],
      { "rep-1": [ambiguousAsAtReport] },
      baseSettings
    );

    const linked = out.results.find((r) => r.check === "linked")!;
    expect(linked.verdict).toBe("review");
    expect(linked.reasons.some((r) => r.code === "WRONG_AS_AT")).toBe(false);
    expect(linked.reasons.some((r) => r.code === "AS_AT_UNREAD")).toBe(true);
  });

  test("duplicate active files produce DUPLICATE_FILE warning", () => {
    const dupReport = makeReportFile({
      attachmentId: "rep-2",
      displayName: "ar-ageing-report-copy.pdf",
      sha256: "hash-rep-1",
    });

    const out = runScheduleChecks(
      makeMeta({ asAt: "2026-12-31", tbAmountMinor: 5420000 }),
      [makeScheduleFile(), makeReportFile(), dupReport],
      { "rep-1": [VALID_REPORT_TEXT], "rep-2": [VALID_REPORT_TEXT] },
      baseSettings
    );

    expect(out.warnings).toContainEqual(
      expect.objectContaining({
        code: "DUPLICATE_FILE",
        audience: "both",
      })
    );
    expect(out.overall).toBe("pass");
  });

  test("next-two-lines labelled total mismatch on report triggers REPORT_TB_MISMATCH", () => {
    const nextLineTotalReport = [
      "Accounts Receivable Ageing Report",
      "Run Date: 05/01/2027",
      "As at: 31/12/2026",
      "Alpha Ltd   10,000.00",
      "Beta Corp   20,000.00",
      "Gamma Inc   21,000.00",
      "Grand Total",
      "51,000.00",
    ].join("\n");

    const out = runScheduleChecks(
      makeMeta({ asAt: "2026-12-31", tbAmountMinor: 5420000 }),
      [makeScheduleFile(), makeReportFile()],
      { "rep-1": [nextLineTotalReport] },
      baseSettings
    );

    const source = out.results.find((r) => r.check === "source")!;
    expect(source.verdict).toBe("fail");
    expect(source.reasons.some((r) => r.code === "REPORT_TB_MISMATCH")).toBe(true);
  });

  test('PBC-010 site-check regression: schedule with title as-at + report PDF with company line 1, Outstanding Receivables Report line 2, lakh/Dr amounts -> all pass', () => {
    const schedRows = [
      ['Trade receivables ageing as at 31 December 2026'],
      [],
      ['Customer', '0-30', '31-60', 'Total'],
      ['Alpha Distributors', '500000', '100000', '600000'],
      ['Beta Enterprises', '400000', '50000', '450000'],
      ['Gamma Exports', '234350', '0', '234350'],
      ['Grand Total', '1134350', '150000', '1284350'],
    ];
    const schedSheet = summarizeSheet(schedRows, 'DMY');
    const schedFile = makeScheduleFile(schedSheet, {
      displayName: 'ar-ageing-schedule.xlsx',
    });
    const reportText = [
      'Acme Trading Ltd',
      'Outstanding Receivables Report',
      'As at 31-Dec-2026',
      'Printed on: 05-Jan-2027 10:42',
      'Alpha Distributors   6,00,000.00 Dr',
      'Beta Enterprises     4,50,000.00 Dr',
      'Gamma Exports        2,34,350.00 Dr',
      'Grand Total         12,84,350.00 Dr',
    ].join('\n');
    const reportFile = makeReportFile({
      displayName: 'erp-receivables.pdf',
    });

    const out = runScheduleChecks(
      makeMeta({ asAt: '2026-12-31', tbAmountMinor: 128435000 }),
      [schedFile, reportFile],
      {
        'sched-1': [schedRows.map((r) => r.join(',')).join('\n')],
        'rep-1': [reportText],
      },
      baseSettings
    );

    const source = out.results.find((r) => r.check === 'source')!;
    const complete = out.results.find((r) => r.check === 'complete')!;
    const linked = out.results.find((r) => r.check === 'linked')!;
    expect(source.verdict).toBe('pass');
    expect(complete.verdict).toBe('pass');
    expect(linked.verdict).toBe('pass');
    expect(out.overall).toBe('pass');
  });

  test('schedule + unrelated readable PDF (no TB, no as-at) -> review with REPORT_UNCONFIRMED, NOT fail', () => {
    const unrelatedPdf = makeReportFile({
      attachmentId: 'other-1',
      displayName: 'cover-note.pdf',
      sha256: 'hash-other-1',
    });
    const out = runScheduleChecks(
      makeMeta({ asAt: '2026-12-31', tbAmountMinor: 5420000 }),
      [makeScheduleFile(), unrelatedPdf],
      { 'other-1': ['Please find attached our year-end files.\nRegards, Finance Team.'] },
      baseSettings
    );

    const source = out.results.find((r) => r.check === 'source')!;
    expect(source.verdict).toBe('review');
    expect(source.reasons.some((r) => r.code === 'NO_REPORT')).toBe(false);
    expect(source.reasons).toContainEqual(
      expect.objectContaining({
        code: 'REPORT_UNCONFIRMED',
        audience: 'auditor',
        message: "Couldn't confirm cover-note.pdf is the system report. Check it manually.",
      })
    );
    expect(out.overall).toBe('review');
  });

  test('schedule + unclassified readable PDF containing TB amount -> promoted to report candidate, NOT NO_REPORT', () => {
    const plainExportPdf = makeReportFile({
      attachmentId: 'erp-1',
      displayName: 'erp-dump.pdf',
      sha256: 'hash-erp-1',
    });
    const out = runScheduleChecks(
      makeMeta({ asAt: '2026-12-31', tbAmountMinor: 5420000 }),
      [makeScheduleFile(), plainExportPdf],
      {
        'erp-1': [
          'Acme Trading Ltd\nPrinted: 05-Jan-2027\nAlpha Ltd 10,000.00\nBeta Corp 20,000.00\nGamma Inc 24,200.00\nTotal 54,200.00',
        ],
      },
      baseSettings
    );

    const source = out.results.find((r) => r.check === 'source')!;
    expect(source.verdict).toBe('pass');
    expect(source.reasons.some((r) => r.code === 'NO_REPORT')).toBe(false);
    expect(out.overall).toBe('pass');
  });

  test('report + unrelated readable PDF (no schedule) -> review, NOT NO_SCHEDULE fail', () => {
    const unrelatedPdf = makeReportFile({
      attachmentId: 'other-1',
      displayName: 'notes.pdf',
      sha256: 'hash-other-1',
    });
    const out = runScheduleChecks(
      makeMeta({ asAt: '2026-12-31', tbAmountMinor: 5420000 }),
      [makeReportFile(), unrelatedPdf],
      {
        'rep-1': [VALID_REPORT_TEXT],
        'other-1': ['Internal working notes without any schedule table.'],
      },
      baseSettings
    );

    const source = out.results.find((r) => r.check === 'source')!;
    expect(source.verdict).toBe('review');
    expect(source.reasons.some((r) => r.code === 'NO_SCHEDULE')).toBe(false);
    expect(out.overall).toBe('review');
  });
});

describe('formatDisplayDate and client-facing date messages', () => {
  test('formats ISO dates as D Mon YYYY and falls back on non-ISO', () => {
    expect(formatDisplayDate('2026-12-01')).toBe('1 Dec 2026');
    expect(formatDisplayDate('2026-12-31')).toBe('31 Dec 2026');
    expect(formatDisplayDate('2026-01-05')).toBe('5 Jan 2026');
    expect(formatDisplayDate('not-a-date')).toBe('not-a-date');
  });

  test('client-facing date messages use display dates', () => {
    expect(dateMismatchMessage('INV-1', '2026-12-01', '2026-12-15', 'S-1')).toBe(
      'INV-1 shows 1 Dec 2026, but the ledger records 15 Dec 2026 for S-1. Upload the correct invoice or explain the difference in a reply.'
    );
    expect(wrongAsAtMessage('2026-11-30', '2026-12-31')).toBe(
      'This report is as at 30 Nov 2026; the request asks for 31 Dec 2026. Share it again as at 31 Dec 2026.'
    );
    expect(periodShortMessage('2026-12-01', '2026-12-30', '2026-12-01', '2026-12-31')).toBe(
      'Statement covers 1 Dec 2026 to 30 Dec 2026; the request asks for 1 Dec 2026 to 31 Dec 2026. Upload the statement for the full period.'
    );
  });

  test("per-file as-at conflict: schedule right + report wrong -> fail WRONG_AS_AT citing report", () => {
    const reportText = [
      "Acme Trading Ltd — AR Ageing Report",
      "Position as at 30 September 2026",
      "Run date: 04 Jan 2027",
      "Alpha Ltd 10,000.00",
      "Beta Corp 20,000.00",
      "Gamma Inc 24,200.00",
      "Grand Total 54,200.00",
    ].join("\n");
    const out = runScheduleChecks(
      makeMeta({ asAt: "2026-12-31", tbAmountMinor: 5420000 }),
      [makeScheduleFile(), makeReportFile({ displayName: "erp-sep-report.pdf" })],
      { "rep-1": [reportText] },
      baseSettings
    );
    expect(out.overall).toBe("fail");
    const linked = out.results.find((r) => r.check === "linked")!;
    expect(linked.verdict).toBe("fail");
    expect(linked.reasons).toContainEqual(
      expect.objectContaining({
        code: "WRONG_AS_AT",
        evidence: [expect.objectContaining({ displayName: "erp-sep-report.pdf" })],
      })
    );
  });

  test("per-file as-at conflict: schedule wrong + report right -> fail WRONG_AS_AT citing schedule", () => {
    const out = runScheduleChecks(
      makeMeta({ asAt: "2026-12-31", tbAmountMinor: 5420000 }),
      [
        makeScheduleFile({
          
          metaDates: [{ label: "As at", iso: "2026-09-30", ambiguous: false }],
        }),
        makeReportFile(),
      ],
      { "rep-1": [VALID_REPORT_TEXT] },
      baseSettings
    );
    expect(out.overall).toBe("fail");
    const linked = out.results.find((r) => r.check === "linked")!;
    expect(linked.verdict).toBe("fail");
    expect(linked.reasons).toContainEqual(
      expect.objectContaining({
        code: "WRONG_AS_AT",
        evidence: [expect.objectContaining({ displayName: "ar-schedule.xlsx" })],
      })
    );
  });

  test("per-file as-at: report ambiguous (05/06/2026) -> review, not fail", () => {
    const reportText = [
      "Acme Trading Ltd — AR Ageing Report",
      "As at: 05/06/2026",
      "Run date: 04 Jan 2027",
      "Alpha Ltd 10,000.00",
      "Beta Corp 20,000.00",
      "Gamma Inc 24,200.00",
      "Grand Total 54,200.00",
    ].join("\n");
    const out = runScheduleChecks(
      makeMeta({ asAt: "2026-12-31", tbAmountMinor: 5420000 }),
      [makeScheduleFile(), makeReportFile()],
      { "rep-1": [reportText] },
      baseSettings
    );
    expect(out.overall).toBe("review");
    const linked = out.results.find((r) => r.check === "linked")!;
    expect(linked.verdict).toBe("review");
    expect(linked.reasons.some((r) => r.code === "WRONG_AS_AT")).toBe(false);
    expect(linked.reasons.some((r) => r.code === "AS_AT_UNREAD")).toBe(true);
  });

  test.each([
    "Report Date & Time : 06-01-2027 11:20 AM",
    "Run on 04/01/2027 09:15",
    "Date & Time: 06/01/2027 10:00",
    "Run at: 04-01-2027 08:30",
    "Generated at: 04 Jan 2027",
    "Printed at: 04 Jan 2027",
    "Extracted on: 04 Jan 2027",
    "Exported on: 04 Jan 2027",
  ])("recognizes run-date label %s without REPORT_RUN_DATE_UNREAD", (runLine) => {
    const reportText = [
      "Acme Trading Ltd — AR Ageing Report",
      "As at: 31 Dec 2026",
      runLine,
      "Alpha Ltd 10,000.00",
      "Beta Corp 20,000.00",
      "Gamma Inc 24,200.00",
      "Grand Total 54,200.00",
    ].join("\n");
    const out = runScheduleChecks(
      makeMeta({ asAt: "2026-12-31", tbAmountMinor: 5420000 }),
      [makeScheduleFile(), makeReportFile()],
      { "rep-1": [reportText] },
      baseSettings
    );
    const source = out.results.find((r) => r.check === "source")!;
    expect(source.reasons.some((r) => r.code === "REPORT_RUN_DATE_UNREAD")).toBe(false);
    expect(out.overall).toBe("pass");
  });

  test("3-row schedule plus closing-balance-only report does not fire ROW_COUNT_DIFFERS", () => {
    const reportText = [
      "Acme Trading Ltd — GL Control Account Report",
      "As at 31 Dec 2026",
      "Run on 04/01/2027 09:15",
      "Closing balance 1,778,500.00 Cr",
    ].join("\n");
    const out = runScheduleChecks(
      makeMeta({ asAt: "2026-12-31", tbAmountMinor: 177850000 }),
      [
        makeScheduleFile({
          dataRows: 3,
          sumMinor: 177850000,
          labelledTotalMinor: 177850000,
        }),
        makeReportFile(),
      ],
      { "rep-1": [reportText] },
      baseSettings
    );
    const complete = out.results.find((r) => r.check === "complete")!;
    expect(complete.verdict).toBe("pass");
    expect(complete.reasons.some((r) => r.code === "ROW_COUNT_DIFFERS")).toBe(false);
    expect(out.overall).toBe("pass");
  });

  test("mismatch with computed sum only (no labelled total) returns review (SCHEDULE_TOTAL_UNCONFIRMED), not fail", () => {
    const reportText = [
      "Acme Trading Ltd — AR Ageing Report",
      "As at 31 Dec 2026",
      "Run date: 05/01/2027",
      "Total: 25,000.00",
    ].join("\n");
    const out = runScheduleChecks(
      makeMeta({ asAt: "2026-12-31", tbAmountMinor: 2500000 }),
      [
        makeScheduleFile({
          dataRows: 2,
          sumMinor: 2000000,
          labelledTotalMinor: null,
        }),
        makeReportFile(),
      ],
      { "rep-1": [reportText] },
      baseSettings
    );
    const source = out.results.find((r) => r.check === "source")!;
    expect(source.verdict).toBe("review");
    const reason = source.reasons.find((r) => r.code === "SCHEDULE_TOTAL_UNCONFIRMED");
    expect(reason).toBeDefined();
    expect(reason?.audience).toBe("auditor");
    expect(reason?.message).toBe(
      "Couldn't find the schedule's total row. The rows add up to 20,000.00; the trial balance shows 25,000.00. Check it manually."
    );
    expect(source.reasons.some((r) => r.code === "SCHEDULE_TB_MISMATCH")).toBe(false);
    expect(out.overall).toBe("review");
  });

  test("schedule title date 30.06.2026 vs request 2026-12-31 returns WRONG_AS_AT citing the schedule", () => {
    const csvText = [
      "Prepayments schedule - 30.06.2026",
      "Description,Amount",
      "Insurance,12500.00",
      "Total prepayments,12500.00",
    ].join("\n");
    const sched: FileRecord = {
      ...makeScheduleFile(),
      displayName: "prepayments.csv",
      mime: "text/csv",
      parse: {
        pageCount: 1,
        scannedPages: [],
        docs: [],
        sheets: [],
      },
    };
    const reportText = [
      "Acme Trading Ltd — Prepayments Report",
      "As at 31 Dec 2026",
      "Run date: 05/01/2027",
      "Total: 12,500.00",
    ].join("\n");
    const out = runScheduleChecks(
      makeMeta({ asAt: "2026-12-31", tbAmountMinor: 1250000 }),
      [sched, makeReportFile()],
      { [sched.attachmentId]: [csvText], "rep-1": [reportText] },
      baseSettings
    );
    const linked = out.results.find((r) => r.check === "linked")!;
    expect(linked.verdict).toBe("fail");
    const reason = linked.reasons.find((r) => r.code === "WRONG_AS_AT");
    expect(reason).toBeDefined();
    expect(reason?.evidence?.[0].attachmentId).toBe(sched.attachmentId);
  });

  test("ambiguous schedule title date 06.05.2026 vs request 2026-12-31 returns review (AS_AT_UNREAD)", () => {
    const csvText = [
      "Prepayments schedule - 06.05.2026",
      "Description,Amount",
      "Insurance,12500.00",
      "Total prepayments,12500.00",
    ].join("\n");
    const sched: FileRecord = {
      ...makeScheduleFile(),
      displayName: "prepayments.csv",
      mime: "text/csv",
      parse: {
        pageCount: 1,
        scannedPages: [],
        docs: [],
        sheets: [],
      },
    };
    const reportText = [
      "Acme Trading Ltd — Prepayments Report",
      "As at 31 Dec 2026",
      "Run date: 05/01/2027",
      "Total: 12,500.00",
    ].join("\n");
    const out = runScheduleChecks(
      makeMeta({ asAt: "2026-12-31", tbAmountMinor: 1250000 }),
      [sched, makeReportFile()],
      { [sched.attachmentId]: [csvText], "rep-1": [reportText] },
      baseSettings
    );
    const linked = out.results.find((r) => r.check === "linked")!;
    expect(linked.verdict).toBe("review");
    expect(linked.reasons.some((r) => r.code === "AS_AT_UNREAD")).toBe(true);
    expect(linked.reasons.some((r) => r.code === "WRONG_AS_AT")).toBe(false);
  });

  test("selects current-year column over prior-year comparative and ignores Movement", () => {
    const csvText = [
      "Cash Schedule",
      "As at: 31/12/2026",
      "Account,Balance 31.12.2026,Balance 31.12.2025,Movement",
      "Petty Cash,15000.00,10000.00,5000.00",
      "Operating Bank,25000.00,20000.00,5000.00",
      "Total,40000.00,30000.00,10000.00",
    ].join("\n");
    const sched: FileRecord = {
      ...makeScheduleFile(),
      displayName: "cash-comparative.csv",
      mime: "text/csv",
      parse: { pageCount: 1, scannedPages: [], docs: [], sheets: [] },
    };
    const reportText = [
      "Acme Trading Ltd — Cash Balance Report",
      "As at 31 Dec 2026",
      "Run date: 05/01/2027",
      "Total: 40,000.00",
    ].join("\n");
    const out = runScheduleChecks(
      makeMeta({ asAt: "2026-12-31", tbAmountMinor: 4000000 }),
      [sched, makeReportFile()],
      { [sched.attachmentId]: [csvText], "rep-1": [reportText] },
      baseSettings
    );
    expect(out.overall).toBe("pass");
  });

  test("two undated amount columns matching neither TB returns review (SCHEDULE_COLUMN_UNCERTAIN), not fail", () => {
    const csvText = [
      "Balance Schedule",
      "As at: 31/12/2026",
      "Account,Balance A,Balance B",
      "Alpha,10000.00,12000.00",
      "Beta,20000.00,18000.00",
      "Total,30000.00,30000.00",
    ].join("\n");
    const sched: FileRecord = {
      ...makeScheduleFile(),
      displayName: "ambiguous-cols.csv",
      mime: "text/csv",
      parse: { pageCount: 1, scannedPages: [], docs: [], sheets: [] },
    };
    const reportText = [
      "Acme Trading Ltd — Balance Report",
      "As at 31 Dec 2026",
      "Run date: 05/01/2027",
      "Total: 35,000.00",
    ].join("\n");
    const out = runScheduleChecks(
      makeMeta({ asAt: "2026-12-31", tbAmountMinor: 3500000 }),
      [sched, makeReportFile()],
      { [sched.attachmentId]: [csvText], "rep-1": [reportText] },
      baseSettings
    );
    const source = out.results.find((r) => r.check === "source")!;
    expect(source.verdict).toBe("review");
    expect(out.overall).toBe("review");
    const reason = source.reasons.find((r) => r.code === "SCHEDULE_COLUMN_UNCERTAIN");
    expect(reason).toBeDefined();
    expect(reason?.audience).toBe("auditor");
    expect(reason?.message).toBe(
      "This schedule has more than one amount column (Balance A, Balance B). Check which one ties to TB."
    );
    expect(source.reasons.some((r) => r.code === "SCHEDULE_TB_MISMATCH")).toBe(false);
  });


  test("passes when schedule title declares BDT '000 and ties to TB and report", () => {
    const rows = [
      ["Security Deposits Schedule (Amounts in BDT '000)"],
      ["As at", "31 Dec 2026"],
      ["Description", "Amount"],
      ["Office lease", "12,500"],
      ["Warehouse lease", "9,000"],
      ["Total", "21,500"],
    ];
    const sheet = summarizeSheet(rows, "DMY");
    const sched = makeScheduleFile(sheet);
    const reportText = [
      "Acme Trading Ltd — Security Deposits Report",
      "As at 31 Dec 2026",
      "Run date: 05/01/2027",
      "Total: 21,500,000.00",
    ].join("\n");
    const out = runScheduleChecks(
      makeMeta({ asAt: "2026-12-31", tbAmountMinor: 2150000000 }),
      [sched, makeReportFile()],
      { [sched.attachmentId]: [""], "rep-1": [reportText] },
      baseSettings
    );
    expect(out.overall).toBe("pass");
  });

  test("returns SCHEDULE_UNITS_UNCERTAIN review (not fail) when schedule differs by x1000 without units label", () => {
    const rows = [
      ["Security Deposits Schedule"],
      ["As at", "31 Dec 2026"],
      ["Description", "Amount"],
      ["Office lease", "12,500"],
      ["Warehouse lease", "9,000"],
      ["Total", "21,500"],
    ];
    const sheet = summarizeSheet(rows, "DMY");
    const sched = makeScheduleFile(sheet);
    const reportText = [
      "Acme Trading Ltd — Security Deposits Report",
      "As at 31 Dec 2026",
      "Run date: 05/01/2027",
      "Total: 21,500,000.00",
    ].join("\n");
    const out = runScheduleChecks(
      makeMeta({ asAt: "2026-12-31", tbAmountMinor: 2150000000 }),
      [sched, makeReportFile()],
      { [sched.attachmentId]: [""], "rep-1": [reportText] },
      baseSettings
    );
    const source = out.results.find((r) => r.check === "source")!;
    expect(source.verdict).toBe("review");
    expect(out.overall).toBe("review");
    const reason = source.reasons.find((r) => r.code === "SCHEDULE_UNITS_UNCERTAIN");
    expect(reason?.audience).toBe("auditor");
    expect(reason?.message).toBe(
      "The schedule looks to be in thousands. Check the units against TB."
    );
    expect(source.reasons.some((r) => r.code === "SCHEDULE_TB_MISMATCH")).toBe(false);
  });

  test("total-first schedule: clean passes with Balance Dr report, blank detail row fails with BLANK_AMOUNTS", () => {
    const cleanRows = [
      ["As at", "31 Dec 2026"],
      ["Description", "Amount"],
      ["Total security deposits", "68,500.00"],
      ["Office lease", "40,000.00"],
      ["Warehouse lease", "28,500.00"],
    ];
    const reportText = [
      "Acme Trading Ltd — Security Deposits Report",
      "As at 31 Dec 2026",
      "Run date: 05/01/2027",
      "Balance 68,500.00 Dr",
    ].join("\n");

    const cleanSched = makeScheduleFile(summarizeSheet(cleanRows, "DMY"));
    const cleanOut = runScheduleChecks(
      makeMeta({ asAt: "2026-12-31", tbAmountMinor: 6850000 }),
      [cleanSched, makeReportFile()],
      { [cleanSched.attachmentId]: [""], "rep-1": [reportText] },
      baseSettings
    );
    expect(cleanOut.overall).toBe("pass");

    const blankRows = [
      ["As at", "31 Dec 2026"],
      ["Description", "Amount"],
      ["Total security deposits", "68,500.00"],
      ["Office lease", "40,000.00"],
      ["Warehouse lease", ""],
      ["Utility deposit", "28,500.00"],
    ];
    const blankSched = makeScheduleFile(summarizeSheet(blankRows, "DMY"));
    const blankOut = runScheduleChecks(
      makeMeta({ asAt: "2026-12-31", tbAmountMinor: 6850000 }),
      [blankSched, makeReportFile()],
      { [blankSched.attachmentId]: [""], "rep-1": [reportText] },
      baseSettings
    );
    expect(blankOut.overall).toBe("fail");
    const complete = blankOut.results.find((r) => r.check === "complete")!;
    expect(complete.reasons.some((r) => r.code === "BLANK_AMOUNTS")).toBe(true);
  });

  test("XLSX ledger export with Report + Run date uploaded alone fails with NO_SCHEDULE", () => {
    const rows = [
      ["Report", "General Ledger Balances"],
      ["As at", "31 Dec 2026"],
      ["Run date", "05 Jan 2027"],
      ["Account", "Balance"],
      ["Cash", "68,500.00"],
      ["Total", "68,500.00"],
    ];
    const sheet = summarizeSheet(rows, "DMY");
    const xlsxReport = makeScheduleFile(sheet, {
      attachmentId: "xlsx-rep",
      displayName: "gl-balances.xlsx",
    });
    const out = runScheduleChecks(
      makeMeta({ asAt: "2026-12-31", tbAmountMinor: 6850000 }),
      [xlsxReport],
      { "xlsx-rep": ["Report | General Ledger Balances\nAs at | 31 Dec 2026\nRun date | 05 Jan 2027\nTotal | 68,500.00"] },
      baseSettings
    );
    expect(out.overall).toBe("fail");
    const source = out.results.find((r) => r.check === "source")!;
    expect(source.reasons.some((r) => r.code === "NO_SCHEDULE")).toBe(true);
    expect(source.reasons.some((r) => r.code === "NO_REPORT")).toBe(false);
  });

  test("grouped schedule with blank continuation row amount fails with BLANK_AMOUNTS, not SCHEDULE_UNCONFIRMED", () => {
    const rows: string[][] = [
      ["Customer", "Order Ref", "Amount"],
      ["Acme Corp", "ORD-101", "50,000.00"],
      ["", "ORD-102", ""],
      ["Beta Ltd", "ORD-103", "25,000.00"],
    ];
    const sheet = summarizeSheet(rows, "DMY");
    const schedFile = makeScheduleFile(sheet, {
      attachmentId: "sched-grp",
      displayName: "grouped-ar-schedule.xlsx",
    });
    const reportText = [
      "Report: Accounts Receivable Ageing Report",
      "As at: 31 Dec 2026",
      "Run date: 05 Jan 2027",
      "Acme Corp   75,000.00",
      "Beta Ltd    25,000.00",
      "Grand Total: 100,000.00",
    ].join("\n");
    const repFile = makeReportFile({
      attachmentId: "rep-grp",
      displayName: "ar-report.pdf",
    });
    const out = runScheduleChecks(
      makeMeta({ asAt: "2026-12-31", tbAmountMinor: 10000000 }),
      [schedFile, repFile],
      {
        "sched-grp": [rows.map((r) => r.join(",")).join("\n")],
        "rep-grp": [reportText],
      },
      baseSettings
    );
    expect(out.overall).toBe("fail");
    const complete = out.results.find((r) => r.check === "complete")!;
    expect(complete.verdict).toBe("fail");
    expect(complete.reasons.some((r) => r.code === "BLANK_AMOUNTS")).toBe(true);
    const source = out.results.find((r) => r.check === "source")!;
    expect(source.reasons.some((r) => r.code === "SCHEDULE_UNCONFIRMED")).toBe(false);
  });
});
