import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  REGISTER_CSV_HEADER,
  REGISTER_HTML_FOOTER,
  registerFileName,
  toCsv,
  toPrintableHtml,
  type RegisterData,
  type RegisterRequest,
} from '../../src/domain/registerExport';
import { saveBlobAs } from '../../src/frontend/download';

/**
 * RFC-4180 CSV parser supporting quoted fields, escaped quotes (""),
 * embedded commas, and embedded newlines.
 */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (inQuotes) {
    throw new Error('Unterminated quoted field in CSV');
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

function makeRequest(overrides: Partial<RegisterRequest> = {}): RegisterRequest {
  return {
    ref: 'PBC-001',
    issueKey: 'VCH-1',
    title: 'Sales invoices sample',
    area: 'Revenue',
    kind: 'sample',
    owner: 'Alice Chen',
    dueDate: '2026-12-15',
    status: 'accepted',
    statusLabel: 'Accepted',
    files: [
      {
        name: 'INV-1001.pdf',
        state: 'active',
        sha256: 'abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890',
        pages: 2,
        confirmedFields: false,
      },
    ],
    lastRun: {
      id: 'run-1',
      at: '2026-12-14T10:00:00.000Z',
      overall: 'pass',
      checks: [
        { check: 'linked', result: 'pass' },
        { check: 'complete', result: 'fail' },
        { check: 'source', result: 'n/a' },
      ],
    },
    accepted: {
      byName: 'Bob Auditor',
      at: '2026-12-15T11:30:00.000Z',
      runId: 'run-1',
      overrideReason: null,
      demo: false,
    },
    earlierAcceptances: 0,
    ...overrides,
  };
}

function makeData(requests: RegisterRequest[], overrides: Partial<RegisterData> = {}): RegisterData {
  return {
    project: 'VCH',
    engagementName: 'Acme Trading Ltd',
    generatedAt: '2026-12-20T09:30:00.000Z',
    requests,
    ...overrides,
  };
}

describe('registerExport toCsv', () => {
  const EXPECTED_HEADER =
    'ref,issue_key,title,area,kind,owner,due_date,status,file_name,file_state,sha256,pages,fields_confirmed_by_auditor,last_run_id,last_run_at,last_overall,checks,accepted_by,accepted_at,accepted_run_id,override_reason,accepted_by_demo';

  test('outputs the exact CSV header', () => {
    const csv = toCsv(makeData([]));
    const firstLine = csv.split('\n')[0];
    expect(REGISTER_CSV_HEADER).toBe(EXPECTED_HEADER);
    expect(firstLine).toBe(EXPECTED_HEADER);
  });

  test('2 requests x 2 files + 1 request with no files produces 5 data rows', () => {
    const fileA = {
      name: 'a.pdf',
      state: 'active' as const,
      sha256: '1111111111111111111111111111111111111111111111111111111111111111',
      pages: 1,
      confirmedFields: false,
    };
    const fileB = {
      name: 'b.pdf',
      state: 'withdrawn' as const,
      sha256: '2222222222222222222222222222222222222222222222222222222222222222',
      pages: 3,
      confirmedFields: true,
    };
    const data = makeData([
      makeRequest({ ref: 'PBC-001', issueKey: 'VCH-1', files: [fileA, fileB] }),
      makeRequest({ ref: 'PBC-002', issueKey: 'VCH-2', files: [fileA, fileB] }),
      makeRequest({ ref: 'PBC-003', issueKey: 'VCH-3', files: [], lastRun: null, accepted: null }),
    ]);

    const csv = toCsv(data);
    const parsed = parseCsv(csv);
    expect(parsed).toHaveLength(6); // 1 header + 5 data rows
    const dataRows = parsed.slice(1);
    expect(dataRows).toHaveLength(5);

    // The request with no files has empty file columns (indices 8..12)
    const noFileRow = dataRows[4];
    expect(noFileRow[0]).toBe('PBC-003');
    expect(noFileRow[8]).toBe('');
    expect(noFileRow[9]).toBe('');
    expect(noFileRow[10]).toBe('');
    expect(noFileRow[11]).toBe('');
    expect(noFileRow[12]).toBe('');
  });

  test('neutralizes formula cells starting with =, +, -, or @ with a leading apostrophe', () => {
    const data = makeData([
      makeRequest({
        title: '=SUM(A1)',
        owner: '+123456',
        area: '-Revenue',
        accepted: {
          byName: '@admin',
          at: '2026-12-15T11:30:00.000Z',
          runId: 'run-1',
          overrideReason: null,
          demo: false,
        },
      }),
    ]);

    const csv = toCsv(data);
    const dataLine = csv.split('\n')[1];
    expect(dataLine).toContain('"\'=SUM(A1)"');
    expect(dataLine).toContain('"\'+123456"');
    expect(dataLine).toContain('"\'-Revenue"');
    expect(dataLine).toContain('"\'@admin"');
  });

  test('a name with a comma, a quote, and a newline round-trips through a CSV parser', () => {
    const trickyName = 'Smith, "Bob"\nJr.';
    const data = makeData([
      makeRequest({
        files: [
          {
            name: trickyName,
            state: 'active',
            sha256: 'deadbeef12345678',
            pages: 4,
            confirmedFields: true,
          },
        ],
      }),
    ]);

    const csv = toCsv(data);
    const parsed = parseCsv(csv);
    expect(parsed).toHaveLength(2);
    expect(parsed[1][8]).toBe(trickyName);
  });

  test('formats checks as linked:pass; complete:fail; source:n/a and keeps ISO dates', () => {
    const data = makeData([makeRequest()]);
    const parsed = parseCsv(toCsv(data));
    const row = parsed[1];
    expect(row[6]).toBe('2026-12-15');
    expect(row[14]).toBe('2026-12-14T10:00:00.000Z');
    expect(row[16]).toBe('linked:pass; complete:fail; source:n/a');
    expect(row[18]).toBe('2026-12-15T11:30:00.000Z');
    expect(row[21]).toBe('no');
  });

  test('populates accepted_by_demo with yes, no, or empty string', () => {
    const data = makeData([
      makeRequest({
        ref: 'PBC-001',
        accepted: {
          byName: 'Bob Auditor',
          at: '2026-12-15T11:30:00.000Z',
          runId: 'run-1',
          overrideReason: null,
          demo: true,
        },
      }),
      makeRequest({ ref: 'PBC-002' }),
      makeRequest({ ref: 'PBC-003', accepted: null }),
    ]);
    const parsed = parseCsv(toCsv(data));
    expect(parsed[0][21]).toBe('accepted_by_demo');
    expect(parsed[1][21]).toBe('yes');
    expect(parsed[2][21]).toBe('no');
    expect(parsed[3][21]).toBe('');
  });
});

describe('registerExport toPrintableHtml', () => {
  test('contains no <script and no http anywhere, and escapes HTML injection', () => {
    const data = makeData(
      [
        makeRequest({
          title: '<script>alert("xss")</script> & Invoices',
          files: [
            {
              name: 'https-lookalike & "file".pdf',
              state: 'active',
              sha256: 'abcdef1234567890',
              pages: 2,
              confirmedFields: false,
            },
          ],
          accepted: {
            byName: 'Alice <auditor>',
            at: '2026-12-15T11:30:00.000Z',
            runId: 'run-1',
            overrideReason: 'Reviewed & approved <manual>',
            demo: true,
          },
        }),
      ],
      { engagementName: 'Acme & <Co>' }
    );

    const html = toPrintableHtml(data);
    expect(html.toLowerCase()).not.toContain('<script');
    expect(html.toLowerCase()).not.toContain('http://');
    expect(html.toLowerCase()).not.toContain('https://');
    expect(html).toContain('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;');
    expect(html).toContain('Evidence register: Acme &amp; &lt;Co&gt;');
    expect(html).toContain('abcdef123456');
    expect(html).toContain('(demo data)');
  });

  test('contains no http substring at all for normal data and has exact footer text', () => {
    const html = toPrintableHtml(makeData([makeRequest()]));
    expect(html.toLowerCase()).not.toContain('<script');
    expect(html.toLowerCase()).not.toContain('http');
    expect(html).toContain(
      "Vouch checks presence, linkage and reconciliation. Authenticity and sufficiency remain the auditor's judgement."
    );
    expect(REGISTER_HTML_FOOTER).toBe(
      "Vouch checks presence, linkage and reconciliation. Authenticity and sufficiency remain the auditor's judgement."
    );
    expect(html).toContain('A4 portrait');
    expect(html).toContain('Evidence register: Acme Trading Ltd');
  });
});

describe('registerExport size and filenames', () => {
  test('a 40 x 5 fixture payload stays under 5 MB in JSON, CSV, and HTML', () => {
    const requests: RegisterRequest[] = Array.from({ length: 40 }, (_, r) =>
      makeRequest({
        ref: `PBC-${String(r + 1).padStart(3, '0')}`,
        issueKey: `VCH-${r + 1}`,
        title: `Audit request ${r + 1} for FY2026 fieldwork testing`,
        files: Array.from({ length: 5 }, (__, f) => ({
          name: `evidence-${r + 1}-${f + 1}.pdf`,
          state: 'active' as const,
          sha256: `${String(r).padStart(2, '0')}${String(f).padStart(2, '0')}`.repeat(16),
          pages: 4,
          confirmedFields: f === 0,
        })),
      })
    );
    const data = makeData(requests);
    const maxBytes = 5 * 1024 * 1024;
    expect(Buffer.byteLength(JSON.stringify(data), 'utf8')).toBeLessThan(maxBytes);
    expect(Buffer.byteLength(toCsv(data), 'utf8')).toBeLessThan(maxBytes);
    expect(Buffer.byteLength(toPrintableHtml(data), 'utf8')).toBeLessThan(maxBytes);
  });

  test('builds register filenames with project and yyyy-mm-dd', () => {
    expect(registerFileName('VCH', '2026-12-20T09:30:00.000Z', 'csv')).toBe(
      'vouch-register-VCH-2026-12-20.csv'
    );
    expect(registerFileName('VCH', '2026-12-20T09:30:00.000Z', 'html')).toBe(
      'vouch-register-VCH-2026-12-20.html'
    );
  });
});

describe('saveBlobAs browser download helper', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  test('creates object URL, clicks hidden anchor with download=fileName, removes it, and revokes URL', () => {
    vi.useFakeTimers();

    const click = vi.fn();
    const remove = vi.fn();
    const anchor = { href: '', download: '', click, remove };
    const appendChild = vi.fn();
    const createElement = vi.fn(() => anchor);
    const createObjectURL = vi.fn(() => 'blob:https://example.test/123');
    const revokeObjectURL = vi.fn();

    vi.stubGlobal('document', {
      createElement,
      body: { appendChild },
    });
    vi.spyOn(URL, 'createObjectURL').mockImplementation(createObjectURL);
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(revokeObjectURL);

    const blob = new Blob(['col1,col2\n1,2'], { type: 'text/csv;charset=utf-8' });
    saveBlobAs(blob, 'vouch-register-ACME-2026-12-12.csv');

    expect(createObjectURL).toHaveBeenCalledWith(blob);
    expect(createElement).toHaveBeenCalledWith('a');
    expect(anchor.href).toBe('blob:https://example.test/123');
    expect(anchor.download).toBe('vouch-register-ACME-2026-12-12.csv');
    expect(appendChild).toHaveBeenCalledWith(anchor);
    expect(click).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledTimes(1);

    expect(revokeObjectURL).not.toHaveBeenCalled();
    vi.advanceTimersByTime(10_000);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:https://example.test/123');
  });
});
