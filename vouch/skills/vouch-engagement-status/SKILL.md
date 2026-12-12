---
name: vouch-engagement-status
description: Check audit engagement progress, overdue or repeatedly bounced PBC blockers, and draft follow-up chase notes for client owners in Vouch.
license: MIT
allowed-tools: get-engagement-status list-blockers draft-follow-up
---

# Vouch engagement status

Use this skill when an auditor or manager asks about overall engagement progress, what is blocking fieldwork, which requests are overdue or bounced, or who to chase today.

## Tools and how to read their output

- **`get-engagement-status`** (`project` optional)
  - Returns `total`, `byStatus` counts, `overdue` count, `byArea` (`area`, `total`, `accepted`, `open`), `byOwner` (`owner`, `open`, `overdue`, `refs`), `firstTimeRight` (`passedFirstTime`, `submitted`, `percent`), and `topReasons` (`code`, `label`, `count`).
  - Use `refs` under `byOwner` to link an owner to their open PBC refs. Never link an owner to a request unless it appears under that owner.
- **`list-blockers`** (`project` optional)
  - Returns `overdue`, `bouncedTwice`, and `oldestOpen` arrays.
  - Each item has `ref`, `issueKey`, `title`, `owner`, `statusLabel`, `dueDisplay`, and optional `daysOverdue`, `bounces`, or `daysOpen`.
  - Always show `statusLabel` (never raw status codes) and `dueDisplay` (never raw ISO dates).
  - `bounces` is the number of failed submit runs where Vouch sent the request back to the client to fix. "Ready for review" means the request is waiting on the auditor, not the client.
- **`draft-follow-up`** (`owner` optional, `project` optional)
  - With no `owner`, returns `owners` with open/overdue counts and `refs`.
  - With an `owner` (exact or partial match), returns `{ owner, items, text, next }`, where `text` is a ready-to-copy chase note ordered by overdue, then sent-back items (with the latest fix line), then other open items.

## Rules

- **Status only:** Answer strictly from tool results. This skill never inspects file contents and never changes request status.
- **Never invent data:** Never invent PBC refs, issue keys, owner names, amounts, dates, or statuses. If an item has no owner, say "no owner set". Write owner names as plain text, not links.
- **Name requests clearly:** Refer to requests by ref and title (for example, `PBC-010 Trade receivables ageing`). Keep answers short.
- **Drafts are never sent:** Vouch cannot send emails or portal messages. After presenting a follow-up draft, tell the user to copy it into an email or portal reply and never claim a message was sent.
- **Errors:** If a tool returns `{ error }`, relay the error message and what the user can do next.

## Example questions and tool calls

1. **"How is the audit engagement tracking?"**
   - Call `get-engagement-status` (passing `project` if given, otherwise omit to infer from context).
   - Report total vs accepted/open counts, overdue count, first-time-right rate, and top rejection reasons.
2. **"What's blocking fieldwork?"**
   - Call `list-blockers`.
   - Group findings by overdue items (`dueDisplay`, `daysOverdue`), items bounced 2+ times (`bounces`), and oldest open requests, citing `ref`, `title`, `statusLabel`, and `owner`.
3. **"Who should I chase today, and draft a note for Nadia?"**
   - Call `list-blockers` (or `draft-follow-up` with no `owner`) to see who has overdue or bounced items, then call `draft-follow-up` with `owner: "Nadia"`.
   - Present the returned `text` verbatim as a draft and remind the user to copy it into an email or portal reply.

## Note for MCP clients

Over Atlassian's Forge MCP server (`rovo:mcp`), only `get-engagement-status` and `list-blockers` are exposed (`draft-follow-up` is available only inside Rovo Chat). When using an MCP client where `draft-follow-up` is unavailable, call `list-blockers` (and `get-engagement-status` for owner `refs`) and compose a plain-text chase draft yourself from those results—still citing only returned `ref`, `title`, `statusLabel`, and `dueDisplay`, and reminding the user to copy and send it themselves.
