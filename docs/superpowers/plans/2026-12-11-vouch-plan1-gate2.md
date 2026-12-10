# Vouch Plan 1: Sample-request checks to Gate 2 (Dec 11–13)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Steps marked **[LEAD]** are done by the lead (Claude, in the browser) or by Rafi; the agent stops and waits for "go" after them. Never handle Rafi's password or API token; never run `forge login`.

**Goal:** A portal customer submits invoices for a Sample request; Vouch matches each document to a sample line, bounces proven failures with exact reasons, sends uncertain cases to the auditor, and the auditor accepts the corrected evidence. Gate 2 passes on an invoice layout Vouch was never built against.

**Architecture:** Builds on the spike app in `vouch/`. Pure, tested modules (`src/domain/`) do parsing, extraction and checks; the queue worker (`src/worker/`) loads files, caches parses by SHA-256, runs the checks and saves an immutable check run in key-value storage. The portal panel (client) and a new Jira issue panel (auditor) read the latest run through resolvers; Submit, Withdraw, Accept and Send back are resolver calls. Vouch's own status lives in key-value storage; the Jira status follows it on a best-effort basis.

**Tech Stack:** Forge (nodejs24.x), TypeScript, `@forge/api`, `@forge/kvs`, `@forge/events`, `@forge/react` (UI Kit), `@forge/bridge`, unpdf (`unpdf/pdfjs`), pdf-lib (dev only, fixture generator), vitest.

**Spec:** `docs/superpowers/specs/2026-12-09-vouch-design.md` (design doc rev 58) plus `SPIKE-RESULTS.md`. Read "The 3 checks" and "Users, objects and the flow" before Task 4. Where they conflict, the **Spec deltas** below win.

## Spec deltas (decided after the spike; they override the design doc)

1. **Demo loader: the judge is the requester.** No test-customer email, no organisation. Requests are raised with `raiseOnBehalfOf` = the current user. Real client customers still work when an admin adds them in JSM; the loader doesn't create them.
2. **Vouch status lives in KVS** (`requested`, `submitted`, `needs_changes`, `ready_review`, `ready_manual`, `accepted`). The Jira status follows it best-effort: settings map each Vouch status to a target Jira status name, and `setStatus` uses whichever available transition leads there. No such transition means no change, which is logged, never an error. No custom Jira workflow in Plan 1.
3. **Vouch request data lives in KVS** (reference, area, kind, sample lines), keyed by issue key. Jira only needs summary, description and the request type's required fields (a due date for "Questions for finance").
4. **Site testing happens on production only.** Deploy with `-e production`; logs come from `forge logs -e production`. Development installs are contributor-only.
5. **Comments use the servicedesk route only** (`POST /rest/servicedeskapi/request/{key}/comment`, `public: true`). Delete the property route.
6. **Sequence = `Date.now()` at enqueue.** Delete the KVS counter `nextSequence`. A job whose seq is lower than the saved latest run's seq is discarded.
7. **Held-out layouts are not generated in this repo.** The lead supplies the Gate 2 files at Task 10. Don't create "held-out" fixtures.

## Global Constraints

- Budget $0: no `llm` module, no external HTTP calls (no `permissions.external`).
- JSM only. UI Kit only (no Custom UI).
- Key-value values stay under 240 KiB each. Page text stays one page per key (`file:{attachmentId}:page:{n}`, already in place).
- Forge limits: worker 900 s / 1,024 MB; UI resolver calls 25 s; Rovo actions 55 s.
- Portal modules keep `unlicensedAccess: [customer, unlicensed]`.
- Portal resolvers read the issue key **only** from `req.context.extension.request.key`, never from the payload. Auditor resolvers read it from `req.context.extension.issue.key` and verify the caller with `asUser()` (Task 9).
- Every UI reads stored data through a `normalize*` function and never assumes a field exists (lesson from `portalPanel.tsx:31`).
- Amounts are integers in minor units (`12,500.00` → `1250000`). Dates are ISO strings `YYYY-MM-DD`.
- Client-facing copy: plain language, no audit jargon, every failure names its fix. Status labels: Requested, Submitted, Needs changes, Ready for review, Ready for review (manual check), Accepted.
- Scope changes: list them and stop for the lead's approval before deploying. Check scopes against the Atlassian OpenAPI specs, because the Forge permission linter skips them with `rovo:*` modules.
- After every deploy that touches the site: `forge install list` must show production "Up to date"; if not, `forge install --upgrade -e production` for one-atlas-zlxa Jira.

## Review Focus

1. **The same file uploaded twice** (same SHA-256, new attachment ID): it must be a duplicate warning, never "two documents claim S-03". Test in Task 4.
2. **Totals versus subtotals and VAT:** an invoice with "Subtotal", "VAT 15%" and "Total" must yield the Total. A credit note shown as "(1,250.00)" parses as negative. Test in Task 2/3.
3. **Ambiguous slash dates** (`03/04/2026`): parse with `settings.dateOrder` ('DMY' default). A date mismatch can only fail when both dates parsed unambiguously; otherwise it's needs-review. Test in Task 2 and Task 4.
4. **Submit while uploads are still parsing:** the submit job parses every unparsed active attachment itself and never relies on earlier upload jobs having finished. Test in Task 6.
5. **Withdraw, then re-upload the same bytes:** the old attachment stays withdrawn, the new one is active, and the result is clean, with no duplicate warning against a withdrawn file. Test in Task 4 and Task 6.

---

### Task 1: Domain types and storage layout

**Files:**
- Create: `vouch/src/domain/types.ts`
- Create: `vouch/src/store/keys.ts`, `vouch/src/store/repo.ts`
- Modify: `vouch/src/lib/store.ts` (fold the spike helpers into `repo.ts`; delete `nextSequence`)
- Test: `vouch/test/store/repo.test.ts`

**Interfaces:**
- Produces (in `types.ts`, used by every later task):

```ts
export type RequestKind = 'sample' | 'schedule' | 'document';
export type VouchStatus = 'requested' | 'submitted' | 'needs_changes' | 'ready_review' | 'ready_manual' | 'accepted';
export type Verdict = 'pass' | 'fail' | 'review';
export type DateOrder = 'DMY' | 'MDY';

export interface Settings {
  projectKey: string; serviceDeskId: string; requestTypeId: string;
  entityName: string; periodStart: string; periodEnd: string;
  currency: string; amountToleranceMinor: number; dateOrder: DateOrder;
  statusMap: Partial<Record<VouchStatus, string>>; // Vouch status -> target Jira status name
}
export interface SampleLine { id: string; docNumber: string; date: string; amountMinor: number; counterparty?: string }
export interface RequestMeta {
  issueKey: string; ref: string; area: string; kind: RequestKind; title: string;
  sampleLines: SampleLine[]; status: VouchStatus; snapshot?: Snapshot;
  lastPostedFingerprint?: string;
}
export interface ExtractedDoc {
  pages: number[]; docNumber: string | null; date: string | null; dateAmbiguous: boolean;
  amountMinor: number | null; counterparty: string | null; unreadable: boolean;
}
export type FileState = 'active' | 'withdrawn' | 'deleted';
export interface FileRecord {
  attachmentId: string; issueKey: string; displayName: string; sha256: string;
  mime: string; size: number; state: FileState; uploadedAt: string;
  parse?: { pageCount: number; scannedPages: number[]; docs: ExtractedDoc[]; error?: string; parsedAt: string };
}
export interface Evidence { attachmentId: string; displayName: string; pages?: number[] }
export interface Reason { code: string; message: string; lineId?: string; evidence?: Evidence[]; audience: 'client' | 'auditor' | 'both' }
export interface CheckResult { check: 'linked' | 'complete'; verdict: Verdict; reasons: Reason[] }
export interface LineMatch { lineId: string; status: 'matched' | 'mismatch' | 'missing' | 'unknown'; evidence?: Evidence; docNumber?: string | null; amountMinor?: number | null; date?: string | null }
export type Trigger = 'upload' | 'submit' | 'withdraw' | 'recheck';
export interface CheckRun {
  id: string; issueKey: string; seq: number; trigger: Trigger; at: string; ruleVersion: string;
  files: { attachmentId: string; sha256: string; state: FileState }[];
  lines: LineMatch[]; results: CheckResult[]; warnings: Reason[]; overall: Verdict;
}
export interface Snapshot { runId: string; seq: number; acceptedBy: string; acceptedAt: string; fileHashes: Record<string, string> }
```

- Produces (in `repo.ts`): `getSettings(): Promise<Settings | null>`, `saveSettings(s: Settings)`, `getRequest(key): Promise<RequestMeta | null>`, `saveRequest(m)`, `listFiles(key): Promise<FileRecord[]>`, `saveFile(f)` (also maintains the index `files:{issueKey}`), `savePages(attachmentId, pages: string[])` (kept from the spike), `getLatestRun(key): Promise<CheckRun | null>`, `saveRun(run): Promise<'saved' | 'stale'>` (returns `'stale'` and writes nothing if `run.seq` < the saved latest seq).
- Key layout (in `keys.ts`): `settings`, `req:{issueKey}`, `file:{attachmentId}`, `file:{attachmentId}:page:{n}`, `files:{issueKey}`, `run:{issueKey}:{seq}`, `run:{issueKey}:latest`. Spike keys (`result:*`, `job:*`, `seq:*`) are abandoned and need no migration.

- [ ] **Step 1: Failing tests** in `repo.test.ts` with an in-memory KVS fake:
  - `saveFile` twice for the same issue → `listFiles` returns both, once each.
  - `saveRun` with seq 200 then seq 100 → second returns `'stale'`, `getLatestRun` returns seq 200.
  - `getRequest('VCH-404')` → `null`.
- [ ] **Step 2:** Run `npx vitest run test/store` → FAIL.
- [ ] **Step 3:** Implement `types.ts`, `keys.ts`, `repo.ts`; delete `nextSequence` and its tests.
- [ ] **Step 4:** Tests pass, `npx tsc --noEmit` clean.
- [ ] **Step 5:** Commit `feat: domain types and storage layout`.

### Task 2: Parsing primitives (money, dates, document numbers)

**Files:**
- Create: `vouch/src/domain/parse.ts`
- Test: `vouch/test/domain/parse.test.ts`

**Interfaces:**
- Produces: `parseAmount(s: string): number | null` (minor units), `parseDate(s: string, order: DateOrder): { iso: string; ambiguous: boolean } | null`, `normalizeDocNumber(s: string): string`, `stripJiraDuplicateSuffix(name: string): string`.

- [ ] **Step 1: Failing tests** (exact values):
  - `parseAmount('12,500.00')` → `1250000`; `'BDT 12,500.00'` → `1250000`; `'12500'` → `1250000`; `'(1,250.00)'` → `-125000`; `'45,200.5'` → `4520050`; `'abc'` → `null`.
  - `parseDate('2026-11-05','DMY')` → `{ iso: '2026-11-05', ambiguous: false }`; `'05/11/2026','DMY'` → `{ '2026-11-05', ambiguous: true }`; `'25/11/2026','DMY'` → `{ '2026-11-25', ambiguous: false }`; `'5 Nov 2026'` → `'2026-11-05'`, not ambiguous; `'Nov 5, 2026'` → same; `'31/02/2026'` → `null`.
  - `normalizeDocNumber(' inv-1001 ')` → `'INV1001'`; `'INV 1001'` → `'INV1001'`; `'No. 1001'` → `'1001'`.
  - `stripJiraDuplicateSuffix('invoice-text (2bfc3820-4cd7-4935-ab7f-e9b3fbe03050).pdf')` → `'invoice-text.pdf'`; `'Q4 (final).pdf'` → unchanged.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS. **Step 5:** Commit `feat: amount, date and document-number parsing`.

### Task 3: Fixture generator and invoice extraction

**Files:**
- Modify: `vouch/scripts/make-fixtures.ts` → generates `vouch/test/fixtures/gen/` + `vouch/test/fixtures/gen/labels.json`
- Create: `vouch/src/demo/demoData.ts` (generated: engagement, requests and sample lines used by the demo loader and the tests)
- Create: `vouch/src/domain/extract.ts`
- Test: `vouch/test/domain/extract.test.ts`

**Interfaces:**
- Consumes: `parseAmount`, `parseDate`, `normalizeDocNumber` (Task 2).
- Produces: `extractDocs(pages: string[], scannedPages: number[], order: DateOrder): ExtractedDoc[]`.
- Generator output: 3 layouts (A "INVOICE No.", B "Invoice #" in a table, C "Tax Invoice / Bill No."), each with Subtotal, VAT and Total lines; at least 12 single invoices across the 3 layouts; 1 merged PDF with 5 invoices in which one invoice runs to 2 pages ("Page 2 of 2", no header on page 2); 1 scanned page (reuse `scan-watermark.pdf`); flawed variants: wrong amount (S-11 style), duplicate bytes, an unrelated document (no invoice number, e.g. a delivery note). `labels.json` lists, per file: expected docs (pages, docNumber, date, amountMinor) or `unreadable: true`. `demoData.ts` holds one engagement "FY2026 audit — Acme Trading Ltd" with 3 Sample requests: PBC-001 Sales invoices S-01..S-10, PBC-002 Sales invoices S-11..S-15, PBC-003 Purchase invoices P-01..P-05, with sample lines that match the generated "good" files.

- [ ] **Step 1:** Generator: `npx tsx scripts/make-fixtures.ts` writes the files deterministically (fixed content, no random); re-running produces byte-identical files (assert via test: hash of `labels.json` is stable).
- [ ] **Step 2: Failing tests** in `extract.test.ts`: for every file in `labels.json`, run unpdf → `extractDocs` and assert docs equal the labels (pages, docNumber, date, amountMinor). Plus:
  - the merged PDF (page order: invoice 1 on p1, 2 on p2, 3 on p3–4, 4 on p5, 5 on p6) yields 5 docs, and invoice 3 has `pages: [3, 4]`;
  - an invoice with Subtotal 10,000.00 / VAT 1,500.00 / Total 11,500.00 → `amountMinor: 1150000`;
  - the scan → one doc with `unreadable: true`;
  - the delivery note → `docNumber: null`, `unreadable: false` (readable but no invoice fields).
- [ ] **Step 3:** FAIL. **Step 4:** Implement `extractDocs`: group pages (new doc when a different document number appears; a page with no number joins the previous one when it reads "Page n of m" with n > 1 or has no header; otherwise it starts an unreadable doc); per doc pick the number after invoice/bill labels, the date after a date label (else the first date), and the amount after Total / Grand total / Amount due (never Subtotal or VAT). Patterns are your call.
- [ ] **Step 5:** PASS. Commit `feat: fixture generator and invoice extraction`.

### Task 4: Linked and Complete checks for Sample requests

**Files:**
- Create: `vouch/src/domain/checks.ts`, `vouch/src/domain/messages.ts`
- Test: `vouch/test/domain/checks.test.ts`

**Interfaces:**
- Consumes: `RequestMeta`, `FileRecord`, `Settings` types.
- Produces: `runSampleChecks(meta: RequestMeta, files: FileRecord[], settings: Settings): Pick<CheckRun, 'lines' | 'results' | 'warnings' | 'overall'>`, and `RULE_VERSION = 'sample-1'`.

Rules (from the spec, exact):
- Only `state: 'active'` files count. A file whose sha256 equals an earlier active file's → warning `DUPLICATE_FILE` ("{name} is the same file as {other}. You can withdraw one of them."), and its docs are ignored.
- Match a doc to a line by normalized docNumber; if the doc has no number, by amount (within tolerance) **and** date together. One doc covers one line.
- **Linked fails:** two different docs (different sha256 or different pages) matched to the same line → `TWO_DOCS_ONE_LINE`. A doc matched by number whose amount differs by more than the tolerance, or whose date differs when both dates are unambiguous → `AMOUNT_MISMATCH` / `DATE_MISMATCH`, audience `both`, message: "{docNumber} shows {docAmount}, but the ledger records {lineAmount} for {lineId}. Upload the correct invoice or explain the difference in a reply."
- A date difference where either date is ambiguous → Linked `review`, code `DATE_UNCERTAIN`.
- A readable doc matching no line → warning `UNMATCHED_DOC` ("{name} (page {p}) doesn't match any requested item. Withdraw it if it was uploaded by mistake."). It never fails.
- **Uncertainty rule:** if any active file has `parse.error`, scanned pages or an `unreadable` doc, then lines without a match are `status: 'unknown'`; Complete is `review`, code `NOT_FOUND_YET`: "Not found yet: {n} file(s) couldn't be read." Scanned pages also add the client reason `SCANNED_PDF`: "{name} is a scan. Upload the original export or a text-searchable PDF."
- **Complete fails** (no unreadable files): missing lines → `MISSING_LINES`: "{received} of {total} received. Missing: {ids}."
- `overall` = `fail` if any fail, else `review` if any review, else `pass`.

- [ ] **Step 1: Failing tests** (build FileRecords from `labels.json` docs, without unpdf):
  - all 10 lines matched → overall `pass`;
  - 3 missing → Complete fail, message "7 of 10 received. Missing: S-03, S-06, S-09.";
  - 3 missing plus one scan → Complete `review` (`NOT_FOUND_YET`), plus a `SCANNED_PDF` reason; overall `review`, not `fail`;
  - S-11: document amountMinor 4520000 (45,200.00) vs ledger 5420000 (54,200.00) → Linked fail, with the message above showing "45,200.00" and "54,200.00";
  - same bytes uploaded twice → `DUPLICATE_FILE` warning, overall `pass`;
  - withdrawn duplicate + active original → no warning, `pass`;
  - two different invoices with the same number → `TWO_DOCS_ONE_LINE` fail;
  - delivery note → `UNMATCHED_DOC` warning only;
  - ambiguous date difference → `review`, never `fail`.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS. **Step 5:** Commit `feat: linked and complete checks for sample requests`.

### Task 5: Settings and "Load demo engagement"

**Files:**
- Modify: `vouch/src/frontend/adminPage.tsx`, `vouch/src/resolvers/index.ts`, `vouch/src/lib/demo.ts`
- Test: `vouch/test/demo.test.ts`

**Interfaces:**
- Consumes: `demoData.ts` (Task 3), `saveSettings`, `saveRequest` (Task 1), `createDemoRequestWithDeps` (spike).
- Produces: resolver `loadDemoEngagement(): Promise<{ created: string[]; skipped: string[] }>` (asUser; idempotent: a ref that already has a request is skipped), resolver `getSetup()` / `saveSetup(input)`.

- [ ] **Step 1: Failing tests:** `loadDemoEngagement` with a fake API creates 3 requests whose `RequestMeta` has the demo refs and sample lines and status `requested`; a second call returns `created: []`, `skipped: ['PBC-001','PBC-002','PBC-003']`; settings are saved with `dateOrder: 'DMY'`, `amountToleranceMinor: 100`, `currency: 'BDT'` and `statusMap: { submitted: 'Pending', ready_review: 'Pending', ready_manual: 'Pending', needs_changes: 'In Progress', accepted: 'Done' }` (status names on the Finance template; Task 6 handles any that are unreachable).
- [ ] **Step 2–4:** FAIL → implement → PASS. The admin page shows: project key (default VCH), request type (looked up by name, default "Questions for finance"), entity name, period, a **Load demo engagement** button that is disabled with "Loading…" while running, and a result line listing created keys. The spike button "Create demo request" is removed.
- [ ] **Step 5:** Commit `feat: settings and demo engagement loader`.

### Task 6: Worker v2 (parse cache, check runs, submit behaviour)

**Files:**
- Create: `vouch/src/worker/pipeline.ts`; modify `vouch/src/spike/checkWorker.ts` → move it to `vouch/src/worker/handler.ts`; modify `vouch/src/spike/onUpload.ts` → `vouch/src/worker/onEvent.ts`; update `manifest.yml` handlers
- Modify: `vouch/src/lib/jsm.ts` (delete the property comment route; `setStatus(issueKey, targetStatusName)` returns `'done' | 'no-match'` and never throws on no match)
- Test: `vouch/test/worker/pipeline.test.ts`

**Interfaces:**
- Consumes: everything above.
- Produces: `processJob(job: { issueKey: string; seq: number; trigger: Trigger }, deps): Promise<'saved' | 'stale' | 'ignored'>`; queue job payload `{ issueKey, seq, trigger }`; `enqueue(issueKey, trigger)` helper used by triggers and resolvers (seq = `Date.now()`).

Behaviour:
- Ignore issues without a `RequestMeta` (not a Vouch request) → `'ignored'`.
- Sync attachments: for each Jira attachment, create a FileRecord if new (`displayName` = suffix-stripped name, state `active`); mark records whose attachment is gone as `deleted`.
- For every active file without `parse` (or whose sha256 changed): download (`?redirect=false`), hash, parse (PDF: unpdf + `extractDocs`; other types: `parse.error = 'unsupported type'` for now), save pages and record. Over 10 MB → `parse.error = 'too large'`.
- `runSampleChecks` → build CheckRun (`id` = `${issueKey}:${seq}`) → `saveRun`. `'stale'` → stop, without posting or changing anything.
- trigger `upload` / `withdraw` / `recheck`: no comment and no status change, **except** that when status is `accepted` and the active file hashes differ from the snapshot, review reopens: status `ready_review` if the new run passes, otherwise `ready_manual` (the auditor decides), with one public comment: "New files arrived after acceptance. The auditor will review again."
- trigger `submit`: status `needs_changes` (fail) / `ready_manual` (review) / `ready_review` (pass) plus the best-effort Jira transition via `statusMap`; post **one** public comment unless `fingerprint(run)` equals `meta.lastPostedFingerprint`. Fail comment: "We checked your files and found {n} thing(s) to fix:" + a numbered list of client/both reasons, each with its fix. Review: "Submitted. Some items need a manual check by the auditor." Pass: "Submitted. All checks passed. The auditor will review your files."
- `fingerprint(run)` = sha256 of the sorted active hashes + sorted reason codes + overall.

- [ ] **Step 1: Failing tests** with fake Jira/KVS:
  - an upload job on a request with 2 new PDFs → 2 FileRecords parsed, 1 run saved, 0 comments, status unchanged;
  - the same job again → 0 downloads (cache hit by attachment and sha256), run saved;
  - a submit job with an unparsed attachment → it parses first, then posts 1 comment (Review Focus 4);
  - a submit twice with the same files → 1 comment total;
  - a stale job (seq lower than latest) → `'stale'`, 0 comments;
  - status `accepted` + new upload → status `ready_review`, 1 reopen comment;
  - a statusMap target unreachable from the current Jira status → status saved in KVS, `'no-match'` logged, no throw;
  - a non-Vouch issue → `'ignored'`.
- [ ] **Step 2–4:** FAIL → implement → PASS. Remove the spike's `[route: …]` comments and `result:` keys.
- [ ] **Step 5:** Commit `feat: worker v2 with parse cache and check runs`.

### Task 7: Portal panel v2 (checklist, Withdraw, Submit)

**Files:**
- Modify: `vouch/src/frontend/portalPanel.tsx`, `vouch/src/resolvers/index.ts`
- Create: `vouch/src/frontend/viewModel.ts` (pure)
- Test: `vouch/test/frontend/viewModel.test.ts`, `vouch/test/resolvers/portal.test.ts`

**Interfaces:**
- Consumes: `getRequest`, `listFiles`, `getLatestRun`, `enqueue`.
- Produces: resolvers `getPortalView()`, `submitForReview()`, `withdrawFile({ attachmentId })`; `toPortalView(meta, files, run): PortalView` (pure, normalizing missing data).

- [ ] **Step 1: Failing tests:**
  - `toPortalView` with no run → "Checking your files…" if files exist, else "No files yet. Reply to this request with your files.";
  - a run with 7/10 matched → checklist rows: S-01 … S-10, each `Received` / `Missing` / `Not found yet` / `Check amount`, with warnings listed beneath;
  - `withdrawFile` with an attachmentId not in `files:{contextKey}` → error "File not found on this request"; it never touches another request's file;
  - `submitForReview` ignores any `issueKey` in the payload and uses the context key;
  - `submitForReview` sets status `submitted` and enqueues `submit`.
- [ ] **Step 2–4:** FAIL → implement → PASS. The panel shows: a status lozenge, "Last checked {time}", checklist rows, a file list (name, pages, Withdraw), warnings, and a **Submit for review** button that is disabled while a submit is pending (status `submitted`) and shows "Checking…". Polling: re-fetch every 5 s for up to 60 s after Submit or Withdraw.
- [ ] **Step 5:** Commit `feat: portal checklist with submit and withdraw`.

### Task 8: Deploy and smoke test **[LEAD verifies]**

- [ ] **Step 1:** Tests, tsc, lint; list any scope changes and stop for approval if there are any; `forge deploy -e production`; install check.
- [ ] **Step 2:** Reply "ready for smoke test".
- [ ] **Step 3 [LEAD]:** Load the demo engagement. On PBC-001, upload 7 of the 10 good invoices plus one scan, then submit. Expected: status "Ready for review (manual check)", **not** Needs changes, because the uncertainty rule applies; comment "Submitted. Some items need a manual check by the auditor."; scan reason shown. Then withdraw the scan and submit again. Expected: Needs changes, with a comment containing "7 of 10 received. Missing: …". The lead reports findings; fix them before Task 9.

### Task 9: Auditor issue panel (evidence grid, Accept, Send back)

**Files:**
- Modify: `vouch/manifest.yml` (add `jira:issuePanel` key `vouch-auditor-panel`, title "Vouch evidence")
- Create: `vouch/src/frontend/auditorPanel.tsx`, `vouch/src/resolvers/auditor.ts`
- Test: `vouch/test/resolvers/auditor.test.ts`

**Interfaces:**
- Consumes: repo, `enqueue`, `setStatus`, `postCustomerComment` (servicedesk route, **asUser** so it shows as the auditor).
- Produces: resolvers `getAuditorView()`, `acceptEvidence()`, `sendBack({ note })`, `recheck()`; `canAudit(issueKey): Promise<boolean>` = asUser `GET /rest/api/3/mypermissions?issueKey={key}&permissions=TRANSITION_ISSUES` returns havePermission true.

- [ ] **Step 1: Failing tests:**
  - every auditor resolver returns `{ error: 'not allowed' }` when `canAudit` is false and reads no stored data;
  - `acceptEvidence` with latest run `overall: 'fail'` → error "Resolve failed checks first (override comes later)", nothing saved;
  - `acceptEvidence` with `pass` or `review` → `snapshot` saved with the run id and active file hashes; status `accepted`; best-effort transition;
  - `sendBack({ note: '' })` → error "Add a note for the client"; with a note → 1 public comment (asUser) "{note}", status `needs_changes`.
- [ ] **Step 2–4:** FAIL → implement → PASS. Panel: status lozenge; an evidence grid (line, matched file and pages, amount on the document vs the ledger, row status); check results with reasons and audience; warnings; buttons Accept, Send back (with a note field), Re-check. Non-Vouch issues show "Not a Vouch request."
- [ ] **Step 5:** Check the scope for `GET /rest/api/3/mypermissions` in the OpenAPI spec. If it needs a scope we don't declare, stop and report it.
- [ ] **Step 6:** Deploy (after approval if scopes changed), install check, commit `feat: auditor evidence panel with accept and send back`, reply "ready for gate 2".

### Task 10: Gate 2 **[LEAD + Rafi, end of Dec 13]**

- [ ] **Step 1 [LEAD]:** The lead supplies a zip of invoices in a layout this repo has never seen, plus a matching request list (sample lines), and loads it as a new request.
- [ ] **Step 2 [LEAD]:** As the requester, upload the set with one real amount mismatch and one file the parsers can't read; submit. Pass criteria: the mismatch bounces with the fix-or-explain message, the unreadable file lands in needs-review (not "missing"), and no clean invoice bounces.
- [ ] **Step 3 [LEAD]:** Withdraw the wrong invoice, upload the corrected one, submit; the auditor accepts in the issue panel; the snapshot is saved.
- [ ] **Step 4:** Record the result in `GATE2-RESULTS.md` (pass or fail per criterion, with the extraction hit rate on the unseen layout). **If Gate 2 fails, stop.** The lead applies the cut list that day.

---

## After Gate 2 (outline only; the full plans come after Gate 2 results)

- **Plan 2 (Dec 14–16):** request import (CSV/XLSX), Source-backed and Document checks with SheetJS, offline evaluation harness (80 cases, held-out reported separately), Override and Confirm-fields in the auditor panel, Rovo actions (`getEngagementStatus`, `listBlockers`, `explainRequest`, `draftFollowUp`, `readFileText`, `proposeFields`).
- **Plan 3 (Dec 17–19):** dashboard, evidence register with CSV and printable export, `rovo:mcp` over the status-only actions, permission negative tests, a project-creation path for judges (or "create a JSM project from the Finance template" instructions), "Sharing with anyone" + privacy page, second-site install test.
- **Plan 4 (Dec 20–21):** demo zip for judges, video, Devpost text, testing instructions (including Admin → Connected apps → Vouch → Enable tools for MCP), submit.
