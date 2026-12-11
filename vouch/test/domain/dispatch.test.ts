import { describe, expect, test } from 'vitest';
import { RULE_VERSION, runChecks } from '../../src/domain/checks';
import type {
  FileRecord,
  Override,
  RequestKind,
  RequestMeta,
  Settings,
} from '../../src/domain/types';

const baseSettings: Settings = {
  projectKey: 'VCH',
  serviceDeskId: '1',
  requestTypeId: '10',
  entityName: 'Acme Corp',
  periodStart: '2025-01-01',
  periodEnd: '2025-12-31',
  currency: 'USD',
  amountToleranceMinor: 0,
  dateOrder: 'DMY',
  statusMap: {},
};

function makeMeta(kind: RequestKind, overrides: Partial<RequestMeta> = {}): RequestMeta {
  return {
    issueKey: 'VCH-1',
    ref: 'PBC-001',
    area: 'Revenue',
    kind,
    title: 'Test request',
    sampleLines: [],
    status: 'requested',
    ...overrides,
  };
}

describe('runChecks dispatch', () => {
  test('RULE_VERSION is v2', () => {
    expect(RULE_VERSION).toBe('v2');
  });

  test('sample meta runs only linked + complete in order', () => {
    const meta = makeMeta('sample', {
      owner: 'alice@example.com',
      dueDate: '2026-01-31',
      sampleLines: [
        { id: 'L1', docNumber: 'INV-1001', date: '2025-03-15', amountMinor: 50000 },
      ],
    });
    const file: FileRecord = {
      attachmentId: 'att-1',
      issueKey: 'VCH-1',
      displayName: 'INV-1001.pdf',
      sha256: 'hash-1',
      mime: 'application/pdf',
      size: 1024,
      state: 'active',
      uploadedAt: '2026-01-10T00:00:00Z',
      parse: {
        pageCount: 1,
        scannedPages: [],
        docs: [],
        parsedAt: '2026-01-10T00:00:00Z',
      },
    };
    const pagesByFile = {
      'att-1': ['INVOICE\nInvoice No: INV-1001\nDate: 15/03/2025\nTotal: USD 500.00'],
    };

    const out = runChecks(meta, [file], pagesByFile, baseSettings);

    expect(out.results.map((r) => r.check)).toEqual(['linked', 'complete']);
    expect(out.overall).toBe('pass');
    expect(out.lines).toHaveLength(1);
    expect(out.lines[0].status).toBe('matched');
  });

  test('schedule meta runs source + complete + linked in order', () => {
    const override: Override = {
      runId: 'VCH-1:1',
      by: 'auditor-1',
      at: '2026-01-15T10:00:00Z',
      reason: 'Confirmed manually',
      checks: ['source'],
    };
    const meta = makeMeta('schedule', {
      schedule: { asAt: '2025-12-31', tbAmountMinor: 1250000 },
      overrides: [override],
    });

    const out = runChecks(meta, [], {}, baseSettings);

    expect(out.results.map((r) => r.check)).toEqual(['source', 'complete', 'linked']);
    expect(out.overall).toBe('review');
  });

  test('document meta runs complete + linked in order', () => {
    const meta = makeMeta('document', {
      document: {
        entityName: 'Acme Corp',
        accountRef: '1000',
        periodStart: '2025-01-01',
        periodEnd: '2025-12-31',
        monthly: true,
      },
    });

    const out = runChecks(meta, [], {}, baseSettings);

    expect(out.results.map((r) => r.check)).toEqual(['complete', 'linked']);
    expect(out.overall).toBe('review');
  });

  test('unknown request kind throws "Unknown request kind"', () => {
    const meta = makeMeta('mystery' as RequestKind);

    expect(() => runChecks(meta, [], {}, baseSettings)).toThrow('Unknown request kind');
  });
});
