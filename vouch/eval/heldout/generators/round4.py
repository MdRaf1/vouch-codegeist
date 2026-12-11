"""Sealed held-out evaluation set v4: the reported measurement. 40 cases, new layouts,
with clean files built to tempt false bounces (prior-year comparative columns, consolidated
statements listing two accounts, negative liability totals, challan+invoice PDFs,
spaced invoice numbers, cross-matching amounts)."""
import json, os, shutil, csv
from reportlab.lib.pagesizes import A4, landscape
from reportlab.pdfgen import canvas
import openpyxl

OUT = "/home/claude/heldout/cases_v4"
shutil.rmtree(OUT, ignore_errors=True); os.makedirs(OUT)
SETTINGS = {"entityName": "Acme Trading Ltd", "periodStart": "2026-01-01", "periodEnd": "2026-12-31",
            "currency": "BDT", "amountToleranceMinor": 100, "dateOrder": "DMY"}


def wf(m):
    v = abs(m); return ("-" if m < 0 else "") + f"{v // 100:,}.{v % 100:02d}"


def case(cid, kind, title, files, overall, codes, defect, extra, area="Revenue"):
    d = os.path.join(OUT, cid); os.makedirs(d)
    meta = {"issueKey": f"H4-{cid}", "ref": f"PBC-{cid}", "area": area, "kind": kind, "title": title, "sampleLines": [], "status": "submitted"}
    meta.update(extra); names = []
    for n, w in files:
        w(os.path.join(d, n)); names.append(n)
    json.dump({"id": cid, "kind": kind, "meta": meta, "settings": SETTINGS, "files": names,
               "expected": {"overall": overall, "codes": codes}, "defect": defect, "tags": ["held-out-v4"]},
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


# ---------------- sample layouts ----------------
def multi_line_invoice(doc, date_txt, items, total):
    L = ["ORBIT OFFICE AUTOMATION LTD", "Kawran Bazar, Dhaka", "", f"Invoice No : {doc}", f"Invoice Date : {date_txt}",
         "Customer : Acme Trading Ltd", "", "Item                          Qty   Rate          Amount"]
    for name, amt in items:
        L.append(f"{name:<30}1     as agreed     {wf(amt)}")
    L += ["", (330, f"Total (excl. VAT)   {wf(int(total / 1.15))}"), (330, f"Total (incl. VAT)   {wf(total)}")]
    return pdf([L])


def challan_and_invoice(doc, date_txt, m):
    challan = ["DELIVERY CHALLAN", f"Challan ref: {doc}", f"Date: {date_txt}", "Consignee: Acme Trading Ltd",
               "Goods: 120 cartons detergent powder", "Received in good condition: ________"]
    inv = ["INVOICE", f"Invoice No. {doc}", f"Date: {date_txt}", "Bill to: Acme Trading Ltd",
           "120 cartons detergent powder", "", (330, f"Total amount  {wf(m)}")]
    return pdf([challan, inv])


def spaced_number_invoice(doc_spaced, date_txt, m):
    return pdf([["VERTEX IT SOLUTIONS", "", f"INVOICE # {doc_spaced}", f"Issued {date_txt}", "Customer: Acme Trading Ltd",
                 "", "Annual maintenance contract - ERP servers", "", (330, f"Amount due {wf(m)}")]])


def month_name_invoice(doc, date_txt, m):
    return pdf([["SAPPHIRE CATERING SERVICES", "", f"Bill {doc}", f"{date_txt}", "Acme Trading Ltd - staff canteen",
                 "", (300, f"Total Tk {wf(m)}")]], font="Times-Roman")


# Sample clean x8
case("QS-C1", "sample", "Office equipment invoices, incl/excl VAT totals", [
    ("ORB-24-1180.pdf", multi_line_invoice("ORB/24/1180", "06/02/2026", [("Laser printer", 3800000), ("Toner cartridges", 1375000)], 5951250))],
    "pass", [], None, {"sampleLines": [ln("Q1-1", "ORB/24/1180", "2026-02-06", 5951250)]}, area="Fixed assets")
case("QS-C2", "sample", "Challan and invoice in one PDF", [
    ("DET-7781_challan_invoice.pdf", challan_and_invoice("DET-7781", "18/03/2026", 31200000))],
    "pass", [], None, {"sampleLines": [ln("Q2-1", "DET-7781", "2026-03-18", 31200000)]}, area="Purchases")
case("QS-C3", "sample", "Invoice number printed with spaces", [
    ("vertex_inv.pdf", spaced_number_invoice("INV 2026 0915", "15/09/2026", 4400000))],
    "pass", [], None, {"sampleLines": [ln("Q3-1", "INV-2026-0915", "2026-09-15", 4400000)]}, area="Payables")
case("QS-C4", "sample", "Canteen bills, month-name dates", [
    ("sapphire_SC-310.pdf", month_name_invoice("SC-310", "Sep 9 2026", 1875000)), ("sapphire_SC-344.pdf", month_name_invoice("SC-344", "October 7, 2026", 1925000))],
    "pass", [], None, {"sampleLines": [ln("Q4-1", "SC-310", "2026-09-09", 1875000), ln("Q4-2", "SC-344", "2026-10-07", 1925000)]}, area="Payables")
case("QS-C5", "sample", "Cross-matching amounts across two invoices", [
    ("ORB-24-1201.pdf", multi_line_invoice("ORB/24/1201", "02/04/2026", [("Projector", 2300000), ("Screen", 850000)], 3622500)),
    ("ORB-24-1222.pdf", multi_line_invoice("ORB/24/1222", "20/04/2026", [("Cabling", 2000000)], 2300000))],
    "pass", [], None, {"sampleLines": [ln("Q5-1", "ORB/24/1201", "2026-04-02", 3622500), ln("Q5-2", "ORB/24/1222", "2026-04-20", 2300000)]}, area="Fixed assets")
case("QS-C6", "sample", "Detergent purchases, two PDFs", [
    ("DET-7790.pdf", challan_and_invoice("DET-7790", "02/05/2026", 15600000)), ("DET-7802.pdf", challan_and_invoice("DET-7802", "16/05/2026", 18700000))],
    "pass", [], None, {"sampleLines": [ln("Q6-1", "DET-7790", "2026-05-02", 15600000), ln("Q6-2", "DET-7802", "2026-05-16", 18700000)]}, area="Purchases")
case("QS-C7", "sample", "Maintenance invoice, lower-case number", [
    ("vertex_amc.pdf", spaced_number_invoice("inv-2026-0988", "30/11/2026", 4400000))],
    "pass", [], None, {"sampleLines": [ln("Q7-1", "INV-2026-0988", "2026-11-30", 4400000)]}, area="Payables")
case("QS-C8", "sample", "Canteen bill, single", [
    ("sapphire_SC-401.pdf", month_name_invoice("SC-401", "December 1, 2026", 2010000))],
    "pass", [], None, {"sampleLines": [ln("Q8-1", "SC-401", "2026-12-01", 2010000)]}, area="Payables")

# Sample defects x8
case("QS-D1", "sample", "Office invoices, two of three missing", [
    ("ORB-24-1300.pdf", multi_line_invoice("ORB/24/1300", "11/06/2026", [("Shredder", 1150000)], 1322500))],
    "fail", ["MISSING_LINES"], "complete", {"sampleLines": [ln("QD1-1", "ORB/24/1300", "2026-06-11", 1322500), ln("QD1-2", "ORB/24/1311", "2026-06-18", 760000), ln("QD1-3", "ORB/24/1320", "2026-06-25", 990000)]}, area="Fixed assets")
case("QS-D2", "sample", "Office invoice, neither total agrees", [
    ("ORB-24-1355.pdf", multi_line_invoice("ORB/24/1355", "03/07/2026", [("Scanner", 2100000)], 2415000))],
    "fail", ["AMOUNT_MISMATCH"], "linked", {"sampleLines": [ln("QD2-1", "ORB/24/1355", "2026-07-03", 2541000)]}, area="Fixed assets")
case("QS-D3", "sample", "Detergent invoice, wrong date", [
    ("DET-7850.pdf", challan_and_invoice("DET-7850", "21/08/2026", 12000000))],
    "fail", ["DATE_MISMATCH"], "linked", {"sampleLines": [ln("QD3-1", "DET-7850", "2026-08-12", 12000000)]}, area="Purchases")
case("QS-D4", "sample", "Two different bills for one item", [
    ("sapphire_SC-415.pdf", month_name_invoice("SC-415", "December 8, 2026", 1990000)), ("sapphire_SC-415b.pdf", month_name_invoice("SC-415", "December 15, 2026", 2090000))],
    "fail", ["TWO_DOCS_ONE_LINE"], "linked", {"sampleLines": [ln("QD4-1", "SC-415", "2026-12-08", 1990000)]}, area="Payables")
case("QS-D5", "sample", "Wrong invoice uploaded", [
    ("vertex_inv_other.pdf", spaced_number_invoice("INV 2026 0920", "20/09/2026", 4400000))],
    "fail", ["MISSING_LINES"], "complete", {"sampleLines": [ln("QD5-1", "INV-2026-0915", "2026-09-15", 4400000)]}, area="Payables")
case("QS-D6", "sample", "Maintenance invoice, amount differs", [
    ("vertex_inv2.pdf", spaced_number_invoice("INV 2026 0931", "01/10/2026", 4400000))],
    "fail", ["AMOUNT_MISMATCH"], "linked", {"sampleLines": [ln("QD6-1", "INV-2026-0931", "2026-10-01", 4040000)]}, area="Payables")
case("QS-D7", "sample", "Canteen bill, amount differs", [
    ("sapphire_SC-372.pdf", month_name_invoice("SC-372", "November 4, 2026", 1955000))],
    "fail", ["AMOUNT_MISMATCH"], "linked", {"sampleLines": [ln("QD7-1", "SC-372", "2026-11-04", 1595000)]}, area="Payables")
case("QS-D8", "sample", "Canteen bills, one missing", [
    ("sapphire_SC-380.pdf", month_name_invoice("SC-380", "November 11, 2026", 1800000))],
    "fail", ["MISSING_LINES"], "complete", {"sampleLines": [ln("QD8-1", "SC-380", "2026-11-11", 1800000), ln("QD8-2", "SC-388", "2026-11-18", 1820000)]}, area="Payables")


# ---------------- schedules ----------------
def lead_schedule(path, rows, total_cur, total_prior, title="Other payables - lead schedule", blank=None, as_at_txt="31.12.2026"):
    """Current year column FIRST, prior-year comparative second (tempts rightmost-column pick)."""
    wb = openpyxl.Workbook(); ws = wb.active; ws.title = "Lead"
    ws["A1"] = "ACME TRADING LTD"; ws["A2"] = title; ws["A3"] = "Prepared by: R. Hasan   Reviewed by: S. Akter"
    ws["A5"] = "Account"; ws["B5"] = f"Balance {as_at_txt}"; ws["C5"] = "Balance 31.12.2025"; ws["D5"] = "Movement"
    r = 6
    for i, (n, cur, pri) in enumerate(rows):
        ws.cell(r, 1, n)
        if i != blank: ws.cell(r, 2, cur / 100)
        ws.cell(r, 3, pri / 100); ws.cell(r, 4, (cur - pri) / 100); r += 1
    ws.cell(r, 1, "Total"); ws.cell(r, 2, total_cur / 100); ws.cell(r, 3, total_prior / 100); ws.cell(r, 4, (total_cur - total_prior) / 100)
    wb.save(path)


OP = [("Audit fee payable", 45000000, 40000000), ("Withholding tax payable", 12800000, 9900000), ("Accrued utilities", 6150000, 5875000)]
OP_CUR = sum(c for _, c, _ in OP); OP_PRI = sum(p for _, _, p in OP)


def negative_liab_schedule(path, total_minor):
    wb = openpyxl.Workbook(); ws = wb.active
    ws["A1"] = "Short-term loans as at 31/12/2026"
    ws["A3"] = "Lender"; ws["B3"] = "Ref"; ws["C3"] = "Balance"
    rows = [("Harbour Commercial Bank", "STL-04", "(6,50,000.00)"), ("Metro Trust Bank", "STL-11", "(3,25,000.00)")]
    r = 4
    for a, b, c in rows:
        ws.cell(r, 1, a); ws.cell(r, 2, b); ws.cell(r, 3, c); r += 1
    ws.cell(r, 1, "Total"); ws.cell(r, 3, f"({total_minor / 100:,.2f})")
    wb.save(path)


STL = 97500000  # 975,000.00


def csv_report(path, lines):
    with open(path, "w", newline="") as f:
        wr = csv.writer(f)
        for l in lines:
            wr.writerow(l)


def asset_schedule(path, total, blank=None):
    wb = openpyxl.Workbook(); ws = wb.active
    for i in range(1, 8):
        ws.cell(i, 1, ["ACME TRADING LTD", "House 45, Road 7, Motijheel C/A, Dhaka", "", "Plant & machinery schedule", "Period: FY2026", "", ""][i - 1])
    hdr = ["Tag", "Asset", "Location", "Carrying amount"]
    for j, h in enumerate(hdr, 1): ws.cell(8, j, h)
    rows = [("PM-01", "Bag sealer", "Ctg EPZ", 410000000), ("PM-02", "Conveyor", "Ctg EPZ", 285000000), ("PM-03", "Compressor", "Gazipur", 97500000)]
    r = 9
    for i, (a, b, c, v) in enumerate(rows):
        ws.cell(r, 1, a); ws.cell(r, 2, b); ws.cell(r, 3, c)
        if i != blank: ws.cell(r, 4, v / 100)
        r += 1
    ws.cell(r, 1, "Total carrying amount"); ws.cell(r, 4, total / 100)
    wb.save(path)


PM = 792500000


def rep(lines):
    return pdf([lines], font="Courier")


# Schedule clean x6
case("QK-C1", "schedule", "Other payables lead schedule with prior-year column", [
    ("Other_payables_lead.xlsx", lambda p: lead_schedule(p, OP, OP_CUR, OP_PRI)),
    ("TB_extract_other_payables.pdf", rep(["Trial Balance Extract - Other payables", "Acme Trading Ltd", "As at 31.12.2026", "Run date: 09.01.2027", "", f"Total    {wf(OP_CUR)} Cr"]))],
    "pass", [], None, {"schedule": {"asAt": "2026-12-31", "tbAmountMinor": OP_CUR}}, area="Payables")
case("QK-C2", "schedule", "Short-term loans shown as negatives", [
    ("STL_31Dec.xlsx", lambda p: negative_liab_schedule(p, STL)),
    ("Loan_ledger.pdf", rep(["Loan Ledger Summary", "As at 31/12/2026", "Printed on 06/01/2027", "", f"Closing balance  {wf(STL)} Cr"]))],
    "pass", [], None, {"schedule": {"asAt": "2026-12-31", "tbAmountMinor": STL}}, area="Borrowings")
case("QK-C3", "schedule", "Plant schedule with long title block, CSV system report", [
    ("Plant_machinery.xlsx", lambda p: asset_schedule(p, PM)),
    ("FA_summary_export.csv", lambda p: csv_report(p, [["Report: Fixed Asset Summary"], ["Company: Acme Trading Ltd"], ["As at: 31/12/2026"], ["Run date: 07/01/2027"], [], ["Class", "Carrying amount"], ["Plant & machinery", f"{PM / 100:.2f}"], ["Total", f"{PM / 100:.2f}"]]))],
    "pass", [], None, {"schedule": {"asAt": "2026-12-31", "tbAmountMinor": PM}}, area="Fixed assets")
case("QK-C4", "schedule", "Lead schedule without TB figure", [
    ("Other_payables_lead.xlsx", lambda p: lead_schedule(p, OP, OP_CUR, OP_PRI)),
    ("TB_extract_other_payables.pdf", rep(["Trial Balance Extract - Other payables", "Acme Trading Ltd", "As at 31.12.2026", "Run date: 09.01.2027", "", f"Total    {wf(OP_CUR)} Cr"]))],
    "pass", [], None, {"schedule": {"asAt": "2026-12-31"}}, area="Payables")
case("QK-C5", "schedule", "Short-term loans without TB", [
    ("STL_31Dec.xlsx", lambda p: negative_liab_schedule(p, STL)),
    ("Loan_ledger.pdf", rep(["Loan Ledger Summary", "As at 31/12/2026", "Printed on 06/01/2027", "", f"Closing balance  {wf(STL)} Cr"]))],
    "pass", [], None, {"schedule": {"asAt": "2026-12-31"}}, area="Borrowings")
case("QK-C6", "schedule", "Plant schedule, PDF report", [
    ("Plant_machinery.xlsx", lambda p: asset_schedule(p, PM)),
    ("Plant_register.pdf", rep(["Fixed Asset Register - Plant & machinery", "As on 31-12-2026", "Generated: 07-01-2027", "", f"Total carrying amount  {wf(PM)}"]))],
    "pass", [], None, {"schedule": {"asAt": "2026-12-31", "tbAmountMinor": PM}}, area="Fixed assets")

# Schedule defects x6
case("QK-D1", "schedule", "Lead schedule without report", [
    ("Other_payables_lead.xlsx", lambda p: lead_schedule(p, OP, OP_CUR, OP_PRI))],
    "fail", ["NO_REPORT"], "source", {"schedule": {"asAt": "2026-12-31", "tbAmountMinor": OP_CUR}}, area="Payables")
case("QK-D2", "schedule", "Loan ledger at wrong date", [
    ("STL_31Dec.xlsx", lambda p: negative_liab_schedule(p, STL)),
    ("Loan_ledger.pdf", rep(["Loan Ledger Summary", "Balance as at 30/11/2026", "Printed on 03/12/2026", "", f"Closing balance  {wf(STL)} Cr"]))],
    "fail", ["WRONG_AS_AT"], "linked", {"schedule": {"asAt": "2026-12-31", "tbAmountMinor": STL}}, area="Borrowings")
case("QK-D3", "schedule", "Lead schedule differs from TB", [
    ("Other_payables_lead.xlsx", lambda p: lead_schedule(p, OP, OP_CUR, OP_PRI)),
    ("TB_extract_other_payables.pdf", rep(["Trial Balance Extract - Other payables", "Acme Trading Ltd", "As at 31.12.2026", "Run date: 09.01.2027", "", f"Total    {wf(OP_CUR)} Cr"]))],
    "fail", ["SCHEDULE_TB_MISMATCH"], "source", {"schedule": {"asAt": "2026-12-31", "tbAmountMinor": OP_CUR + 1000000}}, area="Payables")
case("QK-D4", "schedule", "Plant schedule with a blank amount", [
    ("Plant_machinery.xlsx", lambda p: asset_schedule(p, PM, blank=1)),
    ("Plant_register.pdf", rep(["Fixed Asset Register - Plant & machinery", "As on 31-12-2026", "Generated: 07-01-2027", "", f"Total carrying amount  {wf(PM)}"]))],
    "fail", ["BLANK_AMOUNTS"], "complete", {"schedule": {"asAt": "2026-12-31", "tbAmountMinor": PM}}, area="Fixed assets")
case("QK-D5", "schedule", "Plant report total differs from TB", [
    ("Plant_machinery.xlsx", lambda p: asset_schedule(p, PM)),
    ("Plant_register.pdf", rep(["Fixed Asset Register - Plant & machinery", "As on 31-12-2026", "Generated: 07-01-2027", "", f"Total carrying amount  {wf(PM - 9750000)}"]))],
    "fail", ["REPORT_TB_MISMATCH"], "source", {"schedule": {"asAt": "2026-12-31", "tbAmountMinor": PM}}, area="Fixed assets")
case("QK-D6", "schedule", "Lead schedule disagrees with extract (no TB)", [
    ("Other_payables_lead.xlsx", lambda p: lead_schedule(p, OP, OP_CUR, OP_PRI)),
    ("TB_extract_other_payables.pdf", rep(["Trial Balance Extract - Other payables", "Acme Trading Ltd", "As at 31.12.2026", "Run date: 09.01.2027", "", f"Total    {wf(OP_CUR - 615000)} Cr"]))],
    "fail", ["SCHEDULE_REPORT_MISMATCH"], "source", {"schedule": {"asAt": "2026-12-31"}}, area="Payables")


# ---------------- statements ----------------
def bank(holder_label, acct_line, period_line, mm="12", pages=(1,), total=1, extra=None):
    pgs = []
    for p in pages:
        L = ["SOUTHERN PEARL BANK LIMITED", "Motijheel Corporate Branch", "", f"{holder_label}", acct_line, period_line]
        if extra: L += extra
        L += ["", "Txn Date    Description                    Debit        Credit       Balance"]
        for i in range(6):
            L.append(f"{(i * 4 + p) % 27 + 1:02d}-{mm}-2026  RTGS {p}{i:03d}                  10,000.00    25,000.00    7,8{i},000.00")
        L += ["", (450, f"Page {p} of {total}")]
        pgs.append(L)
    return pdf(pgs, size=landscape(A4))


dm = lambda s="2026-12-01", e="2026-12-31", mo=False: {"document": {"accountRef": "8812", "periodStart": s, "periodEnd": e, "monthly": mo}}
ACC = "A/C: 1234-5678-8812"
case("QB-C1", "document", "Statement, two-digit years in capitals", [
    ("SPB_8812_DEC26.pdf", bank("Account Holder: Acme Trading Ltd", ACC, "01-DEC-26 TO 31-DEC-26"))],
    "pass", [], None, dm(), area="Cash")
case("QB-C2", "document", "Consolidated statement listing two accounts", [
    ("SPB_consolidated_DEC26.pdf", bank("Account Holder: Acme Trading Ltd", ACC, "Date Range: 1 Dec 2026 - 31 Dec 2026",
        extra=["Relationship summary: A/C 1234-5678-8812 (current)  |  A/C 1234-5678-9934 (FDR)"]))],
    "pass", [], None, dm(), area="Cash")
case("QB-C3", "document", "Statement, date-range label", [
    ("SPB_8812_range.pdf", bank("Account Holder: Acme Trading Ltd", ACC, "Date Range: 1 Dec 2026 - 31 Dec 2026"))],
    "pass", [], None, dm(), area="Cash")
def mon(name, mm):
    return bank("Account Holder: Acme Trading Ltd", ACC, f"Statement Month: {name} 2026", mm=mm)
case("QB-C4", "document", "Quarter Jan-Mar, statement-month labels", [
    ("SPB_Jan.pdf", mon("January", "01")), ("SPB_Feb.pdf", mon("February", "02")), ("SPB_Mar.pdf", mon("March", "03"))],
    "pass", [], None, dm("2026-01-01", "2026-03-31", True), area="Cash")
case("QB-C5", "document", "Statement, 3 pages complete", [
    ("SPB_8812_DEC26_full.pdf", bank("Account Holder: Acme Trading Ltd", ACC, "01-DEC-26 TO 31-DEC-26", pages=(1, 2, 3), total=3))],
    "pass", [], None, dm(), area="Cash")
case("QB-C6", "document", "Statement, holder in capitals with Limited", [
    ("SPB_8812_caps.pdf", bank("Account Holder: ACME TRADING LIMITED", ACC, "01-DEC-26 TO 31-DEC-26"))],
    "pass", [], None, dm(), area="Cash")

case("QB-D1", "document", "Statement for the FDR account", [
    ("SPB_9934_DEC26.pdf", bank("Account Holder: Acme Trading Ltd", "A/C: 1234-5678-9934", "01-DEC-26 TO 31-DEC-26"))],
    "fail", ["WRONG_ACCOUNT"], "linked", dm(), area="Cash")
case("QB-D2", "document", "Statement for another company", [
    ("SPB_8812_other.pdf", bank("Account Holder: Acme Builders Ltd", ACC, "01-DEC-26 TO 31-DEC-26"))],
    "fail", ["WRONG_ENTITY"], "linked", dm(), area="Cash")
case("QB-D3", "document", "Statement ends 20 December", [
    ("SPB_8812_short.pdf", bank("Account Holder: Acme Trading Ltd", ACC, "01-DEC-26 TO 20-DEC-26"))],
    "fail", ["PERIOD_SHORT"], "complete", dm(), area="Cash")
case("QB-D4", "document", "Statement, page 3 of 3 missing", [
    ("SPB_8812_p12.pdf", bank("Account Holder: Acme Trading Ltd", ACC, "01-DEC-26 TO 31-DEC-26", pages=(1, 2), total=3))],
    "fail", ["PAGES_MISSING"], "complete", dm(), area="Cash")
case("QB-D5", "document", "Quarter Jan-Mar, February missing", [
    ("SPB_Jan.pdf", mon("January", "01")), ("SPB_Mar.pdf", mon("March", "03"))],
    "fail", ["MONTHS_MISSING"], "complete", dm("2026-01-01", "2026-03-31", True), area="Cash")
case("QB-D6", "document", "November statement uploaded for December", [
    ("SPB_Nov.pdf", mon("November", "11"))],
    "fail", ["PERIOD_SHORT"], "complete", dm(), area="Cash")

print(len(os.listdir(OUT)), "cases written")
