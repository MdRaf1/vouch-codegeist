import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runChecks } from '../src/domain/checks';
import { extractDocs } from '../src/domain/extract';
import { chunkTextPages, parseSpreadsheetBuffer } from '../src/domain/sheet';
import type {
  FileRecord,
  RequestKind,
  RequestMeta,
  Settings,
  Verdict,
} from '../src/domain/types';
import { extractPdfPages, looksScanned } from '../src/lib/pdf';

export interface EvalCaseJson {
  id: string;
  kind: RequestKind;
  meta: RequestMeta;
  settings: Pick<
    Settings,
    'entityName' | 'periodStart' | 'periodEnd' | 'currency' | 'amountToleranceMinor' | 'dateOrder'
  >;
  files: string[];
  expected: {
    overall: Verdict;
    codes: string[];
  };
  defect: 'linked' | 'complete' | 'source' | null;
  tags?: string[];
}

export interface CaseOutcome {
  id: string;
  kind: RequestKind;
  defect: 'linked' | 'complete' | 'source' | null;
  expectedOverall: Verdict;
  expectedCodes: string[];
  actualOverall: Verdict;
  actualCodes: string[];
  caught: boolean;
  falseBounce: boolean;
  abstention: boolean;
  wrongReason: boolean;
  differs: boolean;
}

export interface KindStats {
  caught: number;
  total: number;
}

export interface EvalSummary {
  total: number;
  defects: number;
  clean: number;
  caught: number;
  falseBounces: number;
  abstentions: number;
  wrongReasons: number;
  perKind: Record<RequestKind, KindStats>;
  cases: CaseOutcome[];
  diffs: CaseOutcome[];
}

function mimeForFilename(name: string): string {
  const ext = extname(name).toLowerCase();
  if (ext === '.pdf') return 'application/pdf';
  if (ext === '.xlsx') {
    return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  }
  if (ext === '.xls') return 'application/vnd.ms-excel';
  if (ext === '.ods') return 'application/vnd.oasis.opendocument.spreadsheet';
  if (ext === '.csv') return 'text/csv';
  if (ext === '.txt') return 'text/plain';
  return 'application/octet-stream';
}

function detectFormat(name: string): 'pdf' | 'spreadsheet' | 'txt' | 'unsupported' {
  const ext = extname(name).toLowerCase();
  if (ext === '.pdf') return 'pdf';
  if (ext === '.xlsx' || ext === '.xls' || ext === '.ods' || ext === '.csv') {
    return 'spreadsheet';
  }
  if (ext === '.txt') return 'txt';
  return 'unsupported';
}

function sameSortedStrings(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export async function evaluateCase(
  caseDir: string,
  caseData: EvalCaseJson
): Promise<CaseOutcome> {
  const settings: Settings = {
    projectKey: 'VCH',
    serviceDeskId: '1',
    requestTypeId: '1',
    statusMap: {},
    ...caseData.settings,
  };

  const files: FileRecord[] = [];
  const pagesByFile: Record<string, string[]> = {};
  const timestamp = '2026-12-31T00:00:00.000Z';

  for (let i = 0; i < caseData.files.length; i += 1) {
    const name = caseData.files[i];
    const buf = readFileSync(resolve(caseDir, name));
    const sha256 = createHash('sha256').update(buf).digest('hex');
    const attachmentId = `att-${i + 1}`;
    const format = detectFormat(name);

    const baseRecord: Omit<FileRecord, 'parse'> = {
      attachmentId,
      issueKey: caseData.meta.issueKey,
      displayName: name,
      sha256,
      mime: mimeForFilename(name),
      size: buf.byteLength,
      state: 'active',
      uploadedAt: timestamp,
    };

    if (format === 'unsupported') {
      files.push({
        ...baseRecord,
        parse: {
          pageCount: 0,
          scannedPages: [],
          docs: [],
          error: 'unsupported type',
          parsedAt: timestamp,
        },
      });
      continue;
    }

    try {
      if (format === 'pdf') {
        const pages = await extractPdfPages(new Uint8Array(buf));
        const scannedPages = pages
          .map((text, idx) => (looksScanned(text) ? idx + 1 : -1))
          .filter((n) => n > 0);
        const docs = extractDocs(pages, scannedPages, settings.dateOrder);
        pagesByFile[attachmentId] = pages;
        files.push({
          ...baseRecord,
          parse: {
            pageCount: pages.length,
            scannedPages,
            docs,
            parsedAt: timestamp,
          },
        });
      } else if (format === 'spreadsheet') {
        const parsed = parseSpreadsheetBuffer(
          new Uint8Array(buf),
          name,
          settings.dateOrder
        );
        pagesByFile[attachmentId] = parsed.textPages;
        files.push({
          ...baseRecord,
          parse: {
            pageCount: parsed.textPages.length,
            scannedPages: [],
            docs: [],
            sheets: parsed.sheets,
            parsedAt: timestamp,
          },
        });
      } else {
        const rawText = new TextDecoder('utf-8').decode(buf);
        const textPages = chunkTextPages(rawText);
        const docs = extractDocs(textPages, [], settings.dateOrder);
        pagesByFile[attachmentId] = textPages;
        files.push({
          ...baseRecord,
          parse: {
            pageCount: textPages.length,
            scannedPages: [],
            docs,
            parsedAt: timestamp,
          },
        });
      }
    } catch (err) {
      files.push({
        ...baseRecord,
        parse: {
          pageCount: 0,
          scannedPages: [],
          docs: [],
          error: err instanceof Error ? err.message : 'parse failed',
          parsedAt: timestamp,
        },
      });
    }
  }

  const run = runChecks(caseData.meta, files, pagesByFile, settings);
  const actualCodes = Array.from(
    new Set(run.results.flatMap((r) => r.reasons.map((x) => x.code)))
  ).sort();
  const expectedCodes = Array.from(new Set(caseData.expected.codes)).sort();

  const isDefect = caseData.defect !== null;
  const hasExpectedCode = expectedCodes.some((code) => actualCodes.includes(code));
  const caught = isDefect && run.overall === 'fail' && hasExpectedCode;
  const falseBounce = !isDefect && run.overall === 'fail';
  const abstention = run.overall === 'review';
  const wrongReason = isDefect && run.overall === 'fail' && !hasExpectedCode;
  const differs =
    run.overall !== caseData.expected.overall ||
    !sameSortedStrings(actualCodes, expectedCodes);

  return {
    id: caseData.id,
    kind: caseData.kind,
    defect: caseData.defect,
    expectedOverall: caseData.expected.overall,
    expectedCodes,
    actualOverall: run.overall,
    actualCodes,
    caught,
    falseBounce,
    abstention,
    wrongReason,
    differs,
  };
}

export async function evaluateDir(rootDir: string): Promise<EvalSummary> {
  const absRoot = resolve(rootDir);
  const dirs = readdirSync(absRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();

  const cases: CaseOutcome[] = [];
  for (const name of dirs) {
    const caseDir = resolve(absRoot, name);
    const raw = readFileSync(resolve(caseDir, 'case.json'), 'utf8');
    const caseData = JSON.parse(raw) as EvalCaseJson;
    cases.push(await evaluateCase(caseDir, caseData));
  }

  const perKind: Record<RequestKind, KindStats> = {
    sample: { caught: 0, total: 0 },
    schedule: { caught: 0, total: 0 },
    document: { caught: 0, total: 0 },
  };

  let defects = 0;
  let clean = 0;
  let caught = 0;
  let falseBounces = 0;
  let abstentions = 0;
  let wrongReasons = 0;

  for (const c of cases) {
    if (c.defect !== null) {
      defects += 1;
      perKind[c.kind].total += 1;
      if (c.caught) {
        caught += 1;
        perKind[c.kind].caught += 1;
      }
      if (c.wrongReason) {
        wrongReasons += 1;
      }
    } else {
      clean += 1;
      if (c.falseBounce) {
        falseBounces += 1;
      }
    }
    if (c.abstention) {
      abstentions += 1;
    }
  }

  return {
    total: cases.length,
    defects,
    clean,
    caught,
    falseBounces,
    abstentions,
    wrongReasons,
    perKind,
    cases,
    diffs: cases.filter((c) => c.differs),
  };
}

function formatPct(num: number, den: number): number {
  if (den === 0) return 0;
  return Math.round((num / den) * 100);
}

export function formatReport(summary: EvalSummary): string {
  const lines = [
    `Cases: ${summary.total} (${summary.defects} with a defect, ${summary.clean} clean)`,
    `Defects caught automatically: ${summary.caught}/${summary.defects} (${formatPct(summary.caught, summary.defects)}%)`,
    `False bounces on clean files: ${summary.falseBounces}/${summary.clean}`,
    `Needs-review (abstentions): ${summary.abstentions}/${summary.total} (${formatPct(summary.abstentions, summary.total)}%)`,
    `Wrong reason (failed, but not with the expected code): ${summary.wrongReasons}`,
    `Per kind: sample ${summary.perKind.sample.caught}/${summary.perKind.sample.total} caught · schedule ${summary.perKind.schedule.caught}/${summary.perKind.schedule.total} caught · document ${summary.perKind.document.caught}/${summary.perKind.document.total} caught`,
  ];

  if (summary.diffs.length === 0) {
    lines.push('', 'No cases differed from expected.');
  } else {
    lines.push(
      '',
      '| Case | Kind | Defect | Expected | Actual | Expected codes | Actual codes |',
      '| --- | --- | --- | --- | --- | --- | --- |'
    );
    for (const d of summary.diffs) {
      const defectLabel = d.defect ?? 'clean';
      const expCodes = d.expectedCodes.length > 0 ? d.expectedCodes.join(', ') : '(none)';
      const actCodes = d.actualCodes.length > 0 ? d.actualCodes.join(', ') : '(none)';
      lines.push(
        `| ${d.id} | ${d.kind} | ${defectLabel} | ${d.expectedOverall} | ${d.actualOverall} | ${expCodes} | ${actCodes} |`
      );
    }
  }

  return lines.join('\n');
}

export function parseCliArgs(argv: string[]): { dir: string; out?: string } {
  let dir = 'eval/cases';
  let out: string | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dir' && i + 1 < argv.length) {
      dir = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--dir=')) {
      dir = arg.slice('--dir='.length);
    } else if (arg === '--out' && i + 1 < argv.length) {
      out = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--out=')) {
      out = arg.slice('--out='.length);
    }
  }

  return { dir, out };
}

async function main(): Promise<void> {
  const { dir, out } = parseCliArgs(process.argv.slice(2));
  const summary = await evaluateDir(dir);
  const report = formatReport(summary);
  console.log(report);

  if (out) {
    const outPath = resolve(out);
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, `${report}\n`, 'utf8');
  }
}

const isMain =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isMain) {
  main().catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
}
