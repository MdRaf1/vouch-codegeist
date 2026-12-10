# Vouch Day-1 Spike Results

## Environment & App

- **Demo site URL:** https://one-atlas-zlxa.atlassian.net
- **App ID:** `ari:cloud:ecosystem::app/11c2cd48-bf0d-4ff6-a626-576877a3d357`
- **Sharing install link:** Deferred to Dec 18 (needs company name + privacy policy URL)

## Spike Summary

| Step | Result | Notes |
| --- | --- | --- |
| 1. Skeleton + panel + app.rovo + sharing | PASS | Portal panel verified on production for admin and real customer (`+vouchclient2`) via `unlicensedAccess: [customer, unlicensed]` (ECO-1662); empty-result crash fixed via `normalizeResult`; sharing deferred to Dec 18. |
| 2. unpdf bundles and runs in Forge | PASS | `unpdf/pdfjs` bundled and parsed fixtures in Forge (`2 pages`, ~10–15 s cold start); scanned PDFs detected accurately. |
| 3. Portal reply with attachment, no unwanted status change | PASS | Customer portal reply with attachments on `VCH-2` kept status at `Pending` with no unwanted transition; `shouldHandle` project/self filter and `jobKey` dedupe verified. |
| 4. Event → download → per-page KVS → status → customer-visible comment | PASS | Production pipeline completed in ~7 s (06:13:21 → 06:13:28): 4 files parsed, both scans flagged, dedupe prevented duplicate comments, servicedesk comment route visible to customer. |
| 5. asUser action in Rovo and over MCP, negative check | PASS | Rovo chat (`Vouch assistant`) and external MCP (`https://mcp.atlassian.com/forge/11c2cd48-bf0d-4ff6-a626-576877a3d357`) returned `{issueKey:"VCH-2",files:4,pages:6}` and `{error:"not found or no access"}` for `VCH-999` (plus 403/404 unit tests); no hallucinated file names. |
| 6. Fresh customer sees request via organisation (Task 7) | SKIPPED | Outgoing mail is off on demo/judge sites so a brand-new customer cannot set a password; replaced by Task 7b (demo loader makes the judge/current user the requester). |
| 6b. Demo request loader as current user (Task 7b) | PASS | "Create demo request" created `VCH-3` with reporter = current admin and `duedate` = today + 7; listed in admin's portal requests, Vouch panel renders, no consent prompt. |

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
12. **Demo loader UX bug:** The first click on "Create demo request" did nothing and showed no visual feedback while running. The real loader must disable the button, show `"Creating…"`, and clearly report success or failure.
13. **Still to verify in main build:** Confirm that a judge (licensed admin) uploading on their own request triggers the check, just like a customer upload.
