import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PDFDocument, StandardFonts, type PDFFont, type PDFPage } from 'pdf-lib';
import * as XLSX from 'xlsx';

export const FIXED_DATE = new Date('2026-01-01T00:00:00Z');

export type Layout = 'A' | 'B' | 'C';
export type RequestKind = 'sample' | 'schedule' | 'document';
export type Verdict = 'pass' | 'fail' | 'review';
export type DefectReason = 'linked' | 'complete' | 'source' | null;

export interface InvoiceSpec {
  id: string;
  file: string;
  layout: Layout;
  docNumber: string;
  dateIso: string;
  dateDisplay: string;
  dueDateDisplay: string;
  counterparty: string;
  subtotalMinor: number;
  vatMinor: number;
  totalMinor: number;
  kind: 'sales' | 'purchase' | 'credit';
  items: { desc: string; qty: number; unitPriceMinor: number; lineMinor: number }[];
}

export interface SampleLineSpec {
  id: string;
  docNumber: string;
  date: string;
  amountMinor: number;
  counterparty?: string;
}

export interface EvalCaseJson {
  id: string;
  kind: RequestKind;
  meta: {
    issueKey: string;
    ref: string;
    area: string;
    kind: RequestKind;
    title: string;
    sampleLines: SampleLineSpec[];
    status: 'submitted';
    schedule?: { asAt: string; tbAmountMinor?: number };
    document?: {
      entityName?: string;
      accountRef?: string;
      periodStart: string;
      periodEnd: string;
      monthly: boolean;
    };
  };
  settings: {
    entityName: string;
    periodStart: string;
    periodEnd: string;
    currency: string;
    amountToleranceMinor: number;
    dateOrder: 'DMY' | 'MDY';
  };
  files: string[];
  expected: {
    overall: Verdict;
    codes: string[];
  };
  defect: DefectReason;
  tags?: string[];
}

export interface ScheduleXlsxSpec {
  title: string;
  asAtLabel?: string;
  asAtDisplay?: string;
  asAtSerial?: number;
  headers: string[];
  rows: Array<Array<string | number | null>>;
  grandTotalLabel?: string;
  grandTotalMinor?: number | null;
  sheetName?: string;
  extraMetaRows?: Array<[string, string]>;
}

export interface ScheduleCsvSpec {
  title?: string;
  asAtLabel?: string;
  asAtDisplay?: string;
  headers: string[];
  rows: Array<Array<string | number | null>>;
  grandTotalLabel?: string;
  grandTotalMinor?: number | null;
}

export interface SystemReportPdfSpec {
  reportName: string;
  entityName: string;
  asAtLabel?: string;
  asAtDisplay: string;
  runDateLabel?: string;
  runDateDisplay: string;
  rows: Array<{ label: string; amountMinor: number }>;
  totalMinor: number;
  totalLabel?: string;
  currency?: string;
}

export interface SystemReportCsvSpec {
  reportName: string;
  asAtLabel?: string;
  asAtDisplay: string;
  runDateLabel?: string;
  runDateDisplay: string;
  headers: string[];
  rows: Array<Array<string | number>>;
  totalLabel?: string;
  totalMinor: number;
}

export interface BankStatementPageSpec {
  pageNumber: number;
  totalPages: number;
  transactions: Array<{
    date: string;
    desc: string;
    amountMinor: number;
    balanceMinor: number;
  }>;
}

export interface BankStatementPdfSpec {
  bankName: string;
  entityLabel?: string;
  entityName: string;
  accountLabel?: string;
  accountDisplay: string;
  periodDisplay: string;
  openingBalanceMinor: number;
  closingBalanceMinor: number;
  currency?: string;
  pages: BankStatementPageSpec[];
}

export function formatMoney(minor: number): string {
  const neg = minor < 0;
  const abs = Math.abs(minor);
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, '0');
  const formatted = `${whole.toLocaleString('en-US')}.${frac}`;
  return neg ? `(${formatted})` : formatted;
}

export async function createDeterministicPdf(): Promise<{
  doc: PDFDocument;
  font: PDFFont;
  bold: PDFFont;
}> {
  const doc = await PDFDocument.create();
  doc.setCreationDate(FIXED_DATE);
  doc.setModificationDate(FIXED_DATE);
  doc.setProducer('Vouch Fixture Generator');
  doc.setCreator('Vouch Fixture Generator');
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  return { doc, font, bold };
}

export function drawLines(
  page: PDFPage,
  lines: { text: string; bold?: boolean; size?: number }[],
  font: PDFFont,
  bold: PDFFont,
  startY = 780,
  step = 18
): void {
  let y = startY;
  for (const line of lines) {
    page.drawText(line.text, {
      x: 45,
      y,
      size: line.size ?? 10,
      font: line.bold ? bold : font,
    });
    y -= step;
  }
}

export function buildScheduleXlsx(spec: ScheduleXlsxSpec): Buffer {
  const wb = XLSX.utils.book_new();
  wb.Props = {
    Title: spec.title,
    Author: 'Vouch Fixture Generator',
    CreatedDate: FIXED_DATE,
    ModifiedDate: FIXED_DATE,
  };

  const aoa: Array<Array<string | number | null>> = [];
  aoa.push([spec.title]);
  if (spec.asAtSerial !== undefined) {
    aoa.push([spec.asAtLabel ?? 'As at', spec.asAtSerial]);
  } else if (spec.asAtDisplay !== undefined) {
    aoa.push([spec.asAtLabel ?? 'As at', spec.asAtDisplay]);
  }
  if (spec.extraMetaRows) {
    for (const [k, v] of spec.extraMetaRows) {
      aoa.push([k, v]);
    }
  }
  aoa.push([]);
  aoa.push(spec.headers);
  for (const row of spec.rows) {
    aoa.push(row);
  }
  if (spec.grandTotalMinor !== undefined && spec.grandTotalMinor !== null) {
    const totalRow: Array<string | number | null> = new Array(spec.headers.length).fill('');
    totalRow[0] = spec.grandTotalLabel ?? 'Grand Total';
    totalRow[spec.headers.length - 1] = spec.grandTotalMinor / 100;
    aoa.push(totalRow);
  }

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  if (spec.asAtSerial !== undefined) {
    const cellRef = 'B2';
    ws[cellRef] = { t: 'n', v: spec.asAtSerial, z: 'dd/mm/yyyy' };
  }

  XLSX.utils.book_append_sheet(wb, ws, spec.sheetName ?? 'Schedule');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

function csvEscape(val: string | number | null | undefined): string {
  if (val === null || val === undefined) return '';
  const s = String(val);
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function buildScheduleCsv(spec: ScheduleCsvSpec): string {
  const lines: string[] = [];
  if (spec.title) {
    lines.push(csvEscape(spec.title));
  }
  if (spec.asAtDisplay !== undefined) {
    lines.push(`${csvEscape(spec.asAtLabel ?? 'As at')},${csvEscape(spec.asAtDisplay)}`);
  }
  lines.push('');
  lines.push(spec.headers.map(csvEscape).join(','));
  for (const row of spec.rows) {
    lines.push(row.map(csvEscape).join(','));
  }
  if (spec.grandTotalMinor !== undefined && spec.grandTotalMinor !== null) {
    const totalRow: Array<string | number> = new Array(spec.headers.length).fill('');
    totalRow[0] = spec.grandTotalLabel ?? 'Grand Total';
    totalRow[spec.headers.length - 1] = formatMoney(spec.grandTotalMinor);
    lines.push(totalRow.map(csvEscape).join(','));
  }
  return lines.join('\n') + '\n';
}

export async function buildSystemReportPdf(spec: SystemReportPdfSpec): Promise<Uint8Array> {
  const { doc, font, bold } = await createDeterministicPdf();
  const page = doc.addPage([595, 842]);
  const currency = spec.currency ?? 'USD';
  const lines: { text: string; bold?: boolean; size?: number }[] = [
    { text: spec.reportName, bold: true, size: 13 },
    { text: `Report Name: ${spec.reportName}` },
    { text: `Entity: ${spec.entityName}` },
    { text: `${spec.asAtLabel ?? 'As at'}: ${spec.asAtDisplay}` },
    { text: `${spec.runDateLabel ?? 'Run Date'}: ${spec.runDateDisplay}` },
    { text: `Currency: ${currency} | Source: ERP General Ledger Sub-ledger Export` },
    { text: '--------------------------------------------------------------------------' },
  ];

  if (spec.rows.length > 0) {
    lines.push({ text: `Account / Party | Closing Balance (${currency})`, bold: true });
    for (const r of spec.rows) {
      lines.push({ text: `${r.label} | ${formatMoney(r.amountMinor)}` });
    }
    lines.push({ text: '--------------------------------------------------------------------------' });
  }

  lines.push({
    text: `${spec.totalLabel ?? 'Grand Total'}: ${currency} ${formatMoney(spec.totalMinor)}`,
    bold: true,
    size: 11,
  });
  lines.push({ text: 'End of System Generated Report.' });

  drawLines(page, lines, font, bold);
  return doc.save();
}

export function buildSystemReportCsv(spec: SystemReportCsvSpec): string {
  const lines: string[] = [
    `Report Name,${csvEscape(spec.reportName)}`,
    `${csvEscape(spec.asAtLabel ?? 'As at')},${csvEscape(spec.asAtDisplay)}`,
    `${csvEscape(spec.runDateLabel ?? 'Run Date')},${csvEscape(spec.runDateDisplay)}`,
    '',
    spec.headers.map(csvEscape).join(','),
  ];
  for (const row of spec.rows) {
    lines.push(row.map(csvEscape).join(','));
  }
  const totalRow: Array<string | number> = new Array(spec.headers.length).fill('');
  totalRow[0] = spec.totalLabel ?? 'Grand Total';
  totalRow[spec.headers.length - 1] = formatMoney(spec.totalMinor);
  lines.push(totalRow.map(csvEscape).join(','));
  return lines.join('\n') + '\n';
}

export async function buildBankStatementPdf(spec: BankStatementPdfSpec): Promise<Uint8Array> {
  const { doc, font, bold } = await createDeterministicPdf();
  const currency = spec.currency ?? 'USD';

  for (let i = 0; i < spec.pages.length; i += 1) {
    const p = spec.pages[i];
    const page = doc.addPage([595, 842]);
    const lines: { text: string; bold?: boolean; size?: number }[] = [
      { text: spec.bankName.toUpperCase(), bold: true, size: 13 },
      { text: 'CORPORATE BANK STATEMENT', bold: true, size: 11 },
      { text: `${spec.entityLabel ?? 'Account Holder'}: ${spec.entityName}` },
      { text: `${spec.accountLabel ?? 'Account Number'}: ${spec.accountDisplay}` },
      { text: `Statement Period: ${spec.periodDisplay}` },
      { text: `Currency: ${currency}   |   Page ${p.pageNumber} of ${p.totalPages}`, bold: true },
      { text: '--------------------------------------------------------------------------' },
    ];

    if (i === 0) {
      lines.push({
        text: `Opening Balance: ${currency} ${formatMoney(spec.openingBalanceMinor)}`,
        bold: true,
      });
    }

    lines.push({ text: 'Date | Description | Amount | Running Balance', bold: true });
    for (const tx of p.transactions) {
      lines.push({
        text: `${tx.date} | ${tx.desc} | ${formatMoney(tx.amountMinor)} | ${formatMoney(tx.balanceMinor)}`,
      });
    }

    lines.push({ text: '--------------------------------------------------------------------------' });
    if (i === spec.pages.length - 1) {
      lines.push({
        text: `Closing Balance: ${currency} ${formatMoney(spec.closingBalanceMinor)}`,
        bold: true,
      });
    }
    lines.push({
      text: 'This statement is issued for audit and reconciliation purposes without alteration.',
    });

    drawLines(page, lines, font, bold);
  }

  return doc.save();
}

export async function buildDemoScheduleAndStatementFixtures(genDir: string): Promise<void> {
  // PBC-010: Trade receivables ageing at 31 Dec 2026 (TB = 1,284,350.00 = 128435000)
  const arRows: Array<{ code: string; name: string; current: number; d30: number; d60: number; totalMinor: number }> = [
    { code: 'AR-101', name: 'Northbridge Logistics Ltd', current: 220000, d30: 85000, d60: 15000, totalMinor: 32000000 },
    { code: 'AR-102', name: 'Meridian Retail Group', current: 185000, d30: 62350, d60: 0, totalMinor: 24735000 },
    { code: 'AR-103', name: 'Bluewater Foods Ltd', current: 210000, d30: 45000, d60: 25000, totalMinor: 28000000 },
    { code: 'AR-104', name: 'Atlas Distribution Ltd', current: 195000, d30: 42000, d60: 0, totalMinor: 23700000 },
    { code: 'AR-105', name: 'Keystone Beverages Ltd', current: 160000, d30: 30000, d60: 10000, totalMinor: 20000000 },
  ];

  const arXlsx = buildScheduleXlsx({
    title: 'Trade Receivables Ageing Schedule',
    asAtDisplay: '31 Dec 2026',
    headers: ['Account', 'Customer Name', '0-30 Days', '31-60 Days', '61-90 Days', 'Balance'],
    rows: arRows.map((r) => [r.code, r.name, r.current, r.d30, r.d60, r.totalMinor / 100]),
    grandTotalLabel: 'Grand Total',
    grandTotalMinor: 128435000,
    sheetName: 'AR Ageing',
  });
  writeFileSync(resolve(genDir, 'ar-ageing-2026-12-31.xlsx'), arXlsx);

  const arReportPdf = await buildSystemReportPdf({
    reportName: 'Trade Receivables Ageing Report',
    entityName: 'Acme Trading Ltd',
    asAtDisplay: '31 Dec 2026',
    runDateDisplay: '04 Jan 2027',
    rows: arRows.map((r) => ({ label: `${r.code} ${r.name}`, amountMinor: r.totalMinor })),
    totalMinor: 128435000,
  });
  writeFileSync(resolve(genDir, 'ar-ageing-report-2026-12-31.pdf'), arReportPdf);

  // PBC-020: Bank statement, account ending 4471, December 2026
  const stmtPdf = await buildBankStatementPdf({
    bankName: 'First Commercial Bank PLC',
    entityName: 'Acme Trading Ltd',
    accountDisplay: '0045-8821-4471',
    periodDisplay: '01 Dec 2026 to 31 Dec 2026',
    openingBalanceMinor: 42500000,
    closingBalanceMinor: 49850000,
    pages: [
      {
        pageNumber: 1,
        totalPages: 1,
        transactions: [
          { date: '03 Dec 2026', desc: 'Customer Receipt - Northbridge Logistics', amountMinor: 11500000, balanceMinor: 54000000 },
          { date: '12 Dec 2026', desc: 'Supplier Wire - Delta Raw Materials', amountMinor: -5750000, balanceMinor: 48250000 },
          { date: '22 Dec 2026', desc: 'Customer Receipt - Bluewater Foods', amountMinor: 4100000, balanceMinor: 52350000 },
          { date: '29 Dec 2026', desc: 'Monthly Payroll Disbursement', amountMinor: -2500000, balanceMinor: 49850000 },
        ],
      },
    ],
  });
  writeFileSync(resolve(genDir, 'bank-stmt-4471-2026-12.pdf'), stmtPdf);
}

// ---------- 80 Labelled Eval Cases Generator ----------

interface CaseGeneratorDeps {
  buildSingleInvoicePdf: (spec: InvoiceSpec) => Promise<Uint8Array>;
  buildMergedFiveInvoicesPdf: (specs: InvoiceSpec[]) => Promise<Uint8Array>;
  buildDeliveryNotePdf: () => Promise<Uint8Array>;
  buildScanWatermarkPdf: () => Promise<Uint8Array>;
}

const DEFAULT_SETTINGS = {
  entityName: 'Acme Trading Ltd',
  periodStart: '2026-01-01',
  periodEnd: '2026-12-31',
  currency: 'USD',
  amountToleranceMinor: 100,
  dateOrder: 'DMY' as const,
};

function makeInv(
  id: string,
  layout: Layout,
  docNumber: string,
  dateIso: string,
  dateDisplay: string,
  counterparty: string,
  totalMinor: number,
  kind: 'sales' | 'purchase' | 'credit' = 'sales'
): InvoiceSpec {
  const subtotalMinor = Math.round(totalMinor / 1.15);
  const vatMinor = totalMinor - subtotalMinor;
  const half = Math.floor(subtotalMinor / 2);
  const rest = subtotalMinor - half;
  return {
    id,
    file: `${id}.pdf`,
    layout,
    docNumber,
    dateIso,
    dateDisplay,
    dueDateDisplay: dateDisplay,
    counterparty,
    subtotalMinor,
    vatMinor,
    totalMinor,
    kind,
    items: [
      { desc: 'Commercial Packaging Goods', qty: 10, unitPriceMinor: Math.round(half / 10), lineMinor: half },
      { desc: 'Logistics & Handling Fee', qty: 10, unitPriceMinor: Math.round(rest / 10), lineMinor: rest },
    ],
  };
}

function toLine(spec: InvoiceSpec): SampleLineSpec {
  return {
    id: spec.id,
    docNumber: spec.docNumber,
    date: spec.dateIso,
    amountMinor: spec.totalMinor,
    counterparty: spec.counterparty,
  };
}

function makeMonthTx(monthShort: string, openMinor: number, deltaMinor: number) {
  const mid = openMinor + Math.round(deltaMinor / 2);
  const close = openMinor + deltaMinor;
  return [
    { date: `05 ${monthShort} 2026`, desc: 'Incoming Wire - Trade Customer', amountMinor: Math.round(deltaMinor / 2) + 2000000, balanceMinor: mid + 2000000 },
    { date: `18 ${monthShort} 2026`, desc: 'Supplier Settlement Payment', amountMinor: -2000000, balanceMinor: mid },
    { date: `27 ${monthShort} 2026`, desc: 'Customer Collection Batch', amountMinor: deltaMinor - Math.round(deltaMinor / 2), balanceMinor: close },
  ];
}

interface CaseEntry {
  caseJson: EvalCaseJson;
  blobs: Array<{ name: string; data: Uint8Array | Buffer | string }>;
}

export async function generateAllEvalCases(
  evalCasesDir: string,
  deps: CaseGeneratorDeps
): Promise<EvalCaseJson[]> {
  rmSync(evalCasesDir, { recursive: true, force: true });
  mkdirSync(evalCasesDir, { recursive: true });

  const scanBytes = await deps.buildScanWatermarkPdf();
  const deliveryNoteBytes = await deps.buildDeliveryNotePdf();

  const cases: CaseEntry[] = [];

  const addCase = (entry: CaseEntry) => {
    cases.push(entry);
  };

  // =========================================================================
  // PART A: 30 CLEAN CASES (12 sample, 9 schedule, 9 document), defect: null
  // =========================================================================

  // --- A1. 12 Clean Sample Cases (SC-01 .. SC-12) ---

  // SC-01: 3 sales invoices, Layout A, DMY text dates
  {
    const specs = [
      makeInv('E01-1', 'A', 'INV-2026-401', '2026-01-15', '15 Jan 2026', 'Northbridge Logistics Ltd', 1150000),
      makeInv('E01-2', 'A', 'INV-2026-402', '2026-02-18', '18 Feb 2026', 'Harbour Freight Co', 920000),
      makeInv('E01-3', 'A', 'INV-2026-403', '2026-03-22', '22 Mar 2026', 'Meridian Retail Group', 1725000),
    ];
    addCase({
      caseJson: {
        id: 'SC-01',
        kind: 'sample',
        meta: {
          issueKey: 'VCH-SC-01',
          ref: 'PBC-SC-01',
          area: 'Revenue',
          kind: 'sample',
          title: 'Clean sales sample — Layout A DMY',
          sampleLines: specs.map(toLine),
          status: 'submitted',
        },
        settings: { ...DEFAULT_SETTINGS },
        files: specs.map((s) => s.file),
        expected: { overall: 'pass', codes: [] },
        defect: null,
      },
      blobs: await Promise.all(specs.map(async (s) => ({ name: s.file, data: await deps.buildSingleInvoicePdf(s) }))),
    });
  }

  // SC-02: 3 sales invoices, Layout B, numeric DMY dates
  {
    const specs = [
      makeInv('E02-1', 'B', 'INV-2026-404', '2026-04-14', '14/04/2026', 'Summit Packaging Inc', 736000),
      makeInv('E02-2', 'B', 'INV-2026-405', '2026-05-21', '21/05/2026', 'Bluewater Foods Ltd', 2530000),
      makeInv('E02-3', 'B', 'INV-2026-406', '2026-06-18', '18/06/2026', 'Crestline Textiles Ltd', 1437500),
    ];
    addCase({
      caseJson: {
        id: 'SC-02',
        kind: 'sample',
        meta: {
          issueKey: 'VCH-SC-02',
          ref: 'PBC-SC-02',
          area: 'Revenue',
          kind: 'sample',
          title: 'Clean sales sample — Layout B numeric DMY',
          sampleLines: specs.map(toLine),
          status: 'submitted',
        },
        settings: { ...DEFAULT_SETTINGS },
        files: specs.map((s) => s.file),
        expected: { overall: 'pass', codes: [] },
        defect: null,
      },
      blobs: await Promise.all(specs.map(async (s) => ({ name: s.file, data: await deps.buildSingleInvoicePdf(s) }))),
    });
  }

  // SC-03: 3 purchase bills, Layout C, ISO dates
  {
    const specs = [
      makeInv('E03-1', 'C', 'BILL-2026-411', '2026-03-19', '2026-03-19', 'Delta Raw Materials Ltd', 575000, 'purchase'),
      makeInv('E03-2', 'C', 'BILL-2026-412', '2026-07-24', '2026-07-24', 'Metro Freight Services', 1380000, 'purchase'),
      makeInv('E03-3', 'C', 'BILL-2026-413', '2026-09-30', '2026-09-30', 'Apex Packaging Corp', 977500, 'purchase'),
    ];
    addCase({
      caseJson: {
        id: 'SC-03',
        kind: 'sample',
        meta: {
          issueKey: 'VCH-SC-03',
          ref: 'PBC-SC-03',
          area: 'Purchases',
          kind: 'sample',
          title: 'Clean purchase sample — Layout C ISO dates',
          sampleLines: specs.map(toLine),
          status: 'submitted',
        },
        settings: { ...DEFAULT_SETTINGS },
        files: specs.map((s) => s.file),
        expected: { overall: 'pass', codes: [] },
        defect: null,
      },
      blobs: await Promise.all(specs.map(async (s) => ({ name: s.file, data: await deps.buildSingleInvoicePdf(s) }))),
    });
  }

  // SC-04: 4 mixed layouts A/B/C
  {
    const specs = [
      makeInv('E04-1', 'A', 'INV-2026-421', '2026-01-20', '20 Jan 2026', 'Orion Electronics PLC', 1058000),
      makeInv('E04-2', 'B', 'INV-2026-422', '2026-02-25', '25/02/2026', 'Vanguard Industrial Co', 2070000),
      makeInv('E04-3', 'C', 'INV-2026-423', '2026-04-19', '2026-04-19', 'Beacon Hardware Ltd', 1610000),
      makeInv('E04-4', 'A', 'INV-2026-424', '2026-07-14', '14 Jul 2026', 'Atlas Distribution Ltd', 3450000),
    ];
    addCase({
      caseJson: {
        id: 'SC-04',
        kind: 'sample',
        meta: {
          issueKey: 'VCH-SC-04',
          ref: 'PBC-SC-04',
          area: 'Revenue',
          kind: 'sample',
          title: 'Clean sales sample — mixed layouts A/B/C',
          sampleLines: specs.map(toLine),
          status: 'submitted',
        },
        settings: { ...DEFAULT_SETTINGS },
        files: specs.map((s) => s.file),
        expected: { overall: 'pass', codes: [] },
        defect: null,
      },
      blobs: await Promise.all(specs.map(async (s) => ({ name: s.file, data: await deps.buildSingleInvoicePdf(s) }))),
    });
  }

  // SC-05: Merged 5-invoice PDF (invoice 3 spans 2 pages)
  {
    const specs = [
      makeInv('E05-1', 'A', 'INV-2026-431', '2026-08-15', '15 Aug 2026', 'Pacific Rim Traders', 5420000),
      makeInv('E05-2', 'B', 'INV-2026-432', '2026-08-28', '28/08/2026', 'Silverline Exports Ltd', 1265000),
      makeInv('E05-3', 'C', 'INV-2026-433', '2026-09-14', '2026-09-14', 'Redwood Supply Co', 1932000),
      makeInv('E05-4', 'A', 'INV-2026-434', '2026-10-15', '15 Oct 2026', 'Crown Cold Storage', 874000),
      makeInv('E05-5', 'B', 'INV-2026-435', '2026-10-22', '22/10/2026', 'Keystone Beverages Ltd', 2875000),
    ];
    addCase({
      caseJson: {
        id: 'SC-05',
        kind: 'sample',
        meta: {
          issueKey: 'VCH-SC-05',
          ref: 'PBC-SC-05',
          area: 'Revenue',
          kind: 'sample',
          title: 'Clean merged 5-invoice PDF with multi-page invoice',
          sampleLines: specs.map(toLine),
          status: 'submitted',
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ['merged-batch.pdf'],
        expected: { overall: 'pass', codes: [] },
        defect: null,
      },
      blobs: [{ name: 'merged-batch.pdf', data: await deps.buildMergedFiveInvoicesPdf(specs) }],
    });
  }

  // SC-06: Credit note (negative amount in parentheses) + 2 sales invoices
  {
    const specs = [
      makeInv('E06-1', 'A', 'INV-2026-441', '2026-11-14', '14 Nov 2026', 'Northbridge Logistics Ltd', 1500000),
      makeInv('E06-2', 'A', 'CN-2026-442', '2026-11-25', '25 Nov 2026', 'Northbridge Logistics Ltd', -125000, 'credit'),
      makeInv('E06-3', 'B', 'INV-2026-443', '2026-12-02', '02 Dec 2026', 'Harbour Freight Co', 840000),
    ];
    addCase({
      caseJson: {
        id: 'SC-06',
        kind: 'sample',
        meta: {
          issueKey: 'VCH-SC-06',
          ref: 'PBC-SC-06',
          area: 'Revenue',
          kind: 'sample',
          title: 'Clean sample with credit note',
          sampleLines: specs.map(toLine),
          status: 'submitted',
        },
        settings: { ...DEFAULT_SETTINGS },
        files: specs.map((s) => s.file),
        expected: { overall: 'pass', codes: [] },
        defect: null,
      },
      blobs: await Promise.all(specs.map(async (s) => ({ name: s.file, data: await deps.buildSingleInvoicePdf(s) }))),
    });
  }

  // SC-07: Within amount tolerance (off by 50 minor units <= 100)
  {
    const inv1 = makeInv('E07-1', 'A', 'INV-2026-451', '2026-05-16', '16 May 2026', 'Global Utilities Group', 2185050);
    const inv2 = makeInv('E07-2', 'C', 'INV-2026-452', '2026-06-19', '2026-06-19', 'Rapid Maintenance Ltd', 483000);
    const lines: SampleLineSpec[] = [
      { ...toLine(inv1), amountMinor: 2185000 },
      toLine(inv2),
    ];
    addCase({
      caseJson: {
        id: 'SC-07',
        kind: 'sample',
        meta: {
          issueKey: 'VCH-SC-07',
          ref: 'PBC-SC-07',
          area: 'Revenue',
          kind: 'sample',
          title: 'Clean sample within rounding tolerance',
          sampleLines: lines,
          status: 'submitted',
        },
        settings: { ...DEFAULT_SETTINGS, amountToleranceMinor: 100 },
        files: [inv1.file, inv2.file],
        expected: { overall: 'pass', codes: [] },
        defect: null,
      },
      blobs: [
        { name: inv1.file, data: await deps.buildSingleInvoicePdf(inv1) },
        { name: inv2.file, data: await deps.buildSingleInvoicePdf(inv2) },
      ],
    });
  }

  // SC-08: MDY dateOrder settings
  {
    const specs = [
      makeInv('E08-1', 'B', 'INV-2026-461', '2026-03-15', '03/15/2026', 'Pacific Rim Traders', 1200000),
      makeInv('E08-2', 'B', 'INV-2026-462', '2026-04-22', '04/22/2026', 'Redwood Supply Co', 1650000),
    ];
    addCase({
      caseJson: {
        id: 'SC-08',
        kind: 'sample',
        meta: {
          issueKey: 'VCH-SC-08',
          ref: 'PBC-SC-08',
          area: 'Revenue',
          kind: 'sample',
          title: 'Clean sample with MDY date format',
          sampleLines: specs.map(toLine),
          status: 'submitted',
        },
        settings: { ...DEFAULT_SETTINGS, dateOrder: 'MDY' },
        files: specs.map((s) => s.file),
        expected: { overall: 'pass', codes: [] },
        defect: null,
      },
      blobs: await Promise.all(specs.map(async (s) => ({ name: s.file, data: await deps.buildSingleInvoicePdf(s) }))),
    });
  }

  // SC-09: Stray file (clean, warning only — delivery note alongside 2 valid invoices)
  {
    const specs = [
      makeInv('E09-1', 'A', 'INV-2026-471', '2026-08-14', '14 Aug 2026', 'Crown Cold Storage', 950000),
      makeInv('E09-2', 'C', 'INV-2026-472', '2026-08-24', '2026-08-24', 'Keystone Beverages Ltd', 1320000),
    ];
    addCase({
      caseJson: {
        id: 'SC-09',
        kind: 'sample',
        meta: {
          issueKey: 'VCH-SC-09',
          ref: 'PBC-SC-09',
          area: 'Revenue',
          kind: 'sample',
          title: 'Clean sample with stray delivery note (warning only)',
          sampleLines: specs.map(toLine),
          status: 'submitted',
        },
        settings: { ...DEFAULT_SETTINGS },
        files: [specs[0].file, specs[1].file, 'delivery-note.pdf'],
        expected: { overall: 'pass', codes: [] },
        defect: null,
      },
      blobs: [
        { name: specs[0].file, data: await deps.buildSingleInvoicePdf(specs[0]) },
        { name: specs[1].file, data: await deps.buildSingleInvoicePdf(specs[1]) },
        { name: 'delivery-note.pdf', data: deliveryNoteBytes },
      ],
    });
  }

  // SC-10: Duplicate file bytes uploaded twice (deduplicated, warning only -> pass)
  {
    const specs = [
      makeInv('E10-1', 'A', 'INV-2026-481', '2026-09-16', '16 Sep 2026', 'Atlas Distribution Ltd', 1800000),
      makeInv('E10-2', 'B', 'INV-2026-482', '2026-09-28', '28/09/2026', 'Beacon Hardware Ltd', 1100000),
    ];
    const inv1Bytes = await deps.buildSingleInvoicePdf(specs[0]);
    const inv2Bytes = await deps.buildSingleInvoicePdf(specs[1]);
    addCase({
      caseJson: {
        id: 'SC-10',
        kind: 'sample',
        meta: {
          issueKey: 'VCH-SC-10',
          ref: 'PBC-SC-10',
          area: 'Revenue',
          kind: 'sample',
          title: 'Clean sample with duplicate upload (warning only)',
          sampleLines: specs.map(toLine),
          status: 'submitted',
        },
        settings: { ...DEFAULT_SETTINGS },
        files: [specs[0].file, 'E10-1-copy.pdf', specs[1].file],
        expected: { overall: 'pass', codes: [] },
        defect: null,
      },
      blobs: [
        { name: specs[0].file, data: inv1Bytes },
        { name: 'E10-1-copy.pdf', data: inv1Bytes },
        { name: specs[1].file, data: inv2Bytes },
      ],
    });
  }

  // SC-11: Scan abstention — 2 readable invoices + 1 scanned PDF for the 3rd line
  {
    const specs = [
      makeInv('E11-1', 'A', 'INV-2026-491', '2026-10-14', '14 Oct 2026', 'Northbridge Logistics Ltd', 1400000),
      makeInv('E11-2', 'B', 'INV-2026-492', '2026-10-20', '20/10/2026', 'Harbour Freight Co', 980000),
      makeInv('E11-3', 'C', 'INV-2026-493', '2026-10-28', '2026-10-28', 'Meridian Retail Group', 2100000),
    ];
    addCase({
      caseJson: {
        id: 'SC-11',
        kind: 'sample',
        meta: {
          issueKey: 'VCH-SC-11',
          ref: 'PBC-SC-11',
          area: 'Revenue',
          kind: 'sample',
          title: 'Sample with scanned PDF for 3rd line (abstention)',
          sampleLines: specs.map(toLine),
          status: 'submitted',
        },
        settings: { ...DEFAULT_SETTINGS },
        files: [specs[0].file, specs[1].file, 'E11-3-scan.pdf'],
        expected: { overall: 'review', codes: ['NOT_FOUND_YET', 'SCANNED_PDF'] },
        defect: null,
      },
      blobs: [
        { name: specs[0].file, data: await deps.buildSingleInvoicePdf(specs[0]) },
        { name: specs[1].file, data: await deps.buildSingleInvoicePdf(specs[1]) },
        { name: 'E11-3-scan.pdf', data: scanBytes },
      ],
    });
  }

  // SC-12: Scan abstention — single scanned PDF for 1-line sample
  {
    const spec = makeInv('E12-1', 'A', 'BILL-2026-499', '2026-11-19', '19 Nov 2026', 'Delta Raw Materials Ltd', 650000, 'purchase');
    addCase({
      caseJson: {
        id: 'SC-12',
        kind: 'sample',
        meta: {
          issueKey: 'VCH-SC-12',
          ref: 'PBC-SC-12',
          area: 'Purchases',
          kind: 'sample',
          title: 'Single-line sample with scanned PDF (abstention)',
          sampleLines: [toLine(spec)],
          status: 'submitted',
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ['bill-scan.pdf'],
        expected: { overall: 'review', codes: ['NOT_FOUND_YET', 'SCANNED_PDF'] },
        defect: null,
      },
      blobs: [{ name: 'bill-scan.pdf', data: scanBytes }],
    });
  }

  // --- A2. 9 Clean Schedule Cases (KC-01 .. KC-09) ---

  // KC-01: AR Ageing XLSX + PDF report, matches TB 1,284,350.00
  {
    const rows = [
      { label: 'Northbridge Logistics Ltd', minor: 32000000 },
      { label: 'Meridian Retail Group', minor: 24735000 },
      { label: 'Bluewater Foods Ltd', minor: 28000000 },
      { label: 'Atlas Distribution Ltd', minor: 23700000 },
      { label: 'Keystone Beverages Ltd', minor: 20000000 },
    ];
    addCase({
      caseJson: {
        id: 'KC-01',
        kind: 'schedule',
        meta: {
          issueKey: 'VCH-KC-01',
          ref: 'PBC-KC-01',
          area: 'Receivables',
          kind: 'schedule',
          title: 'Clean AR ageing XLSX + PDF report matching TB',
          sampleLines: [],
          status: 'submitted',
          schedule: { asAt: '2026-12-31', tbAmountMinor: 128435000 },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ['ar-ageing.xlsx', 'ar-ageing-report.pdf'],
        expected: { overall: 'pass', codes: [] },
        defect: null,
      },
      blobs: [
        {
          name: 'ar-ageing.xlsx',
          data: buildScheduleXlsx({
            title: 'Trade Receivables Ageing Schedule',
            asAtDisplay: '31 Dec 2026',
            headers: ['Customer', '0-30 Days', '31-60 Days', 'Balance'],
            rows: rows.map((r) => [r.label, r.minor / 100, 0, r.minor / 100]),
            grandTotalMinor: 128435000,
          }),
        },
        {
          name: 'ar-ageing-report.pdf',
          data: await buildSystemReportPdf({
            reportName: 'Trade Receivables Ageing Report',
            entityName: 'Acme Trading Ltd',
            asAtDisplay: '31 Dec 2026',
            runDateDisplay: '04 Jan 2027',
            rows: rows.map((r) => ({ label: r.label, amountMinor: r.minor })),
            totalMinor: 128435000,
          }),
        },
      ],
    });
  }

  // KC-02: AP Ageing XLSX + CSV system report, matches TB 842,100.00
  {
    const rows = [
      { label: 'Delta Raw Materials Ltd', minor: 24210000 },
      { label: 'Metro Freight Services', minor: 18500000 },
      { label: 'Apex Packaging Corp', minor: 21500000 },
      { label: 'Global Utilities Group', minor: 20000000 },
    ];
    addCase({
      caseJson: {
        id: 'KC-02',
        kind: 'schedule',
        meta: {
          issueKey: 'VCH-KC-02',
          ref: 'PBC-KC-02',
          area: 'Payables',
          kind: 'schedule',
          title: 'Clean AP ageing XLSX + CSV report matching TB',
          sampleLines: [],
          status: 'submitted',
          schedule: { asAt: '2026-12-31', tbAmountMinor: 84210000 },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ['ap-ageing.xlsx', 'ap-ageing-report.csv'],
        expected: { overall: 'pass', codes: [] },
        defect: null,
      },
      blobs: [
        {
          name: 'ap-ageing.xlsx',
          data: buildScheduleXlsx({
            title: 'Trade Payables Ageing Schedule',
            asAtDisplay: '2026-12-31',
            headers: ['Vendor', 'Currency', 'Closing Balance'],
            rows: rows.map((r) => [r.label, 'USD', r.minor / 100]),
            grandTotalMinor: 84210000,
          }),
        },
        {
          name: 'ap-ageing-report.csv',
          data: buildSystemReportCsv({
            reportName: 'Trade Payables Ageing Report',
            asAtDisplay: '2026-12-31',
            runDateDisplay: '2027-01-05',
            headers: ['Vendor', 'Balance'],
            rows: rows.map((r) => [r.label, formatMoney(r.minor)]),
            totalMinor: 84210000,
          }),
        },
      ],
    });
  }

  // KC-03: Inventory valuation XLSX with subtotal rows + Grand Total + PDF report
  {
    addCase({
      caseJson: {
        id: 'KC-03',
        kind: 'schedule',
        meta: {
          issueKey: 'VCH-KC-03',
          ref: 'PBC-KC-03',
          area: 'Inventory',
          kind: 'schedule',
          title: 'Clean inventory schedule with subtotals + PDF report',
          sampleLines: [],
          status: 'submitted',
          schedule: { asAt: '2026-12-31', tbAmountMinor: 56000000 },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ['inventory-valuation.xlsx', 'inventory-report.pdf'],
        expected: { overall: 'pass', codes: [] },
        defect: null,
      },
      blobs: [
        {
          name: 'inventory-valuation.xlsx',
          data: buildScheduleXlsx({
            title: 'Inventory Valuation Schedule',
            asAtDisplay: '31 Dec 2026',
            headers: ['SKU', 'Category', 'Amount'],
            rows: [
              ['RAW-01', 'Kraft Pulp Stock', 150000],
              ['RAW-02', 'Polymer Resin', 110000],
              ['', 'Subtotal - Raw Materials', 260000],
              ['FIN-01', 'Export Pallets', 180000],
              ['FIN-02', 'Thermal Liners', 120000],
              ['', 'Subtotal - Finished Goods', 300000],
            ],
            grandTotalLabel: 'Grand Total',
            grandTotalMinor: 56000000,
          }),
        },
        {
          name: 'inventory-report.pdf',
          data: await buildSystemReportPdf({
            reportName: 'Inventory Valuation Summary Report',
            entityName: 'Acme Trading Ltd',
            asAtDisplay: '31 Dec 2026',
            runDateLabel: 'Printed On',
            runDateDisplay: '03 Jan 2027',
            rows: [
              { label: 'RAW-01 Kraft Pulp Stock', amountMinor: 15000000 },
              { label: 'RAW-02 Polymer Resin', amountMinor: 11000000 },
              { label: 'FIN-01 Export Pallets', amountMinor: 18000000 },
              { label: 'FIN-02 Thermal Liners', amountMinor: 12000000 },
            ],
            totalMinor: 56000000,
          }),
        },
      ],
    });
  }

  // KC-04: Fixed assets register XLSX (Excel serial date + string currency amounts) + PDF report, no TB
  {
    // Excel serial for 2026-12-31 is 46387 (25569 + days from 1970-01-01 to 2026-12-31 = 25569 + 20818 = 46387)
    const rows = [
      { label: 'Warehouse Racking System', minor: 18500000 },
      { label: 'Extrusion Machinery Line B', minor: 22000000 },
      { label: 'Electric Forklift Fleet', minor: 9500000 },
    ];
    addCase({
      caseJson: {
        id: 'KC-04',
        kind: 'schedule',
        meta: {
          issueKey: 'VCH-KC-04',
          ref: 'PBC-KC-04',
          area: 'Fixed Assets',
          kind: 'schedule',
          title: 'Clean fixed assets XLSX (serial date, string amounts, no TB)',
          sampleLines: [],
          status: 'submitted',
          schedule: { asAt: '2026-12-31' },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ['fa-register.xlsx', 'fa-summary-report.pdf'],
        expected: { overall: 'pass', codes: [] },
        defect: null,
      },
      blobs: [
        {
          name: 'fa-register.xlsx',
          data: buildScheduleXlsx({
            title: 'Fixed Assets Register',
            asAtSerial: 46387,
            headers: ['Asset Class', 'Net Balance'],
            rows: rows.map((r) => [r.label, `$${formatMoney(r.minor)}`]),
            grandTotalMinor: 50000000,
          }),
        },
        {
          name: 'fa-summary-report.pdf',
          data: await buildSystemReportPdf({
            reportName: 'Fixed Assets Summary Report',
            entityName: 'Acme Trading Ltd',
            asAtDisplay: '31 Dec 2026',
            runDateLabel: 'Generated On',
            runDateDisplay: '06 Jan 2027',
            rows: rows.map((r) => ({ label: r.label, amountMinor: r.minor })),
            totalMinor: 50000000,
          }),
        },
      ],
    });
  }

  // KC-05: Prepayments CSV schedule + PDF report, within tolerance (off by 40 minor units)
  {
    const rows = [
      { label: 'Annual Property Insurance', minor: 4200040 },
      { label: 'ERP Software Licence', minor: 3300000 },
      { label: 'Warehouse Lease Deposit', minor: 2500000 },
    ];
    addCase({
      caseJson: {
        id: 'KC-05',
        kind: 'schedule',
        meta: {
          issueKey: 'VCH-KC-05',
          ref: 'PBC-KC-05',
          area: 'Prepayments',
          kind: 'schedule',
          title: 'Clean prepayments CSV schedule within TB tolerance',
          sampleLines: [],
          status: 'submitted',
          schedule: { asAt: '2026-12-31', tbAmountMinor: 10000000 },
        },
        settings: { ...DEFAULT_SETTINGS, amountToleranceMinor: 100 },
        files: ['prepayments.csv', 'prepayments-report.pdf'],
        expected: { overall: 'pass', codes: [] },
        defect: null,
      },
      blobs: [
        {
          name: 'prepayments.csv',
          data: buildScheduleCsv({
            title: 'Prepayments Schedule',
            asAtDisplay: '31 Dec 2026',
            headers: ['Description', 'Amount'],
            rows: rows.map((r) => [r.label, formatMoney(r.minor)]),
            grandTotalMinor: 10000040,
          }),
        },
        {
          name: 'prepayments-report.pdf',
          data: await buildSystemReportPdf({
            reportName: 'Prepayments Sub-Ledger Report',
            entityName: 'Acme Trading Ltd',
            asAtDisplay: '31 Dec 2026',
            runDateDisplay: '05 Jan 2027',
            rows: rows.map((r) => ({ label: r.label, amountMinor: r.minor })),
            totalMinor: 10000000,
          }),
        },
      ],
    });
  }

  // KC-06: Mid-year accruals XLSX + CSV report, asAt 2026-06-30
  {
    const rows = [
      { label: 'Audit Fee Accrual', minor: 4500000 },
      { label: 'Utility Charges June 2026', minor: 1850000 },
      { label: 'Freight Accrual', minor: 1250000 },
    ];
    addCase({
      caseJson: {
        id: 'KC-06',
        kind: 'schedule',
        meta: {
          issueKey: 'VCH-KC-06',
          ref: 'PBC-KC-06',
          area: 'Accruals',
          kind: 'schedule',
          title: 'Clean mid-year accruals XLSX + CSV report',
          sampleLines: [],
          status: 'submitted',
          schedule: { asAt: '2026-06-30', tbAmountMinor: 7600000 },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ['accruals-h1.xlsx', 'accruals-h1-report.csv'],
        expected: { overall: 'pass', codes: [] },
        defect: null,
      },
      blobs: [
        {
          name: 'accruals-h1.xlsx',
          data: buildScheduleXlsx({
            title: 'Accruals Schedule',
            asAtDisplay: '30 Jun 2026',
            headers: ['Accrual Item', 'Total'],
            rows: rows.map((r) => [r.label, r.minor / 100]),
            grandTotalMinor: 7600000,
          }),
        },
        {
          name: 'accruals-h1-report.csv',
          data: buildSystemReportCsv({
            reportName: 'Accruals Trial Balance Report',
            asAtDisplay: '30 Jun 2026',
            runDateDisplay: '08 Jul 2026',
            headers: ['Accrual Item', 'Total'],
            rows: rows.map((r) => [r.label, formatMoney(r.minor)]),
            totalMinor: 7600000,
          }),
        },
      ],
    });
  }

  // KC-07: Clean schedule + PDF report + stray delivery note PDF (ignored as other)
  {
    const rows = [
      { label: 'Northbridge Logistics Ltd', minor: 40000000 },
      { label: 'Harbour Freight Co', minor: 35000000 },
    ];
    addCase({
      caseJson: {
        id: 'KC-07',
        kind: 'schedule',
        meta: {
          issueKey: 'VCH-KC-07',
          ref: 'PBC-KC-07',
          area: 'Receivables',
          kind: 'schedule',
          title: 'Clean schedule + report with stray non-report PDF',
          sampleLines: [],
          status: 'submitted',
          schedule: { asAt: '2026-12-31', tbAmountMinor: 75000000 },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ['ar-summary.xlsx', 'ar-summary-report.pdf', 'delivery-note.pdf'],
        expected: { overall: 'pass', codes: [] },
        defect: null,
      },
      blobs: [
        {
          name: 'ar-summary.xlsx',
          data: buildScheduleXlsx({
            title: 'Receivables Summary',
            asAtDisplay: '31 Dec 2026',
            headers: ['Customer', 'Balance'],
            rows: rows.map((r) => [r.label, r.minor / 100]),
            grandTotalMinor: 75000000,
          }),
        },
        {
          name: 'ar-summary-report.pdf',
          data: await buildSystemReportPdf({
            reportName: 'Receivables Summary Report',
            entityName: 'Acme Trading Ltd',
            asAtDisplay: '31 Dec 2026',
            runDateDisplay: '04 Jan 2027',
            rows: rows.map((r) => ({ label: r.label, amountMinor: r.minor })),
            totalMinor: 75000000,
          }),
        },
        { name: 'delivery-note.pdf', data: deliveryNoteBytes },
      ],
    });
  }

  // KC-08: Scan abstention — valid XLSX schedule + scanned PDF report -> review NOT_FOUND_YET
  {
    addCase({
      caseJson: {
        id: 'KC-08',
        kind: 'schedule',
        meta: {
          issueKey: 'VCH-KC-08',
          ref: 'PBC-KC-08',
          area: 'Receivables',
          kind: 'schedule',
          title: 'Schedule with scanned PDF report (abstention)',
          sampleLines: [],
          status: 'submitted',
          schedule: { asAt: '2026-12-31', tbAmountMinor: 50000000 },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ['ar-ageing.xlsx', 'ar-report-scan.pdf'],
        expected: { overall: 'review', codes: ['NOT_FOUND_YET'] },
        defect: null,
      },
      blobs: [
        {
          name: 'ar-ageing.xlsx',
          data: buildScheduleXlsx({
            title: 'AR Ageing Schedule',
            asAtDisplay: '31 Dec 2026',
            headers: ['Customer', 'Balance'],
            rows: [
              ['Northbridge Logistics Ltd', 300000],
              ['Meridian Retail Group', 200000],
            ],
            grandTotalMinor: 50000000,
          }),
        },
        { name: 'ar-report-scan.pdf', data: scanBytes },
      ],
    });
  }

  // KC-09: Scan abstention — scanned PDF only -> review NOT_FOUND_YET
  {
    addCase({
      caseJson: {
        id: 'KC-09',
        kind: 'schedule',
        meta: {
          issueKey: 'VCH-KC-09',
          ref: 'PBC-KC-09',
          area: 'Inventory',
          kind: 'schedule',
          title: 'Schedule request with only scanned PDF (abstention)',
          sampleLines: [],
          status: 'submitted',
          schedule: { asAt: '2026-12-31', tbAmountMinor: 30000000 },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ['inventory-scan.pdf'],
        expected: { overall: 'review', codes: ['NOT_FOUND_YET'] },
        defect: null,
      },
      blobs: [{ name: 'inventory-scan.pdf', data: scanBytes }],
    });
  }

  // --- A3. 9 Clean Document Cases (DC-01 .. DC-09) ---

  // DC-01: Single-month December 2026 bank statement PDF (1 page), account 4471
  {
    addCase({
      caseJson: {
        id: 'DC-01',
        kind: 'document',
        meta: {
          issueKey: 'VCH-DC-01',
          ref: 'PBC-DC-01',
          area: 'Cash',
          kind: 'document',
          title: 'Clean December 2026 bank statement (1 page)',
          sampleLines: [],
          status: 'submitted',
          document: { accountRef: '4471', periodStart: '2026-12-01', periodEnd: '2026-12-31', monthly: false },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ['bank-2026-12.pdf'],
        expected: { overall: 'pass', codes: [] },
        defect: null,
      },
      blobs: [
        {
          name: 'bank-2026-12.pdf',
          data: await buildBankStatementPdf({
            bankName: 'First Commercial Bank PLC',
            entityName: 'Acme Trading Ltd',
            accountDisplay: '0045-8821-4471',
            periodDisplay: '01 Dec 2026 to 31 Dec 2026',
            openingBalanceMinor: 42500000,
            closingBalanceMinor: 49850000,
            pages: [{ pageNumber: 1, totalPages: 1, transactions: makeMonthTx('Dec', 42500000, 7350000) }],
          }),
        },
      ],
    });
  }

  // DC-02: Multi-page (3 pages) bank statement PDF, account 8820
  {
    addCase({
      caseJson: {
        id: 'DC-02',
        kind: 'document',
        meta: {
          issueKey: 'VCH-DC-02',
          ref: 'PBC-DC-02',
          area: 'Cash',
          kind: 'document',
          title: 'Clean 3-page bank statement',
          sampleLines: [],
          status: 'submitted',
          document: { accountRef: '8820', periodStart: '2026-12-01', periodEnd: '2026-12-31', monthly: false },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ['bank-8820-dec.pdf'],
        expected: { overall: 'pass', codes: [] },
        defect: null,
      },
      blobs: [
        {
          name: 'bank-8820-dec.pdf',
          data: await buildBankStatementPdf({
            bankName: 'Harbour Commercial Bank',
            entityName: 'Acme Trading Ltd',
            accountDisplay: '01-998820',
            periodDisplay: '01 Dec 2026 to 31 Dec 2026',
            openingBalanceMinor: 15000000,
            closingBalanceMinor: 21000000,
            pages: [
              { pageNumber: 1, totalPages: 3, transactions: makeMonthTx('Dec', 15000000, 2000000) },
              { pageNumber: 2, totalPages: 3, transactions: makeMonthTx('Dec', 17000000, 2000000) },
              { pageNumber: 3, totalPages: 3, transactions: makeMonthTx('Dec', 19000000, 2000000) },
            ],
          }),
        },
      ],
    });
  }

  // DC-03: Monthly Q4 bank statements (Oct, Nov, Dec)
  {
    addCase({
      caseJson: {
        id: 'DC-03',
        kind: 'document',
        meta: {
          issueKey: 'VCH-DC-03',
          ref: 'PBC-DC-03',
          area: 'Cash',
          kind: 'document',
          title: 'Clean Q4 monthly bank statements (3 PDFs)',
          sampleLines: [],
          status: 'submitted',
          document: { accountRef: '4471', periodStart: '2026-10-01', periodEnd: '2026-12-31', monthly: true },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ['stmt-2026-10.pdf', 'stmt-2026-11.pdf', 'stmt-2026-12.pdf'],
        expected: { overall: 'pass', codes: [] },
        defect: null,
      },
      blobs: [
        {
          name: 'stmt-2026-10.pdf',
          data: await buildBankStatementPdf({
            bankName: 'First Commercial Bank PLC',
            entityName: 'Acme Trading Ltd',
            accountDisplay: '0045-8821-4471',
            periodDisplay: '01 Oct 2026 to 31 Oct 2026',
            openingBalanceMinor: 30000000,
            closingBalanceMinor: 35000000,
            pages: [{ pageNumber: 1, totalPages: 1, transactions: makeMonthTx('Oct', 30000000, 5000000) }],
          }),
        },
        {
          name: 'stmt-2026-11.pdf',
          data: await buildBankStatementPdf({
            bankName: 'First Commercial Bank PLC',
            entityName: 'Acme Trading Ltd',
            accountDisplay: '0045-8821-4471',
            periodDisplay: '01 Nov 2026 to 30 Nov 2026',
            openingBalanceMinor: 35000000,
            closingBalanceMinor: 42500000,
            pages: [{ pageNumber: 1, totalPages: 1, transactions: makeMonthTx('Nov', 35000000, 7500000) }],
          }),
        },
        {
          name: 'stmt-2026-12.pdf',
          data: await buildBankStatementPdf({
            bankName: 'First Commercial Bank PLC',
            entityName: 'Acme Trading Ltd',
            accountDisplay: '0045-8821-4471',
            periodDisplay: '01 Dec 2026 to 31 Dec 2026',
            openingBalanceMinor: 42500000,
            closingBalanceMinor: 49850000,
            pages: [{ pageNumber: 1, totalPages: 1, transactions: makeMonthTx('Dec', 42500000, 7350000) }],
          }),
        },
      ],
    });
  }

  // DC-04: 2-month monthly bank statements (Nov, Dec)
  {
    addCase({
      caseJson: {
        id: 'DC-04',
        kind: 'document',
        meta: {
          issueKey: 'VCH-DC-04',
          ref: 'PBC-DC-04',
          area: 'Cash',
          kind: 'document',
          title: 'Clean Nov-Dec monthly statements',
          sampleLines: [],
          status: 'submitted',
          document: { accountRef: '3390', periodStart: '2026-11-01', periodEnd: '2026-12-31', monthly: true },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ['nov-3390.pdf', 'dec-3390.pdf'],
        expected: { overall: 'pass', codes: [] },
        defect: null,
      },
      blobs: [
        {
          name: 'nov-3390.pdf',
          data: await buildBankStatementPdf({
            bankName: 'Crestline Corporate Banking',
            entityName: 'Acme Trading Ltd',
            accountDisplay: '20-44-11-903390',
            periodDisplay: '01 Nov 2026 to 30 Nov 2026',
            openingBalanceMinor: 10000000,
            closingBalanceMinor: 12000000,
            pages: [{ pageNumber: 1, totalPages: 1, transactions: makeMonthTx('Nov', 10000000, 2000000) }],
          }),
        },
        {
          name: 'dec-3390.pdf',
          data: await buildBankStatementPdf({
            bankName: 'Crestline Corporate Banking',
            entityName: 'Acme Trading Ltd',
            accountDisplay: '20-44-11-903390',
            periodDisplay: '01 Dec 2026 to 31 Dec 2026',
            openingBalanceMinor: 12000000,
            closingBalanceMinor: 14500000,
            pages: [{ pageNumber: 1, totalPages: 1, transactions: makeMonthTx('Dec', 12000000, 2500000) }],
          }),
        },
      ],
    });
  }

  // DC-05: Entity name normalization ("ACME TRADING LIMITED" vs "Acme Trading Ltd")
  {
    addCase({
      caseJson: {
        id: 'DC-05',
        kind: 'document',
        meta: {
          issueKey: 'VCH-DC-05',
          ref: 'PBC-DC-05',
          area: 'Cash',
          kind: 'document',
          title: 'Clean statement with corporate suffix normalization',
          sampleLines: [],
          status: 'submitted',
          document: { accountRef: '4471', periodStart: '2026-12-01', periodEnd: '2026-12-31', monthly: false },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ['bank-limited.pdf'],
        expected: { overall: 'pass', codes: [] },
        defect: null,
      },
      blobs: [
        {
          name: 'bank-limited.pdf',
          data: await buildBankStatementPdf({
            bankName: 'Northbridge Commercial Bank',
            entityLabel: 'Account Name',
            entityName: 'ACME TRADING LIMITED',
            accountLabel: 'Account No.',
            accountDisplay: '40-12-77-004471',
            periodDisplay: '01/12/2026 to 31/12/2026',
            openingBalanceMinor: 25000000,
            closingBalanceMinor: 27500000,
            pages: [{ pageNumber: 1, totalPages: 1, transactions: makeMonthTx('Dec', 25000000, 2500000) }],
          }),
        },
      ],
    });
  }

  // DC-06: Masked account + MDY date format
  {
    addCase({
      caseJson: {
        id: 'DC-06',
        kind: 'document',
        meta: {
          issueKey: 'VCH-DC-06',
          ref: 'PBC-DC-06',
          area: 'Cash',
          kind: 'document',
          title: 'Clean statement with masked account & MDY dates',
          sampleLines: [],
          status: 'submitted',
          document: { accountRef: '4471', periodStart: '2026-12-01', periodEnd: '2026-12-31', monthly: false },
        },
        settings: { ...DEFAULT_SETTINGS, dateOrder: 'MDY' },
        files: ['bank-mdy-masked.pdf'],
        expected: { overall: 'pass', codes: [] },
        defect: null,
      },
      blobs: [
        {
          name: 'bank-mdy-masked.pdf',
          data: await buildBankStatementPdf({
            bankName: 'Riverstone Business Bank',
            entityName: 'Acme Trading Ltd',
            accountDisplay: 'XXXX-XXXX-4471',
            periodDisplay: '12/01/2026 to 12/31/2026',
            openingBalanceMinor: 18000000,
            closingBalanceMinor: 19500000,
            pages: [{ pageNumber: 1, totalPages: 1, transactions: makeMonthTx('Dec', 18000000, 1500000) }],
          }),
        },
      ],
    });
  }

  // DC-07: Custom entity override in meta.document.entityName
  {
    addCase({
      caseJson: {
        id: 'DC-07',
        kind: 'document',
        meta: {
          issueKey: 'VCH-DC-07',
          ref: 'PBC-DC-07',
          area: 'Cash',
          kind: 'document',
          title: 'Clean statement with subsidiary entity override',
          sampleLines: [],
          status: 'submitted',
          document: {
            entityName: 'Acme Holdings PLC',
            accountRef: '5519',
            periodStart: '2026-12-01',
            periodEnd: '2026-12-31',
            monthly: false,
          },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ['bank-holdings.pdf'],
        expected: { overall: 'pass', codes: [] },
        defect: null,
      },
      blobs: [
        {
          name: 'bank-holdings.pdf',
          data: await buildBankStatementPdf({
            bankName: 'Westport Commercial Bank',
            entityLabel: 'Customer Name',
            entityName: 'Acme Holdings PLC',
            accountDisplay: '30-91-00-115519',
            periodDisplay: '2026-12-01 to 2026-12-31',
            openingBalanceMinor: 60000000,
            closingBalanceMinor: 64000000,
            pages: [{ pageNumber: 1, totalPages: 1, transactions: makeMonthTx('Dec', 60000000, 4000000) }],
          }),
        },
      ],
    });
  }

  // DC-08: Scan abstention — single scanned bank statement -> review NOT_FOUND_YET
  {
    addCase({
      caseJson: {
        id: 'DC-08',
        kind: 'document',
        meta: {
          issueKey: 'VCH-DC-08',
          ref: 'PBC-DC-08',
          area: 'Cash',
          kind: 'document',
          title: 'Scanned bank statement (abstention)',
          sampleLines: [],
          status: 'submitted',
          document: { accountRef: '4471', periodStart: '2026-12-01', periodEnd: '2026-12-31', monthly: false },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ['bank-scan.pdf'],
        expected: { overall: 'review', codes: ['NOT_FOUND_YET'] },
        defect: null,
      },
      blobs: [{ name: 'bank-scan.pdf', data: scanBytes }],
    });
  }

  // DC-09: Scan abstention — Q4 monthly where Dec is scanned -> review MONTHS_MISSING
  {
    addCase({
      caseJson: {
        id: 'DC-09',
        kind: 'document',
        meta: {
          issueKey: 'VCH-DC-09',
          ref: 'PBC-DC-09',
          area: 'Cash',
          kind: 'document',
          title: 'Q4 monthly with scanned Dec statement (abstention)',
          sampleLines: [],
          status: 'submitted',
          document: { accountRef: '4471', periodStart: '2026-10-01', periodEnd: '2026-12-31', monthly: true },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ['stmt-oct.pdf', 'stmt-nov.pdf', 'stmt-dec-scan.pdf'],
        expected: { overall: 'review', codes: ['MONTHS_MISSING'] },
        defect: null,
      },
      blobs: [
        {
          name: 'stmt-oct.pdf',
          data: await buildBankStatementPdf({
            bankName: 'First Commercial Bank PLC',
            entityName: 'Acme Trading Ltd',
            accountDisplay: '0045-8821-4471',
            periodDisplay: '01 Oct 2026 to 31 Oct 2026',
            openingBalanceMinor: 30000000,
            closingBalanceMinor: 35000000,
            pages: [{ pageNumber: 1, totalPages: 1, transactions: makeMonthTx('Oct', 30000000, 5000000) }],
          }),
        },
        {
          name: 'stmt-nov.pdf',
          data: await buildBankStatementPdf({
            bankName: 'First Commercial Bank PLC',
            entityName: 'Acme Trading Ltd',
            accountDisplay: '0045-8821-4471',
            periodDisplay: '01 Nov 2026 to 30 Nov 2026',
            openingBalanceMinor: 35000000,
            closingBalanceMinor: 42500000,
            pages: [{ pageNumber: 1, totalPages: 1, transactions: makeMonthTx('Nov', 35000000, 7500000) }],
          }),
        },
        { name: 'stmt-dec-scan.pdf', data: scanBytes },
      ],
    });
  }

  // =========================================================================
  // PART B: 50 DEFECTIVE CASES (16 sample, 18 schedule, 16 document)
  // =========================================================================

  // --- B1. 16 Sample Defective Cases (8 linked, 8 complete) ---

  // SD-amount-01 (linked: AMOUNT_MISMATCH)
  {
    const good = makeInv('DA1-1', 'A', 'INV-2026-501', '2026-08-15', '15 Aug 2026', 'Pacific Rim Traders', 5420000);
    const bad = makeInv('DA1-1', 'A', 'INV-2026-501', '2026-08-15', '15 Aug 2026', 'Pacific Rim Traders', 4520000);
    const ok2 = makeInv('DA1-2', 'B', 'INV-2026-502', '2026-08-28', '28/08/2026', 'Silverline Exports Ltd', 1265000);
    addCase({
      caseJson: {
        id: 'SD-amount-01',
        kind: 'sample',
        meta: {
          issueKey: 'VCH-SD-A1',
          ref: 'PBC-SD-A1',
          area: 'Revenue',
          kind: 'sample',
          title: 'Sales invoice amount mismatch (transposed digits)',
          sampleLines: [toLine(good), toLine(ok2)],
          status: 'submitted',
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ['DA1-1.pdf', 'DA1-2.pdf'],
        expected: { overall: 'fail', codes: ['AMOUNT_MISMATCH'] },
        defect: 'linked',
      },
      blobs: [
        { name: 'DA1-1.pdf', data: await deps.buildSingleInvoicePdf(bad) },
        { name: 'DA1-2.pdf', data: await deps.buildSingleInvoicePdf(ok2) },
      ],
    });
  }

  // SD-amount-02 (linked: AMOUNT_MISMATCH — purchase bill)
  {
    const good = makeInv('DA2-1', 'B', 'BILL-2026-511', '2026-05-12', '12/05/2026', 'Metro Freight Services', 1380000, 'purchase');
    const bad = makeInv('DA2-1', 'B', 'BILL-2026-511', '2026-05-12', '12/05/2026', 'Metro Freight Services', 1355000, 'purchase');
    const ok2 = makeInv('DA2-2', 'A', 'BILL-2026-512', '2026-06-18', '18 Jun 2026', 'Delta Raw Materials Ltd', 575000, 'purchase');
    addCase({
      caseJson: {
        id: 'SD-amount-02',
        kind: 'sample',
        meta: {
          issueKey: 'VCH-SD-A2',
          ref: 'PBC-SD-A2',
          area: 'Purchases',
          kind: 'sample',
          title: 'Purchase bill amount off by 250.00',
          sampleLines: [toLine(good), toLine(ok2)],
          status: 'submitted',
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ['DA2-1.pdf', 'DA2-2.pdf'],
        expected: { overall: 'fail', codes: ['AMOUNT_MISMATCH'] },
        defect: 'linked',
      },
      blobs: [
        { name: 'DA2-1.pdf', data: await deps.buildSingleInvoicePdf(bad) },
        { name: 'DA2-2.pdf', data: await deps.buildSingleInvoicePdf(ok2) },
      ],
    });
  }

  // SD-amount-03 (linked: AMOUNT_MISMATCH inside merged 5-invoice PDF)
  {
    const expectedSpecs = [
      makeInv('DA3-1', 'A', 'INV-2026-521', '2026-08-15', '15 Aug 2026', 'Pacific Rim Traders', 1150000),
      makeInv('DA3-2', 'B', 'INV-2026-522', '2026-08-22', '22/08/2026', 'Silverline Exports Ltd', 920000),
      makeInv('DA3-3', 'C', 'INV-2026-523', '2026-09-14', '2026-09-14', 'Redwood Supply Co', 1932000),
      makeInv('DA3-4', 'A', 'INV-2026-524', '2026-10-15', '15 Oct 2026', 'Crown Cold Storage', 874000),
      makeInv('DA3-5', 'B', 'INV-2026-525', '2026-10-22', '22/10/2026', 'Keystone Beverages Ltd', 2875000),
    ];
    const pdfSpecs = expectedSpecs.map((s, idx) =>
      idx === 3 ? makeInv(s.id, s.layout, s.docNumber, s.dateIso, s.dateDisplay, s.counterparty, 999000) : s
    );
    addCase({
      caseJson: {
        id: 'SD-amount-03',
        kind: 'sample',
        meta: {
          issueKey: 'VCH-SD-A3',
          ref: 'PBC-SD-A3',
          area: 'Revenue',
          kind: 'sample',
          title: 'Merged 5-invoice PDF with 1 wrong total',
          sampleLines: expectedSpecs.map(toLine),
          status: 'submitted',
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ['merged-wrong-amt.pdf'],
        expected: { overall: 'fail', codes: ['AMOUNT_MISMATCH'] },
        defect: 'linked',
      },
      blobs: [{ name: 'merged-wrong-amt.pdf', data: await deps.buildMergedFiveInvoicesPdf(pdfSpecs) }],
    });
  }

  // SD-date-01 (linked: DATE_MISMATCH — wrong month)
  {
    const good = makeInv('DD1-1', 'A', 'INV-2026-531', '2026-01-15', '15 Jan 2026', 'Northbridge Logistics Ltd', 1150000);
    const bad = makeInv('DD1-1', 'A', 'INV-2026-531', '2026-02-15', '15 Feb 2026', 'Northbridge Logistics Ltd', 1150000);
    const ok2 = makeInv('DD1-2', 'B', 'INV-2026-532', '2026-03-20', '20/03/2026', 'Harbour Freight Co', 920000);
    addCase({
      caseJson: {
        id: 'SD-date-01',
        kind: 'sample',
        meta: {
          issueKey: 'VCH-SD-D1',
          ref: 'PBC-SD-D1',
          area: 'Revenue',
          kind: 'sample',
          title: 'Invoice date wrong month',
          sampleLines: [toLine(good), toLine(ok2)],
          status: 'submitted',
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ['DD1-1.pdf', 'DD1-2.pdf'],
        expected: { overall: 'fail', codes: ['DATE_MISMATCH'] },
        defect: 'linked',
      },
      blobs: [
        { name: 'DD1-1.pdf', data: await deps.buildSingleInvoicePdf(bad) },
        { name: 'DD1-2.pdf', data: await deps.buildSingleInvoicePdf(ok2) },
      ],
    });
  }

  // SD-date-02 (linked: DATE_MISMATCH — prior year cutoff error)
  {
    const good = makeInv('DD2-1', 'C', 'INV-2026-533', '2026-12-28', '2026-12-28', 'Meridian Retail Group', 1725000);
    const bad = makeInv('DD2-1', 'C', 'INV-2026-533', '2025-12-28', '2025-12-28', 'Meridian Retail Group', 1725000);
    addCase({
      caseJson: {
        id: 'SD-date-02',
        kind: 'sample',
        meta: {
          issueKey: 'VCH-SD-D2',
          ref: 'PBC-SD-D2',
          area: 'Revenue',
          kind: 'sample',
          title: 'Invoice date prior-year cutoff error',
          sampleLines: [toLine(good)],
          status: 'submitted',
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ['DD2-1.pdf'],
        expected: { overall: 'fail', codes: ['DATE_MISMATCH'] },
        defect: 'linked',
      },
      blobs: [{ name: 'DD2-1.pdf', data: await deps.buildSingleInvoicePdf(bad) }],
    });
  }

  // SD-date-03 (linked: DATE_MISMATCH — wrong day Layout B)
  {
    const good = makeInv('DD3-1', 'B', 'BILL-2026-534', '2026-04-14', '14 Apr 2026', 'Apex Packaging Corp', 977500, 'purchase');
    const bad = makeInv('DD3-1', 'B', 'BILL-2026-534', '2026-04-22', '22 Apr 2026', 'Apex Packaging Corp', 977500, 'purchase');
    addCase({
      caseJson: {
        id: 'SD-date-03',
        kind: 'sample',
        meta: {
          issueKey: 'VCH-SD-D3',
          ref: 'PBC-SD-D3',
          area: 'Purchases',
          kind: 'sample',
          title: 'Purchase bill date wrong day',
          sampleLines: [toLine(good)],
          status: 'submitted',
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ['DD3-1.pdf'],
        expected: { overall: 'fail', codes: ['DATE_MISMATCH'] },
        defect: 'linked',
      },
      blobs: [{ name: 'DD3-1.pdf', data: await deps.buildSingleInvoicePdf(bad) }],
    });
  }

  // SD-twodocs-01 (linked: TWO_DOCS_ONE_LINE — sales invoice)
  {
    const invA = makeInv('DT1-1', 'A', 'INV-2026-541', '2026-06-15', '15 Jun 2026', 'Bluewater Foods Ltd', 2530000);
    const invB = makeInv('DT1-1b', 'B', 'INV-2026-541', '2026-06-15', '15/06/2026', 'Bluewater Foods Ltd', 2400000);
    const ok2 = makeInv('DT1-2', 'C', 'INV-2026-542', '2026-07-19', '2026-07-19', 'Orion Electronics PLC', 1058000);
    addCase({
      caseJson: {
        id: 'SD-twodocs-01',
        kind: 'sample',
        meta: {
          issueKey: 'VCH-SD-T1',
          ref: 'PBC-SD-T1',
          area: 'Revenue',
          kind: 'sample',
          title: 'Two distinct PDFs matching one sales sample line',
          sampleLines: [toLine(invA), toLine(ok2)],
          status: 'submitted',
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ['DT1-1-v1.pdf', 'DT1-1-v2.pdf', 'DT1-2.pdf'],
        expected: { overall: 'fail', codes: ['TWO_DOCS_ONE_LINE'] },
        defect: 'linked',
      },
      blobs: [
        { name: 'DT1-1-v1.pdf', data: await deps.buildSingleInvoicePdf(invA) },
        { name: 'DT1-1-v2.pdf', data: await deps.buildSingleInvoicePdf(invB) },
        { name: 'DT1-2.pdf', data: await deps.buildSingleInvoicePdf(ok2) },
      ],
    });
  }

  // SD-twodocs-02 (linked: TWO_DOCS_ONE_LINE — purchase bill)
  {
    const billA = makeInv('DT2-1', 'A', 'BILL-2026-545', '2026-09-18', '18 Sep 2026', 'Global Utilities Group', 2185000, 'purchase');
    const billB = makeInv('DT2-1b', 'C', 'BILL-2026-545', '2026-09-18', '2026-09-18', 'Global Utilities Group', 2185000, 'purchase');
    addCase({
      caseJson: {
        id: 'SD-twodocs-02',
        kind: 'sample',
        meta: {
          issueKey: 'VCH-SD-T2',
          ref: 'PBC-SD-T2',
          area: 'Purchases',
          kind: 'sample',
          title: 'Two distinct PDFs matching one purchase bill line',
          sampleLines: [toLine(billA)],
          status: 'submitted',
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ['DT2-1-orig.pdf', 'DT2-1-revised.pdf'],
        expected: { overall: 'fail', codes: ['TWO_DOCS_ONE_LINE'] },
        defect: 'linked',
      },
      blobs: [
        { name: 'DT2-1-orig.pdf', data: await deps.buildSingleInvoicePdf(billA) },
        { name: 'DT2-1-revised.pdf', data: await deps.buildSingleInvoicePdf(billB) },
      ],
    });
  }

  // SD-missing-01 .. SD-missing-08 (8 complete: MISSING_LINES)
  {
    const missingConfigs = [
      {
        id: 'SD-missing-01',
        area: 'Revenue',
        title: 'Missing 1 of 3 sales invoices',
        specs: [
          makeInv('DM1-1', 'A', 'INV-2026-551', '2026-01-18', '18 Jan 2026', 'Northbridge Logistics Ltd', 1150000),
          makeInv('DM1-2', 'B', 'INV-2026-552', '2026-02-22', '22/02/2026', 'Harbour Freight Co', 920000),
          makeInv('DM1-3', 'C', 'INV-2026-553', '2026-03-19', '2026-03-19', 'Meridian Retail Group', 1725000),
        ],
        includeIndices: [0, 1],
        extraStray: false,
        dateOrder: 'DMY' as const,
      },
      {
        id: 'SD-missing-02',
        area: 'Revenue',
        title: 'Missing 2 of 5 sales invoices',
        specs: [
          makeInv('DM2-1', 'A', 'INV-2026-561', '2026-04-14', '14 Apr 2026', 'Summit Packaging Inc', 736000),
          makeInv('DM2-2', 'B', 'INV-2026-562', '2026-05-19', '19/05/2026', 'Bluewater Foods Ltd', 2530000),
          makeInv('DM2-3', 'C', 'INV-2026-563', '2026-06-22', '2026-06-22', 'Crestline Textiles Ltd', 1437500),
          makeInv('DM2-4', 'A', 'INV-2026-564', '2026-07-15', '15 Jul 2026', 'Orion Electronics PLC', 1058000),
          makeInv('DM2-5', 'B', 'INV-2026-565', '2026-08-21', '21/08/2026', 'Vanguard Industrial Co', 2070000),
        ],
        includeIndices: [0, 2, 4],
        extraStray: false,
        dateOrder: 'DMY' as const,
      },
      {
        id: 'SD-missing-03',
        area: 'Purchases',
        title: 'Missing 1 of 2 purchase bills',
        specs: [
          makeInv('DM3-1', 'C', 'BILL-2026-571', '2026-03-21', '2026-03-21', 'Delta Raw Materials Ltd', 575000, 'purchase'),
          makeInv('DM3-2', 'A', 'BILL-2026-572', '2026-05-16', '16 May 2026', 'Metro Freight Services', 1380000, 'purchase'),
        ],
        includeIndices: [0],
        extraStray: false,
        dateOrder: 'DMY' as const,
      },
      {
        id: 'SD-missing-04',
        area: 'Revenue',
        title: 'Missing 1 of 4 invoices',
        specs: [
          makeInv('DM4-1', 'A', 'INV-2026-581', '2026-09-14', '14 Sep 2026', 'Beacon Hardware Ltd', 1610000),
          makeInv('DM4-2', 'B', 'INV-2026-582', '2026-09-25', '25/09/2026', 'Atlas Distribution Ltd', 3450000),
          makeInv('DM4-3', 'C', 'INV-2026-583', '2026-10-16', '2026-10-16', 'Pacific Rim Traders', 5420000),
          makeInv('DM4-4', 'A', 'INV-2026-584', '2026-10-28', '28 Oct 2026', 'Silverline Exports Ltd', 1265000),
        ],
        includeIndices: [0, 1, 2],
        extraStray: false,
        dateOrder: 'DMY' as const,
      },
      {
        id: 'SD-missing-05',
        area: 'Revenue',
        title: 'Only delivery note uploaded — all lines missing',
        specs: [
          makeInv('DM5-1', 'A', 'INV-2026-591', '2026-11-15', '15 Nov 2026', 'Redwood Supply Co', 1932000),
          makeInv('DM5-2', 'B', 'INV-2026-592', '2026-11-26', '26/11/2026', 'Crown Cold Storage', 874000),
        ],
        includeIndices: [],
        extraStray: true,
        dateOrder: 'DMY' as const,
      },
      {
        id: 'SD-missing-06',
        area: 'Revenue',
        title: '2 of 3 invoices provided plus stray delivery note',
        specs: [
          makeInv('DM6-1', 'A', 'INV-2026-601', '2026-07-18', '18 Jul 2026', 'Keystone Beverages Ltd', 2875000),
          makeInv('DM6-2', 'B', 'INV-2026-602', '2026-08-19', '19/08/2026', 'Northbridge Logistics Ltd', 1150000),
          makeInv('DM6-3', 'C', 'INV-2026-603', '2026-09-21', '2026-09-21', 'Harbour Freight Co', 920000),
        ],
        includeIndices: [0, 1],
        extraStray: true,
        dateOrder: 'DMY' as const,
      },
      {
        id: 'SD-missing-07',
        area: 'Revenue',
        title: 'Credit note missing from 3-line sample',
        specs: [
          makeInv('DM7-1', 'A', 'INV-2026-611', '2026-11-14', '14 Nov 2026', 'Northbridge Logistics Ltd', 1500000),
          makeInv('DM7-2', 'A', 'CN-2026-612', '2026-11-25', '25 Nov 2026', 'Northbridge Logistics Ltd', -125000, 'credit'),
          makeInv('DM7-3', 'B', 'INV-2026-613', '2026-12-03', '03 Dec 2026', 'Bluewater Foods Ltd', 2530000),
        ],
        includeIndices: [0, 2],
        extraStray: false,
        dateOrder: 'DMY' as const,
      },
      {
        id: 'SD-missing-08',
        area: 'Revenue',
        title: 'Missing 2 of 3 invoices (MDY settings)',
        specs: [
          makeInv('DM8-1', 'B', 'INV-2026-621', '2026-03-15', '03/15/2026', 'Pacific Rim Traders', 1200000),
          makeInv('DM8-2', 'B', 'INV-2026-622', '2026-04-22', '04/22/2026', 'Redwood Supply Co', 1650000),
          makeInv('DM8-3', 'B', 'INV-2026-623', '2026-05-28', '05/28/2026', 'Crown Cold Storage', 890000),
        ],
        includeIndices: [0],
        extraStray: false,
        dateOrder: 'MDY' as const,
      },
    ];

    for (const cfg of missingConfigs) {
      const included = cfg.includeIndices.map((i) => cfg.specs[i]);
      const blobs: Array<{ name: string; data: Uint8Array }> = await Promise.all(
        included.map(async (s) => ({ name: s.file, data: await deps.buildSingleInvoicePdf(s) }))
      );
      if (cfg.extraStray) {
        blobs.push({ name: 'delivery-note.pdf', data: deliveryNoteBytes });
      }
      addCase({
        caseJson: {
          id: cfg.id,
          kind: 'sample',
          meta: {
            issueKey: `VCH-${cfg.id}`,
            ref: `PBC-${cfg.id}`,
            area: cfg.area,
            kind: 'sample',
            title: cfg.title,
            sampleLines: cfg.specs.map(toLine),
            status: 'submitted',
          },
          settings: { ...DEFAULT_SETTINGS, dateOrder: cfg.dateOrder },
          files: blobs.map((b) => b.name),
          expected: { overall: 'fail', codes: ['MISSING_LINES'] },
          defect: 'complete',
        },
        blobs,
      });
    }
  }

  // --- B2. 18 Schedule Defective Cases (12 source, 3 complete, 3 linked) ---

  // KD-noreport-01 .. 03 (3 source: NO_REPORT)
  {
    addCase({
      caseJson: {
        id: 'KD-noreport-01',
        kind: 'schedule',
        meta: {
          issueKey: 'VCH-KD-NR1',
          ref: 'PBC-KD-NR1',
          area: 'Receivables',
          kind: 'schedule',
          title: 'AR ageing XLSX uploaded without system report',
          sampleLines: [],
          status: 'submitted',
          schedule: { asAt: '2026-12-31', tbAmountMinor: 128435000 },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ['ar-ageing.xlsx'],
        expected: { overall: 'fail', codes: ['NO_REPORT'] },
        defect: 'source',
      },
      blobs: [
        {
          name: 'ar-ageing.xlsx',
          data: buildScheduleXlsx({
            title: 'Trade Receivables Ageing Schedule',
            asAtDisplay: '31 Dec 2026',
            headers: ['Customer', 'Balance'],
            rows: [
              ['Northbridge Logistics Ltd', 684350],
              ['Meridian Retail Group', 600000],
            ],
            grandTotalMinor: 128435000,
          }),
        },
      ],
    });

    addCase({
      caseJson: {
        id: 'KD-noreport-02',
        kind: 'schedule',
        meta: {
          issueKey: 'VCH-KD-NR2',
          ref: 'PBC-KD-NR2',
          area: 'Inventory',
          kind: 'schedule',
          title: 'Inventory XLSX uploaded without system report',
          sampleLines: [],
          status: 'submitted',
          schedule: { asAt: '2026-12-31', tbAmountMinor: 42000000 },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ['inventory.xlsx'],
        expected: { overall: 'fail', codes: ['NO_REPORT'] },
        defect: 'source',
      },
      blobs: [
        {
          name: 'inventory.xlsx',
          data: buildScheduleXlsx({
            title: 'Inventory Valuation Schedule',
            asAtDisplay: '2026-12-31',
            headers: ['Item', 'Amount'],
            rows: [
              ['Kraft Pulp Stock', 220000],
              ['Export Pallets', 200000],
            ],
            grandTotalMinor: 42000000,
          }),
        },
      ],
    });

    addCase({
      caseJson: {
        id: 'KD-noreport-03',
        kind: 'schedule',
        meta: {
          issueKey: 'VCH-KD-NR3',
          ref: 'PBC-KD-NR3',
          area: 'Prepayments',
          kind: 'schedule',
          title: 'Prepayments CSV schedule uploaded without system report',
          sampleLines: [],
          status: 'submitted',
          schedule: { asAt: '2026-12-31', tbAmountMinor: 15000000 },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ['prepayments.csv'],
        expected: { overall: 'fail', codes: ['NO_REPORT'] },
        defect: 'source',
      },
      blobs: [
        {
          name: 'prepayments.csv',
          data: buildScheduleCsv({
            title: 'Prepayments Schedule',
            asAtDisplay: '31 Dec 2026',
            headers: ['Description', 'Amount'],
            rows: [
              ['Property Insurance', '90,000.00'],
              ['Software Licences', '60,000.00'],
            ],
            grandTotalMinor: 15000000,
          }),
        },
      ],
    });
  }

  // KD-nosched-01 .. 02 (2 source: NO_SCHEDULE)
  {
    addCase({
      caseJson: {
        id: 'KD-nosched-01',
        kind: 'schedule',
        meta: {
          issueKey: 'VCH-KD-NS1',
          ref: 'PBC-KD-NS1',
          area: 'Receivables',
          kind: 'schedule',
          title: 'PDF report uploaded without schedule',
          sampleLines: [],
          status: 'submitted',
          schedule: { asAt: '2026-12-31', tbAmountMinor: 128435000 },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ['ar-ageing-report.pdf'],
        expected: { overall: 'fail', codes: ['NO_SCHEDULE'] },
        defect: 'source',
      },
      blobs: [
        {
          name: 'ar-ageing-report.pdf',
          data: await buildSystemReportPdf({
            reportName: 'Trade Receivables Ageing Report',
            entityName: 'Acme Trading Ltd',
            asAtDisplay: '31 Dec 2026',
            runDateDisplay: '04 Jan 2027',
            rows: [
              { label: 'Northbridge Logistics Ltd', amountMinor: 68435000 },
              { label: 'Meridian Retail Group', amountMinor: 60000000 },
            ],
            totalMinor: 128435000,
          }),
        },
      ],
    });

    addCase({
      caseJson: {
        id: 'KD-nosched-02',
        kind: 'schedule',
        meta: {
          issueKey: 'VCH-KD-NS2',
          ref: 'PBC-KD-NS2',
          area: 'Payables',
          kind: 'schedule',
          title: 'CSV system report uploaded without schedule',
          sampleLines: [],
          status: 'submitted',
          schedule: { asAt: '2026-12-31', tbAmountMinor: 84210000 },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ['ap-system-report.csv'],
        expected: { overall: 'fail', codes: ['NO_SCHEDULE'] },
        defect: 'source',
      },
      blobs: [
        {
          name: 'ap-system-report.csv',
          data: buildSystemReportCsv({
            reportName: 'Trade Payables Ageing Report',
            asAtDisplay: '31 Dec 2026',
            runDateDisplay: '05 Jan 2027',
            headers: ['Vendor', 'Balance'],
            rows: [
              ['Delta Raw Materials Ltd', '442,100.00'],
              ['Metro Freight Services', '400,000.00'],
            ],
            totalMinor: 84210000,
          }),
        },
      ],
    });
  }

  // KD-schedtb-01 .. 03 (3 source: SCHEDULE_TB_MISMATCH)
  {
    const casesSpec = [
      {
        id: 'KD-schedtb-01',
        area: 'Receivables',
        title: 'AR schedule does not tie to TB (report ties)',
        tb: 128435000,
        schedRows: [
          ['Northbridge Logistics Ltd', 650000],
          ['Meridian Retail Group', 600000],
        ],
        schedTotal: 125000000,
        repRows: [
          { label: 'Northbridge Logistics Ltd', amountMinor: 68435000 },
          { label: 'Meridian Retail Group', amountMinor: 60000000 },
        ],
      },
      {
        id: 'KD-schedtb-02',
        area: 'Payables',
        title: 'AP schedule off by 15,000 from TB',
        tb: 84210000,
        schedRows: [
          ['Delta Raw Materials Ltd', 427100],
          ['Metro Freight Services', 400000],
        ],
        schedTotal: 82710000,
        repRows: [
          { label: 'Delta Raw Materials Ltd', amountMinor: 44210000 },
          { label: 'Metro Freight Services', amountMinor: 40000000 },
        ],
      },
      {
        id: 'KD-schedtb-03',
        area: 'Inventory',
        title: 'Inventory schedule with subtotals off from TB',
        tb: 56000000,
        schedRows: [
          ['Kraft Pulp Stock', 260000],
          ['Subtotal - Raw Materials', 260000],
          ['Export Pallets', 295000],
          ['Subtotal - Finished Goods', 295000],
        ],
        schedTotal: 55500000,
        repRows: [
          { label: 'Kraft Pulp Stock', amountMinor: 26000000 },
          { label: 'Export Pallets', amountMinor: 30000000 },
        ],
      },
    ];

    for (const c of casesSpec) {
      addCase({
        caseJson: {
          id: c.id,
          kind: 'schedule',
          meta: {
            issueKey: `VCH-${c.id}`,
            ref: `PBC-${c.id}`,
            area: c.area,
            kind: 'schedule',
            title: c.title,
            sampleLines: [],
            status: 'submitted',
            schedule: { asAt: '2026-12-31', tbAmountMinor: c.tb },
          },
          settings: { ...DEFAULT_SETTINGS },
          files: ['schedule.xlsx', 'system-report.pdf'],
          expected: { overall: 'fail', codes: ['SCHEDULE_TB_MISMATCH'] },
          defect: 'source',
        },
        blobs: [
          {
            name: 'schedule.xlsx',
            data: buildScheduleXlsx({
              title: `${c.area} Schedule`,
              asAtDisplay: '31 Dec 2026',
              headers: ['Description', 'Balance'],
              rows: c.schedRows,
              grandTotalMinor: c.schedTotal,
            }),
          },
          {
            name: 'system-report.pdf',
            data: await buildSystemReportPdf({
              reportName: `${c.area} System Report`,
              entityName: 'Acme Trading Ltd',
              asAtDisplay: '31 Dec 2026',
              runDateDisplay: '04 Jan 2027',
              rows: c.repRows,
              totalMinor: c.tb,
            }),
          },
        ],
      });
    }
  }

  // KD-reptb-01 .. 02 (2 source: REPORT_TB_MISMATCH)
  {
    addCase({
      caseJson: {
        id: 'KD-reptb-01',
        kind: 'schedule',
        meta: {
          issueKey: 'VCH-KD-RT1',
          ref: 'PBC-KD-RT1',
          area: 'Receivables',
          kind: 'schedule',
          title: 'PDF system report total mismatches TB (schedule matches)',
          sampleLines: [],
          status: 'submitted',
          schedule: { asAt: '2026-12-31', tbAmountMinor: 128435000 },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ['ar-ageing.xlsx', 'ar-ageing-report.pdf'],
        expected: { overall: 'fail', codes: ['REPORT_TB_MISMATCH'] },
        defect: 'source',
      },
      blobs: [
        {
          name: 'ar-ageing.xlsx',
          data: buildScheduleXlsx({
            title: 'Trade Receivables Ageing Schedule',
            asAtDisplay: '31 Dec 2026',
            headers: ['Customer', 'Balance'],
            rows: [
              ['Northbridge Logistics Ltd', 684350],
              ['Meridian Retail Group', 600000],
            ],
            grandTotalMinor: 128435000,
          }),
        },
        {
          name: 'ar-ageing-report.pdf',
          data: await buildSystemReportPdf({
            reportName: 'Trade Receivables Ageing Report',
            entityName: 'Acme Trading Ltd',
            asAtDisplay: '31 Dec 2026',
            runDateDisplay: '04 Jan 2027',
            rows: [
              { label: 'Northbridge Logistics Ltd', amountMinor: 60000000 },
              { label: 'Meridian Retail Group', amountMinor: 60000000 },
            ],
            totalMinor: 120000000,
          }),
        },
      ],
    });

    addCase({
      caseJson: {
        id: 'KD-reptb-02',
        kind: 'schedule',
        meta: {
          issueKey: 'VCH-KD-RT2',
          ref: 'PBC-KD-RT2',
          area: 'Payables',
          kind: 'schedule',
          title: 'CSV system report total mismatches TB (schedule matches)',
          sampleLines: [],
          status: 'submitted',
          schedule: { asAt: '2026-12-31', tbAmountMinor: 84210000 },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ['ap-ageing.xlsx', 'ap-ageing-report.csv'],
        expected: { overall: 'fail', codes: ['REPORT_TB_MISMATCH'] },
        defect: 'source',
      },
      blobs: [
        {
          name: 'ap-ageing.xlsx',
          data: buildScheduleXlsx({
            title: 'Trade Payables Ageing Schedule',
            asAtDisplay: '31 Dec 2026',
            headers: ['Vendor', 'Balance'],
            rows: [
              ['Delta Raw Materials Ltd', 442100],
              ['Metro Freight Services', 400000],
            ],
            grandTotalMinor: 84210000,
          }),
        },
        {
          name: 'ap-ageing-report.csv',
          data: buildSystemReportCsv({
            reportName: 'Trade Payables Ageing Report',
            asAtDisplay: '31 Dec 2026',
            runDateDisplay: '05 Jan 2027',
            headers: ['Vendor', 'Balance'],
            rows: [
              ['Delta Raw Materials Ltd', '410,000.00'],
              ['Metro Freight Services', '400,000.00'],
            ],
            totalMinor: 81000000,
          }),
        },
      ],
    });
  }

  // KD-schedrep-01 .. 02 (2 source: SCHEDULE_REPORT_MISMATCH, no TB)
  {
    addCase({
      caseJson: {
        id: 'KD-schedrep-01',
        kind: 'schedule',
        meta: {
          issueKey: 'VCH-KD-SR1',
          ref: 'PBC-KD-SR1',
          area: 'Fixed Assets',
          kind: 'schedule',
          title: 'Fixed assets XLSX disagrees with PDF report (no TB)',
          sampleLines: [],
          status: 'submitted',
          schedule: { asAt: '2026-12-31' },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ['fa-register.xlsx', 'fa-report.pdf'],
        expected: { overall: 'fail', codes: ['SCHEDULE_REPORT_MISMATCH'] },
        defect: 'source',
      },
      blobs: [
        {
          name: 'fa-register.xlsx',
          data: buildScheduleXlsx({
            title: 'Fixed Assets Register',
            asAtDisplay: '31 Dec 2026',
            headers: ['Asset Class', 'Net Balance'],
            rows: [
              ['Warehouse Racking', 250000],
              ['Forklift Fleet', 200000],
            ],
            grandTotalMinor: 45000000,
          }),
        },
        {
          name: 'fa-report.pdf',
          data: await buildSystemReportPdf({
            reportName: 'Fixed Assets Summary Report',
            entityName: 'Acme Trading Ltd',
            asAtDisplay: '31 Dec 2026',
            runDateDisplay: '06 Jan 2027',
            rows: [
              { label: 'Warehouse Racking', amountMinor: 26500000 },
              { label: 'Forklift Fleet', amountMinor: 20000000 },
            ],
            totalMinor: 46500000,
          }),
        },
      ],
    });

    addCase({
      caseJson: {
        id: 'KD-schedrep-02',
        kind: 'schedule',
        meta: {
          issueKey: 'VCH-KD-SR2',
          ref: 'PBC-KD-SR2',
          area: 'Accruals',
          kind: 'schedule',
          title: 'Accruals CSV disagrees with PDF report (no TB)',
          sampleLines: [],
          status: 'submitted',
          schedule: { asAt: '2026-12-31' },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ['accruals.csv', 'accruals-report.pdf'],
        expected: { overall: 'fail', codes: ['SCHEDULE_REPORT_MISMATCH'] },
        defect: 'source',
      },
      blobs: [
        {
          name: 'accruals.csv',
          data: buildScheduleCsv({
            title: 'Accruals Schedule',
            asAtDisplay: '31 Dec 2026',
            headers: ['Item', 'Amount'],
            rows: [
              ['Audit Fee', '70,000.00'],
              ['Utilities', '50,000.00'],
            ],
            grandTotalMinor: 12000000,
          }),
        },
        {
          name: 'accruals-report.pdf',
          data: await buildSystemReportPdf({
            reportName: 'Accruals Summary Report',
            entityName: 'Acme Trading Ltd',
            asAtDisplay: '31 Dec 2026',
            runDateDisplay: '06 Jan 2027',
            rows: [
              { label: 'Audit Fee', amountMinor: 8250000 },
              { label: 'Utilities', amountMinor: 5000000 },
            ],
            totalMinor: 13250000,
          }),
        },
      ],
    });
  }

  // KD-blank-01 .. 03 (3 complete: BLANK_AMOUNTS)
  {
    addCase({
      caseJson: {
        id: 'KD-blank-01',
        kind: 'schedule',
        meta: {
          issueKey: 'VCH-KD-B1',
          ref: 'PBC-KD-B1',
          area: 'Receivables',
          kind: 'schedule',
          title: 'AR schedule has 1 row with blank balance cell',
          sampleLines: [],
          status: 'submitted',
          schedule: { asAt: '2026-12-31', tbAmountMinor: 90000000 },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ['ar-blank.xlsx', 'ar-report.pdf'],
        expected: { overall: 'fail', codes: ['BLANK_AMOUNTS'] },
        defect: 'complete',
      },
      blobs: [
        {
          name: 'ar-blank.xlsx',
          data: buildScheduleXlsx({
            title: 'Trade Receivables Ageing Schedule',
            asAtDisplay: '31 Dec 2026',
            headers: ['Customer', 'Balance'],
            rows: [
              ['Northbridge Logistics Ltd', 500000],
              ['Meridian Retail Group', 400000],
              ['Bluewater Foods Ltd', null],
            ],
            grandTotalMinor: 90000000,
          }),
        },
        {
          name: 'ar-report.pdf',
          data: await buildSystemReportPdf({
            reportName: 'Trade Receivables Ageing Report',
            entityName: 'Acme Trading Ltd',
            asAtDisplay: '31 Dec 2026',
            runDateDisplay: '04 Jan 2027',
            rows: [], // summary-only report so ROW_COUNT_DIFFERS does not fire
            totalMinor: 90000000,
          }),
        },
      ],
    });

    addCase({
      caseJson: {
        id: 'KD-blank-02',
        kind: 'schedule',
        meta: {
          issueKey: 'VCH-KD-B2',
          ref: 'PBC-KD-B2',
          area: 'Payables',
          kind: 'schedule',
          title: 'AP schedule has 2 rows with blank amount cells',
          sampleLines: [],
          status: 'submitted',
          schedule: { asAt: '2026-12-31', tbAmountMinor: 60000000 },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ['ap-blank.xlsx', 'ap-report.pdf'],
        expected: { overall: 'fail', codes: ['BLANK_AMOUNTS'] },
        defect: 'complete',
      },
      blobs: [
        {
          name: 'ap-blank.xlsx',
          data: buildScheduleXlsx({
            title: 'Trade Payables Schedule',
            asAtDisplay: '31 Dec 2026',
            headers: ['Vendor', 'Amount'],
            rows: [
              ['Delta Raw Materials Ltd', 350000],
              ['Metro Freight Services', ''],
              ['Apex Packaging Corp', 250000],
              ['Rapid Maintenance Ltd', null],
            ],
            grandTotalMinor: 60000000,
          }),
        },
        {
          name: 'ap-report.pdf',
          data: await buildSystemReportPdf({
            reportName: 'Trade Payables Summary Report',
            entityName: 'Acme Trading Ltd',
            asAtDisplay: '31 Dec 2026',
            runDateDisplay: '04 Jan 2027',
            rows: [],
            totalMinor: 60000000,
          }),
        },
      ],
    });

    addCase({
      caseJson: {
        id: 'KD-blank-03',
        kind: 'schedule',
        meta: {
          issueKey: 'VCH-KD-B3',
          ref: 'PBC-KD-B3',
          area: 'Prepayments',
          kind: 'schedule',
          title: 'Prepayments CSV has blank amount cell',
          sampleLines: [],
          status: 'submitted',
          schedule: { asAt: '2026-12-31', tbAmountMinor: 18000000 },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ['prepayments-blank.csv', 'prepayments-report.pdf'],
        expected: { overall: 'fail', codes: ['BLANK_AMOUNTS'] },
        defect: 'complete',
      },
      blobs: [
        {
          name: 'prepayments-blank.csv',
          data: buildScheduleCsv({
            title: 'Prepayments Schedule',
            asAtDisplay: '31 Dec 2026',
            headers: ['Description', 'Amount'],
            rows: [
              ['Property Insurance', '100,000.00'],
              ['Software Licence', ''],
              ['Lease Deposit', '80,000.00'],
            ],
            grandTotalMinor: 18000000,
          }),
        },
        {
          name: 'prepayments-report.pdf',
          data: await buildSystemReportPdf({
            reportName: 'Prepayments Summary Report',
            entityName: 'Acme Trading Ltd',
            asAtDisplay: '31 Dec 2026',
            runDateDisplay: '05 Jan 2027',
            rows: [],
            totalMinor: 18000000,
          }),
        },
      ],
    });
  }

  // KD-asat-01 .. 03 (3 linked: WRONG_AS_AT)
  {
    const asAtCases = [
      {
        id: 'KD-asat-01',
        area: 'Receivables',
        title: 'AR schedule & PDF report dated 30 Nov 2026 instead of 31 Dec 2026',
        wrongDisplay: '30 Nov 2026',
        useCsvReport: false,
      },
      {
        id: 'KD-asat-02',
        area: 'Payables',
        title: 'AP schedule & CSV report dated 2026-09-30 instead of 2026-12-31',
        wrongDisplay: '2026-09-30',
        useCsvReport: true,
      },
      {
        id: 'KD-asat-03',
        area: 'Inventory',
        title: 'Inventory schedule & PDF report dated prior year 31 Dec 2025',
        wrongDisplay: '31 Dec 2025',
        useCsvReport: false,
      },
    ];

    for (const c of asAtCases) {
      const reportFile = c.useCsvReport ? 'report.csv' : 'report.pdf';
      const reportBlob = c.useCsvReport
        ? buildSystemReportCsv({
            reportName: `${c.area} System Report`,
            asAtDisplay: c.wrongDisplay,
            runDateDisplay: '05 Jan 2027',
            headers: ['Account', 'Balance'],
            rows: [
              ['Account A', '300,000.00'],
              ['Account B', '200,000.00'],
            ],
            totalMinor: 50000000,
          })
        : await buildSystemReportPdf({
            reportName: `${c.area} System Report`,
            entityName: 'Acme Trading Ltd',
            asAtDisplay: c.wrongDisplay,
            runDateDisplay: '05 Jan 2027',
            rows: [
              { label: 'Account A', amountMinor: 30000000 },
              { label: 'Account B', amountMinor: 20000000 },
            ],
            totalMinor: 50000000,
          });

      addCase({
        caseJson: {
          id: c.id,
          kind: 'schedule',
          meta: {
            issueKey: `VCH-${c.id}`,
            ref: `PBC-${c.id}`,
            area: c.area,
            kind: 'schedule',
            title: c.title,
            sampleLines: [],
            status: 'submitted',
            schedule: { asAt: '2026-12-31', tbAmountMinor: 50000000 },
          },
          settings: { ...DEFAULT_SETTINGS },
          files: ['schedule.xlsx', reportFile],
          expected: { overall: 'fail', codes: ['WRONG_AS_AT'] },
          defect: 'linked',
        },
        blobs: [
          {
            name: 'schedule.xlsx',
            data: buildScheduleXlsx({
              title: `${c.area} Schedule`,
              asAtDisplay: c.wrongDisplay,
              headers: ['Account', 'Balance'],
              rows: [
                ['Account A', 300000],
                ['Account B', 200000],
              ],
              grandTotalMinor: 50000000,
            }),
          },
          { name: reportFile, data: reportBlob },
        ],
      });
    }
  }

  // --- B3. 16 Document Defective Cases (7 linked, 9 complete) ---

  // DD-acct-01 .. 04 (4 linked: WRONG_ACCOUNT)
  {
    addCase({
      caseJson: {
        id: 'DD-acct-01',
        kind: 'document',
        meta: {
          issueKey: 'VCH-DD-A1',
          ref: 'PBC-DD-A1',
          area: 'Cash',
          kind: 'document',
          title: 'Bank statement for wrong account 9912 instead of 4471',
          sampleLines: [],
          status: 'submitted',
          document: { accountRef: '4471', periodStart: '2026-12-01', periodEnd: '2026-12-31', monthly: false },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ['bank-wrong-acct.pdf'],
        expected: { overall: 'fail', codes: ['WRONG_ACCOUNT'] },
        defect: 'linked',
      },
      blobs: [
        {
          name: 'bank-wrong-acct.pdf',
          data: await buildBankStatementPdf({
            bankName: 'First Commercial Bank PLC',
            entityName: 'Acme Trading Ltd',
            accountDisplay: '0045-8821-9912',
            periodDisplay: '01 Dec 2026 to 31 Dec 2026',
            openingBalanceMinor: 12000000,
            closingBalanceMinor: 14000000,
            pages: [{ pageNumber: 1, totalPages: 1, transactions: makeMonthTx('Dec', 12000000, 2000000) }],
          }),
        },
      ],
    });

    addCase({
      caseJson: {
        id: 'DD-acct-02',
        kind: 'document',
        meta: {
          issueKey: 'VCH-DD-A2',
          ref: 'PBC-DD-A2',
          area: 'Cash',
          kind: 'document',
          title: 'Masked account ending 7741 instead of 4471',
          sampleLines: [],
          status: 'submitted',
          document: { accountRef: '4471', periodStart: '2026-12-01', periodEnd: '2026-12-31', monthly: false },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ['bank-masked-wrong.pdf'],
        expected: { overall: 'fail', codes: ['WRONG_ACCOUNT'] },
        defect: 'linked',
      },
      blobs: [
        {
          name: 'bank-masked-wrong.pdf',
          data: await buildBankStatementPdf({
            bankName: 'Riverstone Business Bank',
            entityName: 'Acme Trading Ltd',
            accountDisplay: 'XXXX-XXXX-7741',
            periodDisplay: '01 Dec 2026 to 31 Dec 2026',
            openingBalanceMinor: 18000000,
            closingBalanceMinor: 19500000,
            pages: [{ pageNumber: 1, totalPages: 1, transactions: makeMonthTx('Dec', 18000000, 1500000) }],
          }),
        },
      ],
    });

    addCase({
      caseJson: {
        id: 'DD-acct-03',
        kind: 'document',
        meta: {
          issueKey: 'VCH-DD-A3',
          ref: 'PBC-DD-A3',
          area: 'Cash',
          kind: 'document',
          title: 'Multi-page statement for wrong account 5588 instead of 8820',
          sampleLines: [],
          status: 'submitted',
          document: { accountRef: '8820', periodStart: '2026-12-01', periodEnd: '2026-12-31', monthly: false },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ['bank-multi-wrong.pdf'],
        expected: { overall: 'fail', codes: ['WRONG_ACCOUNT'] },
        defect: 'linked',
      },
      blobs: [
        {
          name: 'bank-multi-wrong.pdf',
          data: await buildBankStatementPdf({
            bankName: 'Harbour Commercial Bank',
            entityName: 'Acme Trading Ltd',
            accountDisplay: '001122-5588',
            periodDisplay: '01 Dec 2026 to 31 Dec 2026',
            openingBalanceMinor: 15000000,
            closingBalanceMinor: 19000000,
            pages: [
              { pageNumber: 1, totalPages: 2, transactions: makeMonthTx('Dec', 15000000, 2000000) },
              { pageNumber: 2, totalPages: 2, transactions: makeMonthTx('Dec', 17000000, 2000000) },
            ],
          }),
        },
      ],
    });

    addCase({
      caseJson: {
        id: 'DD-acct-04',
        kind: 'document',
        meta: {
          issueKey: 'VCH-DD-A4',
          ref: 'PBC-DD-A4',
          area: 'Cash',
          kind: 'document',
          title: 'Q4 monthly statements where December is wrong account 6610',
          sampleLines: [],
          status: 'submitted',
          document: { accountRef: '4471', periodStart: '2026-10-01', periodEnd: '2026-12-31', monthly: true },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ['q4-oct.pdf', 'q4-nov.pdf', 'q4-dec-wrong-acct.pdf'],
        expected: { overall: 'fail', codes: ['WRONG_ACCOUNT'] },
        defect: 'linked',
      },
      blobs: [
        {
          name: 'q4-oct.pdf',
          data: await buildBankStatementPdf({
            bankName: 'First Commercial Bank PLC',
            entityName: 'Acme Trading Ltd',
            accountDisplay: '0045-8821-4471',
            periodDisplay: '01 Oct 2026 to 31 Oct 2026',
            openingBalanceMinor: 30000000,
            closingBalanceMinor: 34000000,
            pages: [{ pageNumber: 1, totalPages: 1, transactions: makeMonthTx('Oct', 30000000, 4000000) }],
          }),
        },
        {
          name: 'q4-nov.pdf',
          data: await buildBankStatementPdf({
            bankName: 'First Commercial Bank PLC',
            entityName: 'Acme Trading Ltd',
            accountDisplay: '0045-8821-4471',
            periodDisplay: '01 Nov 2026 to 30 Nov 2026',
            openingBalanceMinor: 34000000,
            closingBalanceMinor: 38000000,
            pages: [{ pageNumber: 1, totalPages: 1, transactions: makeMonthTx('Nov', 34000000, 4000000) }],
          }),
        },
        {
          name: 'q4-dec-wrong-acct.pdf',
          data: await buildBankStatementPdf({
            bankName: 'First Commercial Bank PLC',
            entityName: 'Acme Trading Ltd',
            accountDisplay: '0045-8821-6610',
            periodDisplay: '01 Dec 2026 to 31 Dec 2026',
            openingBalanceMinor: 38000000,
            closingBalanceMinor: 42000000,
            pages: [{ pageNumber: 1, totalPages: 1, transactions: makeMonthTx('Dec', 38000000, 4000000) }],
          }),
        },
      ],
    });
  }

  // DD-entity-01 .. 03 (3 linked: WRONG_ENTITY)
  {
    const entityCases = [
      { id: 'DD-entity-01', label: 'Account Holder', wrong: 'Beta Logistics Ltd' },
      { id: 'DD-entity-02', label: 'Account Name', wrong: 'Zenith Manufacturing Corp' },
      { id: 'DD-entity-03', label: 'Customer Name', wrong: 'Harbour Retail Group Ltd' },
    ];
    for (const c of entityCases) {
      addCase({
        caseJson: {
          id: c.id,
          kind: 'document',
          meta: {
            issueKey: `VCH-${c.id}`,
            ref: `PBC-${c.id}`,
            area: 'Cash',
            kind: 'document',
            title: `Bank statement for wrong entity (${c.wrong})`,
            sampleLines: [],
            status: 'submitted',
            document: { accountRef: '4471', periodStart: '2026-12-01', periodEnd: '2026-12-31', monthly: false },
          },
          settings: { ...DEFAULT_SETTINGS },
          files: ['bank-wrong-entity.pdf'],
          expected: { overall: 'fail', codes: ['WRONG_ENTITY'] },
          defect: 'linked',
        },
        blobs: [
          {
            name: 'bank-wrong-entity.pdf',
            data: await buildBankStatementPdf({
              bankName: 'First Commercial Bank PLC',
              entityLabel: c.label,
              entityName: c.wrong,
              accountDisplay: '0045-8821-4471',
              periodDisplay: '01 Dec 2026 to 31 Dec 2026',
              openingBalanceMinor: 20000000,
              closingBalanceMinor: 23000000,
              pages: [{ pageNumber: 1, totalPages: 1, transactions: makeMonthTx('Dec', 20000000, 3000000) }],
            }),
          },
        ],
      });
    }
  }

  // DD-short-01 .. 03 (3 complete: PERIOD_SHORT)
  {
    addCase({
      caseJson: {
        id: 'DD-short-01',
        kind: 'document',
        meta: {
          issueKey: 'VCH-DD-S1',
          ref: 'PBC-DD-S1',
          area: 'Cash',
          kind: 'document',
          title: 'Statement ends early (20 Dec instead of 31 Dec)',
          sampleLines: [],
          status: 'submitted',
          document: { accountRef: '4471', periodStart: '2026-12-01', periodEnd: '2026-12-31', monthly: false },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ['bank-short-end.pdf'],
        expected: { overall: 'fail', codes: ['PERIOD_SHORT'] },
        defect: 'complete',
      },
      blobs: [
        {
          name: 'bank-short-end.pdf',
          data: await buildBankStatementPdf({
            bankName: 'First Commercial Bank PLC',
            entityName: 'Acme Trading Ltd',
            accountDisplay: '0045-8821-4471',
            periodDisplay: '01 Dec 2026 to 20 Dec 2026',
            openingBalanceMinor: 42500000,
            closingBalanceMinor: 46000000,
            pages: [{ pageNumber: 1, totalPages: 1, transactions: makeMonthTx('Dec', 42500000, 3500000) }],
          }),
        },
      ],
    });

    addCase({
      caseJson: {
        id: 'DD-short-02',
        kind: 'document',
        meta: {
          issueKey: 'VCH-DD-S2',
          ref: 'PBC-DD-S2',
          area: 'Cash',
          kind: 'document',
          title: 'Statement starts late (05 Dec instead of 01 Dec)',
          sampleLines: [],
          status: 'submitted',
          document: { accountRef: '4471', periodStart: '2026-12-01', periodEnd: '2026-12-31', monthly: false },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ['bank-short-start.pdf'],
        expected: { overall: 'fail', codes: ['PERIOD_SHORT'] },
        defect: 'complete',
      },
      blobs: [
        {
          name: 'bank-short-start.pdf',
          data: await buildBankStatementPdf({
            bankName: 'Crestline Corporate Banking',
            entityName: 'Acme Trading Ltd',
            accountDisplay: '20-44-11-904471',
            periodDisplay: '05 Dec 2026 to 31 Dec 2026',
            openingBalanceMinor: 43000000,
            closingBalanceMinor: 49850000,
            pages: [{ pageNumber: 1, totalPages: 1, transactions: makeMonthTx('Dec', 43000000, 6850000) }],
          }),
        },
      ],
    });

    addCase({
      caseJson: {
        id: 'DD-short-03',
        kind: 'document',
        meta: {
          issueKey: 'VCH-DD-S3',
          ref: 'PBC-DD-S3',
          area: 'Cash',
          kind: 'document',
          title: 'Q4 monthly where Dec statement is cut short (to 15 Dec)',
          sampleLines: [],
          status: 'submitted',
          document: { accountRef: '4471', periodStart: '2026-10-01', periodEnd: '2026-12-31', monthly: true },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ['q4-oct.pdf', 'q4-nov.pdf', 'q4-dec-short.pdf'],
        expected: { overall: 'fail', codes: ['PERIOD_SHORT'] },
        defect: 'complete',
      },
      blobs: [
        {
          name: 'q4-oct.pdf',
          data: await buildBankStatementPdf({
            bankName: 'First Commercial Bank PLC',
            entityName: 'Acme Trading Ltd',
            accountDisplay: '0045-8821-4471',
            periodDisplay: '01 Oct 2026 to 31 Oct 2026',
            openingBalanceMinor: 30000000,
            closingBalanceMinor: 34000000,
            pages: [{ pageNumber: 1, totalPages: 1, transactions: makeMonthTx('Oct', 30000000, 4000000) }],
          }),
        },
        {
          name: 'q4-nov.pdf',
          data: await buildBankStatementPdf({
            bankName: 'First Commercial Bank PLC',
            entityName: 'Acme Trading Ltd',
            accountDisplay: '0045-8821-4471',
            periodDisplay: '01 Nov 2026 to 30 Nov 2026',
            openingBalanceMinor: 34000000,
            closingBalanceMinor: 38000000,
            pages: [{ pageNumber: 1, totalPages: 1, transactions: makeMonthTx('Nov', 34000000, 4000000) }],
          }),
        },
        {
          name: 'q4-dec-short.pdf',
          data: await buildBankStatementPdf({
            bankName: 'First Commercial Bank PLC',
            entityName: 'Acme Trading Ltd',
            accountDisplay: '0045-8821-4471',
            periodDisplay: '01 Dec 2026 to 15 Dec 2026',
            openingBalanceMinor: 38000000,
            closingBalanceMinor: 40000000,
            pages: [{ pageNumber: 1, totalPages: 1, transactions: makeMonthTx('Dec', 38000000, 2000000) }],
          }),
        },
      ],
    });
  }

  // DD-pages-01 .. 03 (3 complete: PAGES_MISSING)
  {
    addCase({
      caseJson: {
        id: 'DD-pages-01',
        kind: 'document',
        meta: {
          issueKey: 'VCH-DD-P1',
          ref: 'PBC-DD-P1',
          area: 'Cash',
          kind: 'document',
          title: '3-page bank statement missing page 2',
          sampleLines: [],
          status: 'submitted',
          document: { accountRef: '4471', periodStart: '2026-12-01', periodEnd: '2026-12-31', monthly: false },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ['bank-missing-p2.pdf'],
        expected: { overall: 'fail', codes: ['PAGES_MISSING'] },
        defect: 'complete',
      },
      blobs: [
        {
          name: 'bank-missing-p2.pdf',
          data: await buildBankStatementPdf({
            bankName: 'First Commercial Bank PLC',
            entityName: 'Acme Trading Ltd',
            accountDisplay: '0045-8821-4471',
            periodDisplay: '01 Dec 2026 to 31 Dec 2026',
            openingBalanceMinor: 40000000,
            closingBalanceMinor: 46000000,
            pages: [
              { pageNumber: 1, totalPages: 3, transactions: makeMonthTx('Dec', 40000000, 2000000) },
              { pageNumber: 3, totalPages: 3, transactions: makeMonthTx('Dec', 44000000, 2000000) },
            ],
          }),
        },
      ],
    });

    addCase({
      caseJson: {
        id: 'DD-pages-02',
        kind: 'document',
        meta: {
          issueKey: 'VCH-DD-P2',
          ref: 'PBC-DD-P2',
          area: 'Cash',
          kind: 'document',
          title: '4-page bank statement missing page 3',
          sampleLines: [],
          status: 'submitted',
          document: { accountRef: '8820', periodStart: '2026-12-01', periodEnd: '2026-12-31', monthly: false },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ['bank-missing-p3.pdf'],
        expected: { overall: 'fail', codes: ['PAGES_MISSING'] },
        defect: 'complete',
      },
      blobs: [
        {
          name: 'bank-missing-p3.pdf',
          data: await buildBankStatementPdf({
            bankName: 'Harbour Commercial Bank',
            entityName: 'Acme Trading Ltd',
            accountDisplay: '01-998820',
            periodDisplay: '01 Dec 2026 to 31 Dec 2026',
            openingBalanceMinor: 15000000,
            closingBalanceMinor: 23000000,
            pages: [
              { pageNumber: 1, totalPages: 4, transactions: makeMonthTx('Dec', 15000000, 2000000) },
              { pageNumber: 2, totalPages: 4, transactions: makeMonthTx('Dec', 17000000, 2000000) },
              { pageNumber: 4, totalPages: 4, transactions: makeMonthTx('Dec', 21000000, 2000000) },
            ],
          }),
        },
      ],
    });

    addCase({
      caseJson: {
        id: 'DD-pages-03',
        kind: 'document',
        meta: {
          issueKey: 'VCH-DD-P3',
          ref: 'PBC-DD-P3',
          area: 'Cash',
          kind: 'document',
          title: '2-page bank statement missing final page 2',
          sampleLines: [],
          status: 'submitted',
          document: { accountRef: '3390', periodStart: '2026-12-01', periodEnd: '2026-12-31', monthly: false },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ['bank-missing-final.pdf'],
        expected: { overall: 'fail', codes: ['PAGES_MISSING'] },
        defect: 'complete',
      },
      blobs: [
        {
          name: 'bank-missing-final.pdf',
          data: await buildBankStatementPdf({
            bankName: 'Crestline Corporate Banking',
            entityName: 'Acme Trading Ltd',
            accountDisplay: '20-44-11-903390',
            periodDisplay: '01 Dec 2026 to 31 Dec 2026',
            openingBalanceMinor: 12000000,
            closingBalanceMinor: 14000000,
            pages: [{ pageNumber: 1, totalPages: 2, transactions: makeMonthTx('Dec', 12000000, 2000000) }],
          }),
        },
      ],
    });
  }

  // DD-months-01 .. 03 (3 complete: MONTHS_MISSING)
  {
    addCase({
      caseJson: {
        id: 'DD-months-01',
        kind: 'document',
        meta: {
          issueKey: 'VCH-DD-M1',
          ref: 'PBC-DD-M1',
          area: 'Cash',
          kind: 'document',
          title: 'Q4 monthly statements missing November',
          sampleLines: [],
          status: 'submitted',
          document: { accountRef: '4471', periodStart: '2026-10-01', periodEnd: '2026-12-31', monthly: true },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ['stmt-oct.pdf', 'stmt-dec.pdf'],
        expected: { overall: 'fail', codes: ['MONTHS_MISSING'] },
        defect: 'complete',
      },
      blobs: [
        {
          name: 'stmt-oct.pdf',
          data: await buildBankStatementPdf({
            bankName: 'First Commercial Bank PLC',
            entityName: 'Acme Trading Ltd',
            accountDisplay: '0045-8821-4471',
            periodDisplay: '01 Oct 2026 to 31 Oct 2026',
            openingBalanceMinor: 30000000,
            closingBalanceMinor: 35000000,
            pages: [{ pageNumber: 1, totalPages: 1, transactions: makeMonthTx('Oct', 30000000, 5000000) }],
          }),
        },
        {
          name: 'stmt-dec.pdf',
          data: await buildBankStatementPdf({
            bankName: 'First Commercial Bank PLC',
            entityName: 'Acme Trading Ltd',
            accountDisplay: '0045-8821-4471',
            periodDisplay: '01 Dec 2026 to 31 Dec 2026',
            openingBalanceMinor: 42500000,
            closingBalanceMinor: 49850000,
            pages: [{ pageNumber: 1, totalPages: 1, transactions: makeMonthTx('Dec', 42500000, 7350000) }],
          }),
        },
      ],
    });

    addCase({
      caseJson: {
        id: 'DD-months-02',
        kind: 'document',
        meta: {
          issueKey: 'VCH-DD-M2',
          ref: 'PBC-DD-M2',
          area: 'Cash',
          kind: 'document',
          title: 'Q4 monthly statements missing December',
          sampleLines: [],
          status: 'submitted',
          document: { accountRef: '4471', periodStart: '2026-10-01', periodEnd: '2026-12-31', monthly: true },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ['stmt-oct.pdf', 'stmt-nov.pdf'],
        expected: { overall: 'fail', codes: ['MONTHS_MISSING'] },
        defect: 'complete',
      },
      blobs: [
        {
          name: 'stmt-oct.pdf',
          data: await buildBankStatementPdf({
            bankName: 'First Commercial Bank PLC',
            entityName: 'Acme Trading Ltd',
            accountDisplay: '0045-8821-4471',
            periodDisplay: '01 Oct 2026 to 31 Oct 2026',
            openingBalanceMinor: 30000000,
            closingBalanceMinor: 35000000,
            pages: [{ pageNumber: 1, totalPages: 1, transactions: makeMonthTx('Oct', 30000000, 5000000) }],
          }),
        },
        {
          name: 'stmt-nov.pdf',
          data: await buildBankStatementPdf({
            bankName: 'First Commercial Bank PLC',
            entityName: 'Acme Trading Ltd',
            accountDisplay: '0045-8821-4471',
            periodDisplay: '01 Nov 2026 to 30 Nov 2026',
            openingBalanceMinor: 35000000,
            closingBalanceMinor: 42500000,
            pages: [{ pageNumber: 1, totalPages: 1, transactions: makeMonthTx('Nov', 35000000, 7500000) }],
          }),
        },
      ],
    });

    addCase({
      caseJson: {
        id: 'DD-months-03',
        kind: 'document',
        meta: {
          issueKey: 'VCH-DD-M3',
          ref: 'PBC-DD-M3',
          area: 'Cash',
          kind: 'document',
          title: '4-month monthly statements (Sep-Dec) missing November',
          sampleLines: [],
          status: 'submitted',
          document: { accountRef: '8820', periodStart: '2026-09-01', periodEnd: '2026-12-31', monthly: true },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ['stmt-sep.pdf', 'stmt-oct.pdf', 'stmt-dec.pdf'],
        expected: { overall: 'fail', codes: ['MONTHS_MISSING'] },
        defect: 'complete',
      },
      blobs: [
        {
          name: 'stmt-sep.pdf',
          data: await buildBankStatementPdf({
            bankName: 'Harbour Commercial Bank',
            entityName: 'Acme Trading Ltd',
            accountDisplay: '01-998820',
            periodDisplay: '01 Sep 2026 to 30 Sep 2026',
            openingBalanceMinor: 10000000,
            closingBalanceMinor: 12000000,
            pages: [{ pageNumber: 1, totalPages: 1, transactions: makeMonthTx('Sep', 10000000, 2000000) }],
          }),
        },
        {
          name: 'stmt-oct.pdf',
          data: await buildBankStatementPdf({
            bankName: 'Harbour Commercial Bank',
            entityName: 'Acme Trading Ltd',
            accountDisplay: '01-998820',
            periodDisplay: '01 Oct 2026 to 31 Oct 2026',
            openingBalanceMinor: 12000000,
            closingBalanceMinor: 14000000,
            pages: [{ pageNumber: 1, totalPages: 1, transactions: makeMonthTx('Oct', 12000000, 2000000) }],
          }),
        },
        {
          name: 'stmt-dec.pdf',
          data: await buildBankStatementPdf({
            bankName: 'Harbour Commercial Bank',
            entityName: 'Acme Trading Ltd',
            accountDisplay: '01-998820',
            periodDisplay: '01 Dec 2026 to 31 Dec 2026',
            openingBalanceMinor: 16000000,
            closingBalanceMinor: 19000000,
            pages: [{ pageNumber: 1, totalPages: 1, transactions: makeMonthTx('Dec', 16000000, 3000000) }],
          }),
        },
      ],
    });
  }


  // ── Regression cases (site-check pass 1) ─────────────────────────────
  {
    const makeLinesPdf = async (
      lines: { text: string; bold?: boolean; size?: number }[]
    ): Promise<Buffer> => {
      const { doc, font, bold } = await createDeterministicPdf();
      const page = doc.addPage([595, 842]);
      drawLines(page, lines, font, bold);
      return Buffer.from(await doc.save());
    };

    // SR-reg-01: PBC-010 site-check regression (company line 1, report line 2, lakh/Dr amounts, title as-at)
    addCase({
      caseJson: {
        id: 'SR-reg-01',
        kind: 'schedule',
        meta: {
          issueKey: 'VCH-SR-R1',
          ref: 'PBC-010',
          area: 'Receivables',
          kind: 'schedule',
          title: 'Trade receivables ageing schedule with ERP report (lakh/Dr)',
          sampleLines: [],
          status: 'submitted',
          schedule: { asAt: '2026-12-31', tbAmountMinor: 128435000 },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ['ar-ageing-schedule.xlsx', 'erp-receivables.pdf'],
        expected: { overall: 'pass', codes: [] },
        defect: null,
        tags: ['regression'],
      },
      blobs: [
        {
          name: 'ar-ageing-schedule.xlsx',
          data: buildScheduleXlsx({
            title: 'Trade receivables ageing as at 31 December 2026',
            headers: ['Customer', '0-30 Days', '31-60 Days', 'Total'],
            rows: [
              ['Alpha Distributors Ltd', 500000, 100000, 600000],
              ['Beta Enterprises', 400000, 50000, 450000],
              ['Gamma Exports', 234350, 0, 234350],
            ],
            grandTotalLabel: 'Grand Total',
            grandTotalMinor: 128435000,
          }),
        },
        {
          name: 'erp-receivables.pdf',
          data: await makeLinesPdf([
            { text: 'Acme Trading Ltd', bold: true, size: 13 },
            { text: 'Outstanding Receivables Report', bold: true, size: 11 },
            { text: 'As at 31-Dec-2026' },
            { text: 'Printed on: 05-Jan-2027 10:42' },
            { text: '----------------------------------------------------------------' },
            { text: 'Customer | Outstanding Balance', bold: true },
            { text: 'Alpha Distributors Ltd | 6,00,000.00 Dr' },
            { text: 'Beta Enterprises | 4,50,000.00 Dr' },
            { text: 'Gamma Exports | 2,34,350.00 Dr' },
            { text: '----------------------------------------------------------------' },
            { text: 'Grand Total | 12,84,350.00 Dr', bold: true },
          ]),
        },
      ],
    });

    // SR-reg-02: Schedule + unrelated readable PDF (no TB, no as-at) -> review with REPORT_UNCONFIRMED, NOT NO_REPORT
    addCase({
      caseJson: {
        id: 'SR-reg-02',
        kind: 'schedule',
        meta: {
          issueKey: 'VCH-SR-R2',
          ref: 'PBC-011',
          area: 'Payables',
          kind: 'schedule',
          title: 'Schedule with unrelated readable PDF abstains to review',
          sampleLines: [],
          status: 'submitted',
          schedule: { asAt: '2026-12-31', tbAmountMinor: 5420000 },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ['ap-ageing-schedule.xlsx', 'cover-note.pdf'],
        expected: { overall: 'review', codes: ['REPORT_UNCONFIRMED'] },
        defect: null,
        tags: ['regression'],
      },
      blobs: [
        {
          name: 'ap-ageing-schedule.xlsx',
          data: buildScheduleXlsx({
            title: 'Trade payables ageing as at 31 December 2026',
            headers: ['Supplier', 'Current', 'Overdue', 'Total'],
            rows: [
              ['Delta Supplies', 20000, 5000, 25000],
              ['Epsilon Logistics', 29200, 0, 29200],
            ],
            grandTotalLabel: 'Grand Total',
            grandTotalMinor: 5420000,
          }),
        },
        {
          name: 'cover-note.pdf',
          data: await makeLinesPdf([
            { text: 'Acme Trading Ltd', bold: true, size: 12 },
            { text: 'Year-End PBC Submission Note', bold: true },
            { text: 'Dear Audit Engagement Team,' },
            { text: 'Please find attached our prepared payables working workbook for your review.' },
            { text: 'All supplier balances have been checked internally by the finance controller before upload.' },
            { text: 'If you require any supporting explanations or additional breakdowns during fieldwork, please reply here.' },
            { text: 'Best regards, Finance Operations Team, Acme Trading Ltd' },
          ]),
        },
      ],
    });

  // =========================================================================
  // Gap v1 cases (6 cases tagged "gap-v1": short PDFs, continuation pages, flexible schedule headers)
  // =========================================================================
    // GV1-short-report-01: 16-token one-page ERP report PDF + XLSX with "Closing balance BDT" -> pass
    addCase({
      caseJson: {
        id: 'GV1-short-report-01',
        kind: 'schedule',
        meta: {
          issueKey: 'VCH-GV1-01',
          ref: 'PBC-GV1-01',
          area: 'Receivables',
          kind: 'schedule',
          title: 'Short one-page ERP report PDF with Closing balance BDT schedule',
          sampleLines: [],
          status: 'submitted',
          schedule: { asAt: '2026-12-31', tbAmountMinor: 128435000 },
        },
        settings: { ...DEFAULT_SETTINGS, currency: 'BDT' },
        files: ['ar-closing.xlsx', 'erp-summary.pdf'],
        expected: { overall: 'pass', codes: [] },
        defect: null,
        tags: ['gap-v1'],
      },
      blobs: [
        {
          name: 'ar-closing.xlsx',
          data: buildScheduleXlsx({
            title: 'Trade Receivables as at 31 Dec 2026',
            headers: ['Customer', 'Closing balance BDT'],
            rows: [
              ['Harbour Foods Ltd', 700000],
              ['Meghna Textiles', 584350],
            ],
            grandTotalLabel: 'Total',
            grandTotalMinor: 128435000,
          }),
        },
        {
          name: 'erp-summary.pdf',
          data: await makeLinesPdf([
            { text: 'Acme Trading Ltd AR Summary Report', bold: true },
            { text: 'As at 31 Dec 2026 Run date 04 Jan 2027' },
            { text: 'Total 12,84,350.00 BDT', bold: true },
          ]),
        },
      ],
    });

    // GV1-short-invoice-02: short utility bill PDF (< 30 tokens) with amount mismatch -> fail (AMOUNT_MISMATCH)
    addCase({
      caseJson: {
        id: 'GV1-short-invoice-02',
        kind: 'sample',
        meta: {
          issueKey: 'VCH-GV1-02',
          ref: 'PBC-GV1-02',
          area: 'Payables',
          kind: 'sample',
          title: 'Short utility bill with amount mismatch',
          sampleLines: [
            {
              id: 'U-01',
              docNumber: 'UTIL-2026-44',
              date: '2026-11-15',
              amountMinor: 4850000,
              counterparty: 'Northstar Power Ltd',
            },
          ],
          status: 'submitted',
        },
        settings: { ...DEFAULT_SETTINGS, currency: 'BDT' },
        files: ['utility-bill-nov.pdf'],
        expected: { overall: 'fail', codes: ['AMOUNT_MISMATCH'] },
        defect: 'linked',
        tags: ['gap-v1'],
      },
      blobs: [
        {
          name: 'utility-bill-nov.pdf',
          data: await makeLinesPdf([
            { text: 'Northstar Power Ltd', bold: true },
            { text: 'Bill No: UTIL-2026-44' },
            { text: 'Date: 15/11/2026' },
            { text: 'Total: 42,500.00 BDT', bold: true },
          ]),
        },
      ],
    });

    // GV1-continuation-03: 2-page invoice where page 2 is short continuation with Page 2 of 2 -> pass
    {
      const doc = await PDFDocument.create();
      doc.setCreationDate(FIXED_DATE);
      doc.setModificationDate(FIXED_DATE);
      doc.setProducer('Vouch Eval Generator');
      doc.setCreator('Vouch Eval Generator');
      const font = await doc.embedFont(StandardFonts.Helvetica);
      const bold = await doc.embedFont(StandardFonts.HelveticaBold);

      const p1 = doc.addPage([595, 842]);
      p1.drawText('Acme Trading Ltd', { x: 50, y: 790, size: 13, font: bold });
      p1.drawText('Invoice No: INV-2026-771', { x: 50, y: 765, size: 10, font });
      p1.drawText('Invoice Date: 18/09/2026', { x: 50, y: 748, size: 10, font });
      p1.drawText('Bill To: Crescent Retail Group', { x: 50, y: 731, size: 10, font });
      p1.drawText('Line 1: Industrial Packaging Cartons 1,10,000.00', { x: 50, y: 700, size: 10, font });
      p1.drawText('Line 2: Freight and Handling 18,750.50', { x: 50, y: 682, size: 10, font });
      p1.drawText('Page 1 of 2', { x: 50, y: 40, size: 9, font });

      const p2 = doc.addPage([595, 842]);
      p2.drawText('continued Invoice Total: 1,28,750.50 Page 2 of 2', { x: 50, y: 780, size: 10, font: bold });

      const pdfBytes = await doc.save();

      addCase({
        caseJson: {
          id: 'GV1-continuation-03',
          kind: 'sample',
          meta: {
            issueKey: 'VCH-GV1-03',
            ref: 'PBC-GV1-03',
            area: 'Revenue',
            kind: 'sample',
            title: 'Two-page invoice with short continuation total page',
            sampleLines: [
              {
                id: 'S-71',
                docNumber: 'INV-2026-771',
                date: '2026-09-18',
                amountMinor: 12875050,
                counterparty: 'Crescent Retail Group',
              },
            ],
            status: 'submitted',
          },
          settings: { ...DEFAULT_SETTINGS, currency: 'BDT' },
          files: ['INV-2026-771.pdf'],
          expected: { overall: 'pass', codes: [] },
          defect: null,
          tags: ['gap-v1'],
        },
        blobs: [{ name: 'INV-2026-771.pdf', data: pdfBytes }],
      });
    }

    // GV1-ap-ageing-04: AP ageing with Total Outstanding header and department subtotal rows -> pass
    addCase({
      caseJson: {
        id: 'GV1-ap-ageing-04',
        kind: 'schedule',
        meta: {
          issueKey: 'VCH-GV1-04',
          ref: 'PBC-GV1-04',
          area: 'Payables',
          kind: 'schedule',
          title: 'AP ageing with Total Outstanding column and department subtotals',
          sampleLines: [],
          status: 'submitted',
          schedule: { asAt: '2026-12-31', tbAmountMinor: 4500000 },
        },
        settings: { ...DEFAULT_SETTINGS, currency: 'BDT' },
        files: ['ap-ageing.xlsx', 'erp-ap-report.pdf'],
        expected: { overall: 'pass', codes: [] },
        defect: null,
        tags: ['gap-v1'],
      },
      blobs: [
        {
          name: 'ap-ageing.xlsx',
          data: buildScheduleXlsx({
            title: 'AP Ageing Schedule as at 31 Dec 2026',
            headers: ['Vendor', 'Current', '1-30', '31-60', '60+', 'Total Outstanding'],
            rows: [
              ['Alpha Packaging', 10000, 0, 0, 0, 10000],
              ['Beta Freight', 10000, 5000, 0, 0, 15000],
              ['Sales subtotal', 20000, 5000, 0, 0, 25000],
              ['Gamma Logistics', 15000, 5000, 0, 0, 20000],
              ['Finance subtotal', 15000, 5000, 0, 0, 20000],
            ],
            grandTotalLabel: 'Grand Total',
            grandTotalMinor: 4500000,
          }),
        },
        {
          name: 'erp-ap-report.pdf',
          data: await makeLinesPdf([
            { text: 'Acme Trading Ltd — AP Ageing Report', bold: true },
            { text: 'As at 31 Dec 2026' },
            { text: 'Generated on: 05 Jan 2027' },
            { text: 'Total Outstanding: 45,000.00 BDT', bold: true },
          ]),
        },
      ],
    });

    // GV1-fa-nbv-05: Fixed assets schedule with Net Book Value (BDT) mismatching TB -> fail (SCHEDULE_TB_MISMATCH)
    addCase({
      caseJson: {
        id: 'GV1-fa-nbv-05',
        kind: 'schedule',
        meta: {
          issueKey: 'VCH-GV1-05',
          ref: 'PBC-GV1-05',
          area: 'Fixed assets',
          kind: 'schedule',
          title: 'Fixed asset register NBV mismatching TB',
          sampleLines: [],
          status: 'submitted',
          schedule: { asAt: '2026-12-31', tbAmountMinor: 68000000 },
        },
        settings: { ...DEFAULT_SETTINGS, currency: 'BDT' },
        files: ['fa-register.xlsx', 'erp-fa-report.pdf'],
        expected: { overall: 'fail', codes: ['SCHEDULE_TB_MISMATCH'] },
        defect: 'source',
        tags: ['gap-v1'],
      },
      blobs: [
        {
          name: 'fa-register.xlsx',
          data: buildScheduleXlsx({
            title: 'Fixed Asset Register as at 31 Dec 2026',
            headers: ['Asset Code', 'Description', 'Cost', 'Accum Depr', 'Net Book Value (BDT)'],
            rows: [
              ['FA-01', 'Delivery Truck', 500000, 100000, 400000],
              ['FA-02', 'Cold Room', 300000, 50000, 250000],
            ],
            grandTotalLabel: 'Total NBV',
            grandTotalMinor: 65000000,
          }),
        },
        {
          name: 'erp-fa-report.pdf',
          data: await makeLinesPdf([
            { text: 'Acme Trading Ltd — Fixed Asset Summary Report', bold: true },
            { text: 'As at 31 Dec 2026' },
            { text: 'Run Date: 06 Jan 2027' },
            { text: 'Net Book Value Total: 680,000.00 BDT', bold: true },
          ]),
        },
      ],
    });

    // GV1-csv-value-06: CSV schedule with "Item code,Description,Value" header -> pass
    addCase({
      caseJson: {
        id: 'GV1-csv-value-06',
        kind: 'schedule',
        meta: {
          issueKey: 'VCH-GV1-06',
          ref: 'PBC-GV1-06',
          area: 'Fixed assets',
          kind: 'schedule',
          title: 'CSV asset valuation schedule with Value column',
          sampleLines: [],
          status: 'submitted',
          schedule: { asAt: '2026-12-31', tbAmountMinor: 40000000 },
        },
        settings: { ...DEFAULT_SETTINGS, currency: 'BDT' },
        files: ['asset-values.csv', 'erp-valuation.pdf'],
        expected: { overall: 'pass', codes: [] },
        defect: null,
        tags: ['gap-v1'],
      },
      blobs: [
        {
          name: 'asset-values.csv',
          data: new TextEncoder().encode(
            [
              'As at,31/12/2026',
              '',
              'Item code,Description,Value',
              'EQ-01,Forklift,250000.00',
              'EQ-02,Generator,150000.00',
              'Total,,400000.00',
            ].join('\n') + '\n'
          ),
        },
        {
          name: 'erp-valuation.pdf',
          data: await makeLinesPdf([
            { text: 'Acme Trading Ltd — Equipment Valuation Report', bold: true },
            { text: 'As at 31 Dec 2026' },
            { text: 'Printed: 06 Jan 2027' },
            { text: 'Total Value: 400,000.00 BDT', bold: true },
          ]),
        },
      ],
    });

  // =========================================================================
  // Gap v2 cases (6 cases tagged "gap-v2": per-file as-at conflict, run-date labels, A/C Title holder, prose receipt amount, closing-only report)
  // =========================================================================
    // GV2-as-at-conflict-01: schedule right (31/12/2026) + report wrong (Position as at 30 September 2026) -> fail WRONG_AS_AT
    addCase({
      caseJson: {
        id: 'GV2-as-at-conflict-01',
        kind: 'schedule',
        meta: {
          issueKey: 'VCH-GV2-01',
          ref: 'PBC-GV2-01',
          area: 'Receivables',
          kind: 'schedule',
          title: 'Schedule right as-at masked by wrong report as-at',
          sampleLines: [],
          status: 'submitted',
          schedule: { asAt: '2026-12-31', tbAmountMinor: 5420000 },
        },
        settings: { ...DEFAULT_SETTINGS, currency: 'BDT' },
        files: ['ar-schedule.xlsx', 'erp-sep-report.pdf'],
        expected: { overall: 'fail', codes: ['WRONG_AS_AT'] },
        defect: 'linked',
        tags: ['gap-v2'],
      },
      blobs: [
        {
          name: 'ar-schedule.xlsx',
          data: buildScheduleXlsx({
            title: 'Trade Receivables Ageing as at 31/12/2026',
            headers: ['Customer', 'Closing Balance'],
            rows: [
              ['Harbour Foods', 24200],
              ['Meghna Textiles', 30000],
            ],
            grandTotalLabel: 'Grand Total',
            grandTotalMinor: 5420000,
          }),
        },
        {
          name: 'erp-sep-report.pdf',
          data: await makeLinesPdf([
            { text: 'Acme Trading Ltd — AR Ageing Report', bold: true },
            { text: 'Position as at 30 September 2026' },
            { text: 'Run Date: 05 Jan 2027' },
            { text: 'Harbour Foods 24,200.00' },
            { text: 'Meghna Textiles 30,000.00' },
            { text: 'Grand Total 54,200.00', bold: true },
          ]),
        },
      ],
    });

    // GV2-run-date-label-02: Report Date & Time label recognized without REPORT_RUN_DATE_UNREAD -> pass
    addCase({
      caseJson: {
        id: 'GV2-run-date-label-02',
        kind: 'schedule',
        meta: {
          issueKey: 'VCH-GV2-02',
          ref: 'PBC-GV2-02',
          area: 'Payables',
          kind: 'schedule',
          title: 'ERP report with Report Date & Time run-date label',
          sampleLines: [],
          status: 'submitted',
          schedule: { asAt: '2026-12-31', tbAmountMinor: 8200000 },
        },
        settings: { ...DEFAULT_SETTINGS, currency: 'BDT' },
        files: ['ap-schedule.xlsx', 'erp-ap-report.pdf'],
        expected: { overall: 'pass', codes: [] },
        defect: null,
        tags: ['gap-v2'],
      },
      blobs: [
        {
          name: 'ap-schedule.xlsx',
          data: buildScheduleXlsx({
            title: 'Trade Payables as at 31 Dec 2026',
            headers: ['Vendor', 'Total Outstanding'],
            rows: [
              ['Delta Packaging', 50000],
              ['Orion Freight', 32000],
            ],
            grandTotalLabel: 'Total',
            grandTotalMinor: 8200000,
          }),
        },
        {
          name: 'erp-ap-report.pdf',
          data: await makeLinesPdf([
            { text: 'Acme Trading Ltd — Payables Report', bold: true },
            { text: 'As at: 31 Dec 2026' },
            { text: 'Report Date & Time : 06-01-2027 11:20 AM' },
            { text: 'Delta Packaging 50,000.00' },
            { text: 'Orion Freight 32,000.00' },
            { text: 'Total: 82,000.00', bold: true },
          ]),
        },
      ],
    });

    // GV2-holder-wrong-03: Bank statement with A/C Title: Apex Trading Limited vs Acme Trading Ltd -> fail WRONG_ENTITY
    addCase({
      caseJson: {
        id: 'GV2-holder-wrong-03',
        kind: 'document',
        meta: {
          issueKey: 'VCH-GV2-03',
          ref: 'PBC-GV2-03',
          area: 'Cash',
          kind: 'document',
          title: 'Bank statement with wrong entity under A/C Title',
          sampleLines: [],
          status: 'submitted',
          document: {
            entityName: 'Acme Trading Ltd',
            accountRef: '4471',
            periodStart: '2026-12-01',
            periodEnd: '2026-12-31',
            monthly: false,
          },
        },
        settings: { ...DEFAULT_SETTINGS, currency: 'BDT' },
        files: ['bank-stmt-wrong-holder.pdf'],
        expected: { overall: 'fail', codes: ['WRONG_ENTITY'] },
        defect: 'linked',
        tags: ['gap-v2'],
      },
      blobs: [
        {
          name: 'bank-stmt-wrong-holder.pdf',
          data: await makeLinesPdf([
            { text: 'Harbour Commercial Bank', bold: true },
            { text: 'Bank Statement', bold: true },
            { text: 'A/C Title: Apex Trading Limited' },
            { text: 'Account Number: 100234471' },
            { text: 'Statement Period: 01 Dec 2026 to 31 Dec 2026' },
            { text: 'Opening Balance: 150,000.00' },
            { text: 'Closing Balance: 210,000.00' },
            { text: 'Page 1 of 1' },
          ]),
        },
      ],
    });

    // GV2-holder-right-04: Bank statement with A/C Title: Acme Trading Limited vs Acme Trading Ltd -> pass
    addCase({
      caseJson: {
        id: 'GV2-holder-right-04',
        kind: 'document',
        meta: {
          issueKey: 'VCH-GV2-04',
          ref: 'PBC-GV2-04',
          area: 'Cash',
          kind: 'document',
          title: 'Bank statement with matching entity under A/C Title',
          sampleLines: [],
          status: 'submitted',
          document: {
            entityName: 'Acme Trading Ltd',
            accountRef: '4471',
            periodStart: '2026-12-01',
            periodEnd: '2026-12-31',
            monthly: false,
          },
        },
        settings: { ...DEFAULT_SETTINGS, currency: 'BDT' },
        files: ['bank-stmt-acme.pdf'],
        expected: { overall: 'pass', codes: [] },
        defect: null,
        tags: ['gap-v2'],
      },
      blobs: [
        {
          name: 'bank-stmt-acme.pdf',
          data: await makeLinesPdf([
            { text: 'Harbour Commercial Bank', bold: true },
            { text: 'Bank Statement', bold: true },
            { text: 'A/C Title: Acme Trading Limited' },
            { text: 'Account Number: 100234471' },
            { text: 'Statement Period: 01 Dec 2026 to 31 Dec 2026' },
            { text: 'Opening Balance: 150,000.00' },
            { text: 'Closing Balance: 210,000.00' },
            { text: 'Page 1 of 1' },
          ]),
        },
      ],
    });

    // GV2-receipt-mismatch-05: Money receipt prose amount ("the sum of Taka 15,000.00") vs ledger 51,000.00 -> fail AMOUNT_MISMATCH
    addCase({
      caseJson: {
        id: 'GV2-receipt-mismatch-05',
        kind: 'sample',
        meta: {
          issueKey: 'VCH-GV2-05',
          ref: 'PBC-GV2-05',
          area: 'Payables',
          kind: 'sample',
          title: 'Money receipt with prose Taka amount mismatching ledger',
          sampleLines: [
            {
              id: 'MR-01',
              docNumber: 'MR-2026-501',
              date: '2026-08-10',
              amountMinor: 5100000,
              counterparty: 'Riverview Logistics',
            },
          ],
          status: 'submitted',
        },
        settings: { ...DEFAULT_SETTINGS, currency: 'BDT' },
        files: ['MR-2026-501.pdf'],
        expected: { overall: 'fail', codes: ['AMOUNT_MISMATCH'] },
        defect: 'linked',
        tags: ['gap-v2'],
      },
      blobs: [
        {
          name: 'MR-2026-501.pdf',
          data: await makeLinesPdf([
            { text: 'Riverview Logistics Ltd', bold: true },
            { text: 'MONEY RECEIPT', bold: true },
            { text: 'Receipt No: MR-2026-501' },
            { text: 'Date: 10/08/2026' },
            { text: 'Received with thanks from Acme Trading Ltd the sum of Taka 15,000.00 only.' },
          ]),
        },
      ],
    });

    // GV2-closing-only-06: 3-row schedule + closing-balance-only report -> pass (no ROW_COUNT_DIFFERS)
    addCase({
      caseJson: {
        id: 'GV2-closing-only-06',
        kind: 'schedule',
        meta: {
          issueKey: 'VCH-GV2-06',
          ref: 'PBC-GV2-06',
          area: 'Payables',
          kind: 'schedule',
          title: 'Three-row schedule with closing-balance-only control report',
          sampleLines: [],
          status: 'submitted',
          schedule: { asAt: '2026-12-31', tbAmountMinor: 177850000 },
        },
        settings: { ...DEFAULT_SETTINGS, currency: 'BDT' },
        files: ['ap-3rows.xlsx', 'gl-closing-report.pdf'],
        expected: { overall: 'pass', codes: [] },
        defect: null,
        tags: ['gap-v2'],
      },
      blobs: [
        {
          name: 'ap-3rows.xlsx',
          data: buildScheduleXlsx({
            title: 'AP Control Schedule as at 31 Dec 2026',
            headers: ['Vendor', 'Closing Balance BDT'],
            rows: [
              ['Delta Raw Materials', 700000],
              ['Metro Freight', 600000],
              ['Apex Packaging', 478500],
            ],
            grandTotalLabel: 'Grand Total',
            grandTotalMinor: 177850000,
          }),
        },
        {
          name: 'gl-closing-report.pdf',
          data: await makeLinesPdf([
            { text: 'Acme Trading Ltd — GL Control Account Report', bold: true },
            { text: 'As at 31 Dec 2026' },
            { text: 'Run on 04/01/2027 09:15' },
            { text: 'Closing balance 1,778,500.00 Cr', bold: true },
          ]),
        },
      ],
    });
  }


  // --- Held-out v3 gap cases (9 cases, tagged "gap-v3") ---
  {
    const makeLinesPdf = async (
      lines: { text: string; bold?: boolean; size?: number }[]
    ): Promise<Buffer> => {
      const { doc, font, bold } = await createDeterministicPdf();
      const page = doc.addPage([595, 842]);
      drawLines(page, lines, font, bold);
      return Buffer.from(await doc.save());
    };
    // GV3-total-prepayments-01: clean schedule with "Total prepayments" row -> pass
    addCase({
      caseJson: {
        id: "GV3-total-prepayments-01",
        kind: "schedule",
        meta: {
          issueKey: "VCH-GV3-01",
          ref: "PBC-GV3-01",
          area: "Prepayments",
          kind: "schedule",
          title: "Prepayments schedule with Total prepayments row",
          sampleLines: [],
          status: "submitted",
          schedule: { asAt: "2026-12-31", tbAmountMinor: 2000000 },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ["prepayments.xlsx", "prepayments-report.pdf"],
        expected: { overall: "pass", codes: [] },
        defect: null,
        tags: ["gap-v3"],
      },
      blobs: [
        {
          name: "prepayments.xlsx",
          data: buildScheduleXlsx({
            title: "Prepayments Schedule",
            asAtDisplay: "31 Dec 2026",
            headers: ["Description", "Closing Balance"],
            rows: [
              ["Annual Insurance", 12000],
              ["Office Rent", 8000],
            ],
            grandTotalLabel: "Total prepayments",
            grandTotalMinor: 2000000,
          }),
        },
        {
          name: "prepayments-report.pdf",
          data: await makeLinesPdf([
            { text: "Acme Trading Ltd — Prepayments Summary Report", bold: true },
            { text: "As at 31 Dec 2026" },
            { text: "Run date: 05/01/2027" },
            { text: "Annual Insurance    12,000.00" },
            { text: "Office Rent          8,000.00" },
            { text: "Grand Total         20,000.00", bold: true },
          ]),
        },
      ],
    });

    // GV3-computed-sum-review-02: schedule without labelled total whose computed sum differs from TB -> review (SCHEDULE_TOTAL_UNCONFIRMED)
    addCase({
      caseJson: {
        id: "GV3-computed-sum-review-02",
        kind: "schedule",
        meta: {
          issueKey: "VCH-GV3-02",
          ref: "PBC-GV3-02",
          area: "Accruals",
          kind: "schedule",
          title: "Accruals schedule without labelled total differing from TB",
          sampleLines: [],
          status: "submitted",
          schedule: { asAt: "2026-12-31", tbAmountMinor: 2500000 },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ["accruals-nototal.xlsx", "accruals-report.pdf"],
        expected: { overall: "review", codes: ["SCHEDULE_TOTAL_UNCONFIRMED"] },
        defect: null,
        tags: ["gap-v3"],
      },
      blobs: [
        {
          name: "accruals-nototal.xlsx",
          data: buildScheduleXlsx({
            title: "Accruals Schedule",
            asAtDisplay: "31 Dec 2026",
            headers: ["Description", "Amount"],
            rows: [
              ["Audit fee", 12000],
              ["Utilities", 8000],
            ],
            grandTotalMinor: null,
          }),
        },
        {
          name: "accruals-report.pdf",
          data: await makeLinesPdf([
            { text: "Acme Trading Ltd — Accruals Report", bold: true },
            { text: "As at 31 Dec 2026" },
            { text: "Run date: 05/01/2027" },
            { text: "Audit fee           15,000.00" },
            { text: "Utilities           10,000.00" },
            { text: "Grand Total         25,000.00", bold: true },
          ]),
        },
      ],
    });

    // GV3-hotel-folio-date-03: hotel folio with "Departure: 20-11-2026" vs ledger 2026-11-02 -> fail (DATE_MISMATCH)
    addCase({
      caseJson: {
        id: "GV3-hotel-folio-date-03",
        kind: "sample",
        meta: {
          issueKey: "VCH-GV3-03",
          ref: "PBC-GV3-03",
          area: "Travel",
          kind: "sample",
          title: "Hotel folio departure date mismatch",
          sampleLines: [
            { id: "TRV-01", docNumber: "FOLIO-884", date: "2026-11-02", amountMinor: 420000 },
          ],
          status: "submitted",
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ["hotel-folio.pdf"],
        expected: { overall: "fail", codes: ["DATE_MISMATCH"] },
        defect: "linked",
        tags: ["gap-v3"],
      },
      blobs: [
        {
          name: "hotel-folio.pdf",
          data: await makeLinesPdf([
            { text: "GRAND HARBOUR HOTEL — GUEST FOLIO", bold: true },
            { text: "Document No: FOLIO-884" },
            { text: "Guest: Acme Trading Ltd" },
            { text: "Departure: 20-11-2026" },
            { text: "Room & Board Charges    4,200.00" },
            { text: "Total Due: 4,200.00", bold: true },
          ]),
        },
      ],
    });

    // GV3-date-unread-04: matched invoice with no readable date -> review (DATE_UNREAD)
    addCase({
      caseJson: {
        id: "GV3-date-unread-04",
        kind: "sample",
        meta: {
          issueKey: "VCH-GV3-04",
          ref: "PBC-GV3-04",
          area: "Purchases",
          kind: "sample",
          title: "Matched invoice with no readable date",
          sampleLines: [
            { id: "PUR-01", docNumber: "INV-ND-401", date: "2026-10-15", amountMinor: 1500000 },
          ],
          status: "submitted",
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ["inv-nodate.pdf"],
        expected: { overall: "review", codes: ["DATE_UNREAD"] },
        defect: null,
        tags: ["gap-v3"],
      },
      blobs: [
        {
          name: "inv-nodate.pdf",
          data: await makeLinesPdf([
            { text: "TAX INVOICE", bold: true },
            { text: "Invoice No: INV-ND-401" },
            { text: "Bill To: Acme Trading Ltd" },
            { text: "Consulting Services    15,000.00" },
            { text: "Grand Total: 15,000.00", bold: true },
          ]),
        },
      ],
    });

    // GV3-compact-period-05: bank statement with "Period: 01/12/2026-31/12/2026" -> pass
    addCase({
      caseJson: {
        id: "GV3-compact-period-05",
        kind: "document",
        meta: {
          issueKey: "VCH-GV3-05",
          ref: "PBC-GV3-05",
          area: "Cash",
          kind: "document",
          title: "Bank statement with compact hyphenated period",
          sampleLines: [],
          status: "submitted",
          document: {
            entityName: "Acme Trading Ltd",
            accountRef: "4471",
            periodStart: "2026-12-01",
            periodEnd: "2026-12-31",
            monthly: false,
          },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ["bank-compact.pdf"],
        expected: { overall: "pass", codes: [] },
        defect: null,
        tags: ["gap-v3"],
      },
      blobs: [
        {
          name: "bank-compact.pdf",
          data: await makeLinesPdf([
            { text: "Harbour Commercial Bank — Account Statement", bold: true },
            { text: "Account Holder: Acme Trading Ltd" },
            { text: "Account Number: 100234471" },
            { text: "Period: 01/12/2026-31/12/2026" },
            { text: "Opening Balance: 50,000.00" },
            { text: "Closing Balance: 62,000.00" },
            { text: "Page 1 of 1" },
          ]),
        },
      ],
    });

    // GV3-month-statement-06: bank statement with "Statement for the month of December 2026" -> pass
    addCase({
      caseJson: {
        id: "GV3-month-statement-06",
        kind: "document",
        meta: {
          issueKey: "VCH-GV3-06",
          ref: "PBC-GV3-06",
          area: "Cash",
          kind: "document",
          title: "Bank statement with month-only period header",
          sampleLines: [],
          status: "submitted",
          document: {
            entityName: "Acme Trading Ltd",
            accountRef: "4471",
            periodStart: "2026-12-01",
            periodEnd: "2026-12-31",
            monthly: false,
          },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ["bank-dec-month.pdf"],
        expected: { overall: "pass", codes: [] },
        defect: null,
        tags: ["gap-v3"],
      },
      blobs: [
        {
          name: "bank-dec-month.pdf",
          data: await makeLinesPdf([
            { text: "Harbour Commercial Bank", bold: true },
            { text: "Statement for the month of December 2026" },
            { text: "Account Holder: Acme Trading Ltd" },
            { text: "Account Number: 100234471" },
            { text: "Opening Balance: 50,000.00" },
            { text: "Closing Balance: 62,000.00" },
            { text: "Page 1 of 1" },
          ]),
        },
      ],
    });

    // GV3-split-period-07: two bank statements covering 01-15 Dec + 16-31 Dec -> pass
    addCase({
      caseJson: {
        id: "GV3-split-period-07",
        kind: "document",
        meta: {
          issueKey: "VCH-GV3-07",
          ref: "PBC-GV3-07",
          area: "Cash",
          kind: "document",
          title: "Two split bank statements covering full month",
          sampleLines: [],
          status: "submitted",
          document: {
            entityName: "Acme Trading Ltd",
            accountRef: "4471",
            periodStart: "2026-12-01",
            periodEnd: "2026-12-31",
            monthly: false,
          },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ["bank-dec-part1.pdf", "bank-dec-part2.pdf"],
        expected: { overall: "pass", codes: [] },
        defect: null,
        tags: ["gap-v3"],
      },
      blobs: [
        {
          name: "bank-dec-part1.pdf",
          data: await makeLinesPdf([
            { text: "Harbour Commercial Bank — Account Statement", bold: true },
            { text: "Account Holder: Acme Trading Ltd" },
            { text: "Account Number: 100234471" },
            { text: "Period: 01/12/2026-15/12/2026" },
            { text: "Closing Balance: 55,000.00" },
            { text: "Page 1 of 1" },
          ]),
        },
        {
          name: "bank-dec-part2.pdf",
          data: await makeLinesPdf([
            { text: "Harbour Commercial Bank — Account Statement", bold: true },
            { text: "Account Holder: Acme Trading Ltd" },
            { text: "Account Number: 100234471" },
            { text: "Period: 16/12/2026-31/12/2026" },
            { text: "Closing Balance: 62,000.00" },
            { text: "Page 1 of 1" },
          ]),
        },
      ],
    });

    // GV3-debit-note-08: debit note with "Amount debited: 12,600.00" vs ledger 16,200.00 -> fail (AMOUNT_MISMATCH)
    addCase({
      caseJson: {
        id: "GV3-debit-note-08",
        kind: "sample",
        meta: {
          issueKey: "VCH-GV3-08",
          ref: "PBC-GV3-08",
          area: "Purchases",
          kind: "sample",
          title: "Debit note amount debited mismatch",
          sampleLines: [
            { id: "DN-01", docNumber: "DN-2026-09", date: "2026-09-15", amountMinor: 1620000 },
          ],
          status: "submitted",
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ["debit-note-09.pdf"],
        expected: { overall: "fail", codes: ["AMOUNT_MISMATCH"] },
        defect: "linked",
        tags: ["gap-v3"],
      },
      blobs: [
        {
          name: "debit-note-09.pdf",
          data: await makeLinesPdf([
            { text: "DEBIT NOTE", bold: true },
            { text: "Debit Note No: DN-2026-09" },
            { text: "Date: 15/09/2026" },
            { text: "To: Acme Trading Ltd" },
            { text: "Price adjustment on shipment #42" },
            { text: "Amount debited: 12,600.00", bold: true },
          ]),
        },
      ],
    });

    // GV3-title-date-09: schedule with "Prepayments schedule - 30.06.2026" vs request 2026-12-31 -> fail (WRONG_AS_AT)
    addCase({
      caseJson: {
        id: "GV3-title-date-09",
        kind: "schedule",
        meta: {
          issueKey: "VCH-GV3-09",
          ref: "PBC-GV3-09",
          area: "Prepayments",
          kind: "schedule",
          title: "Prepayments schedule with wrong title date",
          sampleLines: [],
          status: "submitted",
          schedule: { asAt: "2026-12-31", tbAmountMinor: 2000000 },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ["prepayments-jun.xlsx", "prepayments-dec-report.pdf"],
        expected: { overall: "fail", codes: ["WRONG_AS_AT"] },
        defect: "linked",
        tags: ["gap-v3"],
      },
      blobs: [
        {
          name: "prepayments-jun.xlsx",
          data: buildScheduleXlsx({
            title: "Prepayments schedule - 30.06.2026",
            headers: ["Description", "Closing Balance"],
            rows: [
              ["Annual Insurance", 12000],
              ["Office Rent", 8000],
            ],
            grandTotalLabel: "Total prepayments",
            grandTotalMinor: 2000000,
          }),
        },
        {
          name: "prepayments-dec-report.pdf",
          data: await makeLinesPdf([
            { text: "Acme Trading Ltd — Prepayments Summary Report", bold: true },
            { text: "As at 31 Dec 2026" },
            { text: "Run date: 05/01/2027" },
            { text: "Annual Insurance    12,000.00" },
            { text: "Office Rent          8,000.00" },
            { text: "Grand Total         20,000.00", bold: true },
          ]),
        },
      ],
    });
  }


  // --- gap-v4 cases (8 cases) ---
  {
    const makeLinesPdf = async (
      lines: { text: string; bold?: boolean; size?: number }[]
    ): Promise<Buffer> => {
      const { doc, font, bold } = await createDeterministicPdf();
      const page = doc.addPage([595, 842]);
      drawLines(page, lines, font, bold);
      return Buffer.from(await doc.save());
    };

    // 1. GV4-comparative-col-01: schedule with current-year first, prior-year second, Movement -> pass
    addCase({
      caseJson: {
        id: "GV4-comparative-col-01",
        kind: "schedule",
        meta: {
          issueKey: "VCH-GV4-01",
          ref: "PBC-GV4-01",
          area: "Cash",
          kind: "schedule",
          title: "Cash schedule with comparative prior-year column",
          sampleLines: [],
          status: "submitted",
          schedule: { asAt: "2026-12-31", tbAmountMinor: 4000000 },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ["cash-comparative.xlsx", "cash-report.pdf"],
        expected: { overall: "pass", codes: [] },
        defect: null,
        tags: ["gap-v4"],
      },
      blobs: [
        {
          name: "cash-comparative.xlsx",
          data: buildScheduleXlsx({
            title: "Cash Balance Schedule",
            asAtDisplay: "31/12/2026",
            headers: ["Account", "Balance 31.12.2026", "Balance 31.12.2025", "Movement"],
            rows: [
              ["Petty Cash", 15000, 10000, 5000],
              ["Operating Bank", 25000, 20000, 5000],
              ["Total", 40000, 30000, 10000],
            ],
          }),
        },
        {
          name: "cash-report.pdf",
          data: await makeLinesPdf([
            { text: "Acme Trading Ltd — Cash Balance Report", bold: true },
            { text: "As at 31 Dec 2026" },
            { text: "Run date: 05/01/2027" },
            { text: "Petty Cash       15,000.00" },
            { text: "Operating Bank   25,000.00" },
            { text: "Grand Total      40,000.00", bold: true },
          ]),
        },
      ],
    });

    // 2. GV4-ambiguous-cols-02: two undated amount columns matching neither TB -> review (SCHEDULE_COLUMN_UNCERTAIN)
    addCase({
      caseJson: {
        id: "GV4-ambiguous-cols-02",
        kind: "schedule",
        meta: {
          issueKey: "VCH-GV4-02",
          ref: "PBC-GV4-02",
          area: "Payables",
          kind: "schedule",
          title: "Schedule with two undated amount columns",
          sampleLines: [],
          status: "submitted",
          schedule: { asAt: "2026-12-31", tbAmountMinor: 3500000 },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ["payables-ambiguous.xlsx", "payables-report.pdf"],
        expected: { overall: "review", codes: ["SCHEDULE_COLUMN_UNCERTAIN"] },
        defect: null,
        tags: ["gap-v4"],
      },
      blobs: [
        {
          name: "payables-ambiguous.xlsx",
          data: buildScheduleXlsx({
            title: "Payables Schedule",
            asAtDisplay: "31/12/2026",
            headers: ["Vendor", "Balance A", "Balance B"],
            rows: [
              ["Alpha Supplies", 10000, 12000],
              ["Beta Logistics", 20000, 18000],
              ["Total", 30000, 30000],
            ],
          }),
        },
        {
          name: "payables-report.pdf",
          data: await makeLinesPdf([
            { text: "Acme Trading Ltd — Payables Report", bold: true },
            { text: "As at 31 Dec 2026" },
            { text: "Run date: 05/01/2027" },
            { text: "Alpha Supplies   15,000.00" },
            { text: "Beta Logistics   20,000.00" },
            { text: "Grand Total      35,000.00", bold: true },
          ]),
        },
      ],
    });

    // 3. GV4-spaced-docnum-03: invoice prints "INV 2026 0915" vs ledger "INV-2026-0915" -> pass
    addCase({
      caseJson: {
        id: "GV4-spaced-docnum-03",
        kind: "sample",
        meta: {
          issueKey: "VCH-GV4-03",
          ref: "PBC-GV4-03",
          area: "Purchases",
          kind: "sample",
          title: "Invoice with multi-spaced document number",
          sampleLines: [
            { id: "L-1", docNumber: "INV-2026-0915", date: "2026-09-15", amountMinor: 450000 },
          ],
          status: "submitted",
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ["inv-0915.pdf"],
        expected: { overall: "pass", codes: [] },
        defect: null,
        tags: ["gap-v4"],
      },
      blobs: [
        {
          name: "inv-0915.pdf",
          data: await makeLinesPdf([
            { text: "TAX INVOICE", bold: true },
            { text: "Invoice No: INV 2026 0915" },
            { text: "Invoice Date: 15/09/2026" },
            { text: "Bill To: Acme Trading Ltd" },
            { text: "Grand Total: 4,500.00", bold: true },
          ]),
        },
      ],
    });

    // 4. GV4-spaced-mismatch-04: invoice prints "INV 2026 0916" with wrong amount -> AMOUNT_MISMATCH
    addCase({
      caseJson: {
        id: "GV4-spaced-mismatch-04",
        kind: "sample",
        meta: {
          issueKey: "VCH-GV4-04",
          ref: "PBC-GV4-04",
          area: "Purchases",
          kind: "sample",
          title: "Spaced doc number with amount mismatch",
          sampleLines: [
            { id: "L-1", docNumber: "INV-2026-0916", date: "2026-09-16", amountMinor: 520000 },
          ],
          status: "submitted",
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ["inv-0916.pdf"],
        expected: { overall: "fail", codes: ["AMOUNT_MISMATCH"] },
        defect: "linked",
        tags: ["gap-v4"],
      },
      blobs: [
        {
          name: "inv-0916.pdf",
          data: await makeLinesPdf([
            { text: "TAX INVOICE", bold: true },
            { text: "Invoice No: INV 2026 0916" },
            { text: "Invoice Date: 16/09/2026" },
            { text: "Bill To: Acme Trading Ltd" },
            { text: "Grand Total: 4,900.00", bold: true },
          ]),
        },
      ],
    });

    // 5. GV4-lowercase-docnum-05: invoice prints "inv/2026/0917" vs ledger "INV-2026-0917" -> pass
    addCase({
      caseJson: {
        id: "GV4-lowercase-docnum-05",
        kind: "sample",
        meta: {
          issueKey: "VCH-GV4-05",
          ref: "PBC-GV4-05",
          area: "Purchases",
          kind: "sample",
          title: "Invoice with lowercase slash-separated document number",
          sampleLines: [
            { id: "L-1", docNumber: "INV-2026-0917", date: "2026-09-17", amountMinor: 610000 },
          ],
          status: "submitted",
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ["inv-0917.pdf"],
        expected: { overall: "pass", codes: [] },
        defect: null,
        tags: ["gap-v4"],
      },
      blobs: [
        {
          name: "inv-0917.pdf",
          data: await makeLinesPdf([
            { text: "COMMERCIAL INVOICE", bold: true },
            { text: "Reference: inv/2026/0917" },
            { text: "Date: 17/09/2026" },
            { text: "Bill To: Acme Trading Ltd" },
            { text: "Total Payable: 6,100.00", bold: true },
          ]),
        },
      ],
    });

    // 6. GV4-possible-match-06: readable unmatched file holding line amount -> review (POSSIBLE_MATCH)
    addCase({
      caseJson: {
        id: "GV4-possible-match-06",
        kind: "sample",
        meta: {
          issueKey: "VCH-GV4-06",
          ref: "PBC-GV4-06",
          area: "Purchases",
          kind: "sample",
          title: "Unmatched readable invoice with matching amount",
          sampleLines: [
            { id: "L-1", docNumber: "INV-2026-0918", date: "2026-09-18", amountMinor: 785000 },
          ],
          status: "submitted",
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ["supplier-bill.pdf"],
        expected: { overall: "review", codes: ["POSSIBLE_MATCH"] },
        defect: null,
        tags: ["gap-v4"],
      },
      blobs: [
        {
          name: "supplier-bill.pdf",
          data: await makeLinesPdf([
            { text: "COMMERCIAL INVOICE", bold: true },
            { text: "Supplier: Northwind Trading" },
            { text: "Date: 01/10/2026" },
            { text: "Bill To: Acme Trading Ltd" },
            { text: "Grand Total: 7,850.00", bold: true },
          ]),
        },
      ],
    });

    // 7. GV4-short-year-pass-07: bank statement "01-DEC-26 TO 31-DEC-26" -> pass
    addCase({
      caseJson: {
        id: "GV4-short-year-pass-07",
        kind: "document",
        meta: {
          issueKey: "VCH-GV4-07",
          ref: "PBC-GV4-07",
          area: "Cash",
          kind: "document",
          title: "December bank statement with 2-digit year range",
          sampleLines: [],
          status: "submitted",
          document: {
            entityName: "Acme Trading Ltd",
            accountRef: "4471",
            periodStart: "2026-12-01",
            periodEnd: "2026-12-31",
            monthly: false,
          },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ["dec-26-statement.pdf"],
        expected: { overall: "pass", codes: [] },
        defect: null,
        tags: ["gap-v4"],
      },
      blobs: [
        {
          name: "dec-26-statement.pdf",
          data: await makeLinesPdf([
            { text: "Harbour Commercial Bank", bold: true },
            { text: "Account Holder: Acme Trading Ltd" },
            { text: "Account Number: 100234471" },
            { text: "01-DEC-26 TO 31-DEC-26" },
            { text: "Opening Balance: 100,000.00" },
            { text: "Closing Balance: 125,000.00" },
            { text: "Page 1 of 1" },
          ]),
        },
      ],
    });

    // 8. GV4-short-year-short-08: bank statement "01-DEC-26 TO 20-DEC-26" -> fail (PERIOD_SHORT)
    addCase({
      caseJson: {
        id: "GV4-short-year-short-08",
        kind: "document",
        meta: {
          issueKey: "VCH-GV4-08",
          ref: "PBC-GV4-08",
          area: "Cash",
          kind: "document",
          title: "Short December bank statement with 2-digit year range",
          sampleLines: [],
          status: "submitted",
          document: {
            entityName: "Acme Trading Ltd",
            accountRef: "4471",
            periodStart: "2026-12-01",
            periodEnd: "2026-12-31",
            monthly: false,
          },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ["dec-26-short.pdf"],
        expected: { overall: "fail", codes: ["PERIOD_SHORT"] },
        defect: "complete",
        tags: ["gap-v4"],
      },
      blobs: [
        {
          name: "dec-26-short.pdf",
          data: await makeLinesPdf([
            { text: "Harbour Commercial Bank", bold: true },
            { text: "Account Holder: Acme Trading Ltd" },
            { text: "Account Number: 100234471" },
            { text: "01-DEC-26 TO 20-DEC-26" },
            { text: "Opening Balance: 100,000.00" },
            { text: "Closing Balance: 118,000.00" },
            { text: "Page 1 of 1" },
          ]),
        },
      ],
    });
  }


  // --- Held-out v5 gap cases (9 cases, tagged "gap-v5") ---
  {
    const makeLinesPdf = async (
      lines: { text: string; bold?: boolean; size?: number }[]
    ): Promise<Buffer> => {
      const { doc, font, bold } = await createDeterministicPdf();
      const page = doc.addPage([595, 842]);
      drawLines(page, lines, font, bold);
      return Buffer.from(await doc.save());
    };
    const makeMultiPageLinesPdf = async (
      pageLinesList: { text: string; bold?: boolean; size?: number }[][]
    ): Promise<Buffer> => {
      const { doc, font, bold } = await createDeterministicPdf();
      for (const lines of pageLinesList) {
        const page = doc.addPage([595, 842]);
        drawLines(page, lines, font, bold);
      }
      return Buffer.from(await doc.save());
    };
    const makeAoaXlsx = (rows: (string | number | null)[][]): Buffer => {
      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.aoa_to_sheet(rows);
      XLSX.utils.book_append_sheet(wb, ws, "Sheet1");
      return Buffer.from(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }));
    };

    // 1. GV5-thousands-pass-01: schedule in BDT '000 tying to TB/report -> pass
    addCase({
      caseJson: {
        id: "GV5-thousands-pass-01",
        kind: "schedule",
        meta: {
          issueKey: "VCH-GV5-01",
          ref: "PBC-GV5-01",
          area: "Security Deposits",
          kind: "schedule",
          title: "Security deposits schedule in BDT '000",
          sampleLines: [],
          status: "submitted",
          schedule: { asAt: "2026-12-31", tbAmountMinor: 2150000000 },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ["deposits-000.xlsx", "deposits-report.pdf"],
        expected: { overall: "pass", codes: [] },
        defect: null,
        tags: ["gap-v5"],
      },
      blobs: [
        {
          name: "deposits-000.xlsx",
          data: makeAoaXlsx([
            ["Security Deposits Schedule (Amounts in BDT '000)"],
            ["As at", "31 Dec 2026"],
            ["Description", "Amount"],
            ["Office lease deposit", 12500],
            ["Warehouse lease deposit", 9000],
            ["Total", 21500],
          ]),
        },
        {
          name: "deposits-report.pdf",
          data: await makeLinesPdf([
            { text: "Acme Trading Ltd — Security Deposits Report", bold: true },
            { text: "As at 31 Dec 2026" },
            { text: "Run date: 05/01/2027" },
            { text: "Office lease deposit       12,500,000.00" },
            { text: "Warehouse lease deposit     9,000,000.00" },
            { text: "Grand Total                21,500,000.00", bold: true },
          ]),
        },
      ],
    });

    // 2. GV5-units-uncertain-02: same schedule WITHOUT units label -> review (SCHEDULE_UNITS_UNCERTAIN)
    addCase({
      caseJson: {
        id: "GV5-units-uncertain-02",
        kind: "schedule",
        meta: {
          issueKey: "VCH-GV5-02",
          ref: "PBC-GV5-02",
          area: "Security Deposits",
          kind: "schedule",
          title: "Security deposits schedule missing thousands label",
          sampleLines: [],
          status: "submitted",
          schedule: { asAt: "2026-12-31", tbAmountMinor: 2150000000 },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ["deposits-unlabeled.xlsx", "deposits-report.pdf"],
        expected: { overall: "review", codes: ["SCHEDULE_UNITS_UNCERTAIN"] },
        defect: null,
        tags: ["gap-v5"],
      },
      blobs: [
        {
          name: "deposits-unlabeled.xlsx",
          data: makeAoaXlsx([
            ["Security Deposits Schedule"],
            ["As at", "31 Dec 2026"],
            ["Description", "Amount"],
            ["Office lease deposit", 12500],
            ["Warehouse lease deposit", 9000],
            ["Total", 21500],
          ]),
        },
        {
          name: "deposits-report.pdf",
          data: await makeLinesPdf([
            { text: "Acme Trading Ltd — Security Deposits Report", bold: true },
            { text: "As at 31 Dec 2026" },
            { text: "Run date: 05/01/2027" },
            { text: "Office lease deposit       12,500,000.00" },
            { text: "Warehouse lease deposit     9,000,000.00" },
            { text: "Grand Total                21,500,000.00", bold: true },
          ]),
        },
      ],
    });

    // 3. GV5-page-slash-missing-03: bank statement with 1/3 and 3/3 only -> fail (PAGES_MISSING)
    addCase({
      caseJson: {
        id: "GV5-page-slash-missing-03",
        kind: "document",
        meta: {
          issueKey: "VCH-GV5-03",
          ref: "PBC-GV5-03",
          area: "Cash",
          kind: "document",
          title: "Bank statement with compact 1/3 and 3/3 page markers",
          sampleLines: [],
          status: "submitted",
          document: {
            entityName: "Acme Trading Ltd",
            accountRef: "4471",
            periodStart: "2026-12-01",
            periodEnd: "2026-12-31",
            monthly: false,
          },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ["bank-stmt-missing-p2.pdf"],
        expected: { overall: "fail", codes: ["PAGES_MISSING"] },
        defect: "complete",
        tags: ["gap-v5"],
      },
      blobs: [
        {
          name: "bank-stmt-missing-p2.pdf",
          data: await makeMultiPageLinesPdf([
            [
              { text: "Harbour Commercial Bank", bold: true },
              { text: "Account Holder: Acme Trading Ltd" },
              { text: "Account Number: 100234471" },
              { text: "Statement Period: 01/12/2026 to 31/12/2026" },
              { text: "Opening Balance: 100,000.00" },
              { text: "Page 1/3" },
            ],
            [
              { text: "Harbour Commercial Bank", bold: true },
              { text: "Account Holder: Acme Trading Ltd" },
              { text: "Account Number: 100234471" },
              { text: "Closing Balance: 125,000.00" },
              { text: "Page 3/3" },
            ],
          ]),
        },
      ],
    });

    // 4. GV5-total-first-pass-04: total row above detail rows, clean -> pass
    addCase({
      caseJson: {
        id: "GV5-total-first-pass-04",
        kind: "schedule",
        meta: {
          issueKey: "VCH-GV5-04",
          ref: "PBC-GV5-04",
          area: "Security Deposits",
          kind: "schedule",
          title: "Security deposits schedule with total row above details",
          sampleLines: [],
          status: "submitted",
          schedule: { asAt: "2026-12-31", tbAmountMinor: 5000000 },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ["deposits-total-first.xlsx", "deposits-report.pdf"],
        expected: { overall: "pass", codes: [] },
        defect: null,
        tags: ["gap-v5"],
      },
      blobs: [
        {
          name: "deposits-total-first.xlsx",
          data: makeAoaXlsx([
            ["Security Deposits Schedule"],
            ["As at", "31 Dec 2026"],
            ["Description", "Amount"],
            ["Total security deposits", 50000],
            ["Office lease", 30000],
            ["Warehouse lease", 20000],
          ]),
        },
        {
          name: "deposits-report.pdf",
          data: await makeLinesPdf([
            { text: "Acme Trading Ltd — Security Deposits Report", bold: true },
            { text: "As at 31 Dec 2026" },
            { text: "Run date: 05/01/2027" },
            { text: "Office lease         30,000.00" },
            { text: "Warehouse lease      20,000.00" },
            { text: "Grand Total          50,000.00", bold: true },
          ]),
        },
      ],
    });

    // 5. GV5-total-first-blank-05: total row above detail rows with blank detail amount -> fail (BLANK_AMOUNTS)
    addCase({
      caseJson: {
        id: "GV5-total-first-blank-05",
        kind: "schedule",
        meta: {
          issueKey: "VCH-GV5-05",
          ref: "PBC-GV5-05",
          area: "Security Deposits",
          kind: "schedule",
          title: "Security deposits schedule with total row above details and blank row",
          sampleLines: [],
          status: "submitted",
          schedule: { asAt: "2026-12-31", tbAmountMinor: 5000000 },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ["deposits-total-first-blank.xlsx", "deposits-report.pdf"],
        expected: { overall: "fail", codes: ["BLANK_AMOUNTS"] },
        defect: "complete",
        tags: ["gap-v5"],
      },
      blobs: [
        {
          name: "deposits-total-first-blank.xlsx",
          data: makeAoaXlsx([
            ["Security Deposits Schedule"],
            ["As at", "31 Dec 2026"],
            ["Description", "Amount"],
            ["Total security deposits", 50000],
            ["Office lease", 30000],
            ["Warehouse lease", ""],
            ["Utility deposit", 20000],
          ]),
        },
        {
          name: "deposits-report.pdf",
          data: await makeLinesPdf([
            { text: "Acme Trading Ltd — Security Deposits Report", bold: true },
            { text: "As at 31 Dec 2026" },
            { text: "Run date: 05/01/2027" },
            { text: "Office lease         30,000.00" },
            { text: "Warehouse lease          0.00" },
            { text: "Utility deposit      20,000.00" },
            { text: "Grand Total          50,000.00", bold: true },
          ]),
        },
      ],
    });

    // 6. GV5-xlsx-report-only-06: XLSX ledger export with Report + Run date uploaded alone -> fail (NO_SCHEDULE)
    addCase({
      caseJson: {
        id: "GV5-xlsx-report-only-06",
        kind: "schedule",
        meta: {
          issueKey: "VCH-GV5-06",
          ref: "PBC-GV5-06",
          area: "General Ledger",
          kind: "schedule",
          title: "XLSX GL report uploaded without schedule",
          sampleLines: [],
          status: "submitted",
          schedule: { asAt: "2026-12-31", tbAmountMinor: 6850000 },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ["gl-balances-export.xlsx"],
        expected: { overall: "fail", codes: ["NO_SCHEDULE"] },
        defect: "source",
        tags: ["gap-v5"],
      },
      blobs: [
        {
          name: "gl-balances-export.xlsx",
          data: makeAoaXlsx([
            ["Report", "General Ledger Balances"],
            ["As at", "31 Dec 2026"],
            ["Run date", "05 Jan 2027"],
            ["Account", "Balance"],
            ["Trade Receivables", 68500],
            ["Total", 68500],
          ]),
        },
      ],
    });

    // 7. GV5-credit-memo-pass-07: credit memo with Credit amount Cr against negative ledger -> pass
    addCase({
      caseJson: {
        id: "GV5-credit-memo-pass-07",
        kind: "sample",
        meta: {
          issueKey: "VCH-GV5-07",
          ref: "PBC-GV5-07",
          area: "Sales Returns",
          kind: "sample",
          title: "Credit memo against negative ledger entry",
          sampleLines: [
            { id: "CM-01", docNumber: "CN-2026-0041", date: "2026-10-12", amountMinor: -150000 },
          ],
          status: "submitted",
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ["credit-memo-0041.pdf"],
        expected: { overall: "pass", codes: [] },
        defect: null,
        tags: ["gap-v5"],
      },
      blobs: [
        {
          name: "credit-memo-0041.pdf",
          data: await makeLinesPdf([
            { text: "CREDIT MEMO", bold: true },
            { text: "Credit Note No: CN-2026-0041" },
            { text: "Date: 12/10/2026" },
            { text: "Customer: Delta Retail Ltd" },
            { text: "Returned goods adjustment" },
            { text: "Credit amount 1,500.00 Cr", bold: true },
          ]),
        },
      ],
    });

    // 8. GV5-net-value-mismatch-08: invoice with Net value differing from ledger -> fail (AMOUNT_MISMATCH)
    addCase({
      caseJson: {
        id: "GV5-net-value-mismatch-08",
        kind: "sample",
        meta: {
          issueKey: "VCH-GV5-08",
          ref: "PBC-GV5-08",
          area: "Purchases",
          kind: "sample",
          title: "Invoice with Net value mismatch",
          sampleLines: [
            { id: "NV-01", docNumber: "INV-2026-0881", date: "2026-11-05", amountMinor: 12450000 },
          ],
          status: "submitted",
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ["invoice-0881.pdf"],
        expected: { overall: "fail", codes: ["AMOUNT_MISMATCH"] },
        defect: "linked",
        tags: ["gap-v5"],
      },
      blobs: [
        {
          name: "invoice-0881.pdf",
          data: await makeLinesPdf([
            { text: "TAX INVOICE", bold: true },
            { text: "Invoice No: INV-2026-0881" },
            { text: "Date: 05/11/2026" },
            { text: "Supplier: Eastern Industrial Co" },
            { text: "Net value 1,42,500.00", bold: true },
          ]),
        },
      ],
    });

    // 9. GV5-balance-dr-report-09: schedule + report with "Balance 68,500.00 Dr" -> pass
    addCase({
      caseJson: {
        id: "GV5-balance-dr-report-09",
        kind: "schedule",
        meta: {
          issueKey: "VCH-GV5-09",
          ref: "PBC-GV5-09",
          area: "Receivables",
          kind: "schedule",
          title: "Receivables schedule with Balance Dr report",
          sampleLines: [],
          status: "submitted",
          schedule: { asAt: "2026-12-31", tbAmountMinor: 6850000 },
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ["receivables-sched.xlsx", "receivables-balance-report.pdf"],
        expected: { overall: "pass", codes: [] },
        defect: null,
        tags: ["gap-v5"],
      },
      blobs: [
        {
          name: "receivables-sched.xlsx",
          data: makeAoaXlsx([
            ["Trade Receivables Schedule"],
            ["As at", "31 Dec 2026"],
            ["Customer", "Amount"],
            ["Alpha Ltd", 40000],
            ["Beta Ltd", 28500],
            ["Total", 68500],
          ]),
        },
        {
          name: "receivables-balance-report.pdf",
          data: await makeLinesPdf([
            { text: "Acme Trading Ltd — Receivables Ledger Report", bold: true },
            { text: "As at 31 Dec 2026" },
            { text: "Run date: 05/01/2027" },
            { text: "Alpha Ltd           40,000.00 Dr" },
            { text: "Beta Ltd            28,500.00 Dr" },
            { text: "Balance             68,500.00 Dr", bold: true },
          ]),
        },
      ],
    });

    // 10. GV5-regress-ddmm-10: clean statement with dd/mm transaction rows (04/12, 10/12, 17/12) and no page markers -> pass
    addCase({
      caseJson: {
        id: "GV5-regress-ddmm-10",
        kind: "document",
        meta: {
          issueKey: "VCH-GV5-10",
          ref: "PBC-GV5-10",
          area: "Cash",
          kind: "document",
          title: "Bank statement with dd/mm transaction dates and no page markers",
          sampleLines: [],
          status: "submitted",
          document: {
            entityName: "Acme Trading Ltd",
            accountRef: "4471",
            periodStart: "2026-12-01",
            periodEnd: "2026-12-31",
            monthly: false,
          },
        },
        settings: { ...DEFAULT_SETTINGS, currency: "BDT" },
        files: ["bank-stmt-ddmm.pdf"],
        expected: { overall: "pass", codes: [] },
        defect: null,
        tags: ["gap-v5"],
      },
      blobs: [
        {
          name: "bank-stmt-ddmm.pdf",
          data: await makeLinesPdf([
            { text: "Harbour Commercial Bank", bold: true },
            { text: "Bank Statement", bold: true },
            { text: "Account Holder: Acme Trading Ltd" },
            { text: "Account No: 1234564471" },
            { text: "Statement Period: 01/12/2026 to 31/12/2026" },
            { text: "04/12  transfer ref 103        50,000.00" },
            { text: "10/12  supplier payment        25,000.00" },
            { text: "17/12  customer receipt        80,000.00" },
            { text: "Closing Balance: 105,000.00", bold: true },
          ]),
        },
      ],
    });


  // =========================================================================
  // Gap-v6 cases (10 cases: foreign currency, columnar statements, apostrophe
  // dates, next-line TOTAL BDT, single currency-marked amounts, grouped blank
  // schedules, strict POSSIBLE_MATCH)
  // =========================================================================
    // 1. GV6-foreign-currency-01: USD invoice vs BDT ledger -> review (FOREIGN_CURRENCY), not AMOUNT_MISMATCH
    addCase({
      caseJson: {
        id: "GV6-foreign-currency-01",
        kind: "sample",
        meta: {
          issueKey: "VCH-GV6-01",
          ref: "PBC-GV6-01",
          area: "Purchases",
          kind: "sample",
          title: "Foreign currency invoice (USD vs BDT ledger)",
          sampleLines: [
            { id: "L-1", docNumber: "INV-FX-2026-01", date: "2026-09-14", amountMinor: 29375000 },
          ],
          status: "submitted",
        },
        settings: { ...DEFAULT_SETTINGS, currency: "BDT" },
        files: ["usd-invoice.pdf"],
        expected: { overall: "review", codes: ["FOREIGN_CURRENCY"] },
        defect: null,
        tags: ["gap-v6"],
      },
      blobs: [
        {
          name: "usd-invoice.pdf",
          data: await makeLinesPdf([
            { text: "COMMERCIAL INVOICE", bold: true },
            { text: "Invoice No: INV-FX-2026-01" },
            { text: "Date: 14/09/2026" },
            { text: "Bill To: Acme Trading Ltd" },
            { text: "Total amount USD 2,500.00", bold: true },
          ]),
        },
      ],
    });

    // 2. GV6-columnar-pass-02: columnar bank statement header -> pass
    addCase({
      caseJson: {
        id: "GV6-columnar-pass-02",
        kind: "document",
        meta: {
          issueKey: "VCH-GV6-02",
          ref: "PBC-GV6-02",
          area: "Cash",
          kind: "document",
          title: "Columnar statement header clean",
          sampleLines: [],
          document: {
            entityName: "Acme Trading Ltd",
            accountRef: "8812",
            periodStart: "2026-12-01",
            periodEnd: "2026-12-31",
            monthly: false,
          },
          status: "submitted",
        },
        settings: { ...DEFAULT_SETTINGS, currency: "BDT" },
        files: ["stmt-columnar-clean.pdf"],
        expected: { overall: "pass", codes: [] },
        defect: null,
        tags: ["gap-v6"],
      },
      blobs: [
        {
          name: "stmt-columnar-clean.pdf",
          data: await makeLinesPdf([
            { text: "Eastern Commercial Bank", bold: true },
            { text: "Bank Statement", bold: true },
            { text: "Account Holder: Acme Trading Ltd" },
            { text: "Branch | Account | Currency | From | To", bold: true },
            { text: "Dhanmondi  CD-8812  BDT  01/12/2026  31/12/2026" },
            { text: "Opening Balance: 150,000.00" },
            { text: "Closing Balance: 185,000.00", bold: true },
          ]),
        },
      ],
    });

    // 3. GV6-columnar-short-03: columnar header with short From/To -> PERIOD_SHORT
    addCase({
      caseJson: {
        id: "GV6-columnar-short-03",
        kind: "document",
        meta: {
          issueKey: "VCH-GV6-03",
          ref: "PBC-GV6-03",
          area: "Cash",
          kind: "document",
          title: "Columnar statement header short period",
          sampleLines: [],
          document: {
            entityName: "Acme Trading Ltd",
            accountRef: "8812",
            periodStart: "2026-12-01",
            periodEnd: "2026-12-31",
            monthly: false,
          },
          status: "submitted",
        },
        settings: { ...DEFAULT_SETTINGS, currency: "BDT" },
        files: ["stmt-columnar-short.pdf"],
        expected: { overall: "fail", codes: ["PERIOD_SHORT"] },
        defect: "complete",
        tags: ["gap-v6"],
      },
      blobs: [
        {
          name: "stmt-columnar-short.pdf",
          data: await makeLinesPdf([
            { text: "Eastern Commercial Bank", bold: true },
            { text: "Bank Statement", bold: true },
            { text: "Account Holder: Acme Trading Ltd" },
            { text: "Branch | Account | Currency | From | To", bold: true },
            { text: "Dhanmondi  CD-8812  BDT  01/12/2026  20/12/2026" },
            { text: "Opening Balance: 150,000.00" },
            { text: "Closing Balance: 162,000.00", bold: true },
          ]),
        },
      ],
    });

    // 4. GV6-columnar-wrong-acct-04: columnar header with wrong account CD-8128 vs 8812 -> WRONG_ACCOUNT
    addCase({
      caseJson: {
        id: "GV6-columnar-wrong-acct-04",
        kind: "document",
        meta: {
          issueKey: "VCH-GV6-04",
          ref: "PBC-GV6-04",
          area: "Cash",
          kind: "document",
          title: "Columnar statement header wrong account",
          sampleLines: [],
          document: {
            entityName: "Acme Trading Ltd",
            accountRef: "8812",
            periodStart: "2026-12-01",
            periodEnd: "2026-12-31",
            monthly: false,
          },
          status: "submitted",
        },
        settings: { ...DEFAULT_SETTINGS, currency: "BDT" },
        files: ["stmt-columnar-wrong-acct.pdf"],
        expected: { overall: "fail", codes: ["WRONG_ACCOUNT"] },
        defect: "linked",
        tags: ["gap-v6"],
      },
      blobs: [
        {
          name: "stmt-columnar-wrong-acct.pdf",
          data: await makeLinesPdf([
            { text: "Eastern Commercial Bank", bold: true },
            { text: "Bank Statement", bold: true },
            { text: "Account Holder: Acme Trading Ltd" },
            { text: "Branch | Account | Currency | From | To", bold: true },
            { text: "Dhanmondi  CD-8128  BDT  01/12/2026  31/12/2026" },
            { text: "Opening Balance: 150,000.00" },
            { text: "Closing Balance: 185,000.00", bold: true },
          ]),
        },
      ],
    });

    // 5. GV6-apostrophe-date-05: invoice dated "5th Jan '26" vs ledger 2026-01-05 -> pass
    addCase({
      caseJson: {
        id: "GV6-apostrophe-date-05",
        kind: "sample",
        meta: {
          issueKey: "VCH-GV6-05",
          ref: "PBC-GV6-05",
          area: "Purchases",
          kind: "sample",
          title: "Invoice with apostrophe 2-digit year",
          sampleLines: [
            { id: "L-1", docNumber: "INV-2026-0105", date: "2026-01-05", amountMinor: 4200000 },
          ],
          status: "submitted",
        },
        settings: { ...DEFAULT_SETTINGS, currency: "BDT" },
        files: ["inv-apostrophe-date.pdf"],
        expected: { overall: "pass", codes: [] },
        defect: null,
        tags: ["gap-v6"],
      },
      blobs: [
        {
          name: "inv-apostrophe-date.pdf",
          data: await makeLinesPdf([
            { text: "TAX INVOICE", bold: true },
            { text: "Invoice No: INV-2026-0105" },
            { text: "Date: 5th Jan '26" },
            { text: "Bill To: Acme Trading Ltd" },
            { text: "Grand Total: BDT 42,000.00", bold: true },
          ]),
        },
      ],
    });

    // 6. GV6-total-nextline-06: "TOTAL BDT" with amount on next line differing from ledger -> AMOUNT_MISMATCH
    addCase({
      caseJson: {
        id: "GV6-total-nextline-06",
        kind: "sample",
        meta: {
          issueKey: "VCH-GV6-06",
          ref: "PBC-GV6-06",
          area: "Purchases",
          kind: "sample",
          title: "Next-line TOTAL BDT mismatch",
          sampleLines: [
            { id: "L-1", docNumber: "INV-2026-0606", date: "2026-06-18", amountMinor: 3250000 },
          ],
          status: "submitted",
        },
        settings: { ...DEFAULT_SETTINGS, currency: "BDT" },
        files: ["inv-total-nextline.pdf"],
        expected: { overall: "fail", codes: ["AMOUNT_MISMATCH"] },
        defect: "linked",
        tags: ["gap-v6"],
      },
      blobs: [
        {
          name: "inv-total-nextline.pdf",
          data: await makeLinesPdf([
            { text: "TAX INVOICE", bold: true },
            { text: "Invoice No: INV-2026-0606" },
            { text: "Date: 18/06/2026" },
            { text: "Bill To: Acme Trading Ltd" },
            { text: "TOTAL BDT", bold: true },
            { text: "23,500.00", bold: true },
          ]),
        },
      ],
    });

    // 7. GV6-single-currency-pass-07: unlabelled single currency-marked "Tk 2,35,000" matching ledger -> pass
    addCase({
      caseJson: {
        id: "GV6-single-currency-pass-07",
        kind: "sample",
        meta: {
          issueKey: "VCH-GV6-07",
          ref: "PBC-GV6-07",
          area: "Purchases",
          kind: "sample",
          title: "Unlabelled single currency-marked amount match",
          sampleLines: [
            { id: "L-1", docNumber: "CM-2026-0707", date: "2026-07-10", amountMinor: 23500000 },
          ],
          status: "submitted",
        },
        settings: { ...DEFAULT_SETTINGS, currency: "BDT" },
        files: ["memo-single-curr-pass.pdf"],
        expected: { overall: "pass", codes: [] },
        defect: null,
        tags: ["gap-v6"],
      },
      blobs: [
        {
          name: "memo-single-curr-pass.pdf",
          data: await makeLinesPdf([
            { text: "CASH MEMO", bold: true },
            { text: "Memo No: CM-2026-0707" },
            { text: "Date: 10/07/2026" },
            { text: "Office renovation works" },
            { text: "Tk 2,35,000", bold: true },
          ]),
        },
      ],
    });

    // 8. GV6-single-currency-fail-08: unlabelled single currency-marked "Tk 23,500" vs ledger 32,500 -> AMOUNT_MISMATCH
    addCase({
      caseJson: {
        id: "GV6-single-currency-fail-08",
        kind: "sample",
        meta: {
          issueKey: "VCH-GV6-08",
          ref: "PBC-GV6-08",
          area: "Purchases",
          kind: "sample",
          title: "Unlabelled single currency-marked amount mismatch",
          sampleLines: [
            { id: "L-1", docNumber: "CM-2026-0808", date: "2026-08-12", amountMinor: 3250000 },
          ],
          status: "submitted",
        },
        settings: { ...DEFAULT_SETTINGS, currency: "BDT" },
        files: ["memo-single-curr-fail.pdf"],
        expected: { overall: "fail", codes: ["AMOUNT_MISMATCH"] },
        defect: "linked",
        tags: ["gap-v6"],
      },
      blobs: [
        {
          name: "memo-single-curr-fail.pdf",
          data: await makeLinesPdf([
            { text: "CASH MEMO", bold: true },
            { text: "Memo No: CM-2026-0808" },
            { text: "Date: 12/08/2026" },
            { text: "Courier and dispatch services" },
            { text: "Tk 23,500", bold: true },
          ]),
        },
      ],
    });

    // 9. GV6-grouped-blank-09: grouped schedule with continuation row (empty customer cell, order ref, blank amount) -> BLANK_AMOUNTS
    addCase({
      caseJson: {
        id: "GV6-grouped-blank-09",
        kind: "schedule",
        meta: {
          issueKey: "VCH-GV6-09",
          ref: "PBC-GV6-09",
          area: "Receivables",
          kind: "schedule",
          title: "Grouped AR schedule with blank continuation row",
          sampleLines: [],
          schedule: {
            asAt: "2026-12-31",
            tbAmountMinor: 10000000,
          },
          status: "submitted",
        },
        settings: { ...DEFAULT_SETTINGS },
        files: ["grouped-ar-schedule.xlsx", "ar-system-report.pdf"],
        expected: { overall: "fail", codes: ["BLANK_AMOUNTS"] },
        defect: "complete",
        tags: ["gap-v6"],
      },
      blobs: [
        {
          name: "grouped-ar-schedule.xlsx",
          data: makeAoaXlsx([
            ["Acme Trading Ltd — Trade Receivables Schedule"],
            ["As at", "31 Dec 2026"],
            [],
            ["Customer", "Order Ref", "Amount"],
            ["Alpha Corp", "ORD-101", 60000],
            ["", "ORD-102", ""],
            ["Beta Ltd", "ORD-103", 40000],
            ["Grand Total", "", 100000],
          ]),
        },
        {
          name: "ar-system-report.pdf",
          data: await makeLinesPdf([
            { text: "Report: Accounts Receivable Summary Report", bold: true },
            { text: "Entity: Acme Trading Ltd" },
            { text: "As at: 31 Dec 2026" },
            { text: "Run date: 05 Jan 2027" },
            { text: "Alpha Corp (ORD-101)    60,000.00" },
            { text: "Alpha Corp (ORD-102)         0.00" },
            { text: "Beta Ltd (ORD-103)      40,000.00" },
            { text: "Grand Total: 100,000.00", bold: true },
          ]),
        },
      ],
    });

    // 10. GV6-diff-docnum-missing-10: missing ZS-0612 & ZS-0712 with uploaded ZS-0812 having same fixed fee -> MISSING_LINES (not POSSIBLE_MATCH)
    addCase({
      caseJson: {
        id: "GV6-diff-docnum-missing-10",
        kind: "sample",
        meta: {
          issueKey: "VCH-GV6-10",
          ref: "PBC-GV6-10",
          area: "Operating Expenses",
          kind: "sample",
          title: "Wrong month invoice with same fixed fee stays MISSING_LINES",
          sampleLines: [
            { id: "L-1", docNumber: "ZS-0612", date: "2026-06-12", amountMinor: 4500000 },
            { id: "L-2", docNumber: "ZS-0712", date: "2026-07-12", amountMinor: 4500000 },
          ],
          status: "submitted",
        },
        settings: { ...DEFAULT_SETTINGS, currency: "BDT" },
        files: ["zs-0812.pdf"],
        expected: { overall: "fail", codes: ["MISSING_LINES"] },
        defect: "complete",
        tags: ["gap-v6"],
      },
      blobs: [
        {
          name: "zs-0812.pdf",
          data: await makeLinesPdf([
            { text: "MONTHLY RETAINER INVOICE", bold: true },
            { text: "Invoice No: ZS-0812" },
            { text: "Date: 12/08/2026" },
            { text: "Bill To: Acme Trading Ltd" },
            { text: "Grand Total: BDT 45,000.00", bold: true },
          ]),
        },
      ],
    });
  }

  // Write all cases deterministically
  const written: EvalCaseJson[] = [];
  for (const entry of cases) {
    const dir = resolve(evalCasesDir, entry.caseJson.id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(resolve(dir, 'case.json'), JSON.stringify(entry.caseJson, null, 2) + '\n');
    for (const blob of entry.blobs) {
      writeFileSync(resolve(dir, blob.name), blob.data);
    }
    written.push(entry.caseJson);
  }

  return written;
}
