"""Sealed held-out evaluation set v6: FINAL reported measurement (no fixes are made from it
before submission). 40 cases in new layout families: foreign-currency invoices, PO numbers
next to invoice numbers, lakh amounts without decimals, apostrophe years, stacked totals,
invoice+due dates, grouped customer rows, check rows under totals, crore-level report
totals, columnar statement headers, 'from 1st ... to 31st' periods, CD-prefixed accounts."""
import json, os, shutil, csv
from reportlab.lib.pagesizes import A4, landscape
from reportlab.pdfgen import canvas
import openpyxl

OUT = "/home/claude/heldout/cases_v6"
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
    meta = {"issueKey": f"H6-{cid}", "ref": f"PBC-{cid}", "area": area, "kind": kind, "title": title, "sampleLines": [], "status": "submitted"}
    meta.update(extra); names = []
    for n, w in files:
        w(os.path.join(d, n)); names.append(n)
    json.dump({"id": cid, "kind": kind, "meta": meta, "settings": SETTINGS, "files": names,
               "expected": {"overall": overall, "codes": codes}, "defect": defect, "tags": ["held-out-v6"]},
              open(os.path.join(d, "case.json"), "w"), indent=2)


def ln(i, doc, iso, m):
    return {"id": i, "docNumber": doc, "date": iso, "amountMinor": m, "counterparty": "Party"}


def pdf(pages, size=A4, font="Helvetica"):
    def w(p):
        c = canvas.Canvas(p, pagesize=size); W, H = size
        for lines in pages:
            y = H - 50
            for it in lines:
                x, t = it if isinstance(it, tuple) else (50, it)
                c.setFont(font, 10); c.drawString(x, y, t); y -= 15
            c.showPage()
        c.save()
    return w


# ---------- sample layouts ----------
def po_invoice(inv, po, date_txt, m):
    return pdf([["CRYSTAL GLASSWARE LTD", "", f"Ref No.: {inv}", f"Your PO No.: {po}", f"Date: {date_txt}", "To: Acme Trading Ltd", "",
                 "Tempered glass shelving units", "", (320, f"Tk {lk(m, dec=False)}")]])


def stacked_total(inv, date_txt, m):
    return pdf([["ZENITH SECURITY SERVICES", "", f"Invoice: {inv}", f"Invoice date: {date_txt}", "Client: Acme Trading Ltd",
                 "Guard services (4 posts x 30 days)", "", (360, "TOTAL BDT"), (360, wf(m))]])


def two_dates(inv, inv_date, due_date, m):
    return pdf([["LOTUS MEDIA & ADVERTISING", "", f"Due date: {due_date}", f"Invoice No: {inv}", f"Invoice date: {inv_date}",
                 "Advertiser: Acme Trading Ltd", "Billboard rental - Airport Road", "", (320, f"Amount: {wf(m)}")]])


def apostrophe_receipt(no, date_txt, m):
    return pdf([["GREEN VALLEY NURSERY", "", f"Receipt No {no}", f"Date: {date_txt}", "Received from Acme Trading Ltd",
                 f"the sum of Taka {wf(m)} for landscaping works"]])


def usd_invoice(inv, date_txt, usd_minor):
    return pdf([["PACIFIC COMPONENTS PTE LTD (SINGAPORE)", "", f"Invoice No.: {inv}", f"Date: {date_txt}", "Bill to: Acme Trading Ltd, Dhaka",
                 "Spare parts for bag sealer SZ-400", "", (320, f"Total amount USD {wf(usd_minor)}")]], size=landscape(A4))


# Sample clean x8
case("TS-C1", "sample", "Glassware invoices with PO numbers", [("CGL_R-5531.pdf", po_invoice("R-5531", "PO-2026-5531", "08/06/2026", 23500000))],
     "pass", [], None, {"sampleLines": [ln("T1-1", "R-5531", "2026-06-08", 23500000)]}, area="Fixed assets")
case("TS-C2", "sample", "Security services, total on next line", [("zenith_ZS-0912.pdf", stacked_total("ZS-0912", "30/09/2026", 9600000))],
     "pass", [], None, {"sampleLines": [ln("T2-1", "ZS-0912", "2026-09-30", 9600000)]}, area="Payables")
case("TS-C3", "sample", "Advertising bill with due date first", [("lotus_LMA-221.pdf", two_dates("LMA-221", "01/07/2026", "31/07/2026", 15000000))],
     "pass", [], None, {"sampleLines": [ln("T3-1", "LMA-221", "2026-07-01", 15000000)]}, area="Payables")
case("TS-C4", "sample", "Nursery receipt, apostrophe year", [("gvn_receipt_77.pdf", apostrophe_receipt("GVN-77", "5th Jan '26", 4250000))],
     "pass", [], None, {"sampleLines": [ln("T4-1", "GVN-77", "2026-01-05", 4250000)]}, area="Payables")
case("TS-C5", "sample", "Two glassware invoices", [("CGL_R-5560.pdf", po_invoice("R-5560", "PO-2026-5560", "15/06/2026", 1150000)), ("CGL_R-5602.pdf", po_invoice("R-5602", "PO-2026-5602", "29/06/2026", 3400000))],
     "pass", [], None, {"sampleLines": [ln("T5-1", "R-5560", "2026-06-15", 1150000), ln("T5-2", "R-5602", "2026-06-29", 3400000)]}, area="Fixed assets")
case("TS-C6", "sample", "Security services, two months", [("zenith_ZS-1012.pdf", stacked_total("ZS-1012", "31/10/2026", 9600000)), ("zenith_ZS-1112.pdf", stacked_total("ZS-1112", "30/11/2026", 9920000))],
     "pass", [], None, {"sampleLines": [ln("T6-1", "ZS-1012", "2026-10-31", 9600000), ln("T6-2", "ZS-1112", "2026-11-30", 9920000)]}, area="Payables")
case("TS-C7", "sample", "Foreign supplier invoice in USD, ledger in BDT", [("PCPL_INV-88120.pdf", usd_invoice("INV-88120", "12/08/2026", 250000))],
     "pass", [], None, {"sampleLines": [ln("T7-1", "INV-88120", "2026-08-12", 29375000)]}, area="Fixed assets")
case("TS-C8", "sample", "Advertising bill, second", [("lotus_LMA-240.pdf", two_dates("LMA-240", "01/08/2026", "31/08/2026", 15000000))],
     "pass", [], None, {"sampleLines": [ln("T8-1", "LMA-240", "2026-08-01", 15000000)]}, area="Payables")

# Sample defects x8
case("TS-D1", "sample", "Glassware invoice, amount differs", [("CGL_R-5650.pdf", po_invoice("R-5650", "PO-2026-5650", "07/07/2026", 2750000))],
     "fail", ["AMOUNT_MISMATCH"], "linked", {"sampleLines": [ln("TD1-1", "R-5650", "2026-07-07", 2570000)]}, area="Fixed assets")
case("TS-D2", "sample", "Security invoice, stacked total differs", [("zenith_ZS-1212.pdf", stacked_total("ZS-1212", "31/12/2026", 9920000))],
     "fail", ["AMOUNT_MISMATCH"], "linked", {"sampleLines": [ln("TD2-1", "ZS-1212", "2026-12-31", 9290000)]}, area="Payables")
case("TS-D3", "sample", "Advertising bill, invoice date differs", [("lotus_LMA-266.pdf", two_dates("LMA-266", "01/09/2026", "30/09/2026", 15000000))],
     "fail", ["DATE_MISMATCH"], "linked", {"sampleLines": [ln("TD3-1", "LMA-266", "2026-09-10", 15000000)]}, area="Payables")
case("TS-D4", "sample", "Glassware invoices, one missing", [("CGL_R-5701.pdf", po_invoice("R-5701", "PO-2026-5701", "03/08/2026", 880000))],
     "fail", ["MISSING_LINES"], "complete", {"sampleLines": [ln("TD4-1", "R-5701", "2026-08-03", 880000), ln("TD4-2", "R-5722", "2026-08-17", 1960000)]}, area="Fixed assets")
case("TS-D5", "sample", "Two different receipts for one item", [("gvn_receipt_81.pdf", apostrophe_receipt("GVN-81", "2nd Mar '26", 600000)), ("gvn_receipt_81b.pdf", apostrophe_receipt("GVN-81", "9th Mar '26", 650000))],
     "fail", ["TWO_DOCS_ONE_LINE"], "linked", {"sampleLines": [ln("TD5-1", "GVN-81", "2026-03-02", 600000)]}, area="Payables")
case("TS-D6", "sample", "Receipt amount differs", [("gvn_receipt_90.pdf", apostrophe_receipt("GVN-90", "14th Apr '26", 1800000))],
     "fail", ["AMOUNT_MISMATCH"], "linked", {"sampleLines": [ln("TD6-1", "GVN-90", "2026-04-14", 8100000)]}, area="Payables")
case("TS-D7", "sample", "Security invoices, both missing", [("zenith_ZS-0812.pdf", stacked_total("ZS-0812", "31/08/2026", 9600000))],
     "fail", ["MISSING_LINES"], "complete", {"sampleLines": [ln("TD7-1", "ZS-0612", "2026-06-30", 9600000), ln("TD7-2", "ZS-0712", "2026-07-31", 9600000)]}, area="Payables")
case("TS-D8", "sample", "Advertising bill, amount differs", [("lotus_LMA-288.pdf", two_dates("LMA-288", "01/10/2026", "31/10/2026", 16500000))],
     "fail", ["AMOUNT_MISMATCH"], "linked", {"sampleLines": [ln("TD8-1", "LMA-288", "2026-10-01", 15600000)]}, area="Payables")


# ---------- schedules ----------
def grouped_schedule(path, total, blank=None, check_row=True, title="Customer advances - detail as at 31-12-2026"):
    """Customer name only on the first row of each group; 'Grand Total' then a check row."""
    wb = openpyxl.Workbook(); ws = wb.active
    ws["A1"] = title
    ws["A3"] = "Customer"; ws["B3"] = "Order ref"; ws["C3"] = "Advance received"
    groups = [("Bengal Retail Chain", [("SO-1101", 1250000), ("SO-1144", 830000)]), ("Coastal Mart", [("SO-1210", 2100000)]), ("Northstar Distributors", [("SO-1302", 475000), ("SO-1333", 1345000)])]
    r = 4; i = 0
    for name, orders in groups:
        for j, (ref, v) in enumerate(orders):
            ws.cell(r, 1, name if j == 0 else None); ws.cell(r, 2, ref)
            if i != blank: ws.cell(r, 3, v / 100)
            r += 1; i += 1
    ws.cell(r, 1, "Grand Total"); ws.cell(r, 3, total / 100); r += 2
    if check_row:
        ws.cell(r, 1, "Difference with GL"); ws.cell(r, 3, 0)
    wb.save(path)


ADV = 1250000 + 830000 + 2100000 + 475000 + 1345000  # 60,000.00


def bom_csv(path, rows, total):
    with open(path, "w", newline="", encoding="utf-8-sig") as f:
        wr = csv.writer(f)
        wr.writerow(["Employee ID", "Name", "Gratuity provision"])
        for row in rows: wr.writerow(row)
        wr.writerow(["", "Total", f"{total / 100:.2f}"])


GRAT = [["E-101", "R. Hasan", "125000.00"], ["E-102", "S. Akter", "98000.50"], ["E-117", "M. Karim", "211500.00"]]
GRAT_TOTAL = 43450050


def crore_report(lines):
    return pdf([lines], font="Courier")


BIG = 1234567890  # 1,23,45,678.90


def big_schedule(path, total, blank=None):
    wb = openpyxl.Workbook(); ws = wb.active
    ws["A1"] = "Revenue by product line - year ended 31 December 2026"
    ws["A3"] = "Product line"; ws["B3"] = "Revenue"
    rows = [("Detergents", 612345678), ("Edible oil", 400000000), ("Packaging", 222222212)]
    r = 4
    for i, (n, v) in enumerate(rows):
        ws.cell(r, 1, n)
        if i != blank: ws.cell(r, 2, v / 100)
        r += 1
    ws.cell(r, 1, "Total"); ws.cell(r, 2, total / 100)
    wb.save(path)


# Schedule clean x6
case("TK-C1", "schedule", "Customer advances, grouped rows and check row", [
    ("Customer_advances.xlsx", lambda p: grouped_schedule(p, ADV)),
    ("Advances_ledger.pdf", crore_report(["Customer Advance Ledger", "Balance as at 31/12/2026", "Run date: 06/01/2027", "", "Closing Balance (Cr)", f"   {wf(ADV)}"]))],
    "pass", [], None, {"schedule": {"asAt": "2026-12-31", "tbAmountMinor": ADV}}, area="Liabilities")
case("TK-C2", "schedule", "Gratuity provision CSV with BOM", [
    ("gratuity_31dec.csv", lambda p: bom_csv(p, GRAT, GRAT_TOTAL)),
    ("HR_gratuity_report.pdf", crore_report(["Gratuity Provision Report", "As at 31.12.2026", "Generated on 08.01.2027", "", f"Total provision  {lk(GRAT_TOTAL)}"]))],
    "pass", [], None, {"schedule": {"asAt": "2026-12-31", "tbAmountMinor": GRAT_TOTAL}}, area="Payroll")
case("TK-C3", "schedule", "Revenue by product, crore-level report total", [
    ("Revenue_by_product.xlsx", lambda p: big_schedule(p, BIG)),
    ("Sales_register_summary.pdf", crore_report(["Sales Register Summary", "For the period ended 31/12/2026", "Printed on: 10/01/2027", "", f"Grand Total : {lk(BIG)}"]))],
    "pass", [], None, {"schedule": {"asAt": "2026-12-31", "tbAmountMinor": BIG}}, area="Revenue")
case("TK-C4", "schedule", "Customer advances without TB", [
    ("Customer_advances.xlsx", lambda p: grouped_schedule(p, ADV)),
    ("Advances_ledger.pdf", crore_report(["Customer Advance Ledger", "Balance as at 31/12/2026", "Run date: 06/01/2027", "", "Closing Balance (Cr)", f"   {wf(ADV)}"]))],
    "pass", [], None, {"schedule": {"asAt": "2026-12-31"}}, area="Liabilities")
case("TK-C5", "schedule", "Gratuity CSV without TB", [
    ("gratuity_31dec.csv", lambda p: bom_csv(p, GRAT, GRAT_TOTAL)),
    ("HR_gratuity_report.pdf", crore_report(["Gratuity Provision Report", "As at 31.12.2026", "Generated on 08.01.2027", "", f"Total provision  {lk(GRAT_TOTAL)}"]))],
    "pass", [], None, {"schedule": {"asAt": "2026-12-31"}}, area="Payroll")
case("TK-C6", "schedule", "Revenue by product without TB", [
    ("Revenue_by_product.xlsx", lambda p: big_schedule(p, BIG)),
    ("Sales_register_summary.pdf", crore_report(["Sales Register Summary", "For the period ended 31/12/2026", "Printed on: 10/01/2027", "", f"Grand Total : {lk(BIG)}"]))],
    "pass", [], None, {"schedule": {"asAt": "2026-12-31"}}, area="Revenue")

# Schedule defects x6
case("TK-D1", "schedule", "Gratuity CSV without report", [("gratuity_31dec.csv", lambda p: bom_csv(p, GRAT, GRAT_TOTAL))],
     "fail", ["NO_REPORT"], "source", {"schedule": {"asAt": "2026-12-31", "tbAmountMinor": GRAT_TOTAL}}, area="Payroll")
case("TK-D2", "schedule", "Advances ledger at wrong date", [
    ("Customer_advances.xlsx", lambda p: grouped_schedule(p, ADV)),
    ("Advances_ledger.pdf", crore_report(["Customer Advance Ledger", "Balance as at 30/09/2026", "Run date: 04/10/2026", "", "Closing Balance (Cr)", f"   {wf(ADV)}"]))],
    "fail", ["WRONG_AS_AT"], "linked", {"schedule": {"asAt": "2026-12-31", "tbAmountMinor": ADV}}, area="Liabilities")
case("TK-D3", "schedule", "Revenue schedule differs from TB", [
    ("Revenue_by_product.xlsx", lambda p: big_schedule(p, BIG)),
    ("Sales_register_summary.pdf", crore_report(["Sales Register Summary", "For the period ended 31/12/2026", "Printed on: 10/01/2027", "", f"Grand Total : {lk(BIG)}"]))],
    "fail", ["SCHEDULE_TB_MISMATCH"], "source", {"schedule": {"asAt": "2026-12-31", "tbAmountMinor": BIG + 10000000}}, area="Revenue")
case("TK-D4", "schedule", "Customer advances with a blank amount", [
    ("Customer_advances.xlsx", lambda p: grouped_schedule(p, ADV, blank=3)),
    ("Advances_ledger.pdf", crore_report(["Customer Advance Ledger", "Balance as at 31/12/2026", "Run date: 06/01/2027", "", "Closing Balance (Cr)", f"   {wf(ADV)}"]))],
    "fail", ["BLANK_AMOUNTS"], "complete", {"schedule": {"asAt": "2026-12-31", "tbAmountMinor": ADV}}, area="Liabilities")
case("TK-D5", "schedule", "Sales register total differs from TB", [
    ("Revenue_by_product.xlsx", lambda p: big_schedule(p, BIG)),
    ("Sales_register_summary.pdf", crore_report(["Sales Register Summary", "For the period ended 31/12/2026", "Printed on: 10/01/2027", "", f"Grand Total : {lk(BIG - 4500000)}"]))],
    "fail", ["REPORT_TB_MISMATCH"], "source", {"schedule": {"asAt": "2026-12-31", "tbAmountMinor": BIG}}, area="Revenue")
case("TK-D6", "schedule", "Gratuity CSV disagrees with HR report (no TB)", [
    ("gratuity_31dec.csv", lambda p: bom_csv(p, GRAT, GRAT_TOTAL)),
    ("HR_gratuity_report.pdf", crore_report(["Gratuity Provision Report", "As at 31.12.2026", "Generated on 08.01.2027", "", f"Total provision  {lk(GRAT_TOTAL + 1500000)}"]))],
    "fail", ["SCHEDULE_REPORT_MISMATCH"], "source", {"schedule": {"asAt": "2026-12-31"}}, area="Payroll")


# ---------- statements ----------
def columnar(holder, acct, frm, to, mm="12", yyyy="2026", pages=(1,), total=1):
    pgs = []
    for p in pages:
        L = ["RIVERSTONE BANK PLC", "", f"Customer: {holder}", "",
             "Branch          Account        Currency    From            To",
             f"Dhanmondi       {acct}        BDT         {frm}     {to}", "",
             "Value date   Details                          Dr            Cr            Balance"]
        for i in range(6):
            L.append(f"{(i * 5 + p) % 27 + 1:02d}-{mm}-{yyyy}   Fund transfer {p}{i:02d}            3,000.00      8,000.00      2,2{i},000.00")
        L += ["", (470, f"Page {p} of {total}")]
        pgs.append(L)
    return pdf(pgs, size=landscape(A4))


def prose_period(holder, acct, line):
    return pdf([["RIVERSTONE BANK PLC", "", holder, f"Account: {acct}", line, "",
                 "Value date   Details                          Dr            Cr            Balance"] +
                [f"{i * 4 + 1:02d}-12-2026   Fund transfer {i:02d}            3,000.00      8,000.00      2,2{i},000.00" for i in range(6)]], size=landscape(A4))


dm = lambda s="2026-12-01", e="2026-12-31", mo=False: {"document": {"accountRef": "8812", "periodStart": s, "periodEnd": e, "monthly": mo}}
case("TB-C1", "document", "Columnar statement header", [("RSB_CD8812_Dec.pdf", columnar("Acme Trading Ltd.", "CD-8812", "01/12/2026", "31/12/2026"))], "pass", [], None, dm(), area="Cash")
case("TB-C2", "document", "Statement, 'from 1st ... to 31st' period", [("RSB_prose.pdf", prose_period("Acme Trading Ltd (Head Office)", "CD-8812", "For the period from 1st December 2026 to 31st December 2026"))], "pass", [], None, dm(), area="Cash")
case("TB-C3", "document", "Columnar statement, 2 pages", [("RSB_CD8812_Dec_2p.pdf", columnar("Acme Trading Ltd.", "CD-8812", "01/12/2026", "31/12/2026", pages=(1, 2), total=2))], "pass", [], None, dm(), area="Cash")
def cm(mm, frm, to):
    return columnar("Acme Trading Ltd.", "CD-8812", frm, to, mm=mm)
case("TB-C4", "document", "Monthly series Oct-Dec, columnar", [("RSB_Oct.pdf", cm("10", "01/10/2026", "31/10/2026")), ("RSB_Nov.pdf", cm("11", "01/11/2026", "30/11/2026")), ("RSB_Dec.pdf", cm("12", "01/12/2026", "31/12/2026"))], "pass", [], None, dm("2026-10-01", "2026-12-31", True), area="Cash")
case("TB-C5", "document", "Prose period, holder with trailing dot", [("RSB_prose2.pdf", prose_period("ACME TRADING LTD.", "CD-8812", "For the period from 1st December 2026 to 31st December 2026"))], "pass", [], None, dm(), area="Cash")
case("TB-C6", "document", "Columnar statement, 3 pages", [("RSB_CD8812_Dec_3p.pdf", columnar("Acme Trading Ltd.", "CD-8812", "01/12/2026", "31/12/2026", pages=(1, 2, 3), total=3))], "pass", [], None, dm(), area="Cash")

case("TB-D1", "document", "Columnar statement for CD-8128", [("RSB_CD8128_Dec.pdf", columnar("Acme Trading Ltd.", "CD-8128", "01/12/2026", "31/12/2026"))], "fail", ["WRONG_ACCOUNT"], "linked", dm(), area="Cash")
case("TB-D2", "document", "Columnar statement for a different customer", [("RSB_other.pdf", columnar("Acme Plastics Ltd.", "CD-8812", "01/12/2026", "31/12/2026"))], "fail", ["WRONG_ENTITY"], "linked", dm(), area="Cash")
case("TB-D3", "document", "Prose period ending 27th December", [("RSB_prose_short.pdf", prose_period("Acme Trading Ltd (Head Office)", "CD-8812", "For the period from 1st December 2026 to 27th December 2026"))], "fail", ["PERIOD_SHORT"], "complete", dm(), area="Cash")
case("TB-D4", "document", "Columnar statement, page 2 of 3 missing", [("RSB_gap.pdf", columnar("Acme Trading Ltd.", "CD-8812", "01/12/2026", "31/12/2026", pages=(1, 3), total=3))], "fail", ["PAGES_MISSING"], "complete", dm(), area="Cash")
case("TB-D5", "document", "Monthly series, October missing", [("RSB_Nov.pdf", cm("11", "01/11/2026", "30/11/2026")), ("RSB_Dec.pdf", cm("12", "01/12/2026", "31/12/2026"))], "fail", ["MONTHS_MISSING"], "complete", dm("2026-10-01", "2026-12-31", True), area="Cash")
case("TB-D6", "document", "Columnar statement for December 2025", [("RSB_Dec2025.pdf", columnar("Acme Trading Ltd.", "CD-8812", "01/12/2025", "31/12/2025", yyyy="2025"))], "fail", ["PERIOD_SHORT"], "complete", dm(), area="Cash")

print(len(os.listdir(OUT)), "cases written")
