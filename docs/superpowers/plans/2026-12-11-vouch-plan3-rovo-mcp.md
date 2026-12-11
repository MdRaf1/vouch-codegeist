# Vouch Plan 3: Rovo assistant, MCP tools, reopen after acceptance, access tests (Dec 11–13)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Steps marked **[LEAD]** are done by the lead in the browser; stop and wait for "go". Never handle Rafi's password or API token; never run `forge login`; never sudo; do not push.

**Goal:** An engagement manager can ask the Vouch assistant in Rovo what is blocking fieldwork, why a request was sent back and whom to chase; an auditor can have Rovo read a file the parsers couldn't, propose its fields, and confirm them so the checks re-run; any MCP client can read engagement status (status only); and accepted evidence reopens for review when it changes.

**Architecture:** Same shape as Plans 1–2. A new pure module `src/domain/engagement.ts` turns request summaries into engagement status and blockers. A new `src/lib/access.ts` holds every permission check. Six Forge `action` modules (in `src/rovo/actions.ts`) call those, as the calling user. Proposed fields live in KVS until an auditor confirms them in the auditor panel; confirmed fields override extraction for that file in the existing pipeline.

**Tech Stack:** as Plan 2. No new libraries, no new scopes.

**Spec:** `docs/superpowers/specs/2026-12-09-vouch-design.md` ("Rovo agent", "Guards", "Users, objects and the flow"), Plans 1–2 spec deltas (still in force), and the deltas below.

## Spec deltas (new in Plan 3; they override the design doc)

1. **After acceptance (corrects the last Plan 2 fix).** The client still can't withdraw files or press Submit on an accepted request (keep that). But a **new attachment** on an accepted request, or a **deleted attachment** that was in the accepted snapshot, **reopens review**, as the design says. Vouch re-runs the checks, moves the snapshot into history, and sets the status to `ready_review` (overall pass) or `ready_manual` (anything else). Jira follows `statusMap` (Pending). It posts no public comment and never bounces. Only the auditor decides.
2. **One engagement = one JSM project.** Actions take an optional `project` key. If it's missing, use the context's project. With no context, use the single Vouch project the caller can browse. If there are several, return an error that lists them.
3. **Requests can be named by issue key or ref.** "VCH-7", "vch-7", "PBC-010", "pbc 10" and "PBC-10" all resolve. Ref matching ignores case, spaces and leading zeros.
4. **MCP exposes `get-engagement-status` and `list-blockers` only.** The spike's `get-request-summary` action is removed. MCP output carries counts, refs, titles, owners, dates and statuses. It never carries amounts, reasons or document text.
5. **Overdue** means the due date is before today (UTC) and the status is `requested` or `needs_changes`. It's a flag, not a status.

## Global Constraints

Everything in Plans 1–2 Global Constraints still applies. That includes: no `llm` and no egress; UI Kit only; KVS values under 240 KiB; issue keys only from context in portal resolvers; `normalize*` on every UI read; amounts in minor units; ISO dates in storage and `formatDisplayDate`/`formatDisplayDateTime` in client copy; production-only site tests; and stop-and-report on any new scope.

Additions:
- **Every action and resolver checks access before it reads stored data:**
  - Project-level reads (status, blockers, follow-up) need BROWSE_PROJECTS on that project.
  - Request-level reads (explain) need BROWSE_PROJECTS on the request's project.
  - `read-file-text`, `propose-fields`, confirm and reject need `canAudit` on the request.
  - On failure, return exactly `{ error: 'not found or no access' }` with no counts or names.
- **Action inputs are all `required: false`** and validated in code. That avoids a known Rovo issue where required inputs stop CREATE/TRIGGER actions from being invoked. Every validation error is a plain sentence that says what to send.
- Action results stay under 50 KB. Lists are capped at 10 items, with `more: n` when cut.
- Copy in this plan is exact; use it word for word (placeholders in braces).

## Review Focus

1. **Loose request names from chat:** "pbc 10", "PBC-010", "vch-7", empty, and a ref that exists in two projects. Each one either resolves or returns an error listing the choices; none throws. Test in Task 2.
2. **Cross-engagement leakage:** a user who can browse project A but not B asks about B through Rovo or MCP. They get `not found or no access`, with no counts. The same holds when `project` is omitted and they can browse no Vouch project. Test in Task 6.
3. **A proposal goes stale:** the file is withdrawn, or a new upload changes its SHA-256 between `propose-fields` and Confirm. Confirm refuses with copy and changes nothing. Test in Task 4.
4. **Requests created before this plan** (VCH-4 to VCH-13 on the site) appear in status and blockers with no manual backfill. Test in Task 2 with a fixture that has request meta and runs but no summary record.
5. **A follow-up draft for an owner with mixed items:** overdue items come first, then needs-changes, then requested. Accepted and ready items are excluded. An owner with nothing open gets "Nothing open for {owner}." Test in Task 3.

---

### Task 1: Reopen review when accepted evidence changes

**Files:**
- Modify: `vouch/src/worker/pipeline.ts`, `vouch/src/store/repo.ts`, `vouch/manifest.yml` (trigger for attachment deletion, if the event exists), `vouch/src/frontend/auditorPanel.tsx`, `vouch/src/frontend/portalPanel.tsx`, `vouch/src/frontend/viewModel.ts`, `vouch/src/frontend/auditorViewModel.ts`
- Test: extend `vouch/test/worker/pipeline.test.ts` and the view-model tests

**Interfaces:**
- Produces: `RequestState.snapshotHistory?: Snapshot[]`; `RequestState.reopened?: { at: string; reason: 'new_file' | 'deleted_file'; files: string[] }`.

Rules:
- On a new active attachment with status `accepted`:
  - push the snapshot onto `snapshotHistory` and clear the current one;
  - run the checks with trigger `'reopen'`;
  - set the status to `ready_review` if overall is `pass`, otherwise `ready_manual`;
  - set Jira via `statusMap`; post no comment.
- A deleted attachment that was in the accepted snapshot does the same with reason `'deleted_file'`. Subscribe to `avi:jira:deleted:attachment` if the Forge Jira events reference lists it. If it doesn't, skip the trigger and say so in your report.
- Withdraw and Submit stay blocked while `accepted` (Plan 2 fix). Once reopened, they work again.
- Copy:
  - Auditor banner: "Changed after acceptance: {files} {added|deleted} on {date}. Review again before accepting."
  - Under it, a collapsed "Earlier acceptances ({n})" list: who, when, run.
  - Portal note while reopened: "You added a file after your auditor accepted this request. They'll review it again."

- [ ] **Step 1: Failing tests:**
  - replace Plan 2's "new attachment keeps status accepted" test;
  - new upload on accepted with passing checks → `ready_review`, snapshot in history, no comment call;
  - with failing checks → `ready_manual`, no bounce;
  - deleting a snapshot file → reopened with reason `deleted_file`;
  - deleting a file that wasn't in the snapshot → no change;
  - auditor view model shows the banner text;
  - portal view model shows the portal note.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `fix: reopen review when accepted evidence changes`.

### Task 2: Request summaries, resolving names, engagement status and blockers

**Files:**
- Create: `vouch/src/domain/engagement.ts`, `vouch/src/lib/access.ts`, `vouch/src/lib/resolve.ts`
- Modify: `vouch/src/store/repo.ts` (summaries), `vouch/src/domain/messages.ts` (reason labels)
- Test: `vouch/test/domain/engagement.test.ts`, `vouch/test/lib/resolve.test.ts`, `vouch/test/store/summaries.test.ts`

**Interfaces:**
```ts
export type VouchStatus = 'requested' | 'submitted' | 'needs_changes' | 'ready_review' | 'ready_manual' | 'accepted';
export interface RequestSummary {
  issueKey: string; project: string; ref: string; area: string; kind: 'sample' | 'schedule' | 'document';
  title: string; owner: string | null; dueDate: string | null; status: VouchStatus; createdAt: string;
  submitRuns: number; failedSubmitRuns: number; firstSubmitOverall: 'pass' | 'review' | 'fail' | null;
  everFailedCodes: string[];            // unique codes from any failed submit run
  lastCheckedAt: string | null; acceptedAt: string | null;
}
export interface BlockerItem { ref: string; issueKey: string; title: string; owner: string | null; dueDate: string | null; status: VouchStatus; daysOverdue?: number; bounces?: number; daysOpen?: number }
export interface EngagementStatus {
  project: string; total: number; byStatus: Record<VouchStatus, number>; overdue: number;
  byArea: { area: string; total: number; accepted: number; open: number }[];
  byOwner: { owner: string; open: number; overdue: number }[];        // open = requested + needs_changes
  firstTimeRight: { passedFirstTime: number; submitted: number; percent: number | null };
  topReasons: { code: string; label: string; count: number }[];     // top 5, count = requests
}
export interface Blockers { project: string; overdue: BlockerItem[]; bouncedTwice: BlockerItem[]; oldestOpen: BlockerItem[] }
```
- `listRequestSummaries(project: string): Promise<RequestSummary[]>`. Keep summaries current on every status change and saved run, however you store them. It must also return requests created before this plan (see Review Focus 4).
- `engagementStatus(summaries, today: string): EngagementStatus` and `blockers(summaries, today: string): Blockers` are pure.
  - First-time-right: requests whose first submit run was not `fail`, divided by requests with at least 1 submit run. `percent` is rounded to a whole number, or `null` when there are no submitted requests.
  - `bouncedTwice`: `failedSubmitRuns ≥ 2` and status not `accepted`.
  - `oldestOpen`: `requested`/`needs_changes`, oldest `createdAt` first, top 5.
- `REASON_LABELS: Record<string, string>` in `messages.ts`, with a short label for every failure code. Examples: "Missing items", "Amount differs", "No supporting report", "Wrong period", "Pages missing", "Wrong account". A test asserts every fail code in `messages.ts` has a label.
- `resolveRequest(input: string | undefined, ctx: { issueKey?: string; project?: string }): Promise<{ issueKey: string } | { error: string; choices?: string[] }>` (Spec delta 3). With no input, use `ctx.issueKey`. If that's missing too, return the error "Say which request, for example PBC-010."
- `resolveProject(input, ctx)` (Spec delta 2):
  - none visible: error "You can't see any Vouch engagement.";
  - several visible: error "Say which engagement: {keys}."
- `access.ts`: `canBrowseProject(key)`, `canBrowseIssue(issueKey)` and `canAudit(issueKey)` (move the existing one here). All use asUser mypermissions.

- [ ] **Step 1: Failing tests:**
  - "pbc 10" / "PBC-010" / "vch-7" resolve;
  - a ref in two projects without a project → error with both keys as choices;
  - status counts for a 6-request fixture across 3 areas and 2 owners;
  - overdue only for `requested`/`needs_changes` with due < today;
  - first-time-right 2 of 3 → 67;
  - top reasons ordered by count;
  - a fixture with request meta and runs but no summary record → summary built;
  - every fail code has a label.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat: request summaries, engagement status and blockers`.

### Task 3: Read-only Rovo actions (status, blockers, explain, follow-up)

**Files:**
- Modify: `vouch/manifest.yml`, `vouch/src/rovo/actions.ts`
- Test: `vouch/test/rovo/readActions.test.ts`

**Interfaces** (action keys; every input is `type: string` unless noted, `required: false`, `actionVerb: GET`):
- `get-engagement-status` (`project`) → `EngagementStatus`
- `list-blockers` (`project`) → `Blockers`
- `explain-request` (`request`) → `{ ref, issueKey, title, status, lastCheckedAt, overall, checks: { check, result, reasons: string[] }[], files: { name, state: 'active' | 'withdrawn' | 'deleted', kind }[], proposals: number }`
  - `reasons` are the same plain sentences the auditor panel shows. Use `formatDisplayDate` for any date in them.
- `draft-follow-up` (`owner`, `project`) → `{ owner, items: number, text: string }`
  - Owner matching: case-insensitive exact match, then substring. Several distinct matches → `{ error: 'Several owners match: {list}. Say which one.' }`. Empty owner → `{ owners: { owner, open, overdue }[] }`.
- Remove the `get-request-summary` action and its function.

Follow-up text, exact template. Items come in order: overdue, needs changes, requested.
```
Hi {owner},

These items for the {entityName} audit are still open:

1. {ref} {title}: {state}. Due {due}.
   To fix: {fix}

Please reply on each request in the portal. If anything is unclear, tell us.

Thanks
```
Field values:
- `{state}`: "overdue" / "sent back, needs a fix" / "nothing received yet".
- `{due}`: `formatDisplayDate`. Omit "Due {due}." when there is no due date.
- "To fix: {fix}": only for needs_changes items. `{fix}` is the first client fix line from the last failed submit run.
- `{entityName}`: from settings. Fall back to the project name.
- No open items → `text`: "Nothing open for {owner}."

- [ ] **Step 1: Failing tests:**
  - each action with a caller lacking access → exactly `{ error: 'not found or no access' }`;
  - `explain-request` on a failed run lists every reason sentence;
  - the follow-up for an owner with 1 overdue, 1 needs_changes and 1 accepted → 2 items in that order, accepted excluded, the needs_changes item carrying its fix line;
  - an ambiguous owner → error listing both;
  - the follow-up text contains no ISO dates.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat: rovo read actions for status, blockers, explain and follow-up`.

### Task 4: Read a file and propose fields (Rovo rescue)

**Files:**
- Modify: `vouch/manifest.yml`, `vouch/src/rovo/actions.ts`, `vouch/src/store/repo.ts`
- Create: `vouch/src/domain/proposals.ts`
- Test: `vouch/test/domain/proposals.test.ts`, `vouch/test/rovo/fileActions.test.ts`

**Interfaces:**
- `read-file-text` (`request`, `file`, `fromPage` integer, `toPage` integer; GET) → `{ file, totalPages, pages: { n: number; text: string }[], truncated: boolean, nextPage?: number }`.
  - At most 6,000 characters in total. `fromPage` defaults to 1.
  - An unknown file name → `{ error: 'No file called {file}. Files on {ref}: {names}.' }`.
  - Works for spreadsheets (their stored CSV pages).
- `propose-fields` (`request`, `file`, `fields` = a JSON object as a string; actionVerb **UPDATE**) → `{ proposalId, file, fields, next: 'Ask an auditor to confirm these in the Vouch evidence panel.' }`.
- `validateProposal(kind, raw: string): { fields: ProposedFields } | { error: string }`. Allowed keys by kind:
  - sample: `docNumber`, `date`, `amount`, `line`
  - schedule: `role` (`schedule` | `report`), `total`, `asAt`, `runDate`, `reportName`
  - document: `entityName`, `accountRef`, `periodStart`, `periodEnd`
  - Amounts go through `parseAmount` (minor units); dates through `parseDate` (ISO).
  - Errors: "Unknown field {k}. Allowed for {kind} requests: {list}." / "Couldn't read {k} = {v} as an amount." / "Couldn't read {k} = {v} as a date." / "fields must be a JSON object, for example {example}."
- `Proposal { id, issueKey, fileId, fileName, sha256, fields, askedBy, at, state: 'proposed' | 'confirmed' | 'rejected', decidedBy?, decidedAt? }`, at most 20 per request (the oldest rejected ones drop first).

- [ ] **Step 1: Failing tests:**
  - text capped at 6,000 characters with `nextPage`;
  - an unknown file → error listing names;
  - each validation error message;
  - `"12,84,350.00 Dr"` → 128435000;
  - `"31 December 2026"` → `2026-12-31`;
  - a valid proposal stored with the file's current SHA-256;
  - a caller without `canAudit` → `not found or no access`.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat: rovo reads stored file text and proposes fields`.

### Task 5: Confirm proposed fields in the auditor panel; checks use them

**Files:**
- Modify: `vouch/src/resolvers/auditor.ts`, `vouch/src/frontend/auditorPanel.tsx`, `vouch/src/frontend/auditorViewModel.ts`, `vouch/src/worker/pipeline.ts`, `vouch/src/domain/vouch.ts`, `vouch/src/domain/scheduleChecks.ts`, `vouch/src/domain/documentChecks.ts`
- Test: extend `vouch/test/resolvers/auditor.test.ts`; `vouch/test/domain/confirmedFields.test.ts`

**Interfaces:**
- Resolvers `confirmProposal({ proposalId })` → `{ queued: true }` and `rejectProposal({ proposalId })` → `{ ok: true }` (both need `canAudit`).
- Confirm refuses with:
  - "This file changed after Rovo read it. Ask Rovo to read it again." (SHA-256 differs);
  - "This file was withdrawn." (not active);
  - "Already decided." (not `proposed`).
- On success:
  - save `FileRecord.confirmedFields = { fields, by, at, proposalId }`;
  - mark the proposal confirmed;
  - enqueue a job with trigger `'confirm'` (the existing seq rule discards stale jobs).
- Checks: confirmed fields **override extraction for that file** and count as clearly labelled values.
  - sample: the file is one document with those values (matched to `line` if given, else by number/amount/date as usual);
  - schedule: `role` sets the classification; `total`, `asAt` and `runDate` act as found values;
  - document: the values act as labelled values.
  - Evidence text adds "(confirmed by auditor)".
- Panel: a section "Proposed by Rovo" appears only when proposals exist. Each proposal shows the file, the fields as "label: value" lines (amounts formatted), "Asked by {User} · {time}", and **Confirm** / **Reject** buttons. A decided proposal shows "Confirmed by {User} · {time}" or "Rejected by {User} · {time}". After Confirm, show "Checks re-running…" until a newer run appears.

- [ ] **Step 1: Failing tests:**
  - stale SHA-256 → the exact error, nothing saved;
  - withdrawn → error;
  - a double confirm → "Already decided.";
  - a sample request whose only file was unread (NOT_FOUND_YET review) plus confirmed `{docNumber, date, amount}` matching line P-11 → Linked and Complete pass;
  - confirmed amount that disagrees with the ledger → `AMOUNT_MISMATCH` fail;
  - schedule with a confirmed `role: report` and `total` = TB → Source-backed pass;
  - a caller without `canAudit` → `not allowed`.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat: confirm rovo-proposed fields and re-run checks`.

### Task 6: Agent instructions, MCP tools and access tests

**Files:**
- Modify: `vouch/manifest.yml` (`rovo:agent`, `rovo:mcp`)
- Test: `vouch/test/rovo/access.test.ts`, `vouch/test/rovo/mcpShape.test.ts`, `vouch/test/resolvers/portalAccess.test.ts`

Agent "Vouch assistant":
- Actions: all six.
- Conversation starters: "What's blocking fieldwork?", "Who should I chase today?", "Why was PBC-010 sent back?", "Read the unread file on this request and propose its fields".
- Prompt must contain these rules word for word:

```
Answer only from Vouch action results. Never invent request refs, file names, amounts, dates or statuses.
If an action returns an error, say what it said and what the user can do next.
Vouch decides pass and fail with rules. You never accept, send back or override a request. Tell the user to do that in the Vouch evidence panel.
Follow-up messages are drafts. Never say a message was sent.
When a file couldn't be read: call read-file-text, find the fields, call propose-fields, then tell the auditor to confirm them in the Vouch evidence panel. Proposed fields don't count until an auditor confirms them.
Name requests by ref and title, for example "PBC-010 Trade receivables ageing". Keep answers short.
```
MCP: `rovo:mcp` `tools: [get-engagement-status, list-blockers]` only.

- [ ] **Step 1: Failing tests:**
  - **Leakage:** a user with BROWSE on project A only calls each of the six actions about B → exactly `{ error: 'not found or no access' }`, with no counts.
  - **Leakage, no project:** with no project input and no visible Vouch project → "You can't see any Vouch engagement."
  - **MCP shape:** run both MCP actions over a fixture whose requests carry amounts, reasons and page text. Then:
    - every key in the output is in an allowlist derived from `EngagementStatus`/`Blockers`;
    - no string matches `/\d{1,3}(,\d{2,3})+\.\d{2}/` or contains a reason sentence.
  - **Portal:** every portal resolver ignores an `issueKey` in the payload and uses context only. Customer A's context can't read customer B's request.
  - **Manifest:** a test parses `manifest.yml` and asserts:
    - every action's inputs are `required: false`;
    - the MCP tools list is exactly the two keys;
    - the agent prompt contains each rule line above.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat: vouch assistant instructions, mcp status tools, access tests`.

### Task 7: Deploy and site check **[LEAD]**

- [ ] **Step 1:**
  1. Run the full tests, tsc, lint and `npm run eval`; the numbers must not drop.
  2. List any scope changes and stop if there are any.
  3. Run `forge deploy -e production` and the install check.
  4. Reply "ready for plan 3 site check". Note in the reply whether the deleted-attachment trigger was added, and that the site admin must enable the 2 new MCP tools.
- [ ] **Step 2 [LEAD]:** Rovo chat on VCH: "What's blocking fieldwork?", "Who should I chase today?" (draft only), "Why was PBC-010 sent back?". Answers must match the project's data, with nothing invented.
- [ ] **Step 3 [LEAD]:** Rovo rescue: the lead uploads its own invoice in a layout the parsers can't read → needs-review. In Rovo: read it, propose fields, Confirm in the panel → the line turns green. Also check one stale case (upload a new version, then Confirm → refused).
- [ ] **Step 4 [LEAD]:** Upload a file to accepted VCH-7 → reopened, banner shown, Jira Pending.
- [ ] **Step 5 [LEAD]:** The site admin enables the 2 MCP tools; the lead calls both from an MCP client; the output carries no amounts. If `propose-fields` (UPDATE) won't invoke in Rovo chat, report it and wait. Don't switch the verb without the lead's go.
- [ ] **Step 6:** Fix findings, finish the branch (superpowers:finishing-a-development-branch, merge locally, no push), deploy, and reply "plan 3 done" with the merge commit, version, test count and eval numbers.

---

## Next (Plan 4, Dec 14–16, outline)

Dashboard tab (progress by area, first-time-right, overdue by owner, top reasons, from `engagementStatus`); Register tab (requests, files with hashes, verdicts, accepted snapshot and override, CSV download and printable pack); the full demo engagement (30–40 requests, 6 areas, mixed states including overdue, one unfamiliar invoice for the Rovo rescue, test customer through an organisation); the judges' zip; README with eval numbers; held-out evaluation run by the lead; privacy page, "Sharing with anyone", and a second-site install.
