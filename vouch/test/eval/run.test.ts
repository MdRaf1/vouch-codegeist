import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { evaluateDir, formatReport, type EvalCaseJson } from '../../eval/run';

async function makePdf(lines: string[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  if (lines.length > 0) {
    const font = await doc.embedFont(StandardFonts.Helvetica);
    let y = 780;
    for (const line of lines) {
      page.drawText(line, { x: 50, y, size: 11, font });
      y -= 16;
    }
  }
  return doc.save();
}

const BASE_SETTINGS: EvalCaseJson['settings'] = {
  entityName: 'Acme Trading Ltd',
  periodStart: '2026-01-01',
  periodEnd: '2026-12-31',
  currency: 'USD',
  amountToleranceMinor: 100,
  dateOrder: 'DMY',
};

describe('eval harness (eval/run.ts)', () => {
  let rootDir: string;

  beforeAll(async () => {
    rootDir = mkdtempSync(join(tmpdir(), 'vouch-eval-harness-'));

    // Case 1: clean pass
    const c1Dir = join(rootDir, '01-clean-pass');
    mkdirSync(c1Dir);
    writeFileSync(
      join(c1Dir, 'inv-100.pdf'),
      await makePdf([
        'TAX INVOICE',
        'Acme Trading Ltd, 100 Commerce Street, New York, NY 10001',
        'Bill To: Customer A Corporation, 200 Market Avenue, Boston, MA 02108',
        'Invoice Number: INV-100',
        'Invoice Date: 15/06/2026',
        'Description: Annual software maintenance and technical support services',
        'Subtotal: $100.00',
        'Total Amount Due: $100.00',
        'Payment Terms: Net 30 days from invoice date. Please remit payment by wire transfer.',
      ])
    );
    const c1: EvalCaseJson = {
      id: 'T-01',
      kind: 'sample',
      meta: {
        issueKey: 'VCH-T-01',
        ref: 'PBC-T-01',
        area: 'Revenue',
        kind: 'sample',
        title: 'Clean pass sample',
        sampleLines: [
          {
            id: 'L1',
            docNumber: 'INV-100',
            amountMinor: 10000,
            date: '2026-06-15',
          },
        ],
        status: 'submitted',
      },
      settings: BASE_SETTINGS,
      files: ['inv-100.pdf'],
      expected: { overall: 'pass', codes: [] },
      defect: null,
    };
    writeFileSync(join(c1Dir, 'case.json'), JSON.stringify(c1, null, 2));

    // Case 2: caught defect (amount mismatch)
    const c2Dir = join(rootDir, '02-defect-amount');
    mkdirSync(c2Dir);
    writeFileSync(
      join(c2Dir, 'inv-200.pdf'),
      await makePdf([
        'TAX INVOICE',
        'Acme Trading Ltd, 100 Commerce Street, New York, NY 10001',
        'Bill To: Customer B Enterprises, 300 Harbor Road, Chicago, IL 60601',
        'Invoice Number: INV-200',
        'Invoice Date: 10/07/2026',
        'Description: Quarterly advisory consulting and implementation deliverables',
        'Subtotal: $999.00',
        'Total Amount Due: $999.00',
        'Payment Terms: Net 30 days from invoice date. Please remit payment by wire transfer.',
      ])
    );
    const c2: EvalCaseJson = {
      id: 'T-02',
      kind: 'sample',
      meta: {
        issueKey: 'VCH-T-02',
        ref: 'PBC-T-02',
        area: 'Revenue',
        kind: 'sample',
        title: 'Amount mismatch sample',
        sampleLines: [
          {
            id: 'L1',
            docNumber: 'INV-200',
            amountMinor: 25000,
            date: '2026-07-10',
          },
        ],
        status: 'submitted',
      },
      settings: BASE_SETTINGS,
      files: ['inv-200.pdf'],
      expected: { overall: 'fail', codes: ['AMOUNT_MISMATCH'] },
      defect: 'linked',
    };
    writeFileSync(join(c2Dir, 'case.json'), JSON.stringify(c2, null, 2));

    // Case 3: abstention (scanned / empty PDF on clean case)
    const c3Dir = join(rootDir, '03-clean-abstention');
    mkdirSync(c3Dir);
    writeFileSync(join(c3Dir, 'scan.pdf'), await makePdf([]));
    const c3: EvalCaseJson = {
      id: 'T-03',
      kind: 'sample',
      meta: {
        issueKey: 'VCH-T-03',
        ref: 'PBC-T-03',
        area: 'Revenue',
        kind: 'sample',
        title: 'Scanned PDF abstention',
        sampleLines: [
          {
            id: 'L1',
            docNumber: 'INV-300',
            amountMinor: 5000,
            date: '2026-08-01',
          },
        ],
        status: 'submitted',
      },
      settings: BASE_SETTINGS,
      files: ['scan.pdf'],
      expected: { overall: 'review', codes: ['NOT_FOUND_YET', 'SCANNED_PDF'] },
      defect: null,
    };
    writeFileSync(join(c3Dir, 'case.json'), JSON.stringify(c3, null, 2));
  });

  afterAll(() => {
    if (rootDir) {
      rmSync(rootDir, { recursive: true, force: true });
    }
  });

  test('reports 1/1 caught, 0 false bounces, 1 abstention on 3 inline cases', async () => {
    const summary = await evaluateDir(rootDir);

    expect(summary.total).toBe(3);
    expect(summary.defects).toBe(1);
    expect(summary.clean).toBe(2);
    expect(summary.caught).toBe(1);
    expect(summary.falseBounces).toBe(0);
    expect(summary.abstentions).toBe(1);
    expect(summary.wrongReasons).toBe(0);
    expect(summary.perKind.sample).toEqual({ caught: 1, total: 1 });
    expect(summary.perKind.schedule).toEqual({ caught: 0, total: 0 });
    expect(summary.perKind.document).toEqual({ caught: 0, total: 0 });
    expect(summary.diffs).toHaveLength(0);

    const report = formatReport(summary);
    expect(report).toContain('Cases: 3 (1 with a defect, 2 clean)');
    expect(report).toContain('Defects caught automatically: 1/1 (100%)');
    expect(report).toContain('False bounces on clean files: 0/2');
    expect(report).toContain('Needs-review (abstentions): 1/3 (33%)');
    expect(report).toContain('Wrong reason (failed, but not with the expected code): 0');
    expect(report).toContain(
      'Per kind: sample 1/1 caught · schedule 0/0 caught · document 0/0 caught'
    );
  });

  test('includes a markdown table when a case differs from expected', () => {
    const report = formatReport({
      total: 1,
      defects: 1,
      clean: 0,
      caught: 0,
      falseBounces: 0,
      abstentions: 0,
      wrongReasons: 1,
      perKind: {
        sample: { caught: 0, total: 1 },
        schedule: { caught: 0, total: 0 },
        document: { caught: 0, total: 0 },
      },
      cases: [],
      diffs: [
        {
          id: 'M-01',
          kind: 'sample',
          defect: 'linked',
          expectedOverall: 'fail',
          expectedCodes: ['AMOUNT_MISMATCH'],
          actualOverall: 'fail',
          actualCodes: ['DATE_MISMATCH'],
          caught: false,
          falseBounce: false,
          abstention: false,
          wrongReason: true,
          differs: true,
        },
      ],
    });

    expect(report).toContain('| Case | Kind | Defect | Expected | Actual | Expected codes | Actual codes |');
    expect(report).toContain('| M-01 | sample | linked | fail | fail | AMOUNT_MISMATCH | DATE_MISMATCH |');
  });
});
