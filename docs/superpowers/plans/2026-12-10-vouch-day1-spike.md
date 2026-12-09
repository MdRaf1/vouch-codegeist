# Vouch Day-1 Spike Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Steps marked **[HUMAN]** are done by Rafi in a browser or terminal; the agent waits for his confirmation and never handles his password or API token.

**Goal:** Prove the 6 platform facts Vouch depends on, using a minimal Forge app that becomes the real app's skeleton.

**Architecture:** One Forge app (`vouch`) installed on the Codegeist demo site, JSM only. A Jira attachment/comment trigger enqueues a job; a queue consumer downloads the file, parses PDF text per page with unpdf, stores it in Forge key-value storage, sets the request status and posts a customer-visible comment. A UI Kit portal panel shows the result to the portal customer. One Rovo action runs as the calling user and is also exposed over `rovo:mcp`.

**Tech Stack:** Forge CLI (latest), Node.js 24.x LTS (24.22.1 or later) via fnm in WSL distro D3DS3C, TypeScript, `@forge/api`, `@forge/kvs`, `@forge/events`, `@forge/react` (UI Kit), `@forge/bridge`, unpdf, vitest.

**Spec:** `docs/superpowers/specs/2026-12-09-vouch-design.md` (export of the design doc "Vouch — Codegeist 2026 design doc"). Read sections "Architecture on Forge" and "Constraints, risks and the day-1 spike" before starting.

## Global Constraints

- Budget $0: no `llm` module, no Forge LLM calls, no external HTTP calls (no `permissions.external`).
- Product: JSM only. No Confluence module or scopes.
- Runtime: Node.js 24.x on Forge (`nodejs24.x`; use `nodejs22.x` if `forge lint` rejects it); queue consumer `timeoutSeconds: 900`, `memoryMB: 1024`.
- Every Rovo/MCP action runs `asUser()` and checks the caller can see the request before returning stored data.
- `app.rovo` metadata is present from the first deploy (required for `rovo:mcp` deploys from Jan 5, 2027). Read the field rules on https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp/ before writing it.
- Key-value values stay under 240 KiB: store PDF text one page per key.
- The app ignores every issue outside the configured Vouch project key and ignores its own events.
- Never run `forge` with sudo or as root.

## Review Focus

1. Requests in other JSM projects on the seeded demo site: the trigger must do nothing for them. Test in Task 4 (`shouldHandle` rejects other project keys).
2. The app's own comment firing `avi:jira:commented:issue` again: no loop. Test in Task 4 (`shouldHandle` rejects self-generated events) and verify on the site.
3. Two files attached seconds apart: at most one Vouch comment per job, never duplicates. Test in Task 4 (`jobKey` is stable for the same issue and sequence).
4. A non-PDF (XLSX, PNG) or a file over 10 MB attached: the worker skips it with a logged reason and does not crash. Test in Task 3 (`classifyFile`).
5. A scanned PDF with a watermark ("Scanned by CamScanner") counted as readable. Test in Task 3 (`looksScanned` true for a page with fewer than 30 meaningful tokens).

---

### Task 1: Environment and demo site **[HUMAN, about 30–45 minutes]**

**Files:** none

- [ ] **Step 1 [HUMAN]:** In WSL (D3DS3C), with any VPN off: `fnm install 24 && fnm use 24 && node --version`. Expected: v24.22.1 or later.
- [ ] **Step 2 [HUMAN]:** `npm install -g @forge/cli@latest && forge --version`. Expected: a version number.
- [ ] **Step 3 [HUMAN]:** At https://id.atlassian.com/manage-profile/security/api-tokens choose "Create API token with scopes", name it `forge-api-token`, app **Forge**, default scopes, copy it.
- [ ] **Step 4 [HUMAN]:** `forge login`, enter email and paste the token. Expected: `Logged in as <name>`.
- [ ] **Step 5 [HUMAN]:** `forge site provision`. Expected: site name, URL, status, expiry. Ctrl+C is safe; rerun to see status.
- [ ] **Step 6 [HUMAN]:** Open the site URL; confirm Jira Service Management and Rovo chat are present. Record the site URL in `SPIKE-RESULTS.md`.

### Task 2: App skeleton with portal panel (spike step 1)

**Files:**
- Create: `vouch/` via `forge create` (TypeScript, UI Kit)
- Create: `vouch/src/frontend/portalPanel.tsx`
- Modify: `vouch/manifest.yml`
- Create: `docs/superpowers/specs/2026-12-09-vouch-design.md` (Rafi exports the doc as Markdown)
- Create: `SPIKE-RESULTS.md`

**Interfaces:**
- Produces: app ID (from `manifest.yml`), module key `vouch-portal-panel`, resolver function key `resolver`.

- [ ] **Step 1:** `forge create` in the repo root: name `vouch`, choose a UI Kit Jira Service Management portal request detail template if offered, otherwise blank + `forge module add` for `jiraServiceManagement:portalRequestDetail`.
- [ ] **Step 2:** In `manifest.yml`: runtime `nodejs24.x`; panel title "Vouch check"; `unlicensedAccess: [customer]` on the panel; `app.rovo` metadata per the Global Constraints link. Run `forge lint`. Expected: no errors.
- [ ] **Step 3:** Panel renders "Vouch check · no result yet" plus the request key from the panel context.
- [ ] **Step 4:** `forge deploy` then `forge install --demo-site` (select Jira). Expected: install succeeds.
- [ ] **Step 5 [HUMAN]:** Enable sharing for the app in the developer console (https://developer.atlassian.com/console/myapps/ → app → Distribution). Record the install link in `SPIKE-RESULTS.md`.
- [ ] **Step 6:** Commit: `git add . && git commit -m "chore: vouch skeleton with portal panel and app.rovo metadata"`.

### Task 3: PDF parsing library and runtime bundle (spike step 2)

**Files:**
- Create: `vouch/src/lib/pdf.ts`
- Create: `vouch/src/lib/files.ts`
- Test: `vouch/test/pdf.test.ts`, `vouch/test/files.test.ts`
- Create fixtures: `vouch/test/fixtures/invoice-text.pdf` (2 pages, contains "INV-1001" and "Total 12,500.00"), `vouch/test/fixtures/scan-watermark.pdf` (image page plus the text "Scanned by CamScanner")

**Interfaces:**
- Produces: `extractPdfPages(bytes: Uint8Array): Promise<string[]>` (one string per page); `looksScanned(pageText: string): boolean`; `classifyFile(name: string, mimeType: string, sizeBytes: number): 'pdf' | 'sheet' | 'skip'`

- [ ] **Step 1: Write the failing tests**

```ts
test('extracts text per page', async () => {
  const pages = await extractPdfPages(readFixture('invoice-text.pdf'));
  expect(pages).toHaveLength(2);
  expect(pages[0]).toContain('INV-1001');
  expect(pages.join('\n')).toContain('12,500.00');
});
test('watermarked scan counts as scanned', async () => {
  const [page] = await extractPdfPages(readFixture('scan-watermark.pdf'));
  expect(looksScanned(page)).toBe(true);
});
test('text invoice page is not scanned', async () => {
  const [page] = await extractPdfPages(readFixture('invoice-text.pdf'));
  expect(looksScanned(page)).toBe(false);
});
test('classifies files', () => {
  expect(classifyFile('a.pdf', 'application/pdf', 200_000)).toBe('pdf');
  expect(classifyFile('a.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 50_000)).toBe('sheet');
  expect(classifyFile('a.png', 'image/png', 50_000)).toBe('skip');
  expect(classifyFile('big.pdf', 'application/pdf', 11 * 1024 * 1024)).toBe('skip');
});
```

- [ ] **Step 2:** `npx vitest run test/pdf.test.ts test/files.test.ts`. Expected: FAIL (functions not defined).
- [ ] **Step 3:** Implement with unpdf (`extractText` per page). `looksScanned`: fewer than 30 tokens that contain a letter or digit and are 2+ characters long. `classifyFile`: skip anything over 10 MB.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Prove the runtime bundle: a resolver `parseFixture` that parses the bundled `invoice-text.pdf` and returns the page count; the panel shows "parser OK: 2 pages". `forge deploy`. Expected: deploy succeeds and the panel shows the line. If unpdf fails to bundle, record the error in `SPIKE-RESULTS.md` and stop.
- [ ] **Step 6:** Commit: `git commit -am "feat: per-page PDF text extraction with scan detection"`.

### Task 4: JSM project, workflow and portal upload behaviour (spike step 3)

**Files:**
- Create: `vouch/src/lib/events.ts`
- Test: `vouch/test/events.test.ts`
- Modify: `SPIKE-RESULTS.md`

**Interfaces:**
- Produces: `shouldHandle(event: { issue: { key: string }; selfGenerated?: boolean }, projectKey: string): boolean`; `jobKey(issueKey: string, sequence: number): string`

- [ ] **Step 1 [HUMAN]:** On the demo site create a JSM project (key `VCH`, template "General service management" or blank). In project settings, edit its workflow so no automation or post-function changes status on customer comments; disable any "Transition on comment" automation rule for `VCH`.
- [ ] **Step 2 [HUMAN]:** Add a test portal customer (a second email you control). Raise one request in `VCH` on that customer's behalf.
- [ ] **Step 3 [HUMAN]:** Log in to the portal as the customer, reply to the request with `invoice-text.pdf` attached. Record in `SPIKE-RESULTS.md`: did the status change? which notifications arrived?
- [ ] **Step 4: Write the failing tests**

```ts
test('ignores other projects', () => {
  expect(shouldHandle({ issue: { key: 'HR-12' } }, 'VCH')).toBe(false);
});
test('ignores its own events', () => {
  expect(shouldHandle({ issue: { key: 'VCH-3' }, selfGenerated: true }, 'VCH')).toBe(false);
});
test('handles customer events in the Vouch project', () => {
  expect(shouldHandle({ issue: { key: 'VCH-3' } }, 'VCH')).toBe(true);
});
test('job key is stable per issue and sequence', () => {
  expect(jobKey('VCH-3', 7)).toBe(jobKey('VCH-3', 7));
  expect(jobKey('VCH-3', 7)).not.toBe(jobKey('VCH-3', 8));
});
```

- [ ] **Step 5:** Run tests (FAIL), implement in `src/lib/events.ts`, run tests (PASS).
- [ ] **Step 6:** Commit: `git commit -am "feat: event filter and job keys"`.

### Task 5: Upload-to-comment chain (spike step 4)

**Files:**
- Create: `vouch/src/spike/onUpload.ts` (trigger handler)
- Create: `vouch/src/spike/checkWorker.ts` (queue consumer)
- Create: `vouch/src/lib/jsm.ts`
- Create: `vouch/src/lib/store.ts`
- Modify: `vouch/manifest.yml`, `vouch/src/frontend/portalPanel.tsx`

**Interfaces:**
- Consumes: `shouldHandle`, `jobKey` (Task 4); `extractPdfPages`, `looksScanned`, `classifyFile` (Task 3)
- Produces: `downloadAttachment(id: string): Promise<Uint8Array>`; `savePages(attachmentId: string, pages: string[]): Promise<void>` (keys `file:{attachmentId}:page:{n}`); `loadResult(issueKey: string): Promise<SpikeResult | undefined>`; `postCustomerComment(issueKey: string, text: string, route: 'servicedesk' | 'property'): Promise<{ ok: boolean; status: number }>`; `setStatus(issueKey: string, statusName: string): Promise<void>`; type `SpikeResult = { issueKey: string; files: { id: string; name: string; pages: number; scanned: boolean }[]; checkedAt: string }`

- [ ] **Step 1:** Manifest: triggers on `avi:jira:created:attachment` and `avi:jira:commented:issue` with `ignoreSelf: true`; a queue `vouch-checks` with consumer `checkWorker` (`timeoutSeconds: 900`, `memoryMB: 1024`). Add the scopes `forge lint` asks for.
- [ ] **Step 2:** `onUpload` calls `shouldHandle` with project key `VCH`, then pushes `{ issueKey, sequence }` to the queue.
- [ ] **Step 3:** `checkWorker`: list attachments on the issue, `classifyFile`, download via `api.asApp().requestJira(route\`/rest/api/3/attachment/content/${id}\`)` following the redirect, parse, `savePages`, store a `SpikeResult` under `result:{issueKey}`, call `setStatus(issueKey, 'Waiting for support')` (or the project's equivalent), then post one comment per route with the text "Vouch spike: read N pages from <file>." and log both HTTP statuses.
- [ ] **Step 4:** Panel loads `loadResult` for the request and lists each file with page count and scanned flag.
- [ ] **Step 5:** `forge deploy`. **[HUMAN]** As the portal customer, reply with `invoice-text.pdf`. Within 60 seconds expected: the panel shows the file with 2 pages; at least one Vouch comment is visible on the portal; `forge logs` shows both route statuses.
- [ ] **Step 6 [HUMAN]:** Record in `SPIKE-RESULTS.md`: which trigger fired, which comment route the customer can see, whether the status change worked.
- [ ] **Step 7:** Commit: `git commit -am "feat: upload trigger, worker, KVS pages and customer comment"`.

### Task 6: Rovo action as the user, and the same action over MCP (spike step 5)

**Files:**
- Create: `vouch/src/rovo/actions.ts`
- Modify: `vouch/manifest.yml`

**Interfaces:**
- Consumes: `loadResult` (Task 5)
- Produces: action `get-request-summary` with input `{ issueKey: string }`, handler `getRequestSummary`; returns `{ issueKey, files: number, pages: number }` or `{ error: 'not found or no access' }`

- [ ] **Step 1:** Manifest: `rovo:agent` "Vouch assistant" (prompt: answers questions about Vouch requests using its actions), `action` `get-request-summary`, `rovo:mcp` exposing `get-request-summary`.
- [ ] **Step 2:** `getRequestSummary` first calls `api.asUser().requestJira` on `/rest/api/3/issue/{issueKey}?fields=summary`; on non-200 it returns the error object without touching storage; otherwise returns counts from `loadResult`. No document text in the response.
- [ ] **Step 3:** `forge deploy`. **[HUMAN]** In Rovo chat on the demo site: "Use Vouch assistant: summarise VCH-1". Expected: file and page counts.
- [ ] **Step 4 [HUMAN]:** In Atlassian Administration, turn on the app's tools for external MCP clients. Connect an MCP client (for example `claude mcp add --transport http vouch https://mcp.atlassian.com/forge/<appId>` in a Claude Code session) and complete the OAuth consent. List tools, then call `get-request-summary` for `VCH-1`. Expected: same counts.
- [ ] **Step 5 [HUMAN]:** Negative check: ask for a request key in a project your test user can't see. Expected: `not found or no access`.
- [ ] **Step 6:** Record results in `SPIKE-RESULTS.md`; commit: `git commit -am "feat: rovo agent action as user, exposed over mcp"`.

### Task 7: Portal visibility through an organisation (spike step 6)

**Files:**
- Create: `vouch/src/lib/customers.ts`
- Modify: settings resolver in the panel module or a new project page (builder's choice)

**Interfaces:**
- Produces: `ensureCustomerSeesRequest(email: string, issueKey: string, orgName: string): Promise<{ customerAccountId: string; organizationId: string }>`

- [ ] **Step 1:** Implement with the JSM REST API (`/rest/servicedeskapi/...`): create the customer if missing, create or reuse the organisation, add the customer to it, add the organisation to the service desk and to the request. Check exact endpoints and scopes in the JSM REST docs; `forge lint` for scopes.
- [ ] **Step 2:** Expose it through a temporary admin-only button "Make <email> see VCH-2". `forge deploy`.
- [ ] **Step 3 [HUMAN]:** Use a brand-new email as the customer, press the button for a fresh request, log in to the portal. Expected: the request is listed.
- [ ] **Step 4:** Record results; commit: `git commit -am "feat: share requests with a customer through an organisation"`.

### Task 8: Spike results

**Files:**
- Modify: `SPIKE-RESULTS.md`

- [ ] **Step 1:** Fill the table below and send it to Claude (lead) before any further build work.

| Step | Pass/fail | Notes (route chosen, errors, timings) |
| --- | --- | --- |
| 1. Skeleton + panel + app.rovo + sharing | | |
| 2. unpdf bundles and runs in Forge | | |
| 3. Portal reply with attachment, no unwanted status change | | |
| 4. Event → download → per-page KVS → status → customer-visible comment | | |
| 5. asUser action in Rovo and over MCP, negative check | | |
| 6. Fresh customer sees request via organisation | | |
