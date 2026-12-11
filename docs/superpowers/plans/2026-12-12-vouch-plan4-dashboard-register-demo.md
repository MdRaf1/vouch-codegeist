# Vouch Plan 4: Dashboard, evidence register, full demo engagement, judges' kit (Dec 12–14)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Steps marked **[LEAD]** are done by the lead in the browser; steps marked **[RAFI]** need Rafi. Stop and wait for "go" at each. Never handle Rafi's password or API token; never run `forge login` or `gh auth login`; never sudo.

**Goal:** An engagement manager opens the Vouch project page and sees the engagement at a glance (Dashboard). An auditor can download the evidence register as CSV or a printable page (Register). A judge loads a realistic 36-request demo engagement in one click and can test with a zip of good and bad files.

**Architecture:** The Dashboard and Register tabs on the existing project page read from Plan 3's `listRequestSummaries` / `engagementStatus` / `blockers` plus the stored runs and snapshots. Exports are built in the frontend and downloaded with UI Kit's `FileCard` (`onDownload` returning a `Blob`). The demo loader becomes a background job that creates requests, attaches bundled fixture files and runs the real pipeline, so every seeded state comes from real checks.

**Tech Stack:** as Plan 3, plus UI Kit charts (`DonutChart`, `HorizontalStackBarChart`) and `FileCard` (Preview) from `@forge/react` (needs ≥ 11.2.0).

**Spec:** `docs/superpowers/specs/2026-12-09-vouch-design.md` ("Screens", "Demo data, evaluation and the judge's path", "Schedule and submission checklist"), Plans 1–3 spec deltas, and the deltas below.

## Spec deltas (new in Plan 4)

1. **One new scope: `read:jira-user`** (read-only). It is approved here. The register shows people's names, not account IDs. Resolve names server-side with asApp `GET /rest/api/3/user?accountId=`. Cache them in KVS for 24 h. Fall back to "Unknown user" on a 404.
2. **The judge is the requester** (already true since the spike). The loader does not create portal customers or organisations. The testing instructions tell judges to use the portal as themselves.
3. **Printable pack = a downloadable HTML page** with print styles. No PDF generation.
4. **Every name in demo data is fictional**: companies, banks, people. No real bank names, and that includes the "EBL" used in lead test files.
5. **Demo due dates are relative to load day**, so the demo still looks right during judging (Jan 5 – Feb 3, 2027). Overdue items are due 3–10 days before load day; open items are due 3–14 days after.

## Global Constraints

Everything in Plans 1–3 Global Constraints still applies. Additions:
- Every new resolver checks BROWSE_PROJECTS on the context project before it reads anything. The register and exports also need `canAudit` on the project, meaning TRANSITION_ISSUES at project level. The Dashboard does not.
- **Loader actions are logged as the user who pressed the button.** Accepting a seeded request records `by` = that user and `note: 'Demo data'`. The register shows "(demo data)" next to it.
- Copy below is exact (placeholders in braces).

## Review Focus

1. **An empty project** (no Vouch requests): the Dashboard and Register show the empty-state copy. No chart renders with zero data, and nothing throws.
2. **A huge register:** 40 requests × 5 files. The CSV is generated in one click, without one resolver call per request. Add a single resolver that returns everything in one payload (under 5 MB). Test the payload size with that fixture.
3. **CSV injection and quoting:** a title or file name containing commas, quotes or newlines, or starting with `=`, `+`, `-` or `@`. Quote each cell, and prefix a `'` to formula-like cells. Test in Task 2.
4. **The loader is pressed twice, or the page is closed mid-run:** the second press reports the running job's progress and creates no duplicates (refs are the idempotency key). A crashed job can be resumed by pressing again. Test in Task 3.
5. **A demo request whose seeded state didn't come out as planned** (for example a check rule changed): the loader reports "{ref}: expected {state}, got {state}" in its summary and continues. It never forces a state.

---

### Task 0: Small fixes from the Plan 3 site check

**Files:** `vouch/src/lib/jsm.ts`, `vouch/manifest.yml`, tests.

- `setStatus`: if the current status name already equals the target (case-insensitive), return `'already'` and make no transition. Seen live: Accept on an already-Done issue went Done → In Progress → Done, which sent the customer two notices.
- Agent prompt, add word for word (and to the manifest test): `A bounce means Vouch sent the request back to the client to fix. "Ready for review" means it is waiting for the auditor.`
- [ ] Failing tests (already at target → no transition call) → implement → pass → commit `fix: no-op status change and bounce wording`.

### Task 1: Dashboard tab

**Files:**
- Modify: `vouch/src/frontend/projectPage.tsx`; `vouch/src/resolvers/index.ts`
- Create: `vouch/src/frontend/dashboard.tsx`, `vouch/src/frontend/dashboardViewModel.ts`, `vouch/src/resolvers/dashboard.ts`
- Test: `vouch/test/frontend/dashboardViewModel.test.ts`, `vouch/test/resolvers/dashboard.test.ts`

**Interfaces:**
- Resolver `getDashboard()` → `{ engagementName: string; status: EngagementStatus; blockers: Blockers; generatedAt: string }` or `{ error: 'not found or no access' }`.
- `dashboardViewModel(data, today)` → plain props for the view (pure, tested).

Layout and copy, top to bottom:
1. Line: "{engagementName} · {total} requests · {accepted} accepted · {overdue} overdue". Then "Updated {formatDisplayDateTime}" and a **Refresh** button.
2. Four tiles (Box + Heading + Text):
   - **Accepted**: "{n} of {total}";
   - **First time right**: "{percent}%", or "No submissions yet";
   - **Overdue**: "{n}";
   - **Needs changes**: "{n}".
3. `DonutChart` "Status": one slice per non-zero status, labelled with `STATUS_LABELS`.
4. `HorizontalStackBarChart` "By audit area": bars = areas; stacks = "Open" (requested + needs changes), "With auditor" (submitted + ready), "Accepted".
5. Table "Who to chase": owner, open, overdue, refs. Overdue first, then most open.
6. Table "Top reasons for sending back": label, requests. Hide the table when empty.
7. Table "Overdue": ref (links to the issue), title, owner, due (`dueDisplay`), days overdue. Hide the table when empty.

Empty state (no requests): "No Vouch requests yet. Load the demo engagement in Vouch setup, or paste a request list on the Import tab."

- [ ] **Step 1: Failing tests:**
  - view model on a 6-request fixture gives the tile values and chart rows;
  - zero submissions → "No submissions yet";
  - empty → empty state with no chart props;
  - no access → error.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat: dashboard tab`.

### Task 2: Register tab with CSV and printable exports

**Files:**
- Create: `vouch/src/frontend/register.tsx`, `vouch/src/domain/registerExport.ts`, `vouch/src/resolvers/register.ts`, `vouch/src/lib/users.ts`
- Modify: `vouch/manifest.yml` (scope `read:jira-user`), `vouch/src/frontend/projectPage.tsx`, `vouch/src/resolvers/index.ts`
- Test: `vouch/test/domain/registerExport.test.ts`, `vouch/test/resolvers/register.test.ts`, `vouch/test/lib/users.test.ts`

**Interfaces:**
- Resolver `getRegister()` → `{ engagementName, generatedAt, requests: RegisterRequest[] }` in one payload.
```ts
interface RegisterRequest {
  ref: string; issueKey: string; title: string; area: string; kind: string; owner: string | null; dueDate: string | null;
  status: VouchStatus; statusLabel: string;
  files: { name: string; state: 'active' | 'withdrawn' | 'deleted'; sha256: string; pages: number; confirmedFields: boolean }[];
  lastRun: { id: string; at: string; overall: 'pass' | 'review' | 'fail'; checks: { check: string; result: string }[] } | null;
  accepted: { byName: string; at: string; runId: string; overrideReason: string | null; demo: boolean } | null;
  earlierAcceptances: number;
}
```
- `toCsv(data): string` and `toPrintableHtml(data): string` (pure).
- `getUserNames(accountIds: string[]): Promise<Record<string, string>>` (cached).

CSV (exact header, one row per file; a request with no files gets one row with empty file columns):
`ref,issue_key,title,area,kind,owner,due_date,status,file_name,file_state,sha256,pages,fields_confirmed_by_auditor,last_run_id,last_run_at,last_overall,checks,accepted_by,accepted_at,accepted_run_id,override_reason,demo_data`
- `checks` looks like `linked:pass; complete:fail; source:n/a`.
- Dates are ISO.
- Every cell is quoted. A cell starting with `=`, `+`, `-` or `@` gets a leading `'`.
- File names: `vouch-register-{project}-{yyyy-mm-dd}.csv` and `.html`.

Printable HTML: one self-contained file with inline CSS, A4 portrait print styles, and no scripts or external URLs.
- Title "Evidence register: {engagementName}", then "Generated {formatDisplayDateTime} by Vouch".
- Then per request: ref, title, area, status; a table of files (name, state, SHA-256 first 12 characters, pages); the last check with each result; acceptance (by, when, run, override reason).
- Footer: "Vouch checks presence, linkage and reconciliation. Authenticity and sufficiency remain the auditor's judgement."

The Register tab:
- A table with columns Ref (link), Title, Area, Status, Files, Last check (overall + `formatDisplayDate`), Accepted (name + date, "with override" when there is an override reason, "(demo data)" when demo).
- Below it, two `FileCard`s whose `onDownload` returns a `Blob` (`text/csv`, `text/html`).
- If FileCard can't download in production, stop and report. Don't build a workaround.

- [ ] **Step 1: Failing tests:**
  - header exact;
  - 2 requests × 2 files + 1 request with no files → 5 rows;
  - a title `=SUM(A1)` → `"'=SUM(A1)"`;
  - a name with a comma, a quote and a newline round-trips through a CSV parser;
  - HTML contains no `<script` and no `http`;
  - the footer text is exact;
  - a 40 × 5 fixture payload stays under 5 MB;
  - user names cached (second call makes no request);
  - a 404 user → "Unknown user";
  - a caller without audit permission → `not found or no access`.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat: evidence register with csv and printable exports`.

### Task 3: Demo engagement v2 (background loader with real files)

**Files:**
- Modify: `vouch/src/demo/demoData.ts`, `vouch/src/lib/demo.ts`, `vouch/src/frontend/adminPage.tsx`, `vouch/manifest.yml` (queue consumer for the loader, or reuse `vouch-checks` with a job type)
- Create: `vouch/src/demo/demoFiles/` (bundled fixture files from Task 4), `vouch/src/lib/attach.ts`
- Test: `vouch/test/demo/demoData.test.ts`, `vouch/test/lib/demo.test.ts`, `vouch/test/lib/attach.test.ts`

**Step 0 (spike, ~20 min):** attach one bundled PDF to an existing request from a Forge function:
- `POST /rest/api/3/issue/{key}/attachments`, multipart `FormData` with a `Blob`, header `X-Atlassian-Token: no-check`, asUser.
- Deploy and try it on VCH-3.
- If it fails, stop and report the exact error. The fallback is decided by the lead.

**Data (`demoData.ts`):**
- Engagement "FY2026 audit — Acme Trading Ltd", period 1 Jan – 31 Dec 2026, BDT.
- 36 requests, 6 per area: Cash, Revenue, Receivables, Payables, Payroll, Fixed assets.
- Mix of kinds: 18 sample, 9 schedule, 9 document. TB figures are given for the schedules.
- 6 fictional owners, one per area: "Sumi (Cash)", "Tanvir (Sales)", "Farhana (AR)", "Nadia (AP)", "Karim (HR)", "Rahim (FA)".
- Every request has a `seed` saying its target state and which bundled files to attach:

| Target state | Count | How it's reached |
|---|---|---|
| Requested, not overdue | 8 | No files |
| Requested, **overdue** | 4 | No files; due 3–10 days before load day |
| Needs changes | 6 | Bad files (one defect each: missing items ×2, amount mismatch, no report, short period, missing page); then submit |
| Ready for review (green) | 6 | Good files; then submit |
| Manual check needed (amber) | 3 | One scan; one unfamiliar layout (the **Rovo rescue request**: "PBC-021 Purchase invoices, sample P-21 to P-23"; P-22's bill shows its amount in words only); one ambiguous date; then submit |
| Accepted | 8 | Good files; submit; accept by the loader. One is "accepted with override" with reason "Difference of 0.50 explained by rounding in the client's ERP; agreed with finance manager." |
| Changed after acceptance | 1 | Accepted, then one more file uploaded (reopened) |

- Also seed a second submit on 2 of the "Needs changes" requests (bad files again), so **bounced twice** has data.

**Loader behaviour:**
- Vouch setup lets the admin choose the target JSM project from a select of service projects the user can administer. Add the select if it isn't there yet. The loader and the setup settings apply to that project.
- The **Load demo engagement** button enqueues a job and returns at once.
- The admin page polls `getDemoProgress()` → `{ state: 'idle' | 'running' | 'done' | 'failed'; created: number; total: number; current?: string; problems: string[] }`. It shows "Loading demo: {created} of {total} ({current})". When done: "Demo loaded: {total} requests. Open the Vouch page in the project to see the dashboard."
- Requests are created as the pressing user (raiseOnBehalfOf). Files are attached as that user. Submits go through the same code path as the portal Submit button. Accepts go through the same code path as the auditor Accept, with `note: 'Demo data'`.
- Idempotent: an existing ref is skipped. A running job makes a second press show progress only. A failed job can be resumed by pressing again.
- After each seeded request, compare the actual Vouch status with the target. On a mismatch, add "{ref}: expected {target}, got {actual}" to `problems` and continue.

- [ ] **Step 1: Failing tests:**
  - demo data has 36 requests, 6 per area, and the state counts in the table;
  - every seed's files exist in `demoFiles/`;
  - due dates relative to a fixed "today";
  - the loader skips existing refs;
  - a second press while running → progress only;
  - a mismatch → recorded in `problems`, loop continues.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat: demo engagement v2 with real files and seeded states`.

### Task 4: Demo files generator v3 and the judges' zip

**Files:**
- Modify: `vouch/scripts/make-fixtures.ts` (or a new `vouch/scripts/make-demo-files.ts`)
- Output: `vouch/src/demo/demoFiles/` and `demo-files/vouch-demo-files.zip` (committed)
- Create: `TESTING.md` at the repo root

**Contents:**
- For every non-empty seed: its good and bad files. Plus a judges' folder per request ref with `good/` and `bad/`.
- Plus `README.txt` in the zip, listing each folder and the result to expect: "Upload the bad files → bounced because …; replace with the good files → passes."
- All names fictional (Spec delta 4). Deterministic output: a test asserts byte-identical files across runs.
- The zip is under 10 MB.

`TESTING.md` is the judge path, written for someone new to JSM:
1. Install the app from the link.
2. Create a JSM project, or use an existing one.
3. Jira settings → Apps → **Vouch setup**: choose the project, press **Load demo engagement**, wait for "Demo loaded".
4. Open the project's **Vouch** page: Dashboard and Register.
5. Open the portal (the request's "View request in portal" link). Pick a request in "Requested". Reply with files from `vouch-demo-files.zip` (`bad/` first). Press **Submit for review**. Then withdraw the bad file, upload `good/` and submit again.
6. Rovo: open PBC-021, ask the **Vouch assistant** "Read the unread file on this request and propose its fields", then Confirm in the Vouch evidence panel.
7. Optional MCP: an org admin turns on **Expose tools to MCP-compatible apps** in admin.atlassian.com → Apps → Sites → {site} → Connected apps → Vouch → Details → Tools. Then connect an MCP client to `https://mcp.atlassian.com/forge/11c2cd48-bf0d-4ff6-a626-576877a3d357`.

- [ ] Determinism test → generate → zip size check → commit `feat: demo files generator v3 and judges zip`.

### Task 5: README, privacy page and support page

**Files:** `README.md`, `PRIVACY.md`, `SUPPORT.md` (repo root)

**README** sections, in this order:
- what Vouch does (2 sentences) and the problem, with the anonymous insider quote placeholder `{INSIDER_QUOTE}`;
- the 3 checks with one example message each;
- the Rovo assistant (the six actions, and that proposed fields count only after an auditor confirms them);
- MCP (two status-only tools, how to enable);
- the judge path (link to TESTING.md);
- the evaluation (paste `EVAL-RESULTS.md`, plus a `{HELD_OUT_RESULTS}` placeholder);
- architecture: Runs on Atlassian, no external calls, no `llm` module, data in Forge storage;
- limits: what Vouch doesn't judge (authenticity, sufficiency), supported files, scans;
- licence: MIT.

**PRIVACY.md:**
- Vouch runs entirely on Atlassian (Forge, Runs on Atlassian) and makes no external calls.
- It stores, in Forge storage on the customer's site: extracted page text, file hashes, check results, proposals, and acceptance records.
- Nothing leaves Atlassian. Data is deleted when the app is uninstalled, per Forge storage rules.
- No analytics beyond Atlassian's own. Contact: `{SUPPORT_EMAIL}`.

**SUPPORT.md:** how to report a problem (`{SUPPORT_EMAIL}`, GitHub issues), with the response-time wording "best effort during the Codegeist judging period".

- [ ] Commit `docs: readme, privacy, support`.

### Task 6: Deploy and site check **[LEAD]**

- [ ] **Step 1:**
  1. Run the full tests, tsc and `npm run eval`; the numbers must not drop.
  2. Run `forge deploy -e production`.
  3. Run `forge install --upgrade -e production --site one-atlas-zlxa.atlassian.net --product jira` for the new scope. If it asks for a browser approval, stop and say so.
  4. Reply "ready for plan 4 site check".
- [ ] **Step 2 [LEAD]:** The lead creates a fresh JSM project "Acme FY2026 Audit" (key ACME), loads the demo there, and checks:
  - the progress and summary text;
  - 36 requests with the planned states and no `problems`;
  - Dashboard numbers against MCP `get-engagement-status`;
  - the Register table plus both downloads (CSV opens and quotes correctly; HTML prints cleanly).
- [ ] **Step 3 [LEAD]:** The judge path from TESTING.md on ACME: a bad submit then a good submit, and the Rovo rescue on PBC-021.
- [ ] **Step 4:** Fix findings, finish the branch (merge locally), deploy, and reply "plan 4 done" with the merge commit, version, test count, eval numbers, zip size and the loader's summary.

### Task 7: Repository on GitHub **[RAFI]**

- [ ] **Step 1 [RAFI]:** In the WSL terminal, Rafi runs `gh auth login` himself (browser login; no token pasted anywhere) and tells the builder "gh ready".
- [ ] **Step 2:** The builder runs `gh repo create vouch-codegeist --private --source . --remote origin --push`. Check that `.claude/`, `.superpowers/`, `node_modules/` and any `.env` are git-ignored before the push. Reply with the repo URL.
- [ ] **Step 3 [LEAD]:** The lead runs the sealed held-out evaluation and fills `{HELD_OUT_RESULTS}`.

---

## Next (Dec 15–21, outline)

Insider review of 10 bounce messages; second-site install and "Sharing with anyone" (privacy URL = PRIVACY.md on the public repo); make the repo public; video (Dec 18–20); Devpost write-up and testing instructions; submit Dec 21.
