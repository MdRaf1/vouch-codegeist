"""Sealed held-out evaluation set v2 (fresh layouts, written after the v1 parser fixes)."""
import csv, json, os, shutil
from reportlab.lib.pagesizes import A4, landscape
from reportlab.pdfgen import canvas
import openpyxl

OUT = "/home/claude/heldout/cases_v2"
shutil.rmtree(OUT, ignore_errors=True)
os.makedirs(OUT)
SETTINGS = {"entityName": "Acme Trading Ltd", "periodStart": "2026-01-01", "periodEnd": "2026-12-31",
            "currency": "BDT", "amountToleranceMinor": 100, "dateOrder": "DMY"}


def western(m, dec=True):
    v = abs(m); s = f"{v // 100:,}" + (f".{v % 100:02d}" if dec else "")
    return ("-" if m < 0 else "") + s


def lakh(m, dec=True):
    v = abs(m); whole = str(v // 100)
    if len(whole) > 3:
        head, tail = whole[:-3], whole[-3:]; parts = []
        while len(head) > 2:
            parts.insert(0, head[-2:]); head = head[:-2]
        if head: parts.insert(0, head)
        whole = ",".join(parts + [tail])
    return whole + (f".{v % 100:02d}" if dec else "")


def case(cid, kind, title, files, overall, codes, defect, extra, area="Revenue"):
    d = os.path.join(OUT, cid); os.makedirs(d)
    meta = {"issueKey": f"H2-{cid}", "ref": f"PBC-{cid}", "area": area, "kind": kind, "title": title, "sampleLines": [], "status": "submitted"}
    meta.update(extra)
    names = []
    for n, w in files:
        w(os.path.join(d, n)); names.append(n)
    json.dump({"id": cid, "kind": kind, "meta": meta, "settings": SETTINGS, "files": names,
               "expected": {"overall": overall, "codes": codes}, "defect": defect, "tags": ["held-out-v2"]},
              open(os.path.join(d, "case.json"), "w"), indent=2)


def line(i, doc, iso, m):
    return {"id": i, "docNumber": doc, "date": iso, "amountMinor": m, "counterparty": "Vendor"}


# ---------------- invoices ----------------
def dotted(doc, date_txt, m):
    """Dot-leader label/value lines; amount lakh without decimals."""
    def w(p):
        c = canvas.Canvas(p, pagesize=A4); W, H = A4
        c.setFont("Helvetica-Bold", 13); c.drawString(50, H - 60, "PADMA ELECTRICALS & ENGINEERING")
        c.setFont("Courier", 10)
        rows = [("Invoice Number", doc), ("Invoice Date", date_txt), ("Customer", "Acme Trading Ltd"),
                ("Work description", "Rewiring of warehouse block B"), ("Amount (BDT)", lakh(m, dec=False))]
        y = H - 100
        for k, v in rows:
            c.drawString(50, y, f"{k} {'.' * (28 - len(k))} {v}"); y -= 16
        c.drawString(50, y - 20, "Payment within 30 days of invoice date.")
        c.save()
    return w


def vat_invoice(doc, date_txt, total, sub):
    """VAT invoice with Sub-total, VAT 15% and Net Payable lines (must pick the payable)."""
    def w(p):
        c = canvas.Canvas(p, pagesize=A4); W, H = A4
        c.setFont("Helvetica-Bold", 14); c.drawString(50, H - 60, "GREENFIELD AGRO PRODUCTS LTD")
        c.setFont("Helvetica", 10)
        c.drawString(50, H - 85, f"Mushak-6.3 Invoice No. {doc}")
        c.drawString(50, H - 100, f"Issue Date: {date_txt}")
        c.drawString(50, H - 115, "Purchaser: Acme Trading Ltd, Motijheel, Dhaka")
        c.drawString(50, H - 150, "Description                      Qty     Rate        Value")
        c.drawString(50, H - 168, "Packaged rice 25kg bags            40      as agreed")
        c.drawString(300, H - 210, f"Sub-total: {western(sub)}")
        c.drawString(300, H - 225, f"VAT 15%: {western(total - sub)}")
        c.drawString(300, H - 245, f"Net Payable: {western(total)}")
        c.save()
    return w


def money_receipt(doc, date_txt, m):
    def w(p):
        c = canvas.Canvas(p, pagesize=A4); W, H = A4
        c.setFont("Helvetica-Bold", 14); c.drawString(50, H - 60, "MONEY RECEIPT")
        c.setFont("Helvetica", 10)
        c.drawString(50, H - 85, f"Receipt No. {doc}")
        c.drawString(350, H - 85, f"Date {date_txt}")
        c.drawString(50, H - 115, "Received with thanks from Acme Trading Ltd")
        c.drawString(50, H - 130, f"the sum of Taka {western(m)} by cheque, against security deposit.")
        c.drawString(50, H - 170, "For Bluebay Properties Ltd")
        c.save()
    return w


def iso_slash_invoice(doc, date_txt, m):
    """Foreign supplier, date yyyy/mm/dd, USD-style labels."""
    def w(p):
        c = canvas.Canvas(p, pagesize=landscape(A4)); W, H = landscape(A4)
        c.setFont("Helvetica-Bold", 15); c.drawString(60, H - 60, "SHENZHOU MACHINERY CO., LTD.")
        c.setFont("Helvetica", 10)
        c.drawString(60, H - 85, f"PROFORMA / COMMERCIAL INVOICE   No: {doc}")
        c.drawString(60, H - 100, f"Date: {date_txt}")
        c.drawString(60, H - 115, "Consignee: Acme Trading Ltd, Chattogram EPZ")
        c.drawString(60, H - 150, "Item                    Model        Qty     Unit price")
        c.drawString(60, H - 168, "Bag sealing machine      SZ-400       2       as quoted")
        c.drawString(500, H - 220, f"TOTAL AMOUNT: {western(m)}")
        c.save()
    return w


def ordinal_invoice(doc, date_txt, m):
    def w(p):
        c = canvas.Canvas(p, pagesize=A4); W, H = A4
        c.setFont("Times-Bold", 16); c.drawString(50, H - 60, "Kingfisher Print House")
        c.setFont("Times-Roman", 11)
        c.drawString(50, H - 90, f"Our ref. {doc}")
        c.drawString(50, H - 105, f"{date_txt}")
        c.drawString(50, H - 130, "To the Accounts Manager, Acme Trading Ltd")
        c.drawString(50, H - 160, "Being the charges for printing 5,000 product catalogues.")
        c.drawString(50, H - 190, f"Total due: Tk. {western(m)}")
        c.save()
    return w


def batch_no_markers(invoices):
    """Merged PDF, no Page x of y; a continuation page has no doc number and only the total."""
    def w(p):
        c = canvas.Canvas(p, pagesize=A4); W, H = A4
        for doc, date_txt, m, cont in invoices:
            c.setFont("Helvetica-Bold", 13); c.drawString(50, H - 60, "DELTA COURIER SERVICES")
            c.setFont("Helvetica", 10)
            c.drawString(50, H - 85, f"Consignment Bill {doc}")
            c.drawString(50, H - 100, f"Bill date {date_txt}")
            if cont:
                for i in range(10):
                    c.drawString(60, H - 130 - i * 14, f"Parcel AWB 77{i}01{i}  Dhaka-Sylhet  2.5 kg")
                c.showPage(); c.setFont("Helvetica", 10)
                for i in range(4):
                    c.drawString(60, H - 60 - i * 14, f"Parcel AWB 88{i}02{i}  Dhaka-Khulna  1.0 kg")
                c.drawString(350, H - 150, f"Bill total {western(m)}")
            else:
                c.drawString(350, H - 150, f"Bill total {western(m)}")
            c.showPage()
        c.save()
    return w


# Sample clean x6
case("VS-C1", "sample", "Contractor invoices, dot leaders", [
    ("PE-INV-1187.pdf", dotted("PE/INV/1187", "14-09-2026", 18450000)),
    ("PE-INV-1203.pdf", dotted("PE/INV/1203", "02-10-2026", 3200000))],
    "pass", [], None, {"sampleLines": [line("V1-1", "PE/INV/1187", "2026-09-14", 18450000), line("V1-2", "PE/INV/1203", "2026-10-02", 3200000)]})
case("VS-C2", "sample", "VAT invoices with sub-total lines", [
    ("GAP_6.3_00451.pdf", vat_invoice("GAP-00451", "19/06/2026", 1150000, 1000000))],
    "pass", [], None, {"sampleLines": [line("V2-1", "GAP-00451", "2026-06-19", 1150000)]}, area="Payables")
case("VS-C3", "sample", "Security deposit receipt", [
    ("receipt_MR5520.pdf", money_receipt("MR-5520", "03.03.2026", 2500000))],
    "pass", [], None, {"sampleLines": [line("V3-1", "MR-5520", "2026-03-03", 2500000)]}, area="Payables")
case("VS-C4", "sample", "Import invoice, yyyy/mm/dd", [
    ("SZM_CI_2026_0388.pdf", iso_slash_invoice("SZM2026-0388", "2026/05/21", 487500000))],
    "pass", [], None, {"sampleLines": [line("V4-1", "SZM2026-0388", "2026-05-21", 487500000)]}, area="Fixed assets")
case("VS-C5", "sample", "Printing invoice, ordinal date", [
    ("kingfisher_KPH-2291.pdf", ordinal_invoice("KPH-2291", "14th September 2026", 6875000))],
    "pass", [], None, {"sampleLines": [line("V5-1", "KPH-2291", "2026-09-14", 6875000)]}, area="Payables")
case("VS-C6", "sample", "Courier bills, merged without page markers", [
    ("delta_bills_q4.pdf", batch_no_markers([("DCS-30117", "05/10/2026", 1245000, False), ("DCS-30188", "19/10/2026", 2318050, True), ("DCS-30251", "02/11/2026", 905000, False)]))],
    "pass", [], None, {"sampleLines": [line("V6-1", "DCS-30117", "2026-10-05", 1245000), line("V6-2", "DCS-30188", "2026-10-19", 2318050), line("V6-3", "DCS-30251", "2026-11-02", 905000)]}, area="Payables")

# Sample defects x6
case("VS-D1", "sample", "Contractor invoices, one missing", [
    ("PE-INV-1301.pdf", dotted("PE/INV/1301", "11-11-2026", 2750000))],
    "fail", ["MISSING_LINES"], "complete", {"sampleLines": [line("VD1-1", "PE/INV/1301", "2026-11-11", 2750000), line("VD1-2", "PE/INV/1302", "2026-11-18", 1100000)]})
case("VS-D2", "sample", "VAT invoice, payable differs from ledger", [
    ("GAP_6.3_00498.pdf", vat_invoice("GAP-00498", "07/08/2026", 1380000, 1200000))],
    "fail", ["AMOUNT_MISMATCH"], "linked", {"sampleLines": [line("VD2-1", "GAP-00498", "2026-08-07", 1830000)]}, area="Payables")
case("VS-D3", "sample", "Import invoice, wrong date", [
    ("SZM_CI_2026_0412.pdf", iso_slash_invoice("SZM2026-0412", "2026/07/02", 215000000))],
    "fail", ["DATE_MISMATCH"], "linked", {"sampleLines": [line("VD3-1", "SZM2026-0412", "2026-02-07", 215000000)]}, area="Fixed assets")
case("VS-D4", "sample", "Courier bills, one missing from batch", [
    ("delta_bills_dec.pdf", batch_no_markers([("DCS-30402", "01/12/2026", 760000, False), ("DCS-30455", "14/12/2026", 1288000, True)]))],
    "fail", ["MISSING_LINES"], "complete", {"sampleLines": [line("VD4-1", "DCS-30402", "2026-12-01", 760000), line("VD4-2", "DCS-30431", "2026-12-08", 640000), line("VD4-3", "DCS-30455", "2026-12-14", 1288000)]}, area="Payables")
case("VS-D5", "sample", "Receipt, amount differs", [
    ("receipt_MR5611.pdf", money_receipt("MR-5611", "11.06.2026", 1500000))],
    "fail", ["AMOUNT_MISMATCH"], "linked", {"sampleLines": [line("VD5-1", "MR-5611", "2026-06-11", 5100000)]}, area="Payables")
case("VS-D6", "sample", "Two different documents for one item", [
    ("KPH-2340.pdf", ordinal_invoice("KPH-2340", "3rd October 2026", 990000)),
    ("KPH-2340_revised.pdf", ordinal_invoice("KPH-2340", "10th October 2026", 1090000))],
    "fail", ["TWO_DOCS_ONE_LINE"], "linked", {"sampleLines": [line("VD6-1", "KPH-2340", "2026-10-03", 990000)]}, area="Payables")


# ---------------- schedules ----------------
def ar_two_row_header(path, rows, total, blank_idx=None):
    wb = openpyxl.Workbook(); ws = wb.active; ws.title = "Debtors"
    ws["A1"] = "ACME TRADING LTD - Debtors ageing"
    ws["A2"] = "Reporting date: 31-Dec-2026"
    ws["B4"] = "Ageing buckets (days)"
    hdr = ["Customer", "0-90", "91-180", "181-365", ">365", "Balance"]
    for j, h in enumerate(hdr, 1):
        ws.cell(5, j, h)
    r = 6
    for i, (name, bal) in enumerate(rows):
        ws.cell(r, 1, name); ws.cell(r, 2, bal * 0.7 / 100); ws.cell(r, 3, bal * 0.2 / 100); ws.cell(r, 4, bal * 0.1 / 100); ws.cell(r, 5, 0)
        if i != blank_idx:
            ws.cell(r, 6, bal / 100)
        r += 1
    ws.cell(r, 1, "Total"); ws.cell(r, 6, total / 100)
    wb.save(path)


def loan_schedule(path, closing):
    wb = openpyxl.Workbook(); ws = wb.active
    ws["A1"] = "Borrowings schedule as at 31/12/2026"
    hdr = ["Lender", "Facility", "Opening balance", "Drawdowns", "Repayments", "Closing balance"]
    for j, h in enumerate(hdr, 1):
        ws.cell(3, j, h)
    data = [("Harbour Commercial Bank", "Term loan", 5000000000, 0, 1000000000), ("Metro Trust Bank", "Working capital", 1500000000, 800000000, 300000000)]
    r = 4
    for lender, fac, op, dd, rp in data:
        ws.cell(r, 1, lender); ws.cell(r, 2, fac); ws.cell(r, 3, op / 100); ws.cell(r, 4, dd / 100); ws.cell(r, 5, rp / 100); ws.cell(r, 6, (op + dd - rp) / 100); r += 1
    ws.cell(r, 1, "Total"); ws.cell(r, 3, sum(d[2] for d in data) / 100); ws.cell(r, 6, closing / 100)
    wb.save(path)


LOAN_CLOSING = (5000000000 - 1000000000) + (1500000000 + 800000000 - 300000000)  # 6,000,000,000 minor


def erp_report(title_lines, total_line):
    def w(p):
        c = canvas.Canvas(p, pagesize=A4); W, H = A4
        c.setFont("Courier-Bold", 11)
        y = H - 50
        for t in title_lines:
            c.drawString(40, y, t); y -= 14
        c.setFont("Courier", 10)
        c.drawString(40, y - 10, "-" * 70)
        c.drawString(40, y - 40, total_line)
        c.save()
    return w


debtors = [("Bengal Retail Chain", 43250000), ("Northstar Distributors", 28100000), ("Coastal Mart", 9875000)]
AR_TOTAL = sum(b for _, b in debtors)  # 81,225,000 minor = 812,250.00

def accrual_csv(path, rows, total):
    with open(path, "w", newline="") as f:
        wr = csv.writer(f)
        wr.writerow(["Accrual", "Basis", "Closing balance BDT"])
        for r in rows:
            wr.writerow(r)
        wr.writerow(["Total", "", f"{total / 100:,.2f}"])

acc_rows = [["Audit fee", "Engagement letter", "450,000.00"], ["Electricity", "Meter estimate", "128,500.00"], ["Staff bonus", "Board minute", "1,200,000.00"]]
ACC_TOTAL = 177850000

case("VK-C1", "schedule", "Debtors ageing, two-row header", [
    ("Debtors_ageing_31Dec.xlsx", lambda p: ar_two_row_header(p, debtors, AR_TOTAL)),
    ("Debtors_Outstanding_Report.pdf", erp_report(["Report Name : Debtors Outstanding", "Company     : Acme Trading Ltd", "As On Date  : 31-12-2026", "Report Date & Time : 06-01-2027 11:20 AM"], f"Grand Total            {lakh(AR_TOTAL)}"))],
    "pass", [], None, {"schedule": {"asAt": "2026-12-31", "tbAmountMinor": AR_TOTAL}}, area="Receivables")
case("VK-C2", "schedule", "Borrowings schedule, closing balance", [
    ("Borrowings_2026.xlsx", lambda p: loan_schedule(p, LOAN_CLOSING)),
    ("Loan_balance_confirmation_export.pdf", erp_report(["Loan Portfolio Report", "Acme Trading Ltd", "Position as at 31 December 2026", "Generated on 07-Jan-2027"], f"Total outstanding principal: {western(LOAN_CLOSING)}"))],
    "pass", [], None, {"schedule": {"asAt": "2026-12-31", "tbAmountMinor": LOAN_CLOSING}}, area="Borrowings")
case("VK-C3", "schedule", "Accruals schedule (CSV)", [
    ("accruals_dec.csv", lambda p: accrual_csv(p, acc_rows, ACC_TOTAL)),
    ("GL_accruals_listing.pdf", erp_report(["General Ledger Listing - Accrued Expenses", "As at: 31/12/2026", "Run date: 05/01/2027"], f"Closing balance  {western(ACC_TOTAL)} Cr"))],
    "pass", [], None, {"schedule": {"asAt": "2026-12-31", "tbAmountMinor": ACC_TOTAL}}, area="Payables")
case("VK-C4", "schedule", "Debtors ageing without TB figure", [
    ("Debtors_ageing_31Dec.xlsx", lambda p: ar_two_row_header(p, debtors, AR_TOTAL)),
    ("Debtors_Outstanding_Report.pdf", erp_report(["Report Name : Debtors Outstanding", "Company     : Acme Trading Ltd", "As On Date  : 31-12-2026", "Report Date & Time : 06-01-2027 11:20 AM"], f"Grand Total            {lakh(AR_TOTAL)}"))],
    "pass", [], None, {"schedule": {"asAt": "2026-12-31"}}, area="Receivables")

case("VK-D1", "schedule", "Report only, schedule missing", [
    ("Debtors_Outstanding_Report.pdf", erp_report(["Report Name : Debtors Outstanding", "Company     : Acme Trading Ltd", "As On Date  : 31-12-2026", "Report Date & Time : 06-01-2027 11:20 AM"], f"Grand Total            {lakh(AR_TOTAL)}"))],
    "fail", ["NO_SCHEDULE"], "source", {"schedule": {"asAt": "2026-12-31", "tbAmountMinor": AR_TOTAL}}, area="Receivables")
case("VK-D2", "schedule", "Schedule and report disagree (no TB)", [
    ("Debtors_ageing_31Dec.xlsx", lambda p: ar_two_row_header(p, debtors, AR_TOTAL)),
    ("Debtors_Outstanding_Report.pdf", erp_report(["Report Name : Debtors Outstanding", "Company     : Acme Trading Ltd", "As On Date  : 31-12-2026", "Report Date & Time : 06-01-2027 11:20 AM"], f"Grand Total            {lakh(AR_TOTAL + 1500000)}"))],
    "fail", ["SCHEDULE_REPORT_MISMATCH"], "source", {"schedule": {"asAt": "2026-12-31"}}, area="Receivables")
case("VK-D3", "schedule", "Borrowings report at wrong date", [
    ("Borrowings_2026.xlsx", lambda p: loan_schedule(p, LOAN_CLOSING)),
    ("Loan_balance_confirmation_export.pdf", erp_report(["Loan Portfolio Report", "Acme Trading Ltd", "Position as at 30 September 2026", "Generated on 03-Oct-2026"], f"Total outstanding principal: {western(LOAN_CLOSING)}"))],
    "fail", ["WRONG_AS_AT"], "linked", {"schedule": {"asAt": "2026-12-31", "tbAmountMinor": LOAN_CLOSING}}, area="Borrowings")
case("VK-D4", "schedule", "Debtors ageing with a blank balance", [
    ("Debtors_ageing_31Dec.xlsx", lambda p: ar_two_row_header(p, debtors, AR_TOTAL, blank_idx=1)),
    ("Debtors_Outstanding_Report.pdf", erp_report(["Report Name : Debtors Outstanding", "Company     : Acme Trading Ltd", "As On Date  : 31-12-2026", "Report Date & Time : 06-01-2027 11:20 AM"], f"Grand Total            {lakh(AR_TOTAL)}"))],
    "fail", ["BLANK_AMOUNTS"], "complete", {"schedule": {"asAt": "2026-12-31", "tbAmountMinor": AR_TOTAL}}, area="Receivables")
case("VK-D5", "schedule", "Accruals schedule differs from TB", [
    ("accruals_dec.csv", lambda p: accrual_csv(p, acc_rows, ACC_TOTAL)),
    ("GL_accruals_listing.pdf", erp_report(["General Ledger Listing - Accrued Expenses", "As at: 31/12/2026", "Run date: 05/01/2027"], f"Closing balance  {western(ACC_TOTAL)} Cr"))],
    "fail", ["SCHEDULE_TB_MISMATCH"], "source", {"schedule": {"asAt": "2026-12-31", "tbAmountMinor": ACC_TOTAL - 12850000}}, area="Payables")


# ---------------- statements ----------------
def soa(bank, title_line, acct_line, period_line, pages=(1,), total=1, footer=True, mm="12"):
    def w(p):
        c = canvas.Canvas(p, pagesize=landscape(A4)); W, H = landscape(A4)
        for pg in pages:
            c.setFont("Helvetica-Bold", 13); c.drawString(60, H - 50, bank)
            c.setFont("Helvetica", 10)
            c.drawString(60, H - 70, "STATEMENT OF ACCOUNT")
            c.drawString(60, H - 86, title_line)
            c.drawString(60, H - 100, acct_line)
            c.drawString(420, H - 86, period_line)
            c.drawString(60, H - 130, "Date        Narration                          Cheque No     Debit         Credit        Balance")
            for i in range(10):
                c.drawString(60, H - 148 - i * 14, f"{i + pg:02d}-{mm}-2026  NPSB/BEFTN transfer {pg}{i:02d}                       5,000.00      12,500.00     3,4{i},250.00")
            if footer:
                c.drawString(700, 30, f"Page {pg} of {total}")
            c.showPage()
        c.save()
    return w


AC2 = "2041 0000 8812"
dm = lambda s="2026-12-01", e="2026-12-31", mo=False: {"document": {"accountRef": "8812", "periodStart": s, "periodEnd": e, "monthly": mo}}
case("VB-C1", "document", "Statement, spaced account number", [
    ("SOA_8812_Dec26.pdf", soa("NORTHERN AGRANI BANK LTD", "A/C Title: Acme Trading Limited", f"A/C No: {AC2}", "From: 01 Dec 2026 To: 31 Dec 2026"))],
    "pass", [], None, dm(), area="Cash")
case("VB-C2", "document", "Statement, 3 pages complete", [
    ("SOA_8812_Dec26.pdf", soa("NORTHERN AGRANI BANK LTD", "A/C Title: Acme Trading Limited", f"A/C No: {AC2}", "From: 01 Dec 2026 To: 31 Dec 2026", pages=(1, 2, 3), total=3))],
    "pass", [], None, dm(), area="Cash")
def q_month(mname, start, end):
    return soa("COASTAL MERCANTILE BANK", "Account holder: ACME TRADING LTD", "Account: 7700-01-0008812", f"Statement period {start} - {end}", mm=start[3:5])
case("VB-C3", "document", "Quarterly series Jul-Sep 2026", [
    ("cmb_jul.pdf", q_month("Jul", "01/07/2026", "31/07/2026")), ("cmb_aug.pdf", q_month("Aug", "01/08/2026", "31/08/2026")), ("cmb_sep.pdf", q_month("Sep", "01/09/2026", "30/09/2026"))],
    "pass", [], None, dm("2026-07-01", "2026-09-30", True), area="Cash")
case("VB-C4", "document", "Statement without page markers", [
    ("SOA_8812_Dec26.pdf", soa("NORTHERN AGRANI BANK LTD", "A/C Title: Acme Trading Limited", f"A/C No: {AC2}", "From: 01 Dec 2026 To: 31 Dec 2026", footer=False))],
    "pass", [], None, dm(), area="Cash")

case("VB-D1", "document", "Statement for another account", [
    ("SOA_5531_Dec26.pdf", soa("NORTHERN AGRANI BANK LTD", "A/C Title: Acme Trading Limited", "A/C No: 2041 0000 5531", "From: 01 Dec 2026 To: 31 Dec 2026"))],
    "fail", ["WRONG_ACCOUNT"], "linked", dm(), area="Cash")
case("VB-D2", "document", "Statement for a different company", [
    ("SOA_8812_Dec26.pdf", soa("NORTHERN AGRANI BANK LTD", "A/C Title: Apex Trading Limited", f"A/C No: {AC2}", "From: 01 Dec 2026 To: 31 Dec 2026"))],
    "fail", ["WRONG_ENTITY"], "linked", dm(), area="Cash")
case("VB-D3", "document", "Statement ends a day short", [
    ("SOA_8812_Dec26.pdf", soa("NORTHERN AGRANI BANK LTD", "A/C Title: Acme Trading Limited", f"A/C No: {AC2}", "From: 01 Dec 2026 To: 30 Dec 2026"))],
    "fail", ["PERIOD_SHORT"], "complete", dm(), area="Cash")
case("VB-D4", "document", "Statement, page 2 of 4 missing", [
    ("SOA_8812_Dec26.pdf", soa("NORTHERN AGRANI BANK LTD", "A/C Title: Acme Trading Limited", f"A/C No: {AC2}", "From: 01 Dec 2026 To: 31 Dec 2026", pages=(1, 3, 4), total=4))],
    "fail", ["PAGES_MISSING"], "complete", dm(), area="Cash")
case("VB-D5", "document", "Quarterly series, August missing", [
    ("cmb_jul.pdf", q_month("Jul", "01/07/2026", "31/07/2026")), ("cmb_sep.pdf", q_month("Sep", "01/09/2026", "30/09/2026"))],
    "fail", ["MONTHS_MISSING"], "complete", dm("2026-07-01", "2026-09-30", True), area="Cash")

print(len(os.listdir(OUT)), "cases written")
