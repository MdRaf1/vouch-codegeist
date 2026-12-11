import { describe, expect, test, vi } from 'vitest';
import { runChecks } from '../../src/domain/checks';
import { extractDocumentEvidence } from '../../src/domain/documentChecks';
import { extractScheduleEvidence } from '../../src/domain/scheduleChecks';
import type { CheckRun, FileRecord, RequestMeta, Settings } from '../../src/domain/types';
import { processJob, type PipelineDeps } from '../../src/worker/pipeline';

const SETTINGS: Settings = {
  projectKey: 'VCH',
  serviceDeskId: '1',
  requestTypeId: '10',
  entityName: 'Acme Ltd',
  periodStart: '2026-01-01',
  periodEnd: '2026-12-31',
  currency: 'USD',
  amountToleranceMinor: 0,
  dateOrder: 'DMY',
  statusMap: {
    ready_review: 'Ready for review',
    ready_manual: 'Manual check',
    needs_changes: 'Waiting for customer',
  },
};

function makeSampleMeta(): RequestMeta {
  return {
    issueKey: 'VCH-11',
    ref: 'PBC-11',
    area: 'Purchases',
    kind: 'sample',
    title: 'Purchases sample',
    sampleLines: [
      { id: 'P-11', docNumber: 'INV-9011', date: '2026-03-15', amountMinor: 125000 },
    ],
    status: 'ready_manual',
  };
}

function makeScannedFile(overrides: Partial<FileRecord> = {}): FileRecord {
  return {
    attachmentId: 'att-scan-1',
    issueKey: 'VCH-11',
    displayName: 'scan-p11.pdf',
    sha256: 'sha-scan-1',
    mime: 'application/pdf',
    size: 5000,
    state: 'active',
    uploadedAt: '2026-12-10T01:00:00.000Z',
    parse: {
      pageCount: 1,
      scannedPages: [1],
      docs: [],
      parsedAt: '2026-12-10T01:00:01.000Z',
    },
    ...overrides,
  };
}

describe('confirmedFields in sample checks', () => {
  test('unread file produces NOT_FOUND_YET review before confirmation, then Linked and Complete pass after confirmation', () => {
    const meta = makeSampleMeta();
    const unconfirmedFile = makeScannedFile();

    const before = runChecks(meta, [unconfirmedFile], { 'att-scan-1': [''] }, SETTINGS);
    expect(before.overall).toBe('review');
    expect(before.results.find((r) => r.check === 'complete')?.verdict).toBe('review');
    expect(
      before.results
        .find((r) => r.check === 'complete')
        ?.reasons.some((r) => r.code === 'NOT_FOUND_YET')
    ).toBe(true);

    const confirmedFile = makeScannedFile({
      confirmedFields: {
        fields: {
          docNumber: 'INV-9011',
          date: '2026-03-15',
          amount: 125000,
        },
        by: 'auditor-1',
        at: '2026-12-11T00:00:00.000Z',
        proposalId: 'prop-1',
      },
    });

    const after = runChecks(meta, [confirmedFile], { 'att-scan-1': [''] }, SETTINGS);
    expect(after.overall).toBe('pass');
    expect(after.results.find((r) => r.check === 'linked')?.verdict).toBe('pass');
    expect(after.results.find((r) => r.check === 'complete')?.verdict).toBe('pass');
    expect(after.lines[0].status).toBe('matched');
    expect(after.lines[0].evidence?.displayName).toContain('(confirmed by auditor)');
  });

  test('confirmed amount disagreeing with ledger triggers AMOUNT_MISMATCH fail', () => {
    const meta = makeSampleMeta();
    const confirmedFile = makeScannedFile({
      confirmedFields: {
        fields: {
          line: 'P-11',
          docNumber: 'INV-9011',
          date: '2026-03-15',
          amount: 99900,
        },
        by: 'auditor-1',
        at: '2026-12-11T00:00:00.000Z',
        proposalId: 'prop-2',
      },
    });

    const res = runChecks(meta, [confirmedFile], { 'att-scan-1': [''] }, SETTINGS);
    expect(res.overall).toBe('fail');
    const linked = res.results.find((r) => r.check === 'linked');
    expect(linked?.verdict).toBe('fail');
    const mismatch = linked?.reasons.find((r) => r.code === 'AMOUNT_MISMATCH');
    expect(mismatch).toBeDefined();
    expect(mismatch?.evidence?.[0].displayName).toContain('(confirmed by auditor)');
  });

  test('confirmed date disagreeing with ledger triggers DATE_MISMATCH fail', () => {
    const meta = makeSampleMeta();
    const confirmedFile = makeScannedFile({
      confirmedFields: {
        fields: {
          docNumber: 'INV-9011',
          date: '2026-04-01',
          amount: 125000,
        },
        by: 'auditor-1',
        at: '2026-12-11T00:00:00.000Z',
        proposalId: 'prop-3',
      },
    });

    const res = runChecks(meta, [confirmedFile], { 'att-scan-1': [''] }, SETTINGS);
    expect(res.overall).toBe('fail');
    const linked = res.results.find((r) => r.check === 'linked');
    expect(linked?.verdict).toBe('fail');
    expect(linked?.reasons.some((r) => r.code === 'DATE_MISMATCH')).toBe(true);
  });
});

describe('confirmedFields in schedule checks', () => {
  const scheduleMeta: RequestMeta = {
    issueKey: 'VCH-20',
    ref: 'PBC-20',
    area: 'AR',
    kind: 'schedule',
    title: 'Aged receivables',
    sampleLines: [],
    status: 'ready_manual',
    schedule: {
      asAt: '2026-12-31',
      tbAmountMinor: 500000,
    },
  };

  const scheduleFile: FileRecord = {
    attachmentId: 'att-sched',
    issueKey: 'VCH-20',
    displayName: 'ar-schedule.xlsx',
    sha256: 'sha-sched',
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    size: 2048,
    state: 'active',
    uploadedAt: '2026-12-10T01:00:00.000Z',
    parse: {
      pageCount: 1,
      scannedPages: [],
      docs: [],
      sheets: [
        {
          name: 'AR',
          dataRows: 3,
          amountCol: 1,
          sumMinor: 500000,
          labelledTotalMinor: 500000,
          blankAmountRows: [],
          metaDates: [{ label: 'As at', iso: '2026-12-31' }],
          reportName: null,
        },
      ],
      parsedAt: '2026-12-10T01:00:01.000Z',
    },
  };

  test('schedule with confirmed role: report and total = TB passes Source-backed', () => {
    const reportFile: FileRecord = {
      attachmentId: 'att-rep',
      issueKey: 'VCH-20',
      displayName: 'erp-screenshot.pdf',
      sha256: 'sha-rep',
      mime: 'application/pdf',
      size: 4096,
      state: 'active',
      uploadedAt: '2026-12-10T01:05:00.000Z',
      parse: {
        pageCount: 1,
        scannedPages: [1],
        docs: [],
        parsedAt: '2026-12-10T01:05:01.000Z',
      },
      confirmedFields: {
        fields: {
          role: 'report',
          total: 500000,
          runDate: '2026-12-31',
          asAt: '2026-12-31',
        },
        by: 'auditor-1',
        at: '2026-12-11T00:00:00.000Z',
        proposalId: 'prop-sched-1',
      },
    };

    const pagesByFile = {
      'att-sched': ['Customer,Amount\nA,5000.00'],
      'att-rep': [''],
    };

    const res = runChecks(scheduleMeta, [scheduleFile, reportFile], pagesByFile, SETTINGS);
    expect(res.results.find((r) => r.check === 'source')?.verdict).toBe('pass');
    expect(res.results.find((r) => r.check === 'linked')?.verdict).toBe('pass');

    const summary = extractScheduleEvidence(
      scheduleMeta,
      [scheduleFile, reportFile],
      pagesByFile,
      SETTINGS
    );
    expect(summary.reportFile).toContain('(confirmed by auditor)');
    expect(summary.reportTotalMinor).toBe(500000);
  });

  test('schedule with confirmed report total disagreeing with TB fails with REPORT_TB_MISMATCH', () => {
    const reportFile: FileRecord = {
      attachmentId: 'att-rep',
      issueKey: 'VCH-20',
      displayName: 'erp-screenshot.pdf',
      sha256: 'sha-rep',
      mime: 'application/pdf',
      size: 4096,
      state: 'active',
      uploadedAt: '2026-12-10T01:05:00.000Z',
      parse: {
        pageCount: 1,
        scannedPages: [1],
        docs: [],
        parsedAt: '2026-12-10T01:05:01.000Z',
      },
      confirmedFields: {
        fields: {
          role: 'report',
          total: 450000,
          runDate: '2026-12-31',
        },
        by: 'auditor-1',
        at: '2026-12-11T00:00:00.000Z',
        proposalId: 'prop-sched-2',
      },
    };

    const res = runChecks(
      scheduleMeta,
      [scheduleFile, reportFile],
      { 'att-sched': [''], 'att-rep': [''] },
      SETTINGS
    );
    const source = res.results.find((r) => r.check === 'source');
    expect(source?.verdict).toBe('fail');
    const reason = source?.reasons.find((r) => r.code === 'REPORT_TB_MISMATCH');
    expect(reason).toBeDefined();
    expect(reason?.evidence?.[0].displayName).toContain('(confirmed by auditor)');
  });

  test('extractScheduleEvidence reports confirmed asAt even when raw text contains expected asAt', () => {
    const scheduleWithoutMetaDate: FileRecord = {
      ...scheduleFile,
      parse: {
        ...scheduleFile.parse!,
        sheets: [
          {
            ...scheduleFile.parse!.sheets![0],
            metaDates: [],
          },
        ],
      },
    };
    const reportFile: FileRecord = {
      attachmentId: 'att-rep',
      issueKey: 'VCH-20',
      displayName: 'erp-report.pdf',
      sha256: 'sha-rep',
      mime: 'application/pdf',
      size: 4096,
      state: 'active',
      uploadedAt: '2026-12-10T01:05:00.000Z',
      parse: {
        pageCount: 1,
        scannedPages: [],
        docs: [],
        parsedAt: '2026-12-10T01:05:01.000Z',
      },
      confirmedFields: {
        fields: {
          role: 'report',
          total: 500000,
          runDate: '2026-12-31',
          asAt: '2026-11-30',
        },
        by: 'auditor-1',
        at: '2026-12-11T00:00:00.000Z',
        proposalId: 'prop-sched-3',
      },
    };
    const pagesByFile = {
      'att-sched': ['Customer,Amount\nA,5000.00'],
      'att-rep': ['Aged Receivables Report\nPrinted 31 Dec 2026\nTotal 5,000.00'],
    };

    const res = runChecks(scheduleMeta, [scheduleWithoutMetaDate, reportFile], pagesByFile, SETTINGS);
    expect(res.results.find((r) => r.check === 'linked')?.verdict).toBe('fail');
    expect(
      res.results.find((r) => r.check === 'linked')?.reasons.some((r) => r.code === 'WRONG_AS_AT')
    ).toBe(true);

    const summary = extractScheduleEvidence(
      scheduleMeta,
      [scheduleWithoutMetaDate, reportFile],
      pagesByFile,
      SETTINGS
    );
    expect(summary.asAtExpected).toBe('2026-12-31');
    expect(summary.asAtFound).toBe('2026-11-30');
  });
});

describe('confirmedFields in document checks', () => {
  const docMeta: RequestMeta = {
    issueKey: 'VCH-30',
    ref: 'PBC-30',
    area: 'Cash',
    kind: 'document',
    title: 'Bank statement',
    sampleLines: [],
    status: 'ready_manual',
    document: {
      entityName: 'Acme Ltd',
      accountRef: '8842',
      periodStart: '2026-01-01',
      periodEnd: '2026-01-31',
      monthly: false,
    },
  };

  test('scanned bank statement passes Complete and Linked when confirmedFields match', () => {
    const file: FileRecord = {
      attachmentId: 'att-bank',
      issueKey: 'VCH-30',
      displayName: 'bank-jan.pdf',
      sha256: 'sha-bank',
      mime: 'application/pdf',
      size: 3000,
      state: 'active',
      uploadedAt: '2026-12-10T01:00:00.000Z',
      parse: {
        pageCount: 2,
        scannedPages: [1, 2],
        docs: [],
        parsedAt: '2026-12-10T01:00:01.000Z',
      },
      confirmedFields: {
        fields: {
          entityName: 'Acme Ltd',
          accountRef: '8842',
          periodStart: '2026-01-01',
          periodEnd: '2026-01-31',
        },
        by: 'auditor-1',
        at: '2026-12-11T00:00:00.000Z',
        proposalId: 'prop-doc-1',
      },
    };

    const res = runChecks(docMeta, [file], { 'att-bank': ['', ''] }, SETTINGS);
    expect(res.overall).toBe('pass');
    expect(res.results.find((r) => r.check === 'complete')?.verdict).toBe('pass');
    expect(res.results.find((r) => r.check === 'linked')?.verdict).toBe('pass');

    const summary = extractDocumentEvidence(docMeta, [file], { 'att-bank': ['', ''] }, SETTINGS);
    expect(summary.entityFound).toContain('Acme Ltd');
    expect(summary.entityFound).toContain('(confirmed by auditor)');
  });

  test('confirmed wrong entity fails with WRONG_ENTITY and auditor-confirmed evidence', () => {
    const file: FileRecord = {
      attachmentId: 'att-bank',
      issueKey: 'VCH-30',
      displayName: 'bank-jan.pdf',
      sha256: 'sha-bank',
      mime: 'application/pdf',
      size: 3000,
      state: 'active',
      uploadedAt: '2026-12-10T01:00:00.000Z',
      parse: {
        pageCount: 1,
        scannedPages: [1],
        docs: [],
        parsedAt: '2026-12-10T01:00:01.000Z',
      },
      confirmedFields: {
        fields: {
          entityName: 'Other Corp',
          accountRef: '8842',
          periodStart: '2026-01-01',
          periodEnd: '2026-01-31',
        },
        by: 'auditor-1',
        at: '2026-12-11T00:00:00.000Z',
        proposalId: 'prop-doc-2',
      },
    };

    const res = runChecks(docMeta, [file], { 'att-bank': [''] }, SETTINGS);
    const linked = res.results.find((r) => r.check === 'linked');
    expect(linked?.verdict).toBe('fail');
    const wrongEntity = linked?.reasons.find((r) => r.code === 'WRONG_ENTITY');
    expect(wrongEntity).toBeDefined();
    expect(wrongEntity?.evidence?.[0].displayName).toContain('(confirmed by auditor)');
  });
});

describe('pipeline confirm trigger', () => {
  test('re-runs checks with confirmedFields and transitions ready_manual to ready_review without commenting', async () => {
    const meta = makeSampleMeta();
    const confirmedFile = makeScannedFile({
      confirmedFields: {
        fields: {
          docNumber: 'INV-9011',
          date: '2026-03-15',
          amount: 125000,
        },
        by: 'auditor-1',
        at: '2026-12-11T00:00:00.000Z',
        proposalId: 'prop-1',
      },
    });
    let savedMeta: RequestMeta | null = null;
    let savedRun: CheckRun | null = null;

    const deps: PipelineDeps = {
      repo: {
        getSettings: vi.fn(async () => SETTINGS),
        getRequest: vi.fn(async () => meta),
        getLatestRun: vi.fn(async () => null),
        saveRequest: vi.fn(async (m: RequestMeta) => {
          savedMeta = m;
        }),
        listFiles: vi.fn(async () => [confirmedFile]),
        saveFile: vi.fn(async () => undefined),
        savePages: vi.fn(async () => undefined),
        loadPages: vi.fn(async () => ['']),
        savePagesByHash: vi.fn(async () => undefined),
        loadPagesByHash: vi.fn(async () => ['']),
        saveRun: vi.fn(async (r: CheckRun) => {
          savedRun = r;
          return 'saved' as const;
        }),
      },
      listAttachments: vi.fn(async () => [
        {
          id: 'att-scan-1',
          filename: 'scan-p11.pdf',
          mimeType: 'application/pdf',
          size: 5000,
        },
      ]),
      downloadAttachment: vi.fn(async () => new Uint8Array()),
      setStatus: vi.fn(async () => 'done' as const),
      postCustomerComment: vi.fn(async () => ({ ok: true, status: 201 })),
      now: () => '2026-12-11T01:00:00.000Z',
    };

    const outcome = await processJob({ issueKey: 'VCH-11', seq: 2, trigger: 'confirm' }, deps);
    expect(outcome).toBe('saved');
    expect(savedRun?.trigger).toBe('confirm');
    expect(savedRun?.overall).toBe('pass');
    expect(savedMeta?.status).toBe('ready_review');
    expect(deps.setStatus).toHaveBeenCalledWith('VCH-11', 'Ready for review');
    expect(deps.postCustomerComment).not.toHaveBeenCalled();
  });
});
