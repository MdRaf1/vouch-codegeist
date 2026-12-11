"""Sealed held-out evaluation set v5: the current reported measurement. 40 cases,
new layouts: discounts, brought/carried-forward subtotals, 'Cr' credit notes, ISO dates,
BDT suffixes, '000 schedules, total-first schedules, XLSX system reports, dotted periods,
'Page 1/2' markers, prior-year statements."""
import json, os, shutil
from reportlab.lib.pagesizes import A4, landscape
from reportlab.pdfgen import canvas
import openpyxl

OUT = "/home/claude/heldout/cases_v5"
shutil.rmtree(OUT, ignore_errors=True); os.makedirs(OUT)
SETTINGS = {"entityName": "Acme Trading Ltd", "periodStart": "2026-01-01", "periodEnd": "2026-12-31",
            "currency": "BDT", "amountToleranceMinor": 100, "dateOrder": "DMY"}


def wf(m):
    v = abs(m); return ("-" if m < 0 else "") + f"{v // 100:,}.{v % 100:02d}"


def case(cid, kind, title, files, overall, codes, defect, extra, area="Revenue"):
    d = os.path.join(OUT, cid); os.makedirs(d)
    meta = {"issueKey": f"H5-{cid}", "ref": f"PBC-{cid}", "area": area, "kind": kind, "title": title, "sampleLines": [], "status": "submitted"}
    meta.update(extra); names = []
    for n, w in files:
        w(os.path.join(d, n)); names.append(n)
    json.dump({"id": cid, "kind": kind, "meta": meta, "settings": SETTINGS, "files": names,
               "expected": {"overall": overall, "codes": codes}, "defect": defect, "tags": ["held-out-v5"]},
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
def discount_invoice(doc, date_txt, gross, disc):
    return pdf([["MAGNOLIA CHEMICALS LTD", "Tongi, Gazipur", "", f"Sales Invoice: {doc}", f"Date of Invoice: {date_txt}", "Sold to: Acme Trading Ltd", "",
                 "Caustic soda flakes  20 bags", "", (320, f"Gross value      {wf(gross)}"), (320, f"Less: Discount   {wf(disc)}"), (320, f"Net value        {wf(gross - disc)}")]])


def bf_cf_invoice(doc, date_txt, p1, total):
    page1 = ["ASTRA ELECTRONICS DISTRIBUTION", "", f"Invoice {doc}", f"Date {date_txt}", "Customer: Acme Trading Ltd", ""]
    page1 += [f"Item {i + 1:02d}   LED panel 40W        1,000.00" for i in range(14)]
    page1 += ["", (330, f"Carried forward   {wf(p1)}")]
    page2 = [f"Invoice {doc} (continued)", "", (330, f"Brought forward   {wf(p1)}")]
    page2 += [f"Item {i + 15:02d}   LED driver           1,000.00" for i in range(6)]
    page2 += ["", (330, f"Invoice total     {wf(total)}")]
    return pdf([page1, page2])


def cr_note(doc, date_txt, m):
    return pdf([["PRIME PLASTICS INDUSTRIES", "", f"CREDIT MEMO  {doc}", f"Memo date: {date_txt}", "Party: Acme Trading Ltd", "Short supply adjustment", "", (320, f"Credit amount  {wf(abs(m))} Cr")]])


def iso_invoice(doc, date_txt, m):
    return pdf([["NORDIC SOFTWARE AB (Dhaka liaison office)", "", f"Invoice ID: {doc}", f"Invoice date: {date_txt}", "Customer: Acme Trading Ltd",
                 "Licence renewal - 25 seats", "", (320, f"Amount payable: {wf(m)} BDT")]])


# Sample clean x8
case("RS-C1", "sample", "Chemical invoice with trade discount", [("MCL-SI-2290.pdf", discount_invoice("MCL/SI/2290", "09/01/2026", 18000000, 900000))],
     "pass", [], None, {"sampleLines": [ln("R1-1", "MCL/SI/2290", "2026-01-09", 17100000)]}, area="Purchases")
case("RS-C2", "sample", "Two-page invoice with b/f and c/f", [("astra_inv_6610.pdf", bf_cf_invoice("AED-6610", "12/03/2026", 1400000, 2000000))],
     "pass", [], None, {"sampleLines": [ln("R2-1", "AED-6610", "2026-03-12", 2000000)]}, area="Purchases")
case("RS-C3", "sample", "Credit memo shown with Cr", [("PPI-CM-118.pdf", cr_note("PPI-CM-118", "27/05/2026", -150000))],
     "pass", [], None, {"sampleLines": [ln("R3-1", "PPI-CM-118", "2026-05-27", -150000)]}, area="Purchases")
case("RS-C4", "sample", "Software invoice, ISO date, BDT suffix", [("nordic_NS-26-0441.pdf", iso_invoice("NS-26-0441", "2026-10-03", 66250000))],
     "pass", [], None, {"sampleLines": [ln("R4-1", "NS-26-0441", "2026-10-03", 66250000)]}, area="Payables")
case("RS-C5", "sample", "Chemical invoices, two lines", [("MCL-SI-2301.pdf", discount_invoice("MCL/SI/2301", "16/01/2026", 9000000, 450000)), ("MCL-SI-2340.pdf", discount_invoice("MCL/SI/2340", "05/02/2026", 12000000, 0))],
     "pass", [], None, {"sampleLines": [ln("R5-1", "MCL/SI/2301", "2026-01-16", 8550000), ln("R5-2", "MCL/SI/2340", "2026-02-05", 12000000)]}, area="Purchases")
case("RS-C6", "sample", "Two-page invoice, total only on page 2", [("astra_inv_6702.pdf", bf_cf_invoice("AED-6702", "08/04/2026", 1400000, 2000000))],
     "pass", [], None, {"sampleLines": [ln("R6-1", "AED-6702", "2026-04-08", 2000000)]}, area="Purchases")
case("RS-C7", "sample", "Software invoice, second licence", [("nordic_NS-26-0502.pdf", iso_invoice("NS-26-0502", "2026-11-18", 12500000))],
     "pass", [], None, {"sampleLines": [ln("R7-1", "NS-26-0502", "2026-11-18", 12500000)]}, area="Payables")
case("RS-C8", "sample", "Credit memo, larger", [("PPI-CM-131.pdf", cr_note("PPI-CM-131", "19/08/2026", -2475000))],
     "pass", [], None, {"sampleLines": [ln("R8-1", "PPI-CM-131", "2026-08-19", -2475000)]}, area="Purchases")

# Sample defects x8
case("RS-D1", "sample", "Chemical invoice, ledger has gross not net", [("MCL-SI-2388.pdf", discount_invoice("MCL/SI/2388", "02/03/2026", 15000000, 750000))],
     "fail", ["AMOUNT_MISMATCH"], "linked", {"sampleLines": [ln("RD1-1", "MCL/SI/2388", "2026-03-02", 15570000)]}, area="Purchases")
case("RS-D2", "sample", "Two-page invoice, total differs", [("astra_inv_6755.pdf", bf_cf_invoice("AED-6755", "20/04/2026", 1400000, 2000000))],
     "fail", ["AMOUNT_MISMATCH"], "linked", {"sampleLines": [ln("RD2-1", "AED-6755", "2026-04-20", 2200000)]}, area="Purchases")
case("RS-D3", "sample", "Software invoice, wrong date", [("nordic_NS-26-0530.pdf", iso_invoice("NS-26-0530", "2026-12-02", 9900000))],
     "fail", ["DATE_MISMATCH"], "linked", {"sampleLines": [ln("RD3-1", "NS-26-0530", "2026-02-12", 9900000)]}, area="Payables")
case("RS-D4", "sample", "Chemical invoices, one missing", [("MCL-SI-2401.pdf", discount_invoice("MCL/SI/2401", "11/03/2026", 6000000, 0))],
     "fail", ["MISSING_LINES"], "complete", {"sampleLines": [ln("RD4-1", "MCL/SI/2401", "2026-03-11", 6000000), ln("RD4-2", "MCL/SI/2415", "2026-03-19", 7300000)]}, area="Purchases")
case("RS-D5", "sample", "Two versions of one credit memo", [("PPI-CM-140.pdf", cr_note("PPI-CM-140", "02/09/2026", -300000)), ("PPI-CM-140_v2.pdf", cr_note("PPI-CM-140", "09/09/2026", -360000))],
     "fail", ["TWO_DOCS_ONE_LINE"], "linked", {"sampleLines": [ln("RD5-1", "PPI-CM-140", "2026-09-02", -300000)]}, area="Purchases")
case("RS-D6", "sample", "Credit memo amount differs", [("PPI-CM-152.pdf", cr_note("PPI-CM-152", "14/10/2026", -810000))],
     "fail", ["AMOUNT_MISMATCH"], "linked", {"sampleLines": [ln("RD6-1", "PPI-CM-152", "2026-10-14", -180000)]}, area="Purchases")
case("RS-D7", "sample", "Software invoices, both missing", [("nordic_NS-26-0611.pdf", iso_invoice("NS-26-0611", "2026-12-09", 4000000))],
     "fail", ["MISSING_LINES"], "complete", {"sampleLines": [ln("RD7-1", "NS-26-0640", "2026-12-14", 7700000), ln("RD7-2", "NS-26-0655", "2026-12-21", 3300000)]}, area="Payables")
case("RS-D8", "sample", "Software invoice, amount differs", [("nordic_NS-26-0577.pdf", iso_invoice("NS-26-0577", "2026-07-07", 31000000))],
     "fail", ["AMOUNT_MISMATCH"], "linked", {"sampleLines": [ln("RD8-1", "NS-26-0577", "2026-07-07", 13000000)]}, area="Payables")


# ---------- schedules ----------
def thousands_schedule(path, rows_k, total_k):
    wb = openpyxl.Workbook(); ws = wb.active
    ws["A1"] = "Inventory by location as at 31 Dec 2026"; ws["A2"] = "(Amounts in BDT '000)"
    ws["A4"] = "Location"; ws["B4"] = "Amount"
    r = 5
    for n, v in rows_k:
        ws.cell(r, 1, n); ws.cell(r, 2, v); r += 1
    ws.cell(r, 1, "Total"); ws.cell(r, 2, total_k)
    wb.save(path)


INV_K = [("Tongi warehouse", 12450), ("Ctg EPZ store", 8300), ("Head office", 750)]
INV_TOTAL_MINOR = sum(v for _, v in INV_K) * 1000 * 100  # 21,500,000.00


def total_first_schedule(path, rows, total, blank=None, title="Security deposits schedule - as at 31/12/2026"):
    wb = openpyxl.Workbook(); ws = wb.active
    ws["A1"] = title
    ws["A3"] = "Particulars"; ws["B3"] = "Paid to"; ws["C3"] = "Amount"
    ws["A4"] = "Total security deposits"; ws["C4"] = total / 100
    r = 5
    for i, (a, b, v) in enumerate(rows):
        ws.cell(r, 1, a); ws.cell(r, 2, b)
        if i != blank: ws.cell(r, 3, v / 100)
        r += 1
    wb.save(path)


SD = [("Office premises", "Bluebay Properties Ltd", 2500000), ("Warehouse", "Tongi Estates", 4000000), ("Electricity", "Dhaka Metro Power", 350000)]
SD_TOTAL = sum(v for _, _, v in SD)  # 68,500.00


def xlsx_report(path, lines):
    wb = openpyxl.Workbook(); ws = wb.active; ws.title = "Report"
    for i, row in enumerate(lines, 1):
        for j, v in enumerate(row, 1):
            ws.cell(i, j, v)
    wb.save(path)


def rep(lines):
    return pdf([lines], font="Courier")


SD_REPORT = lambda total, cutoff="31.12.2026", printed="05.01.2027": xlsx_report  # placeholder (unused)

# Schedule clean x6
case("RK-C1", "schedule", "Inventory schedule in BDT '000", [
    ("Inventory_by_location.xlsx", lambda p: thousands_schedule(p, INV_K, sum(v for _, v in INV_K))),
    ("Stock_summary_report.pdf", rep(["Stock Summary Report", "As at 31-12-2026", "Run date: 06-01-2027", "", f"Total stock value  {wf(INV_TOTAL_MINOR)}"]))],
    "pass", [], None, {"schedule": {"asAt": "2026-12-31", "tbAmountMinor": INV_TOTAL_MINOR}}, area="Inventory")
case("RK-C2", "schedule", "Security deposits, total row first", [
    ("Security_deposits.xlsx", lambda p: total_first_schedule(p, SD, SD_TOTAL)),
    ("Deposit_ledger.pdf", rep(["Security Deposit Ledger", "Cut-off date: 31.12.2026", "Printed 05.01.2027", "", f"Balance  {wf(SD_TOTAL)} Dr"]))],
    "pass", [], None, {"schedule": {"asAt": "2026-12-31", "tbAmountMinor": SD_TOTAL}}, area="Other assets")
case("RK-C3", "schedule", "Security deposits, XLSX system report", [
    ("Security_deposits.xlsx", lambda p: total_first_schedule(p, SD, SD_TOTAL)),
    ("GL_export_security_deposits.xlsx", lambda p: xlsx_report(p, [["Report", "General Ledger Balances"], ["As at", "31/12/2026"], ["Run date", "05/01/2027"], [], ["GL code", "Description", "Balance"], ["1601", "Security deposits", SD_TOTAL / 100], ["Total", "", SD_TOTAL / 100]]))],
    "pass", [], None, {"schedule": {"asAt": "2026-12-31", "tbAmountMinor": SD_TOTAL}}, area="Other assets")
case("RK-C4", "schedule", "Security deposits without TB", [
    ("Security_deposits.xlsx", lambda p: total_first_schedule(p, SD, SD_TOTAL)),
    ("Deposit_ledger.pdf", rep(["Security Deposit Ledger", "Cut-off date: 31.12.2026", "Printed 05.01.2027", "", f"Balance  {wf(SD_TOTAL)} Dr"]))],
    "pass", [], None, {"schedule": {"asAt": "2026-12-31"}}, area="Other assets")
case("RK-C5", "schedule", "Inventory '000 schedule without TB", [
    ("Inventory_by_location.xlsx", lambda p: thousands_schedule(p, INV_K, sum(v for _, v in INV_K))),
    ("Stock_summary_report.pdf", rep(["Stock Summary Report", "As at 31-12-2026", "Run date: 06-01-2027", "", f"Total stock value  {wf(INV_TOTAL_MINOR)}"]))],
    "pass", [], None, {"schedule": {"asAt": "2026-12-31"}}, area="Inventory")
case("RK-C6", "schedule", "Deposits schedule with XLSX report, no TB", [
    ("Security_deposits.xlsx", lambda p: total_first_schedule(p, SD, SD_TOTAL)),
    ("GL_export_security_deposits.xlsx", lambda p: xlsx_report(p, [["Report", "General Ledger Balances"], ["As at", "31/12/2026"], ["Run date", "05/01/2027"], [], ["GL code", "Description", "Balance"], ["1601", "Security deposits", SD_TOTAL / 100], ["Total", "", SD_TOTAL / 100]]))],
    "pass", [], None, {"schedule": {"asAt": "2026-12-31"}}, area="Other assets")

# Schedule defects x6
case("RK-D1", "schedule", "Deposits schedule without report", [
    ("Security_deposits.xlsx", lambda p: total_first_schedule(p, SD, SD_TOTAL))],
    "fail", ["NO_REPORT"], "source", {"schedule": {"asAt": "2026-12-31", "tbAmountMinor": SD_TOTAL}}, area="Other assets")
case("RK-D2", "schedule", "Deposit ledger cut off at November", [
    ("Security_deposits.xlsx", lambda p: total_first_schedule(p, SD, SD_TOTAL)),
    ("Deposit_ledger.pdf", rep(["Security Deposit Ledger", "Cut-off date: 30.11.2026", "Printed 03.12.2026", "", f"Balance  {wf(SD_TOTAL)} Dr"]))],
    "fail", ["WRONG_AS_AT"], "linked", {"schedule": {"asAt": "2026-12-31", "tbAmountMinor": SD_TOTAL}}, area="Other assets")
case("RK-D3", "schedule", "Deposits schedule differs from TB", [
    ("Security_deposits.xlsx", lambda p: total_first_schedule(p, SD, SD_TOTAL)),
    ("Deposit_ledger.pdf", rep(["Security Deposit Ledger", "Cut-off date: 31.12.2026", "Printed 05.01.2027", "", f"Balance  {wf(SD_TOTAL)} Dr"]))],
    "fail", ["SCHEDULE_TB_MISMATCH"], "source", {"schedule": {"asAt": "2026-12-31", "tbAmountMinor": SD_TOTAL + 50000}}, area="Other assets")
case("RK-D4", "schedule", "Deposits schedule with a blank amount", [
    ("Security_deposits.xlsx", lambda p: total_first_schedule(p, SD, SD_TOTAL, blank=2)),
    ("Deposit_ledger.pdf", rep(["Security Deposit Ledger", "Cut-off date: 31.12.2026", "Printed 05.01.2027", "", f"Balance  {wf(SD_TOTAL)} Dr"]))],
    "fail", ["BLANK_AMOUNTS"], "complete", {"schedule": {"asAt": "2026-12-31", "tbAmountMinor": SD_TOTAL}}, area="Other assets")
case("RK-D5", "schedule", "Ledger export only, schedule missing", [
    ("GL_export_security_deposits.xlsx", lambda p: xlsx_report(p, [["Report", "General Ledger Balances"], ["As at", "31/12/2026"], ["Run date", "05/01/2027"], [], ["GL code", "Description", "Balance"], ["1601", "Security deposits", SD_TOTAL / 100], ["Total", "", SD_TOTAL / 100]]))],
    "fail", ["NO_SCHEDULE"], "source", {"schedule": {"asAt": "2026-12-31", "tbAmountMinor": SD_TOTAL}}, area="Other assets")
case("RK-D6", "schedule", "Deposits schedule disagrees with ledger (no TB)", [
    ("Security_deposits.xlsx", lambda p: total_first_schedule(p, SD, SD_TOTAL)),
    ("Deposit_ledger.pdf", rep(["Security Deposit Ledger", "Cut-off date: 31.12.2026", "Printed 05.01.2027", "", f"Balance  {wf(SD_TOTAL + 120000)} Dr"]))],
    "fail", ["SCHEDULE_REPORT_MISMATCH"], "source", {"schedule": {"asAt": "2026-12-31"}}, area="Other assets")


# ---------- statements ----------
def st(holder_block, acct_line, period_line, mm="12", yyyy="2026", pages=(1,), total=1, marker="slash"):
    pgs = []
    for p in pages:
        L = ["JAMUNA COOPERATIVE BANK LTD", ""] + holder_block + [acct_line, period_line, "",
             "Date        Particulars               Withdrawal     Deposit      Balance"]
        for i in range(7):
            L.append(f"{(i * 4 + p) % 27 + 1:02d}.{mm}.{yyyy}  Transfer {p}{i:02d}             2,000.00       9,500.00     6,1{i},500.00")
        L += ["", (470, f"Page {p}/{total}" if marker == "slash" else f"Page {p} of {total}")]
        pgs.append(L)
    return pdf(pgs)


HB = ["Account Name : ACME TRADING LTD", "45 Motijheel C/A, Dhaka-1000"]
AC = "Account No  : 0201-0034-8812"
dm = lambda s="2026-12-01", e="2026-12-31", mo=False: {"document": {"accountRef": "8812", "periodStart": s, "periodEnd": e, "monthly": mo}}
case("RB-C1", "document", "Statement, dotted period", [("JCB_8812_Dec.pdf", st(HB, AC, "Statement Period : 01.12.2026 to 31.12.2026"))], "pass", [], None, dm(), area="Cash")
case("RB-C2", "document", "Statement, 'Page 1/2' markers", [("JCB_8812_Dec_2p.pdf", st(HB, AC, "Statement Period : 01.12.2026 to 31.12.2026", pages=(1, 2), total=2))], "pass", [], None, dm(), area="Cash")
case("RB-C3", "document", "Statement, account 'ending 8812'", [("JCB_ending.pdf", st(HB, "Current account ending 8812", "Statement Period : 01.12.2026 to 31.12.2026"))], "pass", [], None, dm(), area="Cash")
case("RB-C4", "document", "Statement, holder name in address block only", [("JCB_addr.pdf", st(["ACME TRADING LTD", "45 Motijheel C/A, Dhaka-1000"], AC, "Statement Period : 01.12.2026 to 31.12.2026"))], "pass", [], None, dm(), area="Cash")
def m(start, end, mm):
    return st(HB, AC, f"Statement Period : {start} to {end}", mm=mm)
case("RB-C5", "document", "Two-month series Nov-Dec", [("JCB_Nov.pdf", m("01.11.2026", "30.11.2026", "11")), ("JCB_Dec.pdf", m("01.12.2026", "31.12.2026", "12"))], "pass", [], None, dm("2026-11-01", "2026-12-31", True), area="Cash")
case("RB-C6", "document", "Statement, 3 pages with 'Page n/3'", [("JCB_8812_Dec_3p.pdf", st(HB, AC, "Statement Period : 01.12.2026 to 31.12.2026", pages=(1, 2, 3), total=3))], "pass", [], None, dm(), area="Cash")

case("RB-D1", "document", "Statement for account 8813", [("JCB_8813_Dec.pdf", st(HB, "Account No  : 0201-0034-8813", "Statement Period : 01.12.2026 to 31.12.2026"))], "fail", ["WRONG_ACCOUNT"], "linked", dm(), area="Cash")
case("RB-D2", "document", "Statement for sister company", [("JCB_other.pdf", st(["Account Name : ACME POWER LTD", "45 Motijheel C/A, Dhaka-1000"], AC, "Statement Period : 01.12.2026 to 31.12.2026"))], "fail", ["WRONG_ENTITY"], "linked", dm(), area="Cash")
case("RB-D3", "document", "Statement ends 24 December", [("JCB_short.pdf", st(HB, AC, "Statement Period : 01.12.2026 to 24.12.2026"))], "fail", ["PERIOD_SHORT"], "complete", dm(), area="Cash")
case("RB-D4", "document", "Statement, page 2/3 missing", [("JCB_gap.pdf", st(HB, AC, "Statement Period : 01.12.2026 to 31.12.2026", pages=(1, 3), total=3))], "fail", ["PAGES_MISSING"], "complete", dm(), area="Cash")
case("RB-D5", "document", "Two-month series, December missing", [("JCB_Nov.pdf", m("01.11.2026", "30.11.2026", "11"))], "fail", ["MONTHS_MISSING"], "complete", dm("2026-11-01", "2026-12-31", True), area="Cash")
case("RB-D6", "document", "Last year's December statement", [("JCB_Dec2025.pdf", st(HB, AC, "Statement Period : 01.12.2025 to 31.12.2025", yyyy="2025"))], "fail", ["PERIOD_SHORT"], "complete", dm(), area="Cash")

print(len(os.listdir(OUT)), "cases written")
