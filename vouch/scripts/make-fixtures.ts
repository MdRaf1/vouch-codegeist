import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument, StandardFonts, type PDFFont, type PDFPage } from 'pdf-lib';
import {
  buildDemoScheduleAndStatementFixtures,
  generateAllEvalCases,
} from './evalCases.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');
const fixturesDir = resolve(rootDir, 'test/fixtures');
const genDir = resolve(fixturesDir, 'gen');
const evalCasesDir = resolve(rootDir, 'eval/cases');
const demoDir = resolve(rootDir, 'src/demo');

const FIXED_DATE = new Date('2026-01-01T00:00:00Z');

type Layout = 'A' | 'B' | 'C';

interface InvoiceSpec {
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

interface ExpectedDocLabel {
  pages: number[];
  docNumber: string | null;
  date: string | null;
  amountMinor: number | null;
  unreadable: boolean;
}

function formatMoney(minor: number): string {
  const neg = minor < 0;
  const abs = Math.abs(minor);
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, '0');
  const formatted = `${whole.toLocaleString('en-US')}.${frac}`;
  return neg ? `(${formatted})` : formatted;
}

async function createDeterministicPdf(): Promise<{ doc: PDFDocument; font: PDFFont; bold: PDFFont }> {
  const doc = await PDFDocument.create();
  doc.setCreationDate(FIXED_DATE);
  doc.setModificationDate(FIXED_DATE);
  doc.setProducer('Vouch Fixture Generator');
  doc.setCreator('Vouch Fixture Generator');
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  return { doc, font, bold };
}

function drawLines(
  page: PDFPage,
  lines: { text: string; bold?: boolean; size?: number }[],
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

function buildLayoutALines(spec: InvoiceSpec): { text: string; bold?: boolean; size?: number }[] {
  const isPurchase = spec.kind === 'purchase';
  const isCredit = spec.kind === 'credit';
  const issuer = isPurchase ? spec.counterparty.toUpperCase() : 'ACME TRADING LTD';
  const partyLabel = isPurchase ? 'Bill To: Acme Trading Ltd, 18 Commerce Street, London' : `Bill To: ${spec.counterparty}`;
  const heading = isCredit ? 'CREDIT NOTE' : 'COMMERCIAL INVOICE';
  const numberLabel = isCredit ? `Credit Note No.: ${spec.docNumber}` : `INVOICE No.: ${spec.docNumber}`;

  return [
    { text: issuer, bold: true, size: 13 },
    { text: heading, bold: true, size: 12 },
    { text: numberLabel, bold: true },
    { text: `Invoice Date: ${spec.dateDisplay}` },
    { text: `Due Date: ${spec.dueDateDisplay}` },
    { text: partyLabel },
    { text: `Audit Reference: ${spec.id} | Currency: USD | Terms: Net 30 Days` },
    { text: '--------------------------------------------------------------------------' },
    { text: 'Description | Qty | Unit Price (USD) | Line Amount (USD)', bold: true },
    ...spec.items.map((item, idx) => ({
      text: `${idx + 1}. ${item.desc} | Qty ${item.qty} | ${formatMoney(item.unitPriceMinor)} | ${formatMoney(item.lineMinor)}`,
    })),
    { text: '--------------------------------------------------------------------------' },
    { text: `Subtotal: USD ${formatMoney(spec.subtotalMinor)}` },
    { text: `VAT (15%): USD ${formatMoney(spec.vatMinor)}` },
    { text: `Total: USD ${formatMoney(spec.totalMinor)}`, bold: true, size: 11 },
    { text: 'Bank Details: Standard Chartered Bank, Account 01-2345678-90, SWIFT SCBLGB2L.' },
    { text: `Please quote reference ${spec.docNumber} on all remittance correspondence.` },
  ];
}

function buildLayoutBLines(spec: InvoiceSpec): { text: string; bold?: boolean; size?: number }[] {
  const isPurchase = spec.kind === 'purchase';
  const issuer = isPurchase ? spec.counterparty.toUpperCase() : 'ACME TRADING LTD';
  const partyLine = isPurchase
    ? 'Customer | Acme Trading Ltd, 18 Commerce Street, London'
    : `Customer | ${spec.counterparty}`;

  return [
    { text: `${issuer} - BILLING STATEMENT`, bold: true, size: 13 },
    { text: '===========================================================================' },
    { text: `Invoice # | ${spec.docNumber} | Invoice Date | ${spec.dateDisplay}`, bold: true },
    { text: `Payment Due | ${spec.dueDateDisplay} | Reference | ${spec.id}` },
    { text: partyLine },
    { text: '===========================================================================' },
    { text: 'Item | Description | Quantity | Rate | Extended Amount', bold: true },
    ...spec.items.map((item, idx) => ({
      text: `0${idx + 1} | ${item.desc} | ${item.qty} units | ${formatMoney(item.unitPriceMinor)} | ${formatMoney(item.lineMinor)}`,
    })),
    { text: '===========================================================================' },
    { text: `Subtotal | ${formatMoney(spec.subtotalMinor)}` },
    { text: `VAT @ 15% | ${formatMoney(spec.vatMinor)}` },
    { text: `Grand Total | USD ${formatMoney(spec.totalMinor)}`, bold: true, size: 11 },
    { text: 'All goods remain the property of the seller until full settlement is received.' },
    { text: 'Remittance inquiries should be directed to accounts@acmetrading.example.' },
  ];
}

function buildLayoutCLines(spec: InvoiceSpec): { text: string; bold?: boolean; size?: number }[] {
  const isPurchase = spec.kind === 'purchase';
  const issuer = isPurchase ? spec.counterparty.toUpperCase() : 'ACME TRADING LTD';
  const partyLine = isPurchase
    ? 'Billed To: Acme Trading Ltd, 18 Commerce Street, London'
    : `Billed To: ${spec.counterparty}`;

  return [
    { text: issuer, bold: true, size: 13 },
    { text: 'Tax Invoice / Bill No.: ' + spec.docNumber, bold: true, size: 11 },
    { text: `Bill Date: ${spec.dateDisplay}   |   Due Date: ${spec.dueDateDisplay}` },
    { text: partyLine },
    { text: `Contract Ref: FY2026-${spec.id}   |   Tax Registration: GB-884210944` },
    { text: '--------------------------------------------------------------------------' },
    { text: 'Line | Goods / Services Supplied | Qty | Unit Rate | Net Value', bold: true },
    ...spec.items.map((item, idx) => ({
      text: `L${idx + 1} | ${item.desc} | ${item.qty} | ${formatMoney(item.unitPriceMinor)} | ${formatMoney(item.lineMinor)}`,
    })),
    { text: '--------------------------------------------------------------------------' },
    { text: `Subtotal: ${formatMoney(spec.subtotalMinor)}` },
    { text: `VAT (15%): ${formatMoney(spec.vatMinor)}` },
    { text: `Amount Due: USD ${formatMoney(spec.totalMinor)}`, bold: true, size: 11 },
    { text: 'Payment is due within 30 calendar days from the bill date shown above.' },
    { text: 'Thank you for your continued business with our accounting department.' },
  ];
}

function drawInvoicePage(page: PDFPage, spec: InvoiceSpec, font: PDFFont, bold: PDFFont): void {
  const lines =
    spec.layout === 'A'
      ? buildLayoutALines(spec)
      : spec.layout === 'B'
        ? buildLayoutBLines(spec)
        : buildLayoutCLines(spec);
  drawLines(page, lines, font, bold);
}

async function buildSingleInvoicePdf(spec: InvoiceSpec): Promise<Uint8Array> {
  const { doc, font, bold } = await createDeterministicPdf();
  const page = doc.addPage([595, 842]);
  drawInvoicePage(page, spec, font, bold);
  return doc.save();
}

async function buildMergedFiveInvoicesPdf(specs: InvoiceSpec[]): Promise<Uint8Array> {
  if (specs.length !== 5) {
    throw new Error('Expected exactly 5 invoices for merged PDF');
  }
  const { doc, font, bold } = await createDeterministicPdf();

  // Invoice 1 on page 1
  drawInvoicePage(doc.addPage([595, 842]), specs[0], font, bold);

  // Invoice 2 on page 2
  drawInvoicePage(doc.addPage([595, 842]), specs[1], font, bold);

  // Invoice 3 on pages 3 and 4 (page 4 has "Page 2 of 2" and NO header / NO doc number)
  const inv3 = specs[2];
  const p3 = doc.addPage([595, 842]);
  drawLines(
    p3,
    [
      { text: 'ACME TRADING LTD', bold: true, size: 13 },
      { text: `Tax Invoice / Bill No.: ${inv3.docNumber}`, bold: true, size: 11 },
      { text: `Bill Date: ${inv3.dateDisplay}   |   Due Date: ${inv3.dueDateDisplay}` },
      { text: `Billed To: ${inv3.counterparty}` },
      { text: `Contract Ref: FY2026-${inv3.id}   |   Page 1 of 2` },
      { text: '--------------------------------------------------------------------------' },
      { text: 'Line | Goods / Services Supplied | Qty | Unit Rate | Net Value', bold: true },
      {
        text: `L1 | ${inv3.items[0].desc} | ${inv3.items[0].qty} | ${formatMoney(inv3.items[0].unitPriceMinor)} | ${formatMoney(inv3.items[0].lineMinor)}`,
      },
      { text: 'Schedule of deliveries and packaging specifications verified at warehouse gate.' },
      { text: 'Additional line items and summary totals are continued on the following page.' },
      { text: 'Continued on Page 2 of 2.' },
    ],
    font,
    bold
  );

  const p4 = doc.addPage([595, 842]);
  const secondItem = inv3.items[1] ?? inv3.items[0];
  drawLines(
    p4,
    [
      { text: 'Page 2 of 2', bold: true },
      {
        text: `L2 | ${secondItem.desc} | ${secondItem.qty} | ${formatMoney(secondItem.unitPriceMinor)} | ${formatMoney(secondItem.lineMinor)}`,
      },
      { text: 'Warehouse inspection completed and signed by receiving supervisor on dispatch.' },
      { text: 'All cartons sealed with tamper-evident audit labels prior to carrier handoff.' },
      { text: '--------------------------------------------------------------------------' },
      { text: `Subtotal: ${formatMoney(inv3.subtotalMinor)}` },
      { text: `VAT (15%): ${formatMoney(inv3.vatMinor)}` },
      { text: `Amount Due: USD ${formatMoney(inv3.totalMinor)}`, bold: true, size: 11 },
      { text: 'Payment is due within 30 calendar days from the bill date shown on page one.' },
      { text: 'Please retain both pages for statutory audit and reconciliation records.' },
    ],
    font,
    bold
  );

  // Invoice 4 on page 5
  drawInvoicePage(doc.addPage([595, 842]), specs[3], font, bold);

  // Invoice 5 on page 6
  drawInvoicePage(doc.addPage([595, 842]), specs[4], font, bold);

  return doc.save();
}

async function buildDeliveryNotePdf(): Promise<Uint8Array> {
  const { doc, font, bold } = await createDeterministicPdf();
  const page = doc.addPage([595, 842]);
  drawLines(
    page,
    [
      { text: 'ACME TRADING LTD', bold: true, size: 13 },
      { text: 'DELIVERY NOTE', bold: true, size: 12 },
      { text: 'Dispatch Slip: DN-2026-904' },
      { text: 'Delivery Date: 20 Nov 2026' },
      { text: 'Deliver To: Northbridge Logistics Ltd, Dock 4, Harbour Road' },
      { text: 'Carrier: Express Pallet Freight Ltd | Vehicle Reg: LD26 KTR' },
      { text: '--------------------------------------------------------------------------' },
      { text: 'Item | Description | Quantity Dispatched | Weight (kg)', bold: true },
      { text: '1 | Heavy Duty Export Pallets (Heat Treated) | 40 pallets | 800 kg' },
      { text: '2 | Insulated Cold Chain Thermal Liners | 25 rolls | 125 kg' },
      { text: '--------------------------------------------------------------------------' },
      { text: 'This document confirms physical delivery of goods only and is not a demand for payment.' },
      { text: 'Received in good condition by warehouse staff. Signature on file at dispatch office.' },
    ],
    font,
    bold
  );
  return doc.save();
}

// Existing spike fixtures (kept deterministic and compatible with test/pdf.test.ts)
async function buildSpikeInvoicePdf(): Promise<Uint8Array> {
  const { doc, font } = await createDeterministicPdf();

  const page1 = doc.addPage([595, 842]);
  const page1Lines = [
    'ACME TRADING LTD',
    'TAX INVOICE',
    'Invoice Number: INV-1001',
    'Invoice Date: 2026-11-15',
    'Due Date: 2026-12-15',
    'Bill To: Northbridge Logistics Ltd, 42 Harbour Road, Dhaka',
    'Purchase Order: PO-2026-4410',
    'Line 1: Industrial Packaging Pallets (Qty 50 x 120.00) = 6,000.00',
    'Line 2: Cold Chain Thermal Liners (Qty 40 x 100.00) = 4,000.00',
    'Line 3: Freight Handling and Customs Clearance Service = 2,500.00',
    'Subtotal carried forward to page 2: 12,500.00',
  ];
  let y = 780;
  for (const line of page1Lines) {
    page1.drawText(line, { x: 50, y, size: 11, font });
    y -= 24;
  }

  const page2 = doc.addPage([595, 842]);
  const page2Lines = [
    'ACME TRADING LTD - INVOICE SUMMARY (Page 2 of 2)',
    'Reference: INV-1001',
    'Tax: 0.00',
    'Total 12,500.00',
    'Payment Terms: Net 30 days from invoice date.',
    'Please quote INV-1001 on remittance advice.',
  ];
  y = 780;
  for (const line of page2Lines) {
    page2.drawText(line, { x: 50, y, size: 11, font });
    y -= 24;
  }

  return doc.save();
}

async function buildScanWatermarkPdf(): Promise<Uint8Array> {
  const { doc, font } = await createDeterministicPdf();
  const page = doc.addPage([595, 842]);
  page.drawText('Scanned by CamScanner', { x: 50, y: 40, size: 10, font });
  return doc.save();
}

function makeTwoItemSpec(
  id: string,
  layout: Layout,
  docNumber: string,
  dateIso: string,
  dateDisplay: string,
  dueDateDisplay: string,
  counterparty: string,
  subtotalMinor: number,
  vatMinor: number,
  totalMinor: number,
  kind: 'sales' | 'purchase' | 'credit',
  desc1: string,
  desc2: string
): InvoiceSpec {
  const half = Math.floor(subtotalMinor / 2);
  const rest = subtotalMinor - half;
  return {
    id,
    file: `${id}.pdf`,
    layout,
    docNumber,
    dateIso,
    dateDisplay,
    dueDateDisplay,
    counterparty,
    subtotalMinor,
    vatMinor,
    totalMinor,
    kind,
    items: [
      { desc: desc1, qty: 10, unitPriceMinor: Math.round(half / 10), lineMinor: half },
      { desc: desc2, qty: 10, unitPriceMinor: Math.round(rest / 10), lineMinor: rest },
    ],
  };
}

const SALES_PBC_001: InvoiceSpec[] = [
  makeTwoItemSpec('S-01', 'A', 'INV-2026-001', '2026-01-15', '15 Jan 2026', '14 Feb 2026', 'Northbridge Logistics Ltd', 1000000, 150000, 1150000, 'sales', 'Industrial Packaging Pallets', 'Thermal Shipping Liners'),
  makeTwoItemSpec('S-02', 'B', 'INV-2026-002', '2026-02-04', '04/02/2026', '06/03/2026', 'Harbour Freight Co', 800000, 120000, 920000, 'sales', 'Corrugated Export Cartons', 'Pallet Stretch Film Rolls'),
  makeTwoItemSpec('S-03', 'C', 'INV-2026-003', '2026-02-19', '2026-02-19', '2026-03-21', 'Meridian Retail Group', 1500000, 225000, 1725000, 'sales', 'Retail Display Shelving', 'Barcode Labelling Kits'),
  makeTwoItemSpec('S-04', 'A', 'INV-2026-004', '2026-03-10', '10 Mar 2026', '09 Apr 2026', 'Summit Packaging Inc', 640000, 96000, 736000, 'sales', 'Moisture Barrier Pouches', 'Desiccant Silica Packs'),
  makeTwoItemSpec('S-05', 'B', 'INV-2026-005', '2026-03-27', '27/03/2026', '26/04/2026', 'Bluewater Foods Ltd', 2200000, 330000, 2530000, 'sales', 'Cold Storage Insulated Crates', 'Food Grade Vacuum Bags'),
  makeTwoItemSpec('S-06', 'C', 'INV-2026-006', '2026-04-14', '14 Apr 2026', '14 May 2026', 'Crestline Textiles Ltd', 1250000, 187500, 1437500, 'sales', 'Garment Hanger Cartons', 'Waterproof Bale Wraps'),
  makeTwoItemSpec('S-07', 'A', 'INV-2026-007', '2026-05-06', '2026-05-06', '2026-06-05', 'Orion Electronics PLC', 920000, 138000, 1058000, 'sales', 'Anti-Static Foam Inserts', 'ESD Protective Mailers'),
  makeTwoItemSpec('S-08', 'B', 'INV-2026-008', '2026-05-21', '21/05/2026', '20/06/2026', 'Vanguard Industrial Co', 1800000, 270000, 2070000, 'sales', 'Heavy Duty Steel Strapping', 'Corner Edge Protectors'),
  makeTwoItemSpec('S-09', 'C', 'INV-2026-009', '2026-06-18', '18 Jun 2026', '18 Jul 2026', 'Beacon Hardware Ltd', 1400000, 210000, 1610000, 'sales', 'Reinforced Timber Crates', 'Galvanized Crate Fasteners'),
  makeTwoItemSpec('S-10', 'A', 'INV-2026-010', '2026-07-09', '09 Jul 2026', '08 Aug 2026', 'Atlas Distribution Ltd', 3000000, 450000, 3450000, 'sales', 'Automated Wrapping Film', 'Warehouse Pallet Collars'),
];

const SALES_PBC_002: InvoiceSpec[] = [
  makeTwoItemSpec('S-11', 'A', 'INV-2026-011', '2026-08-15', '15 Aug 2026', '14 Sep 2026', 'Pacific Rim Traders', 4713043, 706957, 5420000, 'sales', 'Container Bulk Liners', 'Export Fumigation Pallets'),
  makeTwoItemSpec('S-12', 'B', 'INV-2026-012', '2026-08-28', '28/08/2026', '27/09/2026', 'Silverline Exports Ltd', 1100000, 165000, 1265000, 'sales', 'Double-Wall Shipping Boxes', 'Tamper Evident Security Tape'),
  makeTwoItemSpec('S-13', 'C', 'INV-2026-013', '2026-09-14', '2026-09-14', '2026-10-14', 'Redwood Supply Co', 1680000, 252000, 1932000, 'sales', 'Recycled Kraft Paper Rolls', 'Cushioning Void Fill Packs'),
  makeTwoItemSpec('S-14', 'A', 'INV-2026-014', '2026-10-05', '05 Oct 2026', '04 Nov 2026', 'Crown Cold Storage', 760000, 114000, 874000, 'sales', 'Cryogenic Gel Packs', 'Insulated Thermal Mailers'),
  makeTwoItemSpec('S-15', 'B', 'INV-2026-015', '2026-10-22', '22/10/2026', '21/11/2026', 'Keystone Beverages Ltd', 2500000, 375000, 2875000, 'sales', 'Beverage Bottle Dividers', 'High-Strength Shrink Hoods'),
];

const PURCHASES_PBC_003: InvoiceSpec[] = [
  makeTwoItemSpec('P-01', 'C', 'BILL-2026-101', '2026-03-19', '19 Mar 2026', '18 Apr 2026', 'Delta Raw Materials Ltd', 500000, 75000, 575000, 'purchase', 'Kraft Pulp Sheet Stock', 'Industrial Starch Adhesive'),
  makeTwoItemSpec('P-02', 'A', 'BILL-2026-102', '2026-05-12', '12/05/2026', '11/06/2026', 'Metro Freight Services', 1200000, 180000, 1380000, 'purchase', 'Port Drayage and Haulage', 'Customs Brokerage Handling'),
  makeTwoItemSpec('P-03', 'B', 'BILL-2026-103', '2026-07-24', '2026-07-24', '2026-08-23', 'Apex Packaging Corp', 850000, 127500, 977500, 'purchase', 'Polymer Resin Granules', 'Extrusion Line Die Heads'),
  makeTwoItemSpec('P-04', 'C', 'BILL-2026-104', '2026-09-30', '30 Sep 2026', '30 Oct 2026', 'Global Utilities Group', 1900000, 285000, 2185000, 'purchase', 'Factory Electricity Supply', 'Compressed Air Plant Service'),
  makeTwoItemSpec('P-05', 'A', 'BILL-2026-105', '2026-11-18', '18 Nov 2026', '18 Dec 2026', 'Rapid Maintenance Ltd', 420000, 63000, 483000, 'purchase', 'Forklift Annual Inspection', 'Conveyor Belt Replacement'),
];

const CREDIT_NOTE_SPEC: InvoiceSpec = makeTwoItemSpec(
  'CN-01',
  'A',
  'CN-2026-001',
  '2026-11-25',
  '25 Nov 2026',
  '25 Nov 2026',
  'Northbridge Logistics Ltd',
  -108696,
  -16304,
  -125000,
  'credit',
  'Returned Damaged Export Pallets',
  'Shipping Allowance Adjustment'
);

const S11_WRONG_AMOUNT_SPEC: InvoiceSpec = {
  ...SALES_PBC_002[0],
  file: 'S-11-wrong-amount.pdf',
  subtotalMinor: 3930435,
  vatMinor: 589565,
  totalMinor: 4520000,
  items: [
    { desc: 'Container Bulk Liners', qty: 10, unitPriceMinor: 196522, lineMinor: 1965217 },
    { desc: 'Export Fumigation Pallets', qty: 10, unitPriceMinor: 196522, lineMinor: 1965218 },
  ],
};

function generateDemoDataSource(): string {
  const toSampleLine = (s: InvoiceSpec) => ({
    id: s.id,
    docNumber: s.docNumber,
    date: s.dateIso,
    amountMinor: s.totalMinor,
    counterparty: s.counterparty,
  });

  const demoEngagement = {
    name: 'FY2026 audit — Acme Trading Ltd',
    entityName: 'Acme Trading Ltd',
    periodStart: '2026-01-01',
    periodEnd: '2026-12-31',
    currency: 'USD',
    dateOrder: 'DMY',
    amountToleranceMinor: 100,
    requests: [
      {
        ref: 'PBC-001',
        area: 'Revenue',
        kind: 'sample',
        title: 'Sales invoices S-01..S-10',
        sampleLines: SALES_PBC_001.map(toSampleLine),
      },
      {
        ref: 'PBC-002',
        area: 'Revenue',
        kind: 'sample',
        title: 'Sales invoices S-11..S-15',
        sampleLines: SALES_PBC_002.map(toSampleLine),
      },
      {
        ref: 'PBC-003',
        area: 'Purchases',
        kind: 'sample',
        title: 'Purchase invoices P-01..P-05',
        sampleLines: PURCHASES_PBC_003.map(toSampleLine),
      },
      {
        ref: 'PBC-010',
        area: 'Receivables',
        kind: 'schedule',
        title: 'Trade receivables ageing at 31 Dec 2026',
        sampleLines: [],
        schedule: {
          asAt: '2026-12-31',
          tbAmountMinor: 128435000,
        },
      },
      {
        ref: 'PBC-020',
        area: 'Cash',
        kind: 'document',
        title: 'Bank statement, account ending 4471, December 2026',
        sampleLines: [],
        document: {
          accountRef: '4471',
          periodStart: '2026-12-01',
          periodEnd: '2026-12-31',
          monthly: false,
        },
      },
    ],
  };

  return `// Auto-generated by scripts/make-fixtures.ts — do not edit by hand.
import type { DateOrder, RequestKind, RequestMeta, SampleLine } from '../domain/types';

export interface DemoRequest {
  ref: string;
  area: string;
  kind: RequestKind;
  title: string;
  sampleLines: SampleLine[];
  schedule?: RequestMeta['schedule'];
  document?: RequestMeta['document'];
}

export interface DemoEngagement {
  name: string;
  entityName: string;
  periodStart: string;
  periodEnd: string;
  currency: string;
  dateOrder: DateOrder;
  amountToleranceMinor: number;
  requests: DemoRequest[];
}

export const DEMO_ENGAGEMENT: DemoEngagement = ${JSON.stringify(demoEngagement, null, 2)};
`;
}

function parseEvalOutDir(argv: string[]): string | null {
  const idx = argv.indexOf('--eval-out-dir');
  if (idx === -1) return null;
  const val = argv[idx + 1];
  if (!val) throw new Error('--eval-out-dir requires a path argument');
  return resolve(val);
}

async function main() {
  const evalOutDirOverride = parseEvalOutDir(process.argv.slice(2));
  if (evalOutDirOverride) {
    const evalCases = await generateAllEvalCases(evalOutDirOverride, {
      buildSingleInvoicePdf,
      buildMergedFiveInvoicesPdf,
      buildDeliveryNotePdf,
      buildScanWatermarkPdf,
    });
    console.log(`Generated ${evalCases.length} labelled cases in ${evalOutDirOverride}`);
    return;
  }

  mkdirSync(fixturesDir, { recursive: true });
  mkdirSync(genDir, { recursive: true });
  mkdirSync(demoDir, { recursive: true });

  // 1. Existing pdf.test.ts fixtures
  const spikeInvoiceBytes = await buildSpikeInvoicePdf();
  const scanBytes = await buildScanWatermarkPdf();

  writeFileSync(resolve(fixturesDir, 'invoice-text.pdf'), spikeInvoiceBytes);
  writeFileSync(resolve(fixturesDir, 'scan-watermark.pdf'), scanBytes);

  // 2. Generated test fixtures + labels.json
  const labels: Record<string, ExpectedDocLabel[]> = {};
  const allGoodSpecs = [...SALES_PBC_001, ...SALES_PBC_002, ...PURCHASES_PBC_003];

  let s01Bytes: Uint8Array | null = null;
  for (const spec of allGoodSpecs) {
    const bytes = await buildSingleInvoicePdf(spec);
    if (spec.id === 'S-01') {
      s01Bytes = bytes;
    }
    writeFileSync(resolve(genDir, spec.file), bytes);
    labels[spec.file] = [
      {
        pages: [1],
        docNumber: spec.docNumber,
        date: spec.dateIso,
        amountMinor: spec.totalMinor,
        unreadable: false,
      },
    ];
  }

  // Credit note (negative amount in parentheses)
  const creditBytes = await buildSingleInvoicePdf(CREDIT_NOTE_SPEC);
  writeFileSync(resolve(genDir, 'credit-note.pdf'), creditBytes);
  labels['credit-note.pdf'] = [
    {
      pages: [1],
      docNumber: CREDIT_NOTE_SPEC.docNumber,
      date: CREDIT_NOTE_SPEC.dateIso,
      amountMinor: CREDIT_NOTE_SPEC.totalMinor,
      unreadable: false,
    },
  ];

  // Merged 5-invoice PDF (invoice 3 spans pages 3-4)
  const mergedBytes = await buildMergedFiveInvoicesPdf(SALES_PBC_002);
  writeFileSync(resolve(genDir, 'merged-5-invoices.pdf'), mergedBytes);
  labels['merged-5-invoices.pdf'] = [
    {
      pages: [1],
      docNumber: SALES_PBC_002[0].docNumber,
      date: SALES_PBC_002[0].dateIso,
      amountMinor: SALES_PBC_002[0].totalMinor,
      unreadable: false,
    },
    {
      pages: [2],
      docNumber: SALES_PBC_002[1].docNumber,
      date: SALES_PBC_002[1].dateIso,
      amountMinor: SALES_PBC_002[1].totalMinor,
      unreadable: false,
    },
    {
      pages: [3, 4],
      docNumber: SALES_PBC_002[2].docNumber,
      date: SALES_PBC_002[2].dateIso,
      amountMinor: SALES_PBC_002[2].totalMinor,
      unreadable: false,
    },
    {
      pages: [5],
      docNumber: SALES_PBC_002[3].docNumber,
      date: SALES_PBC_002[3].dateIso,
      amountMinor: SALES_PBC_002[3].totalMinor,
      unreadable: false,
    },
    {
      pages: [6],
      docNumber: SALES_PBC_002[4].docNumber,
      date: SALES_PBC_002[4].dateIso,
      amountMinor: SALES_PBC_002[4].totalMinor,
      unreadable: false,
    },
  ];

  // Scanned page (reuses scan-watermark.pdf)
  writeFileSync(resolve(genDir, 'scan-watermark.pdf'), scanBytes);
  labels['scan-watermark.pdf'] = [
    {
      pages: [1],
      docNumber: null,
      date: null,
      amountMinor: null,
      unreadable: true,
    },
  ];

  // Flawed: wrong amount (S-11 style: 45,200.00 vs ledger 54,200.00)
  const wrongAmountBytes = await buildSingleInvoicePdf(S11_WRONG_AMOUNT_SPEC);
  writeFileSync(resolve(genDir, 'S-11-wrong-amount.pdf'), wrongAmountBytes);
  labels['S-11-wrong-amount.pdf'] = [
    {
      pages: [1],
      docNumber: S11_WRONG_AMOUNT_SPEC.docNumber,
      date: S11_WRONG_AMOUNT_SPEC.dateIso,
      amountMinor: S11_WRONG_AMOUNT_SPEC.totalMinor,
      unreadable: false,
    },
  ];

  // Flawed: duplicate bytes of S-01.pdf
  if (!s01Bytes) throw new Error('S-01 bytes missing');
  writeFileSync(resolve(genDir, 'S-01-duplicate.pdf'), s01Bytes);
  labels['S-01-duplicate.pdf'] = labels['S-01.pdf'];

  // Flawed: unrelated document (delivery note, no invoice number)
  const deliveryNoteBytes = await buildDeliveryNotePdf();
  writeFileSync(resolve(genDir, 'delivery-note.pdf'), deliveryNoteBytes);
  labels['delivery-note.pdf'] = [
    {
      pages: [1],
      docNumber: null,
      date: '2026-11-20',
      amountMinor: null,
      unreadable: false,
    },
  ];

  // Sort keys deterministically
  const sortedLabels = Object.fromEntries(
    Object.keys(labels)
      .sort()
      .map((k) => [k, labels[k]])
  );
  writeFileSync(resolve(genDir, 'labels.json'), JSON.stringify(sortedLabels, null, 2) + '\n');

  // 3. Note: src/demo/demoData.ts is now maintained directly for Demo v2 (36 requests) and its files are generated by scripts/make-demo-files.ts.

  // 4. Demo schedule, report, and bank statement fixtures (outside labels.json)
  await buildDemoScheduleAndStatementFixtures(genDir);

  // 5. 80 labelled eval cases in eval/cases/
  const evalCases = await generateAllEvalCases(evalCasesDir, {
    buildSingleInvoicePdf,
    buildMergedFiveInvoicesPdf,
    buildDeliveryNotePdf,
    buildScanWatermarkPdf,
  });

  console.log(
    `Generated ${Object.keys(sortedLabels).length} invoice fixtures + 3 schedule/statement fixtures in test/fixtures/gen/, src/demo/demoData.ts, and ${evalCases.length} labelled cases in eval/cases/`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
