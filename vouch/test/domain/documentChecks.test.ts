import { describe, expect, test } from 'vitest';
import { runChecks } from '../../src/domain/checks';
import { runDocumentChecks } from '../../src/domain/documentChecks';
import type { FileRecord, RequestMeta, Settings } from '../../src/domain/types';

const baseSettings: Settings = {
  projectKey: 'VCH',
  serviceDeskId: '1',
  requestTypeId: '10',
  entityName: 'Acme Trading Ltd',
  periodStart: '2026-01-01',
  periodEnd: '2026-12-31',
  currency: 'USD',
  amountToleranceMinor: 0,
  dateOrder: 'DMY',
  statusMap: {},
};

function makeMeta(
  docOverrides: Partial<NonNullable<RequestMeta['document']>> = {}
): RequestMeta {
  return {
    issueKey: 'VCH-20',
    ref: 'PBC-020',
    area: 'Cash',
    kind: 'document',
    title: 'Bank statement — Operating account',
    sampleLines: [],
    status: 'submitted',
    document: {
      entityName: 'Acme Trading Ltd',
      accountRef: '4471',
      periodStart: '2026-12-01',
      periodEnd: '2026-12-31',
      monthly: false,
      ...docOverrides,
    },
  };
}

function makeFile(
  attachmentId: string,
  displayName: string,
  overrides: Partial<FileRecord> = {}
): FileRecord {
  return {
    attachmentId,
    issueKey: 'VCH-20',
    displayName,
    sha256: `sha-${attachmentId}`,
    mime: 'application/pdf',
    size: 2048,
    state: 'active',
    uploadedAt: '2027-01-05T00:00:00Z',
    parse: {
      pageCount: 1,
      scannedPages: [],
      docs: [],
      parsedAt: '2027-01-05T00:00:00Z',
    },
    ...overrides,
  };
}

describe('runDocumentChecks', () => {
  test('valid bank statement passes complete and linked in order', () => {
    const meta = makeMeta();
    const file = makeFile('att-1', 'dec-2026-statement.pdf');
    const pagesByFile = {
      'att-1': [
        [
          'FIRST NATIONAL BANK',
          'Account Holder: ACME TRADING LIMITED',
          'A/C ****4471',
          'Statement period: 01-Dec-2026 to 31-Dec-2026',
          'Page 1 of 1',
        ].join('\n'),
      ],
    };

    const out = runDocumentChecks(meta, [file], pagesByFile, baseSettings);

    expect(out.results.map((r) => r.check)).toEqual(['complete', 'linked']);
    expect(out.results[0].verdict).toBe('pass');
    expect(out.results[1].verdict).toBe('pass');
    expect(out.overall).toBe('pass');
    expect(out.lines).toEqual([]);
    expect(out.warnings).toEqual([]);
  });

  test('falls back to settings.entityName when meta.document.entityName is omitted', () => {
    const meta = makeMeta({ entityName: undefined });
    const file = makeFile('att-1', 'dec-2026.pdf');
    const pagesByFile = {
      'att-1': [
        'ACME TRADING LIMITED\nAccount No: 0012344471\nPeriod: 01/12/2026 - 31/12/2026',
      ],
    };

    const out = runChecks(meta, [file], pagesByFile, baseSettings);

    expect(out.overall).toBe('pass');
  });

  test('wrong account number fails linked with WRONG_ACCOUNT and exact copy', () => {
    const meta = makeMeta();
    const file = makeFile('att-1', 'dec-2026.pdf');
    const pagesByFile = {
      'att-1': [
        [
          'ACME TRADING LIMITED',
          'A/C ****9982',
          'Statement period: 01-Dec-2026 to 31-Dec-2026',
        ].join('\n'),
      ],
    };

    const out = runDocumentChecks(meta, [file], pagesByFile, baseSettings);
    const linked = out.results.find((r) => r.check === 'linked')!;

    expect(linked.verdict).toBe('fail');
    expect(out.overall).toBe('fail');
    const reason = linked.reasons.find((r) => r.code === 'WRONG_ACCOUNT');
    expect(reason).toBeDefined();
    expect(reason!.audience).toBe('both');
    expect(reason!.message).toBe(
      'This statement is for account ending 9982; the request asks for account ending 4471. Upload the statement for account ending 4471.'
    );
  });

  test('wrong entity name fails linked with WRONG_ENTITY and exact copy', () => {
    const meta = makeMeta();
    const file = makeFile('att-1', 'dec-2026.pdf');
    const pagesByFile = {
      'att-1': [
        [
          'Account Name: Beta Holdings Ltd',
          'A/C ****4471',
          'Statement period: 01-Dec-2026 to 31-Dec-2026',
        ].join('\n'),
      ],
    };

    const out = runDocumentChecks(meta, [file], pagesByFile, baseSettings);
    const linked = out.results.find((r) => r.check === 'linked')!;

    expect(linked.verdict).toBe('fail');
    expect(out.overall).toBe('fail');
    const reason = linked.reasons.find((r) => r.code === 'WRONG_ENTITY');
    expect(reason).toBeDefined();
    expect(reason!.audience).toBe('both');
    expect(reason!.message).toBe(
      "This statement is in the name of Beta Holdings Ltd, not Acme Trading Ltd. Upload Acme Trading Ltd's statement."
    );
  });

  test('missing account and entity produce auditor-only review reasons', () => {
    const meta = makeMeta();
    const file = makeFile('att-1', 'dec-2026.pdf');
    const pagesByFile = {
      'att-1': ['BANK STATEMENT\nStatement period: 01-Dec-2026 to 31-Dec-2026'],
    };

    const out = runDocumentChecks(meta, [file], pagesByFile, baseSettings);
    const linked = out.results.find((r) => r.check === 'linked')!;

    expect(linked.verdict).toBe('review');
    expect(out.overall).toBe('review');
    const acct = linked.reasons.find((r) => r.code === 'ACCOUNT_UNREAD');
    const ent = linked.reasons.find((r) => r.code === 'ENTITY_UNREAD');
    expect(acct).toBeDefined();
    expect(acct!.audience).toBe('auditor');
    expect(ent).toBeDefined();
    expect(ent!.audience).toBe('auditor');
  });

  test('short period (1-30 Dec) fails complete with PERIOD_SHORT and exact copy', () => {
    const meta = makeMeta();
    const file = makeFile('att-1', 'dec-2026.pdf');
    const pagesByFile = {
      'att-1': [
        [
          'ACME TRADING LIMITED',
          'A/C ****4471',
          'Statement period: 01-Dec-2026 to 30-Dec-2026',
        ].join('\n'),
      ],
    };

    const out = runDocumentChecks(meta, [file], pagesByFile, baseSettings);
    const complete = out.results.find((r) => r.check === 'complete')!;

    expect(complete.verdict).toBe('fail');
    expect(out.overall).toBe('fail');
    const reason = complete.reasons.find((r) => r.code === 'PERIOD_SHORT');
    expect(reason).toBeDefined();
    expect(reason!.audience).toBe('both');
    expect(reason!.message).toBe(
      'Statement covers 1 Dec 2026 to 30 Dec 2026; the request asks for 1 Dec 2026 to 31 Dec 2026. Upload the statement for the full period.'
    );
  });

  test('missing page ("Page 1 of 3" and "Page 3 of 3") fails complete with PAGES_MISSING', () => {
    const meta = makeMeta();
    const file = makeFile('att-1', 'dec-2026.pdf', {
      parse: { pageCount: 2, scannedPages: [], docs: [], parsedAt: '2027-01-05T00:00:00Z' },
    });
    const pagesByFile = {
      'att-1': [
        'ACME TRADING LIMITED\nA/C ****4471\nFrom 01-Dec-2026 To 31-Dec-2026\nPage 1 of 3',
        'Closing balance: 10,000.00\nPage 3 of 3',
      ],
    };

    const out = runDocumentChecks(meta, [file], pagesByFile, baseSettings);
    const complete = out.results.find((r) => r.check === 'complete')!;

    expect(complete.verdict).toBe('fail');
    const reason = complete.reasons.find((r) => r.code === 'PAGES_MISSING');
    expect(reason).toBeDefined();
    expect(reason!.audience).toBe('both');
    expect(reason!.message).toBe(
      'Pages 2 of 3 are missing. Upload the complete statement.'
    );
  });

  test('multiple missing pages lists all missing page numbers', () => {
    const meta = makeMeta();
    const file = makeFile('att-1', 'dec-2026.pdf', {
      parse: { pageCount: 3, scannedPages: [], docs: [], parsedAt: '2027-01-05T00:00:00Z' },
    });
    const pagesByFile = {
      'att-1': [
        'ACME TRADING LIMITED\nA/C ****4471\nPeriod: 2026-12-01 to 2026-12-31\nPage 1 of 5',
        'Transactions\nPage 3 of 5',
        'Summary\nPage 5 of 5',
      ],
    };

    const out = runDocumentChecks(meta, [file], pagesByFile, baseSettings);
    const complete = out.results.find((r) => r.check === 'complete')!;

    expect(complete.verdict).toBe('fail');
    const reason = complete.reasons.find((r) => r.code === 'PAGES_MISSING');
    expect(reason!.message).toBe(
      'Pages 2, 4 of 5 are missing. Upload the complete statement.'
    );
  });

  test('period not printed results in review with PERIOD_UNREAD (auditor)', () => {
    const meta = makeMeta();
    const file = makeFile('att-1', 'dec-2026.pdf');
    const pagesByFile = {
      'att-1': ['ACME TRADING LIMITED\nA/C ****4471\nClosing Balance: 5,000.00'],
    };

    const out = runDocumentChecks(meta, [file], pagesByFile, baseSettings);
    const complete = out.results.find((r) => r.check === 'complete')!;

    expect(complete.verdict).toBe('review');
    expect(out.overall).toBe('review');
    const reason = complete.reasons.find((r) => r.code === 'PERIOD_UNREAD');
    expect(reason).toBeDefined();
    expect(reason!.audience).toBe('auditor');
  });

  test('monthly Oct-Dec with Nov missing fails complete with MONTHS_MISSING', () => {
    const meta = makeMeta({
      periodStart: '2026-10-01',
      periodEnd: '2026-12-31',
      monthly: true,
    });
    const oct = makeFile('att-oct', 'oct-2026.pdf');
    const dec = makeFile('att-dec', 'dec-2026.pdf');
    const pagesByFile = {
      'att-oct': ['ACME TRADING LIMITED\nA/C ****4471\nStatement period: 01-Oct-2026 to 31-Oct-2026'],
      'att-dec': ['ACME TRADING LIMITED\nA/C ****4471\nStatement period: 01-Dec-2026 to 31-Dec-2026'],
    };

    const out = runDocumentChecks(meta, [oct, dec], pagesByFile, baseSettings);
    const complete = out.results.find((r) => r.check === 'complete')!;

    expect(complete.verdict).toBe('fail');
    expect(out.overall).toBe('fail');
    const reason = complete.reasons.find((r) => r.code === 'MONTHS_MISSING');
    expect(reason).toBeDefined();
    expect(reason!.audience).toBe('both');
    expect(reason!.message).toBe('Missing statements for November 2026. Upload them.');
  });

  test('monthly Oct-Dec with all three months present passes', () => {
    const meta = makeMeta({
      periodStart: '2026-10-01',
      periodEnd: '2026-12-31',
      monthly: true,
    });
    const oct = makeFile('att-oct', 'oct-2026.pdf');
    const nov = makeFile('att-nov', 'nov-2026.pdf');
    const dec = makeFile('att-dec', 'dec-2026.pdf');
    const pagesByFile = {
      'att-oct': ['ACME TRADING LIMITED\nA/C ****4471\nPeriod: 01/10/2026 - 31/10/2026'],
      'att-nov': ['ACME TRADING LIMITED\nA/C ****4471\nFrom 01-Nov-2026 To 30-Nov-2026'],
      'att-dec': ['ACME TRADING LIMITED\nA/C ****4471\nStatement period: 2026-12-01 to 2026-12-31'],
    };

    const out = runDocumentChecks(meta, [oct, nov, dec], pagesByFile, baseSettings);

    expect(out.overall).toBe('pass');
  });

  test('unreadable active file downgrades MONTHS_MISSING to review', () => {
    const meta = makeMeta({
      periodStart: '2026-10-01',
      periodEnd: '2026-12-31',
      monthly: true,
    });
    const oct = makeFile('att-oct', 'oct-2026.pdf');
    const novScanned = makeFile('att-nov', 'nov-2026-scan.pdf', {
      parse: { pageCount: 1, scannedPages: [1], docs: [], parsedAt: '2027-01-05T00:00:00Z' },
    });
    const dec = makeFile('att-dec', 'dec-2026.pdf');
    const pagesByFile = {
      'att-oct': ['ACME TRADING LIMITED\nA/C ****4471\nStatement period: 01-Oct-2026 to 31-Oct-2026'],
      'att-nov': [''],
      'att-dec': ['ACME TRADING LIMITED\nA/C ****4471\nStatement period: 01-Dec-2026 to 31-Dec-2026'],
    };

    const out = runDocumentChecks(meta, [oct, novScanned, dec], pagesByFile, baseSettings);
    const complete = out.results.find((r) => r.check === 'complete')!;

    expect(complete.verdict).toBe('review');
    expect(out.overall).toBe('review');
  });

  test('unreadable active file downgrades PERIOD_SHORT to review', () => {
    const meta = makeMeta();
    const part1 = makeFile('att-1', 'dec-part1.pdf');
    const part2Err = makeFile('att-2', 'dec-part2.pdf', {
      parse: {
        pageCount: 0,
        scannedPages: [],
        docs: [],
        error: 'Corrupt PDF',
        parsedAt: '2027-01-05T00:00:00Z',
      },
    });
    const pagesByFile = {
      'att-1': ['ACME TRADING LIMITED\nA/C ****4471\nStatement period: 01-Dec-2026 to 15-Dec-2026'],
    };

    const out = runDocumentChecks(meta, [part1, part2Err], pagesByFile, baseSettings);
    const complete = out.results.find((r) => r.check === 'complete')!;

    expect(complete.verdict).toBe('review');
    expect(out.overall).toBe('review');
  });

  test('ignores withdrawn and deleted files and deduplicates identical active files', () => {
    const meta = makeMeta();
    const withdrawnWrong = makeFile('att-bad', 'wrong.pdf', { state: 'withdrawn' });
    const deletedWrong = makeFile('att-del', 'deleted.pdf', { state: 'deleted' });
    const good1 = makeFile('att-1', 'dec-2026.pdf', { sha256: 'same-hash' });
    const good2 = makeFile('att-2', 'dec-2026-copy.pdf', { sha256: 'same-hash' });
    const pagesByFile = {
      'att-bad': ['Account Name: Wrong Co\nA/C ****9982\nPeriod: 01-Dec-2026 to 10-Dec-2026'],
      'att-del': ['Account Name: Wrong Co\nA/C ****9982\nPeriod: 01-Dec-2026 to 10-Dec-2026'],
      'att-1': ['ACME TRADING LIMITED\nA/C ****4471\nStatement period: 01-Dec-2026 to 31-Dec-2026'],
      'att-2': ['ACME TRADING LIMITED\nA/C ****4471\nStatement period: 01-Dec-2026 to 31-Dec-2026'],
    };

    const out = runDocumentChecks(
      meta,
      [withdrawnWrong, deletedWrong, good1, good2],
      pagesByFile,
      baseSettings
    );

    expect(out.overall).toBe('pass');
    expect(out.warnings).toHaveLength(1);
    expect(out.warnings[0].code).toBe('DUPLICATE_FILE');
  });
  test("monthly Oct-Dec with an unparsed period on Nov downgrades to review instead of hard-failing", () => {
    const meta = makeMeta({
      periodStart: "2026-10-01",
      periodEnd: "2026-12-31",
      monthly: true,
    });
    const oct = makeFile("att-oct", "oct-2026.pdf");
    const nov = makeFile("att-nov", "nov-2026.pdf");
    const dec = makeFile("att-dec", "dec-2026.pdf");
    const pagesByFile = {
      "att-oct": ["ACME TRADING LIMITED\nA/C ****4471\nStatement period: 01-Oct-2026 to 31-Oct-2026"],
      "att-nov": ["ACME TRADING LIMITED\nA/C ****4471\nOpening balance: 1,000.00\nClosing balance: 2,500.00"],
      "att-dec": ["ACME TRADING LIMITED\nA/C ****4471\nStatement period: 01-Dec-2026 to 31-Dec-2026"],
    };

    const out = runDocumentChecks(meta, [oct, nov, dec], pagesByFile, baseSettings);
    const complete = out.results.find((r) => r.check === "complete")!;

    expect(complete.verdict).toBe("review");
    expect(out.overall).toBe("review");
    expect(complete.reasons.some((r) => r.code === "PERIOD_UNREAD" && r.audience === "auditor")).toBe(true);
  });

  test("non-monthly multi-file upload with an unparsed period downgrades PERIOD_SHORT to review", () => {
    const meta = makeMeta();
    const part1 = makeFile("att-1", "dec-part1.pdf");
    const part2 = makeFile("att-2", "dec-part2.pdf");
    const pagesByFile = {
      "att-1": ["ACME TRADING LIMITED\nA/C ****4471\nStatement period: 01-Dec-2026 to 15-Dec-2026"],
      "att-2": ["ACME TRADING LIMITED\nA/C ****4471\nTransactions continued\nClosing balance: 4,000.00"],
    };

    const out = runDocumentChecks(meta, [part1, part2], pagesByFile, baseSettings);
    const complete = out.results.find((r) => r.check === "complete")!;

    expect(complete.verdict).toBe("review");
    expect(out.overall).toBe("review");
    expect(complete.reasons.some((r) => r.code === "PERIOD_UNREAD" && r.audience === "auditor")).toBe(true);
  });

  test("repeated Page n of m in both header and footer of each page does not trigger PAGES_MISSING", () => {
    const meta = makeMeta();
    const file = makeFile("att-1", "dec-2026.pdf", {
      parse: { pageCount: 3, scannedPages: [], docs: [], parsedAt: "2027-01-05T00:00:00Z" },
    });
    const pagesByFile = {
      "att-1": [
        "Page 1 of 3\nACME TRADING LIMITED\nA/C ****4471\nStatement period: 01-Dec-2026 to 31-Dec-2026\nPage 1 of 3",
        "Page 2 of 3\nTransactions\nPage 2 of 3",
        "Page 3 of 3\nClosing balance: 10,000.00\nPage 3 of 3",
      ],
    };

    const out = runDocumentChecks(meta, [file], pagesByFile, baseSettings);
    const complete = out.results.find((r) => r.check === "complete")!;

    expect(complete.verdict).toBe("pass");
    expect(complete.reasons).toEqual([]);
    expect(out.overall).toBe("pass");
  });

  test("non-contiguous intervals fail with non-contradictory PERIOD_SHORT dates", () => {
    const meta = makeMeta();
    const early = makeFile("att-1", "dec-early.pdf");
    const late = makeFile("att-2", "dec-late.pdf");
    const pagesByFile = {
      "att-1": ["ACME TRADING LIMITED\nA/C ****4471\nStatement period: 01-Dec-2026 to 10-Dec-2026"],
      "att-2": ["ACME TRADING LIMITED\nA/C ****4471\nStatement period: 20-Dec-2026 to 31-Dec-2026"],
    };

    const out = runDocumentChecks(meta, [early, late], pagesByFile, baseSettings);
    const complete = out.results.find((r) => r.check === "complete")!;

    expect(complete.verdict).toBe("fail");
    const reason = complete.reasons.find((r) => r.code === "PERIOD_SHORT")!;
    expect(reason).toBeDefined();
    expect(reason.message).toBe(
      "Statement covers 20 Dec 2026 to 31 Dec 2026; the request asks for 1 Dec 2026 to 31 Dec 2026. Upload the statement for the full period."
    );
  });


  test("A/C Title: Apex Trading Limited vs Acme Trading Ltd -> WRONG_ENTITY", () => {
    const stmt = [
      "Harbour Commercial Bank",
      "Bank Statement",
      "A/C Title: Apex Trading Limited",
      "Account Number: 100234471",
      "Statement Period: 01 Dec 2026 to 31 Dec 2026",
      "Opening Balance 50,000.00",
      "Closing Balance 62,000.00",
      "Page 1 of 1",
    ].join("\n");
    const out = runDocumentChecks(
      makeMeta({
        entityName: "Acme Trading Ltd",
        accountRef: "4471",
        periodStart: "2026-12-01",
        periodEnd: "2026-12-31",
        monthly: false,
      }),
      [makeFile("f-1", "stmt.pdf")],
      { "f-1": [stmt] },
      baseSettings
    );
    expect(out.overall).toBe("fail");
    const linked = out.results.find((r) => r.check === "linked")!;
    expect(linked.reasons.some((r) => r.code === "WRONG_ENTITY")).toBe(true);
  });

  test("A/C Title: Acme Trading Limited vs Acme Trading Ltd -> pass", () => {
    const stmt = [
      "Harbour Commercial Bank",
      "Bank Statement",
      "A/C Title: Acme Trading Limited",
      "Account Number: 100234471",
      "Statement Period: 01 Dec 2026 to 31 Dec 2026",
      "Opening Balance 50,000.00",
      "Closing Balance 62,000.00",
      "Page 1 of 1",
    ].join("\n");
    const out = runDocumentChecks(
      makeMeta({
        entityName: "Acme Trading Ltd",
        accountRef: "4471",
        periodStart: "2026-12-01",
        periodEnd: "2026-12-31",
        monthly: false,
      }),
      [makeFile("f-1", "stmt.pdf")],
      { "f-1": [stmt] },
      baseSettings
    );
    expect(out.overall).toBe("pass");
  });

  test("parses compact period range with no spaces around separator (Period: 01/12/2026-31/12/2026 and standalone)", () => {
    const stmt1 = [
      "Harbour Commercial Bank",
      "Account Name: Acme Trading Ltd",
      "Account Number: 100234471",
      "Period: 01/12/2026-31/12/2026",
      "Page 1 of 1",
    ].join("\n");
    const out1 = runDocumentChecks(
      makeMeta({
        entityName: "Acme Trading Ltd",
        accountRef: "4471",
        periodStart: "2026-12-01",
        periodEnd: "2026-12-31",
        monthly: false,
      }),
      [makeFile("f-1", "stmt1.pdf")],
      { "f-1": [stmt1] },
      baseSettings
    );
    expect(out1.overall).toBe("pass");

    const stmt2 = [
      "Harbour Commercial Bank",
      "Account Name: Acme Trading Ltd",
      "Account Number: 100234471",
      "01/12/2026–31/12/2026",
      "Page 1 of 1",
    ].join("\n");
    const out2 = runDocumentChecks(
      makeMeta({
        entityName: "Acme Trading Ltd",
        accountRef: "4471",
        periodStart: "2026-12-01",
        periodEnd: "2026-12-31",
        monthly: false,
      }),
      [makeFile("f-2", "stmt2.pdf")],
      { "f-2": [stmt2] },
      baseSettings
    );
    expect(out2.overall).toBe("pass");

    const stmt3 = [
      "Harbour Commercial Bank",
      "Account Name: Acme Trading Ltd",
      "Account Number: 100234471",
      "01/12/2026 to 31/12/2026",
      "Page 1 of 1",
    ].join("\n");
    const out3 = runDocumentChecks(
      makeMeta({
        entityName: "Acme Trading Ltd",
        accountRef: "4471",
        periodStart: "2026-12-01",
        periodEnd: "2026-12-31",
        monthly: false,
      }),
      [makeFile("f-3", "stmt3.pdf")],
      { "f-3": [stmt3] },
      baseSettings
    );
    expect(out3.overall).toBe("pass");
  });

  test("parses month-only statements including leap years", () => {
    const stmt1 = [
      "Harbour Commercial Bank",
      "Statement for the month of December 2026",
      "Account Name: Acme Trading Ltd",
      "Account Number: 100234471",
      "Page 1 of 1",
    ].join("\n");
    const out1 = runDocumentChecks(
      makeMeta({
        entityName: "Acme Trading Ltd",
        accountRef: "4471",
        periodStart: "2026-12-01",
        periodEnd: "2026-12-31",
        monthly: false,
      }),
      [makeFile("f-1", "dec-stmt.pdf")],
      { "f-1": [stmt1] },
      baseSettings
    );
    expect(out1.overall).toBe("pass");

    const stmtLeap = [
      "Harbour Commercial Bank",
      "February 2024",
      "Account Name: Acme Trading Ltd",
      "Account Number: 100234471",
      "Page 1 of 1",
    ].join("\n");
    const outLeap = runDocumentChecks(
      makeMeta({
        entityName: "Acme Trading Ltd",
        accountRef: "4471",
        periodStart: "2024-02-01",
        periodEnd: "2024-02-29",
        monthly: false,
      }),
      [makeFile("f-2", "feb-2024.pdf")],
      { "f-2": [stmtLeap] },
      baseSettings
    );
    expect(outLeap.overall).toBe("pass");
  });

  test("multi-file period coverage passes when split files cover full range and duplicate month counts once", () => {
    const part1 = [
      "Harbour Commercial Bank",
      "Account Name: Acme Trading Ltd",
      "Account Number: 100234471",
      "Period: 01/12/2026-15/12/2026",
      "Page 1 of 1",
    ].join("\n");
    const part2 = [
      "Harbour Commercial Bank",
      "Account Name: Acme Trading Ltd",
      "Account Number: 100234471",
      "Period: 16/12/2026-31/12/2026",
      "Page 1 of 1",
    ].join("\n");
    const outSplit = runDocumentChecks(
      makeMeta({
        entityName: "Acme Trading Ltd",
        accountRef: "4471",
        periodStart: "2026-12-01",
        periodEnd: "2026-12-31",
        monthly: false,
      }),
      [makeFile("f-1", "dec-part1.pdf"), makeFile("f-2", "dec-part2.pdf")],
      { "f-1": [part1], "f-2": [part2] },
      baseSettings
    );
    expect(outSplit.overall).toBe("pass");

    const nov1 = [
      "Harbour Commercial Bank",
      "Account Name: Acme Trading Ltd",
      "Account Number: 100234471",
      "Statement for the month of November 2026",
      "Page 1 of 1",
    ].join("\n");
    const nov2 = [
      "Harbour Commercial Bank",
      "Account Name: Acme Trading Ltd",
      "Account Number: 100234471",
      "Statement for November 2026",
      "Page 1 of 1",
    ].join("\n");
    const dec = [
      "Harbour Commercial Bank",
      "Account Name: Acme Trading Ltd",
      "Account Number: 100234471",
      "Statement for the month of December 2026",
      "Page 1 of 1",
    ].join("\n");
    const outDupMonth = runDocumentChecks(
      makeMeta({
        entityName: "Acme Trading Ltd",
        accountRef: "4471",
        periodStart: "2026-11-01",
        periodEnd: "2026-12-31",
        monthly: true,
      }),
      [
        makeFile("f-nov1", "nov-a.pdf"),
        makeFile("f-nov2", "nov-b.pdf"),
        makeFile("f-dec", "dec.pdf"),
      ],
      { "f-nov1": [nov1], "f-nov2": [nov2], "f-dec": [dec] },
      baseSettings
    );
    expect(outDupMonth.overall).toBe("pass");
  });

  test("parses uppercase 2-digit year period range 01-DEC-26 TO 31-DEC-26 as pass and 20-DEC-26 as PERIOD_SHORT", () => {
    const fullText = [
      "Harbour Commercial Bank",
      "Account Name: Acme Trading Ltd",
      "Account Number: 100234471",
      "01-DEC-26 TO 31-DEC-26",
      "Page 1 of 1",
    ].join("\n");
    const shortText = [
      "Harbour Commercial Bank",
      "Account Name: Acme Trading Ltd",
      "Account Number: 100234471",
      "01-DEC-26 TO 20-DEC-26",
      "Page 1 of 1",
    ].join("\n");
    const meta = makeMeta({
      entityName: "Acme Trading Ltd",
      accountRef: "4471",
      periodStart: "2026-12-01",
      periodEnd: "2026-12-31",
    });

    const passOut = runDocumentChecks(
      meta,
      [makeFile("f-full", "dec-full.pdf")],
      { "f-full": [fullText] },
      baseSettings
    );
    expect(passOut.overall).toBe("pass");

    const failOut = runDocumentChecks(
      meta,
      [makeFile("f-short", "dec-short.pdf")],
      { "f-short": [shortText] },
      baseSettings
    );
    expect(failOut.overall).toBe("fail");
    const complete = failOut.results.find((r) => r.check === "complete")!;
    expect(complete.reasons.some((r) => r.code === "PERIOD_SHORT")).toBe(true);
  });


  test("detects missing pages from Page n/m, Page n / m, and Pg n/m markers", () => {
    const header = [
      "Account Holder: Acme Trading Ltd",
      "Account No: 1234564471",
      "Statement Period: 01/12/2026 to 31/12/2026",
    ].join("\n");
    const meta = makeMeta({
      entityName: "Acme Trading Ltd",
      accountRef: "4471",
      periodStart: "2026-12-01",
      periodEnd: "2026-12-31",
    });

    const pageSlashMissing = runDocumentChecks(
      meta,
      [makeFile("f-1", "stmt1.pdf")],
      { "f-1": [header + "\nPage 1/3", header + "\nPage 3/3"] },
      baseSettings
    );
    expect(pageSlashMissing.overall).toBe("fail");
    expect(
      pageSlashMissing.results.find((r) => r.check === "complete")!.reasons.some((r) => r.code === "PAGES_MISSING")
    ).toBe(true);

    const pgSlashMissing = runDocumentChecks(
      meta,
      [makeFile("f-2", "stmt2.pdf")],
      { "f-2": [header + "\nPg 1/3", header + "\nPg 3/3"] },
      baseSettings
    );
    expect(pgSlashMissing.overall).toBe("fail");
    expect(
      pgSlashMissing.results.find((r) => r.check === "complete")!.reasons.some((r) => r.code === "PAGES_MISSING")
    ).toBe(true);

    const spacedSlashMissing = runDocumentChecks(
      meta,
      [makeFile("f-3", "stmt3.pdf")],
      { "f-3": [header + "\nPage 1 / 3", header + "\nPage 3 / 3"] },
      baseSettings
    );
    expect(spacedSlashMissing.overall).toBe("fail");
    expect(
      spacedSlashMissing.results.find((r) => r.check === "complete")!.reasons.some((r) => r.code === "PAGES_MISSING")
    ).toBe(true);
  });

  test("transaction rows starting with dd/mm (04/12, 10/12, 17/12) and no page markers -> no PAGES_MISSING", () => {
    const stmt = [
      "Harbour Commercial Bank",
      "Account Holder: Acme Trading Ltd",
      "Account No: 1234564471",
      "Statement Period: 01/12/2026 to 31/12/2026",
      "04/12  transfer ref 103  50,000.00",
      "10/12  supplier payment  25,000.00",
      "17/12  customer receipt  80,000.00",
      "Closing Balance: 105,000.00",
    ].join("\n");
    const meta = makeMeta({
      entityName: "Acme Trading Ltd",
      accountRef: "4471",
      periodStart: "2026-12-01",
      periodEnd: "2026-12-31",
    });
    const out = runDocumentChecks(
      meta,
      [makeFile("f-ddmm", "stmt-ddmm.pdf")],
      { "f-ddmm": [stmt] },
      baseSettings
    );
    expect(out.overall).toBe("pass");
    expect(
      out.results.find((r) => r.check === "complete")!.reasons.some((r) => r.code === "PAGES_MISSING")
    ).toBe(false);
  });

  test("page markers with conflicting totals (Page 1/3 and Page 2/4) are ignored", () => {
    const header = [
      "Account Holder: Acme Trading Ltd",
      "Account No: 1234564471",
      "Statement Period: 01/12/2026 to 31/12/2026",
    ].join("\n");
    const meta = makeMeta({
      entityName: "Acme Trading Ltd",
      accountRef: "4471",
      periodStart: "2026-12-01",
      periodEnd: "2026-12-31",
    });
    const out = runDocumentChecks(
      meta,
      [makeFile("f-conflict", "stmt-conflict.pdf")],
      { "f-conflict": [header + "\nPage 1/3", header + "\nPage 2/4"] },
      baseSettings
    );
    expect(out.overall).toBe("pass");
    expect(
      out.results.find((r) => r.check === "complete")!.reasons.some((r) => r.code === "PAGES_MISSING")
    ).toBe(false);
  });

  test("columnar statement header (Branch | Account | Currency | From | To) -> pass, PERIOD_SHORT, and WRONG_ACCOUNT", () => {
    const meta = makeMeta({
      entityName: "Acme Trading Ltd",
      accountRef: "8812",
      periodStart: "2026-12-01",
      periodEnd: "2026-12-31",
    });

    const cleanPage = [
      "BANK STATEMENT",
      "Account Holder: Acme Trading Ltd",
      "Branch | Account | Currency | From | To",
      "Dhanmondi  CD-8812  BDT  01/12/2026  31/12/2026",
      "Opening Balance: 100,000.00",
      "Closing Balance: 120,000.00",
    ].join("\n");
    const cleanOut = runDocumentChecks(
      meta,
      [makeFile("f-col-1", "stmt-col-clean.pdf")],
      { "f-col-1": [cleanPage] },
      baseSettings
    );
    expect(cleanOut.overall).toBe("pass");

    const shortPage = cleanPage.replace("31/12/2026", "20/12/2026");
    const shortOut = runDocumentChecks(
      meta,
      [makeFile("f-col-2", "stmt-col-short.pdf")],
      { "f-col-2": [shortPage] },
      baseSettings
    );
    expect(shortOut.overall).toBe("fail");
    expect(shortOut.results.find((r) => r.check === "complete")!.reasons.some((r) => r.code === "PERIOD_SHORT")).toBe(true);

    const wrongAcctPage = cleanPage.replace("CD-8812", "CD-8128");
    const wrongAcctOut = runDocumentChecks(
      meta,
      [makeFile("f-col-3", "stmt-col-wrong.pdf")],
      { "f-col-3": [wrongAcctPage] },
      baseSettings
    );
    expect(wrongAcctOut.overall).toBe("fail");
    expect(wrongAcctOut.results.find((r) => r.check === "linked")!.reasons.some((r) => r.code === "WRONG_ACCOUNT")).toBe(true);
  });
});
