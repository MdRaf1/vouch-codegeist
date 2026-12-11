import { describe, expect, test } from 'vitest';
import { runChecks } from '../../src/domain/checks';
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
          'This report is as at 2026-11-30; the request asks for 2026-12-31. Export it again as at 2026-12-31.',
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
        message: 'Rows 14, 22 have no amount. Fill them in or remove them.',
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
});
