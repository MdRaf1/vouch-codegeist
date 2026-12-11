import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument, StandardFonts, type PDFFont, type PDFPage } from 'pdf-lib';
import * as XLSX from 'xlsx';
import { DEMO_ENGAGEMENT, type DemoRequest } from '../src/demo/demoData.ts';
import type { SampleLine } from '../src/domain/types.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');
const outDir = resolve(rootDir, 'src/demo/demoFiles');

const FIXED_DATE = new Date('2026-01-01T00:00:00Z');
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatMoney(minor: number): string {
  const neg = minor < 0;
  const abs = Math.abs(minor);
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, '0');
  const formatted = `${whole.toLocaleString('en-US')}.${frac}`;
  return neg ? `(${formatted})` : formatted;
}

function formatDisplayDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}`;
}

async function createDeterministicPdf(): Promise<{ doc: PDFDocument; font: PDFFont; bold: PDFFont }> {
  const doc = await PDFDocument.create();
  doc.setCreationDate(FIXED_DATE);
  doc.setModificationDate(FIXED_DATE);
  doc.setProducer('Vouch Demo File Generator');
  doc.setCreator('Vouch Demo File Generator');
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  return { doc, font, bold };
}

function drawLines(
  page: PDFPage,
  lines: Array<{ text: string; bold?: boolean; size?: number }>,
  font: PDFFont,
  bold: PDFFont,
  startY = 780,
  step = 20
): void {
  let y = startY;
  for (const line of lines) {
    page.drawText(line.text, {
      x: 50,
      y,
      size: line.size ?? 10,
      font: line.bold ? bold : font,
    });
    y -= step;
  }
}

async function buildSampleInvoicePdf(
  line: SampleLine,
  opts: {
    area: string;
    overrideAmountMinor?: number;
    isCreditNote?: boolean;
  }
): Promise<Uint8Array> {
  const { doc, font, bold } = await createDeterministicPdf();
  const page = doc.addPage([595, 842]);
  const totalMinor = opts.overrideAmountMinor ?? line.amountMinor;
  const subtotalMinor = Math.round(totalMinor / 1.15);
  const vatMinor = totalMinor - subtotalMinor;
  const isPurchase = opts.area === 'Payables' || opts.area === 'Fixed assets';
  const counterparty = line.counterparty ?? 'Meridian Retail Group';
  const issuer = isPurchase ? counterparty.toUpperCase() : 'ACME TRADING LTD';
  const partyLine = isPurchase
    ? 'Bill To: Acme Trading Ltd, 42 Harbour Avenue, Chattogram'
    : `Bill To: ${counterparty}`;
  const heading = opts.isCreditNote
    ? 'CREDIT NOTE'
    : isPurchase
      ? 'TAX INVOICE / BILL'
      : 'COMMERCIAL INVOICE';
  const numberLabel = opts.isCreditNote
    ? `Credit Note No.: ${line.docNumber}`
    : isPurchase
      ? `Bill No.: ${line.docNumber}`
      : `Invoice No.: ${line.docNumber}`;

  drawLines(
    page,
    [
      { text: issuer, bold: true, size: 13 },
      { text: heading, bold: true, size: 12 },
      { text: numberLabel, bold: true },
      { text: `Invoice Date: ${formatDisplayDate(line.date)}` },
      { text: partyLine },
      { text: `Audit Sample: ${line.id} | Currency: BDT | Terms: Net 30 Days` },
      { text: '--------------------------------------------------------------------------' },
      { text: 'Description | Qty | Amount (BDT)', bold: true },
      { text: `1. ${opts.area} supply & services (${line.docNumber}) | 1 | ${formatMoney(subtotalMinor)}` },
      { text: '--------------------------------------------------------------------------' },
      { text: `Subtotal: BDT ${formatMoney(subtotalMinor)}` },
      { text: `VAT (15%): BDT ${formatMoney(vatMinor)}` },
      { text: `Total: BDT ${formatMoney(totalMinor)}`, bold: true, size: 11 },
      { text: 'Bank Details: Harbour Commercial Bank, Account 001-4471-8801.' },
      { text: `Please quote reference ${line.docNumber} on all remittance correspondence.` },
    ],
    font,
    bold
  );

  return doc.save({ useObjectStreams: false });
}

async function buildRovoWordsOnlyBillPdf(line: SampleLine): Promise<Uint8Array> {
  const { doc, font, bold } = await createDeterministicPdf();
  const page = doc.addPage([595, 842]);
  const counterparty = line.counterparty ?? 'Emerald Freight Carriers';

  // Intentionally omits any numeric amount token so Vouch flags AMOUNT_UNREAD (ready_manual),
  // while the full text is readable by Rovo read-file-text ("One Hundred Twenty-Five Thousand Taka Only").
  drawLines(
    page,
    [
      { text: counterparty.toUpperCase(), bold: true, size: 13 },
      { text: 'FREIGHT & LOGISTICS BILL', bold: true, size: 12 },
      { text: `Bill No.: ${line.docNumber}`, bold: true },
      { text: `Bill Date: ${formatDisplayDate(line.date)}` },
      { text: 'Billed To: Acme Trading Ltd, 42 Harbour Avenue, Chattogram' },
      { text: '--------------------------------------------------------------------------' },
      { text: 'Particulars: Inland container haulage and port clearance services', bold: true },
      { text: 'Route: Port Terminal to Central Warehouse (Contracted flat rate)' },
      { text: '--------------------------------------------------------------------------' },
      {
        text: 'Total Payable (in words): One Hundred Twenty-Five Thousand Taka Only',
        bold: true,
        size: 11,
      },
      { text: 'Currency: BDT (Bangladeshi Taka)' },
      { text: 'Remit to: Crescent National Bank, Harbour Branch.' },
      { text: 'Authorised Signatory — Emerald Freight Carriers' },
    ],
    font,
    bold
  );

  return doc.save({ useObjectStreams: false });
}

async function buildScannedWatermarkPdf(): Promise<Uint8Array> {
  const { doc, font, bold } = await createDeterministicPdf();
  const page = doc.addPage([595, 842]);
  drawLines(page, [{ text: 'Scanned by CamScanner', size: 8 }], font, bold, 40, 14);
  return doc.save({ useObjectStreams: false });
}

async function buildExtraRemittancePdf(): Promise<Uint8Array> {
  const { doc, font, bold } = await createDeterministicPdf();
  const page = doc.addPage([595, 842]);
  drawLines(
    page,
    [
      { text: 'ACME TRADING LTD', bold: true, size: 13 },
      { text: 'REMITTANCE ADVICE', bold: true, size: 12 },
      { text: 'Document No.: REM-2026-099', bold: true },
      { text: 'Date: 20 Dec 2026' },
      { text: 'Customer: Orion Electronics PLC' },
      { text: 'Amount Received: BDT 15,000.00' },
      { text: 'Bank: Harbour Commercial Bank, Account 001-4471-8801' },
    ],
    font,
    bold
  );
  return doc.save({ useObjectStreams: false });
}

async function buildBankStatementPdf(opts: {
  bankName: string;
  accountNumber: string;
  periodDisplay: string;
  entityName: string;
  pages: Array<{ pageLabel: string; rows: string[] }>;
}): Promise<Uint8Array> {
  const { doc, font, bold } = await createDeterministicPdf();
  for (const p of opts.pages) {
    const page = doc.addPage([595, 842]);
    drawLines(
      page,
      [
        { text: opts.bankName.toUpperCase(), bold: true, size: 13 },
        { text: 'ACCOUNT STATEMENT', bold: true, size: 12 },
        { text: `Account Holder: ${opts.entityName}` },
        { text: `Account Number: ${opts.accountNumber}` },
        { text: `Statement Period: ${opts.periodDisplay}` },
        { text: 'Currency: BDT' },
        { text: '--------------------------------------------------------------------------' },
        ...p.rows.map((text) => ({ text })),
        { text: '--------------------------------------------------------------------------' },
        { text: p.pageLabel, bold: true },
      ],
      font,
      bold
    );
  }
  return doc.save({ useObjectStreams: false });
}

function buildScheduleXlsx(opts: {
  title: string;
  asAtDisplay: string;
  rows: Array<{ name: string; amountMinor: number }>;
  totalMinor: number;
}): Uint8Array {
  const aoa: Array<Array<string | number>> = [
    [opts.title],
    ['Entity', 'Acme Trading Ltd'],
    ['As at', opts.asAtDisplay],
    ['Currency', 'BDT'],
    [],
    ['Description', 'Balance (BDT)'],
    ...opts.rows.map((r) => [r.name, r.amountMinor / 100]),
    ['Grand Total', opts.totalMinor / 100],
  ];
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  XLSX.utils.book_append_sheet(wb, ws, 'Schedule');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx', compression: true }) as Buffer;
  return new Uint8Array(buf);
}

async function buildSystemReportPdf(opts: {
  reportName: string;
  asAtDisplay: string;
  runDateDisplay: string;
  rows: Array<{ name: string; amountMinor: number }>;
  totalMinor: number;
}): Promise<Uint8Array> {
  const { doc, font, bold } = await createDeterministicPdf();
  const page = doc.addPage([595, 842]);
  drawLines(
    page,
    [
      { text: `Report Name: ${opts.reportName}`, bold: true, size: 12 },
      { text: 'Entity: Acme Trading Ltd' },
      { text: `As at: ${opts.asAtDisplay}` },
      { text: `Run Date: ${opts.runDateDisplay}` },
      { text: 'Currency: BDT' },
      { text: '--------------------------------------------------------------------------' },
      { text: 'Account / Description | Balance (BDT)', bold: true },
      ...opts.rows.map((r) => ({ text: `${r.name} | BDT ${formatMoney(r.amountMinor)}` })),
      { text: '--------------------------------------------------------------------------' },
      { text: `Grand Total: BDT ${formatMoney(opts.totalMinor)}`, bold: true, size: 11 },
    ],
    font,
    bold
  );
  return doc.save({ useObjectStreams: false });
}

function splitTotalIntoRows(prefix: string, totalMinor: number): Array<{ name: string; amountMinor: number }> {
  const part1 = Math.floor(totalMinor * 0.45);
  const part2 = Math.floor(totalMinor * 0.35);
  const part3 = totalMinor - part1 - part2;
  return [
    { name: `${prefix} — Category A`, amountMinor: part1 },
    { name: `${prefix} — Category B`, amountMinor: part2 },
    { name: `${prefix} — Category C`, amountMinor: part3 },
  ];
}

async function generateFilesForRequest(
  req: DemoRequest
): Promise<Array<{ filename: string; mime: string; bytes: Uint8Array }>> {
  const out: Array<{ filename: string; mime: string; bytes: Uint8Array }> = [];

  if (req.ref === 'PBC-001') {
    out.push({
      filename: 'PBC-001-bank-stmt-4471.pdf',
      mime: 'application/pdf',
      bytes: await buildBankStatementPdf({
        bankName: 'Harbour Commercial Bank',
        accountNumber: '001-9820-4471',
        periodDisplay: '01 Dec 2026 to 31 Dec 2026',
        entityName: 'Acme Trading Ltd',
        pages: [
          {
            pageLabel: 'Page 1 of 2',
            rows: [
              '01 Dec 2026 | Opening Balance | BDT 12,450,000.00',
              '09 Dec 2026 | Customer Receipt — Northbridge | BDT 4,200,000.00',
              '15 Dec 2026 | Supplier Payment — Delta Raw Materials | (BDT 2,100,000.00)',
            ],
          },
          {
            pageLabel: 'Page 2 of 2',
            rows: [
              '22 Dec 2026 | Payroll Transfer — Dec 2026 | (BDT 3,310,000.00)',
              '31 Dec 2026 | Closing Balance | BDT 11,240,000.00',
            ],
          },
        ],
      }),
    });
    return out;
  }

  if (req.ref === 'PBC-002') {
    // Short period: covers 01 Dec 2026 to 20 Dec 2026 instead of 31 Dec 2026 -> PERIOD_SHORT
    out.push({
      filename: 'PBC-002-bank-stmt-8812-short.pdf',
      mime: 'application/pdf',
      bytes: await buildBankStatementPdf({
        bankName: 'Crescent National Bank',
        accountNumber: '004-7711-8812',
        periodDisplay: '01 Dec 2026 to 20 Dec 2026',
        entityName: 'Acme Trading Ltd',
        pages: [
          {
            pageLabel: 'Page 1 of 1',
            rows: [
              '01 Dec 2026 | Opening Balance | BDT 8,500,000.00',
              '12 Dec 2026 | Customer Receipt — Meridian Retail | BDT 1,750,000.00',
              '20 Dec 2026 | Balance as at 20 Dec 2026 | BDT 10,250,000.00',
            ],
          },
        ],
      }),
    });
    return out;
  }

  if (req.ref === 'PBC-003') {
    // Missing page 2 of 3 -> PAGES_MISSING
    out.push({
      filename: 'PBC-003-bank-stmt-3309-missing-page.pdf',
      mime: 'application/pdf',
      bytes: await buildBankStatementPdf({
        bankName: 'Metro Trust Bank',
        accountNumber: '009-5501-3309',
        periodDisplay: '01 Dec 2026 to 31 Dec 2026',
        entityName: 'Acme Trading Ltd',
        pages: [
          {
            pageLabel: 'Page 1 of 3',
            rows: [
              '01 Dec 2026 | Opening Balance | BDT 5,200,000.00',
              '06 Dec 2026 | Supplier Payment — Apex Packaging | (BDT 850,000.00)',
            ],
          },
          {
            pageLabel: 'Page 3 of 3',
            rows: [
              '29 Dec 2026 | Bank Charges | (BDT 2,500.00)',
              '31 Dec 2026 | Closing Balance | BDT 4,347,500.00',
            ],
          },
        ],
      }),
    });
    return out;
  }

  if (req.ref === 'PBC-027') {
    out.push({
      filename: 'PBC-027-wht-statement-7710.pdf',
      mime: 'application/pdf',
      bytes: await buildBankStatementPdf({
        bankName: 'National Revenue Portal — Tax Filing',
        accountNumber: 'TIN-8890-7710',
        periodDisplay: '01 Dec 2026 to 31 Dec 2026',
        entityName: 'Acme Trading Ltd',
        pages: [
          {
            pageLabel: 'Page 1 of 1',
            rows: [
              '15 Dec 2026 | Monthly Withholding Tax Remittance | BDT 1,420,000.00',
              '31 Dec 2026 | Filing Status: Confirmed',
            ],
          },
        ],
      }),
    });
    return out;
  }

  if (req.kind === 'schedule' && req.seed.files.length > 0) {
    const tb = req.schedule?.tbAmountMinor ?? 10000000;
    // PBC-014 has a 0.50 (50 minor units) rounding difference vs TB (6,420,050 vs 6,420,000)
    const fileTotalMinor = req.ref === 'PBC-014' ? tb - 50 : tb;
    // PBC-028 has ambiguous date "06/05/2026" (expected 2026-06-05 under DMY -> parses as 2026-05-06 ambiguous -> AS_AT_UNREAD -> ready_manual)
    const asAtDisplay =
      req.ref === 'PBC-028'
        ? '06/05/2026'
        : formatDisplayDate(req.schedule?.asAt ?? '2026-12-31');
    const rows = splitTotalIntoRows(req.title.split(' at ')[0].split(' as at ')[0], fileTotalMinor);

    for (const filename of req.seed.files) {
      if (filename.endsWith('.xlsx')) {
        out.push({
          filename,
          mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          bytes: buildScheduleXlsx({
            title: req.ref === "PBC-028" ? "Staff bonus accrual schedule" : req.title,
            asAtDisplay,
            rows,
            totalMinor: fileTotalMinor,
          }),
        });
      } else if (filename.endsWith('.pdf')) {
        out.push({
          filename,
          mime: 'application/pdf',
          bytes: await buildSystemReportPdf({
            reportName: `${req.area} System Report`,
            asAtDisplay,
            runDateDisplay: '05 Jan 2027',
            rows,
            totalMinor: fileTotalMinor,
          }),
        });
      }
    }
    return out;
  }

  if (req.kind === 'sample' && req.seed.files.length > 0) {
    for (const filename of req.seed.files) {
      if (filename.endsWith('-scanned.pdf')) {
        out.push({
          filename,
          mime: 'application/pdf',
          bytes: await buildScannedWatermarkPdf(),
        });
        continue;
      }

      const matchedLine = req.sampleLines.find((l) => filename.includes(`-${l.id}`));
      if (!matchedLine) {
        throw new Error(`Could not match sample line for file ${filename} in ${req.ref}`);
      }

      if (filename.includes('-words-only.pdf')) {
        out.push({
          filename,
          mime: 'application/pdf',
          bytes: await buildRovoWordsOnlyBillPdf(matchedLine),
        });
        continue;
      }

      if (filename.includes('-wrong-amount.pdf')) {
        out.push({
          filename,
          mime: 'application/pdf',
          bytes: await buildSampleInvoicePdf(matchedLine, {
            area: req.area,
            overrideAmountMinor: matchedLine.amountMinor - 750000,
          }),
        });
        continue;
      }

      out.push({
        filename,
        mime: 'application/pdf',
        bytes: await buildSampleInvoicePdf(matchedLine, {
          area: req.area,
          isCreditNote: matchedLine.id.startsWith('CN-'),
        }),
      });
    }

    for (const extra of req.seed.extraFiles ?? []) {
      out.push({
        filename: extra,
        mime: 'application/pdf',
        bytes: await buildExtraRemittancePdf(),
      });
    }
  }

  return out;
}

async function main() {
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });

  const entries: Array<{ filename: string; mime: string; base64: string }> = [];

  for (const req of DEMO_ENGAGEMENT.requests) {
    const files = await generateFilesForRequest(req);
    for (const f of files) {
      writeFileSync(resolve(outDir, f.filename), f.bytes);
      entries.push({
        filename: f.filename,
        mime: f.mime,
        base64: Buffer.from(f.bytes).toString('base64'),
      });
    }
  }

  entries.sort((a, b) => a.filename.localeCompare(b.filename));

  const mapBody = entries
    .map(
      (e) =>
        `  ${JSON.stringify(e.filename)}: { mime: ${JSON.stringify(e.mime)}, base64: ${JSON.stringify(e.base64)} },`
    )
    .join('\n');

  const indexSource = `// Auto-generated by scripts/make-demo-files.ts — do not edit by hand.
export interface BundledDemoFile {
  mime: string;
  base64: string;
}

export const DEMO_FILES: Record<string, BundledDemoFile> = {
${mapBody}
};

export function getDemoFile(filename: string): { bytes: Uint8Array; mime: string } {
  const entry = DEMO_FILES[filename];
  if (!entry) {
    throw new Error(\`Demo file not found in bundle: \${filename}\`);
  }
  return {
    bytes: new Uint8Array(Buffer.from(entry.base64, 'base64')),
    mime: entry.mime,
  };
}
`;

  writeFileSync(resolve(outDir, 'index.ts'), indexSource, 'utf8');
  console.log(`Generated ${entries.length} demo files in src/demo/demoFiles/ and src/demo/demoFiles/index.ts`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
