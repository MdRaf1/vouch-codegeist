"""Sealed held-out evaluation set for Vouch (lead-authored, never committed to the repo).

Layouts here are deliberately different from the builder's generator: stacked labels,
lakh grouping, "/-" suffixes, landscape, credit notes, merged multi-page PDFs, CSV
schedules, department subtotals, varied date formats.
"""
import csv, json, os, shutil
from reportlab.lib.pagesizes import A4, landscape
from reportlab.pdfgen import canvas
import openpyxl

OUT = "/home/claude/heldout/cases"
shutil.rmtree(OUT, ignore_errors=True)
os.makedirs(OUT)

SETTINGS = {"entityName": "Acme Trading Ltd", "periodStart": "2026-01-01", "periodEnd": "2026-12-31",
            "currency": "BDT", "amountToleranceMinor": 100, "dateOrder": "DMY"}


def western(minor):
    neg = minor < 0
    v = abs(minor)
    s = f"{v // 100:,}.{v % 100:02d}"
    return f"-{s}" if neg else s


def lakh(minor):
    v = abs(minor)
    whole, frac = str(v // 100), v % 100
    if len(whole) > 3:
        head, tail = whole[:-3], whole[-3:]
        parts = []
        while len(head) > 2:
            parts.insert(0, head[-2:]); head = head[:-2]
        if head: parts.insert(0, head)
        whole = ",".join(parts + [tail])
    return f"{whole}.{frac:02d}"


def case(cid, kind, title, files, expected_overall, codes, defect, meta_extra, area="Revenue"):
    d = os.path.join(OUT, cid)
    os.makedirs(d, exist_ok=True)
    meta = {"issueKey": f"HO-{cid}", "ref": f"PBC-{cid}", "area": area, "kind": kind, "title": title,
            "sampleLines": [], "status": "submitted"}
    meta.update(meta_extra)
    names = []
    for name, writer in files:
        writer(os.path.join(d, name))
        names.append(name)
    json.dump({"id": cid, "kind": kind, "meta": meta, "settings": SETTINGS, "files": names,
               "expected": {"overall": expected_overall, "codes": codes}, "defect": defect,
               "tags": ["held-out"]}, open(os.path.join(d, "case.json"), "w"), indent=2)


# ---------- invoice layouts ----------
def inv_table(doc, date_txt, minor, customer="Acme Trading Ltd"):
    """L1: Bangladeshi tax invoice, table with Tk and '/-' suffix, dd.mm.yyyy."""
    def w(path):
        c = canvas.Canvas(path, pagesize=A4); W, H = A4
        c.setFont("Helvetica-Bold", 14); c.drawString(50, H - 60, "NOVA STATIONERS & SUPPLY")
        c.setFont("Helvetica", 9); c.drawString(50, H - 74, "House 12, Road 4, Dhanmondi, Dhaka  |  VAT Reg: 001234567-0202")
        c.setFont("Helvetica-Bold", 12); c.drawString(400, H - 60, "TAX INVOICE")
        c.setFont("Helvetica", 10)
        c.drawString(400, H - 80, f"Invoice No: {doc}")
        c.drawString(400, H - 94, f"Date: {date_txt}")
        c.drawString(50, H - 110, f"Bill To: {customer}")
        y = H - 150
        c.drawString(50, y, "SL   Description                 Qty    Unit Price    Amount (Tk)")
        c.line(50, y - 4, 545, y - 4)
        c.drawString(50, y - 20, "1    Office supplies (assorted)     1      as agreed     see total")
        c.drawString(330, y - 60, f"Grand Total Tk {western(minor).replace('.00', '')}/-")
        c.drawString(50, y - 100, "Thank you for your business.")
        c.save()
    return w


def inv_stacked(doc, date_txt, minor, customer="Acme Trading Ltd"):
    """L2: modern SaaS-style invoice, labels stacked above values, right block."""
    def w(path):
        c = canvas.Canvas(path, pagesize=A4); W, H = A4
        c.setFont("Helvetica-Bold", 18); c.drawString(50, H - 70, "Invoice")
        c.setFont("Helvetica", 9); c.drawString(50, H - 88, "Cloudwave Systems Ltd · Gulshan Avenue, Dhaka")
        rows = [("Invoice #", doc), ("Invoice Date", date_txt), ("Billed to", customer), ("Balance Due", f"BDT {western(minor)}")]
        y = H - 130
        for label, value in rows:
            c.setFont("Helvetica", 8); c.drawString(380, y, label.upper())
            c.setFont("Helvetica-Bold", 11); c.drawString(380, y - 14, value)
            y -= 40
        c.setFont("Helvetica", 10); c.drawString(50, H - 320, "Subscription - annual plan")
        c.save()
    return w


def inv_landscape(doc, date_txt, minor, customer="Acme Trading Ltd"):
    """L3: landscape commercial bill, 'Bill No.' and 'Total Payable', dd-Mon-yy."""
    def w(path):
        c = canvas.Canvas(path, pagesize=landscape(A4)); W, H = landscape(A4)
        c.setFont("Helvetica-Bold", 16); c.drawString(60, H - 60, "RIVERSIDE LOGISTICS (PVT.) LTD.")
        c.setFont("Helvetica", 10)
        c.drawString(60, H - 90, f"Bill No. {doc}")
        c.drawString(320, H - 90, f"Bill Date {date_txt}")
        c.drawString(560, H - 90, f"Party: {customer}")
        c.drawString(60, H - 130, "Freight charges, Chattogram port to Dhaka warehouse")
        c.drawString(560, H - 200, f"Total Payable {western(minor)}")
        c.save()
    return w


def inv_utility(doc, date_txt, minor, customer="Acme Trading Ltd"):
    """L6: utility-bill style."""
    def w(path):
        c = canvas.Canvas(path, pagesize=A4); W, H = A4
        c.setFont("Helvetica-Bold", 13); c.drawString(50, H - 60, "DHAKA METRO POWER SUPPLY CO.")
        c.setFont("Helvetica", 10)
        c.drawString(50, H - 90, f"Consumer: {customer}")
        c.drawString(50, H - 105, f"Bill Number {doc}")
        c.drawString(50, H - 120, f"Issue date: {date_txt}")
        c.drawString(50, H - 160, "Units consumed: 4,120 kWh")
        c.drawString(50, H - 190, f"Amount payable by due date: Tk. {western(minor)}")
        c.save()
    return w


def credit_note(doc, date_txt, minor):
    """L5: credit note, amount in brackets."""
    def w(path):
        c = canvas.Canvas(path, pagesize=A4); W, H = A4
        c.setFont("Helvetica-Bold", 14); c.drawString(50, H - 60, "CREDIT NOTE")
        c.setFont("Helvetica", 10)
        c.drawString(50, H - 85, f"Credit Note No.: {doc}")
        c.drawString(50, H - 100, f"Date: {date_txt}")
        c.drawString(50, H - 115, "Customer: Acme Trading Ltd")
        c.drawString(50, H - 150, "Reason: goods returned (damaged in transit)")
        c.drawString(50, H - 180, f"Credit Total ({western(abs(minor))})")
        c.save()
    return w


def merged(invoices):
    """L4: one PDF holding several invoices; one invoice spans 2 pages with the total on page 2."""
    def w(path):
        c = canvas.Canvas(path, pagesize=A4); W, H = A4
        for inv in invoices:
            doc, date_txt, minor, two_page = inv
            c.setFont("Helvetica-Bold", 13); c.drawString(50, H - 60, "SUNRISE TEXTILE MILLS LTD")
            c.setFont("Helvetica", 10)
            c.drawString(50, H - 85, f"Invoice Ref: {doc}")
            c.drawString(50, H - 100, f"Dated: {date_txt}")
            c.drawString(50, H - 115, "Buyer: Acme Trading Ltd")
            if two_page:
                c.drawString(50, H - 150, "Line items continued overleaf")
                for i in range(12):
                    c.drawString(60, H - 175 - i * 14, f"Fabric roll lot {i + 1:02d}   40 m")
                c.drawString(450, 40, "Page 1 of 2")
                c.showPage()
                c.setFont("Helvetica", 10)
                c.drawString(50, H - 60, "continued")
                c.drawString(50, H - 100, f"Invoice Total: {western(minor)}")
                c.drawString(450, 40, "Page 2 of 2")
            else:
                c.drawString(50, H - 160, f"Invoice Total: {western(minor)}")
                c.drawString(450, 40, "Page 1 of 1")
            c.showPage()
        c.save()
    return w


def line(i, doc, iso, minor, cp="Supplier"):
    return {"id": i, "docNumber": doc, "date": iso, "amountMinor": minor, "counterparty": cp}


# ---------- SAMPLE: 6 clean ----------
case("HS-C1", "sample", "Tax invoices, table layout", [
    ("INV-2026-701.pdf", inv_table("INV-2026-701", "15.08.2026", 5420000)),
    ("INV-2026-702.pdf", inv_table("INV-2026-702", "28.08.2026", 1265000))],
    "pass", [], None, {"sampleLines": [line("H1-1", "INV-2026-701", "2026-08-15", 5420000), line("H1-2", "INV-2026-702", "2026-08-28", 1265000)]})
case("HS-C2", "sample", "Software invoices, stacked labels", [
    ("Cloudwave_SI_26_0712.pdf", inv_stacked("SI/26/0712", "Aug 28, 2026", 1265000)),
    ("Cloudwave_SI_26_0745.pdf", inv_stacked("SI/26/0745", "Sep 30, 2026", 980050))],
    "pass", [], None, {"sampleLines": [line("H2-1", "SI/26/0712", "2026-08-28", 1265000), line("H2-2", "SI/26/0745", "2026-09-30", 980050)]})
case("HS-C3", "sample", "Freight bills, landscape", [
    ("RL-B-0931.pdf", inv_landscape("RL-B-0931", "05-Oct-26", 2232000))],
    "pass", [], None, {"sampleLines": [line("H3-1", "RL-B-0931", "2026-10-05", 2232000)]})
case("HS-C4", "sample", "Merged batch with a two-page invoice", [
    ("sunrise_batch_nov.pdf", merged([("STM/1101", "02/11/2026", 4500000, False), ("STM/1102", "09/11/2026", 12875050, True), ("STM/1103", "16/11/2026", 760000, False)]))],
    "pass", [], None, {"sampleLines": [line("H4-1", "STM/1101", "2026-11-02", 4500000), line("H4-2", "STM/1102", "2026-11-09", 12875050), line("H4-3", "STM/1103", "2026-11-16", 760000)]})
case("HS-C5", "sample", "Credit note", [
    ("CN-2026-044.pdf", credit_note("CN-2026-044", "22/07/2026", -123450))],
    "pass", [], None, {"sampleLines": [line("H5-1", "CN-2026-044", "2026-07-22", -123450)]})
case("HS-C6", "sample", "Electricity bills", [
    ("dmpsc_bill_oct.pdf", inv_utility("EB-55120931", "12 October 2026", 8814200)),
    ("dmpsc_bill_nov.pdf", inv_utility("EB-55121877", "11 November 2026", 9030000))],
    "pass", [], None, {"sampleLines": [line("H6-1", "EB-55120931", "2026-10-12", 8814200), line("H6-2", "EB-55121877", "2026-11-11", 9030000)]}, area="Payables")

# ---------- SAMPLE: 6 defects ----------
case("HS-D1", "sample", "Stacked invoices, one missing", [
    ("Cloudwave_SI_26_0801.pdf", inv_stacked("SI/26/0801", "Oct 02, 2026", 450000)),
    ("Cloudwave_SI_26_0802.pdf", inv_stacked("SI/26/0802", "Oct 09, 2026", 615000))],
    "fail", ["MISSING_LINES"], "complete", {"sampleLines": [line("HD1-1", "SI/26/0801", "2026-10-02", 450000), line("HD1-2", "SI/26/0802", "2026-10-09", 615000), line("HD1-3", "SI/26/0803", "2026-10-16", 300000)]})
case("HS-D2", "sample", "Freight bill, transposed amount", [
    ("RL-B-0944.pdf", inv_landscape("RL-B-0944", "19-Oct-26", 1923000))],
    "fail", ["AMOUNT_MISMATCH"], "linked", {"sampleLines": [line("HD2-1", "RL-B-0944", "2026-10-19", 1932000)]})
case("HS-D3", "sample", "Tax invoice, wrong date", [
    ("INV-2026-731.pdf", inv_table("INV-2026-731", "15.09.2026", 3310000))],
    "fail", ["DATE_MISMATCH"], "linked", {"sampleLines": [line("HD3-1", "INV-2026-731", "2026-08-15", 3310000)]})
case("HS-D4", "sample", "Merged batch, one invoice missing", [
    ("sunrise_batch_dec.pdf", merged([("STM/1201", "01/12/2026", 1100000, False), ("STM/1203", "15/12/2026", 2400000, True)]))],
    "fail", ["MISSING_LINES"], "complete", {"sampleLines": [line("HD4-1", "STM/1201", "2026-12-01", 1100000), line("HD4-2", "STM/1202", "2026-12-08", 870000), line("HD4-3", "STM/1203", "2026-12-15", 2400000)]})
case("HS-D5", "sample", "Software invoice, amount differs", [
    ("Cloudwave_SI_26_0901.pdf", inv_stacked("SI/26/0901", "Nov 03, 2026", 1450000))],
    "fail", ["AMOUNT_MISMATCH"], "linked", {"sampleLines": [line("HD5-1", "SI/26/0901", "2026-11-03", 1540000)]})
case("HS-D6", "sample", "Electricity bill, amount differs", [
    ("dmpsc_bill_dec.pdf", inv_utility("EB-55123010", "10 December 2026", 9900000))],
    "fail", ["AMOUNT_MISMATCH"], "linked", {"sampleLines": [line("HD6-1", "EB-55123010", "2026-12-10", 9090000)]}, area="Payables")


# ---------- schedule layouts ----------
def xlsx_schedule(title_rows, header, rows, total_label, total_minor, blank_rows=()):
    def w(path):
        wb = openpyxl.Workbook(); ws = wb.active; ws.title = "Schedule"
        r = 1
        for t in title_rows:
            ws.cell(r, 1, t); r += 1
        r += 1
        for j, h in enumerate(header, 1):
            ws.cell(r, j, h)
        r += 1
        for i, row in enumerate(rows):
            for j, v in enumerate(row, 1):
                if i in blank_rows and j == len(row):
                    continue
                ws.cell(r, j, v)
            r += 1
        ws.cell(r, 1, total_label); ws.cell(r, len(header), total_minor / 100)
        wb.save(path)
    return w


def csv_schedule(header, rows, total_minor):
    def w(path):
        with open(path, "w", newline="") as f:
            wr = csv.writer(f)
            wr.writerow(header)
            for row in rows:
                wr.writerow(row)
            wr.writerow(["Total", "", f"{total_minor / 100:.2f}"])
    return w


def report_pdf(company, report_name, as_at_line, run_line, total_line, extra=()):
    def w(path):
        c = canvas.Canvas(path, pagesize=A4); W, H = A4
        c.setFont("Helvetica-Bold", 12); c.drawString(50, H - 50, company)
        c.setFont("Helvetica", 10)
        c.drawString(50, H - 66, report_name)
        c.drawString(50, H - 80, as_at_line)
        c.drawString(380, H - 50, run_line)
        y = H - 120
        for e in extra:
            c.drawString(50, y, e); y -= 14
        c.drawString(300, y - 20, total_line)
        c.save()
    return w


vendors = [("Nova Stationers", 21015000), ("Riverside Logistics", 33480000), ("Sunrise Textile Mills", 28770000), ("Dhaka Metro Power", 4389000)]
ap_total = sum(v for _, v in vendors)  # 87654000
ap_rows = [[n, v / 100 * 0.6, v / 100 * 0.3, v / 100 * 0.1, 0, v / 100] for n, v in vendors]

assets = [("FA-001", "Delivery van", 3200000000, 1280000000), ("FA-002", "Forklift", 950000000, 380000000), ("FA-003", "Racking system", 410000000, 123000000)]
nbv_total = sum(c - d for _, _, c, d in assets)  # 2777000000
fa_rows = [[a, d, c / 100, dep / 100, (c - dep) / 100] for a, d, c, dep in assets]

stock = [("SKU-101", "Cotton yarn", 1850000), ("SKU-205", "Dye (black)", 642500), ("SKU-330", "Packing cartons", 215000)]
stock_total = sum(v for _, _, v in stock)  # 2707500
stock_rows = [[s, d, f"{v / 100:.2f}"] for s, d, v in stock]

# Schedule clean x4
case("HK-C1", "schedule", "Trade payables ageing at 31 Dec 2026", [
    ("AP_ageing_Dec2026.xlsx", xlsx_schedule(["Acme Trading Ltd", "Accounts payable ageing - 31/12/2026"],
        ["Vendor Name", "Current", "1-30", "31-60", "60+", "Total Outstanding"], ap_rows, "TOTAL", ap_total)),
    ("AP_aging_summary_export.pdf", report_pdf("ACME TRADING LTD", "Accounts Payable Aging Summary", "As of 31/12/2026",
        "Run on 04/01/2027 09:15", f"Total {lakh(ap_total)} Cr"))],
    "pass", [], None, {"schedule": {"asAt": "2026-12-31", "tbAmountMinor": ap_total}}, area="Payables")
case("HK-C2", "schedule", "Fixed asset register at 31 Dec 2026", [
    ("FAR_2026.xlsx", xlsx_schedule(["Fixed Asset Register", "as on 31.12.2026"],
        ["Asset ID", "Description", "Cost", "Acc Dep", "NBV"], fa_rows, "Total", nbv_total)),
    ("FA_register_report.pdf", report_pdf("Acme Trading Ltd", "Fixed Asset Register Report", "as on 31.12.2026",
        "Generated: 06 Jan 2027", f"Net Book Value total: {western(nbv_total)}"))],
    "pass", [], None, {"schedule": {"asAt": "2026-12-31", "tbAmountMinor": nbv_total}}, area="Fixed assets")
case("HK-C3", "schedule", "Inventory valuation at 31 Dec 2026", [
    ("stock_valuation.csv", csv_schedule(["Item code", "Description", "Value"], stock_rows, stock_total)),
    ("Inventory_Valuation_Report.pdf", report_pdf("Acme Trading Ltd", "Inventory Valuation Report", "As at 31 December 2026",
        "Report date: 03/01/2027", f"Total stock value Tk {western(stock_total)}"))],
    "pass", [], None, {"schedule": {"asAt": "2026-12-31", "tbAmountMinor": stock_total}}, area="Inventory")
dept = [["Sales", "Rahim", 85000.00], ["Sales", "Karim", 72000.00], ["Sales subtotal", "", 157000.00],
        ["Finance", "Sumi", 91000.00], ["Finance subtotal", "", 91000.00]]
pay_total = 24800000
def payroll_xlsx(path, blank=False):
    wb = openpyxl.Workbook(); ws = wb.active
    ws.cell(1, 1, "Payroll accrual schedule as at 31 December 2026")
    ws.cell(3, 1, "Department"); ws.cell(3, 2, "Employee"); ws.cell(3, 3, "Accrued amount")
    r = 4
    for d, e, a in dept:
        ws.cell(r, 1, d); ws.cell(r, 2, e)
        if not (blank and e == "Karim"):
            ws.cell(r, 3, a)
        r += 1
    ws.cell(r, 1, "Grand Total"); ws.cell(r, 3, pay_total / 100)
    wb.save(path)
case("HK-C4", "schedule", "Payroll accrual at 31 Dec 2026", [
    ("payroll_accrual.xlsx", payroll_xlsx),
    ("Payroll_Register_Dec.pdf", report_pdf("Acme Trading Ltd", "Payroll Register - December 2026", "As at 31-12-2026",
        "Printed on: 05/01/2027", f"Grand Total {western(pay_total)}"))],
    "pass", [], None, {"schedule": {"asAt": "2026-12-31", "tbAmountMinor": pay_total}}, area="Payroll")

# Schedule defects x5
case("HK-D1", "schedule", "Payables ageing without report", [
    ("AP_ageing_Dec2026.xlsx", xlsx_schedule(["Acme Trading Ltd", "Accounts payable ageing - 31/12/2026"],
        ["Vendor Name", "Current", "1-30", "31-60", "60+", "Total Outstanding"], ap_rows, "TOTAL", ap_total))],
    "fail", ["NO_REPORT"], "source", {"schedule": {"asAt": "2026-12-31", "tbAmountMinor": ap_total}}, area="Payables")
case("HK-D2", "schedule", "Fixed asset register, total differs from TB", [
    ("FAR_2026.xlsx", xlsx_schedule(["Fixed Asset Register", "as on 31.12.2026"],
        ["Asset ID", "Description", "Cost", "Acc Dep", "NBV"], fa_rows, "Total", nbv_total)),
    ("FA_register_report.pdf", report_pdf("Acme Trading Ltd", "Fixed Asset Register Report", "as on 31.12.2026",
        "Generated: 06 Jan 2027", f"Net Book Value total: {western(nbv_total)}"))],
    "fail", ["SCHEDULE_TB_MISMATCH"], "source", {"schedule": {"asAt": "2026-12-31", "tbAmountMinor": nbv_total + 5000000}}, area="Fixed assets")
case("HK-D3", "schedule", "Inventory valuation, report at wrong date", [
    ("stock_valuation.csv", csv_schedule(["Item code", "Description", "Value"], stock_rows, stock_total)),
    ("Inventory_Valuation_Report.pdf", report_pdf("Acme Trading Ltd", "Inventory Valuation Report", "As at 30 November 2026",
        "Report date: 03/12/2026", f"Total stock value Tk {western(stock_total)}"))],
    "fail", ["WRONG_AS_AT"], "linked", {"schedule": {"asAt": "2026-12-31", "tbAmountMinor": stock_total}}, area="Inventory")
case("HK-D4", "schedule", "Payroll accrual with a blank amount", [
    ("payroll_accrual.xlsx", lambda p: payroll_xlsx(p, blank=True)),
    ("Payroll_Register_Dec.pdf", report_pdf("Acme Trading Ltd", "Payroll Register - December 2026", "As at 31-12-2026",
        "Printed on: 05/01/2027", f"Grand Total {western(pay_total)}"))],
    "fail", ["BLANK_AMOUNTS"], "complete", {"schedule": {"asAt": "2026-12-31", "tbAmountMinor": pay_total}}, area="Payroll")
case("HK-D5", "schedule", "Payables ageing, report total differs from TB", [
    ("AP_ageing_Dec2026.xlsx", xlsx_schedule(["Acme Trading Ltd", "Accounts payable ageing - 31/12/2026"],
        ["Vendor Name", "Current", "1-30", "31-60", "60+", "Total Outstanding"], ap_rows, "TOTAL", ap_total)),
    ("AP_aging_summary_export.pdf", report_pdf("ACME TRADING LTD", "Accounts Payable Aging Summary", "As of 31/12/2026",
        "Run on 04/01/2027 09:15", f"Total {lakh(ap_total - 2500000)} Cr"))],
    "fail", ["REPORT_TB_MISMATCH"], "source", {"schedule": {"asAt": "2026-12-31", "tbAmountMinor": ap_total}}, area="Payables")


# ---------- statement layouts ----------
def statement(bank, name_line, acct_line, period_line, pages=(1,), total_pages=1, month_label=""):
    def w(path):
        c = canvas.Canvas(path, pagesize=A4); W, H = A4
        for p in pages:
            c.setFont("Helvetica-Bold", 12); c.drawString(50, H - 50, bank)
            c.setFont("Helvetica", 10)
            c.drawString(50, H - 70, name_line)
            c.drawString(50, H - 84, acct_line)
            c.drawString(50, H - 98, period_line)
            c.drawString(50, H - 130, "Txn Date   Value Date   Particulars                 Withdrawal    Deposit     Balance")
            for i in range(8):
                c.drawString(50, H - 148 - i * 14, f"{(i * 3 + p) % 28 + 1:02d}/12      transfer ref {p}{i:02d}                     1,000.00     2,000.00    50,{i}00.00")
            c.drawString(460, 40, f"Page {p} of {total_pages}")
            c.showPage()
        c.save()
    return w


AC = "0011-2200-8812"
doc_meta = lambda start="2026-12-01", end="2026-12-31", monthly=False: {"document": {"accountRef": "8812", "periodStart": start, "periodEnd": end, "monthly": monthly}}
case("HB-C1", "document", "Current account statement, Dec 2026 (2 pages)", [
    ("CA_8812_Dec2026.pdf", statement("HARBOUR COMMERCIAL BANK PLC", "Account Name: ACME TRADING LTD.", f"Account No: {AC}",
        "Statement Period: 01/12/2026 To 31/12/2026", pages=(1, 2), total_pages=2))],
    "pass", [], None, doc_meta(), area="Cash")
def monthly(mon, start, end):
    return statement("CRESCENT NATIONAL BANK", "Customer: Acme Trading Limited", f"A/C {AC}", f"From {start} to {end}")
case("HB-C2", "document", "Monthly statements Oct-Dec 2026", [
    ("stmt_oct.pdf", monthly("Oct", "01-Oct-2026", "31-Oct-2026")),
    ("stmt_nov.pdf", monthly("Nov", "01-Nov-2026", "30-Nov-2026")),
    ("stmt_dec.pdf", monthly("Dec", "01-Dec-2026", "31-Dec-2026"))],
    "pass", [], None, doc_meta("2026-10-01", "2026-12-31", True), area="Cash")
case("HB-C3", "document", "Statement with written-out period", [
    ("statement_dec.pdf", statement("METRO TRUST BANK", "ACME TRADING LTD", f"Account Number {AC}",
        "Statement of Account for the period December 1, 2026 - December 31, 2026"))],
    "pass", [], None, doc_meta(), area="Cash")
case("HB-C4", "document", "Loan account statement, masked number", [
    ("loan_stmt.pdf", statement("HARBOUR COMMERCIAL BANK PLC", "Borrower: Acme Trading Ltd", "Loan A/C No. ****8812",
        "Period: 01.12.2026 - 31.12.2026"))],
    "pass", [], None, doc_meta(), area="Cash")

case("HB-D1", "document", "Statement for another account", [
    ("CA_9934_Dec2026.pdf", statement("HARBOUR COMMERCIAL BANK PLC", "Account Name: ACME TRADING LTD.", "Account No: 0011-2200-9934",
        "Statement Period: 01/12/2026 To 31/12/2026"))],
    "fail", ["WRONG_ACCOUNT"], "linked", doc_meta(), area="Cash")
case("HB-D2", "document", "Statement in another company's name", [
    ("CA_8812_Dec2026.pdf", statement("HARBOUR COMMERCIAL BANK PLC", "Account Name: ACME FOODS LTD.", f"Account No: {AC}",
        "Statement Period: 01/12/2026 To 31/12/2026"))],
    "fail", ["WRONG_ENTITY"], "linked", doc_meta(), area="Cash")
case("HB-D3", "document", "Statement covering half the month", [
    ("CA_8812_Dec2026_part.pdf", statement("HARBOUR COMMERCIAL BANK PLC", "Account Name: ACME TRADING LTD.", f"Account No: {AC}",
        "Statement Period: 01/12/2026 To 15/12/2026"))],
    "fail", ["PERIOD_SHORT"], "complete", doc_meta(), area="Cash")
case("HB-D4", "document", "Statement with page 2 missing", [
    ("CA_8812_Dec2026.pdf", statement("HARBOUR COMMERCIAL BANK PLC", "Account Name: ACME TRADING LTD.", f"Account No: {AC}",
        "Statement Period: 01/12/2026 To 31/12/2026", pages=(1, 3), total_pages=3))],
    "fail", ["PAGES_MISSING"], "complete", doc_meta(), area="Cash")
case("HB-D5", "document", "Monthly statements, November missing", [
    ("stmt_oct.pdf", monthly("Oct", "01-Oct-2026", "31-Oct-2026")),
    ("stmt_dec.pdf", monthly("Dec", "01-Dec-2026", "31-Dec-2026"))],
    "fail", ["MONTHS_MISSING"], "complete", doc_meta("2026-10-01", "2026-12-31", True), area="Cash")

print(len(os.listdir(OUT)), "cases written")
