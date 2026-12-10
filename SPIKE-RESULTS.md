# Vouch Day-1 Spike Results

## Environment & App

- **Demo site URL:** https://one-atlas-zlxa.atlassian.net
- **App ID:** `ari:cloud:ecosystem::app/11c2cd48-bf0d-4ff6-a626-576877a3d357`
- **Sharing install link:** Deferred to Dec 18 (needs company name + privacy policy URL)

## Spike Summary

| Step | Pass/fail | Notes (route chosen, errors, timings) |
| --- | --- | --- |
| 1. Skeleton + panel + app.rovo + sharing | Pass | Panel verified on portal (ITS-6265). Production deployed. Sharing deferred to Dec 18 (needs company name + privacy policy URL). |
| 2. unpdf bundles and runs in Forge | Pass | Panel showed 'parser OK: 2 pages' on ITS-6265 (first load ~10-15 s cold start). unpdf/pdfjs entrypoint. |
| 3. Portal reply with attachment, no unwanted status change | | |
| 4. Event → download → per-page KVS → status → customer-visible comment | Pass | Production pipeline verified: upload 06:13:21 → result and comments at 06:13:28 (~7 s). 4 files listed; both scans marked scanned. One reply gave one comment pair (dedupe OK). Status was already Pending: no transition, comments still posted (OK). |
| 5. asUser action in Rovo and over MCP, negative check | Pass | Rovo chat: Vouch assistant "Summarise VCH-2" → 4 files, 6 pages; "VCH-999" → "not found or no access"; asked for file names, agent said its tool doesn't provide them and did not hallucinate. External MCP (`https://mcp.atlassian.com/forge/11c2cd48-bf0d-4ff6-a626-576877a3d357`): `get-request-summary` returned `{"issueKey":"VCH-2","files":4,"pages":6}`; VCH-999 → `{"error":"not found or no access"}`. |
| 6. Fresh customer sees request via organisation | Skipped | On judge sites outgoing mail is likely off, as on ours, so a brand-new customer can never set a password. Decision: the demo loader makes the judge (the current user) the requester (see Task 7b). |
| Customer portal panel (production) | Pass | Real customer (+vouchclient2) sees the portal panel. Needed (a) production install (dev installs are contributor-only) and (b) `unlicensedAccess: [customer, unlicensed]` (see ECO-1662). |
| Panel empty-result crash | Fixed | Panel crashed on an empty result (`portalPanel.tsx:31`). Now handled by `normalizeResult`. |
| Environment | Pass | Dev installs are contributor-only; demo site and judge path use production. |

## Notes for Main Plan

1. **Always test on production:** Dev installs are contributor-only, so customers and judges never see them.
2. **Comment route:** Use only the servicedesk comment route; drop the property route.
3. **Duplicate upload filenames:** Jira renames duplicate uploads to `name (<media-uuid>).ext`. Strip the suffix for display and detect re-uploads by content hash.
4. **Per-attachment caching:** Cache results per attachment; process only new files.
5. **JSM automatic response comment:** A status change triggers JSM's "Automatic response" comment. Decide later.
6. **Non-atomic `nextSequence` in KVS:** `store.nextSequence(issueKey)` does a read-modify-write (`get` then `set`), so two trigger runs ~250 ms apart (e.g. `avi:jira:created:attachment` and `avi:jira:commented:issue`) can read the same sequence number. The worker's attachment-set dedupe covers the spike; the main plan must replace this with collision-safe/atomic sequencing or queue grouping.
7. **Demo loader:** Make the judge the requester (their site mail is likely off).
8. **True negative permission test:** Needs a second licensed test user without browse access to VCH. For the spike, the negative check is a non-existent key (VCH-999) plus the unit tests for 403/404.
9. **Judge MCP setup:** Must include: Admin → Connected apps → Vouch → TOOLS → "Enable tools" (off by default per site), plus the MCP URL `https://mcp.atlassian.com/forge/11c2cd48-bf0d-4ff6-a626-576877a3d357`.
10. **External distribution before Dec 21:** Judges are outside our organisation, so distribution must be set to "Sharing with anyone" before Dec 21 (needs a privacy policy URL, support contact, and company name).
11. **Forge scope linter limitation with `rovo:*` modules:** `forge lint`'s `PermissionLinter` skips scope checks due to an unhandled `"Unknown product"` error when `rovo:*` modules are present. Verify required OAuth scopes against the Atlassian/JSM OpenAPI spec directly.
