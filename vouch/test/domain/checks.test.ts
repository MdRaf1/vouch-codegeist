import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { RULE_VERSION, runChecks, runSampleChecks } from '../../src/domain/checks';
import { extractDocs } from '../../src/domain/extract';
import { formatAmountMinor, notFoundYetMessage } from '../../src/domain/messages';
import type { ExtractedDoc, FileRecord, RequestMeta, SampleLine, Settings } from '../../src/domain/types';

const __dirname = dirname(fileURLToPath(import.meta.url));
const labelsPath = resolve(__dirname, '../fixtures/gen/labels.json');

interface LabelDoc {
  pages: number[];
  docNumber: string | null;
  date: string | null;
  amountMinor: number | null;
  unreadable: boolean;
}

const labels = JSON.parse(readFileSync(labelsPath, 'utf8')) as Record<string, LabelDoc[]>;

const baseSettings: Settings = {
  projectKey: 'AUD',
  serviceDeskId: '1',
  requestTypeId: '10',
  entityName: 'Acme Trading Ltd',
  periodStart: '2026-01-01',
  periodEnd: '2026-12-31',
  currency: 'USD',
  amountToleranceMinor: 100,
  dateOrder: 'DMY',
  statusMap: {},
};

function linesFromIds(ids: string[]): SampleLine[] {
  return ids.map((id) => {
    const label = labels[`${id}.pdf`]?.[0];
    if (!label || !label.docNumber || !label.date || label.amountMinor === null) {
      throw new Error(`Missing fixture label for ${id}`);
    }
    return {
      id,
      docNumber: label.docNumber,
      date: label.date,
      amountMinor: label.amountMinor,
    };
  });
}

const FIXTURE_REQUESTS: Record<'PBC-001' | 'PBC-002' | 'PBC-003', { area: string; title: string; ids: string[] }> = {
  'PBC-001': {
    area: 'Revenue',
    title: 'Sales invoices S-01..S-10',
    ids: ['S-01', 'S-02', 'S-03', 'S-04', 'S-05', 'S-06', 'S-07', 'S-08', 'S-09', 'S-10'],
  },
  'PBC-002': {
    area: 'Revenue',
    title: 'Sales invoices S-11..S-15',
    ids: ['S-11', 'S-12', 'S-13', 'S-14', 'S-15'],
  },
  'PBC-003': {
    area: 'Purchases',
    title: 'Purchase invoices P-01..P-05',
    ids: ['P-01', 'P-02', 'P-03', 'P-04', 'P-05'],
  },
};

function makeMeta(ref: 'PBC-001' | 'PBC-002' | 'PBC-003'): RequestMeta {
  const req = FIXTURE_REQUESTS[ref];
  return {
    issueKey: `AUD-${ref.slice(-1)}`,
    ref,
    area: req.area,
    kind: 'sample',
    title: req.title,
    sampleLines: linesFromIds(req.ids),
    status: 'submitted',
  };
}

let attSeq = 1;

function fileFromLabel(
  fixtureName: string,
  overrides: Partial<Omit<FileRecord, 'parse'>> & {
    scannedPages?: number[];
    parseError?: string;
    docsOverride?: ExtractedDoc[];
  } = {}
): FileRecord {
  const id = `att-${attSeq++}`;
  const rawDocs = labels[fixtureName];
  if (!rawDocs && !overrides.docsOverride && !overrides.parseError) {
    throw new Error(`Missing label for ${fixtureName}`);
  }
  const docs: ExtractedDoc[] =
    overrides.docsOverride ??
    (rawDocs ?? []).map((d) => ({
      pages: d.pages,
      docNumber: d.docNumber,
      date: d.date,
      dateAmbiguous: false,
      amountMinor: d.amountMinor,
      counterparty: null,
      unreadable: d.unreadable,
    }));

  const isScan = fixtureName === 'scan-watermark.pdf';
  const scannedPages = overrides.scannedPages ?? (isScan ? [1] : []);
  const pageCount =
    docs.length > 0 ? Math.max(...docs.flatMap((d) => d.pages)) : scannedPages.length;

  return {
    attachmentId: overrides.attachmentId ?? id,
    issueKey: overrides.issueKey ?? 'AUD-1',
    displayName: overrides.displayName ?? fixtureName,
    sha256: overrides.sha256 ?? `sha-${fixtureName}`,
    mime: overrides.mime ?? 'application/pdf',
    size: overrides.size ?? 1024,
    state: overrides.state ?? 'active',
    uploadedAt: overrides.uploadedAt ?? '2026-08-01T00:00:00Z',
    parse: {
      pageCount,
      scannedPages,
      docs,
      ...(overrides.parseError ? { error: overrides.parseError } : {}),
      parsedAt: '2026-08-01T00:00:01Z',
    },
  };
}

describe('formatAmountMinor', () => {
  test('formats minor units with thousands separators and two decimals', () => {
    expect(formatAmountMinor(4520000)).toBe('45,200.00');
    expect(formatAmountMinor(5420000)).toBe('54,200.00');
    expect(formatAmountMinor(0)).toBe('0.00');
    expect(formatAmountMinor(5)).toBe('0.05');
    expect(formatAmountMinor(-125000)).toBe('-1,250.00');
    expect(formatAmountMinor(128435000)).toBe('1,284,350.00');
  });
});

describe('runSampleChecks', () => {
  test('exports RULE_VERSION as v2', () => {
    expect(RULE_VERSION).toBe('v2');
  });

  test('all 10 lines matched -> overall pass', () => {
    const meta = makeMeta('PBC-001');
    const files = Array.from({ length: 10 }, (_, i) =>
      fileFromLabel(`S-${String(i + 1).padStart(2, '0')}.pdf`)
    );

    const out = runSampleChecks(meta, files, baseSettings);

    expect(out.overall).toBe('pass');
    expect(out.warnings).toEqual([]);
    expect(out.lines).toHaveLength(10);
    expect(out.lines.every((l) => l.status === 'matched')).toBe(true);
    expect(out.results.find((r) => r.check === 'linked')?.verdict).toBe('pass');
    expect(out.results.find((r) => r.check === 'complete')?.verdict).toBe('pass');
  });

  test('3 missing -> Complete fail with exact message', () => {
    const meta = makeMeta('PBC-001');
    const missing = new Set([3, 6, 9]);
    const files = Array.from({ length: 10 }, (_, i) => i + 1)
      .filter((n) => !missing.has(n))
      .map((n) => fileFromLabel(`S-${String(n).padStart(2, '0')}.pdf`));

    const out = runSampleChecks(meta, files, baseSettings);

    expect(out.overall).toBe('fail');
    expect(out.results.find((r) => r.check === 'linked')?.verdict).toBe('pass');
    const complete = out.results.find((r) => r.check === 'complete');
    expect(complete?.verdict).toBe('fail');
    expect(complete?.reasons).toHaveLength(1);
    expect(complete?.reasons[0].code).toBe('MISSING_LINES');
    expect(complete?.reasons[0].message).toBe('7 of 10 received. Missing: S-03, S-06, S-09. Upload the invoices for these items.');
    expect(out.lines.filter((l) => l.status === 'missing').map((l) => l.lineId)).toEqual([
      'S-03',
      'S-06',
      'S-09',
    ]);
  });

  test('3 missing plus one scan -> Complete review (NOT_FOUND_YET) + SCANNED_PDF reason; overall review, not fail', () => {
    const meta = makeMeta('PBC-001');
    const missing = new Set([3, 6, 9]);
    const files = [
      ...Array.from({ length: 10 }, (_, i) => i + 1)
        .filter((n) => !missing.has(n))
        .map((n) => fileFromLabel(`S-${String(n).padStart(2, '0')}.pdf`)),
      fileFromLabel('scan-watermark.pdf'),
    ];

    const out = runSampleChecks(meta, files, baseSettings);

    expect(out.overall).toBe('review');
    expect(out.results.find((r) => r.check === 'linked')?.verdict).toBe('pass');
    const complete = out.results.find((r) => r.check === 'complete');
    expect(complete?.verdict).toBe('review');
    expect(complete?.reasons.find((r) => r.code === 'NOT_FOUND_YET')?.message).toBe(
      "Not found yet: 1 file couldn't be read."
    );
    const scannedReason = complete?.reasons.find((r) => r.code === 'SCANNED_PDF');
    expect(scannedReason).toBeDefined();
    expect(scannedReason?.audience).toBe('client');
    expect(scannedReason?.message).toBe(
      'scan-watermark.pdf is a scan. Upload the original export or a text-searchable PDF.'
    );
    expect(out.lines.filter((l) => l.status === 'unknown').map((l) => l.lineId)).toEqual([
      'S-03',
      'S-06',
      'S-09',
    ]);
    // Unreadable scan doc should NOT produce UNMATCHED_DOC warning
    expect(out.warnings).toEqual([]);
  });

  test('S-11 wrong amount (4520000 vs 5420000) -> Linked fail with formatted amounts', () => {
    const meta = makeMeta('PBC-002');
    const files = [
      fileFromLabel('S-11-wrong-amount.pdf'),
      fileFromLabel('S-12.pdf'),
      fileFromLabel('S-13.pdf'),
      fileFromLabel('S-14.pdf'),
      fileFromLabel('S-15.pdf'),
    ];

    const out = runSampleChecks(meta, files, baseSettings);

    expect(out.overall).toBe('fail');
    const linked = out.results.find((r) => r.check === 'linked');
    expect(linked?.verdict).toBe('fail');
    expect(linked?.reasons).toHaveLength(1);
    expect(linked?.reasons[0]).toMatchObject({
      code: 'AMOUNT_MISMATCH',
      lineId: 'S-11',
      audience: 'both',
      message:
        'INV-2026-011 shows 45,200.00, but the ledger records 54,200.00 for S-11. Upload the correct invoice or explain the difference in a reply.',
    });
    expect(out.lines.find((l) => l.lineId === 'S-11')?.status).toBe('mismatch');
    expect(out.results.find((r) => r.check === 'complete')?.verdict).toBe('pass');
  });

  test('same bytes uploaded twice -> DUPLICATE_FILE warning, never TWO_DOCS_ONE_LINE, overall pass', () => {
    const meta = makeMeta('PBC-001');
    const files = [
      fileFromLabel('S-01.pdf', { attachmentId: 'att-orig', sha256: 'same-sha-01' }),
      fileFromLabel('S-01-duplicate.pdf', { attachmentId: 'att-dup', sha256: 'same-sha-01' }),
      ...Array.from({ length: 9 }, (_, i) =>
        fileFromLabel(`S-${String(i + 2).padStart(2, '0')}.pdf`)
      ),
    ];

    const out = runSampleChecks(meta, files, baseSettings);

    expect(out.overall).toBe('pass');
    expect(out.results.find((r) => r.check === 'linked')?.verdict).toBe('pass');
    expect(out.results.find((r) => r.check === 'complete')?.verdict).toBe('pass');
    expect(out.warnings).toHaveLength(1);
    expect(out.warnings[0]).toMatchObject({
      code: 'DUPLICATE_FILE',
      message: 'S-01-duplicate.pdf is the same file as S-01.pdf. You can withdraw one of them.',
    });
  });

  test('withdrawn duplicate + active original -> no warning, pass', () => {
    const meta = makeMeta('PBC-001');
    const files = [
      fileFromLabel('S-01-duplicate.pdf', {
        attachmentId: 'att-dup',
        sha256: 'same-sha-01',
        state: 'withdrawn',
      }),
      fileFromLabel('S-01.pdf', {
        attachmentId: 'att-orig',
        sha256: 'same-sha-01',
        state: 'active',
      }),
      ...Array.from({ length: 9 }, (_, i) =>
        fileFromLabel(`S-${String(i + 2).padStart(2, '0')}.pdf`)
      ),
    ];

    const out = runSampleChecks(meta, files, baseSettings);

    expect(out.overall).toBe('pass');
    expect(out.warnings).toEqual([]);
  });

  test('two different invoices with the same number -> TWO_DOCS_ONE_LINE fail', () => {
    const meta = makeMeta('PBC-002');
    const files = [
      fileFromLabel('S-11.pdf', { sha256: 'sha-s11-a' }),
      fileFromLabel('S-11-wrong-amount.pdf', { sha256: 'sha-s11-b' }),
      fileFromLabel('S-12.pdf'),
      fileFromLabel('S-13.pdf'),
      fileFromLabel('S-14.pdf'),
      fileFromLabel('S-15.pdf'),
    ];

    const out = runSampleChecks(meta, files, baseSettings);

    expect(out.overall).toBe('fail');
    const linked = out.results.find((r) => r.check === 'linked');
    expect(linked?.verdict).toBe('fail');
    expect(linked?.reasons).toContainEqual(
      expect.objectContaining({
        code: 'TWO_DOCS_ONE_LINE',
        lineId: 'S-11',
        message:
          'More than one document matches S-11 (INV-2026-011). Reply to tell us why there is more than one, or withdraw the extra file.',
      })
    );
    expect(out.lines.find((l) => l.lineId === 'S-11')?.status).toBe('mismatch');
  });

  test('delivery note -> UNMATCHED_DOC warning only, overall pass', () => {
    const meta = makeMeta('PBC-002');
    const files = [
      fileFromLabel('merged-5-invoices.pdf'),
      fileFromLabel('delivery-note.pdf'),
    ];

    const out = runSampleChecks(meta, files, baseSettings);

    expect(out.overall).toBe('pass');
    expect(out.warnings).toHaveLength(1);
    expect(out.warnings[0]).toMatchObject({
      code: 'UNMATCHED_DOC',
      message:
        "delivery-note.pdf (page 1) doesn't match any requested item. Withdraw it if it was uploaded by mistake.",
    });
  });

  test('ambiguous date difference -> Linked review (DATE_UNCERTAIN), never fail', () => {
    const meta = makeMeta('PBC-002');
    const files = [
      fileFromLabel('S-11.pdf', {
        docsOverride: [
          {
            pages: [1],
            docNumber: 'INV-2026-011',
            date: '2026-08-05',
            dateAmbiguous: true,
            amountMinor: 5420000,
            counterparty: null,
            unreadable: false,
          },
        ],
      }),
      fileFromLabel('S-12.pdf'),
      fileFromLabel('S-13.pdf'),
      fileFromLabel('S-14.pdf'),
      fileFromLabel('S-15.pdf'),
    ];

    const out = runSampleChecks(meta, files, baseSettings);

    expect(out.overall).toBe('review');
    const linked = out.results.find((r) => r.check === 'linked');
    expect(linked?.verdict).toBe('review');
    expect(linked?.reasons).toHaveLength(1);
    expect(linked?.reasons[0]).toMatchObject({
      code: 'DATE_UNCERTAIN',
      lineId: 'S-11',
      audience: 'both',
    });
  });

  test('unambiguous date difference -> Linked fail (DATE_MISMATCH)', () => {
    const meta = makeMeta('PBC-002');
    const files = [
      fileFromLabel('S-11.pdf', {
        docsOverride: [
          {
            pages: [1],
            docNumber: 'INV-2026-011',
            date: '2026-08-20',
            dateAmbiguous: false,
            amountMinor: 5420000,
            counterparty: null,
            unreadable: false,
          },
        ],
      }),
      fileFromLabel('S-12.pdf'),
      fileFromLabel('S-13.pdf'),
      fileFromLabel('S-14.pdf'),
      fileFromLabel('S-15.pdf'),
    ];

    const out = runSampleChecks(meta, files, baseSettings);

    expect(out.overall).toBe('fail');
    const linked = out.results.find((r) => r.check === 'linked');
    expect(linked?.verdict).toBe('fail');
    expect(linked?.reasons[0]).toMatchObject({
      code: 'DATE_MISMATCH',
      lineId: 'S-11',
      audience: 'both',
    });
  });

  test('amount tolerance boundary: diff === tolerance passes, diff === tolerance + 1 fails', () => {
    const meta = makeMeta('PBC-002');
    const rest = [
      fileFromLabel('S-12.pdf'),
      fileFromLabel('S-13.pdf'),
      fileFromLabel('S-14.pdf'),
      fileFromLabel('S-15.pdf'),
    ];

    const atBoundary = runSampleChecks(
      meta,
      [
        fileFromLabel('S-11.pdf', {
          docsOverride: [
            {
              pages: [1],
              docNumber: 'INV-2026-011',
              date: '2026-08-15',
              dateAmbiguous: false,
              amountMinor: 5420000 + baseSettings.amountToleranceMinor,
              counterparty: null,
              unreadable: false,
            },
          ],
        }),
        ...rest,
      ],
      baseSettings
    );
    expect(atBoundary.overall).toBe('pass');

    const overBoundary = runSampleChecks(
      meta,
      [
        fileFromLabel('S-11.pdf', {
          docsOverride: [
            {
              pages: [1],
              docNumber: 'INV-2026-011',
              date: '2026-08-15',
              dateAmbiguous: false,
              amountMinor: 5420000 + baseSettings.amountToleranceMinor + 1,
              counterparty: null,
              unreadable: false,
            },
          ],
        }),
        ...rest,
      ],
      baseSettings
    );
    expect(overBoundary.overall).toBe('fail');
    expect(overBoundary.results.find((r) => r.check === 'linked')?.reasons[0].code).toBe(
      'AMOUNT_MISMATCH'
    );
  });

  test('matches by amount (within tolerance) and date when docNumber is null', () => {
    const meta = makeMeta('PBC-002');
    const files = [
      fileFromLabel('S-11.pdf', {
        docsOverride: [
          {
            pages: [1],
            docNumber: null,
            date: '2026-08-15',
            dateAmbiguous: false,
            amountMinor: 5420050, // within 100 minor units tolerance
            counterparty: null,
            unreadable: false,
          },
        ],
      }),
      fileFromLabel('S-12.pdf'),
      fileFromLabel('S-13.pdf'),
      fileFromLabel('S-14.pdf'),
      fileFromLabel('S-15.pdf'),
    ];

    const out = runSampleChecks(meta, files, baseSettings);

    expect(out.overall).toBe('pass');
    expect(out.warnings).toEqual([]);
    expect(out.lines.find((l) => l.lineId === 'S-11')?.status).toBe('matched');
  });

  test('active file with parse.error triggers uncertainty rule without SCANNED_PDF', () => {
    const meta = makeMeta('PBC-002');
    const files = [
      fileFromLabel('S-11.pdf'),
      fileFromLabel('S-12.pdf'),
      fileFromLabel('S-13.pdf'),
      fileFromLabel('S-14.pdf'),
      fileFromLabel('corrupt.pdf', {
        docsOverride: [],
        scannedPages: [],
        parseError: 'Invalid PDF header',
      }),
    ];

    const out = runSampleChecks(meta, files, baseSettings);

    expect(out.overall).toBe('review');
    const complete = out.results.find((r) => r.check === 'complete');
    expect(complete?.verdict).toBe('review');
    expect(complete?.reasons).toHaveLength(1);
    expect(complete?.reasons[0]).toMatchObject({
      code: 'NOT_FOUND_YET',
      message: "Not found yet: 1 file couldn't be read.",
    });
    expect(out.lines.find((l) => l.lineId === 'S-15')?.status).toBe('unknown');
  });

  test('proven Linked failure plus unreadable file still gives overall fail', () => {
    const meta = makeMeta('PBC-002');
    const files = [
      fileFromLabel('S-11-wrong-amount.pdf'),
      fileFromLabel('S-12.pdf'),
      fileFromLabel('S-13.pdf'),
      fileFromLabel('S-14.pdf'),
      fileFromLabel('scan-watermark.pdf'),
    ];

    const out = runSampleChecks(meta, files, baseSettings);

    expect(out.overall).toBe('fail');
    expect(out.results.find((r) => r.check === 'linked')?.verdict).toBe('fail');
    expect(out.results.find((r) => r.check === 'complete')?.verdict).toBe('review');
    expect(out.lines.find((l) => l.lineId === 'S-11')?.status).toBe('mismatch');
    expect(out.lines.find((l) => l.lineId === 'S-15')?.status).toBe('unknown');
  });

  test('all lines matched plus active scan -> Complete pass, overall pass, SCANNED_PDF still included', () => {
    const meta = makeMeta('PBC-002');
    const files = [
      fileFromLabel('merged-5-invoices.pdf'),
      fileFromLabel('scan-watermark.pdf'),
    ];

    const out = runSampleChecks(meta, files, baseSettings);

    expect(out.overall).toBe('pass');
    const complete = out.results.find((r) => r.check === 'complete');
    expect(complete?.verdict).toBe('pass');
    expect(complete?.reasons.some((r) => r.code === 'SCANNED_PDF')).toBe(true);
    expect(complete?.reasons.some((r) => r.code === 'NOT_FOUND_YET')).toBe(false);
  });

  test('multiple undownloaded error files with empty sha256 produce no DUPLICATE_FILE warning and count all as unreadable', () => {
    const meta = makeMeta('PBC-002');
    const files: FileRecord[] = [
      {
        attachmentId: 'att-big',
        issueKey: meta.issueKey,
        displayName: 'huge.pdf',
        sha256: '',
        mime: 'application/pdf',
        size: 11 * 1024 * 1024,
        state: 'active',
        uploadedAt: '2026-12-10T00:00:00.000Z',
        parse: {
          pageCount: 0,
          scannedPages: [],
          docs: [],
          error: 'too large',
          parsedAt: '2026-12-10T00:00:00.000Z',
        },
      },
      {
        attachmentId: 'att-doc',
        issueKey: meta.issueKey,
        displayName: 'notes.docx',
        sha256: '',
        mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        size: 4000,
        state: 'active',
        uploadedAt: '2026-12-10T00:00:00.000Z',
        parse: {
          pageCount: 0,
          scannedPages: [],
          docs: [],
          error: 'unsupported type',
          parsedAt: '2026-12-10T00:00:00.000Z',
        },
      },
    ];

    const out = runSampleChecks(meta, files, baseSettings);

    expect(out.warnings.some((w) => w.code === 'DUPLICATE_FILE')).toBe(false);
    const complete = out.results.find((r) => r.check === 'complete');
    expect(complete?.verdict).toBe('review');
    expect(complete?.reasons.find((r) => r.code === 'NOT_FOUND_YET')?.message).toContain(
      "2 files couldn't be read"
    );
  });

  test("number match with amountMinor: null never passes -> overall review, status unverified, AMOUNT_UNREAD (auditor)", () => {
    const meta = makeMeta("PBC-002");
    const s11 = meta.sampleLines.find((l) => l.id === "S-11")!;
    const files = [
      fileFromLabel("S-11.pdf", {
        docsOverride: [
          {
            pages: [1],
            docNumber: s11.docNumber,
            date: s11.date,
            dateAmbiguous: false,
            amountMinor: null,
            counterparty: null,
            unreadable: false,
          },
        ],
      }),
      fileFromLabel("S-12.pdf"),
      fileFromLabel("S-13.pdf"),
      fileFromLabel("S-14.pdf"),
      fileFromLabel("S-15.pdf"),
    ];

    const out = runSampleChecks(meta, files, baseSettings);

    expect(out.overall).toBe("review");
    expect(out.overall).not.toBe("pass");
    const linked = out.results.find((r) => r.check === "linked");
    expect(linked?.verdict).toBe("review");
    expect(out.lines.find((l) => l.lineId === "S-11")?.status).toBe("unverified");
    const unreadReason = linked?.reasons.find((r) => r.code === "AMOUNT_UNREAD");
    expect(unreadReason).toBeDefined();
    expect(unreadReason?.audience).toBe("auditor");
    expect(unreadReason?.lineId).toBe("S-11");
    expect(unreadReason?.message).toBe(
      `${s11.docNumber} matched S-11, but its amount couldn't be read. Check it against ${formatAmountMinor(s11.amountMinor)}.`
    );
  });

  test("number match with amountMinor: null and unambiguous DATE_MISMATCH stays fail and mismatch", () => {
    const meta = makeMeta("PBC-002");
    const s11 = meta.sampleLines.find((l) => l.id === "S-11")!;
    const files = [
      fileFromLabel("S-11.pdf", {
        docsOverride: [
          {
            pages: [1],
            docNumber: s11.docNumber,
            date: "2026-01-01",
            dateAmbiguous: false,
            amountMinor: null,
            counterparty: null,
            unreadable: false,
          },
        ],
      }),
      fileFromLabel("S-12.pdf"),
      fileFromLabel("S-13.pdf"),
      fileFromLabel("S-14.pdf"),
      fileFromLabel("S-15.pdf"),
    ];

    const out = runSampleChecks(meta, files, baseSettings);

    expect(out.overall).toBe("fail");
    const linked = out.results.find((r) => r.check === "linked");
    expect(linked?.verdict).toBe("fail");
    expect(out.lines.find((l) => l.lineId === "S-11")?.status).toBe("mismatch");
    expect(linked?.reasons.some((r) => r.code === "DATE_MISMATCH")).toBe(true);
    expect(linked?.reasons.some((r) => r.code === "AMOUNT_UNREAD" && r.audience === "auditor")).toBe(true);
  });

  test("notFoundYetMessage uses singular for 1 file and plural for multiple files", () => {
    expect(notFoundYetMessage(1)).toBe("Not found yet: 1 file couldn't be read.");
    expect(notFoundYetMessage(2)).toBe("Not found yet: 2 files couldn't be read.");
  });

  test("money receipt prose amount (the sum of Taka 15,000.00): 51,000.00 ledger -> AMOUNT_MISMATCH; 15,000.00 -> pass", () => {
    const receiptText = [
      "MONEY RECEIPT",
      "Receipt No: MR-2026-501",
      "Date: 10/08/2026",
      "Received with thanks from Acme Trading Ltd the sum of Taka 15,000.00 only.",
    ].join("\n");
    const docs = extractDocs([receiptText], [], "DMY");
    const file: FileRecord = {
      attachmentId: "att-mr-1",
      issueKey: "AUD-MR",
      displayName: "MR-2026-501.pdf",
      sha256: "sha-mr-1",
      mime: "application/pdf",
      size: 1024,
      state: "active",
      uploadedAt: "2026-08-12T00:00:00Z",
      parse: {
        pageCount: 1,
        scannedPages: [],
        docs,
        parsedAt: "2026-08-12T00:00:00Z",
      },
    };

    const mismatchMeta: RequestMeta = {
      issueKey: "AUD-MR",
      ref: "PBC-MR-1",
      area: "Payables",
      kind: "sample",
      title: "Money receipts",
      sampleLines: [
        {
          id: "MR-01",
          docNumber: "MR-2026-501",
          date: "2026-08-10",
          amountMinor: 5100000,
        },
      ],
      status: "submitted",
    };
    const mismatchOut = runChecks(mismatchMeta, [file], { "att-mr-1": [receiptText] }, { ...baseSettings, currency: "BDT" });
    expect(mismatchOut.overall).toBe("fail");
    const linked = mismatchOut.results.find((r) => r.check === "linked")!;
    expect(linked.reasons.some((r) => r.code === "AMOUNT_MISMATCH")).toBe(true);

    const matchMeta: RequestMeta = {
      ...mismatchMeta,
      sampleLines: [{ ...mismatchMeta.sampleLines[0], amountMinor: 1500000 }],
    };
    const matchOut = runChecks(matchMeta, [file], { "att-mr-1": [receiptText] }, { ...baseSettings, currency: "BDT" });
    expect(matchOut.overall).toBe("pass");
  });

  test("hotel folio Departure: 20-11-2026 vs ledger 2026-11-02 returns DATE_MISMATCH (fail)", () => {
    const folioText = [
      "GRAND HOTEL FOLIO",
      "Invoice No: FOLIO-884",
      "Departure: 20-11-2026",
      "Total Due: 4,200.00",
    ].join("\n");
    const file: FileRecord = {
      attachmentId: "att-hf-1",
      displayName: "hotel-folio.pdf",
      mime: "application/pdf",
      size: 1024,
      sha256: "hash-hf-1",
      uploadedAt: "2026-11-25T10:00:00Z",
      state: "active",
      parse: { pageCount: 1, scannedPages: [], docs: [] },
    };
    const meta: RequestMeta = {
      issueKey: "VCH-200",
      ref: "PBC-200",
      area: "Travel",
      kind: "sample",
      title: "Travel expenses",
      sampleLines: [
        { id: "HF-01", docNumber: "FOLIO-884", date: "2026-11-02", amountMinor: 420000 },
      ],
      status: "submitted",
    };
    const out = runChecks(meta, [file], { "att-hf-1": [folioText] }, baseSettings);
    expect(out.overall).toBe("fail");
    const linked = out.results.find((r) => r.check === "linked")!;
    expect(linked.reasons.some((r) => r.code === "DATE_MISMATCH")).toBe(true);
  });

  test("matched document with no readable date returns review (DATE_UNREAD), not pass", () => {
    const invText = [
      "TAX INVOICE",
      "Invoice No: INV-NODATE-01",
      "Grand Total: 15,000.00",
    ].join("\n");
    const file: FileRecord = {
      attachmentId: "att-nd-1",
      displayName: "inv-nodate.pdf",
      mime: "application/pdf",
      size: 1024,
      sha256: "hash-nd-1",
      uploadedAt: "2026-11-25T10:00:00Z",
      state: "active",
      parse: { pageCount: 1, scannedPages: [], docs: [] },
    };
    const meta: RequestMeta = {
      issueKey: "VCH-201",
      ref: "PBC-201",
      area: "Purchases",
      kind: "sample",
      title: "Purchases sample",
      sampleLines: [
        { id: "L-ND", docNumber: "INV-NODATE-01", date: "2026-11-02", amountMinor: 1500000 },
      ],
      status: "submitted",
    };
    const out = runChecks(meta, [file], { "att-nd-1": [invText] }, baseSettings);
    expect(out.overall).toBe("review");
    const linked = out.results.find((r) => r.check === "linked")!;
    const reason = linked.reasons.find((r) => r.code === "DATE_UNREAD");
    expect(reason).toBeDefined();
    expect(reason?.audience).toBe("auditor");
    expect(reason?.message).toBe(
      "INV-NODATE-01 matched L-ND, but its date couldn't be read. Check it against 2 Nov 2026."
    );
    expect(out.lines[0].status).toBe("unverified");
  });

  test("debit note Amount debited: 12,600.00 vs ledger 16,200.00 returns AMOUNT_MISMATCH (fail)", () => {
    const dnText = [
      "DEBIT NOTE",
      "Debit Note No: DN-2026-09",
      "Date: 15/09/2026",
      "Amount debited: 12,600.00",
    ].join("\n");
    const file: FileRecord = {
      attachmentId: "att-dn-1",
      displayName: "dn-2026-09.pdf",
      mime: "application/pdf",
      size: 1024,
      sha256: "hash-dn-1",
      uploadedAt: "2026-09-20T10:00:00Z",
      state: "active",
      parse: { pageCount: 1, scannedPages: [], docs: [] },
    };
    const meta: RequestMeta = {
      issueKey: "VCH-202",
      ref: "PBC-202",
      area: "Purchases",
      kind: "sample",
      title: "Debit notes",
      sampleLines: [
        { id: "DN-01", docNumber: "DN-2026-09", date: "2026-09-15", amountMinor: 1620000 },
      ],
      status: "submitted",
    };
    const out = runChecks(meta, [file], { "att-dn-1": [dnText] }, baseSettings);
    expect(out.overall).toBe("fail");
    const linked = out.results.find((r) => r.check === "linked")!;
    expect(linked.reasons.some((r) => r.code === "AMOUNT_MISMATCH")).toBe(true);
  });

  test("readable unmatched file holding missing line amount returns review (POSSIBLE_MATCH), not MISSING_LINES", () => {
    const invText = [
      "COMMERCIAL INVOICE",
      "Supplier: Northwind Trading",
      "Date: 01/10/2026",
      "Grand Total: 7,850.00",
    ].join("\n");
    const file: FileRecord = {
      attachmentId: "att-pm-1",
      displayName: "supplier-bill.pdf",
      mime: "application/pdf",
      size: 1024,
      sha256: "hash-pm-1",
      uploadedAt: "2026-10-05T10:00:00Z",
      state: "active",
      parse: { pageCount: 1, scannedPages: [], docs: [] },
    };
    const meta: RequestMeta = {
      issueKey: "VCH-203",
      ref: "PBC-203",
      area: "Purchases",
      kind: "sample",
      title: "Possible match test",
      sampleLines: [
        { id: "L-1", docNumber: "INV-2026-0918", date: "2026-09-18", amountMinor: 785000 },
      ],
      status: "submitted",
    };
    const out = runChecks(meta, [file], { "att-pm-1": [invText] }, baseSettings);
    expect(out.overall).toBe("review");
    const complete = out.results.find((r) => r.check === "complete")!;
    expect(complete.verdict).toBe("review");
    const reason = complete.reasons.find((r) => r.code === "POSSIBLE_MATCH");
    expect(reason).toBeDefined();
    expect(reason?.audience).toBe("auditor");
    expect(reason?.message).toBe("supplier-bill.pdf may be L-1. Check it manually.");
    expect(complete.reasons.some((r) => r.code === "MISSING_LINES")).toBe(false);
    expect(out.lines[0].status).toBe("unverified");
  });


  test("foreign-currency invoice (USD vs BDT ledger) returns review (FOREIGN_CURRENCY), NOT AMOUNT_MISMATCH", () => {
    const invText = [
      "COMMERCIAL INVOICE",
      "Invoice No: INV-FX-901",
      "Date: 14/09/2026",
      "Total amount USD 2,500.00",
    ].join("\n");
    const file: FileRecord = {
      attachmentId: "att-fx-1",
      displayName: "usd-invoice.pdf",
      mime: "application/pdf",
      size: 1024,
      sha256: "hash-fx-1",
      uploadedAt: "2026-09-20T10:00:00Z",
      state: "active",
      parse: { pageCount: 1, scannedPages: [], docs: [] },
    };
    const meta: RequestMeta = {
      issueKey: "VCH-FX-1",
      ref: "PBC-FX-1",
      area: "Purchases",
      kind: "sample",
      title: "Foreign currency test",
      sampleLines: [
        { id: "L-1", docNumber: "INV-FX-901", date: "2026-09-14", amountMinor: 29375000 },
      ],
      status: "submitted",
    };
    const out = runChecks(meta, [file], { "att-fx-1": [invText] }, { ...baseSettings, currency: "BDT" });
    expect(out.overall).toBe("review");
    const linked = out.results.find((r) => r.check === "linked")!;
    expect(linked.verdict).toBe("review");
    const reason = linked.reasons.find((r) => r.code === "FOREIGN_CURRENCY");
    expect(reason).toBeDefined();
    expect(reason?.audience).toBe("auditor");
    expect(reason?.message).toBe("INV-FX-901 is in USD; the ledger is in BDT. Check the converted amount.");
    expect(linked.reasons.some((r) => r.code === "AMOUNT_MISMATCH")).toBe(false);
    expect(out.lines[0].status).toBe("unverified");

    // Same-currency BDT mismatch still fails with AMOUNT_MISMATCH
    const bdtInv = invText.replace("USD 2,500.00", "BDT 2,500.00");
    const outBdt = runChecks(meta, [file], { "att-fx-1": [bdtInv] }, { ...baseSettings, currency: "BDT" });
    expect(outBdt.overall).toBe("fail");
    expect(outBdt.results.find((r) => r.check === "linked")!.reasons.some((r) => r.code === "AMOUNT_MISMATCH")).toBe(true);
  });

  test("missing ZS-0612 & ZS-0712 with uploaded ZS-0812 having same fixed fee fails with MISSING_LINES, NOT POSSIBLE_MATCH", () => {
    const invText = [
      "MONTHLY SERVICE INVOICE",
      "Invoice No: ZS-0812",
      "Date: 12/08/2026",
      "Grand Total: BDT 45,000.00",
    ].join("\n");
    const file: FileRecord = {
      attachmentId: "att-zs-8",
      displayName: "zs-0812.pdf",
      mime: "application/pdf",
      size: 1024,
      sha256: "hash-zs-8",
      uploadedAt: "2026-08-15T10:00:00Z",
      state: "active",
      parse: { pageCount: 1, scannedPages: [], docs: [] },
    };
    const meta: RequestMeta = {
      issueKey: "VCH-ZS-1",
      ref: "PBC-ZS-1",
      area: "Operating Expenses",
      kind: "sample",
      title: "Monthly retainer invoices",
      sampleLines: [
        { id: "L-1", docNumber: "ZS-0612", date: "2026-06-12", amountMinor: 4500000 },
        { id: "L-2", docNumber: "ZS-0712", date: "2026-07-12", amountMinor: 4500000 },
      ],
      status: "submitted",
    };
    const out = runChecks(meta, [file], { "att-zs-8": [invText] }, { ...baseSettings, currency: "BDT" });
    expect(out.overall).toBe("fail");
    const complete = out.results.find((r) => r.check === "complete")!;
    expect(complete.verdict).toBe("fail");
    expect(complete.reasons.some((r) => r.code === "MISSING_LINES")).toBe(true);
    expect(complete.reasons.some((r) => r.code === "POSSIBLE_MATCH")).toBe(false);
  });
});
