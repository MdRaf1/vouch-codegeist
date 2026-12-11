# Vouch Plan 2: Schedule and Document checks, request import, evaluation harness, override (Dec 12–14)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Steps marked **[LEAD]** are done by the lead in the browser; stop and wait for "go". Never handle Rafi's password or API token; never run `forge login`.

**Goal:** Vouch checks all three request kinds (Sample, Schedule with source, Document), auditors can import a request list by pasting it from Excel, an offline harness measures accuracy on 80 labelled cases, and auditors can override a failed check with a written reason.

**Architecture:** Same shape as Plan 1. New pure modules in `src/domain/` (spreadsheet summary, schedule checks, document checks) plug into `runChecks(meta, files, pages, settings)`, which dispatches by request kind. The worker gains SheetJS parsing for XLSX/CSV. A new Jira project page hosts the Import tab (Dashboard and Register tabs come in Plan 3). The evaluation harness runs the same domain code from Node over labelled case folders.

**Tech Stack:** as Plan 1, plus SheetJS (`xlsx`) in the worker and in the generator.

**Spec:** `docs/superpowers/specs/2026-12-09-vouch-design.md` ("The 3 checks", "Demo data, evaluation and the judge's path"), `SPIKE-RESULTS.md`, `GATE2-RESULTS.md`, and Plan 1's spec deltas (still in force).

## Spec deltas (new in Plan 2; they override the design doc)

1. **Import by paste, not file upload.** The Import tab takes CSV or TSV text pasted into a text area (copying a range from Excel gives TSV). Fixed header names with synonyms, no column-mapping screen. The template lives in the README and in the judges' zip.
2. **Owner is a text field** (name or email) on the request, used by the dashboard and follow-up drafts. Requests are raised by the importing user, as in the demo loader. Linking owners to real portal customers comes later, if ever.
3. **Ledger-guided matching applies to every kind** (the lesson from Gate 2): first look for the expected value (amount, as-at date, account, entity, period) anywhere in the file. Only a clearly labelled value that disagrees can bounce. Anything not found is needs-review.
4. **Held-out evaluation is sealed.** `npm run eval -- --dir <folder>` runs any folder of cases. Held-out cases are never committed or used for tuning. The lead runs them and reports the numbers.

## Global Constraints

Everything in Plan 1's Global Constraints still applies, including: no `llm`, no egress, UI Kit only, KVS values under 240 KiB, context-only issue keys, `normalize*` on every UI read, amounts in minor units, ISO dates, plain-language copy with the fix in every failure, production-only site tests, and stop-and-report on any new scope (check the OpenAPI specs).

Additions:
- Copy for every new reason is listed in its task. Use it word for word (placeholders in braces).
- Spreadsheet cells: Excel serial dates (e.g. `46387`) convert to ISO; text dates parse with `parseDate`; amounts parse with `parseAmount`.
- A sheet summary stored in KVS stays under 200 KiB; store the full CSV rendering per sheet in page-sized chunks under the existing page-text key pattern (`text:{sha256}:{n}`, or whatever Plan 1 settled on), so Rovo's `readFileText` can read spreadsheets later.

## Review Focus

1. **Excel paste quirks:** TSV with quoted cells holding commas or newlines, "1,234.50", "(1,234.50)", text dates "31/12/2026", a trailing empty line, and a header in a different case ("Due Date" vs "due"). Test in Task 7.
2. **Real ageing schedules:** title rows above the header, a subtotal row per customer, and a "Grand Total" row. The schedule total must ignore subtotal and total rows when summing, then compare the sum with the labelled grand total. Test in Task 2.
3. **Excel serial dates and numbers stored as text** in XLSX ("54,200.00" as a string cell). Test in Task 2.
4. **Bank statement with a missing page** ("Page 1 of 3", "Page 3 of 3" present, page 2 absent) → Complete fails with the page list. A statement whose period ends one day short of the request → fail. A statement whose period isn't printed → review, not fail. Test in Task 4.
5. **A CSV that is really the system report** (metadata lines such as "Report: AR Ageing", "Run date: 05/01/2027" above the table) must be classified as the report, not the schedule. Test in Task 2.

---

### Task 1: Request model v2 and check dispatch

**Files:**
- Modify: `vouch/src/domain/types.ts`, `vouch/src/domain/checks.ts` (rename the entry point), `vouch/src/worker/pipeline.ts`
- Test: `vouch/test/domain/dispatch.test.ts`

**Interfaces:**
- Produces (added to `RequestMeta`):

```ts
owner?: string;                       // free text: name or email
dueDate?: string;                     // ISO, copied from Jira on create
schedule?: { asAt: string; tbAmountMinor?: number };
document?: { entityName?: string; accountRef?: string; periodStart: string; periodEnd: string; monthly: boolean };
overrides?: Override[];
```
```ts
export interface Override { runId: string; by: string; at: string; reason: string; checks: ('linked' | 'complete' | 'source')[] }
```
- `CheckResult.check` gains `'source'`.
- Produces: `runChecks(meta, files, pagesByFile: Record<string, string[]>, settings): Pick<CheckRun, 'lines' | 'results' | 'warnings' | 'overall'>`, which dispatches to `runSampleChecks` (Plan 1), `runScheduleChecks` (Task 3) and `runDocumentChecks` (Task 4). `RULE_VERSION` becomes `'v2'`.

- [ ] **Step 1: Failing tests:** a sample meta runs only `linked` + `complete`; a schedule meta runs `source` + `complete` + `linked`; a document meta runs `complete` + `linked` (results in that order); an unknown kind throws "Unknown request kind".
- [ ] **Step 2–4:** FAIL → implement (the schedule and document checkers can be stubs returning `review` until Tasks 3–4) → PASS.
- [ ] **Step 5:** Commit `feat: request model v2 and check dispatch`.

### Task 2: Spreadsheet and report parsing

**Files:**
- Create: `vouch/src/domain/sheet.ts`, `vouch/src/domain/classify.ts`
- Modify: `vouch/src/worker/pipeline.ts` (parse XLSX/CSV with SheetJS; CSV/TXT also as text)
- Test: `vouch/test/domain/sheet.test.ts`, `vouch/test/domain/classify.test.ts`

**Interfaces:**
- Produces: `summarizeSheet(rows: string[][], order: DateOrder): SheetSummary`, `classifyFile(file: FileRecord, textPages: string[]): 'schedule' | 'report' | 'statement' | 'invoice' | 'other'`.

```ts
export interface SheetSummary {
  name: string; headerRow: number | null; amountColumn: string | null;
  dataRows: number; blankAmountRows: number[];        // 1-based sheet row numbers
  sumMinor: number | null;                              // sum of data rows only
  labelledTotalMinor: number | null;                    // from a "Total"/"Grand total" row
  metaDates: { label: string; iso: string; ambiguous: boolean }[]; // e.g. "As at", "Run date" found above the header
  reportName: string | null;
}
```
- `FileRecord.parse` gains `sheets?: SheetSummary[]`; the full CSV rendering of each sheet is stored as text pages (≤ 6,000 characters per page) so the existing page-text loader works for every file type.

Rules: the header row is the first row containing an amount-like header (amount, balance, outstanding, total, closing balance, net) **and** at least one other non-empty cell. Data rows are the rows below it until a total row. Rows whose first non-empty cell reads total / grand total / sub-total / subtotal, or that sit directly under a customer group with "Total" in any cell, are excluded from `sumMinor`. The last grand-total-like row becomes `labelledTotalMinor`. Classification: PDF/CSV text with a report-name line ("Report:", "Report name", or a first line ending in "Report") **and** a run/printed/generated date → `report`; XLSX, or CSV without report metadata, with a header row → `schedule`; text with "statement" and an opening/closing balance → `statement`; otherwise `invoice` if it has a doc-number-like token, else `other`.

- [ ] **Step 1: Failing tests:**
  - an ageing sheet with 2 title rows, header "Customer | 0-30 | 31-60 | 61-90 | >90 | Total", 3 customers each followed by a subtotal row, and a "Grand Total" row → headerRow 3, amountColumn "Total", dataRows = customer rows only, `sumMinor` equals the grand total;
  - an XLSX cell holding the string "54,200.00" and a serial date 46387 → amount 5420000 and date "2026-12-31";
  - a blank amount on sheet row 14 → `blankAmountRows: [14]`;
  - a CSV whose first lines are "Report: AR Ageing Summary" / "Run date: 05/01/2027" / "As at: 31/12/2026" → classified `report`, with `metaDates` holding run date and as-at;
  - a plain CSV table with a header → `schedule`.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat: spreadsheet summaries and file classification`.

### Task 3: Schedule-with-source checks (Source-backed, Complete, Linked)

**Files:**
- Create: `vouch/src/domain/scheduleChecks.ts`; extend `vouch/src/domain/messages.ts`
- Test: `vouch/test/domain/scheduleChecks.test.ts`

**Interfaces:**
- Produces: `runScheduleChecks(meta, files, pagesByFile, settings)` (same return shape as `runSampleChecks`).

Rules and copy (exact):
- Only active files count. A schedule needs ≥ 1 file classified `schedule` **and** ≥ 1 classified `report`.
- **Source-backed FAIL** `NO_REPORT` (both): "This schedule has no supporting report. Attach the system report it was built from, showing the report name and run date."
- **Source-backed FAIL** `NO_SCHEDULE` (both): "We found the report but no schedule. Attach the schedule (XLSX or CSV) built from it."
- Totals, ledger-guided: the schedule total = `labelledTotalMinor ?? sumMinor`. If `meta.schedule.tbAmountMinor` is set: the schedule total differs from TB beyond tolerance → FAIL `SCHEDULE_TB_MISMATCH`: "The schedule totals {scheduleTotal}, but the trial balance shows {tb}. Correct the schedule or explain the difference in a reply." The report: TB amount found anywhere in its text → confirmed; else its labelled total (same-line/next-two-lines rule from Gate 2) differs → FAIL `REPORT_TB_MISMATCH`: "The report totals {reportTotal}, but the trial balance shows {tb}. …" (same tail); else review `REPORT_TOTAL_UNREAD` (auditor): "Couldn't read the report's total. Check it against {tb}." With no TB: compare the schedule total with the report (found anywhere → confirmed; labelled total differs → FAIL `SCHEDULE_REPORT_MISMATCH`: "The schedule totals {scheduleTotal}, but the report totals {reportTotal}. Correct the schedule or attach the matching report."; unread → review).
- Report metadata: no run/printed/generated date found → review `REPORT_RUN_DATE_UNREAD` (auditor): "Couldn't find the report's run date. Check that it's a system export." (never a bounce).
- **Linked:** the request's as-at date is found in the report or schedule metadata in any format → pass. A labelled as-at date (unambiguous) that differs → FAIL `WRONG_AS_AT`: "This report is as at {found}; the request asks for {asAt}. Export it again as at {asAt}." Not found → review `AS_AT_UNREAD`.
- **Complete:** `blankAmountRows` non-empty → FAIL `BLANK_AMOUNTS`: "Rows {rows} have no amount. Fill them in or remove them." The schedule's data-row count differing from a countable report row count → review only `ROW_COUNT_DIFFERS` (auditor): "The schedule has {a} rows; the report has {b}. ERP reports often wrap lines, so check manually."
- Uncertainty: a scan or unreadable report → Source-backed review (`NOT_FOUND_YET` copy from Plan 1), never `NO_REPORT`.

- [ ] **Step 1: Failing tests** (built from SheetSummary fixtures and report text strings): schedule only → `NO_REPORT` fail; schedule + scanned report → review, not fail; schedule total = TB, report contains TB → all pass; schedule total ≠ TB → `SCHEDULE_TB_MISMATCH` with both amounts formatted; report as at 30/11/2026 against request 2026-12-31 → `WRONG_AS_AT`; blank rows 14 and 22 → `BLANK_AMOUNTS` "Rows 14, 22 have no amount…"; row-count difference only → overall review, not fail.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat: schedule with source checks`.

### Task 4: Document checks (bank statements)

**Files:**
- Create: `vouch/src/domain/documentChecks.ts`; extend `messages.ts`
- Test: `vouch/test/domain/documentChecks.test.ts`

**Interfaces:**
- Produces: `runDocumentChecks(meta, files, pagesByFile, settings)`.

Rules and copy (exact):
- **Linked**, ledger-guided: the entity name (`meta.document.entityName ?? settings.entityName`, case-insensitive, ignoring "Ltd"/"Limited"/punctuation) found → ok; the account reference (last 4+ digits match a digit run in the text) found → ok. A labelled account number (after "Account", "A/C", "Acct") whose digits don't end with the requested reference → FAIL `WRONG_ACCOUNT`: "This statement is for account ending {found}; the request asks for account ending {ref}. Upload the statement for account ending {ref}." A labelled account holder name that is clearly another entity → FAIL `WRONG_ENTITY`: "This statement is in the name of {found}, not {entity}. Upload {entity}'s statement." Not found → review `ACCOUNT_UNREAD` / `ENTITY_UNREAD` (auditor).
- **Complete:** statement period from labelled "Statement period", "From … To …", "Period:" (any supported date format). Covers [periodStart, periodEnd] → ok. Parsed and not covering → FAIL `PERIOD_SHORT`: "Statement covers {from} to {to}; the request asks for {periodStart} to {periodEnd}. Upload the statement for the full period." Not parsed → review `PERIOD_UNREAD`. "Page n of m" markers with missing n → FAIL `PAGES_MISSING`: "Pages {list} of {m} are missing. Upload the complete statement." With `monthly: true` and a multi-month period: months not covered by any active file → FAIL `MONTHS_MISSING`: "Missing statements for {months}. Upload them."
- Uncertainty: any active file unreadable → missing-month and period failures become review.

- [ ] **Step 1: Failing tests:** a statement for "ACME TRADING LIMITED", A/C ****4471, 01-Dec-2026 to 31-Dec-2026 against request 4471 / Dec 2026 → pass; account ending 9982 → `WRONG_ACCOUNT`; period 1–30 Dec → `PERIOD_SHORT` with dates in the message; "Page 1 of 3" + "Page 3 of 3" only → `PAGES_MISSING` "Pages 2 of 3 are missing…"; period not printed → review; monthly Oct–Dec with Nov missing → `MONTHS_MISSING` "Missing statements for November 2026…".
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat: document checks for bank statements`.

### Task 5: Generator v2 (schedules, reports, statements, labelled cases)

**Files:**
- Modify: `vouch/scripts/make-fixtures.ts` (add `xlsx` dev usage); output to `vouch/test/fixtures/gen/` and `vouch/eval/cases/`
- Modify: `vouch/src/demo/demoData.ts` (add PBC-010 "Trade receivables ageing at 31 Dec 2026" — schedule, TB 1,284,350.00; and PBC-020 "Bank statement, account ending 4471, December 2026" — document)

**Interfaces:**
- Produces one folder per case: `eval/cases/<id>/case.json` + its files. `case.json`:

```json
{ "id": "S-amount-mismatch-01", "kind": "sample", "meta": { ...RequestMeta subset... },
  "settings": { ...Settings subset... },
  "files": ["inv1.pdf", "inv2.pdf"],
  "expected": { "overall": "fail", "codes": ["AMOUNT_MISMATCH"] },
  "defect": "linked" }
```
`defect` is `null` for clean cases, otherwise `"linked" | "complete" | "source"`.

- [ ] **Step 1:** Generate **80 cases**: 30 clean (12 sample, 9 schedule, 9 document) and 50 with exactly one defect spread across the 3 reasons and kinds, covering at least: missing lines, two docs for one line, amount mismatch, date mismatch, stray file (clean, warning only), scan (counts as abstention, not a defect), no report, schedule/TB mismatch, report/TB mismatch, wrong as-at, blank amounts, wrong account, wrong entity, short period, missing page, missing month. Deterministic output; a test asserts that re-running the generator gives byte-identical `case.json` files.
- [ ] **Step 2:** Commit `feat: generator v2 and 80 labelled cases`.

### Task 6: Evaluation harness

**Files:**
- Create: `vouch/eval/run.ts`, `vouch/package.json` script `"eval": "tsx eval/run.ts"`
- Test: `vouch/test/eval/run.test.ts`

**Interfaces:**
- Consumes: `runChecks`, the parsing pipeline (unpdf + SheetJS + `vouchDocs`/`summarizeSheet`) without Forge APIs.
- Produces: `npm run eval -- --dir eval/cases [--out EVAL-RESULTS.md]` prints and writes:

```
Cases: 80 (50 with a defect, 30 clean)
Defects caught automatically: x/50 (y%)
False bounces on clean files: x/30
Needs-review (abstentions): x/80 (y%)
Wrong reason (failed, but not with the expected code): x
Per kind: sample a/b caught · schedule … · document …
```
followed by a table of every case whose result differs from `expected`.
Definitions (exact): a defect is **caught** when overall = `fail` **and** at least one expected code is present; a **false bounce** is overall = `fail` on a clean case; an **abstention** is overall = `review`.

- [ ] **Step 1: Failing test:** the harness on 3 tiny inline cases (one clean pass, one caught defect, one abstention) reports 1/1 caught, 0 false bounces, 1 abstention.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Run on `eval/cases`, commit the output as `EVAL-RESULTS.md`, commit `feat: evaluation harness`. Targets: 0 false bounces, ≥ 90% caught. **Do not tune rules to individual cases.** If a target is missed, report the misses to the lead with a one-line cause each, and stop.

### Task 7: Import tab (paste a request list)

**Files:**
- Modify: `vouch/manifest.yml` (add `jira:projectPage` key `vouch-project`, title "Vouch")
- Create: `vouch/src/frontend/projectPage.tsx`, `vouch/src/domain/importParse.ts`, `vouch/src/resolvers/importer.ts`
- Test: `vouch/test/domain/importParse.test.ts`, `vouch/test/resolvers/importer.test.ts`

**Interfaces:**
- Produces: `parseRequestList(text: string, order: DateOrder): { requests: ImportRow[]; lines: ImportLine[]; errors: { row: number; message: string }[] }`; resolvers `previewImport({ text })`, `runImport({ text })` → `{ created: string[]; skipped: string[]; errors: … }`.
- Columns (case-insensitive; synonyms in brackets): `ref` [reference, pbc], `area` [audit area], `kind` [type] (sample|schedule|document), `title` [description, request], `due` [due date], `owner`, `as_at` [as at], `tb_amount` [trial balance], `account` [account ref], `period_start`, `period_end`, `monthly` (yes/no). Sample lines go in the same paste as extra rows with `kind` = `line`, `ref` = the parent ref, plus columns `line` [line id], `doc_number`, `date`, `amount`, `counterparty`.
- The access check before any write: the caller has CREATE_ISSUES **and** TRANSITION_ISSUES in the project (asUser mypermissions), otherwise `{ error: 'not allowed' }`.

- [ ] **Step 1: Failing tests:** TSV pasted from Excel with quoted multi-line cells → parsed; "Due Date" header matches `due`; "(1,234.50)" → -123450; an unknown kind → row error "Row 7: kind must be sample, schedule, document or line"; a line row whose parent ref doesn't exist → error; `runImport` twice → second run returns all refs as skipped; a caller without permission → `not allowed`, nothing created.
- [ ] **Step 2–4:** FAIL → implement → PASS. Project page: tabs **Import** (text area, Preview button showing a table of requests and line counts plus errors, Create button disabled until the preview has 0 errors, a result list of created keys) and placeholder tabs **Dashboard** and **Register** ("Coming soon" is fine for now). Paste help text: "Copy your request list from Excel (including the header row) and paste it here."
- [ ] **Step 5:** Commit `feat: import a request list by paste`.

### Task 8: Auditor panel v2 (Override, past runs, kind-aware evidence)

**Files:**
- Modify: `vouch/src/resolvers/auditor.ts`, `vouch/src/frontend/auditorPanel.tsx`, `vouch/src/frontend/auditorViewModel.ts`
- Test: `vouch/test/resolvers/auditor.test.ts` (extend)

**Interfaces:**
- Produces: resolver `overrideAndAccept({ reason })`; `getAuditorView` gains `runs: { seq, trigger, at, overall }[]` (latest 10) and kind-specific evidence (schedule: schedule total, report total, TB, as-at found; document: entity, account, period found, pages).

- [ ] **Step 1: Failing tests:** `overrideAndAccept` with a reason under 10 characters → error "Write a reason of at least 10 characters"; with overall `pass` → error "Nothing to override. Use Accept"; with overall `fail` and a valid reason → snapshot saved, override recorded with the failed checks, status `accepted`; a caller without `canAudit` → `not allowed`.
- [ ] **Step 2–4:** FAIL → implement → PASS. The panel shows **Override and accept** (with a required reason field) only when the latest run failed; the snapshot banner shows "Accepted with override: {reason}" when there is one.
- [ ] **Step 5:** Commit `feat: override with reason and past check runs`.

### Task 9: Deploy and site check **[LEAD]**

- [ ] **Step 1:** Full tests, tsc, lint; list scope changes and stop if there are any; `forge deploy -e production`; install check; reply "ready for plan 2 site check".
- [ ] **Step 2 [LEAD]:** Load demo (PBC-010 and PBC-020 appear). The lead uploads its own schedule, report and statement files (not the generator's) to PBC-010 and PBC-020: missing report → bounce; corrected → pass; short statement period → bounce; corrected → pass; one override on a failed request.
- [ ] **Step 3 [LEAD]:** Import a pasted 5-request list on the project page; check that the requests and sample lines appear.
- [ ] **Step 4:** Fix findings, then finish the branch (superpowers:finishing-a-development-branch) and reply "plan 2 done" with `EVAL-RESULTS.md` pasted.

---

## Next (Plan 3, Dec 15–17, outline)

Rovo actions (getEngagementStatus, listBlockers, explainRequest, draftFollowUp, readFileText, proposeFields) + Confirm-fields in the auditor panel; `rovo:mcp` over the two status-only actions (replacing the spike's tool); Dashboard and Register tabs with CSV export and a printable pack; the full demo engagement (30–40 requests, 6 areas, mixed states) plus the judges' zip; an overdue flag from the due date (no emails, since site mail is off); permission negative tests; sealed held-out evaluation run by the lead.
