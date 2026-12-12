---
name: vouch-evidence-rescue
description: Inspect a Vouch audit request with unreadable or unverified evidence, read stored file text, and propose extracted fields for an auditor to confirm.
license: MIT
allowed-tools: explain-request read-file-text propose-fields
---

# Vouch evidence rescue

Use this skill when a Vouch request is in **Manual check needed**, a check reports an unread field (for example an invoice amount written only in words, an unreadable date, or an unparsed statement period), or an auditor asks to inspect a request's check reasons and propose fields from an uploaded file.

## The read → propose → auditor confirms flow

1. **Explain the request:** Call `explain-request` (passing `request` such as `PBC-021` or `ACME-21`, or omit to infer from the current issue).
   - Check `statusLabel`, `checks` (verdicts and `reasons`), `files` (`name`, `state`, `kind`), and pending `proposals`.
   - Identify the active file that has an unread field. Skip `withdrawn` or `deleted` files.
2. **Read the file text:** Call `read-file-text` with `request` and `file` (exact active file name from `explain-request`).
   - Output is capped at 6,000 characters per call. If `truncated: true` and `nextPage` is returned, call `read-file-text` again with `fromPage: nextPage` until you have the pages you need.
   - If `pages` is empty (for example a scanned image PDF with no embedded text), do not guess—tell the auditor the file has no stored text and ask the client for a text-searchable PDF or original export.
3. **Propose fields:** Call `propose-fields` with `request`, `file`, and `fields` (a JSON object string using only the allowed field names for the request kind below).
   - Only propose values you directly read from the stored file text. Never guess or copy ledger values if the document does not state them.
4. **Hand off to the auditor:** Show the proposed values using the returned `display` formatting (never raw ISO dates) and tell the auditor to review and click **Confirm** in the **Vouch evidence** panel.

## Allowed field names per request kind

Pass `fields` as a JSON object string containing only keys valid for the request's kind:

- **`sample`** (invoices, bills, receipts):
  - `docNumber` (string, e.g. `"INV-2026-001"`)
  - `date` (date string, e.g. `"2026-07-15"`)
  - `amount` (numeric string or number, e.g. `"125000.00"`)
  - `line` (optional sample line ID, e.g. `"P-22"`)
- **`schedule`** (schedules and backing system reports):
  - `role` (`"schedule"` or `"report"`)
  - `total` (numeric string or number, e.g. `"12500.00"`)
  - `asAt` (date string, e.g. `"2026-12-31"`)
  - `runDate` (date string, e.g. `"2027-01-05"`)
  - `reportName` (string, e.g. `"Accounts Receivable Ageing Report"`)
- **`document`** (bank statements, filings, period documents):
  - `entityName` (string, e.g. `"Acme Trading Ltd"`)
  - `accountRef` (string, e.g. `"****4471"`)
  - `periodStart` (date string, e.g. `"2026-12-01"`)
  - `periodEnd` (date string, e.g. `"2026-12-31"`)

## Rules

- **Never accept, send back, or override:** Vouch decides pass and fail with deterministic rules, and only an auditor can accept, send back, or override a request in the **Vouch evidence** panel.
- **Proposed fields don't count until confirmed:** Always state clearly that proposed fields are saved as a pending proposal and do not affect check results until an auditor confirms them in the **Vouch evidence** panel.
- **Never invent values:** Quote only what appears in `explain-request` and `read-file-text`. If a tool returns `{ error }`, report the error and what the user can do next.
- **Display format:** Show statuses with `statusLabel` and dates/amounts with display fields (`dueDisplay`, `lastCheckedDisplay`, `display.*`). Name requests by ref and title (for example, `PBC-021 Purchase invoices, sample P-21 to P-23`).
