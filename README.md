# Vouch

Vouch is an Atlassian Forge app for Jira Service Management that checks audit evidence uploads against each PBC request before an auditor opens them. When a file has a defect—a wrong amount, a missing sample item, a short statement period, or a schedule without its backing report—Vouch sends it back on the client portal with a specific reason and holds only clean uploads for auditor review.

## The problem

During statutory audits, clients upload PBC (Prepared by Client) evidence through portals, email, and shared folders, and audit teams spend fieldwork chasing incomplete schedules, wrong-period statements, and mismatched invoices. Catching mechanical defects days later turns simple document collection into repeated back-and-forth that stalls fieldwork.

> An audit assistant manager at a major Dhaka audit firm told us that 85 to 95% of client documents are usable the first time, depending on the client's size, and that his team spends about 4 hours a week chasing documents. Last season, late documents delayed fieldwork by up to a week.

On a 200-item request list, that still means 10 to 30 items sent back, each one found by hand today.

---

## The 3 checks

Every upload is evaluated by deterministic rules across three checks:

1. **Linked to the request** — Verifies that the uploaded document matches the specific request (invoice amounts and dates against sample lines, statement account number and entity name, or schedule and report totals and as-at dates against the trial balance).
   - Example message: `INV-1042 shows 14,500.00, but the ledger records 14,200.00 for S-04. Upload the correct invoice or explain the difference in a reply.`

2. **Complete** — Verifies that nothing requested is missing (all sample items received, full statement period covered, no missing pages or months, and no blank amount rows).
   - Example message: `3 of 5 received. Missing: S-02, S-05. Upload the invoices for these items.`

3. **Source-backed** — Verifies that schedules are accompanied by the underlying system report they were built from, with matching totals and a readable run date.
   - Example message: `This schedule has no supporting report. Attach the system report it was built from, showing the report name and run date.`

---

## Rovo assistant

Vouch includes a **Vouch assistant** Rovo agent backed by six actions:

| Action | Verb | What it does |
| --- | --- | --- |
| `get-engagement-status` | `GET` | Return engagement-wide request counts by status, area, and owner, overdue count, first-time-right rate, and top rejection reasons. |
| `list-blockers` | `GET` | List overdue requests, requests bounced twice or more, and the oldest open requests for an engagement. |
| `explain-request` | `GET` | Explain the latest check results, reasons, uploaded files, and pending proposals for a single Vouch request. |
| `draft-follow-up` | `GET` | Draft a plain-text follow-up note for an owner's open audit requests, or list owners with open items if no owner is given. |
| `read-file-text` | `GET` | Read stored text pages for an uploaded file on a Vouch request (PDF, spreadsheet CSV pages, or text), capped at 6,000 characters per call. |
| `propose-fields` | `UPDATE` | Propose extracted fields for an uploaded file on a Vouch request for an auditor to review and confirm in the Vouch evidence panel. |

Vouch decides pass and fail with deterministic rules—the assistant never accepts, sends back, or overrides a request. When the deterministic parser cannot read a field (for example, an invoice amount written only in words), the assistant can read the stored text and propose fields, but **proposed fields count only after an auditor confirms them in the Vouch evidence panel**.

---

## MCP

Vouch exposes two status-only tools over Atlassian's Forge MCP server (`rovo:mcp`):

- `get-engagement-status`
- `list-blockers`

Both tools are read-only and return engagement progress and blockers without exposing uploaded file contents.

### How to enable

1. As an Organization Admin, go to `admin.atlassian.com` → **Apps** → **Sites** → `{site}` → **Connected apps** → **Vouch** → **Details** → **Tools**.
2. Turn on **Expose tools to MCP-compatible apps**.
3. Connect your MCP-compatible client to:
   ```
   https://mcp.atlassian.com/forge/11c2cd48-bf0d-4ff6-a626-576877a3d357
   ```

---

## Skills

Vouch ships two agent skills in `vouch/skills/`:

- **[vouch-engagement-status](./vouch/skills/vouch-engagement-status/SKILL.md)** — Check engagement progress, overdue or repeatedly bounced blockers, and chase drafts. Works in Rovo Chat and with any MCP client connected to Vouch's MCP endpoint.
- **[vouch-evidence-rescue](./vouch/skills/vouch-evidence-rescue/SKILL.md)** — Inspect requests needing manual check, read stored file text, and propose extracted fields for an auditor to confirm.

---

## Judge path

Follow **[TESTING.md](./TESTING.md)** for a step-by-step walkthrough covering:

1. Installing Vouch on a Jira Service Management site.
2. Loading the 36-request demo engagement (with pre-seeded states across 6 audit areas).
3. Testing the client portal check-and-bounce flow using `demo-files/vouch-demo-files.zip`.
4. Testing the Rovo assistant rescue flow on `PBC-021` (words-only invoice amount).
5. Optionally connecting an MCP client to query live engagement status and blockers.

---

## Evaluation

Every number below comes from `npm run eval`, which runs the same checks code that runs in Forge.

### Development set

`vouch/eval/cases`: 131 labelled cases written alongside the rules (70 with one planted defect, 61 clean).

```text
Defects caught automatically: 70/70 (100%)
False bounces on clean files: 0/61
Needs-review (abstentions): 13/131 (10%)
```

These cases shaped the rules. They show the rules work as designed, not how well they generalise.

### Sealed held-out rounds

The lead generated six rounds of 30–40 cases (220 in total). They use invoice, schedule and bank-statement layouts the parsers were not built against: lakh grouping, "/=" amounts, credit notes, merged PDFs, prior-year comparative columns, '000 schedules, split statements, columnar statement headers, foreign-currency invoices and more. The builder never saw these files. Each round ran once on the code as it stood. The failure classes it exposed were then fixed with new fixtures of the builder's own, and the next round used new layouts.

| Round | Cases | Defects caught | Clean files bounced | Sent to manual review |
|---|---|---|---|---|
| 1 | 30 | 6/16 (38%) | 0/14 | 19/30 (63%) |
| 2 | 30 | 13/16 (81%) | 0/14 | 5/30 (17%) |
| 3 | 30 | 10/15 (67%) | 1/15 | 8/30 (27%) |
| 4 | 40 | 18/20 (90%) | 3/20 | 4/40 (10%) |
| 5 | 40 | 14/20 (70%) | 2/20 | 5/40 (13%) |
| **6 (final)** | **40** | **12/20 (60%)** | **1/20** | **13/40 (33%)** |

**Round 6 is our honest estimate for layouts Vouch has never seen.** About 60% of planted defects were bounced automatically, a third of submissions went to the auditor's manual check, and 1 clean file in 20 was wrongly bounced. That file was a US-dollar invoice checked against a taka ledger amount; foreign-currency documents now go to review.

Re-run on the submitted code (these rounds are no longer held out, because their failures were fixed):
- rounds 1–5: every defect caught, 0 false bounces, 0% manual review
- round 6: 17/20 caught, 0/20 false bounces, 4/40 manual review

The rounds shaped the design. Vouch now refuses to bounce when its own reading is uncertain: an ambiguous amount column, a schedule total it had to infer, a difference of exactly ×1,000, a document in another currency, a page marker it can't place. Those go to the auditor instead. "Manual review" is never counted as a defect caught.

Reproduce the development set: `cd vouch && npm run eval -- --dir eval/cases`

Reproduce the held-out rounds: `cd vouch && npm run eval -- --dir eval/heldout/round6` (any round 1–6; first-run results are in `eval/heldout/as-measured/`).
---

## Architecture

- **Runs on Atlassian:** Built natively on Atlassian Forge (Node.js 24 runtime, UI Kit panels for the JSM customer portal, Jira issue view, Jira project page, and Jira admin setup page).
- **No external calls:** Vouch makes no outbound HTTP requests to third-party services.
- **No `llm` module:** All file checks and pass/fail decisions run in deterministic TypeScript rules; Rovo chat and MCP access use Forge's native `rovo:agent` and `rovo:mcp` modules.
- **Data in Forge storage:** Extracted page text, SHA-256 file hashes, check results, pending field proposals, and auditor acceptance records are stored in Forge app storage (`storage:app`) on the customer's Atlassian site.

---

## Limits

- **What Vouch doesn't judge:** Vouch does not judge **authenticity** (whether a document is genuine, forged, or altered) or **sufficiency** (whether the evidence is sufficient audit proof for a given assertion). Auditors remain responsible for accepting or rejecting every request.
- **Supported files:** Text-searchable PDFs (`.pdf`), spreadsheets (`.xlsx`, `.xls`, `.ods`, `.csv`), and plain text files (`.txt`). Unsupported file types are flagged for manual review rather than silently passed.
- **Scans:** Vouch does not perform OCR. Image-only or scanned PDFs without embedded text are detected as scans and flagged for manual check with a notice asking for the original system export or a text-searchable PDF.

---

## Licence

MIT
