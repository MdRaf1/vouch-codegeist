import { describe, expect, test } from 'vitest';
import * as XLSX from 'xlsx';
import {
  excelSerialToIso,
  parseSpreadsheetBuffer,
  summarizeSheet,
} from '../../src/domain/sheet';

describe('spreadsheet summary and parsing', () => {
  test('ageing sheet with 2 title rows, 3 customers with subtotals, and Grand Total', () => {
    const rows: string[][] = [
      ['Acme Corp — AR Ageing Schedule'],
      ['As at: 31/12/2026'],
      ['Customer', '0-30', '31-60', '61-90', '>90', 'Total'],
      ['Alpha Ltd', '10,000.00', '2,500.00', '0.00', '0.00', '12,500.00'],
      ['Subtotal', '10,000.00', '2,500.00', '0.00', '0.00', '12,500.00'],
      ['Beta Trading', '5,000.00', '0.00', '1,500.00', '0.00', '6,500.00'],
      ['Beta Trading Total', '5,000.00', '0.00', '1,500.00', '0.00', '6,500.00'],
      ['Gamma Industries', '20,000.00', '10,000.00', '5,200.00', '0.00', '35,200.00'],
      ['', 'Sub-total', '', '', '', '35,200.00'],
      ['Grand Total', '35,000.00', '12,500.00', '6,700.00', '0.00', '54,200.00'],
      ['Prepared by: Finance Team'],
    ];

    const summary = summarizeSheet(rows, 'DMY', 'Ageing');

    expect(summary.name).toBe('Ageing');
    expect(summary.headerRow).toBe(3);
    expect(summary.amountColumn).toBe('Total');
    expect(summary.dataRows).toBe(3);
    expect(summary.sumMinor).toBe(5420000);
    expect(summary.labelledTotalMinor).toBe(5420000);
    expect(summary.blankAmountRows).toEqual([]);
    expect(summary.metaDates).toEqual([
      { label: 'As at', iso: '2026-12-31', ambiguous: false },
    ]);
  });

  test('XLSX cell holding string "54,200.00" and Excel serial date 46387', () => {
    expect(excelSerialToIso(46387)).toBe('2026-12-31');

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([
      ['As at', 46387],
      ['Customer', 'Amount'],
      ['Acme Corp', '54,200.00'],
      ['Total', '54,200.00'],
    ]);
    // Ensure C/B cells preserve string type for "54,200.00"
    ws['B3'] = { t: 's', v: '54,200.00' };
    ws['B4'] = { t: 's', v: '54,200.00' };
    XLSX.utils.book_append_sheet(wb, ws, 'AR');

    const buf = new Uint8Array(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
    const { sheets, textPages } = parseSpreadsheetBuffer(buf, 'ar.xlsx', 'DMY');

    expect(sheets).toHaveLength(1);
    expect(sheets[0].name).toBe('AR');
    expect(sheets[0].headerRow).toBe(2);
    expect(sheets[0].amountColumn).toBe('Amount');
    expect(sheets[0].dataRows).toBe(1);
    expect(sheets[0].sumMinor).toBe(5420000);
    expect(sheets[0].labelledTotalMinor).toBe(5420000);
    expect(sheets[0].metaDates).toEqual([
      { label: 'As at', iso: '2026-12-31', ambiguous: false },
    ]);
    expect(textPages.length).toBeGreaterThanOrEqual(1);
    expect(textPages.join('\n')).toContain('54,200.00');
  });

  test('blank amount on sheet row 14 records blankAmountRows: [14]', () => {
    const rows: string[][] = [
      ['Customer', 'Balance'], // row 1
    ];
    for (let sheetRow = 2; sheetRow <= 15; sheetRow += 1) {
      rows.push([
        `Customer ${sheetRow}`,
        sheetRow === 14 ? '' : '1,000.00',
      ]);
    }
    rows.push(['Total', '13,000.00']); // row 16

    const summary = summarizeSheet(rows, 'DMY');

    expect(summary.headerRow).toBe(1);
    expect(summary.amountColumn).toBe('Balance');
    expect(summary.blankAmountRows).toEqual([14]);
    expect(summary.dataRows).toBe(14);
    expect(summary.sumMinor).toBe(1300000);
    expect(summary.labelledTotalMinor).toBe(1300000);
  });

  test('CSV report metadata lines populate reportName and metaDates', () => {
    const csv = [
      'Report: AR Ageing Summary',
      'Run date: 05/01/2027',
      'As at: 31/12/2026',
      '',
      'Customer,0-30,31-60,Total',
      'Alpha Ltd,10000.00,2500.00,12500.00',
      'Total,10000.00,2500.00,12500.00',
    ].join('\n');

    const { sheets, textPages } = parseSpreadsheetBuffer(
      new TextEncoder().encode(csv),
      'ar-ageing.csv',
      'DMY'
    );

    expect(sheets).toHaveLength(1);
    expect(sheets[0].reportName).toBe('AR Ageing Summary');
    expect(sheets[0].headerRow).toBe(5);
    expect(sheets[0].amountColumn).toBe('Total');
    expect(sheets[0].sumMinor).toBe(1250000);
    expect(sheets[0].labelledTotalMinor).toBe(1250000);
    expect(sheets[0].metaDates).toEqual([
      { label: 'Run date', iso: '2027-01-05', ambiguous: true },
      { label: 'As at', iso: '2026-12-31', ambiguous: false },
    ]);
    expect(textPages.length).toBeGreaterThanOrEqual(1);
  });

  test('does not exclude customer name starting with "Total" and chunks large sheets to <= 6000 chars per page', () => {
    const rows: string[][] = [['Customer', 'Outstanding']];
    for (let i = 1; i <= 250; i += 1) {
      const name = i === 1 ? 'Total Logistics Ltd' : `Customer Number ${String(i).padStart(4, '0')} Holdings International`;
      rows.push([name, '100.00']);
    }
    rows.push(['Grand Total', '"25,000.00"']);

    const csv = rows.map((r) => r.join(',')).join('\n');
    const { sheets, textPages } = parseSpreadsheetBuffer(
      new TextEncoder().encode(csv),
      'large.csv',
      'DMY'
    );

    expect(sheets[0].dataRows).toBe(250);
    expect(sheets[0].sumMinor).toBe(2500000);
    expect(sheets[0].labelledTotalMinor).toBe(2500000);
    expect(textPages.length).toBeGreaterThan(1);
    for (const page of textPages) {
      expect(page.length).toBeLessThanOrEqual(6000);
    }
  });

  test('XLSX date-formatted numeric serial cells render as ISO dates in textPages', () => {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([
      ['As at', 46387],
      ['Customer', 'Invoice Date', 'Amount'],
      ['Acme Corp', 46387, 54200],
      ['Total', '', 54200],
    ]);
    ws['B1'] = { t: 'n', v: 46387, z: 'dd/mm/yyyy' };
    ws['B3'] = { t: 'n', v: 46387, z: 'yyyy-mm-dd' };
    XLSX.utils.book_append_sheet(wb, ws, 'AR');

    const buf = new Uint8Array(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
    const { sheets, textPages } = parseSpreadsheetBuffer(buf, 'dated.xlsx', 'DMY');

    const rendered = textPages.join('\n');
    expect(rendered).toContain('As at,2026-12-31');
    expect(rendered).toContain('Acme Corp,2026-12-31,54200');
    expect(rendered).not.toContain('46387');
    expect(sheets[0].metaDates).toEqual([
      { label: 'As at', iso: '2026-12-31', ambiguous: false },
    ]);
    expect(sheets[0].sumMinor).toBe(5420000);
  });

  test('extracts inline as at / as on / as of dates from title cells', () => {
    const rows: string[][] = [
      ['Trade receivables ageing as at 31 December 2026'],
      ['Balance as on 31/12/2026'],
      ['Customer', 'Total'],
      ['Alpha Ltd', '12,84,350.00 Dr'],
    ];
    const summary = summarizeSheet(rows, 'DMY');
    expect(summary.metaDates).toEqual([
      { label: 'as at', iso: '2026-12-31', ambiguous: false },
      { label: 'as on', iso: '2026-12-31', ambiguous: false },
    ]);
    expect(summary.sumMinor).toBe(128435000);
  });

  test('sheet without amount-like header returns nulls', () => {
    const rows: string[][] = [
      ['Notes', 'Owner'],
      ['Check bank rec', 'Alice'],
    ];
    const summary = summarizeSheet(rows, 'DMY');
    expect(summary.headerRow).toBeNull();
    expect(summary.amountColumn).toBeNull();
    expect(summary.dataRows).toBe(0);
    expect(summary.sumMinor).toBeNull();
    expect(summary.labelledTotalMinor).toBeNull();
    expect(summary.blankAmountRows).toEqual([]);
  });

  test.each([
    "Total Outstanding",
    "NBV",
    "Net Book Value",
    "Value",
    "Accrued amount",
    "Closing balance BDT",
    "Closing balance (Tk.)",
    "Amount ($)",
    "Value (৳)",
  ])("detects flexible amount header %s", (header) => {
    const rows: string[][] = [
      ["Account", header],
      ["Line 1", "10,000.00"],
      ["Line 2", "5,000.00"],
      ["Total", "15,000.00"],
    ];
    const summary = summarizeSheet(rows, "DMY");
    expect(summary.headerRow).toBe(1);
    expect(summary.amountColumn).toBe(header);
    expect(summary.dataRows).toBe(2);
    expect(summary.sumMinor).toBe(1500000);
    expect(summary.labelledTotalMinor).toBe(1500000);
  });

  test("AP ageing with Vendor | Current | 1-30 | 31-60 | 60+ | Total Outstanding picks Total Outstanding", () => {
    const rows: string[][] = [
      ["Accounts Payable Ageing as at 31/12/2026"],
      ["Vendor", "Current", "1-30", "31-60", "60+", "Total Outstanding"],
      ["Alpha Supply", "1000", "200", "0", "0", "1200"],
      ["Beta Trade", "500", "300", "100", "50", "950"],
      ["Grand Total", "1500", "500", "100", "50", "2150"],
    ];
    const summary = summarizeSheet(rows, "DMY");
    expect(summary.headerRow).toBe(2);
    expect(summary.amountColumn).toBe("Total Outstanding");
    expect(summary.sumMinor).toBe(215000);
    expect(summary.labelledTotalMinor).toBe(215000);
  });

  test("excludes Sales subtotal and Finance subtotal rows from the sum", () => {
    const rows: string[][] = [
      ["Department", "Employee", "Accrued amount"],
      ["Sales", "Rafiq", "10,000.00"],
      ["Sales", "Nadia", "15,000.00"],
      ["Sales subtotal", "", "25,000.00"],
      ["Finance", "Karim", "20,000.00"],
      ["Finance subtotal", "", "20,000.00"],
      ["Grand Total", "", "45,000.00"],
    ];
    const summary = summarizeSheet(rows, "DMY");
    expect(summary.headerRow).toBe(1);
    expect(summary.amountColumn).toBe("Accrued amount");
    expect(summary.dataRows).toBe(3);
    expect(summary.sumMinor).toBe(4500000);
    expect(summary.labelledTotalMinor).toBe(4500000);
  });

  test("detects CSV header Item code, Description, Value", () => {
    const csv = [
      "Item code,Description,Value",
      "FA-01,Forklift,250000.00",
      "FA-02,Generator,150000.00",
      "Total,,400000.00",
    ].join("\n");
    const { sheets } = parseSpreadsheetBuffer(
      new TextEncoder().encode(csv),
      "inventory.csv",
      "DMY"
    );
    expect(sheets).toHaveLength(1);
    expect(sheets[0].headerRow).toBe(1);
    expect(sheets[0].amountColumn).toBe("Value");
    expect(sheets[0].dataRows).toBe(2);
    expect(sheets[0].sumMinor).toBe(40000000);
    expect(sheets[0].labelledTotalMinor).toBe(40000000);
  });

  test("prefers preferred header keywords over generic ones and breaks ties rightmost", () => {
    const rows: string[][] = [
      ["Asset", "Cost", "Accum Depr", "NBV"],
      ["Truck", "500000", "100000", "400000"],
      ["Van", "300000", "50000", "250000"],
      ["Total", "800000", "150000", "650000"],
    ];
    const summary = summarizeSheet(rows, "DMY");
    expect(summary.amountColumn).toBe("NBV");
    expect(summary.sumMinor).toBe(65000000);
  });

  test("fallback uses rightmost mostly-numeric column only when sum equals labelled total", () => {
    const matchingRows: string[][] = [
      ["Code", "Category", "FY2026"],
      ["A1", "Widget", "100.00"],
      ["A2", "Gadget", "250.00"],
      ["Total", "", "350.00"],
    ];
    const matched = summarizeSheet(matchingRows, "DMY");
    expect(matched.headerRow).toBe(1);
    expect(matched.amountColumn).toBe("FY2026");
    expect(matched.sumMinor).toBe(35000);
    expect(matched.labelledTotalMinor).toBe(35000);

    const mismatchedRows: string[][] = [
      ["Code", "Category", "FY2026"],
      ["A1", "Widget", "100.00"],
      ["A2", "Gadget", "250.00"],
      ["Total", "", "999.00"],
    ];
    const mismatched = summarizeSheet(mismatchedRows, "DMY");
    expect(mismatched.headerRow).toBeNull();
    expect(mismatched.sumMinor).toBeNull();
  });

  test("excludes Total prepayments row from sum and sets labelledTotalMinor", () => {
    const rows: string[][] = [
      ["Description", "Amount"],
      ["Insurance", "12,000.00"],
      ["Rent", "8,000.00"],
      ["Total prepayments", "20,000.00"],
    ];
    const summary = summarizeSheet(rows, "DMY");
    expect(summary.dataRows).toBe(2);
    expect(summary.sumMinor).toBe(2000000);
    expect(summary.labelledTotalMinor).toBe(2000000);
  });

  test("running-total guard treats last unlabelled row equal to sum above as labelledTotalMinor", () => {
    const rows: string[][] = [
      ["Description", "Amount"],
      ["Insurance", "12,000.00"],
      ["Rent", "8,000.00"],
      ["", "20,000.00"],
    ];
    const summary = summarizeSheet(rows, "DMY");
    expect(summary.dataRows).toBe(2);
    expect(summary.sumMinor).toBe(2000000);
    expect(summary.labelledTotalMinor).toBe(2000000);
  });

  test("extracts unambiguous schedule title date in first 3 rows as labelled as-at", () => {
    const rows: string[][] = [
      ["Prepayments schedule - 30.06.2026"],
      ["Description", "Amount"],
      ["Insurance", "12,000.00"],
      ["Total prepayments", "12,000.00"],
    ];
    const summary = summarizeSheet(rows, "DMY");
    expect(summary.metaDates).toContainEqual({
      label: "as at",
      iso: "2026-06-30",
      ambiguous: false,
    });
  });

  test("extracts ambiguous schedule title date in first 3 rows with ambiguous flag", () => {
    const rows: string[][] = [
      ["Prepayments schedule - 06.05.2026"],
      ["Description", "Amount"],
      ["Insurance", "12,000.00"],
      ["Total prepayments", "12,000.00"],
    ];
    const summary = summarizeSheet(rows, "DMY");
    expect(summary.metaDates).toContainEqual({
      label: "as at",
      iso: "2026-05-06",
      ambiguous: true,
    });
  });

  test("prefers latest-dated column over prior-year comparative and never chooses Movement", () => {
    const rows: string[][] = [
      ["Account", "Balance 31.12.2026", "Balance 31.12.2025", "Movement"],
      ["Cash", "15,000.00", "10,000.00", "5,000.00"],
      ["Bank", "25,000.00", "20,000.00", "5,000.00"],
      ["Total", "40,000.00", "30,000.00", "10,000.00"],
    ];
    const summary = summarizeSheet(rows, "DMY");
    expect(summary.amountColumn).toBe("Balance 31.12.2026");
    expect(summary.labelledTotalMinor).toBe(4000000);
    expect(summary.candidateColumns?.map((c) => c.header)).toEqual([
      "Balance 31.12.2026",
      "Balance 31.12.2025",
    ]);
    expect(summary.candidateColumns?.[0].headerDateIso).toBe("2026-12-31");
    expect(summary.candidateColumns?.[1].headerDateIso).toBe("2025-12-31");
  });


  test("scales amounts when title/header specifies thousands (BDT '000), lakh, or millions, and ignores literal numbers", () => {
    const rowsThousands: string[][] = [
      ["Security Deposits Schedule (Amounts in BDT '000)"],
      ["As at", "31 Dec 2026"],
      ["Description", "Amount"],
      ["Office lease", "12,500"],
      ["Warehouse lease", "9,000"],
      ["Total", "21,500"],
    ];
    const sumK = summarizeSheet(rowsThousands, "DMY");
    expect(sumK.unitScale).toBe(1000);
    expect(sumK.sumMinor).toBe(2150000000);
    expect(sumK.labelledTotalMinor).toBe(2150000000);

    const rowsLakh: string[][] = [
      ["Fixed Assets (in lakh)"],
      ["Asset", "NBV"],
      ["Plant", "15"],
      ["Total", "15"],
    ];
    const sumL = summarizeSheet(rowsLakh, "DMY");
    expect(sumL.unitScale).toBe(100000);
    expect(sumL.labelledTotalMinor).toBe(150000000);

    const rowsMillions: string[][] = [
      ["Revenue Summary (USD Millions)"],
      ["Segment", "Total"],
      ["Core", "4.5"],
      ["Total", "4.5"],
    ];
    const sumM = summarizeSheet(rowsMillions, "DMY");
    expect(sumM.unitScale).toBe(1000000);
    expect(sumM.labelledTotalMinor).toBe(450000000);

    const rowsLiteral: string[][] = [
      ["Schedule of 20,000 items"],
      ["Item", "Amount"],
      ["A", "1,000.00"],
      ["Total", "1,000.00"],
    ];
    const sumLit = summarizeSheet(rowsLiteral, "DMY");
    expect(sumLit.unitScale).toBeUndefined();
    expect(sumLit.labelledTotalMinor).toBe(100000);
  });

  test("scans detail rows placed below a top total row and catches blank detail rows", () => {
    const cleanRows: string[][] = [
      ["Description", "Amount"],
      ["Total security deposits", "50,000.00"],
      ["Office lease", "30,000.00"],
      ["Warehouse lease", "20,000.00"],
    ];
    const clean = summarizeSheet(cleanRows, "DMY");
    expect(clean.labelledTotalMinor).toBe(5000000);
    expect(clean.sumMinor).toBe(5000000);
    expect(clean.dataRows).toBe(2);
    expect(clean.blankAmountRows).toEqual([]);

    const blankRows: string[][] = [
      ["Description", "Amount"],
      ["Total security deposits", "50,000.00"],
      ["Office lease", "30,000.00"],
      ["Warehouse lease", ""],
      ["Utility deposit", "20,000.00"],
    ];
    const withBlank = summarizeSheet(blankRows, "DMY");
    expect(withBlank.labelledTotalMinor).toBe(5000000);
    expect(withBlank.dataRows).toBe(3);
    expect(withBlank.blankAmountRows).toEqual([4]);
  });

  test("grouped schedule continuation row with empty customer cell, order ref, and blank amount is recorded in blankAmountRows", () => {
    const rows: string[][] = [
      ["Customer", "Order Ref", "Amount"],
      ["Acme Corp", "ORD-101", "50,000.00"],
      ["", "ORD-102", ""],
      ["Beta Ltd", "ORD-103", "25,000.00"],
    ];
    const summary = summarizeSheet(rows, "DMY");
    expect(summary.dataRows).toBe(3);
    expect(summary.blankAmountRows).toEqual([3]);
    expect(summary.sumMinor).toBe(7500000);
  });
});
