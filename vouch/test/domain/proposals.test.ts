import { describe, expect, test } from 'vitest';
import { validateProposal, type Proposal } from '../../src/domain/proposals';
import { MAX_PROPOSALS_PER_REQUEST, createRepo, type KvsLike } from '../../src/store/repo';

function makeMemoryKvs(): KvsLike & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>();
  return {
    data,
    async get<T>(key: string): Promise<T | undefined> {
      return data.get(key) as T | undefined;
    },
    async set(key: string, value: unknown): Promise<void> {
      data.set(key, value);
    },
  };
}

function makeProposal(id: string, overrides: Partial<Proposal> = {}): Proposal {
  return {
    id,
    issueKey: 'VCH-10',
    fileId: 'att-1',
    fileName: 'INV-1001.pdf',
    sha256: 'sha-1',
    fields: { docNumber: 'INV-1001' },
    askedBy: 'acc-1',
    at: '2026-12-10T10:00:00.000Z',
    state: 'proposed',
    ...overrides,
  };
}

describe('validateProposal', () => {
  test('parses valid sample fields including lakh/Dr amount and named date', () => {
    const res = validateProposal(
      'sample',
      JSON.stringify({
        docNumber: ' INV-1001 ',
        date: '31 December 2026',
        amount: '12,84,350.00 Dr',
        line: 'L-1',
      })
    );
    expect(res).toEqual({
      fields: {
        docNumber: 'INV-1001',
        date: '2026-12-31',
        amount: 128435000,
        line: 'L-1',
      },
    });
  });

  test('parses valid schedule fields and normalizes role', () => {
    const res = validateProposal(
      'schedule',
      JSON.stringify({
        role: 'Schedule',
        total: '12,84,350.00 Dr',
        asAt: '31 December 2026',
        runDate: '2027-01-05',
        reportName: 'AR Ageing Summary',
      })
    );
    expect(res).toEqual({
      fields: {
        role: 'schedule',
        total: 128435000,
        asAt: '2026-12-31',
        runDate: '2027-01-05',
        reportName: 'AR Ageing Summary',
      },
    });
  });

  test('parses valid document fields', () => {
    const res = validateProposal(
      'document',
      JSON.stringify({
        entityName: 'Acme Corp Ltd',
        accountRef: 'ACCT-4471',
        periodStart: '01/01/2026',
        periodEnd: '31/12/2026',
      }),
      'DMY'
    );
    expect(res).toEqual({
      fields: {
        entityName: 'Acme Corp Ltd',
        accountRef: 'ACCT-4471',
        periodStart: '2026-01-01',
        periodEnd: '2026-12-31',
      },
    });
  });

  test('respects MDY dateOrder when provided', () => {
    const res = validateProposal('sample', JSON.stringify({ date: '03/04/2026' }), 'MDY');
    expect(res).toEqual({ fields: { date: '2026-03-04' } });
  });

  test('rejects invalid JSON, arrays, primitives, and empty objects', () => {
    for (const raw of ['not json', '[]', 'null', '123', '"hello"', '{}']) {
      const res = validateProposal('sample', raw);
      expect('error' in res).toBe(true);
      if ('error' in res) {
        expect(res.error).toMatch(/^fields must be a JSON object, for example \{.+\}\.$/);
      }
    }
  });

  test('rejects unknown fields with allowed list for the kind', () => {
    const sampleRes = validateProposal('sample', JSON.stringify({ total: '100.00' }));
    expect(sampleRes).toEqual({
      error: 'Unknown field total. Allowed for sample requests: docNumber, date, amount, line.',
    });

    const schedRes = validateProposal('schedule', JSON.stringify({ docNumber: 'INV-1' }));
    expect(schedRes).toEqual({
      error:
        'Unknown field docNumber. Allowed for schedule requests: role, total, asAt, runDate, reportName.',
    });

    const docRes = validateProposal('document', JSON.stringify({ amount: '100' }));
    expect(docRes).toEqual({
      error:
        'Unknown field amount. Allowed for document requests: entityName, accountRef, periodStart, periodEnd.',
    });
  });

  test('rejects unparseable amounts with exact message', () => {
    const sampleRes = validateProposal('sample', JSON.stringify({ amount: 'about fifty' }));
    expect(sampleRes).toEqual({
      error: "Couldn't read amount = about fifty as an amount.",
    });

    const schedRes = validateProposal('schedule', JSON.stringify({ total: 'N/A' }));
    expect(schedRes).toEqual({
      error: "Couldn't read total = N/A as an amount.",
    });
  });

  test('rejects unparseable dates with exact message', () => {
    const sampleRes = validateProposal('sample', JSON.stringify({ date: 'last Tuesday' }));
    expect(sampleRes).toEqual({
      error: "Couldn't read date = last Tuesday as a date.",
    });

    const docRes = validateProposal('document', JSON.stringify({ periodEnd: '99/99/2026' }));
    expect(docRes).toEqual({
      error: "Couldn't read periodEnd = 99/99/2026 as a date.",
    });
  });

  test('rejects invalid schedule role', () => {
    const res = validateProposal('schedule', JSON.stringify({ role: 'invoice' }));
    expect('error' in res).toBe(true);
    if ('error' in res) {
      expect(res.error).toContain('schedule');
      expect(res.error).toContain('report');
    }
  });
});

describe('repo proposals cap', () => {
  test('caps at 20 proposals per request, dropping oldest rejected first', async () => {
    const repo = createRepo(makeMemoryKvs());
    expect(MAX_PROPOSALS_PER_REQUEST).toBe(20);

    // Save 18 proposed + 2 rejected = 20
    for (let i = 1; i <= 18; i += 1) {
      await repo.saveProposal(
        makeProposal(`prop-${i}`, {
          at: `2026-12-01T00:${String(i).padStart(2, '0')}:00.000Z`,
          state: 'proposed',
        })
      );
    }
    await repo.saveProposal(
      makeProposal('rej-old', {
        at: '2026-12-02T00:00:00.000Z',
        state: 'rejected',
        decidedBy: 'aud-1',
        decidedAt: '2026-12-02T01:00:00.000Z',
      })
    );
    await repo.saveProposal(
      makeProposal('rej-new', {
        at: '2026-12-02T02:00:00.000Z',
        state: 'rejected',
        decidedBy: 'aud-1',
        decidedAt: '2026-12-02T03:00:00.000Z',
      })
    );

    // Adding 21st drops rej-old first
    await repo.saveProposal(
      makeProposal('prop-21', {
        at: '2026-12-03T00:00:00.000Z',
        state: 'proposed',
      })
    );
    let stored = await repo.listProposals('VCH-10');
    expect(stored).toHaveLength(20);
    expect(stored.map((p) => p.id)).not.toContain('rej-old');
    expect(stored.map((p) => p.id)).toContain('rej-new');
    expect(stored.map((p) => p.id)).toContain('prop-1');

    // Adding 22nd drops rej-new next
    await repo.saveProposal(
      makeProposal('prop-22', {
        at: '2026-12-03T01:00:00.000Z',
        state: 'proposed',
      })
    );
    stored = await repo.listProposals('VCH-10');
    expect(stored).toHaveLength(20);
    expect(stored.map((p) => p.id)).not.toContain('rej-new');
    expect(stored.map((p) => p.id)).toContain('prop-1');

    // Adding 23rd drops oldest non-rejected (prop-1)
    await repo.saveProposal(
      makeProposal('prop-23', {
        at: '2026-12-03T02:00:00.000Z',
        state: 'proposed',
      })
    );
    stored = await repo.listProposals('VCH-10');
    expect(stored).toHaveLength(20);
    expect(stored.map((p) => p.id)).not.toContain('prop-1');
    expect(stored.map((p) => p.id)).toContain('prop-23');
  });
});
