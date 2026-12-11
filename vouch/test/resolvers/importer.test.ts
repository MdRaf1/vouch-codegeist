import { describe, expect, test, vi } from 'vitest';
import type { RequestMeta, Settings } from '../../src/domain/types';
import {
  canImport,
  createImporterHandlers,
  type ImporterDeps,
  type ImporterRequest,
} from '../../src/resolvers/importer';

function makeSettings(overrides: Partial<Settings> = {}): Settings {
  return {
    projectKey: 'VCH',
    serviceDeskId: '10',
    requestTypeId: '20',
    entityName: 'Acme Textiles Ltd',
    periodStart: '2026-01-01',
    periodEnd: '2026-12-31',
    currency: 'BDT',
    amountToleranceMinor: 100,
    dateOrder: 'DMY',
    statusMap: {},
    ...overrides,
  };
}

function makeRequest(text: string, projectKey = 'VCH', accountId = 'acc-auditor'): ImporterRequest {
  return {
    context: {
      accountId,
      extension: {
        project: { key: projectKey },
      },
    },
    payload: { text },
  };
}

const SAMPLE_PASTE = [
  'Ref\tAudit Area\tType\tTitle\tDue Date\tOwner\tLine\tDoc Number\tDate\tAmount\tCounterparty',
  'PBC-01\tRevenue\tsample\tSales cutoff sample\t31/12/2026\tAlice\t\t\t\t\t',
  'PBC-01\t\tline\t\t\t\tS-01\tINV-1001\t15/12/2026\t1,234.50\tAcme Ltd',
  'PBC-01\t\tline\t\t\t\tS-02\tINV-1002\t20/12/2026\t(500.00)\tBeta Corp',
  'PBC-02\tCash\tdocument\tBank statements\t15/01/2027\tBob\t\t\t\t\t',
].join('\n');

describe('canImport', () => {
  test('returns true only when caller has both CREATE_ISSUES and TRANSITION_ISSUES', async () => {
    const bothAllowed = await canImport('VCH', async () => ({
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: async () => ({
        permissions: {
          CREATE_ISSUES: { havePermission: true },
          TRANSITION_ISSUES: { havePermission: true },
        },
      }),
      text: async () => '',
      arrayBuffer: async () => new ArrayBuffer(0),
    }));
    expect(bothAllowed).toBe(true);

    const missingTransition = await canImport('VCH', async () => ({
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: async () => ({
        permissions: {
          CREATE_ISSUES: { havePermission: true },
          TRANSITION_ISSUES: { havePermission: false },
        },
      }),
      text: async () => '',
      arrayBuffer: async () => new ArrayBuffer(0),
    }));
    expect(missingTransition).toBe(false);

    const missingCreate = await canImport('VCH', async () => ({
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: async () => ({
        permissions: {
          CREATE_ISSUES: { havePermission: false },
          TRANSITION_ISSUES: { havePermission: true },
        },
      }),
      text: async () => '',
      arrayBuffer: async () => new ArrayBuffer(0),
    }));
    expect(missingCreate).toBe(false);
  });
});

describe('importer resolver handlers', () => {
  function makeDeps(overrides: Partial<ImporterDeps> = {}) {
    const saved: RequestMeta[] = [];
    let issueSeq = 100;
    const createRequest = vi.fn(async () => {
      issueSeq += 1;
      return { issueKey: `VCH-${issueSeq}` };
    });
    const saveRequest = vi.fn(async (meta: RequestMeta) => {
      saved.push(meta);
    });
    const deps: ImporterDeps = {
      canImport: vi.fn(async () => true),
      getSettings: vi.fn(async () => makeSettings()),
      listRequests: vi.fn(async () => [...saved]),
      saveRequest,
      createRequest,
      ...overrides,
    };
    return { deps, saved, createRequest, saveRequest };
  }

  test('caller without permission gets not allowed and nothing is created', async () => {
    const { deps, createRequest, saveRequest } = makeDeps({
      canImport: vi.fn(async () => false),
    });
    const handlers = createImporterHandlers(deps);

    const res = await handlers.runImport(makeRequest(SAMPLE_PASTE));
    expect(res).toEqual({ error: 'not allowed' });
    expect(createRequest).not.toHaveBeenCalled();
    expect(saveRequest).not.toHaveBeenCalled();
  });

  test('previewImport returns requests with line counts and errors', async () => {
    const { deps } = makeDeps();
    const handlers = createImporterHandlers(deps);

    const res = await handlers.previewImport(makeRequest(SAMPLE_PASTE));
    expect('error' in res).toBe(false);
    if (!('error' in res)) {
      expect(res.errors).toEqual([]);
      expect(res.totalLines).toBe(2);
      expect(res.requests).toHaveLength(2);
      expect(res.requests[0]).toMatchObject({
        ref: 'PBC-01',
        kind: 'sample',
        lineCount: 2,
        alreadyExists: false,
      });
      expect(res.requests[1]).toMatchObject({
        ref: 'PBC-02',
        kind: 'document',
        lineCount: 0,
        alreadyExists: false,
      });
    }
  });

  test('runImport creates requests with sample lines and is idempotent on second run', async () => {
    const { deps, saved, createRequest } = makeDeps();
    const handlers = createImporterHandlers(deps);

    const first = await handlers.runImport(makeRequest(SAMPLE_PASTE));
    expect(first).toEqual({
      created: ['VCH-101', 'VCH-102'],
      skipped: [],
      errors: [],
    });
    expect(createRequest).toHaveBeenCalledTimes(2);
    expect(saved).toHaveLength(2);
    expect(saved[0]).toMatchObject({
      issueKey: 'VCH-101',
      ref: 'PBC-01',
      kind: 'sample',
      owner: 'Alice',
      dueDate: '2026-12-31',
      status: 'requested',
    });
    expect(saved[0].sampleLines).toHaveLength(2);
    expect(saved[0].sampleLines[1].amountMinor).toBe(-50000);

    const second = await handlers.runImport(makeRequest(SAMPLE_PASTE));
    expect(second).toEqual({
      created: [],
      skipped: ['PBC-01', 'PBC-02'],
      errors: [],
    });
    expect(createRequest).toHaveBeenCalledTimes(2);
  });

  test('runImport does not create anything when parse errors exist', async () => {
    const { deps, createRequest, saveRequest } = makeDeps();
    const handlers = createImporterHandlers(deps);

    const badPaste = 'ref\tkind\ttitle\nPBC-01\tbogus\tBad row';
    const res = await handlers.runImport(makeRequest(badPaste));
    expect('error' in res).toBe(false);
    if (!('error' in res)) {
      expect(res.created).toEqual([]);
      expect(res.skipped).toEqual([]);
      expect(res.errors).toHaveLength(1);
      expect(res.errors[0].message).toBe('Row 2: kind must be sample, schedule, document or line');
    }
    expect(createRequest).not.toHaveBeenCalled();
    expect(saveRequest).not.toHaveBeenCalled();
  });

  test('runImport returns error if settings are missing', async () => {
    const { deps, createRequest } = makeDeps({
      getSettings: vi.fn(async () => null),
    });
    const handlers = createImporterHandlers(deps);

    const res = await handlers.runImport(makeRequest(SAMPLE_PASTE));
    expect(res).toEqual({ error: 'Run Vouch setup first.' });
    expect(createRequest).not.toHaveBeenCalled();
  });

  test("runImport checks permission against settings.projectKey when it differs from context project", async () => {
    const canImportMock = vi.fn(async (projectKey: string) => projectKey === "OTHER");
    const { deps, createRequest, saveRequest } = makeDeps({
      canImport: canImportMock,
      getSettings: vi.fn(async () => makeSettings({ projectKey: "VCH" })),
    });
    const handlers = createImporterHandlers(deps);

    const res = await handlers.runImport(makeRequest(SAMPLE_PASTE, "OTHER"));
    expect(res).toEqual({ error: "not allowed" });
    expect(canImportMock).toHaveBeenCalledWith("VCH");
    expect(createRequest).not.toHaveBeenCalled();
    expect(saveRequest).not.toHaveBeenCalled();
  });

  test("runImport falls back schedule.asAt to settings.periodEnd when as_at is blank", async () => {
    const { deps, saved } = makeDeps({
      getSettings: vi.fn(async () => makeSettings({ periodEnd: "2026-12-31" })),
    });
    const handlers = createImporterHandlers(deps);

    const schedulePaste = [
      "ref\tarea\tkind\ttitle\tas_at\ttb_amount",
      "PBC-10\tReceivables\tschedule\tAR aging schedule\t\t1,234.50",
    ].join("\n");

    const res = await handlers.runImport(makeRequest(schedulePaste));
    expect(res).toEqual({ created: ["VCH-101"], skipped: [], errors: [] });
    expect(saved).toHaveLength(1);
    expect(saved[0].schedule).toEqual({
      asAt: "2026-12-31",
      tbAmountMinor: 123450,
    });
  });

  test("runImport formats client-facing description dates as display dates, never ISO", async () => {
    const { deps, createRequest } = makeDeps({
      getSettings: vi.fn(async () =>
        makeSettings({ periodStart: "2026-01-01", periodEnd: "2026-12-31" })
      ),
    });
    const handlers = createImporterHandlers(deps);

    const paste = [
      "ref\tarea\tkind\ttitle\tas_at\tperiod_start\tperiod_end",
      "PBC-11\tReceivables\tschedule\tAR aging\t2026-12-31\t\t",
      "PBC-12\tCash\tdocument\tBank statement\t\t2026-12-01\t2026-12-31",
    ].join("\n");

    const res = await handlers.runImport(makeRequest(paste));
    expect(res).toEqual({ created: ["VCH-101", "VCH-102"], skipped: [], errors: [] });
    const descriptions = createRequest.mock.calls.map((c) => c[0].description);
    expect(descriptions[0]).toContain("1 Jan 2026 to 31 Dec 2026");
    expect(descriptions[0]).toContain("as at 31 Dec 2026");
    expect(descriptions[0]).not.toMatch(/\b\d{4}-\d{2}-\d{2}\b/);
    expect(descriptions[1]).toContain("covering 1 Dec 2026 to 31 Dec 2026");
    expect(descriptions[1]).not.toMatch(/\b\d{4}-\d{2}-\d{2}\b/);
  });
});