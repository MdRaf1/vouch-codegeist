import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { DEMO_ENGAGEMENT } from '../../src/demo/demoData';
import { extractDocs } from '../../src/domain/extract';
import { extractPdfPages, looksScanned } from '../../src/lib/pdf';

const __dirname = dirname(fileURLToPath(import.meta.url));
const genDir = resolve(__dirname, '../fixtures/gen');

interface ExpectedDocLabel {
  pages: number[];
  docNumber: string | null;
  date: string | null;
  amountMinor: number | null;
  unreadable: boolean;
}

const labelsRaw = readFileSync(resolve(genDir, 'labels.json'), 'utf8');
const labels = JSON.parse(labelsRaw) as Record<string, ExpectedDocLabel[]>;

async function parseFixture(filename: string) {
  const bytes = new Uint8Array(readFileSync(resolve(genDir, filename)));
  const pages = await extractPdfPages(bytes);
  const scannedPages = pages
    .map((text, idx) => (looksScanned(text) ? idx + 1 : -1))
    .filter((n) => n > 0);
  return { pages, scannedPages, docs: extractDocs(pages, scannedPages, 'DMY') };
}

describe('fixture determinism and demoData', () => {
  test('labels.json hash is stable across generator runs', () => {
    const hash = createHash('sha256').update(labelsRaw).digest('hex');
    expect(hash).toBe('8481e501bba1486bdcd5e8548a14934229d17fece8fc777cd8f0fa9c50fdc893');
  });

  test('S-01-duplicate.pdf is byte-identical to S-01.pdf', () => {
    const a = readFileSync(resolve(genDir, 'S-01.pdf'));
    const b = readFileSync(resolve(genDir, 'S-01-duplicate.pdf'));
    expect(Buffer.compare(a, b)).toBe(0);
  });

  test('DEMO_ENGAGEMENT v2 has expected metadata and 36 requests', () => {
    expect(DEMO_ENGAGEMENT.name).toBe('FY2026 audit — Acme Trading Ltd');
    expect(DEMO_ENGAGEMENT.requests).toHaveLength(36);
  });
});

describe('extractDocs across all generated fixtures in labels.json', () => {
  for (const [filename, expectedDocs] of Object.entries(labels)) {
    test(`extracts ${filename} matching labels.json`, async () => {
      const { docs } = await parseFixture(filename);
      expect(docs).toHaveLength(expectedDocs.length);
      for (let i = 0; i < expectedDocs.length; i += 1) {
        expect({
          pages: docs[i].pages,
          docNumber: docs[i].docNumber,
          date: docs[i].date,
          amountMinor: docs[i].amountMinor,
          unreadable: docs[i].unreadable,
        }).toEqual(expectedDocs[i]);
      }
    });
  }
});

describe('extractDocs key scenarios', () => {
  test('merged 5-invoice PDF groups invoice 3 across pages [3, 4]', async () => {
    const { pages, docs } = await parseFixture('merged-5-invoices.pdf');
    expect(pages).toHaveLength(6);
    expect(docs).toHaveLength(5);
    expect(docs.map((d) => d.pages)).toEqual([[1], [2], [3, 4], [5], [6]]);
    expect(docs[2].docNumber).toBe('INV-2026-013');
    expect(docs[2].date).toBe('2026-09-14');
    expect(docs[2].amountMinor).toBe(1932000);
  });

  test('Subtotal 10,000.00 / VAT 1,500.00 / Total 11,500.00 yields amountMinor 1150000', async () => {
    const { docs } = await parseFixture('S-01.pdf');
    expect(docs).toHaveLength(1);
    expect(docs[0].amountMinor).toBe(1150000);
  });

  test('credit note with parenthesised total parses as negative minor units', async () => {
    const { docs } = await parseFixture('credit-note.pdf');
    expect(docs).toHaveLength(1);
    expect(docs[0].docNumber).toBe('CN-2026-001');
    expect(docs[0].amountMinor).toBe(-125000);
  });

  test('scanned page yields one doc with unreadable: true', async () => {
    const { scannedPages, docs } = await parseFixture('scan-watermark.pdf');
    expect(scannedPages).toEqual([1]);
    expect(docs).toHaveLength(1);
    expect(docs[0].unreadable).toBe(true);
    expect(docs[0].pages).toEqual([1]);
    expect(docs[0].docNumber).toBeNull();
    expect(docs[0].amountMinor).toBeNull();
  });

  test('delivery note yields docNumber: null and unreadable: false', async () => {
    const { scannedPages, docs } = await parseFixture('delivery-note.pdf');
    expect(scannedPages).toEqual([]);
    expect(docs).toHaveLength(1);
    expect(docs[0].docNumber).toBeNull();
    expect(docs[0].unreadable).toBe(false);
    expect(docs[0].amountMinor).toBeNull();
  });

  test('wrong-amount variant S-11 yields 4520000 vs ledger 5420000', async () => {
    const { docs } = await parseFixture('S-11-wrong-amount.pdf');
    expect(docs[0].docNumber).toBe('INV-2026-011');
    expect(docs[0].amountMinor).toBe(4520000);
    expect(labels['S-11.pdf'][0].amountMinor).toBe(5420000);
  });
});

describe('extractDocs unit edge cases', () => {
  test('continuation page "continued Invoice Total: 1,28,750.50 Page 2 of 2" is not a scan and joins previous page', () => {
    const page1 = [
      "ACME TRADING LTD",
      "Invoice No: INV-2026-881",
      "Invoice Date: 15/08/2026",
      "Item 1: Industrial valves 1,00,000.00",
    ].join("\n");
    const page2 = "continued Invoice Total: 1,28,750.50 Page 2 of 2";
    const pages = [page1, page2];
    const scannedPages = pages
      .map((text, idx) => (looksScanned(text) ? idx + 1 : -1))
      .filter((n) => n > 0);
    expect(scannedPages).toEqual([]);
    const docs = extractDocs(pages, scannedPages, "DMY");
    expect(docs).toHaveLength(1);
    expect(docs[0].pages).toEqual([1, 2]);
    expect(docs[0].docNumber).toBe("INV-2026-881");
    expect(docs[0].date).toBe("2026-08-15");
    expect(docs[0].amountMinor).toBe(12875050);
  });

  test('joins continuation page without header to previous doc', () => {
    const page1 = [
      'ACME TRADING LTD',
      'INVOICE No.: INV-9001',
      'Invoice Date: 10 May 2026',
      'Line 1: Consulting services 5,000.00',
    ].join('\n');
    const page2 = [
      'Line 2: Travel expenses 500.00',
      'Subtotal: 5,500.00',
      'VAT: 825.00',
      'Total: 6,325.00',
    ].join('\n');

    const docs = extractDocs([page1, page2], [], 'DMY');
    expect(docs).toHaveLength(1);
    expect(docs[0].pages).toEqual([1, 2]);
    expect(docs[0].docNumber).toBe('INV-9001');
    expect(docs[0].amountMinor).toBe(632500);
  });

  test('starts a new doc when a page with no invoice number has a document header', () => {
    const invoicePage = [
      'ACME TRADING LTD',
      'INVOICE No.: INV-9002',
      'Invoice Date: 12 May 2026',
      'Total: 1,000.00',
    ].join('\n');
    const deliveryPage = [
      'ACME TRADING LTD',
      'DELIVERY NOTE',
      'Delivery Date: 12 May 2026',
      'Goods dispatched in 10 cartons.',
    ].join('\n');

    const docs = extractDocs([invoicePage, deliveryPage], [], 'DMY');
    expect(docs).toHaveLength(2);
    expect(docs[0].pages).toEqual([1]);
    expect(docs[0].docNumber).toBe('INV-9002');
    expect(docs[1].pages).toEqual([2]);
    expect(docs[1].docNumber).toBeNull();
    expect(docs[1].unreadable).toBe(false);
  });

  test('joins pages when normalized doc number matches across formatting differences', () => {
    const p1 = ['TAX INVOICE', 'Invoice Number: INV-1001', 'Invoice Date: 2026-11-15'].join('\n');
    const p2 = ['TAX INVOICE', 'Invoice Number: inv 1001', 'Total: 12,500.00'].join('\n');

    const docs = extractDocs([p1, p2], [], 'DMY');
    expect(docs).toHaveLength(1);
    expect(docs[0].pages).toEqual([1, 2]);
    expect(docs[0].amountMinor).toBe(1250000);
  });

  test('respects DateOrder for ambiguous numeric dates and sets dateAmbiguous', () => {
    const page = ['INVOICE No.: INV-9003', 'Date: 04/02/2026', 'Total: 500.00'].join('\n');

    const dmy = extractDocs([page], [], 'DMY');
    expect(dmy[0].date).toBe('2026-02-04');
    expect(dmy[0].dateAmbiguous).toBe(true);

    const mdy = extractDocs([page], [], 'MDY');
    expect(mdy[0].date).toBe('2026-04-02');
    expect(mdy[0].dateAmbiguous).toBe(true);
  });

  test('falls back to first date when no date label is present', () => {
    const page = ['INVOICE No.: INV-9004', 'Issued on 2026-06-30 for June services', 'Total: 250.00'].join('\n');
    const docs = extractDocs([page], [], 'DMY');
    expect(docs[0].date).toBe('2026-06-30');
    expect(docs[0].dateAmbiguous).toBe(false);
  });

  test('never picks Subtotal or VAT as the total amount', () => {
    const page = [
      'INVOICE No.: INV-9005',
      'Invoice Date: 2026-07-01',
      'Subtotal: 10,000.00',
      'Total VAT (15%): 1,500.00',
      'Grand Total: 11,500.00',
    ].join('\n');
    const docs = extractDocs([page], [], 'DMY');
    expect(docs[0].amountMinor).toBe(1150000);
  });

  test("extracts Total (incl. VAT) and Grand Total (Tax Included) while excluding Subtotal/VAT lines", () => {
    const inclVatPage = [
      "INVOICE No.: INV-9006",
      "Invoice Date: 2026-07-02",
      "Subtotal: 10,000.00",
      "VAT (15%): 1,500.00",
      "Total (incl. VAT): 11,500.00",
    ].join("\n");
    expect(extractDocs([inclVatPage], [], "DMY")[0].amountMinor).toBe(1150000);

    const taxIncludedPage = [
      "INVOICE No.: INV-9007",
      "Invoice Date: 2026-07-03",
      "Subtotal: 10,000.00",
      "Total VAT (15%): 1,500.00",
      "Grand Total (Tax Included): 11,500.00",
    ].join("\n");
    expect(extractDocs([taxIncludedPage], [], "DMY")[0].amountMinor).toBe(1150000);

    const onlySubtotalAndVatPage = [
      "INVOICE No.: INV-9008",
      "Invoice Date: 2026-07-04",
      "Subtotal: 10,000.00",
      "VAT (15%): 1,500.00",
      "Total VAT (15%): 1,500.00",
    ].join("\n");
    expect(extractDocs([onlySubtotalAndVatPage], [], "DMY")[0].amountMinor).toBeNull();
  });

  test("extracts total-label family with optional currencies in parentheses or not", () => {
    const cases: [string, number][] = [
      ["INVOICE No.: INV-9101\nAmount Payable (BDT)   5,750.00", 575000],
      ["INVOICE No.: INV-9102\nBalance Due: Tk 4,830.00", 483000],
      ["INVOICE No.: INV-9103\nInvoice Total USD 1,200.00", 120000],
      [
        "INVOICE No.: INV-9104\nSub Total 5,000.00\nVAT @ 15% 750.00\nAmount Payable (BDT) 5,750.00",
        575000,
      ],
      ["INVOICE No.: INV-9105\nNet Payable: ৳3,250.00", 325000],
      ["INVOICE No.: INV-9106\nTotal Amount: $950.50", 95050],
      ["INVOICE No.: INV-9107\nTotal Due: 2,100.00 (BDT)", 210000],
      ["INVOICE No.: INV-9108\namount payable: tk. 4,830.00", 483000],
    ];

    for (const [page, expected] of cases) {
      expect(extractDocs([page], [], "DMY")[0].amountMinor).toBe(expected);
    }
  });

  test("prefers payable/due/grand total/invoice total over plain Total and excludes Net amount", () => {
    const payableAfterPlain = [
      "INVOICE No.: INV-9109",
      "Total: 5,000.00",
      "Amount Payable (BDT) 5,750.00",
    ].join("\n");
    expect(extractDocs([payableAfterPlain], [], "DMY")[0].amountMinor).toBe(575000);

    const payableBeforePlain = [
      "INVOICE No.: INV-9110",
      "Amount Payable (BDT) 5,750.00",
      "Total: 5,000.00",
    ].join("\n");
    expect(extractDocs([payableBeforePlain], [], "DMY")[0].amountMinor).toBe(575000);

    const onlyExcludedLines = [
      "INVOICE No.: INV-9111",
      "Sub Total 5,000.00",
      "Net Amount Total: 5,000.00",
      "VAT @ 15% 750.00",
      "Tax Total: 750.00",
    ].join("\n");
    expect(extractDocs([onlyExcludedLines], [], "DMY")[0].amountMinor).toBeNull();
  });

  test("prefers Invoice Date / Bill Date / Dated / Date and skips Due/Delivery/PO/Order Date when another exists", () => {
    const dueFirst = [
      "INVOICE No.: INV-9201",
      "Due Date: 23-Aug-2026",
      "Invoice Date: 24-Jul-2026",
      "Total: 1,000.00",
    ].join("\n");
    expect(extractDocs([dueFirst], [], "DMY")[0].date).toBe("2026-07-24");

    const invoiceFirst = [
      "INVOICE No.: INV-9202",
      "Invoice Date: 24-Jul-2026",
      "Due Date: 23-Aug-2026",
      "Total: 1,000.00",
    ].join("\n");
    expect(extractDocs([invoiceFirst], [], "DMY")[0].date).toBe("2026-07-24");

    const poAndDeliveryBeforeBillDate = [
      "INVOICE No.: INV-9203",
      "PO Date: 01-Jul-2026",
      "Order Date: 02-Jul-2026",
      "Delivery Date: 10-Jul-2026",
      "Bill Date: 19-Mar-2026",
      "Total: 1,000.00",
    ].join("\n");
    expect(extractDocs([poAndDeliveryBeforeBillDate], [], "DMY")[0].date).toBe("2026-03-19");

    const datedLabel = [
      "INVOICE No.: INV-9204",
      "PO Date: 01-Mar-2026",
      "Dated: 19 Mar 2026",
      "Total: 1,000.00",
    ].join("\n");
    expect(extractDocs([datedLabel], [], "DMY")[0].date).toBe("2026-03-19");

    const deliveryBeforeGenericDate = [
      "INVOICE No.: INV-9205",
      "Delivery Date: 10-Jul-2026",
      "Date: 24-Jul-2026",
      "Total: 1,000.00",
    ].join("\n");
    expect(extractDocs([deliveryBeforeGenericDate], [], "DMY")[0].date).toBe("2026-07-24");
  });

  test("extracts prose amounts from money receipts (the sum of Taka / received ... Tk)", () => {
    const receipt1 = [
      "MONEY RECEIPT",
      "Receipt No: MR-2026-101",
      "Date: 12/08/2026",
      "Received with thanks from Acme Trading Ltd the sum of Taka 15,000.00 only by cheque.",
    ].join("\n");
    const docs1 = extractDocs([receipt1], [], "DMY");
    expect(docs1).toHaveLength(1);
    expect(docs1[0].docNumber).toBe("MR-2026-101");
    expect(docs1[0].amountMinor).toBe(1500000);

    const receipt2 = [
      "MONEY RECEIPT",
      "Receipt No: MR-2026-102",
      "Date: 14/08/2026",
      "Received from Acme Trading Ltd Tk. 24,500.00 against invoice.",
    ].join("\n");
    const docs2 = extractDocs([receipt2], [], "DMY");
    expect(docs2).toHaveLength(1);
    expect(docs2[0].amountMinor).toBe(2450000);
  });

  test("extracts Debit Note number and Amount debited / Amount credited", () => {
    const dn = [
      "DEBIT NOTE",
      "Debit Note No: DN-2026-09",
      "Date of issue: 15/09/2026",
      "Amount debited: 12,600.00",
    ].join("\n");
    const docs1 = extractDocs([dn], [], "DMY");
    expect(docs1).toHaveLength(1);
    expect(docs1[0].docNumber).toBe("DN-2026-09");
    expect(docs1[0].date).toBe("2026-09-15");
    expect(docs1[0].amountMinor).toBe(1260000);

    const cn = [
      "CREDIT NOTE",
      "Credit Note No: CN-2026-11",
      "Date: 18/09/2026",
      "Amount credited: 8,400.00",
    ].join("\n");
    const docs2 = extractDocs([cn], [], "DMY");
    expect(docs2).toHaveLength(1);
    expect(docs2[0].docNumber).toBe("CN-2026-11");
    expect(docs2[0].amountMinor).toBe(840000);
  });
});
