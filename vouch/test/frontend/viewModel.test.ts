import { describe, expect, test } from 'vitest';
import type { CheckRun, FileRecord, RequestMeta, SampleLine, VouchStatus } from '../../src/domain/types';
import { normalizePortalView, toPortalView } from '../../src/frontend/viewModel';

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
