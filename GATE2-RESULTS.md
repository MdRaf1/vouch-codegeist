# Vouch Gate 2 Results

## Attempt 1 (2026-12-11) — FAIL

Evaluated on `one-atlas-zlxa.atlassian.net` (`vouch` v4.3.0) against an unseen invoice layout supplied by the lead.

| Criterion | Result | Details |
| --- | --- | --- |
| 1. Real amount mismatch bounces with fix-or-explain message | **FAIL** | P-03 amount mismatch was not bounced. The extractor read no amount (`amountMinor: null`) on a layout whose total line was `"Amount Payable (BDT)   9,890.00"` (and invoice dates formatted as `"Invoice Date: 24-Jul-2026"` above `"Due Date: 23-Aug-2026"`). Because `amountMinor` was `null`, the line was still marked `matched` and Linked passed. |
| 2. Unreadable file lands in needs-review (not "missing"), no clean invoice bounces | **PASS** | Scan landed in `Not found yet` (`ready_manual`); no clean invoice bounced. |
| 3. Withdraw wrong invoice, upload corrected, submit, auditor accepts & saves snapshot | **PASS** | Withdraw → stale status reset → resubmit → Accept in **Vouch evidence** panel → snapshot saved, Jira status moved to `Done`. |

### Root Causes & Fixes Queued for Rerun

1. **Safety rule:** A document matched by number whose `amountMinor` is `null` must never pass — mark line `unverified`, set Linked to `review` with `AMOUNT_UNREAD` (`audience: 'auditor'`), show `"Received (auditor will check)"` on portal and `"Check amount"` in auditor grid.
2. **Amount extraction:** Recognise the total-label family (`total`, `grand total`, `invoice total`, `total amount`, `amount due`, `total due`, `balance due`, `amount payable`, `total payable`, `net payable`) case-insensitively with optional currency codes/symbols (`BDT`, `Tk`, `Tk.`, `৳`, `USD`, `$`, parenthesised or not), excluding `Sub Total`, `Subtotal`, `Net amount`, `VAT`, `Tax` lines, and preferring payable/due/grand total over plain `Total`.
3. **Date parsing & selection:** Support `19-Mar-2026`, `19 Mar 2026`, `12.05.2026` (same DMY/ambiguity rules as slashes), `March 19, 2026`, and `2026/03/19`; prefer `Invoice Date` / `Bill Date` / `Dated` / `Date` and never pick `Due Date`, `Delivery Date`, `PO Date`, or `Order Date` when another date exists.
4. **Auditor grid:** Add Document date and Ledger date columns.

## Attempt 2 (2026-12-11) — FAIL

Evaluated on `one-atlas-zlxa.atlassian.net` (`vouch` v4.4.0) against new unseen invoice layouts supplied by the lead.

| Criterion | Result | Details |
| --- | --- | --- |
| 1. Real amount mismatch bounces with fix-or-explain message | **FAIL** | S-13 mismatch went to review (`AMOUNT_UNREAD`) instead of bouncing (no false green — the safety rule held). |
| 2. Unreadable file lands in needs-review (not "missing"), no clean invoice bounces | **PASS** | Unreadable/scan landed in review; no clean invoice bounced; no false green. |
| 3. Withdraw wrong invoice, upload corrected, submit, auditor accepts & saves snapshot | **PASS** | Full withdraw → resubmit → Accept → snapshot flow passed. |

### Root Causes (Label-First Extraction Limits on Unseen Layouts)

- **(a) Stacked label/value:** value sits on the line below its label (`"Amount due"` / next line `"BDT 19,230.00"`).
- **(b) ERP header-row layout:** labels sit in one row and values in the next (`"Invoice No.  Dated"` / `"INV-2026-012  28-Aug-26"`).
- **(c) Total line carrying a quantity:** `"Total  75 Nos  Tk 12,650.00"`.
- **(d) Two-digit years:** `"28-Aug-26"`.

### Architectural Decision for Attempt 3

Switch from label-first extraction to **ledger-guided vouching** (`vouch/src/domain/vouch.ts`: `vouchDocs(pages, scannedPages, lines, settings): DocEvidence[]`), mirroring how auditors vouch against sample lines, with `checks.ts` consuming `DocEvidence` and the worker loading cached per-page text (cached by `sha256`) at check time.

## Attempt 3 (2026-12-11) — PASS

Evaluated on `one-atlas-zlxa.atlassian.net` (`vouch` v4.5.0, ledger-guided vouching) against new unseen invoice layouts supplied by the lead:
- 4-page merged dot-matrix batch containing a 2-page invoice
- Landscape commercial invoice
- Slash-formatted invoice numbers (`"INV/2026/015"`)
- Ordinal long dates (`"October 5th, 2026"`, `"22nd October 2026"`)

| Criterion | Result | Details |
| --- | --- | --- |
| 1. Real amount mismatch bounces with fix-or-explain message | **PASS** | Mismatch bounced with the exact fix-or-explain message. |
| 2. Unreadable file lands in needs-review (not "missing"), no clean invoice bounces | **PASS** | Scan landed in `Not found yet` (`ready_manual`); no clean invoice bounced across all unseen layouts. |
| 3. Withdraw wrong invoice, upload corrected, submit, auditor accepts & saves snapshot | **PASS** | Corrected upload passed all checks; auditor accepted in **Vouch evidence** panel; snapshot saved and Jira status moved to `Done`. |

**Gate 2 Verdict: PASS.**
