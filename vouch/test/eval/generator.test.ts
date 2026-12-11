import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { runChecks } from '../../src/domain/checks';
import { extractDocs } from '../../src/domain/extract';
import { parseSpreadsheetBuffer } from '../../src/domain/sheet';
import type { FileRecord, RequestMeta, Settings } from '../../src/domain/types';
import { extractPdfPages, looksScanned } from '../../src/lib/pdf';

const __dirname = dirname(fileURLToPath(import.meta.url));
const vouchDir = resolve(__dirname, '../..');
const casesDir = resolve(vouchDir, 'eval/cases');

interface EvalCaseJson {
  id: string;
  kind: 'sample' | 'schedule' | 'document';
  meta: RequestMeta;
  settings: Pick<
    Settings,
    'entityName' | 'periodStart' | 'periodEnd' | 'currency' | 'amountToleranceMinor' | 'dateOrder'
  >;
  files: string[];
  expected: {
    overall: 'pass' | 'fail' | 'review';
    codes: string[];
  };
  defect: 'linked' | 'complete' | 'source' | null;
  tags?: string[];
}

function loadAllCases(rootDir = casesDir): Array<{ dir: string; raw: string; data: EvalCaseJson }> {
  const dirs = readdirSync(rootDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();

  return dirs.map((name) => {
    const dir = resolve(rootDir, name);
    const raw = readFileSync(resolve(dir, 'case.json'), 'utf8');
    const data = JSON.parse(raw) as EvalCaseJson;
    return { dir, raw, data };
  });
}

function mimeForFilename(name: string): string {
  const ext = extname(name).toLowerCase();
  if (ext === '.pdf') return 'application/pdf';
  if (ext === '.xlsx') {
    return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  }
  if (ext === '.csv') return 'text/csv';
  return 'text/plain';
}

async function evaluateCase(dir: string, c: EvalCaseJson) {
  const settings: Settings = {
    projectKey: 'VCH',
    serviceDeskId: '1',
    requestTypeId: '1',
    statusMap: {},
    ...c.settings,
  };

  const files: FileRecord[] = [];
  const pagesByFile: Record<string, string[]> = {};

  for (let i = 0; i < c.files.length; i += 1) {
    const name = c.files[i];
    const buf = readFileSync(resolve(dir, name));
    const sha256 = createHash('sha256').update(buf).digest('hex');
    const attachmentId = `att-${i + 1}`;
    const ext = extname(name).toLowerCase();

    if (ext === '.pdf') {
      const pages = await extractPdfPages(new Uint8Array(buf));
      const scannedPages = pages
        .map((text, idx) => (looksScanned(text) ? idx + 1 : -1))
        .filter((n) => n > 0);
      const docs = extractDocs(pages, scannedPages, settings.dateOrder);
      pagesByFile[attachmentId] = pages;
      files.push({
        attachmentId,
        issueKey: c.meta.issueKey,
        displayName: name,
        sha256,
        mime: mimeForFilename(name),
        size: buf.byteLength,
        state: 'active',
        uploadedAt: '2026-12-31T00:00:00.000Z',
        parse: {
          pageCount: pages.length,
          scannedPages,
          docs,
          parsedAt: '2026-12-31T00:00:00.000Z',
        },
      });
    } else if (ext === '.xlsx' || ext === '.csv') {
      const parsed = parseSpreadsheetBuffer(
        new Uint8Array(buf),
        name,
        settings.dateOrder
      );
      pagesByFile[attachmentId] = parsed.textPages;
      files.push({
        attachmentId,
        issueKey: c.meta.issueKey,
        displayName: name,
        sha256,
        mime: mimeForFilename(name),
        size: buf.byteLength,
        state: 'active',
        uploadedAt: '2026-12-31T00:00:00.000Z',
        parse: {
          pageCount: parsed.textPages.length,
          scannedPages: [],
          docs: [],
          sheets: parsed.sheets,
          parsedAt: '2026-12-31T00:00:00.000Z',
        },
      });
    } else {
      const text = buf.toString('utf8');
      pagesByFile[attachmentId] = [text];
      files.push({
        attachmentId,
        issueKey: c.meta.issueKey,
        displayName: name,
        sha256,
        mime: mimeForFilename(name),
        size: buf.byteLength,
        state: 'active',
        uploadedAt: '2026-12-31T00:00:00.000Z',
        parse: {
          pageCount: 1,
          scannedPages: [],
          docs: [],
          parsedAt: '2026-12-31T00:00:00.000Z',
        },
      });
    }
  }

  return runChecks(c.meta, files, pagesByFile, settings);
}

describe('eval generator v2 (131 labelled cases)', () => {
  const allCases = loadAllCases();

  test('produces exactly 131 cases: 61 clean (21 sample, 24 schedule, 16 document) and 70 defective', () => {
    expect(allCases).toHaveLength(131);

    const clean = allCases.filter((c) => c.data.defect === null);
    const defective = allCases.filter((c) => c.data.defect !== null);

    expect(clean).toHaveLength(61);
    expect(defective).toHaveLength(70);

    expect(clean.filter((c) => c.data.kind === 'sample')).toHaveLength(21);
    expect(clean.filter((c) => c.data.kind === 'schedule')).toHaveLength(24);
    expect(allCases.filter((c) => c.data.tags?.includes('gap-v1'))).toHaveLength(6);
    expect(allCases.filter((c) => c.data.tags?.includes('regression'))).toHaveLength(2);
    expect(clean.filter((c) => c.data.kind === 'document')).toHaveLength(16);
    expect(allCases.filter((c) => c.data.tags?.includes('gap-v2'))).toHaveLength(6);
    expect(allCases.filter((c) => c.data.tags?.includes('gap-v3'))).toHaveLength(9);
    expect(allCases.filter((c) => c.data.tags?.includes('gap-v4'))).toHaveLength(8);
    expect(allCases.filter((c) => c.data.tags?.includes('gap-v5'))).toHaveLength(10);
    expect(allCases.filter((c) => c.data.tags?.includes('gap-v6'))).toHaveLength(10);

    // Clean cases include pass (including stray-file warning) and review (scan abstentions)
    expect(clean.some((c) => c.data.expected.overall === 'pass')).toBe(true);
    expect(clean.some((c) => c.data.expected.overall === 'review')).toBe(true);

    // Defective cases cover all 3 reasons and all 3 kinds
    for (const reason of ['linked', 'complete', 'source'] as const) {
      expect(defective.filter((c) => c.data.defect === reason).length).toBeGreaterThan(0);
    }
    for (const kind of ['sample', 'schedule', 'document'] as const) {
      expect(defective.filter((c) => c.data.kind === kind).length).toBeGreaterThan(0);
    }

    // All required defect codes from the brief are covered
    const coveredCodes = new Set(defective.flatMap((c) => c.data.expected.codes));
    const requiredCodes = [
      'MISSING_LINES',
      'TWO_DOCS_ONE_LINE',
      'AMOUNT_MISMATCH',
      'DATE_MISMATCH',
      'NO_REPORT',
      'NO_SCHEDULE',
      'SCHEDULE_TB_MISMATCH',
      'REPORT_TB_MISMATCH',
      'SCHEDULE_REPORT_MISMATCH',
      'WRONG_AS_AT',
      'BLANK_AMOUNTS',
      'WRONG_ACCOUNT',
      'WRONG_ENTITY',
      'PERIOD_SHORT',
      'PAGES_MISSING',
      'MONTHS_MISSING',
    ];
    for (const code of requiredCodes) {
      expect(coveredCodes.has(code), `missing required defect code ${code}`).toBe(true);
    }
  });

  test('every listed file exists on disk', () => {
    for (const { dir, data } of allCases) {
      expect(data.files.length).toBeGreaterThan(0);
      for (const file of data.files) {
        expect(existsSync(resolve(dir, file)), `missing ${data.id}/${file}`).toBe(true);
      }
    }
  });

  test('every case expected verdict and codes match runChecks output', async () => {
    for (const { dir, data } of allCases) {
      const run = await evaluateCase(dir, data);
      const actualCodes = Array.from(
        new Set(run.results.flatMap((r) => r.reasons.map((x) => x.code)))
      ).sort();
      const expectedCodes = [...data.expected.codes].sort();

      expect(run.overall, `${data.id}: overall verdict mismatch`).toBe(data.expected.overall);
      expect(actualCodes, `${data.id}: reason codes mismatch`).toEqual(expectedCodes);
    }
  }, 30_000);

  test('re-running scripts/make-fixtures.ts produces byte-identical case.json files', () => {
    const committed = new Map(allCases.map((c) => [c.data.id, c.raw]));
    const tmpDir = mkdtempSync(join(tmpdir(), 'vouch-eval-gen-'));

    try {
      execFileSync(
        process.execPath,
        [resolve(vouchDir, 'scripts/make-fixtures.ts'), '--eval-out-dir', tmpDir],
        {
          cwd: vouchDir,
          stdio: 'pipe',
        }
      );

      const regenerated = loadAllCases(tmpDir);
      expect(regenerated).toHaveLength(committed.size);
      for (const c of regenerated) {
        expect(c.raw, `non-deterministic case.json for ${c.data.id}`).toBe(
          committed.get(c.data.id)
        );
      }
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  }, 30_000);
});
