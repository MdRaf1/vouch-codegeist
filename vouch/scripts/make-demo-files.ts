import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';
import { PDFDocument, StandardFonts, type PDFFont, type PDFPage } from 'pdf-lib';
import * as XLSX from 'xlsx';
import { DEMO_ENGAGEMENT, type DemoRequest } from '../src/demo/demoData.ts';
import type { SampleLine } from '../src/domain/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const vouchRoot = resolve(__dirname, '..');
const repoRoot = resolve(vouchRoot, '..');
const defaultDemoFilesDir = resolve(vouchRoot, 'src/demo/demoFiles');
const defaultZipPath = resolve(repoRoot, 'demo-files/vouch-demo-files.zip');

const FIXED_DATE = new Date('2026-01-01T00:00:00Z');
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export interface GeneratedFile {
  filename: string;
  mime: string;
  bytes: Uint8Array;
}

export interface GenerateDemoArtifactsOptions {
  demoFilesDir?: string;
  zipPath?: string;
  writeIndex?: boolean;
}

export interface GenerateDemoArtifactsResult {
  demoFileCount: number;
  zipEntryCount: number;
  zipSizeBytes: number;
}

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

// =============================================================================
// Seed files bundled into src/demo/demoFiles/ (unchanged contract for Task 3)
// =============================================================================

async function generateSeedFilesForRequest(req: DemoRequest): Promise<GeneratedFile[]> {
  const out: GeneratedFile[] = [];

  if (req.ref === 'PBC-001') {
    out.push({
      filename: 'Bank_stmt_4471_Dec2026.pdf',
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
    out.push({
      filename: 'Bank_stmt_8812_Dec2026.pdf',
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
    out.push({
      filename: 'Bank_stmt_3309_Dec2026.pdf',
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
      filename: 'WHT_filing_7710_Dec2026.pdf',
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
    const fileTotalMinor = req.ref === 'PBC-014' ? tb - 50 : tb;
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
            title: req.ref === 'PBC-028' ? 'Staff bonus accrual schedule' : req.title,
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
      if (req.ref === 'PBC-026' && filename === 'scan0042.pdf') {
        out.push({
          filename,
          mime: 'application/pdf',
          bytes: await buildScannedWatermarkPdf(),
        });
        continue;
      }

      if (req.ref === 'PBC-021' && filename === 'Emerald_Freight_bill_Jul2026.pdf') {
        const p22Line = req.sampleLines.find((l) => l.id === 'P-22');
        if (!p22Line) {
          throw new Error(`Missing P-22 line in ${req.ref}`);
        }
        out.push({
          filename,
          mime: 'application/pdf',
          bytes: await buildRovoWordsOnlyBillPdf(p22Line),
        });
        continue;
      }

      const matchedLine = req.sampleLines.find((l) => `${l.docNumber}.pdf` === filename);
      if (!matchedLine) {
        throw new Error(`Could not match sample line for file ${filename} in ${req.ref}`);
      }

      if (req.ref === 'PBC-020' && matchedLine.id === 'P-05') {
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

// =============================================================================
// Judges' zip good/ and bad/ bundles for ALL 36 requests
// =============================================================================

interface JudgesBundle {
  ref: string;
  title: string;
  seedState: string;
  good: GeneratedFile[];
  bad: GeneratedFile[];
  readmeNote: string;
}

async function generateJudgesBundleForRequest(req: DemoRequest): Promise<JudgesBundle> {
  // ---- DOCUMENT REQUESTS ----
  if (req.kind === 'document') {
    if (req.ref === 'PBC-001') {
      const good = await generateSeedFilesForRequest(req);
      const bad: GeneratedFile[] = [
        {
          filename: 'Bank_stmt_4471_Dec2026.pdf',
          mime: 'application/pdf',
          bytes: await buildBankStatementPdf({
            bankName: 'Harbour Commercial Bank',
            accountNumber: '001-9820-4471',
            periodDisplay: '01 Dec 2026 to 20 Dec 2026',
            entityName: 'Acme Trading Ltd',
            pages: [
              {
                pageLabel: 'Page 1 of 1',
                rows: [
                  '01 Dec 2026 | Opening Balance | BDT 12,450,000.00',
                  '20 Dec 2026 | Balance as at 20 Dec 2026 | BDT 14,550,000.00',
                ],
              },
            ],
          }),
        },
      ];
      return {
        ref: req.ref,
        title: req.title,
        seedState: req.seed.target,
        good,
        bad,
        readmeNote:
          'Upload the bad files -> bounced because the statement period ends on 20 Dec 2026 instead of 31 Dec 2026; replace with the good files -> passes.',
      };
    }

    if (req.ref === 'PBC-002') {
      const bad = await generateSeedFilesForRequest(req);
      const good: GeneratedFile[] = [
        {
          filename: 'Bank_stmt_8812_Dec2026.pdf',
          mime: 'application/pdf',
          bytes: await buildBankStatementPdf({
            bankName: 'Crescent National Bank',
            accountNumber: '004-7711-8812',
            periodDisplay: '01 Dec 2026 to 31 Dec 2026',
            entityName: 'Acme Trading Ltd',
            pages: [
              {
                pageLabel: 'Page 1 of 1',
                rows: [
                  '01 Dec 2026 | Opening Balance | BDT 8,500,000.00',
                  '12 Dec 2026 | Customer Receipt — Meridian Retail | BDT 1,750,000.00',
                  '31 Dec 2026 | Closing Balance | BDT 10,250,000.00',
                ],
              },
            ],
          }),
        },
      ];
      return {
        ref: req.ref,
        title: req.title,
        seedState: req.seed.target,
        good,
        bad,
        readmeNote:
          'Upload the bad files -> bounced because the statement period ends on 20 Dec 2026 instead of 31 Dec 2026; replace with the good files -> passes.',
      };
    }

    if (req.ref === 'PBC-003') {
      const bad = await generateSeedFilesForRequest(req);
      const good: GeneratedFile[] = [
        {
          filename: 'Bank_stmt_3309_Dec2026.pdf',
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
                pageLabel: 'Page 2 of 3',
                rows: [
                  '18 Dec 2026 | Customer Receipt — Keystone Beverages | BDT 600,000.00',
                  '21 Dec 2026 | Utility Settlement — Global Utilities | (BDT 600,000.00)',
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
        },
      ];
      return {
        ref: req.ref,
        title: req.title,
        seedState: req.seed.target,
        good,
        bad,
        readmeNote:
          'Upload the bad files -> bounced because page 2 of 3 is missing; replace with the good files -> passes.',
      };
    }

    if (req.ref === 'PBC-005') {
      const good: GeneratedFile[] = [
        {
          filename: 'Bank_confirmation_4471_FY2026.pdf',
          mime: 'application/pdf',
          bytes: await buildBankStatementPdf({
            bankName: 'Harbour Commercial Bank',
            accountNumber: '001-9820-4471',
            periodDisplay: '01 Dec 2026 to 31 Dec 2026',
            entityName: 'Acme Trading Ltd',
            pages: [
              {
                pageLabel: 'Page 1 of 1',
                rows: [
                  'Audit Confirmation Certificate — Year Ended 31 Dec 2026',
                  '31 Dec 2026 | Confirmed Balance | BDT 11,240,000.00',
                ],
              },
            ],
          }),
        },
      ];
      const bad: GeneratedFile[] = [
        {
          filename: 'Bank_confirmation_4471_FY2026.pdf',
          mime: 'application/pdf',
          bytes: await buildBankStatementPdf({
            bankName: 'Harbour Commercial Bank',
            accountNumber: '001-9820-9999',
            periodDisplay: '01 Dec 2026 to 31 Dec 2026',
            entityName: 'Acme Trading Ltd',
            pages: [
              {
                pageLabel: 'Page 1 of 1',
                rows: [
                  'Audit Confirmation Certificate — Year Ended 31 Dec 2026',
                  '31 Dec 2026 | Confirmed Balance | BDT 11,240,000.00',
                ],
              },
            ],
          }),
        },
      ];
      return {
        ref: req.ref,
        title: req.title,
        seedState: req.seed.target,
        good,
        bad,
        readmeNote:
          'Upload the bad files -> bounced because the account number (9999) does not match account 4471; replace with the good files -> passes.',
      };
    }

    if (req.ref === 'PBC-006') {
      const good: GeneratedFile[] = [
        {
          filename: 'Petty_cash_certificate_Dec2026.pdf',
          mime: 'application/pdf',
          bytes: await buildBankStatementPdf({
            bankName: 'Acme Treasury — Petty Cash Custodian',
            accountNumber: 'GL-1010',
            periodDisplay: '01 Dec 2026 to 31 Dec 2026',
            entityName: 'Acme Trading Ltd',
            pages: [
              {
                pageLabel: 'Page 1 of 1',
                rows: [
                  '31 Dec 2026 | Physical Cash Count Verified | BDT 185,000.00',
                  'Counted by: Sumi (Cash) | Witnessed by: Internal Audit',
                ],
              },
            ],
          }),
        },
      ];
      const bad: GeneratedFile[] = [
        {
          filename: 'Petty_cash_certificate_Dec2026.pdf',
          mime: 'application/pdf',
          bytes: await buildBankStatementPdf({
            bankName: 'Acme Treasury — Petty Cash Custodian',
            accountNumber: 'GL-1010',
            periodDisplay: '01 Dec 2026 to 15 Dec 2026',
            entityName: 'Acme Trading Ltd',
            pages: [
              {
                pageLabel: 'Page 1 of 1',
                rows: [
                  '15 Dec 2026 | Interim Cash Count | BDT 185,000.00',
                  'Counted by: Sumi (Cash)',
                ],
              },
            ],
          }),
        },
      ];
      return {
        ref: req.ref,
        title: req.title,
        seedState: req.seed.target,
        good,
        bad,
        readmeNote:
          'Upload the bad files -> bounced because the certificate period ends on 15 Dec 2026 instead of 31 Dec 2026; replace with the good files -> passes.',
      };
    }

    if (req.ref === 'PBC-027') {
      const good = await generateSeedFilesForRequest(req);
      const bad: GeneratedFile[] = [
        {
          filename: 'WHT_filing_7710_Dec2026.pdf',
          mime: 'application/pdf',
          bytes: await buildBankStatementPdf({
            bankName: 'National Revenue Portal — Tax Filing',
            accountNumber: 'TIN-8890-7710',
            periodDisplay: '01 Dec 2026 to 18 Dec 2026',
            entityName: 'Acme Trading Ltd',
            pages: [
              {
                pageLabel: 'Page 1 of 1',
                rows: ['15 Dec 2026 | Interim Withholding Tax Filing | BDT 1,420,000.00'],
              },
            ],
          }),
        },
      ];
      return {
        ref: req.ref,
        title: req.title,
        seedState: req.seed.target,
        good,
        bad,
        readmeNote:
          'Upload the bad files -> bounced because the statement period ends on 18 Dec 2026 instead of 31 Dec 2026; replace with the good files -> passes.',
      };
    }

    if (req.ref === 'PBC-029') {
      const oct: GeneratedFile = {
        filename: 'PF_remittance_Oct2026.pdf',
        mime: 'application/pdf',
        bytes: await buildBankStatementPdf({
          bankName: 'Acme Employees Provident Fund Trust',
          accountNumber: 'PF-6620',
          periodDisplay: '01 Oct 2026 to 31 Oct 2026',
          entityName: 'Acme Trading Ltd',
          pages: [
            {
              pageLabel: 'Page 1 of 1',
              rows: ['31 Oct 2026 | Monthly PF Contribution Remitted | BDT 1,850,000.00'],
            },
          ],
        }),
      };
      const nov: GeneratedFile = {
        filename: 'PF_remittance_Nov2026.pdf',
        mime: 'application/pdf',
        bytes: await buildBankStatementPdf({
          bankName: 'Acme Employees Provident Fund Trust',
          accountNumber: 'PF-6620',
          periodDisplay: '01 Nov 2026 to 30 Nov 2026',
          entityName: 'Acme Trading Ltd',
          pages: [
            {
              pageLabel: 'Page 1 of 1',
              rows: ['30 Nov 2026 | Monthly PF Contribution Remitted | BDT 1,875,000.00'],
            },
          ],
        }),
      };
      const dec: GeneratedFile = {
        filename: 'PF_remittance_Dec2026.pdf',
        mime: 'application/pdf',
        bytes: await buildBankStatementPdf({
          bankName: 'Acme Employees Provident Fund Trust',
          accountNumber: 'PF-6620',
          periodDisplay: '01 Dec 2026 to 31 Dec 2026',
          entityName: 'Acme Trading Ltd',
          pages: [
            {
              pageLabel: 'Page 1 of 1',
              rows: ['31 Dec 2026 | Monthly PF Contribution Remitted | BDT 1,910,000.00'],
            },
          ],
        }),
      };
      return {
        ref: req.ref,
        title: req.title,
        seedState: req.seed.target,
        good: [oct, nov, dec],
        bad: [oct, nov],
        readmeNote:
          'Upload the bad files -> bounced because December 2026 monthly statement is missing; replace with the good files (Oct, Nov, Dec) -> passes.',
      };
    }

    if (req.ref === 'PBC-030') {
      const good: GeneratedFile[] = [
        {
          filename: 'HR_headcount_letter_FY2026.pdf',
          mime: 'application/pdf',
          bytes: await buildBankStatementPdf({
            bankName: 'Acme Human Resources Directorate',
            accountNumber: 'HR-6600',
            periodDisplay: '01 Jan 2026 to 31 Dec 2026',
            entityName: 'Acme Trading Ltd',
            pages: [
              {
                pageLabel: 'Page 1 of 1',
                rows: [
                  'Opening Headcount (01 Jan 2026): 142 | Joiners: 19 | Leavers: 11',
                  'Closing Headcount (31 Dec 2026): 150 | Certified by: Karim (HR)',
                ],
              },
            ],
          }),
        },
      ];
      const bad: GeneratedFile[] = [
        {
          filename: 'HR_headcount_letter_FY2026.pdf',
          mime: 'application/pdf',
          bytes: await buildBankStatementPdf({
            bankName: 'Acme Human Resources Directorate',
            accountNumber: 'HR-6600',
            periodDisplay: '01 Jan 2026 to 30 Sep 2026',
            entityName: 'Acme Trading Ltd',
            pages: [
              {
                pageLabel: 'Page 1 of 1',
                rows: ['Interim Headcount (30 Sep 2026): 148 | Certified by: Karim (HR)'],
              },
            ],
          }),
        },
      ];
      return {
        ref: req.ref,
        title: req.title,
        seedState: req.seed.target,
        good,
        bad,
        readmeNote:
          'Upload the bad files -> bounced because the period ends on 30 Sep 2026 instead of 31 Dec 2026; replace with the good files -> passes.',
      };
    }

    // PBC-034 (and fallback for any future document request)
    const acc = req.document?.accountRef ?? '9100';
    const good: GeneratedFile[] = [
      {
        filename: 'Capex_lease_register_FY2026.pdf',
        mime: 'application/pdf',
        bytes: await buildBankStatementPdf({
          bankName: 'Acme Asset & Lease Registry',
          accountNumber: `FA-${acc}`,
          periodDisplay: `${formatDisplayDate(req.document?.periodStart ?? '2026-01-01')} to ${formatDisplayDate(req.document?.periodEnd ?? '2026-12-31')}`,
          entityName: 'Acme Trading Ltd',
          pages: [
            {
              pageLabel: 'Page 1 of 2',
              rows: ['Capital Commitments as at 31 Dec 2026: BDT 14,500,000.00'],
            },
            {
              pageLabel: 'Page 2 of 2',
              rows: ['Active Warehouse Lease Obligations: BDT 8,200,000.00 | Signed: Rahim (FA)'],
            },
          ],
        }),
      },
    ];
    const bad: GeneratedFile[] = [
      {
        filename: 'Capex_lease_register_FY2026.pdf',
        mime: 'application/pdf',
        bytes: await buildBankStatementPdf({
          bankName: 'Acme Asset & Lease Registry',
          accountNumber: `FA-${acc}`,
          periodDisplay: `${formatDisplayDate(req.document?.periodStart ?? '2026-01-01')} to ${formatDisplayDate(req.document?.periodEnd ?? '2026-12-31')}`,
          entityName: 'Acme Trading Ltd',
          pages: [
            {
              pageLabel: 'Page 1 of 2',
              rows: ['Capital Commitments as at 31 Dec 2026: BDT 14,500,000.00'],
            },
          ],
        }),
      },
    ];
    return {
      ref: req.ref,
      title: req.title,
      seedState: req.seed.target,
      good,
      bad,
      readmeNote:
        'Upload the bad files -> bounced because page 2 of 2 is missing; replace with the good files -> passes.',
    };
  }

  // ---- SCHEDULE REQUESTS ----
  if (req.kind === 'schedule') {
    const tb = req.schedule?.tbAmountMinor ?? 10000000;
    const asAtGood = formatDisplayDate(req.schedule?.asAt ?? '2026-12-31');
    const prefix = req.title.split(' at ')[0].split(' as at ')[0];
    const xlsxName =
      req.seed.files.find((f) => f.endsWith('.xlsx')) ?? 'Schedule_Dec2026.xlsx';
    const pdfName =
      req.seed.files.find((f) => f.endsWith('.pdf')) ??
      `ERP_${xlsxName.replace(/\.xlsx$/, '.pdf')}`;

    const goodRows = splitTotalIntoRows(prefix, tb);
    const good: GeneratedFile[] = [
      {
        filename: xlsxName,
        mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        bytes: buildScheduleXlsx({
          title: req.ref === 'PBC-028' ? 'Staff bonus accrual schedule' : req.title,
          asAtDisplay: asAtGood,
          rows: goodRows,
          totalMinor: tb,
        }),
      },
      {
        filename: pdfName,
        mime: 'application/pdf',
        bytes: await buildSystemReportPdf({
          reportName: `${req.area} System Report`,
          asAtDisplay: asAtGood,
          runDateDisplay: '05 Jan 2027',
          rows: goodRows,
          totalMinor: tb,
        }),
      },
    ];

    if (req.ref === 'PBC-014') {
      const bad = await generateSeedFilesForRequest(req);
      return {
        ref: req.ref,
        title: req.title,
        seedState: req.seed.target,
        good,
        bad,
        readmeNote:
          'Upload the bad files -> bounced because the schedule total is off by 0.50 vs the trial balance; replace with the good files -> passes.',
      };
    }

    if (req.ref === 'PBC-028') {
      const bad = await generateSeedFilesForRequest(req);
      return {
        ref: req.ref,
        title: req.title,
        seedState: req.seed.target,
        good,
        bad,
        readmeNote:
          'Upload the bad files -> held for manual check because the as-at date "06/05/2026" is ambiguous; replace with the good files ("5 Jun 2026") -> passes.',
      };
    }

    if (req.ref === 'PBC-015' || req.ref === 'PBC-004' || req.ref === 'PBC-022' || req.ref === 'PBC-031') {
      // Missing system report PDF
      return {
        ref: req.ref,
        title: req.title,
        seedState: req.seed.target,
        good,
        bad: [good[0]],
        readmeNote:
          'Upload the bad files -> bounced because the supporting system report PDF is missing; replace with the good files (schedule + report) -> passes.',
      };
    }

    // PBC-013, PBC-025, PBC-033: wrong total vs trial balance
    const badTotal = tb - 500000;
    const badRows = splitTotalIntoRows(prefix, badTotal);
    const bad: GeneratedFile[] = [
      {
        filename: xlsxName,
        mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        bytes: buildScheduleXlsx({
          title: req.title,
          asAtDisplay: asAtGood,
          rows: badRows,
          totalMinor: badTotal,
        }),
      },
      {
        filename: pdfName,
        mime: 'application/pdf',
        bytes: await buildSystemReportPdf({
          reportName: `${req.area} System Report`,
          asAtDisplay: asAtGood,
          runDateDisplay: '05 Jan 2027',
          rows: badRows,
          totalMinor: badTotal,
        }),
      },
    ];
    return {
      ref: req.ref,
      title: req.title,
      seedState: req.seed.target,
      good,
      bad,
      readmeNote:
        'Upload the bad files -> bounced because the schedule total is off by BDT 5,000.00 vs the trial balance; replace with the good files -> passes.',
    };
  }

  // ---- SAMPLE REQUESTS ----
  const good: GeneratedFile[] = [];
  for (const line of req.sampleLines) {
    good.push({
      filename: `${line.docNumber}.pdf`,
      mime: 'application/pdf',
      bytes: await buildSampleInvoicePdf(line, {
        area: req.area,
        isCreditNote: line.id.startsWith('CN-'),
      }),
    });
  }

  if (req.ref === 'PBC-010') {
    const bad = await generateSeedFilesForRequest(req);
    return {
      ref: req.ref,
      title: req.title,
      seedState: req.seed.target,
      good,
      bad,
      readmeNote:
        'Upload the bad files -> bounced because sample item S-12 is missing; replace with the good files (S-10, S-11, S-12) -> passes.',
    };
  }

  if (req.ref === 'PBC-020') {
    const bad = await generateSeedFilesForRequest(req);
    return {
      ref: req.ref,
      title: req.title,
      seedState: req.seed.target,
      good,
      bad,
      readmeNote:
        'Upload the bad files -> bounced because item P-05 has the wrong invoice amount; replace with the good files -> passes.',
    };
  }

  if (req.ref === 'PBC-021') {
    const bad = await generateSeedFilesForRequest(req);
    return {
      ref: req.ref,
      title: req.title,
      seedState: req.seed.target,
      good,
      bad,
      readmeNote:
        'ROVO RESCUE FLOW: Seeded with the bad files where P-22 prints its amount in words only ("One Hundred Twenty-Five Thousand Taka Only"), so Vouch holds it for manual check. Open PBC-021, ask the Vouch assistant "Read the unread file on this request and propose its fields", then Confirm in the Vouch evidence panel. Or replace with the good files -> passes automatically.',
    };
  }

  if (req.ref === 'PBC-026') {
    const bad = await generateSeedFilesForRequest(req);
    return {
      ref: req.ref,
      title: req.title,
      seedState: req.seed.target,
      good,
      bad,
      readmeNote:
        'Upload the bad files -> held for manual check because PR-02 is a scanned image-only PDF with no readable text; replace with the good files -> passes.',
    };
  }

  if (req.ref === 'PBC-032') {
    const bad = await generateSeedFilesForRequest(req);
    return {
      ref: req.ref,
      title: req.title,
      seedState: req.seed.target,
      good,
      bad,
      readmeNote:
        'Upload the bad files -> bounced because sample items FA-02 and FA-03 are missing; replace with the good files (FA-01, FA-02, FA-03) -> passes.',
    };
  }

  // All other sample requests: bad/ has the last sample item with a wrong amount (off by BDT 5,000.00)
  const lastLine = req.sampleLines[req.sampleLines.length - 1];
  const bad: GeneratedFile[] = [];
  for (let i = 0; i < req.sampleLines.length; i += 1) {
    const line = req.sampleLines[i];
    if (i === req.sampleLines.length - 1) {
      bad.push({
        filename: `${line.docNumber}.pdf`,
        mime: 'application/pdf',
        bytes: await buildSampleInvoicePdf(line, {
          area: req.area,
          overrideAmountMinor: Math.max(10000, line.amountMinor - 500000),
          isCreditNote: line.id.startsWith('CN-'),
        }),
      });
    } else {
      bad.push(good[i]);
    }
  }

  return {
    ref: req.ref,
    title: req.title,
    seedState: req.seed.target,
    good,
    bad,
    readmeNote: `Upload the bad files -> bounced because item ${lastLine.id} has the wrong amount; replace with the good files -> passes.`,
  };
}

// =============================================================================
// Deterministic pure Node.js ZIP writer (no external dependencies)
// =============================================================================

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

export function buildDeterministicZip(entries: Array<{ name: string; data: Uint8Array }>): Buffer {
  const sorted = [...entries].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  // Fixed DOS timestamp: 1980-01-01 00:00:00
  const DOS_TIME = 0x0000;
  const DOS_DATE = 0x0021;
  const UTF8_FLAG = 0x0800;

  const localChunks: Buffer[] = [];
  const centralChunks: Buffer[] = [];
  let offset = 0;

  for (const entry of sorted) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const uncompressed = Buffer.from(entry.data);
    const compressed = deflateRawSync(uncompressed, { level: 9 });
    const crc = crc32(uncompressed);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0); // local file header signature
    localHeader.writeUInt16LE(20, 4); // version needed to extract (2.0)
    localHeader.writeUInt16LE(UTF8_FLAG, 6); // general purpose bit flag
    localHeader.writeUInt16LE(8, 8); // compression method: deflate
    localHeader.writeUInt16LE(DOS_TIME, 10);
    localHeader.writeUInt16LE(DOS_DATE, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(uncompressed.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra field length

    localChunks.push(localHeader, nameBuf, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0); // central file header signature
    centralHeader.writeUInt16LE(20, 4); // version made by
    centralHeader.writeUInt16LE(20, 6); // version needed to extract
    centralHeader.writeUInt16LE(UTF8_FLAG, 8); // general purpose bit flag
    centralHeader.writeUInt16LE(8, 10); // compression method: deflate
    centralHeader.writeUInt16LE(DOS_TIME, 12);
    centralHeader.writeUInt16LE(DOS_DATE, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(uncompressed.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra field length
    centralHeader.writeUInt16LE(0, 32); // file comment length
    centralHeader.writeUInt16LE(0, 34); // disk number start
    centralHeader.writeUInt16LE(0, 36); // internal file attributes
    centralHeader.writeUInt32LE(0, 38); // external file attributes
    centralHeader.writeUInt32LE(offset, 42); // relative offset of local header

    centralChunks.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDir = Buffer.concat(centralChunks);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // end of central dir signature
  eocd.writeUInt16LE(0, 4); // disk number
  eocd.writeUInt16LE(0, 6); // disk with start of central dir
  eocd.writeUInt16LE(sorted.length, 8); // entries on this disk
  eocd.writeUInt16LE(sorted.length, 10); // total entries
  eocd.writeUInt32LE(centralDir.length, 12); // size of central dir
  eocd.writeUInt32LE(offset, 16); // offset of start of central dir
  eocd.writeUInt16LE(0, 20); // comment length

  return Buffer.concat([...localChunks, centralDir, eocd]);
}

function buildReadmeTxt(bundles: JudgesBundle[]): string {
  const lines: string[] = [
    'Vouch Demo Evidence Files — FY2026 Audit (Acme Trading Ltd)',
    '===========================================================',
    '',
    'This archive contains sample evidence files for all 36 audit requests',
    '(PBC-001 through PBC-036) in the Vouch demo engagement.',
    '',
    'How to use in the JSM Customer Portal:',
    '1. Open any request in "Requested" (for example PBC-006, PBC-012, or PBC-030).',
    '2. Reply with the files from <REF>/bad/ and press "Submit for review".',
    '   Vouch checks the upload automatically and bounces it with the exact reason.',
    '3. Withdraw the bad file(s), upload the files from <REF>/good/, and press',
    '   "Submit for review" again. Vouch passes the upload and marks it ready for review.',
    '',
    'Highlight — Rovo Rescue Flow (PBC-021):',
    '  PBC-021 is pre-loaded with PBC-021/bad/ where bill P-22 prints its amount in words',
    '  only ("One Hundred Twenty-Five Thousand Taka Only"). Open PBC-021 in Jira, ask the',
    '  Vouch assistant "Read the unread file on this request and propose its fields", then',
    '  Confirm in the Vouch evidence panel.',
    '',
    'Folder guide (all 36 requests):',
    '-------------------------------',
  ];

  for (const b of bundles) {
    lines.push(`${b.ref}/  [${b.title}] (demo seed: ${b.seedState})`);
    lines.push(`  ${b.readmeNote}`);
  }

  lines.push('');
  return lines.join('\n');
}

export async function generateDemoArtifacts(
  options: GenerateDemoArtifactsOptions = {}
): Promise<GenerateDemoArtifactsResult> {
  const demoFilesDir = options.demoFilesDir ?? defaultDemoFilesDir;
  const zipPath = options.zipPath ?? defaultZipPath;
  const writeIndex = options.writeIndex ?? true;

  rmSync(demoFilesDir, { recursive: true, force: true });
  mkdirSync(demoFilesDir, { recursive: true });

  const seedEntries: Array<{ filename: string; mime: string; base64: string }> = [];
  const judgesBundles: JudgesBundle[] = [];

  for (const req of DEMO_ENGAGEMENT.requests) {
    const seedFiles = await generateSeedFilesForRequest(req);
    for (const f of seedFiles) {
      writeFileSync(resolve(demoFilesDir, f.filename), f.bytes);
      seedEntries.push({
        filename: f.filename,
        mime: f.mime,
        base64: Buffer.from(f.bytes).toString('base64'),
      });
    }

    judgesBundles.push(await generateJudgesBundleForRequest(req));
  }

  seedEntries.sort((a, b) => a.filename.localeCompare(b.filename));

  if (writeIndex) {
    const mapBody = seedEntries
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
    writeFileSync(resolve(demoFilesDir, 'index.ts'), indexSource, 'utf8');
  }

  const zipEntries: Array<{ name: string; data: Uint8Array }> = [
    {
      name: 'README.txt',
      data: Buffer.from(buildReadmeTxt(judgesBundles), 'utf8'),
    },
  ];

  for (const bundle of judgesBundles) {
    for (const f of bundle.good) {
      zipEntries.push({
        name: `${bundle.ref}/good/${f.filename}`,
        data: f.bytes,
      });
    }
    for (const f of bundle.bad) {
      zipEntries.push({
        name: `${bundle.ref}/bad/${f.filename}`,
        data: f.bytes,
      });
    }
  }

  const zipBuffer = buildDeterministicZip(zipEntries);
  mkdirSync(dirname(zipPath), { recursive: true });
  writeFileSync(zipPath, zipBuffer);

  return {
    demoFileCount: seedEntries.length,
    zipEntryCount: zipEntries.length,
    zipSizeBytes: zipBuffer.byteLength,
  };
}

const isMainModule =
  process.argv[1] !== undefined && resolve(process.argv[1]) === resolve(__filename);

if (isMainModule) {
  generateDemoArtifacts()
    .then((res) => {
      console.log(
        `Generated ${res.demoFileCount} demo files in src/demo/demoFiles/ and ${res.zipEntryCount} zip entries in demo-files/vouch-demo-files.zip (${res.zipSizeBytes} bytes)`
      );
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
