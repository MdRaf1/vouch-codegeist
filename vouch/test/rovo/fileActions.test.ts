import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, expect, test, vi } from 'vitest';
import type { Proposal } from '../../src/domain/proposals';
import type { FileRecord, RequestMeta, Settings } from '../../src/domain/types';
import {
  MAX_READ_FILE_CHARS,
  handleProposeFields,
  handleReadFileText,
  type ReadActionsDeps,
} from '../../src/rovo/actions';

function makeMeta(overrides: Partial<RequestMeta> = {}): RequestMeta {
  return {
    issueKey: 'VCH-10',
    ref: 'PBC-010',
    area: 'Revenue',
    kind: 'sample',
    title: 'Revenue sample',
    sampleLines: [],
    status: 'needs_changes',
    owner: 'Jane Smith',
    dueDate: '2026-12-15',
    createdAt: '2026-12-01T09:00:00.000Z',
    ...overrides,
  };
}

function makeFile(overrides: Partial<FileRecord> = {}): FileRecord {
  return {
    attachmentId: 'att-1',
    issueKey: 'VCH-10',
    displayName: 'INV-1001.pdf',
    sha256: 'sha-inv-1001',
    mime: 'application/pdf',
    size: 2048,
    state: 'active',
    uploadedAt: '2026-12-10T10:00:00.000Z',
    parse: {
      pageCount: 3,
      scannedPages: [],
      docs: [],
      parsedAt: '2026-12-10T10:00:00.000Z',
    },
    ...overrides,
  };
}

function makeDeps(overrides: Partial<ReadActionsDeps> = {}): ReadActionsDeps {
  return {
    canBrowseProject: async () => true,
    canBrowseIssue: async () => true,
    canAudit: async () => true,
    listProjects: async () => ['VCH'],
    listRequests: async () => [{ issueKey: 'VCH-10', ref: 'PBC-010' }],
    listRequestSummaries: async () => [],
    getRequest: async () => makeMeta(),
    listFiles: async () => [makeFile()],
    loadPages: async () => ['Page 1 text', 'Page 2 text', 'Page 3 text'],
    loadPagesByHash: async () => null,
    getLatestRun: async () => null,
    listRuns: async () => [],
    getSettings: async () =>
      ({
        projectKey: 'VCH',
        serviceDeskId: '1',
        requestTypeId: '10',
        entityName: 'Acme Corp',
        periodStart: '2026-01-01',
        periodEnd: '2026-12-31',
        currency: 'USD',
        amountToleranceMinor: 100,
        dateOrder: 'DMY',
        statusMap: {},
      }) as Settings,
    listProposals: async () => [],
    saveProposal: async () => {},
    today: () => '2026-12-11',
    now: () => '2026-12-11T12:00:00.000Z',
    generateId: () => 'prop-fixed-1',
    ...overrides,
  };
}

describe('read-file-text action', () => {
  test('caps total text at 6,000 characters and sets truncated + nextPage', async () => {
    const p1 = 'A'.repeat(3500);
    const p2 = 'B'.repeat(2400);
    const p3 = 'C'.repeat(200);
    const deps = makeDeps({
      loadPages: async () => [p1, p2, p3],
    });

    const res = await handleReadFileText(
      { request: 'VCH-10', file: 'INV-1001.pdf' },
      {},
      deps
    );

    expect(MAX_READ_FILE_CHARS).toBe(6000);
    expect(res).toEqual({
      file: 'INV-1001.pdf',
      totalPages: 3,
      pages: [
        { n: 1, text: p1 },
        { n: 2, text: p2 },
      ],
      truncated: true,
      nextPage: 3,
    });
    if ('pages' in res) {
      const totalChars = res.pages.reduce((sum, p) => sum + p.text.length, 0);
      expect(totalChars).toBeLessThanOrEqual(6000);
    }
  });

  test('slices a single page exceeding 6,000 characters and sets nextPage when more pages exist', async () => {
    const huge = 'X'.repeat(7500);
    const deps = makeDeps({
      loadPages: async () => [huge, 'Second page'],
    });

    const res = await handleReadFileText(
      { request: 'PBC-010', file: 'INV-1001.pdf', fromPage: 1 },
      {},
      deps
    );

    expect(res).toEqual({
      file: 'INV-1001.pdf',
      totalPages: 2,
      pages: [{ n: 1, text: 'X'.repeat(6000) }],
      truncated: true,
      nextPage: 2,
    });
  });

  test('reads spreadsheet CSV pages via stored pages (including hash fallback)', async () => {
    const xlsxFile = makeFile({
      attachmentId: 'att-xls',
      displayName: 'ar-ageing.xlsx',
      sha256: 'sha-xls',
      mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      parse: {
        pageCount: 2,
        scannedPages: [],
        docs: [],
        parsedAt: '2026-12-10T10:00:00.000Z',
      },
    });
    const deps = makeDeps({
      listFiles: async () => [xlsxFile],
      loadPages: async () => null,
      loadPagesByHash: async (sha) =>
        sha === 'sha-xls'
          ? ['Customer,Total\nAcme,1250.00', 'Summary,Total\nAR,1250.00']
          : null,
    });

    const res = await handleReadFileText(
      { request: 'VCH-10', file: 'ar-ageing.xlsx', fromPage: 2, toPage: 2 },
      {},
      deps
    );

    expect(res).toEqual({
      file: 'ar-ageing.xlsx',
      totalPages: 2,
      pages: [{ n: 2, text: 'Summary,Total\nAR,1250.00' }],
      truncated: false,
    });
  });

  test('returns error listing active file names for an unknown file', async () => {
    const deps = makeDeps({
      listFiles: async () => [
        makeFile({ attachmentId: 'att-1', displayName: 'INV-1001.pdf', state: 'active' }),
        makeFile({ attachmentId: 'att-2', displayName: 'ageing.xlsx', state: 'active' }),
        makeFile({ attachmentId: 'att-3', displayName: 'old.pdf', state: 'withdrawn' }),
      ],
    });

    const res = await handleReadFileText(
      { request: 'VCH-10', file: 'missing.pdf' },
      {},
      deps
    );

    expect(res).toEqual({
      error: 'No file called missing.pdf. Files on PBC-010: INV-1001.pdf, ageing.xlsx.',
    });
  });

  test('returns not found or no access without reading stored data when canAudit is false', async () => {
    const getRequest = vi.fn(async () => makeMeta());
    const listFiles = vi.fn(async () => [makeFile()]);
    const loadPages = vi.fn(async () => ['secret text']);
    const deps = makeDeps({
      canAudit: async () => false,
      getRequest,
      listFiles,
      loadPages,
    });

    const res = await handleReadFileText(
      { request: 'VCH-10', file: 'INV-1001.pdf' },
      {},
      deps
    );

    expect(res).toEqual({ error: 'not found or no access' });
    expect(getRequest).not.toHaveBeenCalled();
    expect(listFiles).not.toHaveBeenCalled();
    expect(loadPages).not.toHaveBeenCalled();
  });
});

describe('propose-fields action', () => {
  test('stores a valid proposal with the file current SHA-256 and returns next instruction', async () => {
    const saved: Proposal[] = [];
    const deps = makeDeps({
      listFiles: async () => [
        makeFile({
          attachmentId: 'att-42',
          displayName: 'INV-1001.pdf',
          sha256: 'sha-current-42',
        }),
      ],
      saveProposal: async (p) => {
        saved.push(p);
      },
    });

    const res = await handleProposeFields(
      {
        request: 'VCH-10',
        file: 'INV-1001.pdf',
        fields: JSON.stringify({
          docNumber: 'INV-1001',
          date: '31 December 2026',
          amount: '12,84,350.00 Dr',
        }),
      },
      { accountId: 'auditor-99' },
      deps
    );

    expect(res).toEqual({
      proposalId: 'prop-fixed-1',
      file: 'INV-1001.pdf',
      fields: {
        docNumber: 'INV-1001',
        date: '2026-12-31',
        amount: 128435000,
      },
      display: {
        date: '31 Dec 2026',
        amount: '1,284,350.00',
      },
      next: 'Ask an auditor to confirm these in the Vouch evidence panel.',
    });

    expect(saved).toEqual([
      {
        id: 'prop-fixed-1',
        issueKey: 'VCH-10',
        fileId: 'att-42',
        fileName: 'INV-1001.pdf',
        sha256: 'sha-current-42',
        fields: {
          docNumber: 'INV-1001',
          date: '2026-12-31',
          amount: 128435000,
        },
        askedBy: 'auditor-99',
        at: '2026-12-11T12:00:00.000Z',
        state: 'proposed',
      },
    ]);
  });

  test('includes formatted display.date and display.amount for sample and schedule proposals', async () => {
    const sampleRes = await handleProposeFields(
      {
        request: 'VCH-10',
        file: 'INV-1001.pdf',
        fields: JSON.stringify({
          docNumber: 'BILL-2026-122',
          date: '2026-07-18',
          amount: '125,000.00',
        }),
      },
      { accountId: 'auditor-1' },
      makeDeps()
    );

    expect(sampleRes).toMatchObject({
      fields: {
        docNumber: 'BILL-2026-122',
        date: '2026-07-18',
        amount: 12500000,
      },
      display: {
        date: '18 Jul 2026',
        amount: '125,000.00',
      },
    });

    const schedRes = await handleProposeFields(
      {
        request: 'VCH-10',
        file: 'INV-1001.pdf',
        fields: JSON.stringify({
          role: 'schedule',
          asAt: '2026-12-31',
          total: '54200.00',
        }),
      },
      { accountId: 'auditor-1' },
      makeDeps({
        getRequest: async () => makeMeta({ kind: 'schedule' }),
      })
    );

    expect(schedRes).toMatchObject({
      fields: {
        role: 'schedule',
        asAt: '2026-12-31',
        total: 5420000,
      },
      display: {
        asAt: '31 Dec 2026',
        total: '54,200.00',
      },
    });
  });

  test('returns validation error and does not persist on invalid fields', async () => {
    const saveProposal = vi.fn(async () => {});
    const deps = makeDeps({ saveProposal });

    const res = await handleProposeFields(
      {
        request: 'VCH-10',
        file: 'INV-1001.pdf',
        fields: JSON.stringify({ amount: 'not-a-number' }),
      },
      {},
      deps
    );

    expect(res).toEqual({
      error: "Couldn't read amount = not-a-number as an amount.",
    });
    expect(saveProposal).not.toHaveBeenCalled();
  });

  test('returns unknown file error listing active files on the request', async () => {
    const saveProposal = vi.fn(async () => {});
    const deps = makeDeps({ saveProposal });

    const res = await handleProposeFields(
      {
        request: 'VCH-10',
        file: 'ghost.pdf',
        fields: JSON.stringify({ docNumber: 'INV-1' }),
      },
      {},
      deps
    );

    expect(res).toEqual({
      error: 'No file called ghost.pdf. Files on PBC-010: INV-1001.pdf.',
    });
    expect(saveProposal).not.toHaveBeenCalled();
  });

  test('returns not found or no access without reading stored data when canAudit is false', async () => {
    const getRequest = vi.fn(async () => makeMeta());
    const listFiles = vi.fn(async () => [makeFile()]);
    const saveProposal = vi.fn(async () => {});
    const deps = makeDeps({
      canAudit: async () => false,
      getRequest,
      listFiles,
      saveProposal,
    });

    const res = await handleProposeFields(
      {
        request: 'VCH-10',
        file: 'INV-1001.pdf',
        fields: JSON.stringify({ docNumber: 'INV-1001' }),
      },
      {},
      deps
    );

    expect(res).toEqual({ error: 'not found or no access' });
    expect(getRequest).not.toHaveBeenCalled();
    expect(listFiles).not.toHaveBeenCalled();
    expect(saveProposal).not.toHaveBeenCalled();
  });
});

describe('manifest wiring for read-file-text and propose-fields', () => {
  test('declares both actions on rovo:agent only, not rovo:mcp', () => {
    const manifest = readFileSync(resolve(__dirname, '../../manifest.yml'), 'utf8');

    expect(manifest).toContain('- key: read-file-text');
    expect(manifest).toContain('function: read-file-text-fn');
    expect(manifest).toContain('handler: rovo/actions.readFileText');

    expect(manifest).toContain('- key: propose-fields');
    expect(manifest).toContain('function: propose-fields-fn');
    expect(manifest).toContain('actionVerb: UPDATE');
    expect(manifest).toContain('handler: rovo/actions.proposeFields');

    // MCP block should only list get-engagement-status and list-blockers
    const mcpMatch = manifest.match(/rovo:mcp:[\s\S]*?(?=\n  action:)/);
    expect(mcpMatch).not.toBeNull();
    const mcpBlock = mcpMatch![0];
    expect(mcpBlock).toContain('- get-engagement-status');
    expect(mcpBlock).toContain('- list-blockers');
    expect(mcpBlock).not.toContain('read-file-text');
    expect(mcpBlock).not.toContain('propose-fields');
  });
});
