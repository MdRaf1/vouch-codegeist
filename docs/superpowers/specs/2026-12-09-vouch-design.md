# Vouch — Codegeist 2026 design doc

Dec 9, 2026 · @Md. Rafi

## Summary

Vouch is a Forge app that turns Jira Service Management (JSM) into an audit evidence portal that checks every upload the moment it arrives. Auditors send document requests through the free customer portal. Vouch tests each file for the 3 reasons auditors send documents back (not linked to its request, no source data, incomplete) and bounces clear failures with a specific reason within seconds, leaving uncertain cases and acceptance to the auditor.

- **For:** internal audit, finance and compliance teams on Atlassian that run or coordinate audits; small and mid-size audit firms that want a client portal without new software.
- **Category:** Apps for Specialized Industries (audit and finance).
- **Bonus targets:** Best Agents (Rovo agent with actions) first; Best app with Atlassian MCP second, using the same actions as MCP tools. One submission can win at most one bonus.
- **Runs on Atlassian:** Vouch's code makes no external calls and uses no paid AI; the Rovo assistant runs on the site's own Rovo credits. If an admin turns on MCP tools, they return status data only (counts, request keys, owners), never document text or amounts.
- **Name:** Vouch is a working name. Auditors "vouch" a figure by tracing it to its source document.

## Why this problem, and why it can win

An audit assistant manager we interviewed estimates that about 1 in 4 client submissions needs rework, and audit teams track the chase in Excel and email. The figures below are that practitioner's estimates at a major Dhaka audit firm (quoted anonymously, with permission), not an industry-wide measured rate:

| Measure | Value |
| --- | --- |
| Document requests per audit | 75–100 (small client), 100–150 (mid-size), 150–200 (large) |
| Usable on first submission | About 75% |
| Top reasons for sending back | Not linked to the item it supports; no source data behind it; incomplete |
| Time spent chasing | About 4 hours a week |
| Fieldwork delay from late documents | 5–7 days last busy season |
| Tracking today | Excel and email; nothing updates in real time; follow-ups get lost |

By that estimate, that is roughly 20–50 rework loops per audit. A vendor survey points the same way: Suralink reports only 36% of client requests are right first time and 26% of engagements overrun ([Suralink survey](https://www.suralink.com/blog/audit-efficiency-by-the-numbers); sample size not stated).

**Audience.** Atlassian already markets JSM to finance teams ([finance service management template](https://www.atlassian.com/software/jira/templates/finance-service-management)). Portal customers need no paid seat, so clients and document owners join free. First buyers: internal audit, finance and compliance teams already on Atlassian. Second: small and mid-size audit firms. Big-4 firms are not the target; they run their own audit platforms.

**Why it can win** (Codegeist 2025 data, 308 of 312 entries):

- No 2025 entry handled client evidence requests. Marketplace audit-evidence apps snapshot internal Jira access and changes; none we found manages document requests sent to an external client.
- Compliance and audit entries won 3 of 20 times; [Compliant Workflows for Jira](https://devpost.com/software/compliant-workflows-for-jira) took 3rd in Specialized Industries.
- [2025 winners](https://www.atlassian.com/blog/development/meet-the-winners-of-codegeist-2025-atlassian-williams-racing-edition) shared a pattern: one concrete workflow, a named audience, a polished interface, and AI doing one clear job.
- Prescreening itself is not new: Suralink ships a [Document Prescreen Agent](https://www.suralink.com/technology/cloud-testing-suite-suralink) and a Data Vouching Agent. Vouch's novelty is the Atlassian-native implementation: JSM intake with free client seats, traceable rules, evidence mapped to each sample line, and no external calls.

## Goals, non-goals, anti-goals

The goal is 1st place in Specialized Industries, won by one working flow that a judge can run on their own site.

**Goals**

1. Win 1st place in Specialized Industries; at minimum, a podium or bonus prize.
2. A working end-to-end flow on any JSM site: import requests, portal upload, automatic check, bounce or accept, manager view.
3. Checks that explain themselves and are measured: every verdict cites what it found, and accuracy is reported on a labelled test set.
4. A judge can install, load a demo engagement in one click, and also test with their own files.
5. A video under 5 minutes that shows the whole flow live.

**Non-goals**

- Reading scanned documents (no OCR on Forge, and the $0 budget rules out paid AI). Vouch asks for text PDFs or original exports instead.
- Judging whether a supporting report is authentic or a population complete. Vouch checks presence and reconciliation; reliability stays the auditor's call.
- Workpapers, audit opinions, sampling methods, or replacing audit software.
- Confluence pages, Marketplace listing (review likely runs past Dec 22), Teamwork Graph, and Bitbucket or IT-change evidence. Vouch installs in JSM only.
- Views across many engagements, billing, and signature checks.

**Anti-goals** (failure even if it works)

- Vouch accepting evidence on the auditor's behalf. It pre-screens and bounces; a human auditor always signs off.
- Turning an extraction failure into a confident claim that evidence is missing.
- Accepted evidence changing after sign-off without reopening review.
- Client document text leaving Atlassian through Vouch, including over MCP.
- A hardcoded demo path that only works with the sample files.
- An AI model deciding pass or fail with no traceable reason.

## Approaches considered

Idea A (Vouch) was picked over two alternatives, and within it, rules in code decide pass or fail while AI only extracts fields.

**Idea level**

| Option | Strength | Main risk | Decision |
| --- | --- | --- | --- |
| A. Vouch: audit evidence requests on JSM with automatic checks | Empty space on Atlassian; insider knowledge; clear 60-second demo | Suralink already pre-checks uploads; scanned PDFs can't be read | **Picked** |
| B. IT change evidence from Jira and Bitbucket | Strong audience (SOX and SOC 2 owners) | One Forge app can't hold Jira and Bitbucket permissions together; demo sites have no code data; Vanta covers the core test | Backup; a Jira-only slice may become a later Vouch feature |
| C. Controls for AI agents in Jira | On Atlassian's 2026 agenda | About 60% already native or announced; agent actions often can't be told apart from the human's | Dropped |

**Build level**

| Choice | Options | Picked, and why |
| --- | --- | --- |
| Who decides pass or fail | An AI model judges the document; or rules in code decide | Rules in code. Auditors need reasons they can trace, and rules are testable and free. Parsers extract the fields; Rovo helps only when a person asks it to. |
| Where AI runs | Forge LLMs in the pipeline; Rovo; an external API | Rovo only: chat, follow-ups, and reading files the parsers can't, on the site's Rovo credits. Forge LLMs bill the developer per call, and the budget is $0. External APIs break "Runs on Atlassian". |
| Where requests live | Jira issues; JSM requests | JSM: free portal seats for clients, due-date SLAs, queues, and customer notifications built in. |
| How clients upload | Native portal reply with attachments; an upload control inside the Vouch panel | Native portal reply, on a Vouch workflow with no auto-transition on customer comments. A panel upload (UI Kit FilePicker, files under 3 MB) is the fallback if the spike fails. |
| Products | JSM only; JSM plus Confluence | JSM only. A project-page evidence register with CSV and printable export replaces Confluence: fewer install steps, and it avoids a reviewer-reported MCP setup bug for apps on both products. |
| Storage and UI | Forge SQL or key-value storage; Custom UI or UI Kit | Key-value storage and UI Kit everywhere, charts included: fewer moving parts for a first Forge app. |
| Bonus focus | Rovo agent; MCP; Teamwork Graph; Marketplace | Rovo agent first; MCP as a cheap add-on over status-only actions. Teamwork Graph and Marketplace skipped for risk. |

## Users, objects and the flow

Three people use Vouch, and every upload runs the same loop: check, then bounce or pass, until a human auditor signs off.

**Users**

| User | Atlassian role | What they do |
| --- | --- | --- |
| Auditor | JSM agent (licensed) | Imports requests, reviews checked evidence, signs off or overrides |
| Engagement manager | JSM agent (licensed) | Watches progress, chases owners, asks the Rovo agent |
| Document owner (client staff) | Portal customer (free) | Sees what is needed, uploads, gets instant feedback |

**Objects**

| Object | What it is | Key fields |
| --- | --- | --- |
| Engagement | One JSM service project per audit, e.g. "FY2026 audit — Acme Trading Ltd" | Entity name, period start and end, currency, amount tolerance |
| Request | One JSM request per line of the request list | Reference (PBC-001), audit area, request type (Sample, Schedule with source, Document), description, due date, owner, sample lines |
| Sample line | An item the auditor picked, S-01 to S-25 | Document number, date, amount, counterparty |
| File | A JSM attachment on the request, tracked by Vouch | Attachment ID, SHA-256 hash, active or withdrawn or deleted, per-page text excerpts, extracted fields, fields proposed by Rovo and who confirmed them |
| Check run | One per job; never edited (audit trail) | Active files and their hashes, request criteria, confirmed field edits, each check's verdict and reasons, rule version, sequence number, time |
| Evidence snapshot | What the auditor accepted | The accepted check run, who, when. Any later upload, withdrawal or deletion reopens review. |
| Override | An auditor accepting despite a failed check | Who, when, written reason |

**Statuses:** Requested, Submitted, Needs changes, Ready for review, Accepted. Overdue is an SLA flag, not a status. Submitted means the owner pressed "Submit for review" on the portal panel; uploads before that only refresh a live checklist. A Vouch workflow stops customer comments from changing the status on their own. An owner can withdraw a wrong file: it stays visible to the auditor (and in JSM's own activity) but the checks ignore it. If a Jira attachment is deleted, Vouch keeps its hash and excerpts, marks it deleted, and reopens review if it was part of an accepted snapshot.

**The flow**

1. The auditor imports the request list; Vouch creates the requests, and JSM notifies each owner.
2. The owner attaches files with a portal reply. Each upload refreshes a live checklist on the portal panel (matched, still missing, files that match nothing), with no status change.
3. The owner presses "Submit for review". Vouch runs all checks on the active files.
4. Any proven failure: one public comment lists every reason, the portal panel shows the same, and the status becomes Needs changes. The owner withdraws wrong files, uploads the right ones and submits again (back to step 3).
5. No failures: the status becomes Ready for review, green if every check passed, amber "Manual verification required" if any check needs review.
6. The auditor accepts (freezing that evidence snapshot), sends it back with a note, or overrides a failed check with a reason.
7. Accepted evidence appears in the evidence register, with CSV and printable exports. Any later change to the evidence reopens review.

&#91;embedded content: Vouch request flow · 1 check loop, human sign-off\]

A failed check sends the request back to the owner with its reasons; only a human auditor moves it to Accepted.

## The 3 checks

Each submit runs the checks that fit its request type, one per reason auditors send documents back. Every check returns pass (green), fail (bounced to the client) or needs-review (amber "Manual verification required", for the auditor), with the evidence it used (file, page, row). Vouch bounces only what it can prove; anything uncertain goes to the auditor.

| Request type | Example request | Checks run |
| --- | --- | --- |
| Sample | Sales invoices for sample items S-01 to S-25 | Linked, Complete |
| Schedule with source | Trade receivables ageing at 31 Dec 2026, with the system report | Source-backed, Complete, Linked |
| Document | Bank statement for account ending 4471, December 2026 | Complete, Linked |

**Uncertainty rule.** If any active file couldn't be classified, Complete does not call a line missing: unmatched lines show "Not found yet: 1 file couldn't be read" as needs-review. Errors proven independently, such as two documents for one line or a different amount, can still bounce.

**1. Linked: each file points to a specific request line**

- Sample: match each document (or each page group in a merged PDF) to a sample line by document number first, then by amount and date. One document covers one line.
- Document: the entity name and the account or reference in the request appear in the file.
- Bounces on: two different documents claiming the same line; a document that matches a line by number but shows a different amount or date; for Document requests, a different entity name or account found in the file. A name or account that simply isn't found is needs-review, not a bounce.
- Amount or date differences ask the client to fix or explain, and the auditor sees the same flag (confirmed with the audit insider). Example: "INV-1088 shows 45,200.00, but the ledger records 54,200.00 for S-11. Upload the correct invoice or explain the difference." The client can answer with a portal comment instead of a new file; the auditor judges it.
- Warns, never bounces: a file that matches no line. Example: "scan\_03.pdf doesn't match any requested item. Withdraw it if it was uploaded by mistake."

**2. Source-backed: supporting report present; totals and required metadata reconcile**

- Needs at least 2 files: the schedule (XLSX or CSV) and the supporting report (PDF or CSV export).
- The report shows a report name, a run date and the as-at date.
- The schedule's grand total equals the report's total. If the request gives a trial balance figure, both must equal it.
- This establishes presence and reconciliation only. Whether the report is authentic or the population complete stays the auditor's judgement.
- Example message: "This schedule has no supporting report. Attach the system report it was built from, showing the report name and run date."

**3. Complete: nothing is missing**

- Sample: every sample line has a matched document, subject to the uncertainty rule. Example: "22 of 25 received. Missing: S-07, S-14, S-19."
- Document: dates cover the whole requested period, page numbers have no gaps, and a monthly series has every month. Example: "Statement covers 1–30 Nov; the request asks for 1–31 Dec 2026."
- Schedule: no blank amounts. A row-count difference from the report is needs-review, not a bounce, because ERP reports wrap lines and repeat headers.

**File handling**

- Supported: text PDF, XLSX, CSV, TXT. A PDF page with too few meaningful words and numbers counts as a scan, even if it carries a watermark such as "Scanned by CamScanner". It gets: "This PDF is a scan. Upload the original export or a text-searchable PDF."
- Extraction uses parsers and patterns only, with no paid AI. A field that can't be read makes the check needs-review. The auditor can ask the Rovo assistant to read the file and propose the field, then confirm it in the auditor panel; the checks re-run.
- Checks run across all active files on the request; withdrawn files are kept but ignored. A merged PDF is split by page and pages with the same document number are grouped. A page with no document number joins the previous page when it reads "Page 2 of 2" or has no header; otherwise it is needs-review. Evidence cites the page.

**Verdict to action**

| Situation | Status | What the client sees |
| --- | --- | --- |
| An upload arrives | Unchanged | The live checklist refreshes: matched, still missing, warnings. |
| Submit for review, all checks pass | Ready for review (green) | A green checklist |
| Submit for review, any check fails | Needs changes | One public comment listing every proven reason, numbered, each with its fix; the same list on the panel |
| Submit for review, some checks need review, none fail | Ready for review (amber: Manual verification required) | "Submitted. Some items need a manual check by the auditor." |
| A matched document disagrees with the recorded amount or date | Needs changes, flagged for the auditor | A request to upload the correct document or explain the difference |
| The evidence changes after acceptance | Ready for review again | The updated checklist |
| The due date passes with no submit | Overdue flag | A reminder listing what is still missing |

## Architecture on Forge

Everything runs on Atlassian: Forge functions, Forge storage and Rovo, with no external calls and no paid AI. Confirm exact module names against the [Forge manifest reference](https://developer.atlassian.com/platform/forge/manifest-reference/) during the spike.

**Modules**

| Purpose | Forge module or library |
| --- | --- |
| React to uploads | Triggers on `avi:jira:created:attachment` and `avi:jira:commented:issue` (portal uploads arrive as replies), plus a scheduled sweep every 5 minutes |
| Run checks | Queue consumer function, timeout 900 s, memory 1,024 MB ([limits](https://developer.atlassian.com/platform/forge/limits-invocation/)) |
| Client view | `jiraServiceManagement:portalRequestDetail` with `unlicensedAccess: [customer]` ([module](https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-service-management-portal-request-detail/)) |
| Auditor view | Issue panel on the request |
| Dashboard, evidence register, import, settings | Project page in the JSM project, with tabs |
| Chat agent | `rovo:agent` with `action` modules; `app.rovo` metadata from day 1 (required for deploys from Jan 5, 2027) |
| MCP tools | `rovo:mcp` over `getEngagementStatus` and `listBlockers` only ([module](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp/)) |
| Field extraction | unpdf (a serverless PDF.js build; plain pdfjs-dist is reported to fail in serverless Node) and SheetJS in the worker; no `llm` module |
| Data | Forge key-value storage (`@forge/kvs`); text stored per page, each value under the 240 KiB limit |
| UI | UI Kit (`@forge/react`) everywhere, including charts and tables |

**Check pipeline (per upload)**

1. An upload event, or a "Submit for review" press, enqueues the issue key with a new sequence number. Events for the same request within 30 seconds are grouped into one job. Ignore the app's own events.
2. The worker loads the request's settings, sample lines and active files, then downloads any file not yet parsed with `requestJira` on `/rest/api/3/attachment/content/{id}`, following the redirect.
3. Parse with unpdf (PDF, per page) and SheetJS (XLSX, CSV); compute a SHA-256 hash; store per-page text and extracted fields in key-value storage, keyed by attachment ID.
4. Extract fields with patterns and table parsing: document numbers, dates, amounts, totals, report names, run dates, page numbers. Anything unread is marked needs-review.
5. Run the checks for the request type across all active files, applying the uncertainty rule.
6. Save the check run. A job older than the latest saved run (by sequence number) is discarded, so a stale job never overwrites a newer result. Always refresh the portal checklist. On a submit only: post one customer-visible comment and set the status.
7. Comment route: JSM's request comment endpoint (`/rest/servicedeskapi/request/{key}/comment` with `public: true`) if it works for the app on day 1; otherwise a Jira comment with the `sd.public.comment` property.
8. Idempotent: the same files and the same trigger give the same result and never a duplicate comment.

The Submit button calls the app directly, so the bounce does not depend on the attachment event firing for portal uploads.

**Rovo agent: "Vouch assistant"**

Every action runs as the calling user (`asUser`) and checks that the user can see the JSM project or request before returning stored data. Actions (read-only unless marked):

- `getEngagementStatus`: counts by status, audit area and owner; first-time-right rate. Also exposed over MCP.
- `listBlockers`: overdue items, requests bounced 2 or more times, oldest open items. Also exposed over MCP.
- `explainRequest(key)`: the last check run, its reasons and files. Rovo only, because reasons can quote amounts.
- `draftFollowUp(owner)`: a polite chase message listing that owner's open items. It returns text; a human sends it.
- `readFileText(key, file, pageStart, pageEnd)`: stored text of a file the parsers couldn't fully read, at most about 6,000 characters per call. Rovo only.
- `proposeFields(key, file, fields)` (writes): stores fields as proposed by Rovo. They count only after an auditor confirms them in the auditor panel; confirming queues a background re-check, because actions time out at 55 seconds. Rovo only.

Example prompts: "What's blocking fieldwork?", "Who should I chase today?", "Why was PBC-014 sent back?"

**Guards**

- No paid AI anywhere: no `llm` module and no external calls, so the developer pays nothing beyond Forge's free monthly allowances. Check the usage page weekly.
- Retries with backoff when Jira returns 429 (rate limited).
- Every resolver and action checks the caller's access to the request or project before reading stored data; app-level permissions are never a shortcut ([shared responsibility model](https://developer.atlassian.com/platform/forge/shared-responsibility-model/)).
- Negative tests before the dashboard is built: customer A can't read customer B's request through the portal panel; a user without access to an engagement gets nothing from it through Rovo or MCP; MCP responses contain no document text or amounts.

## Screens

Five screens cover the flow; every bounce message names the fix, not just the fault.

| Screen | Who | What it shows |
| --- | --- | --- |
| Portal panel | Document owner | The request, a checklist of what is needed (per sample line or required file), each check's result with reasons, when it was last checked, a Withdraw button per file, and a Submit for review button. Plain language, no audit jargon. |
| Auditor panel | Auditor | Evidence grid (sample line, matched file, amount, status), each check with its evidence (file, page), past check runs, flags for amount or date differences, withdrawn files, fields proposed by Rovo with a Confirm button, and Accept, Send back with a note, and Override-with-reason buttons |
| Dashboard | Engagement manager | Progress by audit area (requested, submitted, needs changes, ready, accepted), first-time-right rate, overdue by owner, top bounce reasons, ageing |
| Import | Auditor | Upload a CSV or XLSX request list, map columns, preview, create requests with owners, due dates and sample lines; a downloadable template |
| Evidence register | Auditor, reviewer | A project-page tab: requests, files with hashes, check verdicts, which snapshot was accepted, by whom and when; CSV download and a printable pack |

Design rules: Atlassian Design System components (UI Kit everywhere, including its charts; no Custom UI). Status lozenges look the same on every screen.

Portal panel sketch:

```text
Vouch check · PBC-014 Sales invoices (sample S-01 to S-25)
22 of 25 matched. Still needed: S-07, S-14, S-19
! scan_03.pdf doesn't match any requested item      [Withdraw]
✓ All files are readable
[Submit for review]                          Last checked 2 min ago
```

## Demo data, evaluation and the judge's path

A judge loads a fictional engagement in one click, then tests with the provided files or their own; accuracy is measured on 80 labelled cases.

**Demo engagement: "FY2026 audit — Acme Trading Ltd" (fictional)**

- 30–40 requests across 6 audit areas (cash, revenue, receivables, payables, payroll, fixed assets), pre-seeded in mixed states (Requested, Needs changes, Ready for review, Accepted, Overdue) so the dashboard and the agent have data on first open.
- The loader asks for a test customer email. It creates that portal customer if needed and adds it to an "Acme Trading" organisation shared on every demo request, so the customer sees them on the portal.
- Trial balance figures for tie-outs.
- Generated files: 25 sales invoices (text PDF), a receivables ageing schedule (XLSX) with its matching system report (PDF), and bank statements (PDF).
- Deliberately flawed versions: missing invoices, a stray file, an amount mismatch, a schedule without its report, totals that don't agree, a wrong period, a scanned image PDF, and one unfamiliar layout the parsers can't read (for the Rovo rescue).
- A script in the repo generates every file, so the set is reproducible. Judges download a zip of good and bad files.

**Evaluation set** (results go in the README and the video)

- 80 labelled cases: about 50 with one known defect from the 3 reasons, about 30 clean.
- Report three numbers separately: defects caught automatically, false bounces on clean files, and needs-review (abstentions). Needs-review is not a defect caught.
- Targets: 0 false bounces on clean files and at least 90% of defects caught automatically. Publish the real numbers, including the needs-review rate, whatever they are.
- Held-out layouts: measure extraction and matching on invoice layouts the parsers were not built against (public sample invoices from other tools), reported apart from the generator's layouts. Include one merged PDF with a two-page invoice.
- The same rules code runs in an offline Node test harness and in Forge.
- The audit insider reviews 10 bounce messages for wording an auditor would actually use.

**Judge's path** (goes in the submission's testing instructions)

1. Install via the link on a site with JSM and Rovo (a `forge site provision` demo site works); approve the permissions.
2. Open Vouch settings, enter a test customer email and press "Load demo engagement" (about 1 minute).
3. Log in to the portal as that customer. Reply to a request with files from the zip and press Submit for review; see the bounce. Withdraw the wrong file, upload the right ones, submit again and see it pass. Any text invoice works too if its request lists matching sample lines; an unfamiliar layout lands in needs-review.
4. In Rovo, ask "What's blocking fieldwork?", then ask it to read the unreadable invoice on its request. Confirm the proposed fields in the auditor panel and watch the item turn green.
5. Optional: turn on the app's MCP tools and query engagement status from an MCP client.

## Constraints, risks and the day-1 spike

The whole plan rests on one chain (portal upload, event, parse, public reply), so day 1 proves that chain before anything else is built.

**Constraints**

- Deadline: Dec 22, 2026, 12:00 pm Pacific (Dec 23, 2:00 am in Dhaka). Aim to submit on Dec 21.
- One person with AI coding agents, new to Forge, on the free Codegeist demo site (90 days; includes JSM, Confluence and Rovo; see the [resources page](https://codegeist2026.devpost.com/resources)).
- Forge limits: background functions up to 900 s and 1,024 MB; 5 MB per invocation payload; 25 s for UI calls.
- Budget is $0: no Forge LLMs (billed to the developer per call, no free allowance) and no paid services. Stay inside Forge's free monthly allowances.
- The install link must keep working through judging (Jan 5 to Feb 3, 2027).

**Risks**

| Risk | Likelihood | Fallback |
| --- | --- | --- |
| The attachment event doesn't fire for portal uploads | Medium | Comment trigger and a scheduled sweep; Submit calls the app directly |
| Customer comments change the status or spam notifications | Medium | Vouch workflow with no transition on customer comments; notification scheme checked on day 1 |
| The app can't post customer-visible comments | Low to medium | Second comment route; the portal panel shows results anyway |
| The PDF library fails to bundle in Forge | Low | unpdf (serverless build); lead the demo with XLSX and CSV |
| Parsers miss fields on unfamiliar layouts | Medium | Needs-review instead of a bounce; Rovo proposes, the auditor confirms |
| A portal customer can't see the demo requests | High if unhandled | The loader adds the test customer through a shared organisation |
| MCP tool exposure fails on a judge's site | Medium | JSM-only install; MCP stays an extra, never in the core demo path |
| Rovo credits throttled on the demo site | Low to medium | Same data on the dashboard; record the video early |
| Scope creep | High | Proof gates and the cut list |

**Day-1 spike (about 4–6 hours; must pass first)**

1. Provision the demo site; deploy with `app.rovo` metadata, sharing turned on, and portal customer access in the manifest.
2. Bundle unpdf in a function with 1,024 MB of memory and deploy cleanly.
3. As a real portal customer, attach a text PDF with a portal reply; confirm the status does not change on its own.
4. Confirm the chain: the event fires, the worker downloads the bytes (following the redirect), stores per-page text in key-value storage, sets the status, and posts a comment the portal customer can see. Test both comment routes.
5. Call one `asUser` action in Rovo chat and the same action over MCP (list the tools, call one).
6. Add a freshly created portal customer to a request through an organisation, the way the loader will, and confirm the customer sees it on the portal.

If any step fails after its fallback, stop and re-plan before building more.

**Gate 2 (end of Dec 13):** a portal customer submits a supported invoice layout Vouch has never seen; Vouch separates a real mismatch from extraction uncertainty; the auditor accepts the corrected evidence. If gate 2 fails, apply the cut list that day rather than waiting for days to slip.

## Schedule and submission checklist

Build runs Dec 10–19, Dec 20 is for the video and write-up, submission is Dec 21, and Dec 22 is buffer only. Tick items off as they land.

**Daily plan**

- [ ] Dec 10: all 6 day-1 spike steps pass
- [ ] Dec 11: data model in key-value storage, engagement settings, request import (CSV and XLSX); demo loader with test customer and organisation; start the file generator (3 layouts plus a held-out set)
- [ ] Dec 12–13: parsers (unpdf, SheetJS, merged PDFs), extraction, Linked and Complete checks with the uncertainty rule; event grouping and sequence numbers. Gate 2 by the end of Dec 13.
- [ ] Dec 14: Source-backed and Document checks; test harness with the first 40 cases, held-out layouts reported separately
- [ ] Dec 15: portal panel (live checklist, Withdraw, Submit for review); Vouch workflow; public comments and status changes
- [ ] Dec 16: Rovo agent and actions, including `readFileText` and `proposeFields` (main bonus target); auditor panel (Accept with snapshot, Send back, Override, Confirm fields)
- [ ] Dec 17: dashboard; evidence register with CSV and printable export; permission negative tests
- [ ] Dec 18: `rovo:mcp` over the status-only actions; review reopens when accepted evidence changes; full run of all 80 test cases
- [ ] Dec 19: install on a second site (the forum's install-swap thread), fix, polish; insider reviews the bounce messages
- [ ] Dec 20: record the video; write the Devpost text and testing instructions
- [ ] Dec 21: submit
- [ ] Dec 22: buffer only (deadline 12:00 pm Pacific)

**Cut list if behind** (cut in this order): MCP tools, then the printable pack (keep the CSV), then Document request checks, then dashboard charts (keep the counts). The proof gates and permission tests are never cut.

**Submission checklist**

- [ ] Install link tested on a second site
- [ ] Public YouTube video, under 5 minutes
- [ ] Category: Apps for Specialized Industries
- [ ] Bonus prizes selected: Best Agents and Best app with Atlassian MCP
- [ ] Testing instructions (requires JSM and Rovo; how to add a test customer; where the sample files are)
- [ ] Explanation of how the app meets the Forge requirement
- [ ] Repo link and README with the evaluation results

## Video plan

The video runs about 4:30 and shows the real app working live, with the bounce in seconds as its centre.

| Time | Scene |
| --- | --- |
| 0:00–0:35 | The problem: "An auditor we interviewed estimates 1 in 4 submissions needs rework"; the insider's estimates on screen as an anonymous quote; Excel and email chaos |
| 0:35–1:05 | The auditor imports the request list; requests appear; the client gets the portal notification |
| 1:05–2:15 | The client uploads a merged PDF of invoices with 3 missing, plus 1 stray scan, and presses Submit; the bounce arrives in seconds with exact reasons. A schedule without its source is bounced too. |
| 2:15–2:50 | The client withdraws the stray scan, uploads the 3 missing invoices and the source report, and submits; checks pass; the auditor sees the evidence grid and signs off |
| 2:50–3:30 | Rovo reads an unfamiliar invoice, the auditor confirms its fields, the item turns green; then "What's blocking fieldwork?" on the dashboard data and a drafted follow-up |
| 3:30–3:55 | The evidence register and its export; an MCP status query from an AI client (status only, no document text) |
| 3:55–4:30 | Accuracy on 80 labelled cases, with held-out layouts and needs-review shown separately; no external calls; who it's for; close |

Rules: live footage; no slide on screen longer than 5 seconds; captions on; voice-over (an AI voice is fine); show both bonus features explicitly.

## Decisions, open questions and sources

The product shape is fixed; implementation details are the builder's call within the rules above.

**Decided**

- The idea, category, bonus order, and a JSM-only install (no Confluence).
- The 3 checks (from the insider's top 3 reasons), decided by rules; Source-backed claims presence and reconciliation only.
- Vouch bounces only proven failures. The uncertainty rule stops an unread file from becoming a "missing" claim, and needs-review shows amber, never green.
- Checks run silently on every upload; bounces happen only when the owner presses Submit for review. Clients upload with native portal replies on a Vouch workflow.
- A matched document with a different amount or date is bounced to the client to fix or explain, and flagged to the auditor (confirmed with the audit insider).
- Acceptance freezes an evidence snapshot; any later change reopens review; stale jobs can't overwrite newer results.
- No paid AI and a $0 budget. Parsers extract fields; Rovo proposes fields for unreadable files and an auditor confirms them.
- Every action runs as the user with an explicit access check; MCP returns status only.
- Key-value storage and UI Kit everywhere.
- A human auditor always signs off; Vouch never accepts on their behalf.
- Full scope and the daily schedule stand, gated by the day-1 spike and gate 2.

**Left to the builder**

- Extraction patterns; amount tolerance; the scan-detection threshold; continuation rules for merged PDFs.
- The JSM project template, workflow and status names (keep their meaning).
- Key layout in key-value storage.

**Open questions**

- Keep "Vouch" as the final name, or choose another before the video? Not blocking.

**Sources**

- [Codegeist 2026 overview](https://codegeist2026.devpost.com) and [rules](https://codegeist2026.devpost.com/rules)
- [Codegeist 2025 winners](https://www.atlassian.com/blog/development/meet-the-winners-of-codegeist-2025-atlassian-williams-racing-edition) and [2025 gallery](https://codegeistxawr.devpost.com/project-gallery)
- [Judges' sites have Rovo, Teamwork Graph and Forge LLMs](https://codegeist2026.devpost.com/forum_topics/45901-will-judges-test-environments-have-rovo-enabled)
- [Suralink survey](https://www.suralink.com/blog/audit-efficiency-by-the-numbers), [Suralink Cloud Testing Suite](https://www.suralink.com/technology/cloud-testing-suite-suralink) and [Document Prescreen Agent](https://www.suralink.com/document-prescreen-agent)
- [JSM finance service management template](https://www.atlassian.com/software/jira/templates/finance-service-management)
- [Forge events (Jira)](https://developer.atlassian.com/platform/forge/events-reference/jira/), [invocation limits](https://developer.atlassian.com/platform/forge/limits-invocation/), [portal request detail module](https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-service-management-portal-request-detail/)
- [Access for unlicensed users](https://developer.atlassian.com/platform/forge/access-to-forge-apps-for-unlicensed-users/) and [shared responsibility model](https://developer.atlassian.com/platform/forge/shared-responsibility-model/)
- [Forge LLM pricing](https://developer.atlassian.com/platform/forge/runtime-reference/forge-llms-api-pricing/)
- [rovo:mcp module](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp/) and [Rovo agent hello world](https://developer.atlassian.com/platform/forge/build-a-hello-world-rovo-agent/)
