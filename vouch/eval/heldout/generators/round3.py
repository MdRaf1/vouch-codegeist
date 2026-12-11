"""Sealed held-out evaluation set v3: final measurement. Fresh layouts and
clean cases built to tempt false bounces (advance-less-balance invoices,
split statements, M/S prefixes, masked accounts, multi-sheet workbooks)."""
import json, os, shutil
from reportlab.lib.pagesizes import A4, landscape
from reportlab.pdfgen import canvas
import openpyxl

OUT = "/home/claude/heldout/cases_v3"
shutil.rmtree(OUT, ignore_errors=True); os.makedirs(OUT)
SETTINGS = {"entityName": "Acme Trading Ltd", "periodStart": "2026-01-01", "periodEnd": "2026-12-31",
            "currency": "BDT", "amountToleranceMinor": 100, "dateOrder": "DMY"}


def wf(m):
    v = abs(m); return ("-" if m < 0 else "") + f"{v // 100:,}.{v % 100:02d}"


def lk(m, dec=True):
    v = abs(m); w = str(v // 100)
    if len(w) > 3:
        h, t = w[:-3], w[-3:]; ps = []
        while len(h) > 2: ps.insert(0, h[-2:]); h = h[:-2]
        if h: ps.insert(0, h)
        w = ",".join(ps + [t])
    return w + (f".{v % 100:02d}" if dec else "")


def case(cid, kind, title, files, overall, codes, defect, extra, area="Revenue"):
    d = os.path.join(OUT, cid); os.makedirs(d)
    meta = {"issueKey": f"H3-{cid}", "ref": f"PBC-{cid}", "area": area, "kind": kind, "title": title, "sampleLines": [], "status": "submitted"}
    meta.update(extra); names = []
    for n, w in files:
        w(os.path.join(d, n)); names.append(n)
    json.dump({"id": cid, "kind": kind, "meta": meta, "settings": SETTINGS, "files": names,
               "expected": {"overall": overall, "codes": codes}, "defect": defect, "tags": ["held-out-v3"]},
              open(os.path.join(d, "case.json"), "w"), indent=2)


def ln(i, doc, iso, m):
    return {"id": i, "docNumber": doc, "date": iso, "amountMinor": m, "counterparty": "Vendor"}


def pdf(lines_by_page, size=A4, font="Helvetica"):
    def w(p):
        c = canvas.Canvas(p, pagesize=size); W, H = size
        for lines in lines_by_page:
            y = H - 50
            for item in lines:
                if isinstance(item, tuple):
                    x, txt = item
                else:
                    x, txt = 50, item
                c.setFont(font, 10); c.drawString(x, y, txt); y -= 15
            c.showPage()
        c.save()
    return w


# ---------- sample invoices ----------
def advance_invoice(doc, date_txt, gross, advance):
    return pdf([["SKYLINE INTERIORS LTD", "Banani C/A, Dhaka", "", f"INVOICE   {doc}", f"Invoice date  {date_txt}",
                 "Client: Acme Trading Ltd", "", "Office partition works (as per work order WO-77)", "",
                 (330, f"Invoice total        {wf(gross)}"), (330, f"Less: advance paid   ({wf(advance)})"),
                 (330, f"Balance due          {wf(gross - advance)}")]])


def slash_eq(doc, date_txt, m):
    return pdf([["ROYAL TRANSPORT AGENCY", "Tejgaon I/A, Dhaka", "", f"Cash Memo / Bill No: {doc}", f"Date: {date_txt}",
                 "M/S Acme Trading Ltd", "", "Truck hire Dhaka - Chattogram (2 trips)", "", (320, f"Total Tk. {lk(m, dec=False)}/=")]])


def hotel_folio(doc, date_txt, m):
    return pdf([["THE ORCHID BAY HOTEL, COX'S BAZAR", "", f"Guest Folio No. {doc}", f"Departure: {date_txt}",
                 "Company: Acme Trading Ltd (annual sales conference)", "", "Room charges          3 nights",
                 "Food & beverage", "Service charge 10%", "VAT 15%", "", (330, f"Grand Total   BDT {wf(m)}")]], size=landscape(A4))


def debit_note(doc, date_txt, m):
    return pdf([["DEBIT NOTE", "", f"Debit Note No: {doc}", f"Dated: {date_txt}", "To: Acme Trading Ltd",
                 "Being price difference on PO-5521 (rate revised by supplier)", "", f"Amount debited: {wf(m)}"]])


def two_invoices(a, b):
    def page(doc, date_txt, m):
        return ["HORIZON PACKAGING LTD", "", f"Invoice No. {doc}", f"Date {date_txt}", "Bill to: Acme Trading Ltd",
                "", "Corrugated boxes", "", (330, f"Invoice Amount: {wf(m)}"), "", (450, "Page 1 of 1")]
    return pdf([page(*a), page(*b)])


case("ZS-C1", "sample", "Interior works invoice, advance deducted", [("SKY-INV-0412.pdf", advance_invoice("SKY/INV/0412", "21/04/2026", 9800000, 4000000))],
     "pass", [], None, {"sampleLines": [ln("Z1-1", "SKY/INV/0412", "2026-04-21", 9800000)]}, area="Fixed assets")
case("ZS-C2", "sample", "Transport cash memos, '/=' amounts", [("RTA_bill_2207.pdf", slash_eq("RTA-2207", "07/07/2026", 12500000)), ("RTA_bill_2231.pdf", slash_eq("RTA-2231", "29/07/2026", 6200000))],
     "pass", [], None, {"sampleLines": [ln("Z2-1", "RTA-2207", "2026-07-07", 12500000), ln("Z2-2", "RTA-2231", "2026-07-29", 6200000)]}, area="Payables")
case("ZS-C3", "sample", "Cash memo, day-first ambiguous date", [("RTA_bill_2310.pdf", slash_eq("RTA-2310", "04/05/2026", 3150000))],
     "pass", [], None, {"sampleLines": [ln("Z3-1", "RTA-2310", "2026-05-04", 3150000)]}, area="Payables")
case("ZS-C4", "sample", "Hotel folio", [("orchid_folio_88213.pdf", hotel_folio("88213", "14-11-2026", 34567050))],
     "pass", [], None, {"sampleLines": [ln("Z4-1", "88213", "2026-11-14", 34567050)]}, area="Payables")
case("ZS-C5", "sample", "Supplier debit note", [("DN-2026-019.pdf", debit_note("DN-2026-019", "30.09.2026", 845000))],
     "pass", [], None, {"sampleLines": [ln("Z5-1", "DN-2026-019", "2026-09-30", 845000)]}, area="Payables")
case("ZS-C6", "sample", "Two invoices in one PDF", [("horizon_aug.pdf", two_invoices(("HPL-5501", "03/08/2026", 2760000), ("HPL-5544", "24/08/2026", 1138000)))],
     "pass", [], None, {"sampleLines": [ln("Z6-1", "HPL-5501", "2026-08-03", 2760000), ln("Z6-2", "HPL-5544", "2026-08-24", 1138000)]}, area="Payables")

case("ZS-D1", "sample", "Interior works invoice, total differs", [("SKY-INV-0455.pdf", advance_invoice("SKY/INV/0455", "12/06/2026", 9800000, 2000000))],
     "fail", ["AMOUNT_MISMATCH"], "linked", {"sampleLines": [ln("ZD1-1", "SKY/INV/0455", "2026-06-12", 8900000)]}, area="Fixed assets")
case("ZS-D2", "sample", "Horizon invoices, two of four missing", [("horizon_sep.pdf", two_invoices(("HPL-5601", "02/09/2026", 990000), ("HPL-5640", "21/09/2026", 1475000)))],
     "fail", ["MISSING_LINES"], "complete", {"sampleLines": [ln("ZD2-1", "HPL-5601", "2026-09-02", 990000), ln("ZD2-2", "HPL-5615", "2026-09-09", 660000), ln("ZD2-3", "HPL-5640", "2026-09-21", 1475000), ln("ZD2-4", "HPL-5652", "2026-09-28", 820000)]}, area="Payables")
case("ZS-D3", "sample", "Hotel folio, wrong date", [("orchid_folio_88301.pdf", hotel_folio("88301", "20-11-2026", 12100000))],
     "fail", ["DATE_MISMATCH"], "linked", {"sampleLines": [ln("ZD3-1", "88301", "2026-11-02", 12100000)]}, area="Payables")
case("ZS-D4", "sample", "Cash memo, '/=' amount differs", [("RTA_bill_2402.pdf", slash_eq("RTA-2402", "15/08/2026", 4750000))],
     "fail", ["AMOUNT_MISMATCH"], "linked", {"sampleLines": [ln("ZD4-1", "RTA-2402", "2026-08-15", 4570000)]}, area="Payables")
case("ZS-D5", "sample", "Debit note, amount differs", [("DN-2026-024.pdf", debit_note("DN-2026-024", "14.10.2026", 1260000))],
     "fail", ["AMOUNT_MISMATCH"], "linked", {"sampleLines": [ln("ZD5-1", "DN-2026-024", "2026-10-14", 1620000)]}, area="Payables")


# ---------- schedules ----------
def creditors_text_cells(path, rows, total_txt, title="Trade creditors as at 31 Dec 2026", blank=None):
    wb = openpyxl.Workbook(); ws = wb.active; ws.title = "Creditors"
    ws["A1"] = title; ws["A3"] = "Supplier"; ws["B3"] = "GL code"; ws["C3"] = "Balance"
    r = 4
    for i, (s, code, txt) in enumerate(rows):
        ws.cell(r, 1, s); ws.cell(r, 2, code)
        if i != blank: ws.cell(r, 3, txt)
        r += 1
    ws.cell(r, 1, "Grand total"); ws.cell(r, 3, total_txt)
    wb.save(path)


cred = [("Horizon Packaging Ltd", "2101", "3,45,000.00 Cr"), ("Royal Transport Agency", "2102", "1,87,500.00 Cr"), ("Skyline Interiors Ltd", "2103", "4,12,250.00 Cr")]
CRED_TOTAL = 94475000  # 944,750.00


def multi_sheet(path, rows, total, blank=None, title="Prepayments schedule - 31.12.2026"):
    wb = openpyxl.Workbook(); notes = wb.active; notes.title = "Notes"
    notes["A1"] = "Prepared by: Accounts dept."; notes["A2"] = "Reviewed by: Finance manager"
    ws = wb.create_sheet("Schedule")
    ws["A1"] = title; ws["A3"] = "Prepayment"; ws["B3"] = "Paid on"; ws["C3"] = "Unexpired amount"
    r = 4
    for i, (n, d, v) in enumerate(rows):
        ws.cell(r, 1, n); ws.cell(r, 2, d)
        if i != blank: ws.cell(r, 3, v / 100)
        r += 1
    ws.cell(r, 1, "Total prepayments"); ws.cell(r, 3, total / 100)
    wb.save(path)


prep = [("Insurance - fire & theft", "01/07/2026", 18000000), ("Office rent (Jan-Mar 2027)", "15/12/2026", 27000000), ("Software licence", "01/10/2026", 4500000)]
PREP_TOTAL = 49500000


def ageing_with_credits(path, total):
    wb = openpyxl.Workbook(); ws = wb.active
    ws["A1"] = "Receivables listing as at 31/12/2026"
    ws["A2"] = "Customer"; ws["B2"] = "Invoice balance"; ws["C2"] = "Unapplied credits"; ws["D2"] = "Net balance"
    rows = [("Bengal Retail Chain", 4325000, 0), ("Coastal Mart", 987500, -125000), ("Northstar Distributors", 0, -60000)]
    r = 3
    for n, a, cr in rows:
        ws.cell(r, 1, n); ws.cell(r, 2, a); ws.cell(r, 3, cr); ws.cell(r, 4, a + cr); r += 1
    ws.cell(r, 1, "Total"); ws.cell(r, 4, total / 100)
    wb.save(path)


AGE_TOTAL = (4325000 + 987500 - 125000 - 60000) * 100  # 5,127,500.00


def rep(lines):
    return pdf([lines], font="Courier")


case("ZK-C1", "schedule", "Trade creditors, text cells with Cr", [
    ("Creditors_31Dec2026.xlsx", lambda p: creditors_text_cells(p, cred, "9,44,750.00 Cr")),
    ("Creditors_Summary.pdf", rep(["Creditors Summary", "Acme Trading Ltd", "Period ending 31 Dec 2026", "Printed: 08/01/2027 16:02", "", f"Total creditors      {lk(CRED_TOTAL)} Cr"]))],
    "pass", [], None, {"schedule": {"asAt": "2026-12-31", "tbAmountMinor": CRED_TOTAL}}, area="Payables")
case("ZK-C2", "schedule", "Prepayments, schedule on second sheet", [
    ("Prepayments_2026.xlsx", lambda p: multi_sheet(p, prep, PREP_TOTAL)),
    ("Prepaid_expenses_ledger.pdf", rep(["Prepaid Expenses Ledger", "As at 31-12-2026", "Run date 04-01-2027", "", f"Balance c/f   {wf(PREP_TOTAL)}"]))],
    "pass", [], None, {"schedule": {"asAt": "2026-12-31", "tbAmountMinor": PREP_TOTAL}}, area="Prepayments")
case("ZK-C3", "schedule", "Receivables listing with credit balances", [
    ("Receivables_listing.xlsx", lambda p: ageing_with_credits(p, AGE_TOTAL)),
    ("AR_listing_export.pdf", rep(["Customer Balances Report", "Acme Trading Ltd", "As at 31/12/2026", "Generated on 05/01/2027", "", f"Net total   {wf(AGE_TOTAL)}"]))],
    "pass", [], None, {"schedule": {"asAt": "2026-12-31", "tbAmountMinor": AGE_TOTAL}}, area="Receivables")
case("ZK-C4", "schedule", "Trade creditors without TB", [
    ("Creditors_31Dec2026.xlsx", lambda p: creditors_text_cells(p, cred, "9,44,750.00 Cr")),
    ("Creditors_Summary.pdf", rep(["Creditors Summary", "Acme Trading Ltd", "Period ending 31 Dec 2026", "Printed: 08/01/2027 16:02", "", f"Total creditors      {lk(CRED_TOTAL)} Cr"]))],
    "pass", [], None, {"schedule": {"asAt": "2026-12-31"}}, area="Payables")

case("ZK-D1", "schedule", "Prepayments, schedule dated wrong", [
    ("Prepayments_2026.xlsx", lambda p: multi_sheet(p, prep, PREP_TOTAL, title="Prepayments schedule - 30.06.2026")),
    ("Prepaid_expenses_ledger.pdf", rep(["Prepaid Expenses Ledger", "As at 31-12-2026", "Run date 04-01-2027", "", f"Balance c/f   {wf(PREP_TOTAL)}"]))],
    "fail", ["WRONG_AS_AT"], "linked", {"schedule": {"asAt": "2026-12-31", "tbAmountMinor": PREP_TOTAL}}, area="Prepayments")
case("ZK-D2", "schedule", "Creditors schedule disagrees with report (no TB)", [
    ("Creditors_31Dec2026.xlsx", lambda p: creditors_text_cells(p, cred, "9,44,750.00 Cr")),
    ("Creditors_Summary.pdf", rep(["Creditors Summary", "Acme Trading Ltd", "Period ending 31 Dec 2026", "Printed: 08/01/2027 16:02", "", f"Total creditors      {lk(CRED_TOTAL + 2000000)} Cr"]))],
    "fail", ["SCHEDULE_REPORT_MISMATCH"], "source", {"schedule": {"asAt": "2026-12-31"}}, area="Payables")
case("ZK-D3", "schedule", "Prepayments with a blank amount", [
    ("Prepayments_2026.xlsx", lambda p: multi_sheet(p, prep, PREP_TOTAL, blank=1)),
    ("Prepaid_expenses_ledger.pdf", rep(["Prepaid Expenses Ledger", "As at 31-12-2026", "Run date 04-01-2027", "", f"Balance c/f   {wf(PREP_TOTAL)}"]))],
    "fail", ["BLANK_AMOUNTS"], "complete", {"schedule": {"asAt": "2026-12-31", "tbAmountMinor": PREP_TOTAL}}, area="Prepayments")
case("ZK-D4", "schedule", "Creditors differ from TB", [
    ("Creditors_31Dec2026.xlsx", lambda p: creditors_text_cells(p, cred, "9,44,750.00 Cr")),
    ("Creditors_Summary.pdf", rep(["Creditors Summary", "Acme Trading Ltd", "Period ending 31 Dec 2026", "Printed: 08/01/2027 16:02", "", f"Total creditors      {lk(CRED_TOTAL)} Cr"]))],
    "fail", ["SCHEDULE_TB_MISMATCH"], "source", {"schedule": {"asAt": "2026-12-31", "tbAmountMinor": CRED_TOTAL + 4500000}}, area="Payables")
case("ZK-D5", "schedule", "Receivables listing without report", [
    ("Receivables_listing.xlsx", lambda p: ageing_with_credits(p, AGE_TOTAL))],
    "fail", ["NO_REPORT"], "source", {"schedule": {"asAt": "2026-12-31", "tbAmountMinor": AGE_TOTAL}}, area="Receivables")


# ---------- statements ----------
def stmt(holder, acct, period_line, days, pages=(1,), total=1, extra_top=None):
    pg_lines = []
    for p in pages:
        L = ["EASTERN DELTA BANK PLC", "Gulshan Branch", "", holder, acct]
        if extra_top: L.append(extra_top)
        L += [period_line, "", "Opening Balance                         4,10,250.00"]
        for i, d in enumerate(days):
            L.append(f"{d}   Clearing cheque {p}{i:02d}            25,000.00       1,10,000.00")
        L += ["Closing Balance                         4,95,250.00", "", (450, f"Page {p} of {total}")]
        pg_lines.append(L)
    return pdf(pg_lines)


DEC_DAYS = ["03/12/2026", "10/12/2026", "17/12/2026", "28/12/2026"]
dm = lambda s="2026-12-01", e="2026-12-31", mo=False: {"document": {"accountRef": "8812", "periodStart": s, "periodEnd": e, "monthly": mo}}
case("ZB-C1", "document", "Statement with opening and closing balances", [
    ("EDB_8812_Dec.pdf", stmt("Account Name : ACME TRADING LTD.", "Account No. : 0011-0220-8812", "Period: 01/12/2026-31/12/2026", DEC_DAYS, extra_top="Statement Date: 31/12/2026"))],
    "pass", [], None, dm(), area="Cash")
case("ZB-C2", "document", "Statement period written as a month", [
    ("EDB_8812_Dec_month.pdf", stmt("Account Name : ACME TRADING LTD.", "Account No. : 0011-0220-8812", "Statement for the month of December 2026", DEC_DAYS))],
    "pass", [], None, dm(), area="Cash")
case("ZB-C3", "document", "December statement split into two files", [
    ("EDB_8812_Dec_part1.pdf", stmt("Account Name : ACME TRADING LTD.", "Account No. : 0011-0220-8812", "Period: 01/12/2026-15/12/2026", DEC_DAYS[:2])),
    ("EDB_8812_Dec_part2.pdf", stmt("Account Name : ACME TRADING LTD.", "Account No. : 0011-0220-8812", "Period: 16/12/2026-31/12/2026", DEC_DAYS[2:]))],
    "pass", [], None, dm(), area="Cash")
case("ZB-C4", "document", "Statement, M/S prefix and Limited", [
    ("EDB_8812_Dec_ms.pdf", stmt("Account Title: M/S ACME TRADING LIMITED", "Account No. : 0011-0220-8812", "Period: 01/12/2026-31/12/2026", DEC_DAYS))],
    "pass", [], None, dm(), area="Cash")
case("ZB-C5", "document", "Statement, masked account number", [
    ("EDB_masked_Dec.pdf", stmt("Account Name : ACME TRADING LTD.", "Account No. : XXXXXXXX8812", "Period: 01/12/2026-31/12/2026", DEC_DAYS))],
    "pass", [], None, dm(), area="Cash")

case("ZB-D1", "document", "Statement for transposed account (8821)", [
    ("EDB_8821_Dec.pdf", stmt("Account Name : ACME TRADING LTD.", "Account No. : 0011-0220-8821", "Period: 01/12/2026-31/12/2026", DEC_DAYS))],
    "fail", ["WRONG_ACCOUNT"], "linked", dm(), area="Cash")
case("ZB-D2", "document", "Statement ends 29 December", [
    ("EDB_8812_Dec_short.pdf", stmt("Account Name : ACME TRADING LTD.", "Account No. : 0011-0220-8812", "Period: 01/12/2026-29/12/2026", DEC_DAYS))],
    "fail", ["PERIOD_SHORT"], "complete", dm(), area="Cash")
case("ZB-D3", "document", "Statement, page 2 of 2 missing", [
    ("EDB_8812_Dec_p1.pdf", stmt("Account Name : ACME TRADING LTD.", "Account No. : 0011-0220-8812", "Period: 01/12/2026-31/12/2026", DEC_DAYS, pages=(1,), total=2))],
    "fail", ["PAGES_MISSING"], "complete", dm(), area="Cash")
def mon(m, start, end):
    return stmt("Account Name : ACME TRADING LTD.", "Account No. : 0011-0220-8812", f"Period: {start}-{end}", [start, end])
case("ZB-D4", "document", "Monthly series, October twice and November missing", [
    ("EDB_Oct.pdf", mon("Oct", "01/10/2026", "31/10/2026")), ("EDB_Oct_copy.pdf", mon("Oct", "01/10/2026", "31/10/2026")), ("EDB_Dec.pdf", mon("Dec", "01/12/2026", "31/12/2026"))],
    "fail", ["MONTHS_MISSING"], "complete", dm("2026-10-01", "2026-12-31", True), area="Cash")
case("ZB-D5", "document", "Statement for a sister company", [
    ("EDB_8812_Dec_textiles.pdf", stmt("Account Title: M/S ACME TEXTILES LTD", "Account No. : 0011-0220-8812", "Period: 01/12/2026-31/12/2026", DEC_DAYS))],
    "fail", ["WRONG_ENTITY"], "linked", dm(), area="Cash")

print(len(os.listdir(OUT)), "cases written")
